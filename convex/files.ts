import { v } from "convex/values";
import type { DataModel, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { r2ObjectKey } from "./r2";
import { MAX_FILE_BYTES } from "../src/lib/file-caps";
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";

// File storage seams: presigned direct upload to R2 (bytes never touch the
// app), owner-scoped metadata, append-only version lineage, latest-version
// resolution for downstream steps.

type ReadDB = GenericDatabaseReader<DataModel>;
type WriteDB = GenericDatabaseWriter<DataModel>;

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error("Unauthenticated");
  }
  return identity;
}

async function getOwnedFile(
  db: ReadDB | WriteDB,
  fileId: Id<"files">,
  subject: string,
) {
  const file = await db.get(fileId);
  if (!file || file.ownerSubject !== subject) {
    throw new Error("File not found");
  }
  return file;
}

// Internal: called by the createUpload action after identity checks. Creates
// the file record (first upload) or appends a new version row linked to the
// current latest (derivedFrom lineage). Validates the size cap.
export const createFileVersion = internalMutation({
  args: {
    subject: v.string(),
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
    objectKey: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.size <= 0) {
      throw new Error("Invalid file size");
    }
    if (args.size > MAX_FILE_BYTES) {
      throw new Error("File exceeds the 50 MB limit");
    }
    const workflow = await ctx.db.get(args.workflowId);
    if (!workflow || workflow.ownerSubject !== args.subject) {
      throw new Error("Workflow not found");
    }

    const existing = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();

    const now = Date.now();
    let fileId: Id<"files">;
    let derivedFrom: Id<"fileVersions"> | undefined;
    let version: number;

    if (existing) {
      fileId = existing._id;
      version = existing.latestVersion + 1;
      const previousLatest = await ctx.db
        .query("fileVersions")
        .withIndex("by_file_version", (q) =>
          q.eq("fileId", existing._id).eq("version", existing.latestVersion),
        )
        .unique();
      derivedFrom = previousLatest?._id;
      await ctx.db.patch(existing._id, { latestVersion: version, updatedAt: now });
    } else {
      fileId = await ctx.db.insert("files", {
        ownerSubject: args.subject,
        workflowId: args.workflowId,
        nodeId: args.nodeId,
        name: args.name,
        latestVersion: 1,
        createdAt: now,
        updatedAt: now,
      });
      version = 1;
    }

    const objectKey = r2ObjectKey({
      ownerSubject: args.subject,
      workflowId: args.workflowId,
      nodeId: args.nodeId,
      fileId,
      version,
      name: args.name,
    });

    const versionId = await ctx.db.insert("fileVersions", {
      fileId,
      version,
      objectKey,
      size: args.size,
      mimeType: args.mimeType,
      derivedFrom,
      status: "pending",
      createdAt: now,
    });

    return { fileId, versionId, version, objectKey };
  },
});

// Prepare one chat attachment as a normal File-node version. Retries reuse the
// same file slot and pending version; an unrelated existing File-node upload
// is never overwritten.
export const prepareChatAttachmentImport = internalMutation({
  args: {
    subject: v.string(),
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    chatAttachmentId: v.id("chatAttachments"),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
  },
  returns: v.object({
    fileId: v.id("files"),
    nodeId: v.string(),
    versionId: v.id("fileVersions"),
    version: v.number(),
    objectKey: v.string(),
    status: v.union(v.literal("pending"), v.literal("uploaded")),
  }),
  handler: async (ctx, args) => {
    if (args.size <= 0) throw new Error("Invalid file size");
    if (args.size > MAX_FILE_BYTES) throw new Error("File exceeds the 50 MB limit");
    const workflow = await ctx.db.get(args.workflowId);
    if (!workflow || workflow.ownerSubject !== args.subject) {
      throw new Error("Workflow not found");
    }

    const previouslyImported = await ctx.db
      .query("files")
      .withIndex("by_workflow_chat_attachment", (q) =>
        q.eq("workflowId", args.workflowId).eq("sourceChatAttachmentId", args.chatAttachmentId),
      )
      .unique();
    const nodeId = previouslyImported?.nodeId ?? args.nodeId;
    const existing = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", nodeId),
      )
      .unique();

    if (existing && existing.sourceChatAttachmentId !== args.chatAttachmentId) {
      throw new Error("This File node already has a different attachment. Choose an empty File node.");
    }

    if (existing) {
      const importedVersion = await ctx.db
        .query("fileVersions")
        .withIndex("by_file_chat_attachment", (q) =>
          q.eq("fileId", existing._id).eq("sourceChatAttachmentId", args.chatAttachmentId),
        )
        .first();
      if (importedVersion) {
        return {
          fileId: existing._id,
          nodeId,
          versionId: importedVersion._id,
          version: importedVersion.version,
          objectKey: importedVersion.objectKey,
          status: importedVersion.status,
        };
      }
    }

    const now = Date.now();
    const fileId = existing?._id ?? await ctx.db.insert("files", {
      ownerSubject: args.subject,
      workflowId: args.workflowId,
      nodeId,
      name: args.name,
      sourceChatAttachmentId: args.chatAttachmentId,
      latestVersion: 0,
      createdAt: now,
      updatedAt: now,
    });
    const version = (existing?.latestVersion ?? 0) + 1;
    const objectKey = r2ObjectKey({
      ownerSubject: args.subject,
      workflowId: String(args.workflowId),
      nodeId: nodeId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "file-node",
      fileId,
      version,
      name: args.name,
    });
    const versionId = await ctx.db.insert("fileVersions", {
      fileId,
      version,
      objectKey,
      size: args.size,
      mimeType: args.mimeType,
      sourceChatAttachmentId: args.chatAttachmentId,
      status: "pending",
      createdAt: now,
    });
    await ctx.db.patch(fileId, { latestVersion: version, updatedAt: now });

    return { fileId, nodeId, versionId, version, objectKey, status: "pending" as const };
  },
});

export const markChatAttachmentImportUploaded = internalMutation({
  args: {
    fileId: v.id("files"),
    versionId: v.id("fileVersions"),
    chatAttachmentId: v.id("chatAttachments"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const version = await ctx.db.get(args.versionId);
    if (
      !version ||
      version.fileId !== args.fileId ||
      version.sourceChatAttachmentId !== args.chatAttachmentId
    ) {
      throw new Error("Imported file version was not found");
    }
    if (version.status !== "uploaded") {
      await ctx.db.patch(version._id, { status: "uploaded" });
    }
    return null;
  },
});

export const hasUploadedChatAttachmentForNode = internalQuery({
  args: {
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    chatAttachmentId: v.id("chatAttachments"),
    subject: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const file = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();
    if (
      !file ||
      file.ownerSubject !== args.subject ||
      file.sourceChatAttachmentId !== args.chatAttachmentId
    ) {
      return false;
    }
    const importedVersion = await ctx.db
      .query("fileVersions")
      .withIndex("by_file_chat_attachment", (q) =>
        q.eq("fileId", file._id).eq("sourceChatAttachmentId", args.chatAttachmentId),
      )
      .first();
    return importedVersion?.status === "uploaded";
  },
});

// Owner marks a version uploaded after the browser finished the PUT.
export const completeUpload = mutation({
  args: { versionId: v.id("fileVersions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const version = await ctx.db.get(args.versionId);
    if (!version) {
      throw new Error("Version not found");
    }
    await getOwnedFile(ctx.db, version.fileId, identity.subject);
    await ctx.db.patch(args.versionId, { status: "uploaded" });
    return null;
  },
});

// Metadata for a node's file attachment (owner-scoped).
export const listForNode = query({
  args: { workflowId: v.id("workflows"), nodeId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      fileId: v.id("files"),
      name: v.string(),
      latestVersion: v.number(),
      updatedAt: v.number(),
      latest: v.object({
        versionId: v.id("fileVersions"),
        version: v.number(),
        size: v.number(),
        mimeType: v.string(),
        status: v.union(v.literal("pending"), v.literal("uploaded")),
        derivedFrom: v.optional(v.id("fileVersions")),
      }),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }
    const file = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();
    if (!file || file.ownerSubject !== identity.subject) {
      return null;
    }
    const latest = await ctx.db
      .query("fileVersions")
      .withIndex("by_file_version", (q) =>
        q.eq("fileId", file._id).eq("version", file.latestVersion),
      )
      .unique();
    if (!latest) {
      return null;
    }
    return {
      fileId: file._id,
      name: file.name,
      latestVersion: file.latestVersion,
      updatedAt: file.updatedAt,
      latest: {
        versionId: latest._id,
        version: latest.version,
        size: latest.size,
        mimeType: latest.mimeType,
        status: latest.status,
        derivedFrom: latest.derivedFrom,
      },
    };
  },
});

// Append-only history for one file (owner-scoped).
export const listVersions = query({
  args: { fileId: v.id("files") },
  returns: v.array(
    v.object({
      versionId: v.id("fileVersions"),
      version: v.number(),
      size: v.number(),
      mimeType: v.string(),
      status: v.union(v.literal("pending"), v.literal("uploaded")),
      derivedFrom: v.optional(v.id("fileVersions")),
      sourceVersionIds: v.optional(v.array(v.id("fileVersions"))),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return [];
    }
    // A deleted (or foreign) file yields an empty history instead of throwing:
    // this query runs during render in FilePreviewModal, where a throw would
    // crash the whole editor page.
    const file = await ctx.db.get(args.fileId);
    if (!file || file.ownerSubject !== identity.subject) {
      return [];
    }
    const versions = await ctx.db
      .query("fileVersions")
      .withIndex("by_file_version", (q) => q.eq("fileId", args.fileId))
      .order("asc")
      .collect();
    return versions.map((row) => ({
      versionId: row._id,
      version: row.version,
      size: row.size,
      mimeType: row.mimeType,
      status: row.status,
      derivedFrom: row.derivedFrom,
      sourceVersionIds: row.sourceVersionIds,
      createdAt: row.createdAt,
    }));
  },
});

// Internal: one specific version row, for owner-checked presigning of version
// history previews. Rejects versions that belong to a different file.
export const getVersionForOwner = internalQuery({
  args: { fileId: v.id("files"), versionId: v.id("fileVersions"), subject: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("fileVersions"),
      version: v.number(),
      objectKey: v.string(),
      size: v.number(),
      mimeType: v.string(),
      status: v.union(v.literal("pending"), v.literal("uploaded")),
    }),
  ),
  handler: async (ctx, args) => {
    const file = await ctx.db.get(args.fileId);
    if (!file || file.ownerSubject !== args.subject) return null;
    const version = await ctx.db.get(args.versionId);
    if (!version || version.fileId !== args.fileId) return null;
    return {
      versionId: version._id,
      version: version.version,
      objectKey: version.objectKey,
      size: version.size,
      mimeType: version.mimeType,
      status: version.status,
    };
  },
});

// Newest *uploaded* version (pending uploads are not usable yet). Shared by
// the internal owner-checked helpers below.
async function latestUploadedVersion(db: ReadDB, fileId: Id<"files">) {
  const versions = await db
    .query("fileVersions")
    .withIndex("by_file_version", (q) => q.eq("fileId", fileId))
    .order("desc")
    .collect();
  return versions.find((row) => row.status === "uploaded") ?? null;
}

// Internal, subject-arg owner checks: workflow actions run without a user
// identity, so ownership is verified against the run's ownerSubject instead.
export const getLatestVersionForOwner = internalQuery({
  args: { fileId: v.id("files"), subject: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("fileVersions"),
      version: v.number(),
      objectKey: v.string(),
      size: v.number(),
      mimeType: v.string(),
      status: v.union(v.literal("pending"), v.literal("uploaded")),
      name: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const file = await ctx.db.get(args.fileId);
    if (!file || file.ownerSubject !== args.subject) return null;
    const latest = await latestUploadedVersion(ctx.db, args.fileId);
    if (!latest) return null;
    return {
      versionId: latest._id,
      version: latest.version,
      objectKey: latest.objectKey,
      size: latest.size,
      mimeType: latest.mimeType,
      status: latest.status,
      name: file.name,
    };
  },
});

// Internal: the uploaded file on a node, for file nodes consumed by
// downstream Process File steps (one file per node slot).
export const listUploadedForNode = internalQuery({
  args: { workflowId: v.id("workflows"), nodeId: v.string(), subject: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      fileId: v.id("files"),
      name: v.string(),
      mimeType: v.string(),
      versionId: v.id("fileVersions"),
      size: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const file = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();
    if (!file || file.ownerSubject !== args.subject) return null;
    const latest = await latestUploadedVersion(ctx.db, file._id);
    if (!latest) return null;
    return {
      fileId: file._id,
      name: file.name,
      mimeType: latest.mimeType,
      versionId: latest._id,
      size: latest.size,
    };
  },
});

// Internal: node-slot metadata for owner-checked run/modal actions.
export const getFileMeta = internalQuery({
  args: { fileId: v.id("files"), subject: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      workflowId: v.id("workflows"),
      nodeId: v.string(),
      name: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const file = await ctx.db.get(args.fileId);
    if (!file || file.ownerSubject !== args.subject) return null;
    return { workflowId: file.workflowId, nodeId: file.nodeId, name: file.name };
  },
});

// Internal: drop a pending output version whose upload failed, so lineage
// history only shows versions that actually exist in R2.
export const discardPendingVersion = internalMutation({
  args: { versionId: v.id("fileVersions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const version = await ctx.db.get(args.versionId);
    if (!version || version.status !== "pending") return null;
    await ctx.db.delete(args.versionId);
    return null;
  },
});

export const deleteForNode = mutation({
  args: { workflowId: v.id("workflows"), nodeId: v.string() },
  returns: v.object({ objectKeys: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const file = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();
    if (!file || file.ownerSubject !== identity.subject) {
      throw new Error("File not found");
    }
    const versions = await ctx.db
      .query("fileVersions")
      .withIndex("by_file_version", (q) => q.eq("fileId", file._id))
      .collect();
    for (const version of versions) {
      await ctx.db.delete(version._id);
    }
    await ctx.db.delete(file._id);
    return { objectKeys: versions.map((v) => v.objectKey) };
  },
});

// Internal: create an output file version for a Process File node. The new
// version links back to its input version(s) (derivedFrom = primary input,
// sourceVersionIds = every input); the input files are never modified.
export const createDerivedFileVersion = internalMutation({
  args: {
    subject: v.string(),
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    derivedFrom: v.id("fileVersions"),
    sourceVersionIds: v.array(v.id("fileVersions")),
  },
  returns: v.object({
    fileId: v.id("files"),
    versionId: v.id("fileVersions"),
    version: v.number(),
    objectKey: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.size <= 0) throw new Error("Invalid file size");
    if (args.size > MAX_FILE_BYTES) throw new Error("File exceeds the 50 MB limit");
    const workflow = await ctx.db.get(args.workflowId);
    if (!workflow || workflow.ownerSubject !== args.subject) {
      throw new Error("Workflow not found");
    }
    const existing = await ctx.db
      .query("files")
      .withIndex("by_workflow_node", (q) =>
        q.eq("workflowId", args.workflowId).eq("nodeId", args.nodeId),
      )
      .unique();
    const now = Date.now();
    let fileId: Id<"files">;
    let version: number;
    if (existing) {
      fileId = existing._id;
      version = existing.latestVersion + 1;
      await ctx.db.patch(existing._id, { latestVersion: version, updatedAt: now });
    } else {
      fileId = await ctx.db.insert("files", {
        ownerSubject: args.subject,
        workflowId: args.workflowId,
        nodeId: args.nodeId,
        name: args.name,
        latestVersion: 1,
        createdAt: now,
        updatedAt: now,
      });
      version = 1;
    }
    const objectKey = r2ObjectKey({
      ownerSubject: args.subject,
      workflowId: args.workflowId,
      nodeId: args.nodeId,
      fileId,
      version,
      name: args.name,
    });
    const versionId = await ctx.db.insert("fileVersions", {
      fileId,
      version,
      objectKey,
      size: args.size,
      mimeType: args.mimeType,
      derivedFrom: args.derivedFrom,
      sourceVersionIds: args.sourceVersionIds,
      status: "pending",
      createdAt: now,
    });
    return { fileId, versionId, version, objectKey };
  },
});

// Internal: mark a version uploaded after the run action finished its PUT.
export const markVersionUploaded = internalMutation({
  args: { versionId: v.id("fileVersions"), subject: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const version = await ctx.db.get(args.versionId);
    if (!version) throw new Error("Version not found");
    const file = await ctx.db.get(version.fileId);
    if (!file || file.ownerSubject !== args.subject) {
      throw new Error("File not found");
    }
    await ctx.db.patch(args.versionId, { status: "uploaded" });
    return null;
  },
});

// Latest version resolution for downstream steps and reruns. Prefers the
// newest *uploaded* version (a pending upload is not usable yet). Internal:
// consumed server-side (download presigning, future runners), never by clients.
export const getLatestVersion = internalQuery({
  args: { fileId: v.id("files") },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("fileVersions"),
      version: v.number(),
      objectKey: v.string(),
      size: v.number(),
      mimeType: v.string(),
      status: v.union(v.literal("pending"), v.literal("uploaded")),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }
    await getOwnedFile(ctx.db, args.fileId, identity.subject);
    const versions = await ctx.db
      .query("fileVersions")
      .withIndex("by_file_version", (q) => q.eq("fileId", args.fileId))
      .order("desc")
      .collect();
    const latest = versions.find((row) => row.status === "uploaded");
    if (!latest) {
      return null;
    }
    return {
      versionId: latest._id,
      version: latest.version,
      objectKey: latest.objectKey,
      size: latest.size,
      mimeType: latest.mimeType,
      status: latest.status,
    };
  },
});

