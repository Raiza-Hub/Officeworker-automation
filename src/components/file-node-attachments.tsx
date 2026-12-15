"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { CloudUpload, Download, Eye } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { formatBytes, MAX_FILE_BYTES } from "@/lib/file-caps";
import { cn } from "@/lib/utils";

function FileDocumentIcon() {
  return (
    <svg width={40} height={40} fill="none" viewBox="0 0 40 40" className="shrink-0" aria-hidden="true">
      <path
        stroke="#D5D7DA"
        strokeWidth={1.5}
        d="M4.75 4A3.25 3.25 0 0 1 8 .75h16c.121 0 .238.048.323.134l10.793 10.793a.46.46 0 0 1 .134.323v24A3.25 3.25 0 0 1 32 39.25H8A3.25 3.25 0 0 1 4.75 36z"
      />
      <path stroke="#D5D7DA" strokeWidth={1.5} d="M24 .5V8a4 4 0 0 0 4 4h7.5" />
      <path
        stroke="#155EEF"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        d="M11.9 19.5h16.2m-16.2 3.6h16.2m-16.2 3.6h16.2m-16.2 3.6h12.6"
      />
    </svg>
  );
}

// File node attachments: presigned direct upload to R2 (bytes go browser → R2,
// never through the app server), versioned lineage, latest-version display.
export function FileNodeAttachments({
  workflowId,
  nodeId,
  onPreview,
}: {
  workflowId: string;
  nodeId: string;
  onPreview?: (file: { fileId: Id<"files">; name: string; mimeType: string }) => void;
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
  const getDownloadUrl = useAction(api.filesActions.getDownloadUrl);

  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickFile = () => {
    setError(null);
    inputRef.current?.click();
  };

  const onPicked = async (picked: globalThis.File) => {
    setError(null);
    if (picked.size > MAX_FILE_BYTES) {
      setError(`"${picked.name}" is larger than the 50 MB limit`);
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
      if (!res.ok) {
        throw new Error(`Storage rejected the upload (${res.status})`);
      }
      await completeUpload({ versionId: upload.versionId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const download = async () => {
    if (!fileRecord) return;
    setError(null);
    try {
      const url = await getDownloadUrl({ fileId: fileRecord.fileId });
      window.open(url, "_blank", "noopener");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <span className="text-xs font-medium text-muted-foreground">File</span>
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) void onPicked(picked);
        }}
      />

      {fileRecord ? (
        <div className="rounded-md border border-white/[0.08] bg-[#242424] p-3">
          <div className="flex items-center gap-3">
            <FileDocumentIcon />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-foreground">
                {fileRecord.name}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                v{fileRecord.latest.version} · {formatBytes(fileRecord.latest.size)} ·{" "}
                {fileRecord.latest.status === "uploaded" ? "Ready" : "Uploading…"}
              </p>
            </div>
            {fileRecord.latest.status === "uploaded" ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onPreview?.({
                      fileId: fileRecord.fileId,
                      name: fileRecord.name,
                      mimeType: fileRecord.latest.mimeType,
                    })
                  }
                  className="flex size-7 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.08] hover:text-foreground active:scale-[0.95]"
                  aria-label="Preview latest version"
                  title="Preview"
                >
                  <Eye className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void download()}
                  className="flex size-7 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] text-muted-foreground transition-[background-color,color,transform] duration-100 hover:bg-white/[0.08] hover:text-foreground active:scale-[0.95]"
                  aria-label="Download latest version"
                  title="Download"
                >
                  <Download className="size-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={pickFile}
        disabled={busy}
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!busy) setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!busy && !dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          if (busy) return;
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void onPicked(dropped);
        }}
        className={cn(
          "group flex w-full flex-col items-center justify-center gap-2.5 rounded-md border px-4 py-5 text-center transition-[border-color,background-color,transform] duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50 disabled:opacity-50",
          dragging
            ? "border-[#155EEF] bg-[#155EEF]/[0.08]"
            : "border-white/[0.1] bg-white/[0.02] hover:border-[#155EEF]/70 hover:bg-white/[0.035]",
        )}
      >
        <span className="flex size-9 items-center justify-center rounded-md border border-white/[0.1] bg-[#242424] shadow-sm transition-transform duration-150 group-hover:scale-[1.03]">
          <CloudUpload className="size-4 text-[#4F86FF]" strokeWidth={1.75} />
        </span>
        <span className="text-xs leading-relaxed">
          <span className="font-semibold text-[#4F86FF]">
            {busy ? "Uploading…" : fileRecord ? "Click to replace" : "Click to upload"}
          </span>{" "}
          <span className="text-muted-foreground">or drag and drop</span>
        </span>
      </button>

      {versions && versions.length > 1 ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5">
          <span className="text-xs font-medium text-muted-foreground">Version history</span>
          {versions.map((v) => (
            <div key={v.versionId} className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">v{v.version}</span>
              <span className="text-muted-foreground">
                {formatBytes(v.size)} · {v.status === "uploaded" ? "Ready" : "Uploading…"}
                {v.derivedFrom
                  ? ` · from v${versions.find((p) => p.versionId === v.derivedFrom)?.version ?? "?"}`
                  : ""}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {error ? <p className={cn("text-xs text-destructive")}>{error}</p> : null}
    </div>
  );
}
