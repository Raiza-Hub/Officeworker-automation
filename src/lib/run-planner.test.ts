import { describe, expect, it } from "vitest";
import { planRunOrder } from "./run-planner";
import type { WorkflowGraph } from "./workflow-graph";

function node(id: string, type: WorkflowGraph["nodes"][number]["type"]) {
  return { id, type, position: { x: 0, y: 0 }, data: { label: id } as never };
}

describe("planRunOrder", () => {
  it("returns nodes in dependency order", () => {
    const graph: WorkflowGraph = {
      nodes: [node("out", "output"), node("in", "input"), node("llm", "llm-step")],
      edges: [
        { id: "e1", source: "in", target: "llm" },
        { id: "e2", source: "llm", target: "out" },
      ],
    } as WorkflowGraph;
    expect(planRunOrder(graph).map((n) => n.id)).toEqual(["in", "llm", "out"]);
  });

  it("keeps independent branches after their dependencies", () => {
    const graph: WorkflowGraph = {
      nodes: [node("a", "trigger"), node("b", "input"), node("c", "output")],
      edges: [{ id: "e1", source: "a", target: "c" }],
    } as WorkflowGraph;
    const order = planRunOrder(graph).map((n) => n.id);
    expect(order.indexOf("a")).toBeLessThan(order.indexOf("c"));
    expect(order).toHaveLength(3);
    expect(new Set(order)).toEqual(new Set(["a", "b", "c"]));
  });

  it("rejects cycles with a clear error", () => {
    const graph: WorkflowGraph = {
      nodes: [node("a", "input"), node("b", "llm-step")],
      edges: [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "b", target: "a" },
      ],
    } as WorkflowGraph;
    expect(() => planRunOrder(graph)).toThrow(/cycle/i);
  });
});
