import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";
import { vaultRef } from "../src/lib/secret-vault";

const modules = import.meta.glob("./**/*.*s");

const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

const MASTER = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
process.env.SECRET_VAULT_KEY = MASTER;

function nodeWithSecret(value: string) {
  return {
    id: "browser-1",
    type: "browser-task" as const,
    position: { x: 0, y: 0 },
    data: {
      ...createDefaultNodeData("browser-task"),
      goal: "Log in",
      allowedOrigins: "",
      inputs: [{ id: "pw", label: "Password", type: "secret" as const, value }],
    },
  };
}

async function createWorkflow(t: ReturnType<typeof convexTest>, identity: typeof identityA) {
  return await t.withIdentity(identity).mutation(api.workflows.create, { name: "Flow" });
}

describe("secrets vault", () => {
  let t: ReturnType<typeof convexTest>;
  let workflowId: Id<"workflows">;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    workflowId = await createWorkflow(t, identityA);
  });

  it("stores an encrypted secret and returns a vault reference (not plaintext)", async () => {
    const asA = t.withIdentity(identityA);
    const result = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "hunter2",
    });

    expect(result.ref).toMatch(/^vault:/);
    expect(result.ref).not.toContain("hunter2");

    // Slot metadata via the owner query (no ciphertext, by design).
    const slots = await asA.query(api.secrets.listForWorkflow, { workflowId });
    expect(slots).toHaveLength(1);
    expect(slots[0].nodeId).toBe("browser-1");
    expect(slots[0].inputId).toBe("pw");
    expect(slots[0].keyVersion).toBe(1);

    // Reference-not-plaintext: raw storage holds only opaque ciphertext.
    const rawRows = await t.query(internal.secrets.listRowsForWorkflow, { workflowId });
    expect(rawRows).toHaveLength(1);
    expect(rawRows[0].ciphertext).not.toContain("hunter2");
    expect(rawRows[0].ciphertext).not.toBe("hunter2");
  });

  it("replaces a secret in place (same slot, one row) when set twice", async () => {
    const asA = t.withIdentity(identityA);
    const first = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "old-secret",
    });
    const second = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "new-secret",
    });

    expect(second.ref).toBe(first.ref);
    const rows = await asA.query(api.secrets.listForWorkflow, { workflowId });
    expect(rows).toHaveLength(1);

    // The decrypted value reflects the replacement.
    const resolved = await t.action(internal.secretsActions.resolveForRun, {
      workflowId,
      refs: [first.ref],
    });
    expect(resolved[first.ref]).toBe("new-secret");
  });

  it("is owner-scoped: another user cannot set a secret on someone else's workflow", async () => {
    const asB = t.withIdentity(identityB);
    await expect(
      asB.action(api.secretsActions.setSecret, {
        workflowId,
        nodeId: "browser-1",
        inputId: "pw",
        plaintext: "hijack",
      }),
    ).rejects.toThrow(/Workflow not found/);
  });

  it("deletes a secret (owner only) so the reference resolves to nothing", async () => {
    const asA = t.withIdentity(identityA);
    const { ref } = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "hunter2",
    });

    const asB = t.withIdentity(identityB);
    await expect(
      asB.mutation(api.secrets.deleteSecret, { workflowId, nodeId: "browser-1", inputId: "pw" }),
    ).rejects.toThrow(/Workflow not found/);

    // Store the reference in the saved document, then confirm deletion also
    // empties the input there (no dangling vault refs).
    await asA.mutation(api.workflows.saveGraph, {
      id: workflowId,
      graph: { nodes: [nodeWithSecret(ref)], edges: [] },
    });
    await asA.mutation(api.secrets.deleteSecret, { workflowId, nodeId: "browser-1", inputId: "pw" });
    const rows = await asA.query(api.secrets.listForWorkflow, { workflowId });
    expect(rows).toHaveLength(0);

    const saved = await asA.query(api.workflows.get, { id: workflowId });
    const savedNode = (saved?.graph as { nodes: Array<{ data: { inputs: Array<{ value: string }> } }> }).nodes[0];
    expect(savedNode.data.inputs[0].value).toBe("");
    const resolved = await t.action(internal.secretsActions.resolveForRun, {
      workflowId,
      refs: [ref],
    });
    expect(resolved[ref]).toBeUndefined();
  });

  it("resolves secrets only via the internal execution-path action (never a public API)", async () => {
    const asA = t.withIdentity(identityA);
    const { ref } = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "hunter2",
    });

    const resolved = await t.action(internal.secretsActions.resolveForRun, {
      workflowId,
      refs: [ref, "vault:unknown"],
    });
    expect(resolved[ref]).toBe("hunter2");
    expect(resolved["vault:unknown"]).toBeUndefined();
  });

  it("saveGraph accepts vault references but rejects plaintext secret values", async () => {
    const asA = t.withIdentity(identityA);
    const { ref } = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "hunter2",
    });

    // plaintext secret value → rejected
    await expect(
      asA.mutation(api.workflows.saveGraph, {
        id: workflowId,
        graph: { nodes: [nodeWithSecret("hunter2")], edges: [] },
      }),
    ).rejects.toThrow(/secret/i);

    // valid reference → accepted
    await asA.mutation(api.workflows.saveGraph, {
      id: workflowId,
      graph: { nodes: [nodeWithSecret(ref)], edges: [] },
    });

    // empty value → accepted
    await asA.mutation(api.workflows.saveGraph, {
      id: workflowId,
      graph: { nodes: [nodeWithSecret("")], edges: [] },
    });
  });

  it("saveGraph rejects vault references that do not exist or belong to another user", async () => {
    const asA = t.withIdentity(identityA);
    const asB = t.withIdentity(identityB);
    const otherWorkflow = await createWorkflow(t, identityB);
    const foreign = await asB.action(api.secretsActions.setSecret, {
      workflowId: otherWorkflow,
      nodeId: "browser-1",
      inputId: "pw",
      plaintext: "bobs-secret",
    });

    await expect(
      asA.mutation(api.workflows.saveGraph, {
        id: workflowId,
        graph: { nodes: [nodeWithSecret(vaultRef("knonexistent000000000000000000"))], edges: [] },
      }),
    ).rejects.toThrow(/secret/i);

    await expect(
      asA.mutation(api.workflows.saveGraph, {
        id: workflowId,
        graph: { nodes: [nodeWithSecret(foreign.ref)], edges: [] },
      }),
    ).rejects.toThrow(/secret/i);
  });
});
