"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PanelSavePayload } from "./types";

// PDF view + manual form-fill. Pages render through the browser's native PDF
// viewer (iframe); form fields are read and filled client-side with pdf-lib,
// so saving produces a filled PDF via pdf-lib.
export function PdfPanel({
  url,
  bytes,
  editable = true,
  onLoaded,
  onRegisterSave,
}: {
  url: string;
  bytes: ArrayBuffer;
  editable?: boolean;
  onLoaded?: () => void;
  onRegisterSave?: (save: (() => Promise<PanelSavePayload | null>) | null) => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [fields, setFields] = useState<Array<{ name: string; kind: string; options?: string[] }>>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [showFill, setShowFill] = useState(false);
  const bytesRef = useRef(bytes);

  useEffect(() => {
    bytesRef.current = bytes;
  }, [bytes]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { PDFDocument, PDFTextField, PDFCheckBox, PDFOptionList, PDFRadioGroup } = await import("pdf-lib");
        const pdf = await PDFDocument.load(bytesRef.current);
        if (cancelled) return;
        const form = pdf.getForm();
        const list: Array<{ name: string; kind: string; options?: string[] }> = [];
        for (const field of form.getFields()) {
          if (field instanceof PDFTextField) list.push({ name: field.getName(), kind: "text" });
          else if (field instanceof PDFCheckBox) list.push({ name: field.getName(), kind: "checkbox" });
          else if (field instanceof PDFOptionList) list.push({ name: field.getName(), kind: "select", options: field.getOptions() });
          else if (field instanceof PDFRadioGroup) list.push({ name: field.getName(), kind: "select", options: field.getOptions() });
        }
        setFields(list);
        onLoaded?.();
      } catch (err) {
        if (!cancelled) setFormError(err instanceof Error ? err.message : "Could not read PDF form fields");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!onRegisterSave || !editable) return;
    onRegisterSave(async () => {
      if (fields.length === 0) return null;
      const { PDFDocument, PDFTextField, PDFCheckBox, PDFOptionList, PDFRadioGroup } = await import("pdf-lib");
      const pdf = await PDFDocument.load(bytesRef.current);
      const form = pdf.getForm();
      for (const field of form.getFields()) {
        const value = values[field.getName()];
        if (value === undefined) continue;
        if (field instanceof PDFTextField) field.setText(value);
        else if (field instanceof PDFCheckBox) {
          if (value === "true") field.check();
          else field.uncheck();
        } else if (field instanceof PDFOptionList) field.select(value);
        else if (field instanceof PDFRadioGroup) field.select(value);
      }
      const out = await pdf.save();
      return { bytes: out, mimeType: "application/pdf" };
    });
    return () => onRegisterSave(null);
  }, [onRegisterSave, editable, fields, values]);

  const fieldInputs = useMemo(
    () =>
      fields.map((field) => (
        <div key={field.name} className="flex items-center gap-2">
          <label className="min-w-0 flex-1 truncate text-xs text-foreground" title={field.name}>
            {field.name}
          </label>
          {field.kind === "checkbox" ? (
            <select
              className="w-28 rounded-md border border-border bg-white px-2 py-1 text-xs"
              value={values[field.name] ?? "false"}
              onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
            >
              <option value="false">Unchecked</option>
              <option value="true">Checked</option>
            </select>
          ) : field.kind === "select" ? (
            <select
              className="w-40 rounded-md border border-border bg-white px-2 py-1 text-xs"
              value={values[field.name] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
            >
              <option value="">—</option>
              {(field.options ?? []).map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="w-40 rounded-md border border-border bg-white px-2 py-1 text-xs"
              value={values[field.name] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
            />
          )}
        </div>
      )),
    [fields, values],
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">
          {fields.length > 0 ? `${fields.length} form field(s)` : "No form fields"}
          {!editable ? " · view only" : ""}
        </span>
        {fields.length > 0 && editable ? (
          <button
            type="button"
            onClick={() => setShowFill((v) => !v)}
            className="rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            {showFill ? "Hide form fill" : "Fill form"}
          </button>
        ) : null}
      </div>
      {showFill && fields.length > 0 ? (
        <div className="max-h-48 overflow-y-auto border-b border-border/70 bg-muted/30 p-3">
          <div className="flex flex-col gap-2">{fieldInputs}</div>
          {formError ? <p className="mt-2 text-xs text-destructive">{formError}</p> : null}
        </div>
      ) : null}
      <iframe src={url} title="PDF preview" className="min-h-0 w-full flex-1 border-0 bg-slate-100" />
    </div>
  );
}
