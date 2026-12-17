import { describe, expect, it } from "vitest";
import { createWorkflowNode, type WorkflowGraph } from "./workflow-graph";
import { layoutPatchNodes, layoutWorkflowGraph } from "./workflow-layout";

function makeNode(id: string, type: WorkflowGraph["nodes"][number]["type"] = "llm-step", x = 0, y = 0) {
  return createWorkflowNode(type, id, { x, y });
}

describe("layoutWorkflowGraph", () => {
  it("scatters nodes when edges have not streamed in yet instead of stacking at (0,0)", () => {
    const graph: WorkflowGraph = {
      nodes: [makeNode("n1", "trigger"), makeNode("n2", "input"), makeNode("n3", "browser-task"), makeNode("n4", "output")],
      edges: [],
    };
    const laidOut = layoutWorkflowGraph(graph);
    const xs = new Set(laidOut.nodes.map((n) => n.position.x));
    const ys = new Set(laidOut.nodes.map((n) => n.position.y));
    expect(xs.size).toBeGreaterThan(1);
    expect(ys.size).toBeGreaterThan(1);
  });

  it("arranges linear chains with varied Y coordinates instead of a flat straight line", () => {
    const graph: WorkflowGraph = {
      nodes: [makeNode("n1", "trigger"), makeNode("n2", "input"), makeNode("n3", "browser-task"), makeNode("n4", "output")],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n2", target: "n3" },
        { id: "e3", source: "n3", target: "n4" },
      ],
    };
    const laidOut = layoutWorkflowGraph(graph);
    const ys = new Set(laidOut.nodes.map((n) => n.position.y));
    expect(ys.size).toBeGreaterThan(1);
    for (let i = 0; i < laidOut.nodes.length; i++) {
      for (let j = i + 1; j < laidOut.nodes.length; j++) {
        const dx = Math.abs(laidOut.nodes[i].position.x - laidOut.nodes[j].position.x);
        const dy = Math.abs(laidOut.nodes[i].position.y - laidOut.nodes[j].position.y);
        expect(dx >= 336 || dy >= 210).toBe(true);
      }
    }
  });

  it("separates branching nodes vertically without overlapping", () => {
    const graph: WorkflowGraph = {
      nodes: [
        makeNode("n1", "trigger"),
        makeNode("n2", "condition"),
        makeNode("n3", "llm-step"),
        makeNode("n4", "human-approval"),
        makeNode("n5", "output"),
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n2", target: "n3", sourceHandle: "true" },
        { id: "e3", source: "n2", target: "n4", sourceHandle: "false" },
        { id: "e4", source: "n3", target: "n5" },
        { id: "e5", source: "n4", target: "n5" },
      ],
    };
    const laidOut = layoutWorkflowGraph(graph);
    const n3 = laidOut.nodes.find((n) => n.id === "n3")!;
    const n4 = laidOut.nodes.find((n) => n.id === "n4")!;
    expect(n3.position.x).toBe(n4.position.x);
    expect(Math.abs(n3.position.y - n4.position.y)).toBeGreaterThanOrEqual(210);
  });

  it("assigns true/false sourceHandles to unlabeled condition edges and places true above false", () => {
    const graph: WorkflowGraph = {
      nodes: [makeNode("c", "condition"), makeNode("t", "output"), makeNode("f", "output")],
      edges: [
        { id: "e-true", source: "c", target: "t" },
        { id: "e-false", source: "c", target: "f" },
      ],
    };
    const laidOut = layoutWorkflowGraph(graph);
    expect(laidOut.edges.find((e) => e.id === "e-true")?.sourceHandle).toBe("true");
    expect(laidOut.edges.find((e) => e.id === "e-false")?.sourceHandle).toBe("false");
    const t = laidOut.nodes.find((n) => n.id === "t")!;
    const f = laidOut.nodes.find((n) => n.id === "f")!;
    expect(t.position.y).toBeLessThan(f.position.y);
  });
});

describe("layoutPatchNodes", () => {
  it("preserves existing node positions and places new nodes without overlapping", () => {
    const prev: WorkflowGraph = {
      nodes: [makeNode("n1", "trigger", 100, 100), makeNode("n2", "output", 470, 100)],
      edges: [{ id: "e1", source: "n1", target: "n2" }],
    };
    const next: WorkflowGraph = {
      nodes: [
        makeNode("n1", "trigger", 100, 100),
        makeNode("n2", "output", 470, 100),
        makeNode("n3", "human-approval", 470, 100),
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n1", target: "n3" },
      ],
    };
    const laidOut = layoutPatchNodes(prev, next);
    expect(laidOut.nodes.find((n) => n.id === "n1")!.position).toEqual({ x: 100, y: 100 });
    expect(laidOut.nodes.find((n) => n.id === "n2")!.position).toEqual({ x: 470, y: 100 });
    const n3 = laidOut.nodes.find((n) => n.id === "n3")!;
    expect(Math.abs(n3.position.y - 100)).toBeGreaterThanOrEqual(210);
  });
});
