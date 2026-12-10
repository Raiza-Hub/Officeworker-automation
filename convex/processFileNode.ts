"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { presignR2, r2ConfigFromEnv } from "./r2";
import { MAX_FILE_BYTES } from "../src/lib/file-caps";
import {
  processFile,
  kindForMime,
  buildDecisionPrompt,
  type FileDecision,
  type DecideFn,
} from "../src/lib/process-file";
import { nodePlanValidator, type NodePlan } from "./nodePlan";

// Process File execution ("AI reasons, code writes"): read inputs from R2,
// extract structured content, let GLM 5.3 decide the output (structured
// JSON; images/PDFs ride along as vision inputs), then deterministic writers
// produce the bytes. The output is stored as a new lineage version linked to
// its input version(s); inputs are never modified.

type UpstreamFileRef = {
  fileId: string;
  name: string;
  mimeType: string;
  versionId: string;
  size: number;
};

type ProcessFileResult = {
  ok: boolean;
  output: unknown;
  log: string;
  error?: string;
};

async function callGlmDecide(args: {
  system: string;
  prompt: string;
  imageDataUrl?: string;
  model?: string;
}): Promise<FileDecision> {
  const apiKey = process.env.ZAI_API_KEY;
  if (!apiKey) throw new Error("ZAI_API_KEY is not configured");
  const base = (process.env.ZAI_BASE_URL ?? "https://api.z.ai/api/paas/v4").replace(/\/+$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const model = args.model || process.env.ZAI_MODEL || "glm-5.3-flash";

  const content: Array<Record<string, unknown>> = [];
  if (args.imageDataUrl) {
    // GLM 5.3 is natively multimodal: images (and file payloads) ride along
    // as data URLs — no lossy text extraction.
    content.push({ type: "image_url", image_url: { url: args.imageDataUrl } });
  }
  content.push({ type: "text", text: args.prompt });

  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: args.system },
        { role: "user", content },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(120_000),
  }).catch((err) => {
    // Some GLM deployments reject file/PDF data URLs; retry text-only once.
    if (!args.imageDataUrl) throw err;
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: args.system },
          { role: "user", content: [{ type: "text", text: args.prompt }] },
        ],
        temperature: 0.2,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(120_000),
    });
  });
  if (!res.ok) throw new Error(`LLM request failed (${res.status})`);
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("LLM returned no content");
  try {
    const parsed = JSON.parse(text) as FileDecision;
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return parsed;
  } catch {
    throw new Error("LLM decision was not valid JSON");
  }
}

export const executeProcessFile = internalAction({
  args: {
    runId: v.id("runs"),
    workflowId: v.id("workflows"),
    node: nodePlanValidator,
    upstreamOutputs: v.any(),
  },
  returns: v.object({
    ok: v.boolean(),
    output: v.any(),
    log: v.string(),
    error: v.optional(v.string()),
  }),
  handler: async (ctx, args): Promise<ProcessFileResult> => {
    await ctx.runMutation(internal.runs.recordStepAttempt, {
      runId: args.runId,
      nodeId: args.node.nodeId,
    });
    await ctx.runMutation(internal.runs.recordStepExecution, {
      runId: args.runId,
      nodeId: args.node.nodeId,
    });

    const node = args.node as NodePlan;
    const runMeta = (await ctx.runQuery(internal.runs.getRunMeta, { runId: args.runId })) as {
      ownerSubject: string;
      workflowId: string;
    } | null;
    if (!runMeta) return { ok: false, output: null, log: "Run not found", error: "Run not found" };

    // Collect upstream file references from upstream outputs.
    const upstreamFiles: UpstreamFileRef[] = [];
    for (const output of Object.values((args.upstreamOutputs ?? {}) as Record<string, unknown>)) {
      const files = (output as { files?: UpstreamFileRef[] })?.files;
      if (Array.isArray(files)) upstreamFiles.push(...files);
    }
    if (upstreamFiles.length === 0) {
      const msg = "No upstream file to process: connect a File node into this Process File node";
      return { ok: false, output: null, log: msg, error: msg };
    }
    // Deterministic ordering regardless of upstream output map iteration.
    upstreamFiles.sort((a, b) => (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0));

    // Size cap and availability on every input.
    const resolved: Array<UpstreamFileRef & { objectKey: string; versionId: string }> = [];
    for (const ref of upstreamFiles) {
      const latest = (await ctx.runQuery(internal.files.getLatestVersionForOwner, {
        fileId: ref.fileId as never,
        subject: runMeta.ownerSubject,
      })) as { versionId: string; objectKey: string; size: number; mimeType: string; name: string } | null;
      if (!latest) {
        const msg = `Input file "${ref.name}" has no uploaded version`;
        return { ok: false, output: null, log: msg, error: msg };
      }
      if (latest.size > MAX_FILE_BYTES) {
        const msg = `Input file "${ref.name}" exceeds the ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB limit`;
        return { ok: false, output: null, log: msg, error: msg };
      }
      resolved.push({ ...ref, versionId: latest.versionId, objectKey: latest.objectKey });
    }

    const primary = resolved[0];
    const version = {
      versionId: primary.versionId,
      objectKey: primary.objectKey,
      size: primary.size,
      mimeType: primary.mimeType,
      name: primary.name,
    };

    let lineageRef: { versionId: string } | undefined;
    try {
      // Download the input bytes from R2 (owner-scoped presigned GET).
      const config = r2ConfigFromEnv(process.env);
      const downloadUrl = await presignR2(config, {
        objectKey: version.objectKey,
        method: "GET",
        expiresSeconds: 900,
      });
      const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`Failed to download input file (${res.status})`);
      const bytes = Buffer.from(await res.arrayBuffer());

      const kind = kindForMime(version.mimeType, version.name);
      const goal = node.goal ?? node.label;
      const decide: DecideFn = async (req) =>
        await callGlmDecide({
          system: req.system,
          prompt: buildDecisionPrompt({
            kind: req.kind,
            name: req.name,
            goal: req.goal,
            dataPreview: req.dataPreview,
          }),
          imageDataUrl: req.imageDataUrl,
        });

      const processed = await processFile({
        kind,
        name: version.name,
        bytes,
        goal,
        decide,
      });

      // Upload the output bytes under the process node's owner-scoped key.
      const outputName = `processed-${version.name.replace(/\.[^.]+$/, "")}.${processed.ext}`;
      const outputSize = processed.buffer.byteLength;
      const lineage = (await ctx.runMutation(internal.files.createDerivedFileVersion, {
        subject: runMeta.ownerSubject,
        workflowId: args.workflowId,
        nodeId: node.nodeId,
        name: outputName,
        mimeType: processed.mimeType,
        size: outputSize,
        derivedFrom: version.versionId as never,
        sourceVersionIds: resolved.map((f) => f.versionId as never),
      })) as { fileId: string; versionId: string; version: number; objectKey: string };

      lineageRef = lineage;
      const uploadUrl = await presignR2(config, {
        objectKey: lineage.objectKey,
        method: "PUT",
        mimeType: processed.mimeType,
      });
      const put = await fetch(uploadUrl, {
        method: "PUT",
        body: processed.buffer as unknown as BodyInit,
        headers: { "Content-Type": processed.mimeType },
        signal: AbortSignal.timeout(120_000),
      });
      if (!put.ok) throw new Error(`Failed to store output file (${put.status})`);
      await ctx.runMutation(internal.files.markVersionUploaded, {
        versionId: lineage.versionId as never,
        subject: runMeta.ownerSubject,
      });

      return {
        ok: true,
        output: {
          file: {
            fileId: lineage.fileId,
            versionId: lineage.versionId,
            name: outputName,
            mimeType: processed.mimeType,
            size: outputSize,
          },
          inputs: upstreamFiles.map((f) => ({ fileId: f.fileId, versionId: f.versionId, name: f.name })),
          summary: processed.summary,
        },
        log: `Processed "${version.name}" -> "${outputName}" (${Math.round(outputSize / 1024)} KB): ${processed.summary}`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Best-effort: drop the pending output version so latest-version
      // resolution stays clean (it ignores pending versions, but hygiene).
      if (typeof lineageRef !== "undefined") {
        try {
          await ctx.runMutation(internal.files.discardPendingVersion, {
            versionId: lineageRef.versionId as never,
          });
        } catch { /* already discarded or never created */ }
      }
      return { ok: false, output: null, log: `Processing failed: ${message}`, error: message };
    }
  },
});
