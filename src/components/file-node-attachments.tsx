"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { Download, Eye, Upload } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { formatBytes, MAX_FILE_BYTES } from "@/lib/file-caps";
import { cn } from "@/lib/utils";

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
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-foreground">File</span>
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
        <div className="rounded-lg border border-border/80 bg-muted/40 p-2.5">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                {fileRecord.name}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                v{fileRecord.latest.version} · {formatBytes(fileRecord.latest.size)} ·{" "}
                {fileRecord.latest.status === "uploaded" ? "Ready" : "Uploading…"}
              </p>
            </div>
            {fileRecord.latest.status === "uploaded" ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onPreview?.({
                      fileId: fileRecord.fileId,
                      name: fileRecord.name,
                      mimeType: fileRecord.latest.mimeType,
                    })
                  }
                  className="flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Preview latest version"
                  title="Preview"
                >
                  <Eye className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void download()}
                  className="flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Download latest version"
                  title="Download"
                >
                  <Download className="size-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No file attached yet.</p>
      )}

      <button
        type="button"
        onClick={pickFile}
        disabled={busy}
        className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
      >
        <Upload className="size-3.5" />
        {busy ? "Uploading…" : fileRecord ? "Replace (new version)" : "Upload file"}
      </button>
      <p className="text-xs text-muted-foreground">
        Direct to storage · max 50 MB · every upload becomes a new version.
      </p>

      {versions && versions.length > 1 ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2">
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
