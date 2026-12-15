import { describe, expect, it } from "vitest";
import { resolveDraftGraph, type DraftForReconcile } from "./workflow-draft";

const draftNodes = [{ id: "draft-node", type: "trigger", position: { x: 1, y: 2 }, data: { label: "Draft", triggerKind: "manual", inputs: [] } }];
const draftEdges = [{ id: "draft-edge", source: "a", target: "b" }];
const serverNodes = [{ id: "server-node", type: "output", position: { x: 3, y: 4 }, data: { label: "Server", goal: "done", inputs: [] } }];
const serverEdges = [{ id: "server-edge", source: "c", target: "d" }];

const draft = (overrides: Partial<DraftForReconcile> = {}): DraftForReconcile => ({
  workflowId: "wf-1",
  name: "Draft name",
  nodes: draftNodes,
  edges: draftEdges,
  graphUpdatedAt: 2000,
  ...overrides,
});

const server = (overrides: { _id?: string; name?: string; updatedAt?: number; graph?: { nodes: unknown[]; edges: unknown[] } } = {}) => ({
  _id: "wf-1",
  name: "Server name",
  updatedAt: 1000,
  graph: { nodes: serverNodes, edges: serverEdges },
  ...overrides,
});

describe("resolveDraftGraph", () => {
  it("uses a newer unsaved draft for the same workflow", () => {
    const result = resolveDraftGraph(draft(), server());

    expect(result.source).toBe("draft");
    expect(result.name).toBe("Draft name");
    expect(result.graph.nodes).toEqual(draftNodes);
    expect(result.graph.edges).toEqual(draftEdges);
  });

  it("uses the server copy when the server is newer", () => {
    const result = resolveDraftGraph(draft({ graphUpdatedAt: 500 }), server({ updatedAt: 1000 }));

    expect(result.source).toBe("server");
    expect(result.name).toBe("Server name");
    expect(result.graph.nodes).toEqual(serverNodes);
    expect(result.graph.edges).toEqual(serverEdges);
  });

  it("uses the server copy when timestamps are equal (draft must be strictly newer)", () => {
    const result = resolveDraftGraph(draft({ graphUpdatedAt: 1000 }), server({ updatedAt: 1000 }));

    expect(result.source).toBe("server");
  });

  it("ignores a draft bound to a different workflow", () => {
    const result = resolveDraftGraph(draft({ workflowId: "wf-other" }), server());

    expect(result.source).toBe("server");
  });

  it("ignores a draft with no bound workflow", () => {
    const result = resolveDraftGraph(draft({ workflowId: null }), server());

    expect(result.source).toBe("server");
  });

  it("uses the server copy when there is no draft", () => {
    const result = resolveDraftGraph(null, server());

    expect(result.source).toBe("server");
    expect(result.name).toBe("Server name");
  });
});
