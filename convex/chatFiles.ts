import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_FILE_BYTES } from "../src/lib/file-caps";
import { r2ConfigFromEnv, r2ObjectKey, presignR2 } from "./r2";

const workflowIdArg = v.id("workflows");

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

export const record = internalMutation({
  args: {
    ownerSubject: v.string(),
    workflowId: workflowIdArg,
    name: v.string(),
    mediaType: v.string(),
    size: v.number(),
    objectKey: v.string(),
  },
  returns: v.id("chatAttachments"),
  handler: async (ctx, args) => {
    return await ctx.db.insert("chatAttachments", { ...args, createdAt: Date.now() });
  },
});

export const getForOwner = query({
  args: { id: v.id("chatAttachments") },
  returns: v.union(
    v.object({
      _id: v.id("chatAttachments"),
      name: v.string(),
      mediaType: v.string(),
      size: v.number(),
      objectKey: v.string(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const row = await ctx.db.get(args.id);
    if (!row || row.ownerSubject !== identity.subject) return null;
    return { _id: row._id, name: row.name, mediaType: row.mediaType, size: row.size, objectKey: row.objectKey };
  },
});

// Internal owner/workflow checked source metadata used to promote a chat
// attachment into a workflow File node.
export const getForWorkflowImport = internalQuery({
  args: {
    id: v.id("chatAttachments"),
    workflowId: workflowIdArg,
    subject: v.string(),
  },
  returns: v.union(
    v.object({ name: v.string(), mediaType: v.string(), size: v.number(), objectKey: v.string() }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.ownerSubject !== args.subject || row.workflowId !== args.workflowId) return null;
    return { name: row.name, mediaType: row.mediaType, size: row.size, objectKey: row.objectKey };
  },
});

// Presigned PUT for a chat attachment. The object key is scoped by owner/workflow/chat.
export const createUpload = action({
  args: {
    workflowId: workflowIdArg,
    name: v.string(),
    mediaType: v.string(),
    size: v.number(),
  },
  returns: v.object({
    attachmentId: v.id("chatAttachments"),
    key: v.string(),
    uploadUrl: v.string(),
    headers: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, args): Promise<{ attachmentId: Id<"chatAttachments">; key: string; uploadUrl: string; headers: Record<string, string> }> => {
    const identity = await requireIdentity(ctx);
    const workflow = await ctx.runQuery(internal.workflows.getForOwner, { id: args.workflowId, ownerSubject: identity.subject });
    if (!workflow) throw new Error("Workflow not found");
    if (args.size <= 0 || args.size > MAX_FILE_BYTES) throw new Error("File exceeds 50 MB limit");
    const safeName = args.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "file";
    const objectKey = r2ObjectKey({
      ownerSubject: identity.subject,
      workflowId: String(args.workflowId),
      nodeId: "chat",
      fileId: String(Date.now()),
      version: 1,
      name: safeName,
    });
    const config = r2ConfigFromEnv(process.env);
    const mimeType = args.mediaType || "application/octet-stream";
    const uploadUrl = await presignR2(config, { objectKey, method: "PUT", mimeType });
    const attachmentId: Id<"chatAttachments"> = await ctx.runMutation(internal.chatFiles.record, {
      ownerSubject: identity.subject,
      workflowId: args.workflowId,
      name: args.name,
      mediaType: mimeType,
      size: args.size,
      objectKey,
    });
    return { attachmentId, key: String(attachmentId), uploadUrl, headers: { "Content-Type": mimeType } };
  },
});
