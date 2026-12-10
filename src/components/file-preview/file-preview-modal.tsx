"use client";

import { useAction, useMutation } from "convex/react";
import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getPreviewKind, PREVIEW_SAVE_MIME, type PreviewKind } from "@/lib/file-kind";
import { DocxPanel } from "./docx-panel";
import { PdfPanel } from "./pdf-panel";
import type { PanelSavePayload } from "./types";
import { XlsxPanel } from "./xlsx-panel";

// Preview/edit modal opened from File/Process File node panels and run-step
// file chips. Renders the latest version; saving a manual edit creates a new
// lineage version via filesActions.saveEditedVersion (owner-checked).
export function FilePreviewModal({
  file,
  onClose,
}: {
  file: { fileId: Id<"files">; name: string; mimeType?: string };
  onClose: () => void;
}) {
  const getDownloadUrl = useAction(api.filesActions.getDownloadUrl);
  const beginEditedSave = useAction(api.filesActions.beginEditedSave);
  const completeUpload = useMutation(api.files.completeUpload);

  const [url, setUrl] = useState<string | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveApi, setSaveApi] = useState<(() => Promise<PanelSavePayload | null>) | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const kind: PreviewKind = getPreviewKind(file.name, file.mimeType ?? "");
  const editable = kind === "xlsx" || kind === "csv" || kind === "docx" || kind === "pdf";

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setBytes(null);
    setSaveApi(null);
    void (async () => {
      try {
        const signed = await getDownloadUrl({ fileId: file.fileId });
        if (!signed) throw new Error("File is not available yet");
        if (cancelled) return;
        setUrl(signed);
        if (kind === "xlsx" || kind === "csv" || kind === "pdf") {
          const res = await fetch(signed);
          if (!res.ok) throw new Error("Failed to download file for preview");
          const buffer = await res.arrayBuffer();
          if (cancelled) return;
          setBytes(buffer);
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not open this file");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file.fileId, kind, getDownloadUrl, reloadKey]);

  const onRegisterSave = useCallback(
    (save: (() => Promise<PanelSavePayload | null>) | null) => setSaveApi(() => save),
    [],
  );

  const onSave = async () => {
    if (!saveApi) return;
    setSaving(true);
    setSaveError(null);
    try {
      const payload = await saveApi();
      if (!payload) throw new Error("Nothing to save yet");
      const mimeType = payload.mimeType || PREVIEW_SAVE_MIME[kind as keyof typeof PREVIEW_SAVE_MIME] || file.mimeType || "";
      // Bytes go browser -> R2 directly (Convex action args cap at ~1 MiB);
      // the action only mints the lineage version and presigned PUT.
      const saved = await beginEditedSave({ fileId: file.fileId, mimeType, size: payload.bytes.byteLength });
      const put = await fetch(saved.uploadUrl, {
        method: "PUT",
        body: payload.bytes as unknown as BodyInit,
        headers: { "Content-Type": mimeType },
      });
      if (!put.ok) throw new Error(`Storage rejected the save (${put.status})`);
      await completeUpload({ versionId: saved.versionId });
      setSavedVersion(saved.version);
      // Reload the editor buffer from the new latest so a follow-up save is
      // derived from what is actually on disk (no stale-buffer lineage).
      setReloadKey((k) => k + 1);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const onLoaded = useCallback(() => setLoadError(null), []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Preview ${file.name}`}>
      <div className="flex h-[85vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{file.name}</p>
            <p className="text-[11px] text-muted-foreground">
              {kind === "unsupported" ? "Preview not supported" : kind.toUpperCase()}
              {savedVersion !== null ? ` · saved as v${savedVersion} (latest)` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {saveError ? <span className="max-w-56 truncate text-xs text-destructive">{saveError}</span> : null}
            {editable ? (
              <button
                type="button"
                onClick={() => void onSave()}
                disabled={saving || !saveApi}
                title={saveApi ? undefined : "Loading editor…"}
                className="rounded-lg bg-black px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save new version"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="Close preview"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-white">
          {loadError ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {loadError}
            </div>
          ) : kind === "unsupported" ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
              This file type cannot be previewed in-app. Use download instead.
            </div>
          ) : !url ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>
          ) : kind === "image" ? (
            // Images render view-only.
            <div className="flex h-full items-center justify-center overflow-auto p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={file.name} className="max-h-full max-w-full object-contain" />
            </div>
          ) : kind === "pdf" && bytes ? (
            <PdfPanel key={reloadKey} url={url} bytes={bytes} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
          ) : (kind === "xlsx" || kind === "csv") && bytes ? (
            <XlsxPanel key={reloadKey} bytes={bytes} isCsv={kind === "csv"} editable onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
          ) : kind === "docx" ? (
            <DocxPanel key={reloadKey} src={url} editable onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>
          )}
        </div>
      </div>
    </div>
  );
}
