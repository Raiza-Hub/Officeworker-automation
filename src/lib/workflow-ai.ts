import {
  workflowEdgeSchema,
  workflowGraphSchema,
  workflowNodeSchema,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from "./workflow-graph";

export type GraphParseResult =
  | { ok: true; graph: WorkflowGraph; explanation: string; title?: string }
  | { ok: false; error: string };

export type GraphPatch = {
  upsertNodes: WorkflowNode[];
  removeNodeIds: string[];
  upsertEdges: WorkflowEdge[];
  removeEdgeIds: string[];
};

export type PatchParseResult =
  | { ok: true; patch: GraphPatch; explanation: string }
  | { ok: false; error: string };

export type PatchApplyResult =
  | { ok: true; graph: WorkflowGraph }
  | { ok: false; error: string };

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type AttachmentRef = { key: string; name: string; mediaType: string; size: number };

export function ensureChatAttachmentsHaveFileNodes(
  graph: WorkflowGraph,
  attachments: AttachmentRef[],
): WorkflowGraph {
  if (attachments.length === 0) return graph;

  const nodes = [...graph.nodes];
  let edges = [...graph.edges];
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgeIds = new Set(edges.map((edge) => edge.id));
  let maxY = nodes.reduce((max, node) => Math.max(max, node.position.y), 0);

  for (const attachment of attachments) {
    const matchingFileNodes = nodes.filter((node) =>
      node.type === "file" &&
      (node.data as { chatAttachmentKey?: string }).chatAttachmentKey === attachment.key,
    );
    let fileNode = matchingFileNodes[0];

    if (matchingFileNodes.length > 1) {
      const canonicalId = matchingFileNodes[0].id;
      const duplicateIds = new Set(matchingFileNodes.slice(1).map((node) => node.id));
      for (const duplicateId of duplicateIds) nodeIds.delete(duplicateId);
      for (const edge of edges) {
        if (duplicateIds.has(edge.source)) edge.source = canonicalId;
        if (duplicateIds.has(edge.target)) edge.target = canonicalId;
      }
      edges = edges.filter((edge) => edge.source !== edge.target);
      const seenConnections = new Set<string>();
      edges = edges.filter((edge) => {
        const key = `${edge.source}|${edge.target}|${edge.sourceHandle ?? ""}|${edge.targetHandle ?? ""}`;
        if (seenConnections.has(key)) return false;
        seenConnections.add(key);
        return true;
      });
      nodes.splice(0, nodes.length, ...nodes.filter((node) => !duplicateIds.has(node.id)));
    }

    if (!fileNode) {
      const suffix = attachment.key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(-48) || "attachment";
      const baseId = `chat_file_${suffix}`;
      let id = baseId;
      let duplicate = 2;
      while (nodeIds.has(id)) id = `${baseId}_${duplicate++}`;
      nodeIds.add(id);
      maxY += 150;
      fileNode = {
        id,
        type: "file",
        position: { x: 0, y: maxY },
        data: {
          label: attachment.name,
          inputs: [],
          chatAttachmentKey: attachment.key,
          chatAttachmentImported: false,
        },
      };
      nodes.push(fileNode);
    }

    const processFileNodes = nodes.filter((node) => node.type === "process-file");
    // When there is one unambiguous processor, make the attachment edge
    // deterministic even if the model omitted it. Multiple processors need
    // task-specific routing, which the graph model supplies.
    if (
      processFileNodes.length === 1 &&
      !edges.some((edge) => edge.source === fileNode!.id && edge.target === processFileNodes[0].id)
    ) {
      const baseEdgeId = `edge_${fileNode.id}_${processFileNodes[0].id}`;
      let id = baseEdgeId;
      let duplicate = 2;
      while (edgeIds.has(id)) id = `${baseEdgeId}_${duplicate++}`;
      edgeIds.add(id);
      edges.push({ id, source: fileNode.id, target: processFileNodes[0].id });
    }
  }

  return { nodes, edges };
}

function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return text.slice(start, end + 1);
}

function formatIssue(
  issues: Array<{ path: PropertyKey[]; message: string }>,
): string {
  const issue = issues[0];
  const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
  return `Invalid workflow graph${path}: ${issue?.message ?? "invalid graph"}`;
}

function normalizeExplanation(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const title = value.trim().replace(/\s+/g, " ").slice(0, 60).trim();
  return title ? title : undefined;
}

export function parseModelGraph(text: string): GraphParseResult {
  const json = extractJsonObject(text);
  if (!json) return { ok: false, error: "Model did not return a JSON graph" };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: "Model returned malformed JSON" };
  }
  const obj = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const graphValue = obj.graph ?? value;
  const result = workflowGraphSchema.safeParse(graphValue);
  if (!result.success) return { ok: false, error: formatIssue(result.error.issues) };
  const explanation = normalizeExplanation(
    obj.explanation,
    describeGraph(result.data),
  );
  const title = normalizeTitle(obj.title);
  return { ok: true, graph: result.data, explanation, ...(title ? { title } : {}) };
}

export function describeGraph(graph: WorkflowGraph): string {
  if (graph.nodes.length === 0) return "I couldn't identify any workflow steps from that request.";
  const labels = graph.nodes.map((n) => n.data.label || n.type);
  const head = labels.slice(0, 5).join(", ");
  const more = labels.length > 5 ? `, and ${labels.length - 5} more` : "";
  return `I built a ${graph.nodes.length}-step workflow: ${head}${more}. Review the nodes, fill any empty inputs, then save or run when ready.`;
}

export function describePatch(graph: WorkflowGraph, patch: GraphPatch): string {
  const added = patch.upsertNodes.filter((n) => !graph.nodes.some((g) => g.id === n.id)).length;
  const updated = patch.upsertNodes.length - added;
  const removed = patch.removeNodeIds.length;
  const parts: string[] = [];
  if (added) parts.push(`added ${added} node${added === 1 ? "" : "s"}`);
  if (updated) parts.push(`updated ${updated} node${updated === 1 ? "" : "s"}`);
  if (removed) parts.push(`removed ${removed} node${removed === 1 ? "" : "s"}`);
  if (parts.length === 0) return "No graph changes were needed.";
  return `I ${parts.join(", ")}. The rest of the workflow was left as-is.`;
}

export function extractPartialGraph(text: string): WorkflowGraph {
  const nodes = extractObjectsAfterKey(text, "nodes")
    .map((value) => workflowNodeSchema.safeParse(value))
    .filter((r): r is { success: true; data: WorkflowNode } => r.success)
    .map((r) => r.data);
  const edges = extractObjectsAfterKey(text, "edges")
    .map((value) => workflowEdgeSchema.safeParse(value))
    .filter((r): r is { success: true; data: WorkflowEdge } => r.success)
    .map((r) => r.data);
  return dedupeGraph({ nodes, edges });
}

function dedupeGraph(graph: WorkflowGraph): WorkflowGraph {
  const nodes = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) nodes.set(node.id, node);
  const edges = new Map<string, WorkflowEdge>();
  for (const edge of graph.edges) edges.set(edge.id, edge);
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

function extractObjectsAfterKey(text: string, key: string): unknown[] {
  const marker = `"${key}"`;
  const keyIndex = text.indexOf(marker);
  if (keyIndex === -1) return [];
  const arrayStart = text.indexOf("[", keyIndex + marker.length);
  if (arrayStart === -1) return [];
  const out: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escape = false;
  for (let i = arrayStart + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
      continue;
    }
    if (ch === "}") {
      depth--;
      if (depth === 0 && start !== -1) {
        const slice = text.slice(start, i + 1);
        try {
          out.push(JSON.parse(slice));
        } catch {
          // partial object
        }
        start = -1;
      }
      continue;
    }
    if (ch === "]" && depth === 0) break;
  }
  return out;
}

export function parseModelPatch(text: string): PatchParseResult {
  const json = extractJsonObject(text);
  if (!json) return { ok: false, error: "Model did not return a JSON patch" };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: "Model returned malformed JSON" };
  }
  if (!value || typeof value !== "object") {
    return { ok: false, error: "Model returned an invalid patch" };
  }
  const raw = value as Record<string, unknown>;
  const patchValue = (raw.patch && typeof raw.patch === "object" ? raw.patch : raw) as Record<string, unknown>;
  const upsertNodes = parseArray(patchValue.upsertNodes ?? [], workflowNodeSchema);
  if (!upsertNodes.ok) return { ok: false, error: `Invalid patch node: ${upsertNodes.error}` };
  const upsertEdges = parseArray(patchValue.upsertEdges ?? [], workflowEdgeSchema);
  if (!upsertEdges.ok) return { ok: false, error: `Invalid patch edge: ${upsertEdges.error}` };
  const removeNodeIds = parseStringArray(patchValue.removeNodeIds ?? []);
  const removeEdgeIds = parseStringArray(patchValue.removeEdgeIds ?? []);
  if (!removeNodeIds.ok) return { ok: false, error: "Invalid patch removeNodeIds" };
  if (!removeEdgeIds.ok) return { ok: false, error: "Invalid patch removeEdgeIds" };
  const patch = {
    upsertNodes: upsertNodes.items,
    upsertEdges: upsertEdges.items,
    removeNodeIds: removeNodeIds.items,
    removeEdgeIds: removeEdgeIds.items,
  };
  return {
    ok: true,
    patch,
    explanation: normalizeExplanation(raw.explanation, ""),
  };
}

function parseArray<T>(
  value: unknown,
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } },
): { ok: true; items: T[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: "expected array" };
  const items: T[] = [];
  for (const item of value) {
    const parsed = schema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      return { ok: false, error: `${issue?.message ?? "invalid"}${path}` };
    }
    items.push(parsed.data);
  }
  return { ok: true, items };
}

function parseStringArray(value: unknown): { ok: true; items: string[] } | { ok: false } {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    return { ok: false };
  }
  return { ok: true, items: value as string[] };
}

export function applyGraphPatch(graph: WorkflowGraph, patch: GraphPatch): PatchApplyResult {
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const id of patch.removeNodeIds) nodeMap.delete(id);
  for (const node of patch.upsertNodes) nodeMap.set(node.id, node);

  const removed = new Set(patch.removeNodeIds);
  const edgeMap = new Map(
    graph.edges
      .filter((e) => !removed.has(e.source) && !removed.has(e.target))
      .map((e) => [e.id, e]),
  );
  for (const id of patch.removeEdgeIds) edgeMap.delete(id);
  for (const edge of patch.upsertEdges) {
    if (nodeMap.has(edge.source) && nodeMap.has(edge.target)) {
      edgeMap.set(edge.id, edge);
    }
  }

  for (const [id, edge] of edgeMap) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) edgeMap.delete(id);
  }

  const merged = { nodes: [...nodeMap.values()], edges: [...edgeMap.values()] };
  const result = workflowGraphSchema.safeParse(merged);
  if (!result.success) return { ok: false, error: formatIssue(result.error.issues) };
  return { ok: true, graph: result.data };
}

const GRAPH_CONTRACT = `You build workflow graphs as JSON. Return ONLY a single JSON object (no markdown fences, no commentary).

Graph schema (for generation):
{"explanation": string, "title": string, "graph": {"nodes":[WorkflowNode,...], "edges":[WorkflowEdge,...]}}

Patch schema (for edits):
{"explanation": string, "patch": {"upsertNodes":[WorkflowNode,...], "removeNodeIds":[string,...], "upsertEdges":[WorkflowEdge,...], "removeEdgeIds":[string,...]}}

WorkflowNode:
{"id":string,"type":NodeType,"position":{"x":number,"y":number},"data":<type-specific>}

Node types (exactly 10): trigger, input, browser-task, file, process-file, llm-step, condition, loop, human-approval, output.

Data by type:
- trigger: {"label":string,"triggerKind":"manual"|"schedule"}
- input: {"label":string,"inputs":CustomInput[]}
- browser-task: {"label":string,"goal":string (REQUIRED, non-empty),"allowedOrigins":string (REQUIRED, comma-separated origins or empty string ""),"inputs":CustomInput[]}
- file: {"label":string,"chatAttachmentKey"?:string,"chatAttachmentImported"?:boolean}
- process-file|llm-step|condition|loop|human-approval|output: {"label":string,"goal":string (REQUIRED, non-empty)}

CustomInput: {"id":string,"label":string,"type":"text"|"number"|"secret","value":string}

Rules:
- Every goal-bearing node (browser-task, process-file, llm-step, condition, loop, human-approval, output) MUST have a meaningful non-empty goal that states assumptions.
- Add CustomInput fields only to Input nodes (keep browser-task inputs as []). Other nodes receive their data through goals, graph edges, dedicated File node attachments, or their own configuration.
- Missing concrete values (URLs, credentials, account names) MUST be represented as empty text/number/secret input slots on Input nodes (value:"") connected to the steps that need them; do NOT invent secrets/URLs.
- File nodes do not use CustomInput fields. A File node contains one real uploaded file.
- For every available chat attachment, create or reuse one File node with chatAttachmentKey set to that attachment's exact key and chatAttachmentImported set to false. Never put chat attachment keys into CustomInput values.
- In graph edits, reuse an existing File node whose chatAttachmentKey matches an available attachment; do not make duplicate File nodes for the same key. Preserve its node id and any existing edges unless the user's instruction changes them.
- Connect File nodes to the Process File node(s) that need their contents. Add a Process File node when the user's request requires processing an attached file and no suitable one exists. A Browser Task or LLM Step cannot read attached file bytes directly; do not connect a file to those nodes as a substitute for file access.
- browser-task MUST include allowedOrigins ("" when unknown).
- Use stable string ids (e.g. "trigger-1", "browser-1"). Positions should flow left-to-right with staggered y offsets for branches and steps (x increasing by ~370, y varied around 60-320).
- Connect nodes with edges: {"id":string,"source":nodeId,"target":nodeId,"sourceHandle"?:string}. For edges leaving a "condition" node, ALWAYS set "sourceHandle" to "true" or "false". For edges leaving a "loop" node, ALWAYS set "sourceHandle" to "body" or "done".
- "explanation" must be a short, friendly chat message (2-5 sentences) explaining what you built/changed and what the user should fill in next. Refer to nodes by label.`;

function formatAttachments(attachments: AttachmentRef[]): string {
  if (attachments.length === 0) return "None.";
  return attachments
    .map((a) => `- ${a.name} (type: ${a.mediaType || "unknown"}, size: ${a.size} bytes, key: ${a.key})`)
    .join("\n");
}

// Secrets must never reach the model: every secret-typed input value is
// replaced with a placeholder (vault references are opaque but pointless to
// the LLM; defensively redacts any literal that slipped through too).
export function redactGraphForPrompt(graph: WorkflowGraph): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const inputs = (node.data as { inputs?: Array<{ id: string; label: string; type: string; value: string }> }).inputs;
      if (!inputs?.length) return node;
      const data: Record<string, unknown> = { ...(node.data as Record<string, unknown>) };
      data.inputs = inputs.map((input) =>
        input.type === "secret" && input.value !== "" ? { ...input, value: "[saved secret]" } : input,
      );
      return { ...node, data } as WorkflowNode;
    }),
  };
}

export function buildGenerationMessages(prompt: string, attachments: AttachmentRef[] = []): ChatMessage[] {
  return [
    {
      role: "system",
      content:
        GRAPH_CONTRACT +
        "\n\nProduce a complete, valid workflow graph for the user's task. Be concrete in goals and conservative about unknown values (leave them as empty inputs)." +
        "\nAlso return a short, specific workflow title (3-7 words) in `title` for this new workflow. Do not include `title` in patch responses." +
        "\n\nAttachment handling: chat attachments are copied into workflow File node slots after the graph is validated. Create or reuse a File node for each available attachment using its exact key in chatAttachmentKey, set chatAttachmentImported to false, and connect it to the appropriate Process File node(s). If the task needs file processing, create a Process File node if needed. Do not create file-type CustomInput fields or invent attachment keys." +
        `\n\nAvailable attachments:\n${formatAttachments(attachments)}`,
    },
    { role: "user", content: prompt },
  ];
}

export function buildPatchMessages(
  instruction: string,
  currentGraph: WorkflowGraph,
  attachments: AttachmentRef[] = [],
): ChatMessage[] {
  const safeGraph = redactGraphForPrompt(currentGraph);
  return [
    {
      role: "system",
      content:
        `You edit an existing workflow graph. Return ONLY a JSON patch object (no markdown, no commentary). Use the patch schema.\n\nRules:\n- Only include nodes/edges you are adding or changing in upsertNodes/upsertEdges.\n- Do NOT include untouched nodes; they are preserved automatically.\n- Set removeNodeIds/removeEdgeIds only for items that must be deleted.\n- The merged graph MUST remain valid per the contract.\n- Preserve existing node ids when editing an existing node; keep user-authored values unless the instruction changes them.\n- Add CustomInput fields only to Input nodes (keep browser-task inputs as []). Never create a file-type CustomInput or put a chat attachment key in a CustomInput.\n- For each available chat attachment, reuse a matching File node by chatAttachmentKey or add one File node with the exact key and chatAttachmentImported:false. Connect File nodes only to relevant Process File steps; create a Process File node when the request needs file processing and no suitable node exists.\n- Never invent, echo, or modify secret input values ("[saved secret]" placeholders are opaque); keep secret inputs empty or untouched.\n- "explanation" must describe what you changed.\n\n` +
        GRAPH_CONTRACT +
        `\n\nAvailable attachments:\n${formatAttachments(attachments)}`,
    },
    {
      role: "user",
      content:
        `Current graph JSON:\n${JSON.stringify(safeGraph)}\n\nInstruction:\n${instruction}`,
    },
  ];
}
