import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// App-level schema. Better Auth tables live in the locally installed
// convex/betterAuth component (convex/betterAuth/schema.ts).
export default defineSchema({
  // App-level user record, synced from the authenticated identity on first
  // sign-in (and kept fresh by Better Auth triggers).
  users: defineTable({
    subject: v.string(),
    authId: v.optional(v.string()),
    email: v.string(),
    name: v.string(),
    imageUrl: v.union(v.null(), v.string()),
    createdAt: v.number(),
  })
    .index("by_subject", ["subject"])
    .index("by_authId", ["authId"]),

  // Per-user workspace root. All workflows/runs/files are scoped through it.
  workspaces: defineTable({
    ownerSubject: v.string(),
    name: v.string(),
    createdAt: v.number(),
  }).index("by_owner", ["ownerSubject"]),

  // Workflow graph definitions. Owned by a user; graph is validated against
  // the shared Zod contract (src/lib/workflow-graph.ts) before every save.
  workflows: defineTable({
    ownerSubject: v.string(),
    name: v.string(),
    graph: v.any(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_owner", ["ownerSubject"]),

  // A file attached to a workflow node. The rows hold metadata only; bytes
  // live in R2 (presigned direct upload, never proxied through the app).
  files: defineTable({
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    name: v.string(),
    sourceChatAttachmentId: v.optional(v.id("chatAttachments")),
    latestVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerSubject"])
    .index("by_workflow_node", ["workflowId", "nodeId"])
    .index("by_workflow_chat_attachment", ["workflowId", "sourceChatAttachmentId"]),

  // Append-only version rows. Each version is its own R2 object; derived or
  // replacement copies link back to the version they came from.
  fileVersions: defineTable({
    fileId: v.id("files"),
    version: v.number(),
    objectKey: v.string(),
    size: v.number(),
    mimeType: v.string(),
    derivedFrom: v.optional(v.id("fileVersions")),
    sourceChatAttachmentId: v.optional(v.id("chatAttachments")),
    // Full lineage for multi-input processing (e.g. Process File outputs).
    sourceVersionIds: v.optional(v.array(v.id("fileVersions"))),
    status: v.union(v.literal("pending"), v.literal("uploaded")),
    createdAt: v.number(),
  })
    .index("by_file_version", ["fileId", "version"])
    .index("by_file_chat_attachment", ["fileId", "sourceChatAttachmentId"]),

  workflowChatMessages: defineTable({
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    text: v.string(),
    attachments: v.optional(
      v.array(
        v.object({
          key: v.string(),
          name: v.string(),
          mediaType: v.string(),
          size: v.number(),
        }),
      ),
    ),
    createdAt: v.number(),
  }).index("by_workflow", ["workflowId"]),

  chatAttachments: defineTable({
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    name: v.string(),
    mediaType: v.string(),
    size: v.number(),
    objectKey: v.string(),
    createdAt: v.number(),
  }).index("by_workflow", ["workflowId"]),

  // Server-side credential vault: AES-256-GCM ciphertext per user/workflow/
  // node/input slot. The workflow graph stores only "vault:<id>" references;
  // plaintext exists solely inside the execution path (internal resolve).
  secrets: defineTable({
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    inputId: v.string(),
    ciphertext: v.string(),
    keyVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_workflow", ["workflowId"])
    .index("by_owner", ["ownerSubject"]),

  // Durable workflow runs. A run snapshots the graph at start so execution is
  // deterministic even if the workflow is edited later.
  runs: defineTable({
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    workflowName: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("succeeded"),
      v.literal("failed"),
    ),
    graph: v.any(),
    workflowRunId: v.optional(v.string()),
    browserProfileId: v.optional(v.string()),
    browserSessionId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    .index("by_workflow", ["workflowId"])
    .index("by_owner", ["ownerSubject"]),

  // Per-node execution records for a run. Logs/output are persisted so the UI
  // can show them live and after completion; status drives canvas coloring.
  runSteps: defineTable({
    runId: v.id("runs"),
    ownerSubject: v.string(),
    nodeId: v.string(),
    nodeType: v.string(),
    label: v.string(),
    order: v.number(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("awaiting_approval"),
      v.literal("succeeded"),
      v.literal("failed"),
      v.literal("rejected"),
      v.literal("skipped"),
    ),
    logs: v.array(v.string()),
    output: v.optional(v.any()),
    error: v.optional(v.string()),
    artifacts: v.optional(
      v.object({
        browserRunId: v.optional(v.string()),
        sessionId: v.optional(v.string()),
        profileId: v.optional(v.string()),
        recordingUrl: v.optional(v.union(v.string(), v.null())),
        // R2 object key for the last screenshot (owner-scoped serving).
        screenshotKey: v.optional(v.string()),
        // Legacy pre-R2 data URLs from runs before this change.
        lastScreenshotUrl: v.optional(v.union(v.string(), v.null())),
      }),
    ),
    attempts: v.number(),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_run_order", ["runId", "order"]),

  // Test/support seam: counts real executeNode side effects per (run,node) so
  // idempotent resume can be asserted without duplicating external work.
  runStepExecutions: defineTable({
    runId: v.id("runs"),
    nodeId: v.string(),
    count: v.number(),
  }).index("by_run_node", ["runId", "nodeId"]),
});
