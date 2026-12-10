"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { WorkflowNodeData, WorkflowNodeType } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";
import { NodeIcon, nodeLabel } from "@/components/node-icon";

function subtitleFor(type: WorkflowNodeType, data: WorkflowNodeData): string {
  const d = data as WorkflowNodeData & { goal?: string; allowedOrigins?: string; triggerKind?: string };
  switch (type) {
    case "trigger":
      return d.triggerKind === "schedule" ? "Runs on a schedule" : "Started manually";
    case "input":
      return "Collects values for the run";
    case "browser-task":
      return d.allowedOrigins?.trim() ? d.allowedOrigins : "No origins set";
    case "file":
      return "File attachment";
    case "process-file":
    case "llm-step":
    case "condition":
    case "loop":
    case "human-approval":
    case "output":
      return d.goal?.trim() ? d.goal : "No goal set yet";
  }
}

const statusStyles: Record<string, { ring: string; badge: string; dot: string; label: string }> = {
  queued: { ring: "", badge: "bg-slate-100 text-slate-600", dot: "bg-slate-400", label: "Queued" },
  running: { ring: "ring-2 ring-amber-300/60 border-amber-300", badge: "bg-amber-50 text-amber-700", dot: "bg-amber-500 animate-pulse", label: "Running" },
  succeeded: { ring: "ring-2 ring-emerald-300/60 border-emerald-300", badge: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500", label: "Succeeded" },
  failed: { ring: "ring-2 ring-red-300/60 border-red-300", badge: "bg-red-50 text-red-700", dot: "bg-red-500", label: "Failed" },
};

export function WorkflowNodeCard({ type, data, selected }: NodeProps) {
  const nodeType = type as WorkflowNodeType;
  const d = data as WorkflowNodeData & { goal?: string; allowedOrigins?: string; runStatus?: string };
  const isTrigger = nodeType === "trigger";
  const runStatus = typeof d.runStatus === "string" ? d.runStatus : undefined;
  const status = runStatus ? statusStyles[runStatus] : undefined;

  return (
    <div
      className={cn(
        "w-64 rounded-lg border border-border/80 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.06)] transition-shadow",
        selected ? "border-blue-400 ring-2 ring-blue-400/20" : "",
        !selected && status?.ring,
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!left-[-5px] !size-2.5 !rounded-full !border-2 !border-white !bg-slate-400"
      />
      <div className="flex items-start gap-2.5 px-3.5 py-3">
        <NodeIcon type={nodeType} className="size-4" chipClassName="size-7 rounded-md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold leading-tight text-foreground">
              {d.label || nodeLabel(nodeType)}
            </p>
            {status ? (
              <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium", status.badge)}>
                <span className={cn("size-1.5 rounded-full", status.dot)} />
                {status.label}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
            {subtitleFor(nodeType, d)}
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between px-3.5 pb-2.5 text-[11px] font-medium text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-slate-400" />
          Input
        </span>
        <span className="flex items-center gap-1.5">
          {isTrigger ? "Trigger" : "Output"}
          <span className="size-1.5 rounded-full bg-blue-500" />
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!right-[-5px] !size-2.5 !rounded-full !border-2 !border-white !bg-blue-500"
      />
    </div>
  );
}
