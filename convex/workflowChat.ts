import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

async function requireOwnedWorkflow(
  ctx: { db: any; auth: { getUserIdentity: () => Promise<{ subject: string } | null> } },
  workflowId: any,
) {
  const identity = await requireIdentity(ctx);
  const workflow = await ctx.db.get(workflowId);
  if (!workflow || workflow.ownerSubject !== identity.subject) {
    throw new Error("Workflow not found");
  }
  return { identity, workflow };
}

const attachmentValidator = v.object({
  key: v.string(),
  name: v.string(),
  mediaType: v.string(),
  size: v.number(),
});

export const listForWorkflow = query({
  args: { workflowId: v.id("workflows") },
  returns: v.array(
    v.object({
      _id: v.id("workflowChatMessages"),
      _creationTime: v.number(),
      role: v.union(v.literal("user"), v.literal("assistant")),
      text: v.string(),
      attachments: v.optional(v.array(attachmentValidator)),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const workflow = await ctx.db.get(args.workflowId);
    if (!workflow || workflow.ownerSubject !== identity.subject) return [];
    const rows = await ctx.db
      .query("workflowChatMessages")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .order("asc")
      .collect();
    return rows.map((row) => ({
      _id: row._id,
      _creationTime: row._creationTime,
      role: row.role,
      text: row.text,
      attachments: row.attachments,
      createdAt: row.createdAt,
    }));
  },
});

export const addMessage = mutation({
  args: {
    workflowId: v.id("workflows"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    text: v.string(),
    attachments: v.optional(v.array(attachmentValidator)),
  },
  returns: v.id("workflowChatMessages"),
  handler: async (ctx, args) => {
    const { identity } = await requireOwnedWorkflow(ctx, args.workflowId);
    return await ctx.db.insert("workflowChatMessages", {
      ownerSubject: identity.subject,
      workflowId: args.workflowId,
      role: args.role,
      text: args.text,
      attachments: args.attachments,
      createdAt: Date.now(),
    });
  },
});

// Regenerate support: replace the newest assistant message's text in place
// (keep-until-replaced) or insert one when no assistant row exists yet. The
// user message row is never touched.
export const replaceLatestAssistant = mutation({
  args: { workflowId: v.id("workflows"), text: v.string() },
  returns: v.id("workflowChatMessages"),
  handler: async (ctx, args) => {
    const { identity } = await requireOwnedWorkflow(ctx, args.workflowId);
    const rows = await ctx.db
      .query("workflowChatMessages")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .order("desc")
      .collect();
    const latestAssistant = rows.find((row) => row.role === "assistant");
    if (latestAssistant) {
      await ctx.db.patch(latestAssistant._id, { text: args.text });
      return latestAssistant._id;
    }
    return await ctx.db.insert("workflowChatMessages", {
      ownerSubject: identity.subject,
      workflowId: args.workflowId,
      role: "assistant",
      text: args.text,
      createdAt: Date.now(),
    });
  },
});

export const clear = mutation({
  args: { workflowId: v.id("workflows") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnedWorkflow(ctx, args.workflowId);
    const rows = await ctx.db
      .query("workflowChatMessages")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .collect();
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    return null;
  },
});
