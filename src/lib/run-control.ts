import type { WorkflowGraph, WorkflowNode } from "./workflow-graph";

export type ConditionDecision = { branch: "true" | "false"; reason: string };

export function parseConditionDecision(raw: unknown): ConditionDecision | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const branch =
    obj.branch === true || obj.branch === "true"
      ? "true"
      : obj.branch === false || obj.branch === "false"
        ? "false"
        : null;
  if (!branch) return null;
  const reason = typeof obj.reason === "string" ? obj.reason : "";
  return { branch, reason };
}

export function extractLoopItems(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return extractLoopItems(parsed);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  for (const key of ["items", "list", "rows", "subjects", "values"]) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[];
  }
  if (obj.result !== undefined) return extractLoopItems(obj.result);
  return null;
}

export function edgesFromSource(graph: WorkflowGraph, nodeId: string) {
  return graph.edges.filter((e) => e.source === nodeId);
}

export function conditionTargets(graph: WorkflowGraph, nodeId: string): { trueId?: string; falseId?: string } {
  const edges = edgesFromSource(graph, nodeId);
  const find = (handles: string[]) =>
    edges.find((e) => e.sourceHandle && handles.includes(e.sourceHandle))?.target ??
      undefined;
  let trueId = find(["true", "yes"]);
  let falseId = find(["false", "no"]);
  if (!trueId || !falseId) {
    const unlabeled = edges.filter((e) => !e.sourceHandle);
    if (!trueId) trueId = unlabeled[0]?.target;
    if (!falseId) falseId = unlabeled.find((e) => e.target !== trueId)?.target;
  }
  return { trueId, falseId };
}

export function loopTargets(graph: WorkflowGraph, nodeId: string): { bodyId?: string; doneId?: string } {
  const edges = edgesFromSource(graph, nodeId);
  const by = (handles: string[]) => edges.find((e) => e.sourceHandle && handles.includes(e.sourceHandle))?.target;
  let bodyId = by(["body", "each", "loop"]);
  let doneId = by(["done", "next", "after"]);
  if (!bodyId || !doneId) {
    const unlabeled = edges.filter((e) => !e.sourceHandle);
    if (!bodyId) bodyId = unlabeled[0]?.target;
    if (!doneId) doneId = unlabeled.find((e) => e.target !== bodyId)?.target;
  }
  return { bodyId, doneId };
}

function reachable(graph: WorkflowGraph, startIds: string[], stopIds: Set<string>): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of graph.edges) {
    const arr = adj.get(e.source) ?? [];
    arr.push(e.target);
    adj.set(e.source, arr);
  }
  const seen = new Set<string>();
  const queue = [...startIds];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id) || stopIds.has(id)) continue;
    seen.add(id);
    for (const next of adj.get(id) ?? []) queue.push(next);
  }
  return seen;
}

export function skippedForCondition(graph: WorkflowGraph, nodeId: string, taken: "true" | "false"): string[] {
  const { trueId, falseId } = conditionTargets(graph, nodeId);
  const takenId = taken === "true" ? trueId : falseId;
  const notTakenId = taken === "true" ? falseId : trueId;
  if (!notTakenId) return [];
  const stop = new Set<string>([nodeId]);
  const takenReach = takenId ? reachable(graph, [takenId], stop) : new Set<string>();
  if (takenId) takenReach.add(takenId);
  const notTakenReach = reachable(graph, [notTakenId], stop);
  notTakenReach.add(notTakenId);
  return [...notTakenReach].filter((id) => !takenReach.has(id));
}

export function collectLoopBody(graph: WorkflowGraph, loopNodeId: string): WorkflowNode[] {
  const { bodyId, doneId } = loopTargets(graph, loopNodeId);
  if (!bodyId) return [];
  const stop = new Set<string>([loopNodeId]);
  if (doneId) stop.add(doneId);
  const bodyIds = reachable(graph, [bodyId], stop);
  bodyIds.add(bodyId);
  if (doneId) bodyIds.delete(doneId);
  const order = new Map(graph.nodes.map((n, i) => [n.id, i]));
  return (graph.nodes as WorkflowNode[])
    .filter((n) => bodyIds.has(n.id))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}
