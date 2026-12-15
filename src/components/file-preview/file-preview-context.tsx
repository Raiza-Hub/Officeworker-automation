"use client";

import { createContext, useContext } from "react";
import type { PreviewTarget } from "./types";

// Lets canvas node cards open the shared preview modal without prop drilling
// through React Flow. Null outside the editor (standalone node previews).
export const FilePreviewContext = createContext<((file: PreviewTarget) => void) | null>(null);

export function useOpenFilePreview() {
  return useContext(FilePreviewContext);
}
