import { describe, expect, it } from "vitest";
import {
  applyGraphPatch,
  buildGenerationMessages,
  buildPatchMessages,
  describeGraph,
  extractPartialGraph,
  parseModelGraph,
  parseModelPatch,
  redactGraphForPrompt,
} from "./workflow-ai";
import type { WorkflowGraph } from "./workflow-graph";

const VALID_GRAPH: WorkflowGraph = {
  nodes: [
    {
      id: "trigger-1",
      type: "trigger",
      position: { x: 0, y: 0 },
      data: { label: "Start", triggerKind: "manual", inputs: [] },
    },
    {
      id: "browser-1",
      type: "browser-task",
      position: { x: 0, y: 140 },
      data: {
        label: "Open site",
        goal: "Open the target site and log in.",
        allowedOrigins: "https://example.com",
        inputs: [{ id: "url", label: "URL", type: "text", value: "" }],
      },
    },
    {
      id: "output-1",
      type: "output",
      position: { x: 0, y: 280 },
      data: { label: "Done" },
    },
  ],
  edges: [
    { id: "e1", source: "trigger-1", target: "browser-1" },
    { id: "e2", source: "browser-1", target: "output-1" },
  ],
};

describe("parseModelGraph", () => {
  it("accepts a valid graph envelope", () => {
    const result = parseModelGraph(JSON.stringify({ explanation: "Built it.", graph: VALID_GRAPH }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.graph.nodes).toHaveLength(3);
      expect(result.explanation).toBe("Built it.");
      expect(result.title).toBeUndefined();
    }
  });

  it("accepts a generated title", () => {
    const result = parseModelGraph(JSON.stringify({ explanation: "Built it.", title: "  Portal   Invoice Summary  ", graph: VALID_GRAPH }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.title).toBe("Portal Invoice Summary");
  });

  it("ignores a blank title", () => {
    const result = parseModelGraph(JSON.stringify({ explanation: "Built it.", title: "   ", graph: VALID_GRAPH }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.title).toBeUndefined();
  });

  it("accepts a bare graph for backward compat", () => {
    const result = parseModelGraph(JSON.stringify(VALID_GRAPH));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.explanation).toContain("3-step workflow");
  });

  it("rejects a graph with an invalid node type", () => {
    const bad = {
      nodes: [{ id: "x", type: "not-a-type", position: { x: 0, y: 0 }, data: { label: "X" } }],
      edges: [],
    };
    const result = parseModelGraph(JSON.stringify(bad));
    expect(result.ok).toBe(false);
  });

  it("rejects a goal-bearing node missing a goal", () => {
    const bad = {
      nodes: [
        {
          id: "browser-1",
          type: "browser-task",
          position: { x: 0, y: 0 },
          data: { label: "Browser", goal: "", allowedOrigins: "", inputs: [] },
        },
      ],
      edges: [],
    };
    const result = parseModelGraph(JSON.stringify(bad));
    expect(result.ok).toBe(false);
  });

  it("rejects malformed JSON", () => {
    const result = parseModelGraph("{not json");
    expect(result.ok).toBe(false);
  });
});

describe("extractPartialGraph", () => {
  it("keeps valid nodes/edges from a partial stream", () => {
    const partial = `{"explanation":"Working","graph":{"nodes":[${JSON.stringify(VALID_GRAPH.nodes[0])},${JSON.stringify(VALID_GRAPH.nodes[1])}],"edges":[${JSON.stringify(VALID_GRAPH.edges[0])}`;
    const graph = extractPartialGraph(partial);
    expect(graph.nodes.map((n) => n.id)).toEqual(["trigger-1", "browser-1"]);
    expect(graph.edges.map((e) => e.id)).toEqual(["e1"]);
  });
});

describe("describeGraph", () => {
  it("summarizes the graph", () => {
    expect(describeGraph(VALID_GRAPH)).toContain("3-step workflow");
  });
});

describe("applyGraphPatch", () => {
  it("upserts nodes/edges and preserves untouched nodes", () => {
    const patch = parseModelPatch(
      JSON.stringify({
        explanation: "Renamed it.",
        patch: {
          upsertNodes: [
            {
              ...VALID_GRAPH.nodes[1],
              data: { ...VALID_GRAPH.nodes[1].data, label: "Open portal" },
            },
          ],
          upsertEdges: [],
          removeNodeIds: [],
          removeEdgeIds: [],
        },
      }),
    );
    expect(patch.ok).toBe(true);
    if (!patch.ok) return;
    expect(patch.explanation).toBe("Renamed it.");

    const result = applyGraphPatch(VALID_GRAPH, patch.patch);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.graph.nodes).toHaveLength(3);
    expect(result.graph.nodes.find((n) => n.id === "browser-1")?.data.label).toBe("Open portal");
    expect(result.graph.nodes.find((n) => n.id === "trigger-1")?.data.label).toBe("Start");
  });

  it("removes nodes and dangling edges", () => {
    const result = applyGraphPatch(VALID_GRAPH, {
      upsertNodes: [],
      upsertEdges: [],
      removeNodeIds: ["output-1"],
      removeEdgeIds: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.graph.nodes.map((n) => n.id)).toEqual(["trigger-1", "browser-1"]);
    expect(result.graph.edges.map((e) => e.id)).toEqual(["e1"]);
  });

  it("rejects a patch that makes the graph invalid", () => {
    const result = applyGraphPatch(VALID_GRAPH, {
      upsertNodes: [
        {
          id: "bad-1",
          type: "llm-step",
          position: { x: 0, y: 400 },
          data: { label: "Bad", goal: "", inputs: [] },
        },
      ],
      upsertEdges: [],
      removeNodeIds: [],
      removeEdgeIds: [],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a malformed patch payload", () => {
    const result = parseModelPatch("not json");
    expect(result.ok).toBe(false);
  });
});

describe("prompt builders", () => {
  it("includes attachment manifest and File node import rule", () => {
    const messages = buildGenerationMessages("Do the thing", [
      { key: "k1", name: "report.pdf", mediaType: "application/pdf", size: 10 },
    ]);
    expect(messages[0].content).toContain("report.pdf");
    expect(messages[0].content).toContain("key: k1");
    expect(messages[0].content).toContain("chatAttachmentKey");
    expect(messages[0].content).toContain("File node");
    expect(messages[0].content).not.toContain("value set to the attachment key");
    expect(messages[0].content).toContain("workflow title");
  });
});

describe("redactGraphForPrompt", () => {
  const secretGraph: WorkflowGraph = {
    nodes: [
      {
        id: "browser-1",
        type: "browser-task",
        position: { x: 0, y: 0 },
        data: {
          label: "Login",
          goal: "Log in to the portal.",
          allowedOrigins: "",
          inputs: [
            { id: "pw", label: "Password", type: "secret", value: "vault:k57abc123" },
            { id: "url", label: "URL", type: "text", value: "https://example.com" },
          ],
        },
      },
    ],
    edges: [],
  };

  it("replaces vault references on secret inputs with a placeholder", () => {
    const redacted = redactGraphForPrompt(secretGraph);
    const inputs = (redacted.nodes[0].data as { inputs: Array<{ value: string }> }).inputs;
    expect(inputs[0].value).toBe("[saved secret]");
    expect(inputs[0].value).not.toContain("vault:");
    // non-secret values untouched
    expect(inputs[1].value).toBe("https://example.com");
  });

  it("never leaks secret values into patch prompts", () => {
    const leakingGraph: WorkflowGraph = {
      ...secretGraph,
      nodes: [
        {
          ...secretGraph.nodes[0],
          data: {
            ...(secretGraph.nodes[0].data as any),
            inputs: [{ id: "pw", label: "Password", type: "secret", value: "hunter2" }],
          },
        },
      ],
    };
    const messages = buildPatchMessages("change the goal", leakingGraph);
    const all = messages.map((m) => m.content).join("\n");
    expect(all).not.toContain("hunter2");
    expect(all).toContain("[saved secret]");
  });
});
