"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { BrowserUse } from "browser-use-sdk/v4";
import { runBrowserTask, finalizeBrowserRecording, type BrowserUseClientLike } from "../src/lib/browser-task-runner";
import { captureCdpScreenshot } from "../src/lib/cdp-screenshot";
import { nodePlanValidator, type NodePlan } from "./nodePlan";
import type { RunBrowserContext } from "./runs";

const artifactValidator = v.object({
  browserRunId: v.optional(v.string()),
  sessionId: v.optional(v.string()),
  profileId: v.optional(v.string()),
  recordingUrl: v.optional(v.union(v.string(), v.null())),
  lastScreenshotUrl: v.optional(v.union(v.string(), v.null())),
});

function clientFromEnv(): BrowserUseClientLike {
  const apiKey = process.env.BROWSER_USE_API_KEY;
  if (!apiKey) throw new Error("BROWSER_USE_API_KEY is not configured");
  // The real SDK satisfies the structural client interface used by the runner.
  return new BrowserUse({ apiKey }) as unknown as BrowserUseClientLike;
}

async function browserContextFor(ctx: { runQuery: (q: unknown, a: unknown) => Promise<unknown> }, runId: string): Promise<RunBrowserContext> {
  return (await ctx.runQuery(internal.runs.getBrowserContext, { runId })) as RunBrowserContext;
}

// One browser profile per run (created lazily by the first browser task and
// persisted on the run record so workflow retries/resumes reuse it).
export const ensureBrowserProfile = internalAction({
  args: { runId: v.id("runs") },
  returns: v.object({ profileId: v.string() }),
  handler: async (ctx, args): Promise<{ profileId: string }> => {
    const existing = (await ctx.runQuery(internal.runs.getBrowserContext, {
      runId: args.runId,
    })) as RunBrowserContext;
    if (existing?.browserProfileId) {
      return { profileId: existing.browserProfileId };
    }
    const client = clientFromEnv();
    const profile = await client.profiles.create({
      name: `officeworker-run-${String(args.runId)}`,
    });
    const profileId = String(profile.id);
    await ctx.runMutation(internal.runs.setBrowserContext, {
      runId: args.runId,
      browserProfileId: profileId,
    });
    return { profileId };
  },
});

// Executes one browser-task node: reuses the run's agent session (login
// persists across nodes), injects secrets via bindings, captures per-task
// screenshots. Single attempt — agent/infra failures surface to the run
// instead of re-paying for a browser task automatically.
export const executeBrowserTask = internalAction({
  args: {
    runId: v.id("runs"),
    node: nodePlanValidator,
    upstreamOutputs: v.any(),
    resolvedSecrets: v.optional(v.record(v.string(), v.string())),
    browserProfileId: v.optional(v.string()),
  },
  returns: v.object({
    ok: v.boolean(),
    output: v.any(),
    log: v.string(),
    error: v.optional(v.string()),
    artifacts: v.optional(artifactValidator),
  }),
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.runs.recordStepAttempt, {
      runId: args.runId,
      nodeId: args.node.nodeId,
    });
    await ctx.runMutation(internal.runs.recordStepExecution, {
      runId: args.runId,
      nodeId: args.node.nodeId,
    });

    if (!args.browserProfileId) {
      return {
        ok: false,
        output: null,
        log: "Browser profile missing",
        error: "Browser profile was not provisioned for this run",
      };
    }
    const browserContext = (await ctx.runQuery(internal.runs.getBrowserContext, {
      runId: args.runId,
    })) as RunBrowserContext;
    const node = args.node as NodePlan;
    const outcome = await runBrowserTask({
      client: clientFromEnv(),
      node: {
        nodeId: node.nodeId,
        nodeType: "browser-task",
        label: node.label,
        goal: node.goal ?? node.label,
        allowedOrigins: node.allowedOrigins ?? "",
        inputs: node.inputs,
      },
      upstreamOutputs: (args.upstreamOutputs ?? {}) as Record<string, unknown>,
      resolvedSecrets: (args.resolvedSecrets ?? {}) as Record<string, string>,
      profileId: args.browserProfileId,
      agentSessionId: browserContext?.browserSessionId ?? null,
      model: process.env.BROWSER_USE_MODEL || undefined,
      captureScreenshot: captureCdpScreenshot,
    });
    // Persist the agent session so every later browser task in this run
    // reuses the same session/browser (login persists across nodes).
    if (outcome.agentSessionId && browserContext?.browserSessionId !== outcome.agentSessionId) {
      await ctx.runMutation(internal.runs.setBrowserContext, {
        runId: args.runId,
        browserProfileId: args.browserProfileId,
        browserSessionId: outcome.agentSessionId,
      });
    }
    const { agentSessionId: _persisted, ...rest } = outcome;
    return rest;
  },
});

// After the workflow settles: stop the run's browser (refunds idle time and
// triggers the recording upload), poll for the recording URL, attach it to
// every browser-task step, and clear the stored agent session so a restart
// starts a fresh session (the profile keeps cookies, so logins survive).
export const finalizeBrowserSession = internalAction({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const browserContext = (await ctx.runQuery(internal.runs.getBrowserContext, {
      runId: args.runId,
    })) as RunBrowserContext;
    if (!browserContext?.browserSessionId) return null;
    const { recordingUrl } = await finalizeBrowserRecording({
      client: clientFromEnv(),
      agentSessionId: browserContext.browserSessionId,
    });
    if (recordingUrl) {
      await ctx.runMutation(internal.runs.attachRecordingToBrowserSteps, {
        runId: args.runId,
        recordingUrl,
      });
    }
    await ctx.runMutation(internal.runs.clearBrowserSession, { runId: args.runId });
    return null;
  },
});
