"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { BrowserUse } from "browser-use-sdk/v4";
import type { BrowserUseClientLike } from "../src/lib/browser-task-runner";

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

function clientFromEnv(): BrowserUseClientLike {
  const apiKey = process.env.BROWSER_USE_API_KEY;
  if (!apiKey) throw new Error("BROWSER_USE_API_KEY is not configured");
  return new BrowserUse({ apiKey }) as unknown as BrowserUseClientLike;
}

// Recording URLs are presigned/expiring. Fetch a fresh one on demand from
// Browser Use instead of persisting the finalize-time URL.
export const getRecordingUrl = action({
  args: { runId: v.id("runs"), nodeId: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args): Promise<string | null> => {
    const identity = await requireIdentity(ctx);
    const meta = (await ctx.runQuery(internal.runScreenshots.getStepRecordingMeta, {
      runId: args.runId,
      nodeId: args.nodeId,
    })) as { ownerSubject: string; sessionId?: string } | null;
    if (!meta || meta.ownerSubject !== identity.subject) return null;
    if (!meta.sessionId) return null;

    try {
      const client = clientFromEnv();
      const { items } = await client.browsers.list({ agentSessionId: meta.sessionId });
      const browser = items.find((b) => b.status === "active") ?? items[0] ?? null;
      if (!browser?.id) return null;
      const got = await client.browsers.get(browser.id);
      if (got.recordingAvailable === false) return null;
      return got.recordingUrl ?? null;
    } catch {
      return null;
    }
  },
});
