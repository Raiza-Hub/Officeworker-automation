// Draft reconciliation: a workflow page may find both a saved server copy and
// a locally persisted draft for the same workflow. The newest edit wins; ties
// go to the server so a successful save always settles cleanly.

export type DraftForReconcile = {
  workflowId: string | null;
  name: string;
  nodes: unknown[];
  edges: unknown[];
  graphUpdatedAt: number;
};

export type ServerWorkflowForReconcile = {
  _id: string;
  name: string;
  updatedAt: number;
  graph: { nodes: unknown[]; edges: unknown[] };
};

export type ReconcileResult = {
  name: string;
  graph: { nodes: unknown[]; edges: unknown[] };
  source: "draft" | "server";
};

export function resolveDraftGraph(
  draft: DraftForReconcile | null,
  workflow: ServerWorkflowForReconcile,
): ReconcileResult {
  if (
    draft &&
    draft.workflowId === workflow._id &&
    draft.graphUpdatedAt > workflow.updatedAt
  ) {
    return {
      name: draft.name,
      graph: { nodes: draft.nodes, edges: draft.edges },
      source: "draft",
    };
  }

  return {
    name: workflow.name,
    graph: workflow.graph,
    source: "server",
  };
}
