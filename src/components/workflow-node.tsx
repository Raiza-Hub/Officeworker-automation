"use client";

import { useQuery } from "convex/react";
import { Check, Clock3, MoreVertical, Paperclip, Play, Radio, X, type LucideIcon } from "lucide-react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { NodeIcon, nodeLabel } from "@/components/node-icon";
import { FileTypeIcon } from "@/components/file-type-icon";
import { useOpenFilePreview } from "@/components/file-preview/file-preview-context";
import type { WorkflowNodeData, WorkflowNodeType } from "@/lib/workflow-graph";
import { formatBytes } from "@/lib/file-caps";
import { cn } from "@/lib/utils";

type NodeDataWithPreview = WorkflowNodeData & {
  goal?: string;
  allowedOrigins?: string;
  triggerKind?: string;
  chatAttachmentKey?: string;
  chatAttachmentImported?: boolean;
  chatAttachmentImportStatus?: "pending" | "failed";
  chatAttachmentImportError?: string;
  runStatus?: string;
  workflowId?: string;
};

const statusStyles: Record<string, { ring: string; badge: string; dot: string; label: string }> = {
  queued: { ring: "", badge: "bg-white/10 text-slate-300", dot: "bg-slate-400", label: "Queued" },
  running: { ring: "ring-2 ring-amber-400/20 border-amber-400/60", badge: "bg-amber-400/15 text-amber-300", dot: "bg-amber-400 animate-pulse", label: "Running" },
  awaiting_approval: { ring: "ring-2 ring-violet-400/20 border-violet-400/60", badge: "bg-violet-400/15 text-violet-300", dot: "bg-violet-400 animate-pulse", label: "Needs approval" },
  succeeded: { ring: "ring-2 ring-emerald-400/20 border-emerald-400/60", badge: "bg-emerald-400/15 text-emerald-300", dot: "bg-emerald-400", label: "Succeeded" },
  failed: { ring: "ring-2 ring-red-400/20 border-red-400/60", badge: "bg-red-400/15 text-red-300", dot: "bg-red-400", label: "Failed" },
  rejected: { ring: "ring-2 ring-rose-400/20 border-rose-400/60", badge: "bg-rose-400/15 text-rose-300", dot: "bg-rose-400", label: "Rejected" },
  skipped: { ring: "border-white/10 opacity-60", badge: "bg-white/10 text-slate-400", dot: "bg-slate-500", label: "Skipped" },
};

const handleClass = "!size-2.5 !rounded-full !border-2 !border-[#141414]";

function previewFor(type: WorkflowNodeType, data: NodeDataWithPreview): string {
  if (data.goal?.trim()) return data.goal.trim();

  switch (type) {
    case "browser-task":
      return "Describe what to do in the browser";
    case "process-file":
      return "Describe how to process the file";
    case "llm-step":
      return "Describe what to analyze or write";
    case "condition":
      return "Describe the condition for this branch";
    case "loop":
      return "Describe what to repeat for each item";
    case "human-approval":
      return "Describe what needs review";
    case "output":
      return "Describe the result to return";
    default:
      return "";
  }
}

function FieldChips({ fields }: { fields: WorkflowNodeData["inputs"] }) {
  if (fields.length === 0) {
    return <p className="text-xs text-slate-400">No fields configured</p>;
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {fields.slice(0, 3).map((field) => (
        <span
          key={field.id}
          className="inline-flex max-w-full items-center gap-1.5 rounded-sm border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium leading-tight text-slate-200"
          title={field.label || field.type}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-slate-500" />
          <span className="truncate">{field.label || field.type}</span>
        </span>
      ))}
      {fields.length > 3 ? (
        <span className="rounded-sm border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-400">
          +{fields.length - 3}
        </span>
      ) : null}
    </div>
  );
}

function FileNodeCardFile({ workflowId, nodeId, data }: {
  workflowId: string;
  nodeId: string;
  data: NodeDataWithPreview;
}) {
  const fileRecord = useQuery(api.files.listForNode, {
    workflowId: workflowId as Id<"workflows">,
    nodeId,
  });
  const openPreview = useOpenFilePreview();

  if (fileRecord === undefined) {
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-sm border border-white/10 bg-white/5 px-2.5 py-2" aria-hidden="true">
        <span className="size-[22px] animate-pulse rounded bg-white/10" />
        <span className="h-3.5 w-28 animate-pulse rounded bg-white/10" />
      </div>
    );
  }

  if (fileRecord === null) {
    const chatFileState = data.chatAttachmentKey
      ? data.chatAttachmentImported
        ? "Imported chat file is missing · open node to retry"
        : data.chatAttachmentImportStatus === "failed"
          ? "File import failed · open node to retry"
          : data.chatAttachmentImportStatus === "pending"
            ? "Adding file from chat…"
            : "Chat file ready to import"
      : "No file attached yet";
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-sm border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-slate-300">
        <Paperclip className="size-3.5 shrink-0" />
        <span>{chatFileState}</span>
      </div>
    );
  }

  const { latest } = fileRecord;
  const pending = latest.status !== "uploaded";
  const clickable = !pending && Boolean(openPreview);
  const open = () =>
    openPreview?.({ fileId: fileRecord.fileId, name: fileRecord.name, mimeType: latest.mimeType });

  return (
    <div
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? open : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                open();
              }
            }
          : undefined
      }
      aria-label={clickable ? `Preview ${fileRecord.name}` : undefined}
      title={clickable ? `Preview ${fileRecord.name}` : undefined}
      className={cn(
        "flex min-h-9 items-center gap-2 rounded-sm border border-white/10 bg-white/5 px-2.5 py-2 transition-colors",
        clickable &&
          "cursor-pointer hover:border-white/25 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4388e8]/50",
      )}
    >
      <FileTypeIcon fileName={fileRecord.name} mimeType={latest.mimeType} size={22} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium leading-4 text-slate-200">
          {fileRecord.name}
        </span>
        <span className="mt-1 flex items-center gap-1 text-[10px] leading-none text-slate-400">
          <span className="tabular-nums">v{latest.version}</span>
          <span className="text-white/15">·</span>
          <span>{pending ? "Uploading…" : formatBytes(latest.size)}</span>
        </span>
      </span>
    </div>
  );
}

function NodePreview({
  type,
  data,
  nodeId,
}: {
  type: WorkflowNodeType;
  data: NodeDataWithPreview;
  nodeId: string;
}) {
  const fields = data.inputs ?? [];
  const origins = data.allowedOrigins
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];
  const goal = previewFor(type, data);

  if (type === "trigger") {
    const isScheduled = data.triggerKind === "schedule";
    const Icon: LucideIcon = isScheduled ? Clock3 : Play;
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-sm border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-slate-200">
        <Icon className="size-3.5 shrink-0 text-slate-400" />
        <span>{isScheduled ? "Runs on a schedule" : "Starts when you run it"}</span>
      </div>
    );
  }

  if (type === "input") {
    return <FieldChips fields={fields} />;
  }

  if (type === "file") {
    if (data.workflowId) {
      return <FileNodeCardFile workflowId={data.workflowId} nodeId={nodeId} data={data} />;
    }
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-sm border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-slate-300">
        <Paperclip className="size-3.5 shrink-0" />
        <span>No file attached yet</span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {type === "browser-task" && origins.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {origins.slice(0, 2).map((origin) => (
            <span
              key={origin}
              className="inline-flex max-w-full items-center gap-1 rounded-sm bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-300"
              title={origin}
            >
              <Radio className="size-3 shrink-0" />
              <span className="truncate">{origin}</span>
            </span>
          ))}
          {origins.length > 2 ? (
            <span className="rounded-sm bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-400">+{origins.length - 2}</span>
          ) : null}
        </div>
      ) : null}
      <div className="rounded-sm border border-white/10 bg-white/5 px-2.5 py-2">
        <p className={cn("line-clamp-2 text-xs leading-[1.45]", data.goal?.trim() ? "text-slate-200" : "text-slate-400")}>
          {goal}
        </p>
      </div>
      {type === "browser-task" && fields.length > 0 ? <FieldChips fields={fields} /> : null}
      {type === "condition" ? (
        <div className="space-y-1.5 pt-0.5">
          <div className="relative flex items-center justify-between rounded-sm border border-emerald-500/20 bg-emerald-500/[0.06] px-2.5 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
              <Check className="size-3 shrink-0" />
              True
            </span>
            <span className="text-[10px] text-emerald-300/70">Then</span>
            <Handle
              type="source"
              id="true"
              position={Position.Right}
              className={cn(handleClass, "!-right-3 !bg-emerald-400")}
            />
          </div>
          <div className="relative flex items-center justify-between rounded-sm border border-rose-500/20 bg-rose-500/[0.06] px-2.5 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-300">
              <X className="size-3 shrink-0" />
              False
            </span>
            <span className="text-[10px] text-rose-300/70">Else</span>
            <Handle
              type="source"
              id="false"
              position={Position.Right}
              className={cn(handleClass, "!-right-3 !bg-rose-400")}
            />
          </div>
        </div>
      ) : type === "loop" ? (
        <div className="flex gap-1.5 text-[9px] font-semibold uppercase tracking-[0.06em]">
          <span className="rounded-[3px] bg-blue-400/10 px-1.5 py-0.5 text-blue-300">Each item</span>
          <span className="rounded-[3px] bg-white/10 px-1.5 py-0.5 text-slate-300">Done</span>
        </div>
      ) : null}
    </div>
  );
}

export function WorkflowNodeCard({ id, type, data, selected }: NodeProps) {
  const nodeType = type as WorkflowNodeType;
  const nodeData = data as NodeDataWithPreview;
  const runStatus = typeof nodeData.runStatus === "string" ? nodeData.runStatus : undefined;
  const status = runStatus ? statusStyles[runStatus] : undefined;
  const inputCount = (nodeType === "input" || nodeType === "browser-task")
    ? (nodeData.inputs?.length ?? 0)
    : 0;

  return (
    <div
      className={cn(
        "relative w-[18.5rem] rounded-md border border-white/10 bg-[#141414] text-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.5),0_12px_28px_-6px_rgba(0,0,0,0.55)] transition-[border-color,box-shadow] duration-150",
        selected ? "border-[#4388e8] ring-2 ring-[#4388e8]/25" : "hover:border-white/25",
        !selected && status?.ring,
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={cn(handleClass, "!left-[-5px] !bg-slate-400")}
      />

      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <NodeIcon type={nodeType} variant="bare" className="size-4 text-slate-100" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate text-[13px] font-semibold leading-5 text-slate-100">
              {nodeData.label || nodeLabel(nodeType)}
            </p>
            {status ? (
              <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.06em] leading-none", status.badge)}>
                <span className={cn("size-1.5 rounded-full", status.dot)} />
                {status.label}
              </span>
            ) : null}
          </div>
        </div>
        <MoreVertical aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
      </div>

      <div className="px-3 pb-2.5">
        <NodePreview type={nodeType} data={nodeData} nodeId={id} />
      </div>

      <div className="flex min-h-8 items-center justify-between border-t border-white/5 px-3 text-[10px] font-medium text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="size-3" />
          {status ? `Latest run · ${status.label}` : "No runs yet"}
        </span>
        {inputCount > 0 ? <span>{inputCount} {inputCount === 1 ? "field" : "fields"}</span> : null}
      </div>

      {nodeType === "condition" ? null : nodeType === "loop" ? (
        <>
          <Handle type="source" id="body" position={Position.Right} style={{ top: "38%" }} className={cn(handleClass, "!bg-blue-500")} />
          <Handle type="source" id="done" position={Position.Right} style={{ top: "68%" }} className={cn(handleClass, "!bg-slate-400")} />
          <div className="pointer-events-none absolute right-3 top-[34%] text-[9px] font-semibold uppercase tracking-[0.06em] text-blue-300">body</div>
          <div className="pointer-events-none absolute right-3 top-[64%] text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">done</div>
        </>
      ) : (
        <Handle type="source" position={Position.Right} className={cn(handleClass, "!bg-blue-500")} />
      )}
    </div>
  );
}
