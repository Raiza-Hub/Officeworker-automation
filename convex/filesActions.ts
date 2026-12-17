import { v } from "convex/values";
import { internal, api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";
import { MAX_FILE_BYTES } from "../src/lib/file-caps";
import { copyR2Object, deleteR2Object, presignR2, r2ConfigFromEnv } from "./r2";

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

export const importChatAttachment = action({
  args: {
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    chatAttachmentId: v.id("chatAttachments"),
  },
  returns: v.object({
    fileId: v.id("files"),
    nodeId: v.string(),
    versionId: v.id("fileVersions"),
    version: v.number(),
  }),
  handler: async (ctx, args): Promise<{
    fileId: Id<"files">;
    nodeId: string;
    versionId: Id<"fileVersions">;
    version: number;
  }> => {
    const identity = await requireIdentity(ctx);
    const source = await ctx.runQuery(internal.chatFiles.getForWorkflowImport, {
      id: args.chatAttachmentId,
      workflowId: args.workflowId,
      subject: identity.subject,
    });
    if (!source) throw new Error("Chat attachment not found for this workflow");
    if (source.size <= 0 || source.size > MAX_FILE_BYTES) {
      throw new Error("Chat attachment exceeds the 50 MB limit");
    }

    const target = await ctx.runMutation(internal.files.prepareChatAttachmentImport, {
      subject: identity.subject,
      workflowId: args.workflowId,
      nodeId: args.nodeId,
      chatAttachmentId: args.chatAttachmentId,
      name: source.name,
      mimeType: source.mediaType || "application/octet-stream",
      size: source.size,
    });

    if (target.status !== "uploaded") {
      const config = r2ConfigFromEnv(process.env);
      await copyR2Object(config, {
        sourceObjectKey: source.objectKey,
        destinationObjectKey: target.objectKey,
      });
      await ctx.runMutation(internal.files.markChatAttachmentImportUploaded, {
        fileId: target.fileId,
        versionId: target.versionId,
        chatAttachmentId: args.chatAttachmentId,
      });
    }

    return {
      fileId: target.fileId,
      nodeId: target.nodeId,
      versionId: target.versionId,
      version: target.version,
    };
  },
});

// Manual edits from the preview modal become a NEW lineage version: the
// action derives it from the file's current latest and returns a presigned
// PUT so the browser uploads bytes directly to R2 (action args cap at ~1 MiB,
// well under the 50 MB file limit). The client then calls files.completeUpload
// (owner-checked) to mark it uploaded, making it the latest version that
// downstream steps and reruns resolve to.
export const beginEditedSave = action({
  args: {
    fileId: v.id("files"),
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
    if (args.size <= 0) throw new Error("Invalid file bytes");
    if (args.size > MAX_FILE_BYTES) {
      throw new Error(`Edited file exceeds the ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB limit`);
    }
    const meta = (await ctx.runQuery(internal.files.getFileMeta, {
      fileId: args.fileId,
      subject: identity.subject,
    })) as { workflowId: Id<"workflows">; nodeId: string; name: string } | null;
    if (!meta) throw new Error("File not found");
    const config = r2ConfigFromEnv(process.env);
    const record = await ctx.runMutation(internal.files.createFileVersion, {
      subject: identity.subject,
      workflowId: meta.workflowId,
      nodeId: meta.nodeId,
      name: meta.name,
      mimeType: args.mimeType,
      size: args.size,
    });
    const uploadUrl = await presignR2(config, {
      objectKey: record.objectKey,
      method: "PUT",
      mimeType: args.mimeType,
    });
    return { fileId: record.fileId, versionId: record.versionId, version: record.version, uploadUrl };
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

// Presigned GET (short-lived) for one specific version, so version history
// can preview older lineage entries. Owner-checked via getVersionForOwner.
export const getVersionDownloadUrl = action({
  args: { fileId: v.id("files"), versionId: v.id("fileVersions") },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const identity = await requireIdentity(ctx);
    const version = await ctx.runQuery(internal.files.getVersionForOwner, {
      fileId: args.fileId,
      versionId: args.versionId,
      subject: identity.subject,
    });
    if (!version || version.status !== "uploaded") {
      throw new Error("File version not available");
    }
    const config = r2ConfigFromEnv(process.env);
    return await presignR2(config, {
      objectKey: version.objectKey,
      method: "GET",
      expiresSeconds: 900,
    });
  },
});

export const deleteFile = action({
  args: { workflowId: v.id("workflows"), nodeId: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    await requireIdentity(ctx);
    const { objectKeys } = await ctx.runMutation(api.files.deleteForNode, {
      workflowId: args.workflowId,
      nodeId: args.nodeId,
    });
    const config = r2ConfigFromEnv(process.env);
    await Promise.all(objectKeys.map((objectKey) => deleteR2Object(config, objectKey)));
    return null;
  },
});
