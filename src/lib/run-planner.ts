import type { WorkflowGraph, WorkflowNode } from "./workflow-graph";

export function planRunOrder(graph: WorkflowGraph): WorkflowNode[] {
  const nodes = graph.nodes as WorkflowNode[];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    outgoing.get(edge.source)!.push(edge.target);
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  }
  // Kahn's algorithm with stable lexical tie-break by original index for determinism.
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const ready = nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  ready.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
  const order: WorkflowNode[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(byId.get(id)!);
    const next = [...(outgoing.get(id) ?? [])].sort(
      (a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0),
    );
    for (const dep of next) {
      const nextDeg = (indegree.get(dep) ?? 0) - 1;
      indegree.set(dep, nextDeg);
      if (nextDeg === 0) {
        ready.push(dep);
        ready.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
      }
    }
  }
  if (order.length !== nodes.length) {
    throw new Error("Workflow graph contains a cycle");
  }
  return order;
}

export function summarizeNodeForRun(node: WorkflowNode) {
  const data = node.data as { label?: string; goal?: string; allowedOrigins?: string; inputs?: Array<{ id: string; label: string; type: string; value: string }> };
  return {
    nodeId: node.id,
    nodeType: node.type,
    label: data.label ?? node.type,
    goal: data.goal,
    allowedOrigins: data.allowedOrigins,
    inputs: (data.inputs ?? []).map((i) => ({ id: i.id, label: i.label, type: i.type, value: i.value })),
  };
}
