import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";
import { presignR2, r2ConfigFromEnv } from "./r2";

// Upload/download actions live apart from the files queries/mutations so the
// generated api type for convex/files.ts resolves without a self-reference
// cycle (TS7022). Bytes never pass through this server: the browser PUTs to
// R2 directly against the presigned URL.

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error("Unauthenticated");
  }
  return identity;
}

// Identity → version/lineage row → presigned PUT URL for the browser.
export const createUpload = action({
  args: {
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
  },
  returns: v.object({
    fileId: v.id("files"),
    versionId: v.id("fileVersions"),
    version: v.number(),
    uploadUrl: v.string(),
  }),
  handler: async (ctx, args): Promise<{
    fileId: Id<"files">;
    versionId: Id<"fileVersions">;
    version: number;
    uploadUrl: string;
  }> => {
    const identity = await requireIdentity(ctx);
    // Explicit annotations break the type-inference cycle through `api`.
    const record = await ctx.runMutation(internal.files.createFileVersion, {
      subject: identity.subject,
      workflowId: args.workflowId,
      nodeId: args.nodeId,
      name: args.name,
      mimeType: args.mimeType,
      size: args.size,
    });
    const config = r2ConfigFromEnv(process.env);
    const uploadUrl = await presignR2(config, {
      objectKey: record.objectKey,
      method: "PUT",
      mimeType: args.mimeType,
    });
    return {
      fileId: record.fileId,
      versionId: record.versionId,
      version: record.version,
      uploadUrl,
    };
  },
});

// Presigned GET (short-lived) for the owner's latest uploaded version.
export const getDownloadUrl = action({
  args: { fileId: v.id("files") },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    await requireIdentity(ctx);
    // getLatestVersion is owner-scoped: it throws for non-owners and returns
    // null when no upload has completed yet.
    // Explicit annotation keeps the handler's return type independent of the
    // generated api's inference (avoids a self-reference cycle).
    const latest: {
      versionId: Id<"fileVersions">;
      version: number;
      objectKey: string;
      size: number;
      mimeType: string;
      status: "pending" | "uploaded";
    } | null = await ctx.runQuery(internal.files.getLatestVersion, {
      fileId: args.fileId,
    });
    if (!latest || latest.status !== "uploaded") {
      throw new Error("File upload not completed");
    }
    const config = r2ConfigFromEnv(process.env);
    return await presignR2(config, {
      objectKey: latest.objectKey,
      method: "GET",
      expiresSeconds: 900,
    });
  },
});
