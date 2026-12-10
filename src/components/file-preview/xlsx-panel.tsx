"use client";

import "@/lib/xlsx-wasm";
import { useXlsxViewerController, XlsxViewer } from "@extend-ai/react-xlsx";
import { useEffect, useRef } from "react";
import { xlsxBytesToCsv } from "@/lib/csv-sheet";
import type { PanelSavePayload } from "./types";

// XLSX (and CSV) editing panel. CSV is converted to a workbook on open and
// converted back to CSV on save — the same Excel editor for both, with no
// separate CSV viewer component.

export function XlsxPanel({
  bytes,
  isCsv,
  editable = true,
  onLoaded,
  onRegisterSave,
}: {
  bytes: ArrayBuffer;
  isCsv: boolean;
  editable?: boolean;
  onLoaded?: () => void;
  onRegisterSave?: (save: (() => Promise<PanelSavePayload | null>) | null) => void;
}) {
  const controller = useXlsxViewerController({
    file: bytes,
    readOnly: !editable,
    useWorker: false,
  });
  const controllerRef = useRef(controller);
  const loadedRef = useRef(false);

  useEffect(() => {
    controllerRef.current = controller;
  }, [controller]);

  useEffect(() => {
    if (loadedRef.current || controller.isLoading || !controller.workbook) return;
    loadedRef.current = true;
    onLoaded?.();
  }, [controller.isLoading, controller.workbook, onLoaded]);

  useEffect(() => {
    if (!onRegisterSave) return;
    onRegisterSave(async () => {
      const out = await controllerRef.current.getXlsxBytes();
      if (!out) return null;
      if (!isCsv) return { bytes: out, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
      const csv = await xlsxBytesToCsv(out);
      return { bytes: new TextEncoder().encode(csv), mimeType: "text/csv" };
    });
    return () => onRegisterSave(null);
  }, [onRegisterSave, isCsv]);

  return (
    <div className="h-full min-h-0 w-full flex-1 overflow-hidden">
      <XlsxViewer controller={controller} className="h-full w-full" height="100%" showDefaultToolbar={false} />
    </div>
  );
}
