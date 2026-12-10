"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Maximize, Plus, Search, Sparkles, X, ZoomIn, ZoomOut } from "lucide-react";
import { WorkflowChatPanel } from "@/components/ai-chat/workflow-chat-panel";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { WorkflowNodeCard } from "@/components/workflow-node";
import { NodeIcon, nodeLabel, nodeVisuals } from "@/components/node-icon";
import { FileNodeAttachments } from "@/components/file-node-attachments";
import {
  createWorkflowNode,
  isGoalBearingType,
  workflowGraphSchema,
  workflowNodeTypes,
  type CustomInput,
  type CustomInputType,
  type WorkflowNodeData,
  type WorkflowNodeType,
} from "@/lib/workflow-graph";
import type { WorkflowGraph } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";
import { isVaultRef } from "@/lib/vault-ref";

type RFNode = Node<WorkflowNodeData, WorkflowNodeType>;

const nodeTypes = Object.fromEntries(
  workflowNodeTypes.map((type) => [type, WorkflowNodeCard]),
) as Record<WorkflowNodeType, typeof WorkflowNodeCard>;

// Node library groups (FlowAI-style collapsible sections).
const nodeGroups: Array<{ name: string; types: WorkflowNodeType[] }> = [
  { name: "Flow", types: ["trigger", "input", "output"] },
  { name: "Browser", types: ["browser-task"] },
  { name: "AI", types: ["llm-step"] },
  { name: "Files", types: ["file", "process-file"] },
  { name: "Logic", types: ["condition", "loop"] },
  { name: "Governance", types: ["human-approval"] },
];

function toFlowNodes(nodes: Array<{ id: string; type: WorkflowNodeType; position: { x: number; y: number }; data: WorkflowNodeData }>): RFNode[] {
  return nodes.map((node) => ({
    id: node.id,
    type: node.type,
    position: node.position,
    data: node.data,
  }));
}

function toFlowEdges(edges: Array<{ id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string }>): Edge[] {
  return edges.map((edge) => ({ ...edge }));
}

function inputId() {
  return `in_${Math.random().toString(36).slice(2, 10)}`;
}

function nodeId() {
  return `node_${Math.random().toString(36).slice(2, 10)}`;
}

const inputTypes: CustomInputType[] = ["text", "number", "secret", "file"];

const fieldClass =
  "w-full rounded-md border border-border bg-white px-3 py-2 text-sm text-foreground outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-blue-400/35";

function CanvasToolbar() {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useViewport().zoom;
  const buttonClass =
    "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40";
  return (
    <Panel position="bottom-center">
      <div className="workflow-floating-surface flex items-center gap-1 rounded-lg border border-border bg-background p-1.5">
        <button type="button" className={buttonClass} onClick={() => zoomOut({ duration: 150 })} aria-label="Zoom out">
          <ZoomOut className="size-4" />
        </button>
        <span className="min-w-12 text-center text-xs font-medium tabular-nums text-foreground">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" className={buttonClass} onClick={() => zoomIn({ duration: 150 })} aria-label="Zoom in">
          <ZoomIn className="size-4" />
        </button>
        <span className="mx-1 h-5 w-px bg-border" />
        <button type="button" className={buttonClass} onClick={() => fitView({ duration: 200 })} aria-label="Fit view">
          <Maximize className="size-4" />
        </button>
      </div>
    </Panel>
  );
}

export function WorkflowEditor({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <WorkflowEditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}

function WorkflowEditorInner({ workflowId }: { workflowId: string }) {
  const id = workflowId as Id<"workflows">;
  const workflow = useQuery(api.workflows.get, { id });
  const saveGraph = useMutation(api.workflows.saveGraph);
  const rename = useMutation(api.workflows.rename);

  const [nodes, setNodes] = useState<RFNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hydratedFor, setHydratedFor] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [chatOpen, setChatOpen] = useState(false);

  if (workflow && hydratedFor !== workflow._id) {
    const parsed = workflowGraphSchema.safeParse(workflow.graph);
    if (parsed.success) {
      setNodes(toFlowNodes(parsed.data.nodes as Array<{ id: string; type: WorkflowNodeType; position: { x: number; y: number }; data: WorkflowNodeData }>));
      setEdges(toFlowEdges(parsed.data.edges));
    }
    setName(workflow.name);
    setHydratedFor(workflow._id);
  }

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  const onNodesChange: OnNodesChange<RFNode> = useCallback((changes) => {
    setNodes((current) => (changes as unknown as { applyTo: (n: RFNode[]) => RFNode[] }).applyTo(current));
    setSaveState("idle");
  }, []);

  const onEdgesChange: OnEdgesChange<Edge> = useCallback((changes) => {
    setEdges((current) => (changes as unknown as { applyTo: (n: Edge[]) => Edge[] }).applyTo(current));
    setSaveState("idle");
  }, []);

  const onConnect = useCallback((connection: Connection) => {
    setEdges((current) => addEdge({ ...connection, id: `e_${nodeId()}` }, current));
    setSaveState("idle");
  }, []);

  const onSelectionChange = useCallback(({ nodes: selected }: OnSelectionChangeParams<RFNode, Edge>) => {
    setSelectedNodeId(selected[0]?.id ?? null);
  }, []);

  const addNode = (type: WorkflowNodeType) => {
    const count = nodes.length;
    const node = createWorkflowNode(type, nodeId(), { x: 80 + (count % 4) * 40, y: 80 + count * 40 });
    setNodes((current) => [...current, { ...node } as RFNode]);
    setSaveState("idle");
  };

  const updateSelected = (updater: (data: WorkflowNodeData) => WorkflowNodeData) => {
    if (!selectedNodeId) return;
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedNodeId ? { ...node, data: updater(node.data) } : node,
      ),
    );
    setSaveState("idle");
  };

  const onSave = async () => {
    setSaveState("saving");
    setSaveError(null);
    const missingGoal = nodes.find((n) => isGoalBearingType(n.type as WorkflowNodeType) && !String((n.data as { goal?: string }).goal ?? "").trim());
    if (missingGoal) {
      setSaveState("error");
      setSaveError(`Invalid workflow graph (nodes): "${missingGoal.data.label || missingGoal.type}" needs a goal`);
      setSelectedNodeId(missingGoal.id);
      return;
    }
    const graph = {
      nodes: nodes.map(({ id: nodeId, type, position, data }) => ({ id: nodeId, type, position, data })),
      edges: edges.map(({ id: edgeId, source, target, sourceHandle, targetHandle }) => ({
        id: edgeId,
        source,
        target,
        sourceHandle: sourceHandle ?? undefined,
        targetHandle: targetHandle ?? undefined,
      })),
    };
    const parsed = workflowGraphSchema.safeParse(graph);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      setSaveState("error");
      setSaveError(`Invalid workflow graph${path}: ${issue?.message ?? "invalid graph"}`);
      return;
    }
    try {
      await saveGraph({ id, graph: parsed.data });
      setSaveState("saved");
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Save failed");
    }
  };

  const onRename = async () => {
    if (!workflow) return;
    if (name.trim() && name.trim() !== workflow.name) {
      await rename({ id, name: name.trim() });
    }
  };

  const getGraph = useCallback(() => {
    return {
      nodes: nodes.map(({ id: nodeId, type, position, data }) => ({
        id: nodeId,
        type: type as WorkflowNodeType,
        position,
        data,
      })),
      edges: edges.map(({ id: edgeId, source, target, sourceHandle, targetHandle }) => ({
        id: edgeId,
        source,
        target,
        sourceHandle: sourceHandle ?? undefined,
        targetHandle: targetHandle ?? undefined,
      })),
    } as WorkflowGraph;
  }, [nodes, edges]);

  const applyGraphToCanvas = useCallback((graph: { nodes: Array<{ id: string; type: WorkflowNodeType; position: { x: number; y: number }; data: WorkflowNodeData }>; edges: Array<{ id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string }> }) => {
    setNodes(toFlowNodes(graph.nodes));
    setEdges(toFlowEdges(graph.edges));
    setSaveState("idle");
    setSaveError(null);
  }, []);

  if (workflow === undefined) {
    return <main className="flex min-h-svh items-center justify-center p-6 text-sm text-muted-foreground">Loading workflow…</main>;
  }
  if (workflow === null) {
    return <main className="flex min-h-svh items-center justify-center p-6 text-sm text-muted-foreground">Workflow not found.</main>;
  }

  return (
    <main className="flex h-svh flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">← Workspace</Link>
          <input
            value={name}
            onChange={(e) => { setName(e.target.value); setSaveState("idle"); }}
            onBlur={() => void onRename()}
            className="w-72 rounded-md border bg-transparent px-2 py-1 text-sm font-medium outline-none focus:ring-2 focus:ring-ring"
            aria-label="Workflow name"
          />
        </div>
        <div className="flex items-center gap-3">
          {saveState === "saved" ? <span className="text-xs text-muted-foreground">Saved</span> : null}
          {saveState === "error" && saveError ? <span className="max-w-md truncate text-xs text-destructive" title={saveError}>{saveError}</span> : null}
          <button
            type="button"
            onClick={() => void onSave()}
            disabled={saveState === "saving"}
            className="rounded-lg bg-black px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saveState === "saving" ? "Saving…" : "Save"}
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <ReactFlow<RFNode, Edge>
          className="workflow-canvas"
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onSelectionChange={onSelectionChange}
          deleteKeyCode={["Backspace", "Delete"]}
          fitView
        >
          <Background variant={BackgroundVariant.Dots} gap={14} size={1} color="#d2d2d2" />
          <CanvasToolbar />
        </ReactFlow>

        <NodeLibrary onAdd={addNode} />

        {!chatOpen ? (
          <button
            type="button"
            onClick={() => setChatOpen(true)}
            className="fixed bottom-6 right-6 z-30 flex size-12 items-center justify-center rounded-full border border-white/10 bg-[#252525] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#303030] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            aria-label="Open AI assistant"
            title="Open AI assistant"
          >
            <Sparkles className="size-5" />
          </button>
        ) : null}

        {chatOpen ? (
          <WorkflowChatPanel
            workflowId={id}
            workflowName={name}
            getGraph={getGraph}
            onApplyGraph={applyGraphToCanvas}
            onClose={() => setChatOpen(false)}
          />
        ) : null}

        {selectedNode ? (
          <NodeConfigPanel
            key={selectedNode.id}
            node={selectedNode}
            workflowId={id}
            onChange={updateSelected}
            onClose={() => setSelectedNodeId(null)}
            onDelete={() => {
              setNodes((c) => c.filter((n) => n.id !== selectedNode.id));
              setEdges((c) => c.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id));
              setSelectedNodeId(null);
            }}
          />
        ) : null}
      </div>
    </main>
  );
}

// Secret inputs never hold plaintext in the graph: entering a value encrypts
// it into the vault and stores only a "vault:<id>" reference. Saved secrets
// render masked with Replace/Delete; plaintext typed here stays in local state
// until it is encrypted on blur.
function SecretInputField({
  workflowId,
  nodeId,
  input,
  onVaulted,
  onCleared,
}: {
  workflowId?: string;
  nodeId: string;
  input: CustomInput;
  onVaulted: (ref: string) => void;
  onCleared: () => void;
}) {
  const setSecret = useAction(api.secretsActions.setSecret);
  const deleteSecret = useMutation(api.secrets.deleteSecret);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vaulted = isVaultRef(input.value);

  const saveDraft = async () => {
    const plaintext = draft ?? "";
    setDraft(null);
    if (!workflowId || !plaintext.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { ref } = await setSecret({
        workflowId: workflowId as never,
        nodeId,
        inputId: input.id,
        plaintext,
      });
      onVaulted(ref);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save secret");
    } finally {
      setBusy(false);
    }
  };

  const removeSecret = async () => {
    if (!workflowId) return;
    setBusy(true);
    setError(null);
    try {
      await deleteSecret({ workflowId: workflowId as never, nodeId, inputId: input.id });
      onCleared();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete secret");
    } finally {
      setBusy(false);
    }
  };

  if (vaulted && draft === null) {
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <input
            className="w-full rounded-md border border-border bg-muted/40 px-2 py-1.5 text-sm text-muted-foreground"
            type="password"
            value="saved-secret-placeholder"
            disabled
            aria-label="Saved secret (masked)"
          />
          <button
            type="button"
            onClick={() => setDraft("")}
            disabled={busy}
            className="shrink-0 rounded-md border border-border px-2 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            Replace
          </button>
          <button
            type="button"
            onClick={() => void removeSecret()}
            disabled={busy}
            className="shrink-0 rounded-md border border-border px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/5 hover:text-destructive disabled:opacity-50"
          >
            Delete
          </button>
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    );
  }

  if (draft !== null) {
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <input
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-blue-400/35"
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveDraft();
              }
            }}
            onBlur={() => void saveDraft()}
            placeholder="Enter secret value"
            autoFocus
            aria-label="Enter secret value"
          />
          <button
            type="button"
            // preventDefault stops the input's onBlur from firing, so
            // dismissing an edit never encrypts an unwanted value.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDraft(null)}
            className="shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Cancel
          </button>
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setDraft("")}
        className="w-full rounded-md border border-dashed border-border bg-background px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
        disabled={busy}
      >
        Enter secret value…
      </button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function NodeLibrary({ onAdd }: { onAdd: (type: WorkflowNodeType) => void }) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggle = (name: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const q = query.trim().toLowerCase();
  const groups = nodeGroups
    .map((group) => ({
      ...group,
      types: q
        ? group.types.filter((type) => nodeLabel(type).toLowerCase().includes(q) || type.includes(q))
        : group.types,
    }))
    .filter((group) => group.types.length > 0);

  return (
    <aside className="workflow-floating-surface workflow-node-library absolute left-4 top-4 z-10 flex max-h-[calc(100%-2rem)] w-[19rem] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="flex flex-col gap-2.5 border-b border-border/70 px-3.5 py-3">
        <p className="text-sm font-semibold text-foreground">Nodes</p>
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes..."
            className="w-full rounded-md border border-border bg-white py-2 pl-9 pr-3 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-blue-400/35"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-1.5">
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.name);
          return (
            <div key={group.name} className="py-1">
              <button
                type="button"
                onClick={() => toggle(group.name)}
                className="flex w-full items-center gap-1.5 rounded-md px-2 py-2 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
              >
                <svg
                  viewBox="0 0 24 24"
                  className={cn("size-3.5 transition-transform", isCollapsed ? "" : "rotate-90")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
                {group.name}
              </button>
              {!isCollapsed ? (
                <div className="mt-0.5 flex flex-col">
                  {group.types.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => onAdd(type)}
                      className="flex min-h-9 items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/35"
                    >
                      <NodeIcon type={type} className="size-3.5" chipClassName="size-5 rounded-sm" />
                      <span className="text-[13px] text-foreground">{nodeLabel(type)}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        {groups.length === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">No nodes match “{query}”.</p>
        ) : null}
      </div>
    </aside>
  );
}

function NodeConfigPanel({
  node,
  workflowId,
  onChange,
  onClose,
  onDelete,
}: {
  node: RFNode;
  workflowId?: string;
  onChange: (updater: (data: WorkflowNodeData) => WorkflowNodeData) => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  const nodeType = node.type as WorkflowNodeType;
  const data = node.data as WorkflowNodeData & { goal?: string; allowedOrigins?: string; triggerKind?: string };
  const hasGoal = isGoalBearingType(nodeType);
  const isBrowserTask = nodeType === "browser-task";
  const isTrigger = nodeType === "trigger";
  const inputs = (data.inputs ?? []) as CustomInput[];
  const visual = nodeVisuals[nodeType];

  const setField = (patch: Partial<WorkflowNodeData & { goal: string; allowedOrigins: string; triggerKind: "manual" | "schedule" }>) => {
    onChange((current) => ({ ...current, ...patch } as WorkflowNodeData));
  };

  const updateInput = (inputIdToUpdate: string, patch: Partial<CustomInput>) => {
    onChange((current) => ({
      ...current,
      inputs: ((current as { inputs: CustomInput[] }).inputs ?? []).map((input) =>
        input.id === inputIdToUpdate ? { ...input, ...patch } : input,
      ),
    }) as WorkflowNodeData);
  };

  const removeInput = (inputIdToRemove: string) => {
    onChange((current) => ({
      ...current,
      inputs: ((current as { inputs: CustomInput[] }).inputs ?? []).filter((input) => input.id !== inputIdToRemove),
    }) as WorkflowNodeData);
  };

  const addInput = (type: CustomInputType) => {
    const newInput: CustomInput = { id: inputId(), label: "", type, value: "" };
    onChange((current) => ({
      ...current,
      inputs: [...(((current as { inputs?: CustomInput[] }).inputs) ?? []), newInput],
    }) as WorkflowNodeData);
  };

  return (
    <aside className="workflow-floating-surface workflow-config-panel absolute right-4 top-4 z-10 flex max-h-[calc(100%-2rem)] w-[21rem] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="flex items-start gap-3 border-b border-border/70 px-3.5 py-3">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", visual.chipClass)}>
          {(() => {
            const Icon = visual.icon;
            return <Icon className="size-4.5" />;
          })()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{data.label || nodeLabel(nodeType)}</p>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{nodeLabel(nodeType)} · Workflow node</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/35"
          aria-label="Close panel"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">Label</span>
          <input className={fieldClass} value={data.label} onChange={(e) => setField({ label: e.target.value })} />
        </label>

        {isTrigger ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">Trigger</span>
            <select
              className={cn(fieldClass, "appearance-none")}
              value={data.triggerKind ?? "manual"}
              onChange={(e) => setField({ triggerKind: e.target.value as "manual" | "schedule" })}
            >
              <option value="manual">Manual</option>
              <option value="schedule">Schedule</option>
            </select>
          </label>
        ) : null}

        {hasGoal ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">
              Goal <span className="font-normal text-muted-foreground">· required</span>
            </span>
            <textarea
              className={cn(fieldClass, "min-h-24 resize-y leading-relaxed")}
              value={data.goal}
              onChange={(e) => setField({ goal: e.target.value })}
              placeholder="Describe what this node should do"
            />
            <span className="text-xs text-muted-foreground">Editable but cannot be removed.</span>
          </label>
        ) : null}

        {isBrowserTask ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">
              Allowed origin <span className="font-normal text-muted-foreground">· comma-separated</span>
            </span>
            <input
              className={fieldClass}
              value={data.allowedOrigins}
              onChange={(e) => setField({ allowedOrigins: e.target.value })}
              placeholder="example.com, *.example.com"
            />
            <span className="text-xs text-muted-foreground">Built-in field, empty by default.</span>
          </label>
        ) : null}

        <div className="flex flex-col gap-2.5 border-t border-border/70 pt-3.5">
          <span className="text-sm font-semibold text-foreground">Inputs</span>
          <div className="flex flex-wrap gap-1.5">
            {inputTypes.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => addInput(type)}
                className="flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <Plus className="size-3" />
                {type.charAt(0).toUpperCase() + type.slice(1)}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            {inputs.map((input) => (
              <div key={input.id} className="rounded-lg border border-border/80 bg-muted/40 p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-blue-400/35"
                    value={input.label}
                    onChange={(e) => updateInput(input.id, { label: e.target.value })}
                    placeholder="Input name"
                  />
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    {input.type}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground transition-colors hover:text-destructive"
                    onClick={() => removeInput(input.id)}
                    aria-label={`Delete ${input.label || input.type} input`}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                {input.type === "secret" ? (
                  <SecretInputField
                    workflowId={workflowId}
                    nodeId={node.id}
                    input={input}
                    onVaulted={(ref) => updateInput(input.id, { value: ref })}
                    onCleared={() => updateInput(input.id, { value: "" })}
                  />
                ) : (
                  <input
                    className="mt-1.5 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-blue-400/35"
                    type={input.type === "number" ? "number" : "text"}
                    value={input.value}
                    onChange={(e) => updateInput(input.id, { value: e.target.value })}
                    placeholder={input.type === "file" ? "File reference" : "Value"}
                  />
                )}
              </div>
            ))}
            {inputs.length === 0 ? (
              <p className="text-xs text-muted-foreground">No custom inputs yet.</p>
            ) : null}
          </div>
        </div>
      </div>

      {nodeType === "file" && workflowId ? (
        <div className="border-t border-border/70 px-4 py-4">
          <FileNodeAttachments workflowId={workflowId} nodeId={node.id} />
        </div>
      ) : null}

      <div className="border-t border-border/70 bg-white p-3">
        <button
          type="button"
          onClick={onDelete}
          className="w-full rounded-md border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/5 hover:text-destructive"
        >
          Delete node
        </button>
      </div>
    </aside>
  );
}

// Static preview harness for design iteration (no Convex/persistence).
export function WorkflowEditorPreview() {
  const [nodes, setNodes] = useState<RFNode[]>(() =>
    toFlowNodes([
      { id: "n1", type: "trigger", position: { x: 60, y: 120 }, data: { label: "Webhook Trigger", triggerKind: "manual", inputs: [] } },
      { id: "n2", type: "browser-task", position: { x: 380, y: 40 }, data: { label: "Fetch Inbox", goal: "Open the support inbox and list unread emails", allowedOrigins: "mail.example.com", inputs: [{ id: "i1", label: "Password", type: "secret", value: "hunter2" }] } },
      { id: "n3", type: "llm-step", position: { x: 380, y: 240 }, data: { label: "Classify Email", goal: "Classify the email into urgent, billing, or feature request", inputs: [] } },
      { id: "n4", type: "condition", position: { x: 700, y: 40 }, data: { label: "Route by Type", goal: "Branch on the classifier output", inputs: [] } },
      { id: "n5", type: "output", position: { x: 700, y: 240 }, data: { label: "Result", goal: "Write the category back", inputs: [] } },
    ]),
  );
  const [edges, setEdges] = useState<Edge[]>(() => [
    { id: "e1", source: "n1", target: "n2" },
    { id: "e2", source: "n1", target: "n3" },
    { id: "e3", source: "n2", target: "n4" },
    { id: "e4", source: "n3", target: "n5" },
  ]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;

  return (
    <main className="flex h-svh flex-col">
      <div className="relative min-h-0 flex-1">
        <ReactFlow<RFNode, Edge>
          className="workflow-canvas"
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={(changes) => setNodes((current) => (changes as unknown as { applyTo: (n: RFNode[]) => RFNode[] }).applyTo(current))}
          onEdgesChange={(changes) => setEdges((current) => (changes as unknown as { applyTo: (n: Edge[]) => Edge[] }).applyTo(current))}
          onConnect={(connection: Connection) => setEdges((current) => addEdge({ ...connection, id: `e_${nodeId()}` }, current))}
          onSelectionChange={({ nodes: selected }: OnSelectionChangeParams<RFNode, Edge>) => setSelectedNodeId(selected[0]?.id ?? null)}
          deleteKeyCode={["Backspace", "Delete"]}
          fitView
        >
          <Background variant={BackgroundVariant.Dots} gap={14} size={1} color="#d2d2d2" />
          <CanvasToolbar />
        </ReactFlow>
        <NodeLibrary onAdd={(type) => {
          const node = createWorkflowNode(type, nodeId(), { x: 100 + Math.random() * 300, y: 100 + Math.random() * 200 });
          setNodes((current) => [...current, { ...node } as RFNode]);
        }} />
        {selectedNode ? (
          <NodeConfigPanel
            key={selectedNode.id}
            node={selectedNode}
            onChange={(updater) => setNodes((current) => current.map((n) => (n.id === selectedNode.id ? { ...n, data: updater(n.data) } : n)))}
            onClose={() => setSelectedNodeId(null)}
            onDelete={() => {
              setNodes((c) => c.filter((n) => n.id !== selectedNode.id));
              setEdges((c) => c.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id));
              setSelectedNodeId(null);
            }}
          />
        ) : null}
      </div>
    </main>
  );
}
