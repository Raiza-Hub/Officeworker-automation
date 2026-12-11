import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { DataModel } from "./_generated/dataModel";
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";




export const markRunRunning = internalMutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    await ctx.db.patch(args.runId, {
      status: "running",
      startedAt: run.startedAt ?? Date.now(),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const markRunSucceeded = internalMutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, { status: "succeeded", finishedAt: Date.now(), updatedAt: Date.now() });
    return null;
  },
});

export const markRunEnded = internalMutation({
  args: { runId: v.id("runs"), status: v.union(v.literal("succeeded"), v.literal("failed")), error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, { status: args.status, error: args.error, finishedAt: Date.now(), updatedAt: Date.now() });
    return null;
  },
});

export const markRunFailed = internalMutation({
  args: { runId: v.id("runs"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, {
      status: "failed",
      error: args.error,
      finishedAt: Date.now(),
      updatedAt: Date.now(),
    });
    // Mark any still-queued/running/awaiting step as failed so the UI settles.
    const steps = await ctx.db
      .query("runSteps")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    for (const step of steps) {
      if (step.status === "queued" || step.status === "running" || step.status === "awaiting_approval") {
        await ctx.db.patch(step._id, {
          status: "failed",
          error: args.error,
          finishedAt: Date.now(),
          logs: [...step.logs, `Run failed: ${args.error}`],
        });
      }
    }
    return null;
  },
});

export const markStepRunning = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    if (step.status === "running" && step.startedAt) return null; // idempotent replay
    await ctx.db.patch(step._id, {
      status: "running",
      startedAt: step.startedAt ?? Date.now(),
      logs: step.status === "running" ? step.logs : [...step.logs, `Started ${step.label} (${step.nodeType})`],
    });
    return null;
  },
});

export const recordStepAttempt = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    await ctx.db.patch(step._id, { attempts: step.attempts + 1 });
    return null;
  },
});

export const markStepSucceeded = internalMutation({
  args: {
    runId: v.id("runs"),
    nodeId: v.string(),
    output: v.any(),
    log: v.string(),
    artifacts: v.optional(v.any()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    if (step.status === "succeeded") return null; // idempotent replay
    await ctx.db.patch(step._id, {
      status: "succeeded",
      output: args.output,
      error: undefined,
      artifacts: args.artifacts,
      finishedAt: Date.now(),
      logs: [...step.logs, args.log],
    });
    return null;
  },
});

export const markStepAwaitingApproval = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string(), message: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    if (step.status === "awaiting_approval") return null;
    await ctx.db.patch(step._id, {
      status: "awaiting_approval",
      logs: [...step.logs, args.message],
    });
    return null;
  },
});

export const markStepSkipped = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string(), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    if (step.status === "succeeded" || step.status === "skipped") return null;
    await ctx.db.patch(step._id, {
      status: "skipped",
      output: { skipped: true, reason: args.reason },
      finishedAt: Date.now(),
      logs: [...step.logs, args.reason],
    });
    return null;
  },
});

export const markStepRejected = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string(), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    if (step.status === "rejected") return null;
    await ctx.db.patch(step._id, {
      status: "rejected",
      error: args.reason,
      output: { approved: false, reason: args.reason },
      finishedAt: Date.now(),
      logs: [...step.logs, `Rejected: ${args.reason}`],
    });
    return null;
  },
});

export const upsertLoopStep = internalMutation({
  args: {
    runId: v.id("runs"),
    nodeId: v.string(),
    nodeType: v.string(),
    label: v.string(),
    order: v.number(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("succeeded"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    log: v.optional(v.string()),
    output: v.optional(v.any()),
    error: v.optional(v.string()),
    artifacts: v.optional(v.any()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const existing = await stepFor(ctx, args.runId, args.nodeId);
    const logs = existing?.logs ?? [];
    if (args.log) logs.push(args.log);
    const patch = {
      status: args.status,
      label: args.label,
      order: args.order,
      output: args.output ?? existing?.output,
      error: args.error,
      artifacts: args.artifacts ?? existing?.artifacts,
      logs,
      finishedAt: args.status === "succeeded" || args.status === "failed" || args.status === "skipped" ? Date.now() : existing?.finishedAt,
      startedAt: args.status === "running" ? (existing?.startedAt ?? Date.now()) : existing?.startedAt,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("runSteps", {
        runId: args.runId,
        ownerSubject: run.ownerSubject,
        nodeId: args.nodeId,
        nodeType: args.nodeType,
        label: args.label,
        order: args.order,
        status: args.status,
        logs,
        output: args.output,
        error: args.error,
        artifacts: args.artifacts,
        attempts: args.status === "running" ? 1 : 0,
        startedAt: args.status === "running" ? Date.now() : undefined,
        finishedAt: patch.finishedAt,
      });
    }
    return null;
  },
});

export const markStepFailed = internalMutation({
  args: {
    runId: v.id("runs"),
    nodeId: v.string(),
    error: v.string(),
    output: v.optional(v.any()),
    artifacts: v.optional(v.any()),
    log: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const step = await stepFor(ctx, args.runId, args.nodeId);
    if (!step) return null;
    const logs = [...step.logs];
    if (args.log) logs.push(args.log);
    logs.push(`Failed: ${args.error}`);
    await ctx.db.patch(step._id, {
      status: "failed",
      error: args.error,
      output: args.output ?? step.output,
      artifacts: args.artifacts ?? step.artifacts,
      finishedAt: Date.now(),
      logs,
    });
    return null;
  },
});

async function stepFor(
  ctx: { db: GenericDatabaseReader<DataModel> | GenericDatabaseWriter<DataModel> },
  runId: Id<"runs">,
  nodeId: string,
): Promise<Doc<"runSteps"> | null> {
  const rows = await ctx.db
    .query("runSteps")
    .withIndex("by_run", (q) => q.eq("runId", runId))
    .collect();
  return rows.find((r) => r.nodeId === nodeId) ?? null;
}

export const recordStepExecution = internalMutation({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("runStepExecutions")
      .withIndex("by_run_node", (q) => q.eq("runId", args.runId).eq("nodeId", args.nodeId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { count: existing.count + 1 });
    } else {
      await ctx.db.insert("runStepExecutions", { runId: args.runId, nodeId: args.nodeId, count: 1 });
    }
    return null;
  },
});

export const getExecutionCount = internalQuery({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("runStepExecutions")
      .withIndex("by_run_node", (q) => q.eq("runId", args.runId).eq("nodeId", args.nodeId))
      .unique();
    return existing?.count ?? 0;
  },
});

export const getBrowserContext = internalQuery({
  args: { runId: v.id("runs") },
  returns: v.union(
    v.null(),
    v.object({
      browserProfileId: v.optional(v.string()),
      browserSessionId: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    return {
      browserProfileId: run.browserProfileId,
      browserSessionId: run.browserSessionId,
    };
  },
});

// Shape of the per-run browser context (profile + agent session ids).
export type RunBrowserContext = {
  browserProfileId?: string;
  browserSessionId?: string;
} | null;

// Internal: run ownership metadata for actions (e.g. R2 screenshot keys).
export const getRunMeta = internalQuery({
  args: { runId: v.id("runs") },
  returns: v.union(
    v.null(),
    v.object({ ownerSubject: v.string(), workflowId: v.id("workflows") }),
  ),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    return { ownerSubject: run.ownerSubject, workflowId: run.workflowId };
  },
});

export const clearBrowserSession = internalMutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, { browserSessionId: undefined, updatedAt: Date.now() });
    return null;
  },
});

export const attachRecordingToBrowserSteps = internalMutation({
  args: { runId: v.id("runs"), recordingUrl: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const steps = await ctx.db
      .query("runSteps")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    for (const step of steps) {
      if (step.nodeType !== "browser-task") continue;
      await ctx.db.patch(step._id, {
        artifacts: { ...(step.artifacts ?? {}), recordingUrl: args.recordingUrl },
      });
    }
    return null;
  },
});

export const setBrowserContext = internalMutation({
  args: { runId: v.id("runs"), browserProfileId: v.string(), browserSessionId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, {
      browserProfileId: args.browserProfileId,
      browserSessionId: args.browserSessionId,
      updatedAt: Date.now(),
    });
    return null;
  },
});





export const get = query({
  args: { runId: v.id("runs") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("runs"),
      _creationTime: v.number(),
      workflowId: v.id("workflows"),
      workflowName: v.string(),
      status: v.string(),
      createdAt: v.number(),
      updatedAt: v.number(),
      startedAt: v.optional(v.number()),
      finishedAt: v.optional(v.number()),
      error: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const run = await ctx.db.get(args.runId);
    if (!run || run.ownerSubject !== identity.subject) return null;
    return {
      _id: run._id,
      _creationTime: run._creationTime,
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      status: run.status,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      error: run.error,
    };
  },
});

export const getRunGraph = internalQuery({
  args: { runId: v.id("runs") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    return run?.graph ?? null;
  },
});

export const listForWorkflow = query({
  args: { workflowId: v.id("workflows") },
  returns: v.array(
    v.object({
      _id: v.id("runs"),
      status: v.string(),
      createdAt: v.number(),
      finishedAt: v.optional(v.number()),
      error: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const rows = await ctx.db
      .query("runs")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .order("desc")
      .collect();
    return rows
      .filter((r) => r.ownerSubject === identity.subject)
      .slice(0, 20)
      .map((r) => ({ _id: r._id, status: r.status, createdAt: r.createdAt, finishedAt: r.finishedAt, error: r.error }));
  },
});

export const listSteps = query({
  args: { runId: v.id("runs") },
  returns: v.array(
    v.object({
      _id: v.id("runSteps"),
      nodeId: v.string(),
      nodeType: v.string(),
      label: v.string(),
      order: v.number(),
      status: v.string(),
      logs: v.array(v.string()),
      output: v.optional(v.any()),
      error: v.optional(v.string()),
      artifacts: v.optional(v.any()),
      attempts: v.number(),
      startedAt: v.optional(v.number()),
      finishedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const run = await ctx.db.get(args.runId);
    if (!run || run.ownerSubject !== identity.subject) return [];
    const rows = await ctx.db
      .query("runSteps")
      .withIndex("by_run_order", (q) => q.eq("runId", args.runId))
      .order("asc")
      .collect();
    return rows.map((s) => ({
      _id: s._id,
      nodeId: s.nodeId,
      nodeType: s.nodeType,
      label: s.label,
      order: s.order,
      status: s.status,
      logs: s.logs,
      output: s.output,
      error: s.error,
      artifacts: s.artifacts,
      attempts: s.attempts,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
    }));
  },
});
