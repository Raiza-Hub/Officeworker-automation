"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { ChevronDown, CloudUpload, Eye, History, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { FileTypeIcon } from "@/components/file-type-icon";
import { formatBytes, MAX_FILE_BYTES } from "@/lib/file-caps";
import { cn } from "@/lib/utils";
import type { PreviewTarget } from "@/components/file-preview/types";

// File node attachment table: upload dropzone when empty; once a file exists,
// a current-version row plus an expandable version-history table (aligned
// Version / Size / Updated columns). Presentation lives in FileAttachmentsTable
// so /dev-file-panel-preview can exercise every state without Convex auth.

export type AttachmentVersion = {
  versionId: string;
  version: number;
  size: number;
  mimeType: string;
  status: "pending" | "uploaded";
  createdAt: number;
};

const MAX_UPLOAD_MB = Math.round(MAX_FILE_BYTES / 1024 / 1024);

function formatVersionDate(ts: number) {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function RevisionDot({ isCurrent, isPending }: { isCurrent: boolean; isPending: boolean }) {
  if (isPending) {
    return (
      <span
        aria-hidden="true"
        className="relative z-10 flex size-3.5 shrink-0 items-center justify-center"
      >
        <span className="size-2 rounded-full bg-amber-400 ring-4 ring-amber-400/15 animate-pulse motion-reduce:animate-none" />
      </span>
    );
  }
  if (isCurrent) {
    return (
      <span
        aria-hidden="true"
        className="relative z-10 flex size-3.5 shrink-0 items-center justify-center"
      >
        <span className="size-2 rounded-full bg-emerald-400 ring-4 ring-emerald-400/15" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="relative z-10 flex size-3.5 shrink-0 items-center justify-center"
    >
      <span className="size-1.5 rounded-full border border-white/30 bg-[#18181b] transition-colors duration-150 group-hover/row:border-[#4F86FF] group-hover/row:bg-[#4F86FF]/20" />
    </span>
  );
}

export function FileAttachmentsTable({
  fileName,
  latest,
  versions,
  loading = false,
  busy = false,
  deleting = false,
  dragging = false,
  error = null,
  defaultHistoryOpen = false,
  onPickFile,
  onDragEnter,
  onDragOver,
  onDragLeave,
  onDrop,
  onPreview,
  onPreviewVersion,
  onRemove,
}: {
  fileName: string;
  latest: AttachmentVersion | null;
  versions: AttachmentVersion[];
  loading?: boolean;
  busy?: boolean;
  deleting?: boolean;
  dragging?: boolean;
  error?: string | null;
  defaultHistoryOpen?: boolean;
  onPickFile?: () => void;
  onDragEnter?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onPreview?: () => void;
  onPreviewVersion?: (version: AttachmentVersion) => void;
  onRemove?: () => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(defaultHistoryOpen);
  const hasFile = latest !== null;
  const history = [...versions].sort((a, b) => b.version - a.version);

  return (
    <div className="flex flex-col gap-1.5">
      {loading ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading file attachment"
          className="flex w-full items-center gap-2.5 rounded-lg border border-white/[0.07] bg-[#18181b] px-2.5 py-2.5"
        >
          <div className="size-8 shrink-0 animate-pulse rounded-md bg-white/[0.07] motion-reduce:animate-none" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="h-3 w-3/4 animate-pulse rounded bg-white/[0.08] motion-reduce:animate-none" />
            <div className="h-2.5 w-2/5 animate-pulse rounded bg-white/[0.05] motion-reduce:animate-none" />
          </div>
        </div>
      ) : !hasFile ? (
        <button
          type="button"
          onClick={onPickFile}
          disabled={busy}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={cn(
            "group relative flex w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-dashed px-4 py-5 text-center transition-[border-color,background-color,transform] duration-150 active:scale-[0.995] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/60 disabled:cursor-wait",
            dragging
              ? "border-[#4F86FF] bg-[#155EEF]/[0.10]"
              : "border-white/[0.14] bg-[#18181b] hover:border-[#4F86FF]/60 hover:bg-[#1e1e23]",
          )}
        >
          <span
            className={cn(
              "flex size-9 items-center justify-center rounded-lg border transition-[border-color,background-color,transform] duration-150 motion-reduce:transition-none",
              dragging
                ? "-translate-y-0.5 border-[#4F86FF]/50 bg-[#155EEF]/15"
                : "border-white/[0.09] bg-[#242429] group-hover:border-[#4F86FF]/35 group-hover:bg-[#27272e]",
            )}
          >
            <CloudUpload
              className={cn(
                "size-4 text-[#4F86FF] transition-transform duration-150 motion-reduce:transition-none",
                busy && "animate-pulse motion-reduce:animate-none",
              )}
              strokeWidth={1.75}
            />
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-[12px] font-medium text-foreground/95">
              {busy ? "Uploading file…" : dragging ? "Drop to attach" : (
                <>
                  Drop a file here, or{" "}
                  <span className="text-[#4F86FF] underline decoration-[#4F86FF]/40 underline-offset-2 group-hover:decoration-[#4F86FF]">
                    browse
                  </span>
                </>
              )}
            </span>
            <span className="text-[11px] text-[#8e8e98]">
              {busy ? (
                "Transferring to workspace"
              ) : (
                <>
                  Max <span className="font-mono text-[10.5px] tabular-nums">{MAX_UPLOAD_MB} MB</span>
                </>
              )}
            </span>
          </div>
          {busy ? (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-white/[0.06]"
            >
              <span className="block h-full w-1/2 animate-pulse bg-[#4F86FF] motion-reduce:animate-none" />
            </span>
          ) : null}
        </button>
      ) : (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#1c1c21] pr-1.5 transition-[border-color,background-color,opacity] duration-150",
            latest.status === "uploaded" && !deleting && "hover:border-white/[0.16] hover:bg-[#232329]",
            (latest.status !== "uploaded" || deleting) && "opacity-70",
          )}
        >
          <button
            type="button"
            disabled={latest.status !== "uploaded" || deleting}
            onClick={() => onPreview?.()}
            aria-label={`Preview ${fileName}`}
            className={cn(
              "flex min-w-0 flex-1 items-start gap-2.5 rounded-l-lg py-2.5 pl-3 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#155EEF]/60",
              latest.status === "uploaded" && !deleting ? "cursor-pointer" : "cursor-default",
            )}
          >
            <span className="mt-0.5 shrink-0">
              <FileTypeIcon fileName={fileName} mimeType={latest.mimeType} size={32} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-medium leading-snug text-foreground">
                {fileName}
              </span>
              <span className="mt-1.5 flex items-center gap-2">
                <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none tabular-nums text-foreground/85">
                  v{latest.version}
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-[#8e8e98]">
                  {formatBytes(latest.size)}
                </span>
                {latest.status !== "uploaded" ? (
                  <span className="text-[10.5px] font-medium text-amber-300/90">Uploading…</span>
                ) : null}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onRemove?.()}
            disabled={deleting || busy}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-[#8e8e98] transition-[background-color,color,transform] duration-100 hover:bg-red-500/10 hover:text-red-400 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50 disabled:opacity-50"
            aria-label="Delete file"
            title="Delete file"
          >
            <Trash2 className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {hasFile && versions.length > 1 ? (
        <div className="mt-0.5">
          <button
            type="button"
            onClick={() => setHistoryOpen((open) => !open)}
            aria-expanded={historyOpen}
            className="group flex w-full items-center gap-1.5 rounded-md px-1 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50"
          >
            <History className="size-3 text-[#4F86FF]" strokeWidth={1.75} />
            <span>Version history</span>
            <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-muted-foreground transition-colors group-hover:text-foreground/80">
              {versions.length}
            </span>
            <ChevronDown
              className={cn(
                "ml-auto size-3 transition-transform duration-150 motion-reduce:transition-none",
                historyOpen && "rotate-180",
              )}
              strokeWidth={1.75}
            />
          </button>
          <div
            className="grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"
            style={{ gridTemplateRows: historyOpen ? "1fr" : "0fr" }}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                role="list"
                aria-label="File version history"
                className="relative mt-1 overflow-hidden rounded-lg border border-white/[0.07] bg-[#18181b] py-1"
              >
                {history.map((v, index) => {
                  const isCurrent = v.versionId === latest.versionId;
                  const isPending = v.status === "pending";
                  const viewable = v.status === "uploaded" && !isCurrent && !deleting;
                  const isFirst = index === 0;
                  const isLast = index === history.length - 1;
                  return (
                    <button
                      key={v.versionId}
                      type="button"
                      role="listitem"
                      disabled={!viewable}
                      onClick={() => onPreviewVersion?.(v)}
                      title={viewable ? `Preview version ${v.version}` : undefined}
                      aria-label={`Version ${v.version}, ${formatBytes(v.size)}, ${formatVersionDate(v.createdAt)}`}
                      className={cn(
                        "group/row relative flex w-full items-center gap-2 px-2.5 py-2 text-left text-[11px] transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#155EEF]/60",
                        viewable && "cursor-pointer hover:bg-[#232328]",
                        !viewable && "cursor-default",
                      )}
                    >
                      {!isFirst ? (
                        <span
                          aria-hidden="true"
                          className="absolute top-0 bottom-1/2 left-[16.5px] w-px bg-white/[0.09]"
                        />
                      ) : null}
                      {!isLast ? (
                        <span
                          aria-hidden="true"
                          className="absolute top-1/2 bottom-0 left-[16.5px] w-px bg-white/[0.09]"
                        />
                      ) : null}

                      <RevisionDot isCurrent={isCurrent} isPending={isPending} />

                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span
                          className={cn(
                            "font-mono text-[11px] font-medium tabular-nums",
                            isCurrent ? "text-foreground" : "text-foreground/80 group-hover/row:text-foreground",
                          )}
                        >
                          v{v.version}
                        </span>
                        {isPending ? (
                          <span className="text-[11px] font-medium text-amber-300/90">Uploading…</span>
                        ) : isCurrent ? (
                          <span className="text-[11px] font-medium text-emerald-300/90">Current</span>
                        ) : viewable ? (
                          <Eye
                            aria-hidden="true"
                            className="size-3 text-[#4F86FF] opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
                            strokeWidth={1.75}
                          />
                        ) : null}
                      </span>

                      <span className="w-[3.75rem] shrink-0 text-right font-mono text-[10.5px] tabular-nums text-[#8e8e98]">
                        {formatBytes(v.size)}
                      </span>
                      <span className="w-[3.25rem] shrink-0 text-right text-[11px] tabular-nums text-[#8e8e98]">
                        {formatVersionDate(v.createdAt)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
    </div>
  );
}

export function FileNodeAttachments({
  workflowId,
  nodeId,
  chatAttachmentKey,
  chatAttachmentImported,
  importStatus,
  importError,
  onRetryChatImport,
  onPreview,
}: {
  workflowId: string;
  nodeId: string;
  chatAttachmentKey?: string;
  chatAttachmentImported?: boolean;
  importStatus?: "pending" | "failed";
  importError?: string;
  onRetryChatImport?: (nodeId: string, chatAttachmentKey: string) => void;
  onPreview?: (file: PreviewTarget) => void;
}) {
  const fileRecord = useQuery(api.files.listForNode, {
    workflowId: workflowId as Id<"workflows">,
    nodeId,
  });
  const versions = useQuery(
    api.files.listVersions,
    fileRecord ? { fileId: fileRecord.fileId } : "skip",
  );
  const createUpload = useAction(api.filesActions.createUpload);
  const completeUpload = useMutation(api.files.completeUpload);
  const deleteFile = useAction(api.filesActions.deleteFile);

  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onPicked = async (picked: globalThis.File) => {
    setError(null);
    if (picked.size > MAX_FILE_BYTES) {
      setError(`"${picked.name}" is larger than the ${MAX_UPLOAD_MB} MB limit`);
      return;
    }
    setBusy(true);
    try {
      const mimeType = picked.type || "application/octet-stream";
      const upload = await createUpload({
        workflowId: workflowId as Id<"workflows">,
        nodeId,
        name: picked.name,
        mimeType,
        size: picked.size,
      });
      const res = await fetch(upload.uploadUrl, {
        method: "PUT",
        body: picked,
        headers: { "Content-Type": mimeType },
      });
      if (!res.ok) throw new Error(`Storage rejected the upload (${res.status})`);
      await completeUpload({ versionId: upload.versionId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const remove = async () => {
    if (!fileRecord) return;
    setError(null);
    setDeleting(true);
    try {
      await deleteFile({ workflowId: workflowId as Id<"workflows">, nodeId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  const loading = fileRecord === undefined || (fileRecord !== null && versions === undefined);
  const sorted = versions ? [...versions].sort((a, b) => b.version - a.version) : [];
  const latest = fileRecord ? sorted.find((v) => v.version === fileRecord.latestVersion) ?? null : null;

  return (
    <div className="flex flex-col gap-2.5">
      {chatAttachmentKey && (chatAttachmentImported !== true || fileRecord === null) ? (
        <div className="flex flex-col gap-2 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {importStatus === "pending"
                  ? "Adding file from chat…"
                  : chatAttachmentImported
                    ? "This file is missing from its File node."
                    : "This chat file still needs to be added here."}
              </p>
              {importError ? (
                <p className="mt-1 text-[11px] text-red-300" role="status">{importError}</p>
              ) : null}
            </div>
            {importStatus !== "pending" && onRetryChatImport ? (
              <button
                type="button"
                onClick={() => onRetryChatImport(nodeId, chatAttachmentKey)}
                className="shrink-0 rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {chatAttachmentImported ? "Import again" : importStatus === "failed" ? "Retry import" : "Import file"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) void onPicked(picked);
        }}
      />
      <FileAttachmentsTable
        fileName={fileRecord?.name ?? ""}
        latest={latest}
        versions={sorted}
        loading={loading}
        busy={busy}
        deleting={deleting}
        dragging={dragging}
        error={error}
        onPickFile={() => {
          setError(null);
          inputRef.current?.click();
        }}
        onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); if (!busy) setDragging(true); }}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (!busy && !dragging) setDragging(true); }}
        onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDragging(false); }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          if (busy) return;
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void onPicked(dropped);
        }}
        onPreview={() => {
          if (!fileRecord || !latest) return;
          onPreview?.({ fileId: fileRecord.fileId, name: fileRecord.name, mimeType: latest.mimeType });
        }}
        onPreviewVersion={(v) => {
          if (!fileRecord) return;
          onPreview?.({
            fileId: fileRecord.fileId,
            name: fileRecord.name,
            mimeType: v.mimeType,
            versionId: v.versionId as Id<"fileVersions">,
            version: v.version,
          });
        }}
        onRemove={() => void remove()}
      />
    </div>
  );
}
