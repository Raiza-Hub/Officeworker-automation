"use client";

import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node } from "@xyflow/react";
import { useEffect } from "react";
import { WorkflowNodeCard } from "@/components/workflow-node";
import { createWorkflowNode, workflowNodeTypes, type WorkflowNodeData, type WorkflowNodeType } from "@/lib/workflow-graph";

type PreviewData = {
  label: string;
  inputs: WorkflowNodeData["inputs"];
  goal?: string;
  allowedOrigins?: string;
  triggerKind?: "manual" | "schedule";
  runStatus?: string;
};

type RFNode = Node<PreviewData, WorkflowNodeType>;

function buildNodes(): RFNode[] {
  const positions: Record<string, { x: number; y: number }> = {
    "n-trigger": { x: 40, y: 40 },
    "n-input": { x: 380, y: 40 },
    "n-browser-task": { x: 720, y: 40 },
    "n-llm-step": { x: 1060, y: 40 },
    "n-condition": { x: 1060, y: 230 },
    "n-loop": { x: 1400, y: 140 },
    "n-human-approval": { x: 1740, y: 60 },
    "n-output": { x: 1400, y: 360 },
    "n-file": { x: 40, y: 230 },
    "n-process-file": { x: 380, y: 230 },
  };
  const nodes: RFNode[] = [];
  workflowNodeTypes.forEach((type) => {
    const node = createWorkflowNode(type, `n-${type}`, positions[`n-${type}`] ?? { x: 40, y: 420 });
    nodes.push(node as unknown as RFNode);
  });
  const byId = (id: string) => nodes.find((n) => n.id === id)!;
  byId("n-browser-task").data = { ...byId("n-browser-task").data, allowedOrigins: "app.acme.com, *.internal.acme.com" };
  byId("n-llm-step").data = { ...byId("n-llm-step").data, goal: "Summarize the invoice and extract the total amount due" };
  byId("n-trigger").data = { ...byId("n-trigger").data, triggerKind: "schedule" };
  byId("n-condition").data = { ...byId("n-condition").data, goal: "Check whether the invoice total exceeds policy limit" };
  byId("n-loop").data = { ...byId("n-loop").data, goal: "Process each row of the uploaded spreadsheet" };
  byId("n-input").data = { ...byId("n-input").data, runStatus: "running" };
  byId("n-human-approval").data = { ...byId("n-human-approval").data, runStatus: "awaiting_approval" };
  byId("n-process-file").data = { ...byId("n-process-file").data, runStatus: "succeeded" };
  byId("n-output").data = { ...byId("n-output").data, runStatus: "failed" };
  byId("n-file").data = { ...byId("n-file").data, runStatus: "skipped" };
  byId("n-llm-step").selected = true;
  return nodes;
}

const edges: Edge[] = [
  { id: "e-1", source: "n-trigger", target: "n-input" },
  { id: "e-2", source: "n-input", target: "n-browser-task" },
  { id: "e-3", source: "n-browser-task", target: "n-llm-step", selected: true },
  { id: "e-4", source: "n-llm-step", target: "n-condition" },
  { id: "e-5", source: "n-condition", target: "n-loop", sourceHandle: "true", targetHandle: null },
  { id: "e-6", source: "n-condition", target: "n-output", sourceHandle: "false" },
  { id: "e-7", source: "n-loop", target: "n-human-approval", sourceHandle: "body" },
  { id: "e-8", source: "n-loop", target: "n-file", sourceHandle: "done" },
];

function NodePreviewInner() {
  const { fitView } = useReactFlow();
  const nodes = buildNodes();
  useEffect(() => {
    const timer = setTimeout(() => fitView({ padding: 0.12, duration: 200 }), 250);
    return () => clearTimeout(timer);
  }, [fitView]);
  return (
    <main className="h-svh w-full bg-background">
      <ReactFlow<RFNode, Edge>
        className="workflow-canvas"
        nodes={nodes}
        edges={edges}
        nodeTypes={Object.fromEntries(workflowNodeTypes.map((type) => [type, WorkflowNodeCard])) as Record<WorkflowNodeType, typeof WorkflowNodeCard>}
        fitView
        minZoom={0.25}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        panOnDrag
        zoomOnScroll={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={14} size={1} />
      </ReactFlow>
    </main>
  );
}

export default function NodePreviewPage() {
  return (
    <ReactFlowProvider>
      <NodePreviewInner />
    </ReactFlowProvider>
  );
}
