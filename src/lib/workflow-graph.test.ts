import { describe, expect, it } from "vitest";
import {
  createDefaultNodeData,
  createEmptyWorkflowGraph,
  isGoalBearingType,
  workflowGraphSchema,
  workflowNodeTypes,
} from "./workflow-graph";

const baseNode = (type: string, data: unknown) => ({
  id: `n-${type}`,
  type,
  position: { x: 0, y: 0 },
  data,
});

describe("workflow graph contract", () => {
  it("defines all ten node types", () => {
    expect(workflowNodeTypes).toEqual([
      "trigger",
      "input",
      "browser-task",
      "file",
      "process-file",
      "llm-step",
      "condition",
      "loop",
      "human-approval",
      "output",
    ]);
  });

  it("accepts an empty graph", () => {
    expect(workflowGraphSchema.parse(createEmptyWorkflowGraph())).toEqual({
      nodes: [],
      edges: [],
    });
  });

  it("accepts a graph containing every node type with valid config", () => {
    const graph = {
      nodes: workflowNodeTypes.map((type, index) => {
        const data = createDefaultNodeData(type);
        return {
          id: `node-${index}`,
          type,
          position: { x: index * 10, y: index * 20 },
          data: "goal" in data ? { ...data, goal: "Do the thing" } : data,
        };
      }),
      edges: [
        { id: "e-1", source: "node-0", target: "node-1" },
        { id: "e-2", source: "node-1", target: "node-2", sourceHandle: "out" },
      ],
    };

    const parsed = workflowGraphSchema.parse(graph);
    expect(parsed.nodes).toHaveLength(10);
    expect(parsed.edges).toHaveLength(2);
  });

  it("requires a non-empty goal on goal-bearing nodes and keeps it editable", () => {
    const goalTypes = workflowNodeTypes.filter((type) => isGoalBearingType(type));
    expect(goalTypes).toEqual([
      "browser-task",
      "process-file",
      "llm-step",
      "condition",
      "loop",
      "human-approval",
    ]);

    for (const type of goalTypes) {
      const parsed = workflowGraphSchema.parse({
        nodes: [baseNode(type, { ...createDefaultNodeData(type), goal: "updated goal" })],
        edges: [],
      });
      expect((parsed.nodes[0].data as { goal: string }).goal).toBe("updated goal");

      const missingGoal = workflowGraphSchema.safeParse({
        nodes: [baseNode(type, { label: "x" })],
        edges: [],
      });
      expect(missingGoal.success).toBe(false);

      const emptyGoal = workflowGraphSchema.safeParse({
        nodes: [baseNode(type, { ...createDefaultNodeData(type), goal: "" })],
        edges: [],
      });
      expect(emptyGoal.success).toBe(false);
    }
  });

  it("keeps output nodes goal- and input-free and strips legacy fields", () => {
    expect(createDefaultNodeData("output")).toEqual({ label: "Output" });

    const parsed = workflowGraphSchema.parse({
      nodes: [baseNode("output", { label: "Result", goal: "old goal", inputs: [] })],
      edges: [],
    });
    expect(parsed.nodes[0].data).toEqual({ label: "Result" });
  });

  it("does not require a goal on non-goal nodes", () => {
    for (const type of ["trigger", "input", "file"] as const) {
      const parsed = workflowGraphSchema.parse({
        nodes: [baseNode(type, createDefaultNodeData(type))],
        edges: [],
      });
      expect("goal" in parsed.nodes[0].data).toBe(false);
    }
  });

  it("requires Browser Task allowedOrigins as a built-in string field", () => {
    const parsed = workflowGraphSchema.parse({
      nodes: [
        baseNode("browser-task", {
          label: "Browser Task",
          goal: "Log in",
          allowedOrigins: "example.com,*.example.com",
          inputs: [],
        }),
      ],
      edges: [],
    });
    expect((parsed.nodes[0].data as { allowedOrigins: string }).allowedOrigins).toBe(
      "example.com,*.example.com",
    );

    const missing = workflowGraphSchema.safeParse({
      nodes: [baseNode("browser-task", { label: "Browser Task", goal: "Log in", inputs: [] })],
      edges: [],
    });
    expect(missing.success).toBe(false);
  });

  it("defaults Browser Task allowedOrigins to an empty string in new node data", () => {
    expect(createDefaultNodeData("browser-task")).toMatchObject({
      allowedOrigins: "",
    });
  });

  it("accepts typed custom inputs and preserves their values", () => {
    const graph = {
      nodes: [
        baseNode("browser-task", {
          label: "Browser Task",
          goal: "Fill form",
          allowedOrigins: "",
          inputs: [
            { id: "i1", label: "Name", type: "text", value: "Ada" },
            { id: "i2", label: "Age", type: "number", value: "42" },
            { id: "i3", label: "Password", type: "secret", value: "s3cr3t" },
            { id: "i4", label: "Resume", type: "file", value: "file_123" },
          ],
        }),
      ],
      edges: [],
    };

    const parsed = workflowGraphSchema.parse(graph);
    expect((parsed.nodes[0].data as { inputs: unknown[] }).inputs).toEqual(
      (graph.nodes[0].data as { inputs: unknown[] }).inputs,
    );
  });

  it("rejects inputs with an unknown type or missing value", () => {
    const badType = workflowGraphSchema.safeParse({
      nodes: [
        baseNode("input", {
          label: "Input",
          inputs: [{ id: "i1", label: "X", type: "email", value: "a@b.com" }],
        }),
      ],
      edges: [],
    });
    expect(badType.success).toBe(false);

    const missingValue = workflowGraphSchema.safeParse({
      nodes: [
        baseNode("input", {
          label: "Input",
          inputs: [{ id: "i1", label: "X", type: "text" }],
        }),
      ],
      edges: [],
    });
    expect(missingValue.success).toBe(false);
  });

  it("rejects unknown node types and malformed edges", () => {
    expect(
      workflowGraphSchema.safeParse({
        nodes: [baseNode("unknown", { label: "Nope" })],
        edges: [],
      }).success,
    ).toBe(false);

    expect(
      workflowGraphSchema.safeParse({
        nodes: [],
        edges: [{ id: "e1", source: "a" }],
      }).success,
    ).toBe(false);
  });
});
