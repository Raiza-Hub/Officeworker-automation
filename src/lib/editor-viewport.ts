import type { KeyValueStorage } from "./workflow-draft-storage";

export type { KeyValueStorage } from "./workflow-draft-storage";

export const EDITOR_VIEWPORT_STORAGE_KEY = "officeworker:editor-viewport";
export const NODE_LIBRARY_STORAGE_KEY = "officeworker:editor-node-library";

export type EditorViewport = { x: number; y: number; zoom: number };

export const DEFAULT_EDITOR_VIEWPORT: EditorViewport = { x: 0, y: 0, zoom: 1 };

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;

function browserStorage(): KeyValueStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeViewport(value: unknown): EditorViewport | null {
  if (!value || typeof value !== "object") return null;
  const { x, y, zoom } = value as Record<string, unknown>;
  if (
    typeof x !== "number" || !Number.isFinite(x) ||
    typeof y !== "number" || !Number.isFinite(y) ||
    typeof zoom !== "number" || !Number.isFinite(zoom)
  ) return null;
  return { x, y, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) };
}

export function readEditorViewport(storage: KeyValueStorage | null = browserStorage()): EditorViewport {
  if (!storage) return DEFAULT_EDITOR_VIEWPORT;
  try {
    const raw = storage.getItem(EDITOR_VIEWPORT_STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_VIEWPORT;
    return normalizeViewport(JSON.parse(raw)) ?? DEFAULT_EDITOR_VIEWPORT;
  } catch {
    return DEFAULT_EDITOR_VIEWPORT;
  }
}

export function writeEditorViewport(viewport: EditorViewport, storage: KeyValueStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(EDITOR_VIEWPORT_STORAGE_KEY, JSON.stringify(viewport));
  } catch {
    return;
  }
}

export function readNodeLibraryOpen(storage: KeyValueStorage | null = browserStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(NODE_LIBRARY_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeNodeLibraryOpen(open: boolean, storage: KeyValueStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(NODE_LIBRARY_STORAGE_KEY, String(open));
  } catch {
    return;
  }
}
