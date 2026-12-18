import { v } from "convex/values";
import { action, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { presignR2, r2ConfigFromEnv } from "./r2";

// Owner-only serving for run screenshots stored in R2. The object key itself
// is never exposed: owners get a short-lived presigned GET after the run/step
// ownership check, and the key is scoped by owner in R2 regardless.

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

// Short-lived presigned GET for the browser task's last screenshot.
export const getScreenshotUrl = action({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args): Promise<string | null> => {
    const identity = await requireIdentity(ctx);
    const meta = (await ctx.runQuery(internal.runScreenshots.getStepScreenshotMeta, {
      runId: args.runId,
      nodeId: args.nodeId,
    })) as { ownerSubject: string; screenshotKey?: string } | null;
    if (!meta || meta.ownerSubject !== identity.subject) return null;
    if (!meta.screenshotKey) return null;
    const config = r2ConfigFromEnv(process.env);
    return await presignR2(config, {
      objectKey: meta.screenshotKey,
      method: "GET",
      expiresSeconds: 3600,
    });
  },
});

// Internal: run/step ownership + artifact key lookup for the presign action.
export const getStepScreenshotMeta = internalQuery({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      ownerSubject: v.string(),
      screenshotKey: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const steps = await ctx.db
      .query("runSteps")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const step = steps.find((s) => s.nodeId === args.nodeId);
    if (!step) return null;
    return {
      ownerSubject: run.ownerSubject,
      screenshotKey: step.artifacts?.screenshotKey,
    };
  },
});

// Internal: run/step ownership + browser session lookup for recording refresh.
export const getStepRecordingMeta = internalQuery({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      ownerSubject: v.string(),
      sessionId: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const steps = await ctx.db
      .query("runSteps")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const step = steps.find((s) => s.nodeId === args.nodeId);
    if (!step) return null;
    return {
      ownerSubject: run.ownerSubject,
      sessionId: step.artifacts?.sessionId,
    };
  },
});
