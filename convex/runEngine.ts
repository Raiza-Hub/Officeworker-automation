import { v } from "convex/values";
import { WorkflowManager } from "@convex-dev/workflow";
// Minimal result validator (mirrors @convex-dev/workpool vResultValidator shape).
const vResultValidator = v.union(
  v.object({ kind: v.literal("success"), returnValue: v.any() }),
  v.object({ kind: v.literal("failed"), error: v.string() }),
  v.object({ kind: v.literal("canceled") }),
);
import { components, internal } from "./_generated/api";
import { internalAction, internalMutation, mutation } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { workflowGraphSchema } from "../src/lib/workflow-graph";
import { planRunOrder, summarizeNodeForRun } from "../src/lib/run-planner";
import { isVaultRef } from "../src/lib/vault-ref";
import { assertRunnableWorkflow } from "../src/lib/run-validation";
import type { WorkflowGraph } from "../src/lib/workflow-graph";

const workflow = new WorkflowManager(components.workflow, {
  workpoolOptions: {
    defaultRetryBehavior: { maxAttempts: 3, initialBackoffMs: 50, base: 2 },
    retryActionsByDefault: true,
  },
});

import { nodePlanValidator, type NodePlan } from "./nodePlan";
import type { RunBrowserContext } from "./runs";

async function callLlm(prompt: string): Promise<{ result: string; model: string }> {
  const apiKey = process.env.ZAI_API_KEY;
  if (!apiKey) throw new Error("ZAI_API_KEY is not configured");
  const base = (process.env.ZAI_BASE_URL ?? "https://api.z.ai/api/coding/paas/v4").replace(/\/+$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const model = process.env.ZAI_MODEL ?? "glm-5.3-flash";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "You are a workflow step executor. Return ONLY a JSON object with keys: result (string, the answer) and notes (string, brief reasoning). No markdown.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) {
    throw new Error(`LLM request failed (${res.status})`);
  }
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("LLM returned no content");
  try {
    const parsed = JSON.parse(text) as { result?: unknown; notes?: unknown };
    if (typeof parsed.result === "string") {
      return { result: parsed.result, model, ...(typeof parsed.notes === "string" ? { notes: parsed.notes } : {}) } as { result: string; model: string };
    }
  } catch {
    // fall through to plain-text wrapping
  }
  return { result: text, model };
}

export const executeNode = internalAction({
  args: {
    runId: v.id("runs"),
    workflowId: v.optional(v.id("workflows")),
    node: nodePlanValidator,
    upstreamOutputs: v.any(),
  },
  returns: v.object({
    ok: v.boolean(),
    output: v.any(),
    log: v.string(),
  }),
  handler: async (ctx, args) => {
    // Count each real execution attempt (including retries).
    await ctx.runMutation(internal.runs.recordStepAttempt, { runId: args.runId, nodeId: args.node.nodeId });
    // Side-effect marker for idempotent-resume tests (counts executions).
    await ctx.runMutation(internal.runs.recordStepExecution, { runId: args.runId, nodeId: args.node.nodeId });

    const node = args.node as NodePlan;
    const upstream = (args.upstreamOutputs ?? {}) as Record<string, unknown>;

    switch (node.nodeType) {
      case "trigger": {
        return { ok: true, output: { triggered: true, at: Date.now() }, log: "Trigger fired (manual)." };
      }
      case "input": {
        const values = Object.fromEntries(node.inputs.map((i) => [i.label || i.id, i.value]));
        return { ok: true, output: { values }, log: `Collected ${node.inputs.length} input(s).` };
      }
      case "llm-step": {
        const inputValues = Object.entries(upstream)
          .map(([k, val]) => `${k}: ${JSON.stringify(val)}`)
          .join("\n");
        const prompt = `Goal: ${node.goal ?? node.label}\nInputs:\n${inputValues || "(none)"}`;
        const llm = await callLlm(prompt);
        return { ok: true, output: llm, log: `LLM (${llm.model}) returned structured result.` };
      }
      case "file": {
        if (!args.workflowId) {
          return { ok: true, output: { files: [] }, log: "No workflow context for file lookup." };
        }
        const runMeta = (await ctx.runQuery(internal.runs.getRunMeta, { runId: args.runId })) as {
          ownerSubject: string;
        } | null;
        if (!runMeta) {
          return { ok: true, output: { files: [] }, log: "Run not found; no files attached." };
        }
        const file = (await ctx.runQuery(internal.files.listUploadedForNode, {
          workflowId: args.workflowId,
          nodeId: node.nodeId,
          subject: runMeta.ownerSubject,
        })) as { fileId: string; name: string; mimeType: string; versionId: string; size: number } | null;
        return {
          ok: true,
          output: { files: file ? [file] : [] },
          log: file ? `Attached ${file.name}.` : "No uploaded file on this node yet.",
        };
      }
      case "output": {
        return { ok: true, output: { result: upstream }, log: "Output assembled from upstream results." };
      }
      default: {
        // Placeholder execution for node types not in this ticket's real set.
        return {
          ok: true,
          output: { placeholder: true, nodeType: node.nodeType },
          log: `Placeholder: "${node.nodeType}" execution is not implemented in this ticket.`,
        };
      }
    }
  },
});

export const runWorkflow = workflow.define({
  args: {
    runId: v.id("runs"),
    workflowId: v.id("workflows"),
    plan: v.array(nodePlanValidator),
  },
  returns: v.null(),
  handler: async (step, args): Promise<null> => {
    await step.runMutation(internal.runs.markRunRunning, { runId: args.runId });
    const outputs: Record<string, unknown> = {};
    let browserContext: { profileId: string } | null = null;
    try {
      for (const node of args.plan as NodePlan[]) {
        await step.runMutation(internal.runs.markStepRunning, { runId: args.runId, nodeId: node.nodeId });

        let resolvedSecrets: Record<string, string> = {};
        if (node.nodeType === "browser-task") {
          const refs = node.inputs
            .filter((i) => i.type === "secret" && isVaultRef(i.value))
            .map((i) => i.value);
          if (refs.length > 0) {
            resolvedSecrets = (await step.runAction(internal.secretsActions.resolveForRun, {
              workflowId: args.workflowId,
              refs,
            })) as Record<string, string>;
          }
          if (!browserContext) {
            browserContext = (await step.runAction(
              internal.browserUseNode.ensureBrowserProfile,
              { runId: args.runId },
              { retry: { maxAttempts: 2, initialBackoffMs: 100, base: 2 } },
            )) as { profileId: string };
          }
        }

        const isBrowserTask = node.nodeType === "browser-task";
        const isProcessFile = node.nodeType === "process-file";
        const actionRef = isBrowserTask
          ? internal.browserUseNode.executeBrowserTask
          : isProcessFile
            ? internal.processFileNode.executeProcessFile
            : internal.runEngine.executeNode;
        const actionArgs = isBrowserTask
          ? {
              runId: args.runId,
              node,
              upstreamOutputs: outputs,
              resolvedSecrets,
              browserProfileId: browserContext?.profileId,
            }
          : isProcessFile
            ? { runId: args.runId, workflowId: args.workflowId, node, upstreamOutputs: outputs }
            : { runId: args.runId, workflowId: args.workflowId, node, upstreamOutputs: outputs };
        const result = (await step.runAction(
          actionRef,
          actionArgs,
          // Browser tasks are single-attempt (each retry is a paid run);
          // other nodes retry transient failures.
          { retry: { maxAttempts: isBrowserTask ? 1 : 3, initialBackoffMs: 50, base: 2 } },
        )) as { ok: boolean; output: unknown; log: string; error?: string; artifacts?: Record<string, unknown> };
        if (!result.ok) {
          const errMsg = result.error || result.log || "Node failed";
          await step.runMutation(internal.runs.markStepFailed, {
            runId: args.runId,
            nodeId: node.nodeId,
            error: errMsg,
            output: result.output,
            artifacts: result.artifacts,
            log: result.log,
          });
          throw new Error(errMsg);
        }
        outputs[node.nodeId] = result.output;
        await step.runMutation(internal.runs.markStepSucceeded, {
          runId: args.runId,
          nodeId: node.nodeId,
          output: result.output,
          log: result.log,
          artifacts: result.artifacts,
        });
      }
      await step.runMutation(internal.runs.markRunSucceeded, { runId: args.runId });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await step.runMutation(internal.runs.markRunFailed, { runId: args.runId, error: message });
      throw err;
    } finally {
      // Stop the run's browser and fetch the session recording for the run view.
      try {
        await step.runAction(internal.browserUseNode.finalizeBrowserSession, { runId: args.runId }, { retry: false });
      } catch { /* best-effort cleanup */ }
    }
    return null;
  },
});

export const handleRunComplete = internalMutation({
  args: {
    workflowId: v.string(),
    result: vResultValidator,
    context: v.object({ runId: v.id("runs") }),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Safety net: if the workflow ended in error without our in-handler patch.
    if (args.result.kind === "failed" || args.result.kind === "canceled") {
      const run = await ctx.db.get(args.context.runId);
      if (run && (run.status === "running" || run.status === "queued")) {
        const message =
          args.result.kind === "canceled"
            ? "Run canceled"
            : (args.result.error as string) || "Run failed";
        await ctx.db.patch(args.context.runId, {
          status: "failed",
          error: message,
          finishedAt: Date.now(),
          updatedAt: Date.now(),
        });
        const steps = await ctx.db
          .query("runSteps")
          .withIndex("by_run", (q) => q.eq("runId", args.context.runId))
          .collect();
        for (const step of steps) {
          if (step.status === "queued" || step.status === "running") {
            await ctx.db.patch(step._id, {
              status: "failed",
              error: message,
              finishedAt: Date.now(),
              logs: [...step.logs, `Run failed: ${message}`],
            });
          }
        }
      }
    }
    return null;
  },
});

export const start = mutation({
  args: { workflowId: v.id("workflows") },
  returns: v.id("runs"),
  handler: async (ctx, args): Promise<Id<"runs">> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthenticated");
    const workflowRow = await ctx.db.get(args.workflowId);
    if (!workflowRow || workflowRow.ownerSubject !== identity.subject) {
      throw new Error("Workflow not found");
    }
    // Validate and plan before creating records.
    const parsed = workflowGraphSchema.safeParse(workflowRow.graph);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      throw new Error(`Invalid workflow graph${path}: ${issue?.message ?? "invalid graph"}`);
    }
    const graph = parsed.data;
    assertRunnableWorkflow(graph as any);
    const order = planRunOrder(graph as any);
    const now = Date.now();
    const runId: Id<"runs"> = await ctx.db.insert("runs", {
      ownerSubject: identity.subject,
      workflowId: args.workflowId,
      workflowName: workflowRow.name,
      status: "queued",
      graph,
      createdAt: now,
      updatedAt: now,
    });
    for (let i = 0; i < order.length; i++) {
      const node = order[i] as any;
      const data = node.data as { label?: string };
      await ctx.db.insert("runSteps", {
        runId,
        ownerSubject: identity.subject,
        nodeId: node.id,
        nodeType: node.type,
        label: data.label ?? node.type,
        order: i,
        status: "queued",
        logs: [],
        attempts: 0,
      });
    }
    const plan = order.map((n) => summarizeNodeForRun(n)) as NodePlan[];
    const workflowRunId = await workflow.start(
      ctx,
      internal.runEngine.runWorkflow,
      { runId, workflowId: args.workflowId, plan },
      { onComplete: internal.runEngine.handleRunComplete, context: { runId } },
    );
    await ctx.db.patch(runId, { workflowRunId: String(workflowRunId), updatedAt: Date.now() });
    return runId;
  },
});

export const restartRun = mutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthenticated");
    const run = await ctx.db.get(args.runId);
    if (!run || run.ownerSubject !== identity.subject) {
      throw new Error("Run not found");
    }
    const parsed = workflowGraphSchema.safeParse(run.graph);
    if (!parsed.success) throw new Error("Invalid workflow graph");
    assertRunnableWorkflow(parsed.data as any);
    const plan = planRunOrder(parsed.data as WorkflowGraph).map((n) => summarizeNodeForRun(n)) as NodePlan[];

    // Reset failed step markers so the UI shows a fresh attempt, then start a
    // durable workflow for remaining (non-succeeded) nodes only. Completed
    // steps are never re-executed.
    await ctx.db.patch(args.runId, { status: "running", error: undefined, finishedAt: undefined, updatedAt: Date.now() });
    const steps = await ctx.db
      .query("runSteps")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    for (const step of steps) {
      if (step.status === "failed") {
        await ctx.db.patch(step._id, { status: "queued", error: undefined, finishedAt: undefined, logs: [...step.logs, "Retrying after restart..."] });
      }
    }
    const remainingPlan = plan.filter((n) => steps.find((s) => s.nodeId === n.nodeId)?.status !== "succeeded");
    const workflowRunId = await workflow.start(
      ctx,
      internal.runEngine.runWorkflow,
      { runId: args.runId, workflowId: run.workflowId, plan: remainingPlan },
      { onComplete: internal.runEngine.handleRunComplete, context: { runId: args.runId } },
    );
    await ctx.db.patch(args.runId, { workflowRunId: String(workflowRunId), updatedAt: Date.now() });
    return null;
  },
});
