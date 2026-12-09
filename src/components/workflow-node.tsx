"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { WorkflowNodeData, WorkflowNodeType } from "@/lib/workflow-graph";

const typeLabel: Record<WorkflowNodeType, string> = {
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

export function WorkflowNodeCard({ type, data, selected }: NodeProps) {
  const nodeType = type as WorkflowNodeType;
  const d = data as WorkflowNodeData & { goal?: string; allowedOrigins?: string };
  return (
    <div
      className={`min-w-48 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-sm ${selected ? "ring-2 ring-ring" : ""}`}
    >
      <Handle type="target" position={Position.Left} className="!bg-muted-foreground" />
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {typeLabel[nodeType] ?? nodeType}
      </div>
      <div className="mt-1 text-sm font-medium">{d.label || typeLabel[nodeType]}</div>
      {"goal" in d && d.goal ? (
        <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{d.goal}</div>
      ) : null}
      <Handle type="source" position={Position.Right} className="!bg-muted-foreground" />
    </div>
  );
}
