import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from "./workflow-graph";

const NODE_WIDTH = 296;
const NODE_HEIGHT = 180;
const COL_GAP = 370;
const BRANCH_ROW_GAP = 230;
const TIER_ROW_GAP = 340;
const BASE_X = 60;
const BASE_Y = 120;
const WAVE_OFFSETS = [0, -56, 56, -28] as const;

function staggeredSlot(index: number, maxCols = 3): { x: number; y: number } {
  const col = index % maxCols;
  const tier = Math.floor(index / maxCols);
  const tierOffsetX = (tier % 2) * 140;
  const waveY = WAVE_OFFSETS[col % WAVE_OFFSETS.length];
  return {
    x: BASE_X + col * COL_GAP + tierOffsetX,
    y: BASE_Y + tier * TIER_ROW_GAP + waveY,
  };
}

function computeLayers(nodes: WorkflowNode[], edges: WorkflowEdge[]): Map<string, number> {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const outgoing = new Map<string, string[]>();
  const indegree = new Map<string, number>();

  for (const node of nodes) {
    outgoing.set(node.id, []);
    indegree.set(node.id, 0);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target) || edge.source === edge.target) continue;
    outgoing.get(edge.source)!.push(edge.target);
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  }

  const layers = new Map<string, number>();
  const queue: string[] = [];
  for (const node of nodes) {
    if ((indegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
      layers.set(node.id, 0);
    }
  }

  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited.add(current);
    const currentLayer = layers.get(current) ?? 0;
    for (const next of outgoing.get(current) ?? []) {
      const candidate = currentLayer + 1;
      if (candidate > (layers.get(next) ?? 0)) {
        layers.set(next, candidate);
      }
      const nextIn = (indegree.get(next) ?? 1) - 1;
      indegree.set(next, nextIn);
      if (nextIn <= 0 && !visited.has(next)) {
        queue.push(next);
      }
    }
  }

  // Fallback for any nodes trapped in a cycle
  for (const node of nodes) {
    if (!layers.has(node.id)) {
      layers.set(node.id, 0);
    }
  }

  return layers;
}

function resolveCollisions(positions: Map<string, { x: number; y: number }>, order: string[]): void {
  const minXGap = NODE_WIDTH + 40;
  const minYGap = NODE_HEIGHT + 30;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const pos = positions.get(id)!;
    let adjusted = true;
    let guard = 0;
    while (adjusted && guard < 20) {
      adjusted = false;
      guard++;
      for (let j = 0; j < i; j++) {
        const other = positions.get(order[j])!;
        if (Math.abs(pos.x - other.x) < minXGap && Math.abs(pos.y - other.y) < minYGap) {
          pos.y = other.y + minYGap;
          adjusted = true;
        }
      }
    }
  }
}

function normalizeBranchEdges(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowEdge[] {
  const typeById = new Map(nodes.map((n) => [n.id, n.type]));
  const usedHandles = new Map<string, Set<string>>();

  for (const edge of edges) {
    if (!edge.sourceHandle) continue;
    const set = usedHandles.get(edge.source) ?? new Set<string>();
    set.add(edge.sourceHandle);
    usedHandles.set(edge.source, set);
  }

  return edges.map((edge) => {
    if (edge.sourceHandle) return edge;
    const sourceType = typeById.get(edge.source);
    if (sourceType !== "condition" && sourceType !== "loop") return edge;

    const candidates = sourceType === "condition" ? ["true", "false"] : ["body", "done"];
    const used = usedHandles.get(edge.source) ?? new Set<string>();
    const nextHandle = candidates.find((h) => !used.has(h));
    if (!nextHandle) return edge;

    used.add(nextHandle);
    usedHandles.set(edge.source, used);
    return { ...edge, sourceHandle: nextHandle };
  });
}

/**
 * Arranges workflow nodes in a readable left-to-right staggered layout
 * instead of a straight line, respecting branches and avoiding overlaps.
 */
export function layoutWorkflowGraph(graph: WorkflowGraph): WorkflowGraph {
  if (graph.nodes.length === 0) return graph;

  const edges = normalizeBranchEdges(graph.nodes, graph.edges);

  // When edges haven't streamed in yet, scatter nodes progressively in a 2D staggered grid
  // so they appear cleanly across the canvas rather than stacking at (0, 0).
  if (edges.length === 0) {
    return {
      ...graph,
      edges,
      nodes: graph.nodes.map((node, index) => ({
        ...node,
        position: staggeredSlot(index),
      })),
    };
  }

  const layers = computeLayers(graph.nodes, edges);
  const byLayer = new Map<number, WorkflowNode[]>();
  let maxLayer = 0;
  for (const node of graph.nodes) {
    const layer = layers.get(node.id) ?? 0;
    if (layer > maxLayer) maxLayer = layer;
    const list = byLayer.get(layer) ?? [];
    list.push(node);
    byLayer.set(layer, list);
  }

  const isPureChain = maxLayer >= 3 && [...byLayer.values()].every((list) => list.length === 1);
  if (isPureChain) {
    const orderedIds: string[] = [];
    for (let layer = 0; layer <= maxLayer; layer++) {
      const list = byLayer.get(layer) ?? [];
      for (const n of list) orderedIds.push(n.id);
    }
    const posById = new Map<string, { x: number; y: number }>();
    orderedIds.forEach((id, index) => {
      posById.set(id, staggeredSlot(index, maxLayer >= 4 ? 3 : 4));
    });
    return {
      ...graph,
      edges,
      nodes: graph.nodes.map((node) => ({
        ...node,
        position: posById.get(node.id) ?? node.position,
      })),
    };
  }

  const incoming = new Map<string, string[]>();
  const branchRank = new Map<string, number>();
  for (const node of graph.nodes) incoming.set(node.id, []);
  for (const edge of edges) {
    if (incoming.has(edge.target)) incoming.get(edge.target)!.push(edge.source);
    if (edge.sourceHandle === "true" || edge.sourceHandle === "body") {
      branchRank.set(edge.target, -1);
    } else if (edge.sourceHandle === "false" || edge.sourceHandle === "done") {
      branchRank.set(edge.target, 1);
    }
  }

  const positions = new Map<string, { x: number; y: number }>();
  const orderedIds: string[] = [];

  for (let layer = 0; layer <= maxLayer; layer++) {
    const layerNodes = byLayer.get(layer) ?? [];
    if (layerNodes.length === 0) continue;

    // Sort nodes in this layer by the average Y of their already-placed parents
    // so edges don't unnecessarily cross.
    const desiredY = new Map<string, number>();
    for (const node of layerNodes) {
      const parentYs = (incoming.get(node.id) ?? [])
        .map((pid) => positions.get(pid)?.y)
        .filter((y): y is number => typeof y === "number");
      if (parentYs.length > 0) {
        desiredY.set(node.id, parentYs.reduce((a, b) => a + b, 0) / parentYs.length);
      }
    }

    layerNodes.sort((a, b) => {
      const yDiff = (desiredY.get(a.id) ?? BASE_Y) - (desiredY.get(b.id) ?? BASE_Y);
      if (yDiff !== 0) return yDiff;
      return (branchRank.get(a.id) ?? 0) - (branchRank.get(b.id) ?? 0);
    });

    const waveY = WAVE_OFFSETS[layer % WAVE_OFFSETS.length];
    const centerIndex = (layerNodes.length - 1) / 2;

    layerNodes.forEach((node, idx) => {
      const parentCenter = desiredY.get(node.id);
      const baseCenter = parentCenter !== undefined && layerNodes.length === 1
        ? parentCenter + (layer % 2 === 0 ? -24 : 24)
        : BASE_Y + waveY + (idx - centerIndex) * BRANCH_ROW_GAP;
      positions.set(node.id, {
        x: BASE_X + layer * COL_GAP,
        y: Math.round(baseCenter),
      });
      orderedIds.push(node.id);
    });
  }

  resolveCollisions(positions, orderedIds);

  return {
    ...graph,
    edges,
    nodes: graph.nodes.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? node.position,
    })),
  };
}

/**
 * Preserves positions of existing nodes while placing newly added nodes in
 * non-overlapping staggered positions near their connected neighbors.
 */
export function layoutPatchNodes(previousGraph: WorkflowGraph, nextGraph: WorkflowGraph): WorkflowGraph {
  const existingIds = new Set(previousGraph.nodes.map((n) => n.id));
  const placed: WorkflowNode[] = [];
  const added: WorkflowNode[] = [];

  for (const node of nextGraph.nodes) {
    if (existingIds.has(node.id)) {
      placed.push(node);
    } else {
      added.push(node);
    }
  }

  if (added.length === 0) return nextGraph;

  const placedById = new Map(placed.map((n) => [n.id, n]));
  const occupied = placed.map((n) => ({ ...n.position }));

  const collides = (pos: { x: number; y: number }) =>
    occupied.some(
      (other) => Math.abs(pos.x - other.x) < NODE_WIDTH + 40 && Math.abs(pos.y - other.y) < NODE_HEIGHT + 30,
    );

  const repositionedAdded = added.map((node, idx) => {
    const incomingEdge = nextGraph.edges.find((e) => e.target === node.id && placedById.has(e.source));
    const outgoingEdge = nextGraph.edges.find((e) => e.source === node.id && placedById.has(e.target));
    const anchor = incomingEdge
      ? placedById.get(incomingEdge.source)!.position
      : outgoingEdge
        ? placedById.get(outgoingEdge.target)!.position
        : null;

    let candidate = anchor
      ? {
          x: anchor.x + (incomingEdge ? COL_GAP : -COL_GAP),
          y: anchor.y + WAVE_OFFSETS[(idx + 1) % WAVE_OFFSETS.length],
        }
      : { ...node.position };

    let step = 0;
    while (collides(candidate) && step < 12) {
      step++;
      candidate = {
        x: candidate.x + (step % 2 === 0 ? 60 : 0),
        y: candidate.y + BRANCH_ROW_GAP,
      };
    }

    occupied.push(candidate);
    const updated = { ...node, position: candidate };
    placedById.set(node.id, updated);
    return updated;
  });

  const edges = normalizeBranchEdges(nextGraph.nodes, nextGraph.edges);
  const byId = new Map([...placed, ...repositionedAdded].map((n) => [n.id, n]));
  return {
    ...nextGraph,
    edges,
    nodes: nextGraph.nodes.map((n) => byId.get(n.id) ?? n),
  };
}
