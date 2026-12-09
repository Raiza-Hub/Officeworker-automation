"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  type Connection,
  type Edge,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WorkflowNodeCard } from "@/components/workflow-node";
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

type RFNode = Node<WorkflowNodeData, WorkflowNodeType>;

const nodeLabels: Record<WorkflowNodeType, string> = {
  trigger: "Trigger",
  input: "Input",
  "browser-task": "Browser Task",
  file: "File",
  "process-file": "Process File",
  "llm-step": "LLM Step",
  condition: "Condition",
  loop: "Loop",
  "human-approval": "Human Approval",
  output: "Output",
};

const nodeTypes = Object.fromEntries(
  workflowNodeTypes.map((type) => [type, WorkflowNodeCard]),
) as Record<WorkflowNodeType, typeof WorkflowNodeCard>;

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

export function WorkflowEditor({ workflowId }: { workflowId: string }) {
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
          <Button onClick={() => void onSave()} disabled={saveState === "saving"}>{saveState === "saving" ? "Saving…" : "Save"}</Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 flex-col gap-2 border-r p-3">
          <p className="px-1 text-xs font-medium text-muted-foreground">Add node</p>
          {workflowNodeTypes.map((type) => (
            <Button key={type} variant="outline" className="justify-start" onClick={() => addNode(type)}>
              {nodeLabels[type]}
            </Button>
          ))}
        </aside>

        <div className="min-h-0 min-w-0 flex-1">
          <ReactFlow<RFNode, Edge>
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
            <Background />
            <MiniMap />
            <Controls />
          </ReactFlow>
        </div>

        <aside className="w-96 overflow-y-auto border-l p-4">
          {selectedNode ? (
            <NodePanel node={selectedNode} onChange={updateSelected} onDelete={() => { setNodes((c) => c.filter((n) => n.id !== selectedNode.id)); setEdges((c) => c.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id)); setSelectedNodeId(null); }} />
          ) : (
            <div className="text-sm text-muted-foreground">Select a node to configure it.</div>
          )}
        </aside>
      </div>
    </main>
  );
}

function NodePanel({ node, onChange, onDelete }: { node: RFNode; onChange: (updater: (data: WorkflowNodeData) => WorkflowNodeData) => void; onDelete: () => void }) {
  const data = node.data as WorkflowNodeData & { goal?: string; allowedOrigins?: string; triggerKind?: string };
  const hasGoal = isGoalBearingType(node.type as WorkflowNodeType);
  const isBrowserTask = node.type === "browser-task";
  const inputs = (data.inputs ?? []) as CustomInput[];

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
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{nodeLabels[node.type as WorkflowNodeType]}</p>
        <p className="mt-1 text-xs text-muted-foreground">Node id: {node.id}</p>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Label</span>
        <input className="rounded-md border bg-transparent px-3 py-2 outline-none focus:ring-2 focus:ring-ring" value={data.label} onChange={(e) => setField({ label: e.target.value })} />
      </label>

      {node.type === "trigger" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Trigger</span>
          <select className="rounded-md border bg-transparent px-3 py-2" value={(data as { triggerKind?: string }).triggerKind ?? "manual"} onChange={(e) => setField({ triggerKind: e.target.value as "manual" | "schedule" })}>
            <option value="manual">Manual</option>
            <option value="schedule">Schedule</option>
          </select>
        </label>
      ) : null}

      {hasGoal ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Goal <span className="font-normal text-muted-foreground">(required)</span></span>
          <textarea className="min-h-24 rounded-md border bg-transparent px-3 py-2 outline-none focus:ring-2 focus:ring-ring" value={(data as { goal: string }).goal} onChange={(e) => setField({ goal: e.target.value })} placeholder="Describe what this node should do" />
          <span className="text-xs text-muted-foreground">Required for this node (cannot be removed).</span>
        </label>
      ) : null}

      {isBrowserTask ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Allowed origin <span className="font-normal text-muted-foreground">(comma-separated)</span></span>
          <input className="rounded-md border bg-transparent px-3 py-2 outline-none focus:ring-2 focus:ring-ring" value={(data as { allowedOrigins: string }).allowedOrigins} onChange={(e) => setField({ allowedOrigins: e.target.value })} placeholder="example.com, *.example.com" />
          <span className="text-xs text-muted-foreground">Comma-separated origins. Leave empty if unused.</span>
        </label>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Inputs</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {inputTypes.map((type) => (
            <Button key={type} type="button" variant="secondary" size="sm" onClick={() => addInput(type)}>
              + {type}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          {inputs.map((input) => (
            <Card key={input.id} className="gap-2 p-3">
              <div className="flex items-center gap-2">
                <input className="min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-ring" value={input.label} onChange={(e) => updateInput(input.id, { label: e.target.value })} placeholder="Input name" />
                <span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">{input.type}</span>
                <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => removeInput(input.id)} aria-label={`Delete ${input.label || input.type} input`}>Delete</button>
              </div>
              <input
                className="rounded-md border bg-transparent px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-ring"
                type={input.type === "number" ? "number" : input.type === "secret" ? "password" : "text"}
                value={input.value}
                onChange={(e) => updateInput(input.id, { value: e.target.value })}
                placeholder={input.type === "file" ? "File reference" : "Value"}
              />
            </Card>
          ))}
          {inputs.length === 0 ? <p className="text-xs text-muted-foreground">No custom inputs.</p> : null}
        </div>
      </div>

      <div className="border-t pt-4">
        <Button variant="destructive" size="sm" onClick={onDelete}>Delete node</Button>
      </div>
    </div>
  );
}
