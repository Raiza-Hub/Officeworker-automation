"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { AlertCircle, ChevronDown, Download, FileQuestion, LoaderCircle } from "lucide-react";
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

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0f0f12] text-foreground"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
    >
      <FilePreviewToolbar
        filename={file.name}
        mimeType={file.mimeType}
        badge={
          savedVersion !== null || viewingVersion ? (
            <div className="hidden items-center gap-1.5 sm:flex">
              {savedVersion !== null ? (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-400/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-emerald-300">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-400" />
                  Saved v{savedVersion}
                </span>
              ) : viewingVersion ? (
                <span className="font-mono text-[11px] tabular-nums text-[#8e8e98]">
                  v{viewingVersion.version}
                </span>
              ) : null}
            </div>
          ) : null
        }
        onClose={onClose}
      >
        {versions && versions.length > 1 && latestUploaded ? (
          <div className="relative flex items-center">
            <select
              className="h-7 max-w-40 appearance-none rounded-md border border-white/[0.1] bg-[#1c1c21] pl-2.5 pr-7 font-mono text-[11px] tabular-nums text-foreground/90 outline-none transition-[border-color,background-color] duration-100 hover:border-white/[0.18] hover:bg-[#232329] focus-visible:ring-2 focus-visible:ring-[#155EEF]/50"
              value={activeVersionId ?? latestUploaded.versionId}
              onChange={(e) => setActiveVersionId((e.target.value || null) as Id<"fileVersions"> | null)}
              aria-label="File version"
            >
              {[...versions].reverse().map((v) => (
                <option key={v.versionId} value={v.versionId} disabled={v.status !== "uploaded"}>
                  v{v.version}
                  {v.versionId === latestUploaded.versionId ? " (Latest)" : ""}
                  {v.status !== "uploaded" ? " — Uploading" : ""}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-2 size-3 text-[#8e8e98]"
              strokeWidth={1.75}
            />
          </div>
        ) : null}
        {editableKind && !editable && viewingVersion ? (
          <span
            className="hidden rounded-md border border-amber-400/20 bg-amber-400/[0.08] px-2 py-1 text-[11px] font-medium leading-none text-amber-300/90 sm:inline-flex"
            title="Switch to the latest version to edit"
          >
            View only
          </span>
        ) : null}
        {saveError || downloadError ? (
          <span className="max-w-44 truncate text-[11px] text-red-400" role="status">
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
            className="inline-flex h-7 shrink-0 items-center rounded-md bg-[#155EEF] px-2.5 text-[11.5px] font-medium leading-none text-white transition-[background-color,transform] duration-100 hover:bg-[#1e68ff] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F86FF]/60 disabled:cursor-not-allowed disabled:opacity-45"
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
          className="inline-flex size-7 items-center justify-center rounded-full text-[#8e8e98] transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {downloading ? (
            <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
          ) : (
            <Download aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          )}
        </button>
      </FilePreviewToolbar>

      <div className="min-h-0 flex-1 bg-[#0f0f12]">
        {loadError ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#18181b] px-6 py-5 text-center">
              <span className="flex size-9 items-center justify-center rounded-lg border border-red-400/20 bg-red-500/10 text-red-400">
                <AlertCircle aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </span>
              <p className="text-[13px] font-medium text-foreground">Unable to open preview</p>
              <p className="text-[12px] text-[#8e8e98]">{loadError}</p>
            </div>
          </div>
        ) : kind === "unsupported" ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-white/[0.08] bg-[#18181b] px-6 py-5 text-center">
              <span className="flex size-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#232329] text-[#8e8e98]">
                <FileQuestion aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </span>
              <div className="flex flex-col gap-1">
                <p className="text-[13px] font-medium text-foreground">Preview not available</p>
                <p className="text-[12px] text-[#8e8e98]">
                  This file type cannot be rendered in-app. Download it to open locally.
                </p>
              </div>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void onDownload()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#232329] px-3 text-[12px] font-medium text-foreground transition-colors hover:border-white/[0.18] hover:bg-[#2a2a32] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50 disabled:opacity-50"
              >
                <Download aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>{downloading ? "Downloading…" : "Download file"}</span>
              </button>
            </div>
          </div>
        ) : !url ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 text-[#8e8e98]">
            <LoaderCircle aria-hidden="true" className="size-5 animate-spin text-[#4F86FF] motion-reduce:animate-none" />
            <span className="text-[12px]">Loading preview…</span>
          </div>
        ) : kind === "image" ? (
          // Images render view-only.
          <div className="flex h-full items-center justify-center overflow-auto bg-[#0f0f12] p-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={file.name}
              className="max-h-full max-w-full rounded-md border border-white/[0.07] object-contain shadow-2xl"
            />
          </div>
        ) : kind === "pdf" && bytes ? (
          <PdfPanel key={requestKey} url={url} bytes={bytes} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : (kind === "xlsx" || kind === "csv") && bytes ? (
          <XlsxPanel key={requestKey} bytes={bytes} isCsv={kind === "csv"} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : kind === "docx" ? (
          <DocxPanel key={requestKey} src={url} editable={editable} onLoaded={onLoaded} onRegisterSave={onRegisterSave} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 text-[#8e8e98]">
            <LoaderCircle aria-hidden="true" className="size-5 animate-spin text-[#4F86FF] motion-reduce:animate-none" />
            <span className="text-[12px]">Loading preview…</span>
          </div>
        )}
      </div>
    </div>
  );
}
