"use client";

import {
  DocxEditor,
  useDocxSource,
  useFonts,
  type Editor,
} from "@docx-editor.dev/react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import "@docx-editor.dev/core/styles/editor.css";
import { useEffectEvent, useEffect, useRef } from "react";
import type { PanelSavePayload } from "./types";

// DOCX view + edit via @docx-editor.dev/react (same core the desktop
// iteration uses). Save serializes the editor document to DOCX bytes.
export function DocxPanel({
  src,
  editable = true,
  onLoaded,
  onError,
  onRegisterSave,
}: {
  src: string;
  editable?: boolean;
  onLoaded?: () => void;
  onError?: (error: Error) => void;
  onRegisterSave?: (save: (() => Promise<PanelSavePayload | null>) | null) => void;
}) {
  const fontResolver = useFonts(packagedFonts());
  const { document, fonts, error } = useDocxSource(src, { fonts: fontResolver });
  const editorRef = useRef<Editor | null>(null);
  const callOnError = useEffectEvent((err: Error) => onError?.(err));
  const loadedRef = useRef(false);

  useEffect(() => {
    if (error) callOnError(error);
  }, [error]);

  useEffect(() => {
    if (!onRegisterSave) return;
    onRegisterSave(async () => {
      const editor = editorRef.current;
      if (!editor) return null;
      const out = await editor.save();
      if (!out) return null;
      return {
        bytes: out instanceof Uint8Array ? out : new Uint8Array(out),
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    });
    return () => onRegisterSave(null);
  }, [onRegisterSave]);

  if (!document) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {error ? "Could not display this document" : "Loading document…"}
      </div>
    );
  }

  return (
    <div className="docx-editor flex h-full min-h-0 w-full flex-col">
      <DocxEditor.Root
        document={document}
        fonts={fonts}
        mode={editable ? "edit" : "view"}
        zoomMode="auto"
        onReady={(editor) => {
          editorRef.current = editor;
          if (!loadedRef.current) {
            loadedRef.current = true;
            onLoaded?.();
          }
        }}
      >
        {editable ? <DocxEditor.Toolbar /> : null}
        <DocxEditor.Viewport style={{ flex: 1, minHeight: 0 }}>
          <DocxEditor.Content />
          <DocxEditor.HyperLink />
          <DocxEditor.ContentControl />
          <DocxEditor.Equation />
          <DocxEditor.ContextMenu />
        </DocxEditor.Viewport>
      </DocxEditor.Root>
    </div>
  );
}
