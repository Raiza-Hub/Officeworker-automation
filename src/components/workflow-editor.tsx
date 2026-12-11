"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { Eye, Maximize, Play, Plus, Search, Sparkles, X, ZoomIn, ZoomOut } from "lucide-react";
import { WorkflowChatPanel } from "@/components/ai-chat/workflow-chat-panel";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { WorkflowNodeCard } from "@/components/workflow-node";
import { NodeIcon, nodeLabel, nodeVisuals } from "@/components/node-icon";
import { FileNodeAttachments } from "@/components/file-node-attachments";
import { FilePreviewModal } from "@/components/file-preview/file-preview-modal";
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
import { validateWorkflowForRun } from "@/lib/run-validation";
import { parseAllowedOrigins } from "@/lib/browser-task";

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
  const startRun = useMutation(api.runEngine.start);

  const [nodes, setNodes] = useState<RFNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hydratedFor, setHydratedFor] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [activeRunId, setActiveRunId] = useState<Id<"runs"> | null>(null);
  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ fileId: Id<"files">; name: string; mimeType?: string } | null>(null);
  const runs = useQuery(api.runs.listForWorkflow, { workflowId: id });
  // Default to latest run when opening the run panel.
  const effectiveRunId = activeRunId ?? (runPanelOpen && runs && runs.length > 0 ? runs[0]._id : null);
  const steps = useQuery(api.runs.listSteps, effectiveRunId ? { runId: effectiveRunId } : "skip");
  const activeRun = useQuery(api.runs.get, effectiveRunId ? { runId: effectiveRunId } : "skip");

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

  const displayNodes = useMemo(() => {
    if (!steps) return nodes;
    const byNode = new Map(steps.map((s) => [s.nodeId, s.status]));
    return nodes.map((node) => {
      const status = byNode.get(node.id);
      return status ? { ...node, data: { ...node.data, runStatus: status } } : node;
    });
  }, [nodes, steps]);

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

  const onRun = async () => {
    setRunError(null);
    // Pre-run validation (node-level, actionable) before creating any run.
    const graph = getGraph();
    const parsed = workflowGraphSchema.safeParse(graph);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      setRunPanelOpen(false);
      setSaveState("error");
      setSaveError(`Invalid workflow graph${path}: ${issue?.message ?? "invalid graph"}`);
      return;
    }
    const issues = validateWorkflowForRun(parsed.data as any);
    if (issues.length > 0) {
      setRunPanelOpen(false);
      setSaveState("error");
      setSaveError(issues[0].message);
      setSelectedNodeId(issues[0].nodeId);
      return;
    }
    // Persist the current graph so the server runs exactly what the user sees.
    try {
      await saveGraph({ id, graph: parsed.data });
      setSaveState("saved");
      setSaveError(null);
    } catch (error) {
      setRunPanelOpen(false);
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Save failed");
      return;
    }
    setRunPanelOpen(true);
    try {
      const runId = await startRun({ workflowId: id });
      setActiveRunId(runId);
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Run failed to start");
    }
  };

  const [retrying, setRetrying] = useState(false);
  const onRetry = async () => {
    if (!effectiveRunId) return;
    setRunError(null);
    setRetrying(true);
    try {
      const runId = await startRun({ workflowId: id });
      setActiveRunId(runId);
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Retry failed to start");
    } finally {
      setRetrying(false);
    }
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
          <button
            type="button"
            onClick={() => void onRun()}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Play className="size-3.5" />
            Run
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <ReactFlow<RFNode, Edge>
          className="workflow-canvas"
          nodes={displayNodes}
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
            onPreviewFile={(f) => setPreviewFile(f)}
            onChange={updateSelected}
            onClose={() => setSelectedNodeId(null)}
            onDelete={() => {
              setNodes((c) => c.filter((n) => n.id !== selectedNode.id));
              setEdges((c) => c.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id));
              setSelectedNodeId(null);
            }}
          />
        ) : null}

        {runPanelOpen ? (
          <RunPanel
            run={activeRun}
            steps={steps ?? []}
            runs={runs ?? []}
            runError={runError}
            onSelectRun={(runId) => setActiveRunId(runId)}
            onRetry={() => void onRetry()}
            retrying={retrying}
            onClose={() => setRunPanelOpen(false)}
            onPreviewFile={(f) => setPreviewFile(f)}
          />
        ) : null}

        {previewFile ? <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} /> : null}
      </div>
    </main>
  );
}

// Output file chip for Process File steps: click to download via a
// short-lived owner-checked presigned URL.
function StepFileChip({ file, onPreview }: { file: { fileId: Id<"files">; name: string }; onPreview: (f: { fileId: Id<"files">; name: string }) => void }) {
  const getDownloadUrl = useAction(api.filesActions.getDownloadUrl);
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    try {
      const url = await getDownloadUrl({ fileId: file.fileId });
      if (url) window.open(url, "_blank", "noopener");
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="mt-2 flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onPreview(file)}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-[10px] font-medium text-foreground transition-colors hover:bg-muted"
        title={`Preview ${file.name}`}
      >
        <Eye className="size-3" />
        {file.name}
      </button>
      <button
        type="button"
        onClick={() => void download()}
        disabled={downloading}
        className="flex size-6 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        aria-label="Download file"
        title="Download"
      >
        <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </svg>
      </button>
    </div>
  );
}

// Latest Process File output chip on the node panel: opens the preview modal
// (the output is a normal lineage file keyed to the process node).
function ProcessFileOutputPreview({
  workflowId,
  nodeId,
  onPreviewFile,
}: {
  workflowId: string;
  nodeId: string;
  onPreviewFile?: (f: { fileId: Id<"files">; name: string }) => void;
}) {
  const fileRecord = useQuery(api.files.listForNode, {
    workflowId: workflowId as Id<"workflows">,
    nodeId,
  });
  if (!fileRecord || fileRecord.latest.status !== "uploaded") return null;
  return (
    <div className="border-t border-border/70 px-4 py-4">
      <span className="text-sm font-medium text-foreground">Output</span>
      <div className="mt-2 rounded-lg border border-border/80 bg-muted/40 p-2.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{fileRecord.name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              v{fileRecord.latest.version} · {fileRecord.latest.mimeType}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onPreviewFile?.({ fileId: fileRecord.fileId, name: fileRecord.name })
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            title="Preview output"
          >
            <Eye className="size-3.5" />
            Preview
          </button>
        </div>
      </div>
    </div>
  );
}

function statusBadge(status: string) {
  const styles: Record<string, string> = {
    queued: "bg-slate-100 text-slate-600",
    running: "bg-amber-50 text-amber-700",
    awaiting_approval: "bg-violet-100 text-violet-800",
    succeeded: "bg-emerald-50 text-emerald-700",
    failed: "bg-red-50 text-red-700",
    rejected: "bg-rose-100 text-rose-800",
    skipped: "bg-slate-100 text-slate-500",
  };
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium", styles[status] ?? styles.queued)}>{status.replace(/_/g, " ")}</span>;
}

type StepArtifacts = {
  browserRunId?: string;
  sessionId?: string;
  profileId?: string;
  recordingUrl?: string | null;
  screenshotKey?: string;
  lastScreenshotUrl?: string | null;
};

// Screenshots live in R2 (owner-only presigned GETs); legacy runs may still
// carry inline data URLs.
function StepScreenshot({ runId, nodeId, label, legacyUrl }: {
  runId: Id<"runs">;
  nodeId: string;
  label: string;
  legacyUrl?: string | null;
}) {
  const getScreenshotUrl = useAction(api.runScreenshots.getScreenshotUrl);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void getScreenshotUrl({ runId, nodeId })
      .then((u) => { if (alive) setUrl(u ?? null); })
      .catch(() => { if (alive) setUrl(null); });
    return () => { alive = false; };
  }, [runId, nodeId, getScreenshotUrl]);
  const src = url ?? (legacyUrl && legacyUrl.startsWith("data:") ? legacyUrl : null);
  if (!src) return null;
  return (
    <div className="mt-2">
      <p className="mb-1 text-[10px] font-medium text-muted-foreground">Last screenshot</p>
      <img src={src} alt={`Screenshot for ${label}`} className="w-full rounded border border-border/70 bg-slate-50" />
    </div>
  );
}

function RunPanel({
  run,
  steps,
  runs,
  runError,
  onSelectRun,
  onRetry,
  retrying,
  onClose,
  onPreviewFile,
}: {
  run: { _id: Id<"runs">; status: string; error?: string; createdAt: number; finishedAt?: number } | null | undefined;
  steps: Array<{ _id: Id<"runSteps">; nodeId: string; nodeType: string; label: string; status: string; logs: string[]; output?: unknown; error?: string; artifacts?: StepArtifacts; attempts: number }>;
  runs: Array<{ _id: Id<"runs">; status: string; createdAt: number }>;
  runError: string | null;
  onSelectRun: (id: Id<"runs">) => void;
  onRetry: () => void;
  retrying: boolean;
  onClose: () => void;
  onPreviewFile: (f: { fileId: Id<"files">; name: string }) => void;
}) {
  const resolveApproval = useMutation(api.runEngine.resolveApproval);
  const [resolving, setResolving] = useState<string | null>(null);
  return (
    <aside className="workflow-floating-surface absolute right-4 top-4 z-10 flex max-h-[calc(100%-2rem)] w-[24rem] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-foreground">Run</p>
          <p className="text-[11px] text-muted-foreground">
            {run ? <>Status: {statusBadge(run.status)}</> : "No run selected"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {run?.status === "failed" ? (
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              className="rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              {retrying ? "Retrying…" : "Retry"}
            </button>
          ) : null}
          <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close run panel">
            <X className="size-4" />
          </button>
        </div>
      </div>
      {runs.length > 1 ? (
        <div className="border-b border-border/70 px-4 py-2">
          <select
            className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs"
            value={run?._id ?? ""}
            onChange={(e) => onSelectRun(e.target.value as Id<"runs">)}
          >
            {runs.map((r) => (
              <option key={r._id} value={r._id}>
                {new Date(r.createdAt).toLocaleTimeString()} · {r.status}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {runError ? <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{runError}</p> : null}
        {run?.error ? <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{run.error}</p> : null}
        <div className="space-y-3">
          {steps.map((step) => (
            <div key={step._id} className="rounded-lg border border-border/70 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-foreground">{step.label}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {step.nodeType}
                    {step.attempts > 1 ? ` · ${step.attempts} attempts` : ""}
                    {step.logs.some((l) => l.startsWith("Placeholder:")) ? " · placeholder" : ""}
                  </p>
                </div>
                {statusBadge(step.status)}
              </div>
              {step.logs.length > 0 ? (
                <div className="mt-2 space-y-1">
                  {step.logs.map((log, i) => (
                    <p key={i} className="font-mono text-[10px] leading-relaxed text-muted-foreground">{log}</p>
                  ))}
                </div>
              ) : null}
              {step.output !== undefined ? (
                <pre className="mt-2 max-h-28 overflow-auto rounded bg-slate-50 p-2 text-[10px] text-slate-700">{JSON.stringify(step.output, null, 2)}</pre>
              ) : null}
              {step.output && typeof step.output === "object" && "file" in (step.output as Record<string, unknown>) ? (
                <StepFileChip
                  file={(step.output as { file: { fileId: Id<"files">; name: string } }).file}
                  onPreview={onPreviewFile}
                />
              ) : null}
              {step.artifacts && (step.artifacts.screenshotKey || step.artifacts.lastScreenshotUrl) ? (
                <StepScreenshot runId={run!._id} nodeId={step.nodeId} label={step.label} legacyUrl={step.artifacts.lastScreenshotUrl} />
              ) : null}
              {step.artifacts?.recordingUrl ? (
                <a href={step.artifacts.recordingUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[10px] font-medium text-blue-700 underline underline-offset-2">
                  Open recording
                </a>
              ) : null}
              {step.error ? <p className="mt-2 text-[10px] text-red-600">{step.error}</p> : null}
              {step.status === "awaiting_approval" && run ? (
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={resolving === step.nodeId}
                    onClick={async () => {
                      setResolving(step.nodeId);
                      try { await resolveApproval({ runId: run._id, nodeId: step.nodeId, approved: true }); } finally { setResolving(null); }
                    }}
                    className="rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-60"
                  >
                    {resolving === step.nodeId ? "Working…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    disabled={resolving === step.nodeId}
                    onClick={async () => {
                      const reason = window.prompt("Reason for rejection (optional):") ?? undefined;
                      setResolving(step.nodeId);
                      try { await resolveApproval({ runId: run._id, nodeId: step.nodeId, approved: false, note: reason || undefined }); } finally { setResolving(null); }
                    }}
                    className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 disabled:opacity-60"
                  >
                    Reject
                  </button>
                </div>
              ) : null}
            </div>
          ))}
          {run && steps.length === 0 ? <p className="text-xs text-muted-foreground">Waiting for steps…</p> : null}
          {!run ? <p className="text-xs text-muted-foreground">Press Run to execute this workflow.</p> : null}
        </div>
      </div>
    </aside>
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
  onPreviewFile,
}: {
  node: RFNode;
  workflowId?: string;
  onChange: (updater: (data: WorkflowNodeData) => WorkflowNodeData) => void;
  onClose: () => void;
  onDelete: () => void;
  onPreviewFile?: (f: { fileId: Id<"files">; name: string }) => void;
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
            {inputs.some((i) => i.type === "secret" && String(i.value ?? "").trim() !== "") && parseAllowedOrigins(String(data.allowedOrigins ?? "")).length === 0 ? (
              <p className="text-[11px] text-red-600">Add the allowed origin for your secret inputs before running.</p>
            ) : null}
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
          <FileNodeAttachments workflowId={workflowId} nodeId={node.id} onPreview={onPreviewFile} />
        </div>
      ) : null}

      {nodeType === "process-file" && workflowId ? (
        <ProcessFileOutputPreview workflowId={workflowId} nodeId={node.id} onPreviewFile={onPreviewFile} />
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
