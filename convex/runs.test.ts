import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import workflowComponent from "@convex-dev/workflow/test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };

function makeGraph() {
  return {
    nodes: [
      {
        id: "t1",
        type: "trigger" as const,
        position: { x: 0, y: 0 },
        data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
      },
      {
        id: "in1",
        type: "input" as const,
        position: { x: 0, y: 100 },
        data: {
          ...createDefaultNodeData("input"),
          inputs: [{ id: "name", label: "Name", type: "text" as const, value: "Ada" }],
        },
      },
      {
        id: "llm1",
        type: "llm-step" as const,
        position: { x: 0, y: 200 },
        data: { ...createDefaultNodeData("llm-step"), goal: "Say hello" },
      },
      {
        id: "out1",
        type: "output" as const,
        position: { x: 0, y: 300 },
        data: { ...createDefaultNodeData("output"), goal: "Return result" },
      },
    ],
    edges: [
      { id: "e1", source: "t1", target: "in1" },
      { id: "e2", source: "in1", target: "llm1" },
      { id: "e3", source: "llm1", target: "out1" },
    ],
  };
}

describe("runs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a queued run then transitions to succeeded with persisted logs/outputs", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: "ok", notes: "n" }) } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    process.env.ZAI_API_KEY = "test-key";
    process.env.ZAI_BASE_URL = "https://example.test/v1";

    const workflowId = await asA.mutation(api.workflows.create, { name: "Status flow" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: makeGraph() });

    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    // Before scheduler drains, run/steps exist (queued).
    const queued = await asA.query(api.runs.get, { runId });
    expect(queued?.status).toBe("queued");
    const queuedSteps = await asA.query(api.runs.listSteps, { runId });
    expect(queuedSteps.every((s) => s.status === "queued")).toBe(true);

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const done = await asA.query(api.runs.get, { runId });
    expect(done?.status).toBe("succeeded");
    expect(done?.startedAt).toBeTypeOf("number");
    expect(done?.finishedAt).toBeTypeOf("number");
    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.every((s) => s.status === "succeeded")).toBe(true);
    expect(steps.every((s) => s.logs.some((l) => l.startsWith("Started ")))).toBe(true);
    fetchSpy.mockRestore();
  });

  it("executes nodes in dependency order with live status and logs (mocked LLM)", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ result: "Hello Ada", notes: "ok" }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    process.env.ZAI_API_KEY = "test-key";
    process.env.ZAI_BASE_URL = "https://example.test/v1";

    const workflowId = await asA.mutation(api.workflows.create, { name: "Run flow" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: makeGraph() });

    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("succeeded");

    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.map((s) => s.nodeId)).toEqual(["t1", "in1", "llm1", "out1"]);
    expect(steps.every((s) => s.status === "succeeded")).toBe(true);
    const llm = steps.find((s) => s.nodeId === "llm1")!;
    expect(llm.output).toMatchObject({ result: "Hello Ada", model: "glm-5.3-flash" });
    expect(llm.logs.length).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it("retries a transient LLM failure then succeeds (per-step retry policy)", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    let calls = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls++;
      if (calls === 1) return new Response("server error", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: "Recovered", notes: "retry" }) } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    process.env.ZAI_API_KEY = "test-key";
    process.env.ZAI_BASE_URL = "https://example.test/v1";

    const workflowId = await asA.mutation(api.workflows.create, { name: "Retry flow" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: makeGraph() });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("succeeded");
    const steps = await asA.query(api.runs.listSteps, { runId });
    const llm = steps.find((s) => s.nodeId === "llm1")!;
    expect(llm.status).toBe("succeeded");
    expect(llm.attempts).toBe(2);
    expect(llm.output).toMatchObject({ result: "Recovered" });
    // one failed attempt + one successful = 2 real fetch calls
    expect(calls).toBe(2);
    fetchSpy.mockRestore();
  });

  it("resumes without duplicating side effects for completed steps", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    let failLlm = true;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (failLlm) return new Response("server error", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: "After restart", notes: "n" }) } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    process.env.ZAI_API_KEY = "test-key";
    process.env.ZAI_BASE_URL = "https://example.test/v1";

    const workflowId = await asA.mutation(api.workflows.create, { name: "Resume flow" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph: makeGraph() });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const failed = await asA.query(api.runs.get, { runId });
    expect(failed?.status).toBe("failed");

    // Completed steps before the failing LLM step executed exactly once.
    expect(await asA.query(internal.runs.getExecutionCount, { runId, nodeId: "t1" })).toBe(1);
    expect(await asA.query(internal.runs.getExecutionCount, { runId, nodeId: "in1" })).toBe(1);
    // LLM was attempted (retried) but never succeeded.
    const failedSteps = await asA.query(api.runs.listSteps, { runId });
    expect(failedSteps.find((s) => s.nodeId === "llm1")?.status).toBe("failed");

    // "Fix" the transient issue and restart the same workflow run.
    failLlm = false;
    await asA.mutation(api.runEngine.restartRun, { runId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const done = await asA.query(api.runs.get, { runId });
    expect(done?.status).toBe("succeeded");
    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.every((s) => s.status === "succeeded")).toBe(true);
    expect(steps.find((s) => s.nodeId === "llm1")?.output).toMatchObject({ result: "After restart" });

    // No duplicate side effects for steps that already completed before failure.
    expect(await asA.query(internal.runs.getExecutionCount, { runId, nodeId: "t1" })).toBe(1);
    expect(await asA.query(internal.runs.getExecutionCount, { runId, nodeId: "in1" })).toBe(1);

    fetchSpy.mockRestore();
  });
});
