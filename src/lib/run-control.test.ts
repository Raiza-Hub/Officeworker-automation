import { describe, expect, it } from "vitest";
import { createDefaultNodeData } from "./workflow-graph";
import {
  collectLoopBody,
  conditionTargets,
  extractLoopItems,
  parseConditionDecision,
  skippedForCondition,
} from "./run-control";

function graph(nodes: any[], edges: any[]) {
  return { nodes, edges } as any;
}

describe("run-control", () => {
  it("parses condition decisions from LLM-shaped output", () => {
    expect(parseConditionDecision({ branch: "true", reason: "yes" })).toEqual({ branch: "true", reason: "yes" });
    expect(parseConditionDecision({ branch: false, reason: "no" })).toEqual({ branch: "false", reason: "no" });
    expect(parseConditionDecision({ nope: true })).toBeNull();
  });

  it("extracts loop items from arrays or common wrappers", () => {
    expect(extractLoopItems([1, 2])).toEqual([1, 2]);
    expect(extractLoopItems({ items: ["a"] })).toEqual(["a"]);
    expect(extractLoopItems({ result: { subjects: [{ id: 1 }] } })).toEqual([{ id: 1 }]);
    expect(extractLoopItems({ result: "nope" })).toBeNull();
  });

  it("selects the taken condition branch and skips the untaken branch", () => {
    const g = graph(
      [
        { id: "c", type: "condition", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("condition"), goal: "g" } },
        { id: "t", type: "llm-step", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("llm-step"), goal: "t" } },
        { id: "f", type: "llm-step", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("llm-step"), goal: "f" } },
        { id: "after", type: "output", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("output"), goal: "o" } },
      ],
      [
        { id: "e1", source: "c", target: "t", sourceHandle: "true" },
        { id: "e2", source: "c", target: "f", sourceHandle: "false" },
        { id: "e3", source: "t", target: "after" },
        { id: "e4", source: "f", target: "after" },
      ],
    );
    expect(conditionTargets(g, "c")).toEqual({ trueId: "t", falseId: "f" });
    expect(skippedForCondition(g, "c", "true").sort()).toEqual(["f"]);
    expect(skippedForCondition(g, "c", "false").sort()).toEqual(["t"]);
  });

  it("collects loop body nodes from the body handle", () => {
    const g = graph(
      [
        { id: "loop", type: "loop", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("loop"), goal: "each" } },
        { id: "b1", type: "llm-step", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("llm-step"), goal: "b1" } },
        { id: "b2", type: "llm-step", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("llm-step"), goal: "b2" } },
        { id: "done", type: "output", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("output"), goal: "done" } },
      ],
      [
        { id: "e1", source: "loop", target: "b1", sourceHandle: "body" },
        { id: "e2", source: "b1", target: "b2" },
        { id: "e3", source: "loop", target: "done", sourceHandle: "done" },
      ],
    );
    expect(collectLoopBody(g, "loop").map((n) => n.id)).toEqual(["b1", "b2"]);
  });
});
