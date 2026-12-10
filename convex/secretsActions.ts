"use node";

import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { decryptSecret, encryptSecret, masterKeyFromEnv, vaultRef } from "../src/lib/secret-vault";

// Node-runtime actions for the credential vault. Encryption/decryption needs
// node:crypto, so only actions may live here (Convex runtime restriction).

async function requireIdentity(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity;
}

// Encrypt and upsert a secret for a (workflow, node, input) slot. Returns the
// opaque reference the workflow document must store instead of plaintext.
export const setSecret = action({
  args: {
    workflowId: v.id("workflows"),
    nodeId: v.string(),
    inputId: v.string(),
    plaintext: v.string(),
  },
  returns: v.object({ ref: v.string() }),
  handler: async (ctx, args): Promise<{ ref: string }> => {
    const identity = await requireIdentity(ctx);
    const workflow = await ctx.runQuery(internal.workflows.getForOwner, {
      id: args.workflowId,
      ownerSubject: identity.subject,
    });
    if (!workflow) throw new Error("Workflow not found");
    if (!args.plaintext.trim()) throw new Error("Secret value is empty");
    const { ciphertext, keyVersion } = encryptSecret({
      plaintext: args.plaintext,
      ownerSubject: identity.subject,
      masterKeyBase64: masterKeyFromEnv(process.env),
    });
    const secretId: Id<"secrets"> = await ctx.runMutation(internal.secrets.upsert, {
      ownerSubject: identity.subject,
      workflowId: args.workflowId,
      nodeId: args.nodeId,
      inputId: args.inputId,
      ciphertext,
      keyVersion,
    });
    return { ref: vaultRef(String(secretId)) };
  },
});

// Execution path only (internal): resolve vault references to plaintext for a
// workflow. Never exposed as a public API; the run engine consumes this.
export const resolveForRun = internalAction({
  args: { workflowId: v.id("workflows"), refs: v.array(v.string()) },
  returns: v.record(v.string(), v.string()),
  handler: async (ctx, args): Promise<Record<string, string>> => {
    const rows = await ctx.runQuery(internal.secrets.listRowsForWorkflow, {
      workflowId: args.workflowId,
    });
    const wanted = new Set(args.refs);
    const masterKeyBase64 = masterKeyFromEnv(process.env);
    const out: Record<string, string> = {};
    for (const row of rows) {
      const ref = vaultRef(String(row._id));
      if (!wanted.has(ref)) continue;
      out[ref] = decryptSecret({
        ciphertext: row.ciphertext,
        ownerSubject: row.ownerSubject,
        masterKeyBase64,
      });
    }
    return out;
  },
});
