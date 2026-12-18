"use client";

import { useQuery } from "convex/react";
import {
  AlertTriangle,
  Check,
  Clock3,
  Loader2,
  Minus,
  Paperclip,
  Play,
  Radio,
  Repeat,
  X,
  type LucideIcon,
} from "lucide-react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { NodeIcon, nodeLabel } from "@/components/node-icon";
import { FileTypeIcon } from "@/components/file-type-icon";
import { useOpenFilePreview } from "@/components/file-preview/file-preview-context";
import { parseAllowedOrigins } from "@/lib/browser-task";
import { formatBytes } from "@/lib/file-caps";
import { cn } from "@/lib/utils";
import { isGoalBearingType, type CustomInput, type WorkflowNodeData, type WorkflowNodeType } from "@/lib/workflow-graph";

type NodeDataWithPreview = WorkflowNodeData & {
  inputs?: CustomInput[];
  goal?: string;
  allowedOrigins?: string;
  triggerKind?: string;
  chatAttachmentKey?: string;
  chatAttachmentImported?: boolean;
  chatAttachmentImportStatus?: "pending" | "failed";
  chatAttachmentImportError?: string;
  runStatus?: string;
  runStatusLoading?: boolean;
  workflowId?: string;
};

type StatusBadgeConfig = {
  pillClass: string;
  kind: "queued" | "running" | "approval" | "done" | "failed" | "skipped";
  label: string;
};

const statusConfig: Record<string, StatusBadgeConfig> = {
  queued: {
    pillClass: "bg-white/[0.06] text-zinc-300",
    kind: "queued",
    label: "Queued",
  },
  running: {
    pillClass: "bg-amber-500/15 text-amber-300",
    kind: "running",
    label: "Running",
  },
  awaiting_approval: {
    pillClass: "bg-violet-500/15 text-violet-300",
    kind: "approval",
    label: "Approval",
  },
  succeeded: {
    pillClass: "bg-emerald-500/15 text-emerald-300",
    kind: "done",
    label: "Done",
  },
  failed: {
    pillClass: "bg-red-500/15 text-red-300",
    kind: "failed",
    label: "Failed",
  },
  rejected: {
    pillClass: "bg-red-500/15 text-red-300",
    kind: "failed",
    label: "Rejected",
  },
  skipped: {
    pillClass: "bg-amber-500/15 text-amber-300",
    kind: "skipped",
    label: "Skipped",
  },
};

const handleBase = "!size-2.5 !rounded-full !border-0";

function emptyGoalHint(type: WorkflowNodeType): string {
  switch (type) {
    case "browser-task":
      return "Describe what to do in the browser";
    case "process-file":
      return "Describe how to process the file";
    case "llm-step":
      return "Describe what to analyze or write";
    case "condition":
      return "Describe the condition to evaluate";
    case "loop":
      return "Describe what to repeat per item";
    case "human-approval":
      return "Describe what needs human review";
    case "output":
      return "Run the workflow to inspect results";
    default:
      return "";
  }
}

function getMissingFieldWarnings(
  type: WorkflowNodeType,
  data: NodeDataWithPreview,
  fileMissing: boolean,
): string[] {
  const warnings: string[] = [];
  const inputs = data.inputs ?? [];

  if (type === "input") {
    if (inputs.length === 0) {
      warnings.push("No fields");
    } else {
      const empty = inputs.filter((i) => String(i.value ?? "").trim() === "");
      if (empty.length === 1) {
        warnings.push(`Empty: ${empty[0].label?.trim() || "field"}`);
      } else if (empty.length > 1) {
        warnings.push(`${empty.length} empty`);
      }
    }
  }

  if (type === "browser-task") {
    const empty = inputs.filter((i) => String(i.value ?? "").trim() === "");
    if (empty.length === 1) {
      warnings.push(`Empty: ${empty[0].label?.trim() || "field"}`);
    } else if (empty.length > 1) {
      warnings.push(`${empty.length} empty`);
    }

    const hasSecret = inputs.some((i) => i.type === "secret" && String(i.value ?? "").trim() !== "");
    if (hasSecret && parseAllowedOrigins(String(data.allowedOrigins ?? "")).length === 0) {
      warnings.push("Needs origin");
    }
  }

  if (isGoalBearingType(type) && !data.goal?.trim()) {
    warnings.push("No instructions");
  }

  if (type === "file") {
    if (data.chatAttachmentKey && data.chatAttachmentImportStatus === "failed") {
      warnings.push("Import failed");
    } else if (data.chatAttachmentKey && data.chatAttachmentImported === true && fileMissing) {
      warnings.push("File missing");
    } else if (!data.chatAttachmentKey && fileMissing) {
      warnings.push("No file");
    }
  }

  return warnings;
}

function BadgeSkeleton() {
  return (
    <span
      className="inline-flex h-[20px] w-24 animate-pulse rounded bg-white/10 motion-reduce:animate-none"
      aria-hidden="true"
    />
  );
}

function StatusPill({ status }: { status: StatusBadgeConfig }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight",
        status.pillClass,
      )}
    >
      {status.kind === "done" ? (
        <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-[#0c0c0e]">
          <Check className="size-2.5" strokeWidth={3} />
        </span>
      ) : status.kind === "failed" ? (
        <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-red-500 text-[#0c0c0e]">
          <X className="size-2.5" strokeWidth={3} />
        </span>
      ) : status.kind === "skipped" ? (
        <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[#0c0c0e]">
          <Minus className="size-2.5" strokeWidth={3} />
        </span>
      ) : status.kind === "running" ? (
        <Loader2 className="size-3 shrink-0 animate-spin" strokeWidth={2.25} />
      ) : (
        <Clock3 className="size-3 shrink-0" strokeWidth={2.25} />
      )}
      <span>{status.label}</span>
    </span>
  );
}

function InputFieldPills({ fields }: { fields: CustomInput[] }) {
  if (fields.length === 0) {
    return (
      <div className="rounded bg-[#111216] px-3 py-2.5 text-[12px] text-zinc-500">
        No fields configured yet
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {fields.slice(0, 4).map((field) => {
        const isEmpty = String(field.value ?? "").trim() === "";
        return (
          <span
            key={field.id}
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 rounded-[3px] px-2.5 py-1 text-[11.5px] font-medium leading-tight",
              isEmpty ? "bg-amber-500/12 text-amber-200" : "bg-[#23252D] text-zinc-200",
            )}
            title={field.label || field.type}
          >
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isEmpty ? "bg-amber-400" : "bg-emerald-400",
              )}
            />
            <span className="truncate">{field.label || field.type}</span>
          </span>
        );
      })}
      {fields.length > 4 ? (
        <span className="rounded-[3px] bg-[#23252D] px-2 py-1 text-[11.5px] font-medium text-zinc-400">
          +{fields.length - 4}
        </span>
      ) : null}
    </div>
  );
}

function FileAttachmentBody({
  workflowId,
  nodeId,
  data,
}: {
  workflowId?: string;
  nodeId: string;
  data: NodeDataWithPreview;
}) {
  const fileRecord = useQuery(
    api.files.listForNode,
    workflowId ? { workflowId: workflowId as Id<"workflows">, nodeId } : "skip",
  );
  const openPreview = useOpenFilePreview();

  if (workflowId && fileRecord === undefined) {
    return (
      <div className="flex min-h-10 items-center gap-2.5 rounded bg-[#111216] px-3 py-2.5" aria-hidden="true">
        <span className="size-5 animate-pulse rounded bg-white/10" />
        <span className="h-3.5 w-28 animate-pulse rounded bg-white/10" />
      </div>
    );
  }

  if (!fileRecord) {
    const stateLabel = data.chatAttachmentKey
      ? data.chatAttachmentImported
        ? "Imported chat file missing · open node to retry"
        : data.chatAttachmentImportStatus === "failed"
          ? "File import failed · open node to retry"
          : data.chatAttachmentImportStatus === "pending"
            ? "Importing file from chat…"
            : "Chat file ready to import"
      : "Drop or upload a file in inspector";
    return (
      <div className="flex min-h-10 items-center gap-2 rounded bg-[#111216] px-3 py-2.5 text-[12px] text-zinc-400">
        <Paperclip className="size-3.5 shrink-0 text-zinc-500" />
        <span className="truncate">{stateLabel}</span>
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
        "flex min-h-10 items-center gap-2.5 rounded bg-[#111216] px-3 py-2.5 transition-colors",
        clickable &&
          "cursor-pointer hover:bg-[#1b1c22] focus-visible:outline-none focus-visible:bg-[#1b1c22]",
      )}
    >
      <FileTypeIcon fileName={fileRecord.name} mimeType={latest.mimeType} size={24} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium leading-4 text-zinc-200">
          {fileRecord.name}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-[11px] leading-none text-zinc-400">
          <span className="tabular-nums">v{latest.version}</span>
          <span className="text-zinc-600">·</span>
          <span>{pending ? "Uploading…" : formatBytes(latest.size)}</span>
        </span>
      </span>
    </div>
  );
}

function NodeBody({
  type,
  data,
  nodeId,
}: {
  type: WorkflowNodeType;
  data: NodeDataWithPreview;
  nodeId: string;
}) {
  const fields = data.inputs ?? [];
  const origins =
    data.allowedOrigins
      ?.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean) ?? [];
  const hasGoal = Boolean(data.goal?.trim());
  const goalText = hasGoal ? data.goal!.trim() : emptyGoalHint(type);

  if (type === "trigger") {
    const isScheduled = data.triggerKind === "schedule";
    const Icon: LucideIcon = isScheduled ? Clock3 : Play;
    return (
      <div className="flex items-center gap-2 rounded bg-[#111216] px-3 py-2.5 text-[12px] text-zinc-300">
        <Icon className="size-3.5 shrink-0 text-amber-400" />
        <span>{isScheduled ? "Runs on a schedule" : "Starts manually on run"}</span>
      </div>
    );
  }

  if (type === "input") {
    return <InputFieldPills fields={fields} />;
  }

  if (type === "file") {
    return <FileAttachmentBody workflowId={data.workflowId} nodeId={nodeId} data={data} />;
  }

  return (
    <div className="space-y-2">
      {type === "browser-task" && origins.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {origins.slice(0, 2).map((origin) => (
            <span
              key={origin}
              className="inline-flex max-w-full items-center gap-1 rounded-[3px] bg-[#23252D] px-2 py-1 text-[11px] font-medium text-zinc-300"
              title={origin}
            >
              <Radio className="size-3 shrink-0 text-sky-400" />
              <span className="truncate">{origin}</span>
            </span>
          ))}
          {origins.length > 2 ? (
            <span className="rounded-[3px] bg-[#23252D] px-2 py-1 text-[11px] font-medium text-zinc-400">
              +{origins.length - 2}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="rounded bg-[#111216] px-3 py-2.5">
        <p className={cn("line-clamp-2 text-[12.5px] leading-[1.45]", hasGoal ? "text-zinc-200" : "text-zinc-500")}>
          {goalText}
        </p>
      </div>

      {type === "browser-task" && fields.length > 0 ? <InputFieldPills fields={fields} /> : null}

      {type === "condition" ? (
        <div className="space-y-1.5 pt-0.5">
          <div className="relative flex items-center justify-between rounded bg-emerald-500/[0.1] px-3 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-300">
              <Check className="size-3 shrink-0" strokeWidth={2.5} />
              True
            </span>
            <span className="text-[11px] font-medium text-emerald-300/70">Then</span>
            <Handle
              type="source"
              id="true"
              position={Position.Right}
              className={cn(handleBase, "!-right-3.5 !bg-emerald-400")}
            />
          </div>
          <div className="relative flex items-center justify-between rounded bg-red-500/[0.1] px-3 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-red-300">
              <X className="size-3 shrink-0" strokeWidth={2.5} />
              False
            </span>
            <span className="text-[11px] font-medium text-red-300/70">Else</span>
            <Handle
              type="source"
              id="false"
              position={Position.Right}
              className={cn(handleBase, "!-right-3.5 !bg-red-400")}
            />
          </div>
        </div>
      ) : type === "loop" ? (
        <div className="space-y-1.5 pt-0.5">
          <div className="relative flex items-center justify-between rounded bg-sky-500/[0.1] px-3 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-sky-300">
              <Repeat className="size-3 shrink-0" />
              Each item
            </span>
            <span className="text-[11px] font-medium text-sky-300/70">Body</span>
            <Handle
              type="source"
              id="body"
              position={Position.Right}
              className={cn(handleBase, "!-right-3.5 !bg-sky-400")}
            />
          </div>
          <div className="relative flex items-center justify-between rounded bg-white/[0.05] px-3 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-300">
              <Check className="size-3 shrink-0 text-zinc-400" strokeWidth={2.5} />
              Done
            </span>
            <span className="text-[11px] font-medium text-zinc-500">After</span>
            <Handle
              type="source"
              id="done"
              position={Position.Right}
              className={cn(handleBase, "!-right-3.5 !bg-zinc-400")}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function WorkflowNodeCard({ id, type, data, selected }: NodeProps) {
  const nodeType = type as WorkflowNodeType;
  const nodeData = data as NodeDataWithPreview;
  const runStatus = typeof nodeData.runStatus === "string" ? nodeData.runStatus : undefined;
  const status = runStatus ? statusConfig[runStatus] : undefined;

  const fileRecord = useQuery(
    api.files.listForNode,
    nodeType === "file" && nodeData.workflowId
      ? { workflowId: nodeData.workflowId as Id<"workflows">, nodeId: id }
      : "skip",
  );
  const fileLoading = nodeType === "file" && Boolean(nodeData.workflowId) && fileRecord === undefined;
  const fileMissing = nodeType === "file" ? (nodeData.workflowId ? fileRecord === null : true) : false;
  const warnings = getMissingFieldWarnings(nodeType, nodeData, fileMissing);
  const statusOrWarningsLoading = Boolean(nodeData.runStatusLoading) || fileLoading;

  return (
    <div
      className={cn(
        "relative w-[18.75rem] overflow-visible rounded-lg text-zinc-100 transition-[background-color,box-shadow] duration-150",
        selected
          ? "bg-[#1F212A] shadow-[0_18px_40px_-10px_rgba(0,0,0,0.85),0_0_24px_-6px_rgba(67,136,232,0.32)]"
          : "bg-[#17181D] shadow-[0_12px_28px_-10px_rgba(0,0,0,0.75)] hover:bg-[#1B1D23]",
      )}
    >
      {nodeType !== "trigger" ? (
        <Handle
          type="target"
          position={Position.Left}
          className={cn(handleBase, "!-left-[5px] !bg-zinc-400")}
        />
      ) : null}

      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <NodeIcon type={nodeType} variant="panel" className="size-3.5" chipClassName="size-7 rounded-md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold leading-4 tracking-[-0.01em] text-zinc-100">
            {nodeData.label || nodeLabel(nodeType)}
          </p>
          <p className="mt-1 text-[11px] font-medium leading-none text-zinc-400">
            {nodeLabel(nodeType)}
          </p>
        </div>
      </div>

      <div className="px-3.5 pb-3">
        <NodeBody type={nodeType} data={nodeData} nodeId={id} />

        {warnings.length > 0 || status || statusOrWarningsLoading ? (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            {warnings.length > 0 ? (
              <span className="inline-flex min-w-0 items-center gap-1.5 rounded bg-amber-500/[0.12] px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <AlertTriangle className="size-3 shrink-0 text-amber-400" />
                <span className="truncate">{warnings[0]}</span>
              </span>
            ) : statusOrWarningsLoading ? (
              <BadgeSkeleton />
            ) : (
              <span />
            )}
            {status ? (
              <StatusPill status={status} />
            ) : statusOrWarningsLoading ? (
              <BadgeSkeleton />
            ) : null}
          </div>
        ) : null}
      </div>

      {nodeType === "condition" || nodeType === "loop" ? null : (
        <Handle
          type="source"
          position={Position.Right}
          className={cn(handleBase, "!-right-[5px] !bg-[#4388E8]")}
        />
      )}
    </div>
  );
}
