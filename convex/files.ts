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
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return [];
    }
    await getOwnedFile(ctx.db, args.fileId, identity.subject);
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
      createdAt: row.createdAt,
    }));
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

