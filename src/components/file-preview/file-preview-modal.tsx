"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { Download, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getPreviewKind, PREVIEW_SAVE_MIME, type PreviewKind } from "@/lib/file-kind";
import { DocxPanel } from "./docx-panel";
import { PdfPanel } from "./pdf-panel";
import { FilePreviewToolbar } from "./file-preview-toolbar";
import type { PanelSavePayload, PreviewTarget } from "./types";
import { XlsxPanel } from "./xlsx-panel";

// Preview/edit modal opened from File/Process File node panels, node cards and
// run-step file chips. Renders the latest version by default; the header
// switcher (or a version-history entry point) can load a specific older
// version, which is view-only. Saving a manual edit creates a new lineage
// version (owner-checked).
export function FilePreviewModal({
  file,
  onClose,
}: {
  file: PreviewTarget;
  onClose: () => void;
}) {
  const getDownloadUrl = useAction(api.filesActions.getDownloadUrl);
  const getVersionDownloadUrl = useAction(api.filesActions.getVersionDownloadUrl);
  const beginEditedSave = useAction(api.filesActions.beginEditedSave);
  const completeUpload = useMutation(api.files.completeUpload);
  const versions = useQuery(api.files.listVersions, { fileId: file.fileId });

  const [activeVersionId, setActiveVersionId] = useState<Id<"fileVersions"> | null>(
    file.versionId ?? null,
  );
  const [reloadKey, setReloadKey] = useState(0);
  // One loaded snapshot per request; results from an older request are ignored
  // by comparing the request key, so version switches never show stale bytes.
  const [loaded, setLoaded] = useState<{
    key: string;
    url?: string;
    bytes?: ArrayBuffer | null;
    error?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [saveApi, setSaveApi] = useState<(() => Promise<PanelSavePayload | null>) | null>(null);

  const kind: PreviewKind = getPreviewKind(file.name, file.mimeType ?? "");
  const editableKind = kind === "xlsx" || kind === "csv" || kind === "docx" || kind === "pdf";

  const latestUploaded = versions
    ? [...versions].reverse().find((v) => v.status === "uploaded") ?? null
    : null;
  const viewingVersion = versions?.find((v) => v.versionId === activeVersionId) ?? null;
  // Editing is only offered on the latest uploaded version; older versions are
  // view-only so lineage edits always derive from what is actually current.
  const viewingLatest = !activeVersionId || activeVersionId === latestUploaded?.versionId;
  const editable = editableKind && viewingLatest;
  const requestKey = `${file.fileId}|${activeVersionId ?? "latest"}|${reloadKey}`;
  const current = loaded?.key === requestKey ? loaded : null;
  const url = current?.url ?? null;
  const bytes = current?.bytes ?? null;
  const loadError = current?.error ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const signed = activeVersionId
          ? await getVersionDownloadUrl({ fileId: file.fileId, versionId: activeVersionId })
          : await getDownloadUrl({ fileId: file.fileId });
        if (!signed) throw new Error("File is not available yet");
        if (cancelled) return;
        if (kind === "xlsx" || kind === "csv" || kind === "pdf") {
          const res = await fetch(signed);
          if (!res.ok) throw new Error("Failed to download file for preview");
          const buffer = await res.arrayBuffer();
          if (cancelled) return;
          setLoaded({ key: requestKey, url: signed, bytes: buffer });
        } else {
          setLoaded({ key: requestKey, url: signed, bytes: null });
        }
      } catch (err) {
        if (!cancelled) {
          setLoaded({
            key: requestKey,
            error: err instanceof Error ? err.message : "Could not open this file",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file.fileId, activeVersionId, kind, requestKey, getDownloadUrl, getVersionDownloadUrl]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
      // Follow the new latest: drop the pinned version and reload the editor
      // buffer so a follow-up save derives from what is actually on disk.
      setActiveVersionId(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const onDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const signed = activeVersionId
        ? await getVersionDownloadUrl({ fileId: file.fileId, versionId: activeVersionId })
        : await getDownloadUrl({ fileId: file.fileId });
      if (!signed) throw new Error("File is not available yet");
      window.open(signed, "_blank", "noopener");
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  };

  const onLoaded = useCallback(
    () => setLoaded((prev) => (prev?.error ? { ...prev, error: undefined } : prev)),
    [],
  );

  const meta = (() => {
    if (savedVersion !== null) return ` · saved as v${savedVersion} (latest)`;
    if (viewingVersion) {
      return ` · v${viewingVersion.version}`;
    }
    return "";
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white text-[#202124]"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
    >
      <FilePreviewToolbar
        filename={file.name}
        details={`${kind === "unsupported" ? "Preview not supported" : kind.toUpperCase()}${meta}`}
        onClose={onClose}
      >
        {versions && versions.length > 1 && latestUploaded ? (
          <select
            className="max-w-36 rounded-full border border-[#dadce0] bg-white px-2.5 py-1 text-xs text-[#3c4043] outline-none transition-colors hover:bg-[#f8f9fa] focus-visible:ring-2 focus-visible:ring-primary/50"
            value={activeVersionId ?? latestUploaded.versionId}
            onChange={(e) => setActiveVersionId((e.target.value || null) as Id<"fileVersions"> | null)}
            aria-label="File version"
          >
            {[...versions].reverse().map((v) => (
              <option key={v.versionId} value={v.versionId} disabled={v.status !== "uploaded"}>
                v{v.version}
                {v.versionId === latestUploaded.versionId ? " · Latest" : ""}
                {v.status !== "uploaded" ? " · uploading" : ""}
              </option>
            ))}
          </select>
        ) : null}
        {editableKind && !editable && viewingVersion ? (
          <span className="hidden text-[11px] text-[#70757a] sm:inline" title="Switch to the latest version to edit">
            View only
          </span>
        ) : null}
        {saveError || downloadError ? (
          <span className="max-w-40 truncate text-[11px] text-destructive" role="status">
            {saveError ?? downloadError}
          </span>
        ) : null}
        {editable ? (
          <button
            type="button"
            onClick={() => void onSave()}
            disabled={saving || !saveApi}
            aria-label="Save new version"
            title={saveApi ? "Save as new version" : "Loading editor…"}
            className="inline-flex h-6 shrink-0 items-center rounded-full bg-primary px-2.5 text-[11px] font-medium leading-none text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Download file"
          title="Download"
          disabled={downloading}
          onClick={() => void onDownload()}
          className="inline-flex size-7 items-center justify-center rounded-full text-[#5f6368] transition-colors hover:bg-[#f1f3f4] hover:text-[#202124] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {downloading ? (
            <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
          ) : (
            <Download aria-hidden="true" className="size-3.5 shrink-0" />
          )}
        </button>
      </FilePreviewToolbar>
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
          <PdfPanel key={requestKey} url={url} bytes={bytes} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : (kind === "xlsx" || kind === "csv") && bytes ? (
          <XlsxPanel key={requestKey} bytes={bytes} isCsv={kind === "csv"} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : kind === "docx" ? (
          <DocxPanel key={requestKey} src={url} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>
        )}
      </div>
    </div>
  );
}
