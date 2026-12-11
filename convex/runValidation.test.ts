import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import workflowComponent from "@convex-dev/workflow/test";
import { api } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };

process.env.SECRET_VAULT_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";

function triggerOnlyGraph() {
  return {
    nodes: [
      {
        id: "t1",
        type: "trigger" as const,
        position: { x: 0, y: 0 },
        data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
      },
      {
        id: "o1",
        type: "output" as const,
        position: { x: 0, y: 100 },
        data: { ...createDefaultNodeData("output"), goal: "Done" },
      },
    ],
    edges: [{ id: "e1", source: "t1", target: "o1" }],
  };
}

function browserSecretGraph(secretRef: string, allowedOrigins: string) {
  return {
    nodes: [
      {
        id: "t1",
        type: "trigger" as const,
        position: { x: 0, y: 0 },
        data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
      },
      {
        id: "b1",
        type: "browser-task" as const,
        position: { x: 0, y: 100 },
        data: {
          ...createDefaultNodeData("browser-task"),
          label: "Log in",
          goal: "Log in",
          allowedOrigins,
          inputs: [{ id: "pw", label: "Password", type: "secret" as const, value: secretRef }],
        },
      },
    ],
    edges: [{ id: "e1", source: "t1", target: "b1" }],
  };
}

describe("run pre-run validation and retry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("blocks start when a browser task has secret inputs but no allowed origin, then passes once filled", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await asA.mutation(api.workflows.create, { name: "W" });
    const secret = await asA.action(api.secretsActions.setSecret, {
      workflowId,
      nodeId: "b1",
      inputId: "pw",
      plaintext: "hunter2",
    });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: browserSecretGraph(secret.ref, "") });

    await expect(asA.mutation(api.runEngine.start, { workflowId })).rejects.toThrow(/allowed origin/i);

    // No run was created.
    const runsBefore = await asA.query(api.runs.listForWorkflow, { workflowId });
    expect(runsBefore).toHaveLength(0);

    // Fill the origin -> start succeeds (run created, no execution side effects before start).
    await asA.mutation(api.workflows.saveGraph, {
      id: workflowId,
      graph: browserSecretGraph(secret.ref, "https://portal.example.com"),
    });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    expect(runId).toBeTruthy();
    const runsAfter = await asA.query(api.runs.listForWorkflow, { workflowId });
    expect(runsAfter).toHaveLength(1);
    // Don't finish scheduled functions: this test only asserts pre-run validation gating.
  });

  it("retry starts a fresh run of the same workflow without re-entry", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await asA.mutation(api.workflows.create, { name: "Retry me" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: triggerOnlyGraph() });

    const first = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const firstRun = await asA.query(api.runs.get, { runId: first });
    expect(firstRun?.status).toBe("succeeded");

    // "Retry" = start a fresh run of the same workflow (no value re-entry).
    const second = await asA.mutation(api.runEngine.start, { workflowId });
    expect(second).not.toBe(first);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const secondRun = await asA.query(api.runs.get, { runId: second });
    expect(secondRun?.status).toBe("succeeded");
    expect(secondRun?.workflowId).toBe(workflowId);

    const runs = await asA.query(api.runs.listForWorkflow, { workflowId });
    expect(runs).toHaveLength(2);
  });
});
