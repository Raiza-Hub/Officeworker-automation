import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { DataModel, Id } from "./_generated/dataModel";
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";
import type { CustomInput, WorkflowGraph } from "../src/lib/workflow-graph";
import { vaultRef } from "../src/lib/vault-ref";

// Secret vault storage: owner-scoped rows keyed by (workflow, node, input).
// Ciphertext is opaque AES-256-GCM bytes; plaintext is never stored here and
// only ever exists inside the execution path (internal resolve action).

type ReadDB = GenericDatabaseReader<DataModel>;
type WriteDB = GenericDatabaseWriter<DataModel>;

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

async function requireOwnedWorkflow(
  ctx: { db: ReadDB | WriteDB; auth: { getUserIdentity: () => Promise<{ subject: string } | null> } },
  workflowId: Id<"workflows">,
) {
  const identity = await requireIdentity(ctx);
  const workflow = await ctx.db.get(workflowId);
  if (!workflow || workflow.ownerSubject !== identity.subject) {
    throw new Error("Workflow not found");
  }
  return { identity, workflow };
}

// Finds the vault row for a (workflowId, nodeId, inputId) slot, if any.
export async function findSlotRow(
  db: ReadDB,
  workflowId: string,
  nodeId: string,
  inputId: string,
) {
  const rows = await db
    .query("secrets")
    .withIndex("by_workflow", (q) => q.eq("workflowId", workflowId as never))
    .collect();
  return rows.find((row) => row.nodeId === nodeId && row.inputId === inputId) ?? null;
}

// Internal: called by the setSecret action after identity checks and encryption.
// Upserts the slot (replace = patch the same row) and returns the row id used
// to build the "vault:<id>" reference.
export const upsert = internalMutation({
  args: {
    ownerSubject: v.string(),
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    inputId: v.string(),
    ciphertext: v.string(),
    keyVersion: v.number(),
  },
  returns: v.id("secrets"),
  handler: async (ctx, args) => {
    const existing = await findSlotRow(ctx.db, args.workflowId, args.nodeId, args.inputId);
    const now = Date.now();
    if (existing) {
      if (existing.ownerSubject !== args.ownerSubject) throw new Error("Workflow not found");
      await ctx.db.patch(existing._id, {
        ciphertext: args.ciphertext,
        keyVersion: args.keyVersion,
        updatedAt: now,
      });
      return existing._id;
    }
    return await ctx.db.insert("secrets", { ...args, createdAt: now, updatedAt: now });
  },
});

// Internal (execution path): raw vault rows for the resolve action, including
// ciphertext. Owner subject lives on each row and keys the decryption subkey.
export const listRowsForWorkflow = internalQuery({
  args: { workflowId: v.id("workflows") },
  returns: v.array(
    v.object({
      _id: v.id("secrets"),
      ownerSubject: v.string(),
      ciphertext: v.string(),
      keyVersion: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("secrets")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .collect();
    return rows.map((row) => ({
      _id: row._id,
      ownerSubject: row.ownerSubject,
      ciphertext: row.ciphertext,
      keyVersion: row.keyVersion,
    }));
  },
});

// Owner-facing metadata for a workflow's vault slots. Never returns plaintext
// or the ciphertext itself.
export const listForWorkflow = query({
  args: { workflowId: v.id("workflows") },
  returns: v.array(
    v.object({
      nodeId: v.string(),
      inputId: v.string(),
      keyVersion: v.number(),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const rows = await ctx.db
      .query("secrets")
      .withIndex("by_workflow", (q) => q.eq("workflowId", args.workflowId))
      .collect();
    return rows
      .filter((row) => row.ownerSubject === identity.subject)
      .map((row) => ({
        nodeId: row.nodeId,
        inputId: row.inputId,
        keyVersion: row.keyVersion,
        updatedAt: row.updatedAt,
      }));
  },
});

// Replace/delete a secret at any time. Delete empties the input on the client
// and leaves the workflow document's reference dangling-free (client clears it).
export const deleteSecret = mutation({
  args: { workflowId: v.id("workflows"), nodeId: v.string(), inputId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { identity } = await requireOwnedWorkflow(ctx, args.workflowId);
    const row = await findSlotRow(ctx.db, args.workflowId, args.nodeId, args.inputId);
    if (!row || row.ownerSubject !== identity.subject) return null;
    await ctx.db.delete(row._id);
    // Deletion empties the input in the saved workflow document too, so the
    // stored graph never keeps a dangling vault reference.
    const workflow = await ctx.db.get(args.workflowId);
    const graph = workflow?.graph as WorkflowGraph | undefined;
    const staleRef = vaultRef(String(row._id));
    let changed = false;
    for (const node of graph?.nodes ?? []) {
      const inputs = (node.data as { inputs?: CustomInput[] }).inputs ?? [];
      for (const input of inputs) {
        if (input.value === staleRef) {
          input.value = "";
          changed = true;
        }
      }
    }
    if (changed && workflow) {
      await ctx.db.patch(args.workflowId, { graph, updatedAt: Date.now() });
    }
    return null;
  },
});
