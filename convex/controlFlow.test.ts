import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import workflowComponent from "@convex-dev/workflow/test";
import { api } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };

function trigger() {
  return { id: "t1", type: "trigger" as const, position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const } };
}

describe("control flow nodes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.ZAI_API_KEY = "test-key";
    process.env.ZAI_BASE_URL = "https://example.test/v1";
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("pauses at human approval then resumes on approve", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const graph = {
      nodes: [
        trigger(),
        { id: "a1", type: "human-approval" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("human-approval"), label: "Approve", goal: "Check before continuing" } },
        { id: "o1", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), goal: "Done" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "a1" },
        { id: "e2", source: "a1", target: "o1" },
      ],
    };
    const workflowId = await asA.mutation(api.workflows.create, { name: "Approval" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    let steps = await asA.query(api.runs.listSteps, { runId });
    const approval = steps.find((s) => s.nodeId === "a1");
    expect(approval?.status).toBe("awaiting_approval");
    const outputBefore = steps.find((s) => s.nodeId === "o1");
    expect(outputBefore?.status).toBe("queued"); // nothing downstream executed

    await asA.mutation(api.runEngine.resolveApproval, { runId, nodeId: "a1", approved: true, note: "looks good" });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.find((s) => s.nodeId === "a1")?.status).toBe("succeeded");
    expect(steps.find((s) => s.nodeId === "o1")?.status).toBe("succeeded");
    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("succeeded");
  });

  it("rejects approval and skips downstream with visible outcome", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const graph = {
      nodes: [
        trigger(),
        { id: "a1", type: "human-approval" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("human-approval"), label: "Approve", goal: "Gate" } },
        { id: "o1", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), goal: "Done" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "a1" },
        { id: "e2", source: "a1", target: "o1" },
      ],
    };
    const workflowId = await asA.mutation(api.workflows.create, { name: "Reject" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    await asA.mutation(api.runEngine.resolveApproval, { runId, nodeId: "a1", approved: false, note: "nope" });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.find((s) => s.nodeId === "a1")?.status).toBe("rejected");
    expect(steps.find((s) => s.nodeId === "a1")?.error).toContain("nope");
    expect(steps.find((s) => s.nodeId === "o1")?.status).toBe("skipped");
    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("failed");
  });

  it("condition takes exactly one branch (true)", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: '{"branch":"true","reason":"yes"}', notes: "" }) } }] }), { status: 200, headers: { "content-type": "application/json" } }) as any,
    );

    const graph = {
      nodes: [
        trigger(),
        { id: "c1", type: "condition" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("condition"), label: "Cond", goal: "Is it ok?" } },
        { id: "t_yes", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), label: "Yes", goal: "yes" } },
        { id: "t_no", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), label: "No", goal: "no" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "c1" },
        { id: "e2", source: "c1", target: "t_yes", sourceHandle: "true" },
        { id: "e3", source: "c1", target: "t_no", sourceHandle: "false" },
      ],
    };
    const workflowId = await asA.mutation(api.workflows.create, { name: "Cond" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.find((s) => s.nodeId === "c1")?.status).toBe("succeeded");
    expect(steps.find((s) => s.nodeId === "t_yes")?.status).toBe("succeeded");
    expect(steps.find((s) => s.nodeId === "t_no")?.status).toBe("skipped");
  });

  it("condition takes exactly one branch (false)", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: '{"branch":"false","reason":"nope"}', notes: "" }) } }] }), { status: 200, headers: { "content-type": "application/json" } }) as any,
    );

    const graph = {
      nodes: [
        trigger(),
        { id: "c1", type: "condition" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("condition"), label: "Cond", goal: "Is it ok?" } },
        { id: "t_yes", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), label: "Yes", goal: "yes" } },
        { id: "t_no", type: "output" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("output"), label: "No", goal: "no" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "c1" },
        { id: "e2", source: "c1", target: "t_yes", sourceHandle: "true" },
        { id: "e3", source: "c1", target: "t_no", sourceHandle: "false" },
      ],
    };
    const workflowId = await asA.mutation(api.workflows.create, { name: "Cond2" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    const steps = await asA.query(api.runs.listSteps, { runId });
    expect(steps.find((s) => s.nodeId === "t_yes")?.status).toBe("skipped");
    expect(steps.find((s) => s.nodeId === "t_no")?.status).toBe("succeeded");
  });

  it("loops sequentially over an upstream list with per-item step records", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      const content = body.messages[1].content as string;
      calls.push(content);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: `done:${calls.length}`, notes: "" }) } }] }), { status: 200, headers: { "content-type": "application/json" } }) as any;
    });

    const graph = {
      nodes: [
        trigger(),
        { id: "in1", type: "input" as const, position: { x: 0, y: 50 }, data: { ...createDefaultNodeData("input"), label: "Items", inputs: [{ id: "items", label: "items", type: "text" as const, value: "[\"a\",\"b\",\"c\"]" }] } },
            { id: "lister", type: "llm-step" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("llm-step"), label: "List", goal: "Return list" } },
        { id: "loop1", type: "loop" as const, position: { x: 0, y: 150 }, data: { ...createDefaultNodeData("loop"), label: "Each", goal: "Process each item" } },
        { id: "body1", type: "llm-step" as const, position: { x: 0, y: 200 }, data: { ...createDefaultNodeData("llm-step"), label: "Work", goal: "Handle item" } },
        { id: "out1", type: "output" as const, position: { x: 0, y: 300 }, data: { ...createDefaultNodeData("output"), label: "Out", goal: "Done" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "in1" },
        { id: "e2", source: "in1", target: "lister" },
        { id: "e3", source: "lister", target: "loop1" },
        { id: "e4", source: "loop1", target: "body1", sourceHandle: "body" },
        { id: "e5", source: "loop1", target: "out1", sourceHandle: "done" },
      ],
    };

    (globalThis.fetch as any).mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      const content = body.messages[1].content as string;
      calls.push(content);
      if (content.includes("Return list")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: JSON.stringify(["a","b","c"]), notes: "" }) } }] }), { status: 200, headers: { "content-type": "application/json" } }) as any;
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ result: `handled`, notes: "" }) } }] }), { status: 200, headers: { "content-type": "application/json" } }) as any;
    });

    const workflowId = await asA.mutation(api.workflows.create, { name: "Loop" });
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 2000);

    const steps = await asA.query(api.runs.listSteps, { runId });
    const loopStep = steps.find((s) => s.nodeId === "loop1");
    expect(loopStep?.status).toBe("succeeded");
    expect((loopStep?.output as any)?.count).toBe(3);

    const itemSteps = steps.filter((s) => s.nodeId.startsWith("body1__iter_"));
    expect(itemSteps).toHaveLength(3);
    expect(itemSteps.every((s) => s.status === "succeeded")).toBe(true);
    expect(itemSteps.map((s) => s.label)).toEqual(["Work (#1)", "Work (#2)", "Work (#3)"]);

    expect(steps.find((s) => s.nodeId === "body1")?.status).toBe("skipped");
    expect(steps.find((s) => s.nodeId === "out1")?.status).toBe("succeeded");

    expect(calls.length).toBe(4);
    const bodyCalls = calls.slice(1);
    expect(bodyCalls.length).toBe(3);
    expect(bodyCalls[0]).toContain("Handle item");
    expect(bodyCalls[0]).toContain('"item":"a"');
    expect(bodyCalls[1]).toContain('"item":"b"');
    expect(bodyCalls[2]).toContain('"item":"c"');
  });
});
