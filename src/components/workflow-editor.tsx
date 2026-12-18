"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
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
import { AlertCircle, AlignLeft, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, ExternalLink, Eye, FileText, Hash, KeyRound, ListChecks, Maximize, Menu, Minus, Play, Plus, Search, SlidersHorizontal, Sparkles, Square, Tag, Trash2, Video, X, ZoomIn, ZoomOut } from "lucide-react";
import { formatStepDurationText, summarizeRun, type StepEventSummary } from "@/lib/run-summary";
import { WorkflowChatPanel } from "@/components/ai-chat/workflow-chat-panel";
import { Button } from "@/components/ui/button";
import { UserProfileMenu } from "@/components/user-profile-menu";
import { Wave } from "@/components/ui/wave";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { WorkflowNodeCard } from "@/components/workflow-node";
import { NodeIcon, nodeLabel } from "@/components/node-icon";
import { FileNodeAttachments } from "@/components/file-node-attachments";
import { FilePreviewModal } from "@/components/file-preview/file-preview-modal";
import { FilePreviewContext } from "@/components/file-preview/file-preview-context";
import type { PreviewTarget } from "@/components/file-preview/types";
import { FileTypeIcon } from "@/components/file-type-icon";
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
import { syncDraftSubject, useWorkflowDraft } from "@/lib/workflow-draft-store";
import { readEditorViewport, readNodeLibraryOpen, writeEditorViewport, writeNodeLibraryOpen } from "@/lib/editor-viewport";
import { resolveDraftGraph } from "@/lib/workflow-draft";
import { authClient } from "@/lib/auth-client";

type RFNode = Node<WorkflowNodeData, WorkflowNodeType>;
type ChatAttachmentImportState = { status: "pending" | "failed"; error?: string };

const nodeTypes = Object.fromEntries(
  workflowNodeTypes.map((type) => [type, WorkflowNodeCard]),
) as Record<WorkflowNodeType, typeof WorkflowNodeCard>;

const nodeTabs: Array<{ id: string; label: string; types: WorkflowNodeType[] }> = [
  {
    id: "all",
    label: "All",
    types: [
      "trigger",
      "input",
      "browser-task",
      "llm-step",
      "file",
      "process-file",
      "condition",
      "loop",
      "human-approval",
      "output",
    ],
  },
  { id: "flow", label: "Flow", types: ["trigger", "input", "human-approval", "output"] },
  { id: "actions", label: "Actions", types: ["browser-task", "llm-step", "file", "process-file"] },
  { id: "logic", label: "Logic", types: ["condition", "loop"] },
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

const inputTypeOptions: Array<{ type: CustomInputType; label: string; icon: typeof AlignLeft }> = [
  { type: "text", label: "Text", icon: AlignLeft },
  { type: "number", label: "Number", icon: Hash },
  { type: "secret", label: "Secret", icon: KeyRound },
];

const fieldClass =
  "w-full rounded-md border border-border/60 bg-white/[0.04] px-3 py-2 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-white/20 focus:bg-white/[0.06]";

function CanvasToolbar({
  onRun,
  onCancel,
  isRunning = false,
  cancelling = false,
}: {
  onRun?: () => void;
  onCancel?: () => void;
  isRunning?: boolean;
  cancelling?: boolean;
}) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useViewport().zoom;
  const buttonClass =
    "flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40";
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
        {onRun ? (
          <>
            <span className="mx-1 h-5 w-px bg-border" />
            {isRunning ? (
              <button
                type="button"
                onClick={onCancel}
                disabled={cancelling}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-rose-600 px-2.5 text-xs font-medium text-white transition-[background-color,transform,opacity] duration-150 hover:bg-rose-500 active:scale-[0.97] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
              >
                <Square className="size-3 fill-current" />
                {cancelling ? "Stopping…" : "Cancel"}
              </button>
            ) : (
              <button
                type="button"
                onClick={onRun}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-sky-600 px-2.5 text-xs font-medium text-white transition-[background-color,transform] duration-150 hover:bg-sky-500 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
              >
                <Play className="size-3.5" />
                Run
              </button>
            )}
          </>
        ) : null}
      </div>
    </Panel>
  );
}

export function WorkflowEditor({ workflowId }: { workflowId?: string }) {
  return (
    <ReactFlowProvider>
      <WorkflowEditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}

function WorkflowEditorInner({ workflowId }: { workflowId?: string }) {
  const router = useRouter();
  const { getViewport, setViewport, fitView } = useReactFlow<RFNode, Edge>();
  const routeId = workflowId as Id<"workflows"> | undefined;

  const syncMe = useMutation(api.me.syncMe);
  const me = useQuery(api.me.getMe);
  const workflow = useQuery(api.workflows.get, routeId ? { id: routeId } : "skip");
  const saveGraph = useMutation(api.workflows.saveGraph);
  const rename = useMutation(api.workflows.rename);
  const createWorkflow = useMutation(api.workflows.create);
  const startRun = useMutation(api.runEngine.start);
  const cancelRun = useMutation(api.runEngine.cancel);
  const importChatAttachment = useAction(api.filesActions.importChatAttachment);

  // Draft mode (`/`) edits the persisted draft slot. Saved mode
  // (`/workflows/<id>`) edits a transient slice so it never clobbers the draft.
  const isDraft = !routeId;
  const logo = (
    <Image
      src="/minion_logo.webp"
      alt={isDraft ? "Officeworker" : ""}
      width={48}
      height={48}
      priority
      className="size-12 object-contain"
    />
  );
  const draftNodes = useWorkflowDraft((state) => state.draft.nodes);
  const draftEdges = useWorkflowDraft((state) => state.draft.edges);
  const draftName = useWorkflowDraft((state) => state.draft.name);
  const draftWorkflowId = useWorkflowDraft((state) => state.draft.workflowId);
  const editorNodes = useWorkflowDraft((state) => state.editor.nodes);
  const editorEdges = useWorkflowDraft((state) => state.editor.edges);
  const editorName = useWorkflowDraft((state) => state.editor.name);
  const editorWorkflowId = useWorkflowDraft((state) => state.editor.workflowId);

  const nodes = isDraft ? draftNodes : editorNodes;
  const edges = isDraft ? draftEdges : editorEdges;
  const name = isDraft ? draftName : editorName;

  const setName = useWorkflowDraft((state) => (isDraft ? state.setName : state.setEditorName));
  const setNodes = useWorkflowDraft((state) => (isDraft ? state.setNodes : state.setEditorNodes));
  const setEdges = useWorkflowDraft((state) => (isDraft ? state.setEdges : state.setEditorEdges));
  const bindWorkflow = useWorkflowDraft((state) => state.bindWorkflow);

  const ownerSubject = me?.user.subject ?? null;
  const effectiveId = (routeId ?? draftWorkflowId ?? undefined) as Id<"workflows"> | undefined;

  // Mode-aware reads for event handlers that need the latest state outside of
  // render (React Flow change handlers, lazy workflow creation).
  const readNodes = useCallback((): RFNode[] => {
    const state = useWorkflowDraft.getState();
    return isDraft ? state.draft.nodes : state.editor.nodes;
  }, [isDraft]);
  const readEdges = useCallback((): Edge[] => {
    const state = useWorkflowDraft.getState();
    return isDraft ? state.draft.edges : state.editor.edges;
  }, [isDraft]);
  const readWorkflowId = useCallback((): Id<"workflows"> | null => {
    if (routeId) return routeId;
    return useWorkflowDraft.getState().draft.workflowId as Id<"workflows"> | null;
  }, [routeId]);

  const initialViewport = useMemo(() => readEditorViewport(), []);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const hydratedForRef = useRef<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [chatAttachmentImportStates, setChatAttachmentImportStates] = useState<Record<string, ChatAttachmentImportState>>({});

  const [nodeLibraryOpen, setNodeLibraryOpen] = useState(() => readNodeLibraryOpen());
  const nodeLibraryPanelRef = useRef<HTMLDivElement>(null);
  const [activeRunId, setActiveRunId] = useState<Id<"runs"> | null>(null);
  const [startingRun, setStartingRun] = useState(false);
  const [cancellingRun, setCancellingRun] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewTarget | null>(null);
  const openFilePreview = useCallback((file: PreviewTarget) => setPreviewFile(file), []);
  const runs = useQuery(api.runs.listForWorkflow, effectiveId ? { workflowId: effectiveId } : "skip");
  // Default to latest run when displaying step status.
  const effectiveRunId = activeRunId ?? (runs && runs.length > 0 ? runs[0]._id : null);
  const activeRun = runs?.find((r) => r._id === effectiveRunId);
  const isRunning = startingRun || activeRun?.status === "queued" || activeRun?.status === "running";
  const steps = useQuery(api.runs.listSteps, effectiveRunId ? { runId: effectiveRunId } : "skip");

  const signOut = async () => {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  };

  // Make sure the identity/workspace exists, then bind the persisted draft to
  // this user (localStorage is namespaced per subject).
  useEffect(() => {
    void syncMe().catch(() => undefined);
  }, [syncMe]);

  useEffect(() => {
    if (!me) return;
    syncDraftSubject(me.user.subject);
  }, [me]);

  // Saved-route hydration: the newer of the local draft and the server graph
  // wins (ties go to the server).
  useEffect(() => {
    if (!routeId || !workflow || !me) return;
    if (hydratedForRef.current === workflow._id) return;
    const parsed = workflowGraphSchema.safeParse(workflow.graph);
    const graph = parsed.success ? parsed.data : { nodes: [], edges: [] };
    const draft = useWorkflowDraft.getState().draft;
    const resolved = resolveDraftGraph(
      {
        workflowId: draft.workflowId,
        name: draft.name,
        nodes: draft.nodes,
        edges: draft.edges,
        graphUpdatedAt: draft.graphUpdatedAt,
      },
      {
        _id: workflow._id,
        name: workflow.name,
        updatedAt: workflow.updatedAt,
        graph,
      },
    );
    useWorkflowDraft.getState().hydrateEditor({
      workflowId: workflow._id,
      name: resolved.name,
      nodes: toFlowNodes(resolved.graph.nodes as Array<{ id: string; type: WorkflowNodeType; position: { x: number; y: number }; data: WorkflowNodeData }>),
      edges: toFlowEdges(resolved.graph.edges as Array<{ id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string }>),
    });
    hydratedForRef.current = workflow._id;
  }, [routeId, workflow, me]);

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  const importChatAttachmentForNode = useCallback(async (nodeId: string, chatAttachmentKey: string) => {
    if (!effectiveId) {
      setChatAttachmentImportStates((current) => ({
        ...current,
        [nodeId]: { status: "failed", error: "Save the workflow before importing this chat attachment." },
      }));
      return;
    }

    setChatAttachmentImportStates((current) => ({
      ...current,
      [nodeId]: { status: "pending" },
    }));
    try {
      const imported = await importChatAttachment({
        workflowId: effectiveId,
        nodeId,
        chatAttachmentId: chatAttachmentKey as Id<"chatAttachments">,
      });

      const currentNodes = readNodes();
      const requestedNode = currentNodes.find((node) => node.id === nodeId);
      const resolvedNode = currentNodes.find((node) => node.id === imported.nodeId);
      if (!requestedNode && !resolvedNode) {
        throw new Error("The File node was removed before its attachment finished importing.");
      }
      if (resolvedNode && resolvedNode.type !== "file") {
        throw new Error("The imported attachment belongs to a different node type.");
      }

      const resolvedId = imported.nodeId;
      const withImportedData = (node: RFNode): RFNode => ({
        ...node,
        id: resolvedId,
        data: {
          ...node.data,
          chatAttachmentKey,
          chatAttachmentImported: true,
        } as WorkflowNodeData,
      });
      let nextNodes: RFNode[];
      if (resolvedNode) {
        nextNodes = currentNodes
          .filter((node) => node.id === resolvedId || node.id !== nodeId)
          .map((node) => node.id === resolvedId ? withImportedData(node) : node);
      } else if (requestedNode) {
        nextNodes = currentNodes.filter((node) => node.id !== nodeId);
        nextNodes = [...nextNodes, withImportedData(requestedNode)];
      } else {
        nextNodes = currentNodes;
      }
      setNodes(nextNodes);

      if (resolvedId !== nodeId) {
        const rewritten = readEdges().map((edge) => ({
          ...edge,
          source: edge.source === nodeId ? resolvedId : edge.source,
          target: edge.target === nodeId ? resolvedId : edge.target,
        })).filter((edge) => edge.source !== edge.target);
        const seen = new Set<string>();
        setEdges(rewritten.filter((edge) => {
          const key = `${edge.source}|${edge.target}|${edge.sourceHandle ?? ""}|${edge.targetHandle ?? ""}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }));
      }

      setChatAttachmentImportStates((current) => {
        const next = { ...current };
        delete next[nodeId];
        delete next[resolvedId];
        return next;
      });
      setSaveState("idle");
      setSaveError(null);
    } catch (error) {
      setChatAttachmentImportStates((current) => ({
        ...current,
        [nodeId]: {
          status: "failed",
          error: error instanceof Error ? error.message : "Could not import the chat attachment.",
        },
      }));
    }
  }, [effectiveId, importChatAttachment, readNodes, readEdges, setNodes, setEdges]);

  const displayNodes = useMemo(() => {
    const byNode = steps ? new Map(steps.map((s) => [s.nodeId, s.status])) : null;
    const statusLoading = Boolean(effectiveRunId) && steps === undefined;
    return nodes.map((node) => {
      const status = byNode?.get(node.id);
      if (node.type !== "file") {
        return status || statusLoading
          ? {
              ...node,
              data: {
                ...node.data,
                ...(status ? { runStatus: status } : {}),
                ...(statusLoading ? { runStatusLoading: true } : {}),
              },
            }
          : node;
      }
      // File nodes additionally carry the active workflow id (render-time
      // only, never persisted) so the card can show the current attachment.
      return {
        ...node,
        data: {
          ...node.data,
          ...(status ? { runStatus: status } : {}),
          ...(statusLoading ? { runStatusLoading: true } : {}),
          ...(effectiveId ? { workflowId: effectiveId } : {}),
          ...(chatAttachmentImportStates[node.id]
            ? {
                chatAttachmentImportStatus: chatAttachmentImportStates[node.id].status,
                chatAttachmentImportError: chatAttachmentImportStates[node.id].error,
              }
            : {}),
        },
      };
    });
  }, [nodes, steps, effectiveId, chatAttachmentImportStates, effectiveRunId]);

  const onNodesChange: OnNodesChange<RFNode> = useCallback((changes) => {
    setNodes((changes as unknown as { applyTo: (n: RFNode[]) => RFNode[] }).applyTo(readNodes()));
    setSaveState("idle");
  }, [setNodes, readNodes]);

  const onEdgesChange: OnEdgesChange<Edge> = useCallback((changes) => {
    setEdges((changes as unknown as { applyTo: (n: Edge[]) => Edge[] }).applyTo(readEdges()));
    setSaveState("idle");
  }, [setEdges, readEdges]);

  const onConnect = useCallback((connection: Connection) => {
    setEdges(addEdge({ ...connection, id: `e_${nodeId()}` }, readEdges()));
    setSaveState("idle");
  }, [setEdges, readEdges]);

  const onSelectionChange = useCallback(({ nodes: selected }: OnSelectionChangeParams<RFNode, Edge>) => {
    setSelectedNodeId(selected[0]?.id ?? null);
  }, []);

  const addNode = (type: WorkflowNodeType) => {
    const current = readNodes();
    const count = current.length;
    const node = createWorkflowNode(type, nodeId(), { x: 80 + (count % 4) * 40, y: 80 + count * 40 });
    setNodes([...current, { ...node } as RFNode]);
    setSaveState("idle");
  };

  const updateSelected = (updater: (data: WorkflowNodeData) => WorkflowNodeData) => {
    if (!selectedNodeId) return;
    setNodes(
      readNodes().map((node) =>
        node.id === selectedNodeId ? { ...node, data: updater(node.data) } : node,
      ),
    );
    setSaveState("idle");
  };

  // Draft mode has no workflow row yet. Any action that needs a server id
  // (save, run, secret, attachments, AI chat) creates the row lazily and swaps
  // the address bar to the canonical URL without remounting the editor.
  const ensureWorkflowId = useCallback(async (): Promise<Id<"workflows">> => {
    if (routeId) return routeId;
    const current = useWorkflowDraft.getState().draft;
    if (current.workflowId) return current.workflowId as Id<"workflows">;
    const newId = await createWorkflow({ name: current.name.trim() || "Untitled workflow" });
    bindWorkflow(newId, ownerSubject ?? "");
    window.history.replaceState(null, "", `/workflows/${newId}`);
    return newId;
  }, [routeId, createWorkflow, bindWorkflow, ownerSubject]);

  const onRun = async () => {
    // Pre-run validation (node-level, actionable) before creating any run.
    const graph = getGraph();
    const parsed = workflowGraphSchema.safeParse(graph);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      setSaveState("error");
      setSaveError(`Invalid workflow graph${path}: ${issue?.message ?? "invalid graph"}`);
      return;
    }
    const issues = validateWorkflowForRun(parsed.data);
    if (issues.length > 0) {
      setSaveState("error");
      setSaveError(issues[0].message);
      setSelectedNodeId(issues[0].nodeId);
      return;
    }
    setStartingRun(true);
    // Persist the current graph so the server runs exactly what the user sees.
    try {
      const targetId = await ensureWorkflowId();
      await saveGraph({ id: targetId, graph: parsed.data });
      setSaveState("saved");
      setSaveError(null);
    } catch (error) {
      setStartingRun(false);
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Save failed");
      return;
    }
    try {
      const workflowIdToRun = readWorkflowId();
      if (!workflowIdToRun) throw new Error("Workflow not saved");
      const runId = await startRun({ workflowId: workflowIdToRun });
      setActiveRunId(runId);
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Run failed to start");
    } finally {
      setStartingRun(false);
    }
  };

  const onCancelRun = async () => {
    if (!effectiveRunId || cancellingRun) return;
    setCancellingRun(true);
    try {
      await cancelRun({ runId: effectiveRunId });
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Could not cancel run");
    } finally {
      setCancellingRun(false);
    }
  };

  const onRename = async () => {
    const next = name.trim();
    if (!next || !effectiveId) return;
    if (workflow?.name === next) return;
    try {
      await rename({ id: effectiveId, name: next });
    } catch {
      // Keep the draft name locally; it is renamed again on the next save.
    }
  };

  // Opens the AI assistant, lazily creating the workflow row on a draft.
  const onAskAi = () => {
    void (async () => {
      setSaveError(null);
      try {
        await ensureWorkflowId();
        setChatOpen(true);
      } catch (error) {
        setSaveState("error");
        setSaveError(error instanceof Error ? error.message : "Could not start the AI assistant");
      }
    })();
  };

  // A new workflow is a cleared draft: `/` opens the blank editor and the row
  // is created lazily on the first save/run (same as the workflows list).
  const onNewWorkflow = () => {
    useWorkflowDraft.getState().reset();
    router.push("/");
  };

  const toggleNodeLibrary = () => {
    const nextOpen = !nodeLibraryOpen;
    writeNodeLibraryOpen(nextOpen);
    const panelWidth = nodeLibraryPanelRef.current?.offsetWidth ?? 0;

    if (panelWidth > 0) {
      const viewport = getViewport();
      const xOffset = (nextOpen ? -1 : 1) * panelWidth / 2;
      const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      void setViewport(
        { ...viewport, x: viewport.x + xOffset },
        prefersReducedMotion
          ? undefined
          : { duration: 200, ease: (progress) => 1 - Math.pow(1 - progress, 3) },
      );
    }

    setNodeLibraryOpen(nextOpen);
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

  const revealTimerRef = useRef<number | null>(null);
  const pendingGraphRef = useRef<WorkflowGraph | null>(null);
  const stopNodeReveal = useCallback(() => {
    if (revealTimerRef.current !== null) {
      window.clearInterval(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopNodeReveal, [stopNodeReveal]);

  const applyGraphToCanvas = useCallback((graph: WorkflowGraph, options: { final: boolean; title?: string }) => {
    const currentById = new Map(readNodes().map((node) => [node.id, node]));
    const nextGraph: WorkflowGraph = options.final
      ? {
          ...graph,
          nodes: graph.nodes.map((node) => {
            if (node.type !== "file") return node;
            const data = node.data as WorkflowNodeData & { chatAttachmentKey?: string; chatAttachmentImported?: boolean };
            if (!data.chatAttachmentKey) return node;
            const current = currentById.get(node.id);
            const currentData = current?.data as (WorkflowNodeData & { chatAttachmentKey?: string; chatAttachmentImported?: boolean }) | undefined;
            const alreadyImported = current?.type === "file"
              && currentData?.chatAttachmentKey === data.chatAttachmentKey
              && currentData?.chatAttachmentImported === true;
            return {
              ...node,
              data: { ...data, chatAttachmentImported: alreadyImported ? true : false } as typeof node.data,
            };
          }),
        }
      : graph;

    pendingGraphRef.current = nextGraph;
    setSaveState("idle");
    setSaveError(null);

    if (options.final && options.title) {
      const currentName = (isDraft ? useWorkflowDraft.getState().draft.name : useWorkflowDraft.getState().editor.name).trim();
      if (!currentName || currentName === "Untitled workflow") {
        setName(options.title);
        const targetId = readWorkflowId();
        if (targetId) {
          void rename({ id: targetId, name: options.title }).catch(() => undefined);
        }
      }
    }

    if (nextGraph.nodes.length > 0) {
      setChatOpen(false);
    }

    const commitSlice = (target: WorkflowGraph, visibleNodeIds: Set<string>) => {
      const visibleNodes = target.nodes.filter((n) => visibleNodeIds.has(n.id));
      const visibleEdges = target.edges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target),
      );
      setNodes(toFlowNodes(visibleNodes));
      setEdges(toFlowEdges(visibleEdges));
      if (visibleNodes.length > 0) {
        requestAnimationFrame(() => {
          void fitView({ padding: 0.22, duration: 240, maxZoom: 1 });
        });
      }
    };

    const currentIds = new Set(readNodes().map((n) => n.id));
    const newlyAdded = nextGraph.nodes.filter((n) => !currentIds.has(n.id));

    if (options.final) {
      stopNodeReveal();
      commitSlice(nextGraph, new Set(nextGraph.nodes.map((n) => n.id)));
    } else if (newlyAdded.length <= 1 && revealTimerRef.current === null) {
      commitSlice(nextGraph, new Set(nextGraph.nodes.map((n) => n.id)));
    } else {
      // Reveal newly arrived nodes one by one at a crisp ~180ms cadence so
      // fast/batched streams and patches visibly animate in step-by-step.
      if (revealTimerRef.current === null) {
        const revealedIds = new Set<string>(
          nextGraph.nodes.filter((n) => currentIds.has(n.id)).map((n) => n.id),
        );
        if (newlyAdded[0]) revealedIds.add(newlyAdded[0].id);
        commitSlice(nextGraph, revealedIds);

        revealTimerRef.current = window.setInterval(() => {
          const target = pendingGraphRef.current;
          if (!target) {
            stopNodeReveal();
            return;
          }
          const nextUnrevealed = target.nodes.find((n) => !revealedIds.has(n.id));
          if (!nextUnrevealed) {
            commitSlice(target, new Set(target.nodes.map((n) => n.id)));
            stopNodeReveal();
            return;
          }
          revealedIds.add(nextUnrevealed.id);
          commitSlice(target, revealedIds);
          if (target.nodes.every((n) => revealedIds.has(n.id))) {
            stopNodeReveal();
          }
        }, 180);
      }
    }

    if (!options.final) return;

    const imports = nextGraph.nodes.flatMap((node) => {
      if (node.type !== "file") return [];
      const data = node.data as WorkflowNodeData & { chatAttachmentKey?: string; chatAttachmentImported?: boolean };
      return data.chatAttachmentKey && data.chatAttachmentImported !== true
        ? [{ nodeId: node.id, key: data.chatAttachmentKey }]
        : [];
    });
    if (imports.length > 0) {
      setChatAttachmentImportStates(Object.fromEntries(imports.map(({ nodeId }) => [nodeId, { status: "pending" }])));
      void Promise.all(imports.map(({ nodeId, key }) => importChatAttachmentForNode(nodeId, key)));
    }
  }, [setNodes, setEdges, importChatAttachmentForNode, fitView, readNodes, stopNodeReveal, isDraft, setName, readWorkflowId, rename]);

  if (!me) {
    return (
      <main className="flex min-h-svh items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Wave className="h-4 w-8 text-foreground/70" />
          <p className="text-sm">Loading workspace…</p>
        </div>
      </main>
    );
  }
  if (routeId) {
    if (workflow === undefined) {
      return (
        <main className="flex min-h-svh items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <Wave className="h-4 w-8 text-foreground/70" />
            <p className="text-sm">Loading workflow…</p>
          </div>
        </main>
      );
    }
    if (workflow === null) {
      return <main className="flex min-h-svh items-center justify-center p-6 text-sm text-muted-foreground">Workflow not found.</main>;
    }
    if (editorWorkflowId !== routeId) {
      return (
        <main className="flex min-h-svh items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <Wave className="h-4 w-8 text-foreground/70" />
            <p className="text-sm">Loading workflow…</p>
          </div>
        </main>
      );
    }
  }

  const closeNodePanel = () => {
    setSelectedNodeId(null);
    setNodes(readNodes().map((n) => (n.selected ? { ...n, selected: false } : n)));
  };

  const deleteSelectedNode = () => {
    if (!selectedNode) return;
    setNodes(readNodes().filter((n) => n.id !== selectedNode.id));
    setEdges(readEdges().filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id));
    setSelectedNodeId(null);
  };

  return (
    <main className="flex h-svh flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/70 px-5">
        {isDraft ? logo : (
          <Link href="/" aria-label="Officeworker home" className="flex items-center">
            {logo}
          </Link>
        )}
        {me ? (
          <UserProfileMenu
            name={me.user.name}
            email={me.user.email}
            imageUrl={me.user.imageUrl}
            onSignOut={() => void signOut()}
          />
        ) : null}
      </header>
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b px-3">
        <div className="flex min-w-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => router.push("/workflows")}
            aria-label="Workflows"
            title="Workflows"
          >
            <Menu />
          </Button>
          <input
            value={name}
            onChange={(e) => { setName(e.target.value); setSaveState("idle"); }}
            onBlur={() => void onRename()}
            placeholder="Untitled workspace"
            className="h-7 w-56 max-w-[45vw] rounded-md bg-transparent px-1.5 text-sm font-medium tracking-tight text-foreground outline-none transition-colors placeholder:text-muted-foreground hover:bg-muted/60 focus:bg-muted/60 focus:ring-2 focus:ring-ring/50"
            aria-label="Workflow name"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleNodeLibrary}
            aria-expanded={nodeLibraryOpen}
            aria-controls="node-library"
          >
            <Plus />
            <span className="hidden sm:inline">Add node</span>
          </Button>
          <Button variant="ghost" size="sm" data-ai-chatbot-trigger onClick={onAskAi} aria-label="Ask AI">
            <Sparkles className={cn(aiBusy && !chatOpen && "animate-pulse text-[#5893f8]")} />
            <span className="hidden sm:inline">{aiBusy && !chatOpen ? "Building…" : "Ask AI"}</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={onNewWorkflow} aria-label="New workflow">
            <Plus />
            <span className="hidden sm:inline">New workflow</span>
          </Button>
        </div>
      </header>

      {saveState === "error" && saveError ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-500/25 bg-rose-950/35 px-4 py-2 text-xs text-rose-200 animate-in fade-in slide-in-from-top-1 duration-150 motion-reduce:animate-none"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="size-3.5 shrink-0 text-rose-400" />
            <p className="min-w-0 leading-relaxed">{saveError}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSaveState("idle");
              setSaveError(null);
            }}
            aria-label="Dismiss error"
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-rose-300/80 transition-[background-color,color,transform] duration-100 hover:bg-rose-500/15 hover:text-rose-100 active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/50"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <FilePreviewContext.Provider value={openFilePreview}>
        <div
          className={cn(
            "h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out motion-reduce:transition-none",
            nodeLibraryOpen ? "w-72" : "w-0",
          )}
          aria-hidden={!nodeLibraryOpen}
          inert={!nodeLibraryOpen}
        >
          <div ref={nodeLibraryPanelRef} className="h-full w-72">
            <NodeLibrary onAdd={addNode} />
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          <ReactFlow<RFNode, Edge>
            className="workflow-canvas"
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onSelectionChange={onSelectionChange}
            onMoveEnd={(_, viewport) => writeEditorViewport(viewport)}
            defaultViewport={initialViewport}
            deleteKeyCode={["Backspace", "Delete"]}
          >
            <Background variant={BackgroundVariant.Dots} gap={14} size={1} />
            <CanvasToolbar
              onRun={() => void onRun()}
              onCancel={() => void onCancelRun()}
              isRunning={isRunning}
              cancelling={cancellingRun}
            />
          </ReactFlow>

          {effectiveId ? (
            <WorkflowChatPanel
              key={effectiveId}
              open={chatOpen}
              workflowId={effectiveId}
              workflowName={name}
              getGraph={getGraph}
              onApplyGraph={applyGraphToCanvas}
              onBusyChange={setAiBusy}
              onClose={() => setChatOpen(false)}
            />
          ) : null}

          {previewFile ? <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} /> : null}
        </div>

        {selectedNode && selectedNode.type === "output" ? (
          <NodeResultsPanel
            key={selectedNode.id}
            node={selectedNode}
            workflowId={effectiveId}
            runId={effectiveRunId}
            runStatus={activeRun?.status}
            steps={steps}
            onPreviewFile={openFilePreview}
            onClose={closeNodePanel}
            onDelete={deleteSelectedNode}
          />
        ) : selectedNode ? (
          <NodeConfigPanel
            key={selectedNode.id}
            node={selectedNode}
            workflowId={effectiveId}
            ensureWorkflowId={ensureWorkflowId}
            chatAttachmentImportState={chatAttachmentImportStates[selectedNode.id]}
            onRetryChatAttachmentImport={importChatAttachmentForNode}
            onPreviewFile={openFilePreview}
            onChange={updateSelected}
            onClose={closeNodePanel}
            onDelete={deleteSelectedNode}
          />
        ) : null}
        </FilePreviewContext.Provider>
      </div>
    </main>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ProcessFileResultFiles({
  workflowId,
  nodeId,
  label,
  onPreviewFile,
}: {
  workflowId: string;
  nodeId: string;
  label: string;
  onPreviewFile?: (file: PreviewTarget) => void;
}) {
  const fileRecord = useQuery(api.files.listForNode, {
    workflowId: workflowId as Id<"workflows">,
    nodeId,
  });

  if (fileRecord === undefined) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-white/[0.02] p-3 animate-pulse motion-reduce:animate-none">
        <div className="size-8 shrink-0 rounded-md bg-white/[0.06]" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="h-3.5 w-2/3 rounded bg-white/[0.07]" />
          <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="truncate text-[12px] font-medium text-muted-foreground">{label}</p>
      {fileRecord && fileRecord.latest.status === "uploaded" ? (
        <button
          type="button"
          onClick={() => onPreviewFile?.({ fileId: fileRecord.fileId, name: fileRecord.name })}
          className="group flex w-full items-center gap-3 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 text-left transition-[background-color,border-color] duration-150 hover:border-white/[0.16] hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          title="Preview output file"
        >
          <FileTypeIcon fileName={fileRecord.name} mimeType={fileRecord.latest.mimeType} size={30} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-foreground">{fileRecord.name}</p>
            <p className="mt-0.5 text-[12px] tabular-nums text-muted-foreground">
              {formatFileSize(fileRecord.latest.size)} · v{fileRecord.latest.version}
            </p>
          </div>
          <Eye className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" strokeWidth={1.75} />
        </button>
      ) : (
        <div className="rounded-lg border border-dashed border-border/60 bg-white/[0.015] px-3 py-2.5 text-[12px] text-muted-foreground">
          {fileRecord?.latest.status === "pending" ? "File upload in progress…" : "No output file was produced."}
        </div>
      )}
    </div>
  );
}

type StepArtifacts = {
  browserRunId?: string;
  sessionId?: string;
  profileId?: string;
  recordingUrl?: string | null;
  screenshotKey?: string;
  lastScreenshotUrl?: string | null;
};

type RunStepSummary = {
  _id: Id<"runSteps">;
  nodeId: string;
  nodeType: string;
  label: string;
  order: number;
  status: string;
  logs: string[];
  output?: unknown;
  error?: string;
  artifacts?: StepArtifacts;
  attempts: number;
  startedAt?: number;
  finishedAt?: number;
};

const configPanelTabs = [{ id: "config", label: "Config", icon: SlidersHorizontal }] as const;

const resultPanelTabs = [
  { id: "results", label: "Summary", icon: ListChecks },
  { id: "screenshots", label: "Screenshots", icon: Camera },
  { id: "recordings", label: "Recordings", icon: Video },
  { id: "files", label: "Files", icon: FileText },
] as const;
// carry inline data URLs.
type CachedUrl = { url: string | null; expiresAt: number };
const screenshotUrlCache = new Map<string, CachedUrl>();
const screenshotInflight = new Map<string, Promise<string | null>>();
const recordingUrlCache = new Map<string, CachedUrl>();
const recordingInflight = new Map<string, Promise<string | null>>();
const SCREENSHOT_URL_TTL_MS = 50 * 60 * 1000;
const RECORDING_URL_FALLBACK_TTL_MS = 5 * 60 * 1000;
const RECORDING_URL_MISS_TTL_MS = 30 * 1000;

function readFreshCachedUrl(cache: Map<string, CachedUrl>, key: string, now = Date.now()): CachedUrl | null {
  const cached = cache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  return cached;
}

function peekFreshCachedUrl(cache: Map<string, CachedUrl>, key: string): CachedUrl | null {
  const cached = cache.get(key);
  if (!cached) return null;
  // Expiry is enforced when (re)fetching; avoid impure Date.now() during render.
  return cached;
}

function presignedUrlExpiresAt(url: string, fallbackMs: number): number {
  try {
    const parsed = new URL(url);
    const amzDate = parsed.searchParams.get("X-Amz-Date");
    const amzExpires = parsed.searchParams.get("X-Amz-Expires");
    if (amzDate && amzExpires) {
      const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
      if (match) {
        const issued = Date.UTC(
          Number(match[1]),
          Number(match[2]) - 1,
          Number(match[3]),
          Number(match[4]),
          Number(match[5]),
          Number(match[6]),
        );
        return issued + Number(amzExpires) * 1000 - 30_000;
      }
    }
    const expires = parsed.searchParams.get("Expires");
    if (expires && /^\d+$/.test(expires)) {
      return Number(expires) * 1000 - 30_000;
    }
  } catch {
    // fall back to a conservative TTL
  }
  return Date.now() + fallbackMs;
}

function StepRecordingCard({
  runId,
  nodeId,
  label,
  duration,
}: {
  runId: Id<"runs">;
  nodeId: string;
  label: string;
  duration: string | null;
}) {
  const getRecordingUrl = useAction(api.runRecordings.getRecordingUrl);
  const requestKey = `${runId}:${nodeId}`;
  const [, setVersion] = useState(0);
  const active = peekFreshCachedUrl(recordingUrlCache, requestKey);
  const loading = !active;

  useEffect(() => {
    if (readFreshCachedUrl(recordingUrlCache, requestKey)) return;
    let alive = true;
    const promise = recordingInflight.get(requestKey) ?? (async () => {
      try {
        return await getRecordingUrl({ runId, nodeId });
      } catch {
        return null;
      } finally {
        recordingInflight.delete(requestKey);
      }
    })();
    if (!recordingInflight.has(requestKey)) recordingInflight.set(requestKey, promise);
    void promise.then((url) => {
      const entry: CachedUrl = {
        url,
        expiresAt: url
          ? presignedUrlExpiresAt(url, RECORDING_URL_FALLBACK_TTL_MS)
          : Date.now() + RECORDING_URL_MISS_TTL_MS,
      };
      recordingUrlCache.set(requestKey, entry);
      if (alive) setVersion((v) => v + 1);
    });
    return () => { alive = false; };
  }, [requestKey, runId, nodeId, getRecordingUrl]);

  const url = active?.url ?? null;

  if (loading) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2.5 animate-pulse motion-reduce:animate-none">
        <div className="size-7 shrink-0 rounded-md bg-white/[0.08]" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="h-3.5 w-2/3 rounded bg-white/[0.08]" />
          <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
        </div>
      </div>
    );
  }

  if (!url) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2.5">
        <RecordingFileIcon className="size-7 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-foreground">{label}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Recording unavailable</p>
        </div>
      </div>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="group flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2.5 transition-colors duration-150 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <RecordingFileIcon className="size-7 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-foreground">{label}</p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">
          {duration ? `Session recording · ${duration}` : "Session recording"}
        </p>
      </div>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors group-hover:bg-white/[0.1] group-hover:text-foreground">
        <ExternalLink className="size-3.5" strokeWidth={1.75} />
      </span>
    </a>
  );
}

function ScreenshotSkeleton() {
  return (
    <div className="aspect-[16/10] w-full rounded-lg border border-white/[0.06] bg-white/[0.06] animate-pulse motion-reduce:animate-none" />
  );
}

function StepScreenshot({ runId, nodeId, label, legacyUrl }: {
  runId: Id<"runs">;
  nodeId: string;
  label: string;
  legacyUrl?: string | null;
}) {
  const getScreenshotUrl = useAction(api.runScreenshots.getScreenshotUrl);
  const requestKey = `${runId}:${nodeId}`;
  const [, setVersion] = useState(0);
  const active = peekFreshCachedUrl(screenshotUrlCache, requestKey);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const url = active?.url ?? null;
  const loading = !active && !(legacyUrl && legacyUrl.startsWith("data:"));

  useEffect(() => {
    if (readFreshCachedUrl(screenshotUrlCache, requestKey)) return;
    let alive = true;
    const promise = screenshotInflight.get(requestKey) ?? (async () => {
      try {
        return await getScreenshotUrl({ runId, nodeId });
      } catch {
        return null;
      } finally {
        screenshotInflight.delete(requestKey);
      }
    })();
    if (!screenshotInflight.has(requestKey)) screenshotInflight.set(requestKey, promise);
    void promise.then((resolvedUrl) => {
      const entry: CachedUrl = {
        url: resolvedUrl,
        expiresAt: Date.now() + SCREENSHOT_URL_TTL_MS,
      };
      screenshotUrlCache.set(requestKey, entry);
      if (alive) {
        setImageLoaded(false);
        setVersion((v) => v + 1);
      }
    });
    return () => { alive = false; };
  }, [requestKey, runId, nodeId, getScreenshotUrl]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxOpen]);

  const src = url ?? (legacyUrl && legacyUrl.startsWith("data:") ? legacyUrl : null);

  if (loading && !src) {
    return <ScreenshotSkeleton />;
  }

  if (!src) {
    return (
      <div className="flex aspect-[16/10] w-full items-center justify-center rounded-lg border border-dashed border-border/60 bg-white/[0.015] text-[12px] text-muted-foreground">
        Screenshot unavailable
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setLightboxOpen(true)}
        className="group relative block aspect-[16/10] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#0c0c0e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        title="Expand screenshot"
      >
        {!imageLoaded ? (
          <div className="absolute inset-0 bg-white/[0.06] animate-pulse motion-reduce:animate-none" />
        ) : null}
        <img
          src={src}
          alt={`Screenshot for ${label}`}
          onLoad={() => setImageLoaded(true)}
          className={cn(
            "size-full object-cover object-top transition-[opacity,transform] duration-200 group-hover:scale-[1.02]",
            imageLoaded ? "opacity-100" : "opacity-0",
          )}
        />
        {imageLoaded ? (
          <span className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1 rounded-[3px] border border-white/[0.14] bg-black/75 px-2 py-1 text-[11px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
            <Maximize className="size-3" />
            <span>Expand</span>
          </span>
        ) : null}
      </button>

      {lightboxOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Screenshot for ${label}`}
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#141414] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 border-b border-border/60 px-4 py-2.5">
              <p className="truncate text-[13px] font-semibold text-foreground">{label}</p>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close screenshot"
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.08] hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="overflow-auto bg-[#0c0c0e] p-2">
              <img
                src={src}
                alt={`Screenshot for ${label}`}
                className="max-h-[calc(90vh-4rem)] w-auto rounded object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

// Secret inputs never hold plaintext in the graph: entering a value encrypts
// it into the vault and stores only a "vault:<id>" reference. Saved secrets
// render masked with Replace/Delete; plaintext typed here stays in local state
// until it is encrypted on blur.
function SecretInputField({
  workflowId,
  ensureWorkflowId,
  nodeId,
  input,
  onVaulted,
  onCleared,
}: {
  workflowId?: string;
  ensureWorkflowId?: () => Promise<string>;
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
    if (!plaintext.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const targetId = workflowId ?? (await ensureWorkflowId?.());
      if (!targetId) throw new Error("Workflow not ready");
      const { ref } = await setSecret({
        workflowId: targetId as never,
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
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="relative flex items-center gap-2 rounded-md border border-white/[0.1] bg-[#242424] px-3 py-2">
          <span className="absolute -top-2 left-2.5 bg-[#242424] px-1 text-[11px] font-medium text-muted-foreground">
            Secret
          </span>
          <KeyRound className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] text-muted-foreground outline-none"
            type="password"
            value="saved-secret-placeholder"
            disabled
            aria-label="Saved secret (masked)"
          />
          <button
            type="button"
            onClick={() => setDraft("")}
            disabled={busy}
            className="shrink-0 rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-foreground transition-[background-color,transform] duration-100 hover:bg-white/[0.08] active:scale-[0.97] disabled:opacity-50"
          >
            Replace
          </button>
          <button
            type="button"
            onClick={() => void removeSecret()}
            disabled={busy}
            className="shrink-0 rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-muted-foreground transition-[background-color,border-color,color,transform] duration-100 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400 active:scale-[0.97] disabled:opacity-50"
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
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="relative flex items-center gap-2 rounded-md border border-white/[0.1] bg-[#242424] px-3 py-2 focus-within:border-white/25">
          <span className="absolute -top-2 left-2.5 bg-[#242424] px-1 text-[11px] font-medium text-muted-foreground">
            Secret
          </span>
          <KeyRound className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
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
            className="shrink-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Cancel
          </button>
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setDraft("")}
        className="relative flex w-full items-center gap-2 rounded-md border border-dashed border-white/[0.12] bg-[#242424] px-3 py-2 text-left text-[13px] text-muted-foreground transition-[border-color,background-color,transform] duration-100 hover:border-white/25 hover:bg-white/[0.03] active:scale-[0.99] disabled:opacity-50"
        disabled={busy}
      >
        <span className="absolute -top-2 left-2.5 bg-[#242424] px-1 text-[11px] font-medium text-muted-foreground">
          Secret
        </span>
        <KeyRound className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
        <span>Enter secret value…</span>
      </button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function NodeLibrary({ onAdd }: { onAdd: (type: WorkflowNodeType) => void }) {
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<string>(nodeTabs[0].id);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleTypes = useMemo(() => {
    const baseTypes = normalizedQuery
      ? nodeTabs[0].types
      : (nodeTabs.find((tab) => tab.id === activeTab)?.types ?? nodeTabs[0].types);

    if (!normalizedQuery) return baseTypes;
    return baseTypes.filter((type) => {
      const label = nodeLabel(type).toLowerCase();
      return label.includes(normalizedQuery) || type.toLowerCase().includes(normalizedQuery);
    });
  }, [activeTab, normalizedQuery]);

  return (
    <aside id="node-library" className="flex h-full w-72 shrink-0 flex-col overflow-hidden border-r border-border bg-[#141414]">
      <div className="px-3.5 pb-2.5 pt-3.5">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes..."
            aria-label="Search nodes"
            className="h-9 w-full rounded-lg border border-border/60 bg-white/[0.04] pl-8.5 pr-8 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-border focus:bg-white/[0.07]"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>
      </div>

      <div role="tablist" aria-label="Node categories" className="flex items-center border-b border-border/80 px-2">
        {nodeTabs.map((tab) => {
          const isActive = !normalizedQuery && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setQuery("");
                setActiveTab(tab.id);
              }}
              className={cn(
                "relative flex-1 py-2.5 text-center text-xs font-medium transition-colors focus-visible:outline-none",
                isActive
                  ? "font-semibold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-foreground"
                  : "text-muted-foreground hover:text-foreground/80",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visibleTypes.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
            <p className="text-xs text-muted-foreground">No nodes match &ldquo;{query.trim()}&rdquo;</p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2">
            {visibleTypes.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => onAdd(type)}
                className="group relative flex h-28 flex-col items-center justify-center gap-2.5 border-b border-border/70 px-3 text-center transition-colors odd:border-r odd:border-border/70 hover:bg-white/[0.04] focus-visible:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/50"
              >
                <NodeIcon
                  type={type}
                  variant="tile"
                  className="text-muted-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
                />
                <span className="text-xs font-medium leading-tight text-muted-foreground transition-colors group-hover:font-semibold group-hover:text-foreground group-focus-visible:font-semibold group-focus-visible:text-foreground">
                  {nodeLabel(type)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function NodeConfigPanel({
  node,
  workflowId,
  ensureWorkflowId,
  chatAttachmentImportState,
  onRetryChatAttachmentImport,
  onChange,
  onClose,
  onDelete,
  onPreviewFile,
}: {
  node: RFNode;
  workflowId?: string;
  ensureWorkflowId?: () => Promise<string>;
  chatAttachmentImportState?: ChatAttachmentImportState;
  onRetryChatAttachmentImport: (nodeId: string, chatAttachmentKey: string) => Promise<void>;
  onChange: (updater: (data: WorkflowNodeData) => WorkflowNodeData) => void;
  onClose: () => void;
  onDelete: () => void;
  onPreviewFile?: (file: PreviewTarget) => void;
}) {
  const nodeType = node.type as WorkflowNodeType;
  const data = node.data as WorkflowNodeData & {
    goal?: string;
    allowedOrigins?: string;
    triggerKind?: string;
    chatAttachmentKey?: string;
    chatAttachmentImported?: boolean;
  };
  const hasGoal = isGoalBearingType(nodeType);
  const isBrowserTask = nodeType === "browser-task";
  const isInputNode = nodeType === "input";
  const isTrigger = nodeType === "trigger";
  const supportsCustomInputs = isInputNode;
  const inputs = ((data as { inputs?: CustomInput[] }).inputs ?? []) as CustomInput[];
  const tabs = configPanelTabs;
  const [activeTab, setActiveTab] = useState<string>("config");
  const [collapsedInputs, setCollapsedInputs] = useState<Record<string, boolean>>({});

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
    <aside className="flex w-[22rem] shrink-0 flex-col overflow-hidden border-l border-border bg-[#141414] animate-in slide-in-from-right-4 fade-in duration-200 motion-reduce:animate-none">
      <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
        <NodeIcon type={nodeType} variant="tile" className="size-4.5 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
          {data.label || nodeLabel(nodeType)}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="Close panel"
        >
          <X className="size-4" />
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Node sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-border/60 px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const TabIcon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none",
                isActive
                  ? "font-semibold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-foreground"
                  : "text-muted-foreground hover:text-foreground/80",
              )}
            >
              <TabIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        {activeTab === "config" ? (
          <>
            {isTrigger ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Trigger</span>
            <div className="grid grid-cols-2 rounded-lg border border-border/60 bg-white/[0.03] p-0.5">
              {(["manual", "schedule"] as const).map((kind) => {
                const active = (data.triggerKind ?? "manual") === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setField({ triggerKind: kind })}
                    className={cn(
                      "rounded-md py-1.5 text-xs font-medium capitalize transition-[background-color,color,transform] duration-100 active:scale-[0.98]",
                      active
                        ? "bg-white/[0.1] text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {kind}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {hasGoal ? (
          <label className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Goal</span>
            <textarea
              className={cn(fieldClass, "min-h-24 resize-y leading-relaxed")}
              value={data.goal}
              onChange={(e) => setField({ goal: e.target.value })}
              placeholder="Describe what this node should do"
            />
          </label>
        ) : null}

        {isBrowserTask ? (
          <label className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Allowed origins</span>
            <input
              className={fieldClass}
              value={data.allowedOrigins}
              onChange={(e) => setField({ allowedOrigins: e.target.value })}
              placeholder="example.com, *.example.com"
            />
            {inputs.some((i) => i.type === "secret" && String(i.value ?? "").trim() !== "") && parseAllowedOrigins(String(data.allowedOrigins ?? "")).length === 0 ? (
              <p className="text-[11px] text-red-400">Add an allowed origin for your secret inputs before running.</p>
            ) : null}
          </label>
        ) : null}

        {supportsCustomInputs || nodeType === "file" ? (
        <div className="flex flex-col gap-2.5">
          {supportsCustomInputs ? (
          <>
          <span className="text-xs font-medium text-muted-foreground">
            {isInputNode ? "Set values" : "Add an input"}
          </span>
          {isInputNode ? (
            <p className="-mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Saved with this workflow and passed to connected steps on each run.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-1.5">
            {inputTypeOptions.map(({ type, label, icon: Icon }) => (
              <button
                key={type}
                type="button"
                onClick={() => addInput(type)}
                className="group flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2.5 py-2 text-left transition-[background-color,border-color,transform] duration-100 hover:border-white/[0.15] hover:bg-white/[0.05] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground/90" strokeWidth={1.6} />
                <span className="text-xs font-medium text-foreground/90 transition-colors group-hover:text-foreground">
                  {label}
                </span>
              </button>
            ))}
          </div>
          {inputs.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {inputs.map((input, index) => {
                const isCollapsed = Boolean(collapsedInputs[input.id]);
                const typeOption = inputTypeOptions.find((opt) => opt.type === input.type);
                const ValueIcon = typeOption?.icon ?? AlignLeft;
                return (
                  <div
                    key={input.id}
                    className={cn(
                      "rounded-md border border-white/[0.08] bg-[#242424] transition-[padding] duration-150",
                      isCollapsed ? "px-3 py-2" : "p-3",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {input.label.trim() || `Input ${index + 1}`}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-red-400 active:scale-[0.95]"
                          onClick={() => removeInput(input.id)}
                          aria-label={`Delete ${input.label || input.type} input`}
                        >
                          <Trash2 className="size-3.5" strokeWidth={1.6} />
                        </button>
                        <button
                          type="button"
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-foreground active:scale-[0.95]"
                          onClick={() =>
                            setCollapsedInputs((prev) => ({ ...prev, [input.id]: !prev[input.id] }))
                          }
                          aria-label={isCollapsed ? "Expand input" : "Collapse input"}
                          aria-expanded={!isCollapsed}
                        >
                          {isCollapsed ? (
                            <ChevronDown className="size-3.5" strokeWidth={1.6} />
                          ) : (
                            <ChevronUp className="size-3.5" strokeWidth={1.6} />
                          )}
                        </button>
                      </div>
                    </div>

                    {!isCollapsed ? (
                      <div className="mt-3 flex flex-col">
                        <div className="relative flex items-center gap-2 rounded-md border border-white/[0.1] bg-[#242424] px-3 py-2 focus-within:border-white/25">
                          <span className="absolute -top-2 left-2.5 bg-[#242424] px-1 text-[11px] font-medium text-muted-foreground">
                            Name
                          </span>
                          <Tag className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
                          <input
                            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
                            value={input.label}
                            onChange={(e) => updateInput(input.id, { label: e.target.value })}
                            placeholder="Input name"
                          />
                        </div>

                        {input.type === "secret" ? (
                          <SecretInputField
                            workflowId={workflowId}
                            ensureWorkflowId={ensureWorkflowId}
                            nodeId={node.id}
                            input={input}
                            onVaulted={(ref) => updateInput(input.id, { value: ref })}
                            onCleared={() => updateInput(input.id, { value: "" })}
                          />
                        ) : (
                          <div className="relative mt-3 flex items-center gap-2 rounded-md border border-white/[0.1] bg-[#242424] px-3 py-2 focus-within:border-white/25">
                            <span className="absolute -top-2 left-2.5 bg-[#242424] px-1 text-[11px] font-medium text-muted-foreground">
                              {typeOption?.label ?? "Value"}
                            </span>
                            <ValueIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
                            <input
                              className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
                              type={input.type === "number" ? "number" : "text"}
                              value={input.value}
                              onChange={(e) => updateInput(input.id, { value: e.target.value })}
                              placeholder="Value"
                            />
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
          </>
          ) : null}

          {nodeType === "file" ? (
            workflowId ? (
              <FileNodeAttachments
                workflowId={workflowId}
                nodeId={node.id}
                chatAttachmentKey={data.chatAttachmentKey}
                chatAttachmentImported={data.chatAttachmentImported}
                importStatus={chatAttachmentImportState?.status}
                importError={chatAttachmentImportState?.error}
                onRetryChatImport={onRetryChatAttachmentImport}
                onPreview={onPreviewFile}
              />
            ) : (
              <p className="text-xs text-muted-foreground">Save the workflow to attach files.</p>
            )
          ) : null}
        </div>
        ) : null}
          </>
        ) : null}

      </div>

      <div className="border-t border-border/60 px-4 py-3">
        <button
          type="button"
          onClick={onDelete}
          aria-label="Delete node"
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white transition-[background-color,transform] duration-100 hover:bg-red-500 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
        >
          <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Delete</span>
        </button>
      </div>
    </aside>
  );
}

const SUMMARY_PREVIEW_LIMIT = 180;

function previewText(text: string, expanded: boolean): string {
  if (expanded || text.length <= SUMMARY_PREVIEW_LIMIT) return text;
  return `${text.slice(0, SUMMARY_PREVIEW_LIMIT).trimEnd()}…`;
}

function RunEventRow({
  event,
  isLast,
}: {
  event: StepEventSummary;
  isLast: boolean;
}) {
  const [logsOpen, setLogsOpen] = useState(false);
  const [textExpanded, setTextExpanded] = useState(false);
  const hasLongText =
    event.summary.length > SUMMARY_PREVIEW_LIMIT ||
    (event.errorDetail?.length ?? 0) > SUMMARY_PREVIEW_LIMIT;
  const hasLogs = event.logs.length > 0;

  const icon =
    event.outcome === "succeeded" ? (
      <span className="flex size-4 items-center justify-center rounded-full bg-emerald-500 text-[#0c0c0e]">
        <Check className="size-2.5" strokeWidth={3} />
      </span>
    ) : event.outcome === "failed" ? (
      <span className="flex size-4 items-center justify-center rounded-full bg-red-500 text-[#0c0c0e]">
        <X className="size-2.5" strokeWidth={3} />
      </span>
    ) : event.outcome === "skipped" ? (
      <span className="flex size-4 items-center justify-center rounded-full bg-amber-500 text-[#0c0c0e]">
        <Minus className="size-2.5" strokeWidth={3} />
      </span>
    ) : (
      <span className="flex size-4 items-center justify-center rounded-full bg-sky-500 text-[#0c0c0e]">
        <Clock className="size-2.5" strokeWidth={2.5} />
      </span>
    );

  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!isLast ? (
        <span
          aria-hidden="true"
          className="absolute left-[7.5px] top-5 bottom-0 w-px bg-border/60"
        />
      ) : null}
      <div className="relative mt-0.5 flex size-4 shrink-0 items-center justify-center bg-[#141414]">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">
            {event.label}
          </span>
          {event.durationText ? (
            <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground/80">
              {event.durationText}
            </span>
          ) : null}
        </div>

        {event.summary ? (
          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/85">
            {previewText(event.summary, textExpanded)}
          </p>
        ) : null}

        {event.errorDetail ? (
          <div className="mt-1.5 rounded-md border border-red-500/25 bg-red-500/[0.08] px-3 py-2">
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-red-200">
              {previewText(event.errorDetail, textExpanded)}
            </p>
          </div>
        ) : null}

        {hasLogs || hasLongText ? (
          <div className="mt-2">
            <div className="flex items-center justify-between gap-2">
              {hasLogs ? (
                <button
                  type="button"
                  onClick={() => setLogsOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {logsOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  <span>{logsOpen ? "Hide details" : `Details (${event.logs.length})`}</span>
                </button>
              ) : (
                <span />
              )}
              {hasLongText ? (
                <button
                  type="button"
                  onClick={() => setTextExpanded((prev) => !prev)}
                  className="text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {textExpanded ? "Show less" : "Read more"}
                </button>
              ) : null}
            </div>
            {hasLogs && logsOpen ? (
              <ul className="mt-2 flex flex-col gap-1.5 border-l border-border/60 pl-3">
                {event.logs.map((line, index) => (
                  <li key={index} className="whitespace-pre-wrap text-[12px] leading-relaxed text-foreground/75">
                    {line}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function RecordingFileIcon({ className }: { className?: string }) {
  const clipId = useId();
  return (
    <svg width={30} height={30} fill="none" viewBox="0 0 40 40" className={className} aria-hidden="true">
      <path
        fill="#fff"
        stroke="#D5D7DA"
        strokeWidth={1.5}
        d="M4.75 4A3.25 3.25 0 0 1 8 .75h16c.121 0 .238.048.323.134l10.793 10.793a.46.46 0 0 1 .134.323v24A3.25 3.25 0 0 1 32 39.25H8A3.25 3.25 0 0 1 4.75 36z"
      />
      <path stroke="#D5D7DA" strokeWidth={1.5} d="M24 .5V8a4 4 0 0 0 4 4h7.5" />
      <g clipPath={`url(#${clipId})`}>
        <path fill="#155EEF" d="M20 31.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15" />
        <path
          fill="#fff"
          d="M18.125 21.724c0-.358 0-.537.075-.637a.38.38 0 0 1 .273-.15c.125-.008.275.089.576.282l3.54 2.276c.262.168.393.252.438.359a.37.37 0 0 1 0 .292c-.045.107-.176.19-.437.359l-3.54 2.276c-.302.193-.452.29-.577.281a.38.38 0 0 1-.273-.15c-.075-.1-.075-.278-.075-.636z"
        />
      </g>
      <defs>
        <clipPath id={clipId}>
          <path fill="#fff" d="M11 15h18v18H11z" />
        </clipPath>
      </defs>
    </svg>
  );
}

function MultipleFilesIllustration() {
  return (
    <div className="group relative flex h-16 w-24 items-center justify-center" aria-hidden="true">
      {/* Left back sheet */}
      <div className="absolute left-2 top-2 h-12 w-10 -rotate-12 rounded-md border border-white/[0.12] bg-[#1d1e22] p-1.5 shadow-sm transition-transform duration-300 ease-out group-hover:-translate-x-1.5 group-hover:-rotate-[16deg] motion-reduce:transition-none">
        <div className="h-1 w-5 rounded-full bg-white/[0.15]" />
        <div className="mt-1.5 h-1 w-6 rounded-full bg-white/[0.08]" />
        <div className="mt-1 h-1 w-4 rounded-full bg-white/[0.08]" />
      </div>
      {/* Right back sheet */}
      <div className="absolute right-2 top-2 h-12 w-10 rotate-12 rounded-md border border-white/[0.12] bg-[#1d1e22] p-1.5 shadow-sm transition-transform duration-300 ease-out group-hover:translate-x-1.5 group-hover:rotate-[16deg] motion-reduce:transition-none">
        <div className="h-1 w-5 rounded-full bg-white/[0.15]" />
        <div className="mt-1.5 h-1 w-6 rounded-full bg-white/[0.08]" />
        <div className="mt-1 h-1 w-4 rounded-full bg-white/[0.08]" />
      </div>
      {/* Center foreground sheet */}
      <div className="relative z-10 flex h-13 w-11 flex-col rounded-md border border-white/[0.2] bg-[#24262b] p-2 shadow-md transition-transform duration-300 ease-out group-hover:-translate-y-1 motion-reduce:transition-none">
        <div className="flex items-center justify-between">
          <span className="size-2 rounded-xs bg-indigo-400/80 animate-pulse motion-reduce:animate-none" />
          <span className="h-1 w-3 rounded-full bg-white/[0.18]" />
        </div>
        <div className="mt-2 h-1 w-full rounded-full bg-white/[0.2]" />
        <div className="mt-1.5 h-1 w-4/5 rounded-full bg-white/[0.12]" />
        <div className="mt-1.5 h-1 w-3/5 rounded-full bg-white/[0.12]" />
      </div>
    </div>
  );
}

function EmptyTabState({
  icon: Icon,
  visual,
  title,
  description,
}: {
  icon?: typeof Camera;
  visual?: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      {visual ? (
        visual
      ) : Icon ? (
        <div className="flex size-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-muted-foreground">
          <Icon className="size-4.5" strokeWidth={1.75} />
        </div>
      ) : null}
      <p className="mt-3 text-[13px] font-semibold text-foreground">{title}</p>
      <p className="mt-1 max-w-[16rem] text-[12px] leading-relaxed text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

function ResultsLoadingSkeleton({ tab }: { tab: string }) {
  if (tab === "screenshots") {
    return (
      <div className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-2">
            <div className="flex items-center justify-between gap-2 animate-pulse motion-reduce:animate-none">
              <div className="h-3.5 w-1/2 rounded-sm bg-white/[0.07]" />
              <div className="h-3 w-10 rounded-sm bg-white/[0.05]" />
            </div>
            <ScreenshotSkeleton />
          </div>
        ))}
      </div>
    );
  }
  if (tab === "recordings" || tab === "files") {
    return (
      <div className="flex flex-col gap-3 animate-pulse motion-reduce:animate-none">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg border border-border/60 bg-white/[0.02] p-3">
            <div className="size-9 shrink-0 rounded-lg bg-white/[0.06]" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3.5 w-2/3 rounded bg-white/[0.07]" />
              <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 animate-pulse motion-reduce:animate-none">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-3">
          <div className="mt-0.5 size-4 shrink-0 rounded-full bg-white/[0.07]" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-3.5 w-1/2 rounded bg-white/[0.07]" />
            <div className="h-3 w-5/6 rounded bg-white/[0.04]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function NodeResultsPanel({
  node,
  workflowId,
  runId,
  runStatus,
  steps,
  onPreviewFile,
  onClose,
  onDelete,
}: {
  node: RFNode;
  workflowId?: string;
  runId?: Id<"runs"> | null;
  runStatus?: string;
  steps?: RunStepSummary[];
  onPreviewFile?: (file: PreviewTarget) => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [activeTab, setActiveTab] = useState<string>("results");
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateTabScroll = useCallback(() => {
    const el = tabListRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateTabScroll();
    const el = tabListRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateTabScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateTabScroll]);

  const scrollTabs = useCallback((direction: "left" | "right") => {
    const el = tabListRef.current;
    if (!el) return;
    el.scrollBy({ left: direction === "left" ? -140 : 140, behavior: "smooth" });
  }, []);
  const orderedSteps = useMemo(
    () => [...(steps ?? [])].sort((a, b) => a.order - b.order),
    [steps],
  );
  const runSummary = useMemo(
    () => summarizeRun(orderedSteps, runStatus),
    [orderedSteps, runStatus],
  );
  const isTerminal = runStatus === "succeeded" || runStatus === "failed";
  const screenshotSteps = orderedSteps.filter(
    (step) => step.artifacts?.screenshotKey || step.artifacts?.lastScreenshotUrl,
  );
  const recordingSteps = orderedSteps.filter((step) => step.artifacts?.recordingUrl);
  const processFileSteps = orderedSteps.filter((step) => step.nodeType === "process-file");
  const label = node.data.label || nodeLabel("output");

  return (
    <aside className="flex w-[22rem] shrink-0 flex-col overflow-hidden border-l border-border bg-[#141414] animate-in slide-in-from-right-4 fade-in duration-200 motion-reduce:animate-none">
      <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
        <NodeIcon type="output" variant="tile" className="size-4.5 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
          {label}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="Close panel"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="relative border-b border-border/60">
        {canScrollLeft ? (
          <div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center bg-gradient-to-r from-[#141414] via-[#141414]/85 to-transparent pr-2 pl-1 backdrop-blur-[2px]">
            <button
              type="button"
              onClick={() => scrollTabs("left")}
              aria-label="Scroll tabs left"
              className="pointer-events-auto flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.08] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ChevronLeft className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        ) : null}

        <div
          ref={tabListRef}
          onScroll={updateTabScroll}
          role="tablist"
          aria-label="Run results sections"
          className="flex items-center gap-1 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {resultPanelTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            const TabIcon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none",
                  isActive
                    ? "font-semibold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-foreground"
                    : "text-muted-foreground hover:text-foreground/80",
                )}
              >
                <TabIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {canScrollRight ? (
          <div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center bg-gradient-to-l from-[#141414] via-[#141414]/85 to-transparent pr-1 pl-2 backdrop-blur-[2px]">
            <button
              type="button"
              onClick={() => scrollTabs("right")}
              aria-label="Scroll tabs right"
              className="pointer-events-auto flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.08] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ChevronRight className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        {runId && steps === undefined ? (
          <ResultsLoadingSkeleton tab={activeTab} />
        ) : (
          <>
        {activeTab === "results" ? (
          !isTerminal ? (
            <EmptyTabState
              icon={ListChecks}
              title={runStatus ? "Run in progress" : "No run yet"}
              description={
                runStatus
                  ? "Events will appear here as soon as the workflow finishes."
                  : "Run the workflow to see a step-by-step summary of what happened."
              }
            />
          ) : runSummary.events.length === 0 ? (
            <EmptyTabState
              icon={ListChecks}
              title="No steps recorded"
              description="This run finished without any recorded step events."
            />
          ) : (
            <ol aria-label="Workflow run events" className="flex flex-col pl-0.5">
              {runSummary.events.map((event, index) => (
                <RunEventRow
                  key={event.id}
                  event={event}
                  isLast={index === runSummary.events.length - 1}
                />
              ))}
            </ol>
          )
        ) : null}

        {activeTab === "screenshots" ? (
          screenshotSteps.length === 0 || !runId ? (
            <EmptyTabState
              icon={Camera}
              title="No screenshots yet"
              description={
                runId
                  ? "No browser steps captured a screenshot during this run."
                  : "Run a workflow with a browser step to capture screenshots."
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              {screenshotSteps.map((step) => {
                const duration = formatStepDurationText(step);
                return (
                  <section key={step._id} className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-[13px] font-semibold text-foreground">{step.label}</p>
                      {duration ? (
                        <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                          {duration}
                        </span>
                      ) : null}
                    </div>
                    <StepScreenshot
                      runId={runId}
                      nodeId={step.nodeId}
                      label={step.label}
                      legacyUrl={step.artifacts?.lastScreenshotUrl}
                    />
                  </section>
                );
              })}
            </div>
          )
        ) : null}

        {activeTab === "recordings" ? (
          recordingSteps.length === 0 || !runId ? (
            <EmptyTabState
              icon={Video}
              title="No recordings yet"
              description={
                runId
                  ? "No browser session recordings were saved for this run."
                  : "Run a workflow with a browser step to record the session."
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              {recordingSteps.map((step) => {
                const duration = formatStepDurationText(step);
                return (
                  <StepRecordingCard
                    key={step._id}
                    runId={runId}
                    nodeId={step.nodeId}
                    label={step.label}
                    duration={duration}
                  />
                );
              })}
            </div>
          )
        ) : null}

        {activeTab === "files" ? (
          processFileSteps.length === 0 || !workflowId ? (
            <EmptyTabState
              visual={<MultipleFilesIllustration />}
              title="No output files yet"
              description={
                runId
                  ? "No file-processing steps ran in this workflow."
                  : "Run a workflow with a Process File step to inspect generated files."
              }
            />
          ) : (
            <div className="flex flex-col gap-3">
              {processFileSteps.map((step) => (
                <ProcessFileResultFiles
                  key={step._id}
                  workflowId={workflowId}
                  nodeId={step.nodeId}
                  label={step.label}
                  onPreviewFile={onPreviewFile}
                />
              ))}
            </div>
          )
        ) : null}
          </>
        )}
      </div>

      <div className="border-t border-border/60 px-4 py-3">
        <button
          type="button"
          onClick={onDelete}
          aria-label="Delete node"
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white transition-[background-color,transform] duration-100 hover:bg-red-500 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
        >
          <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Delete</span>
        </button>
      </div>
    </aside>
  );
}

