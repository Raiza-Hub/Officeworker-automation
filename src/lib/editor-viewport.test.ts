import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_VIEWPORT,
  EDITOR_VIEWPORT_STORAGE_KEY,
  NODE_LIBRARY_STORAGE_KEY,
  readEditorViewport,
  readNodeLibraryOpen,
  writeEditorViewport,
  writeNodeLibraryOpen,
  type KeyValueStorage,
} from "./editor-viewport";

function memoryStorage(map = new Map<string, string>()): KeyValueStorage {
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("editor viewport persistence", () => {
  it("starts at the default viewport when nothing has been saved", () => {
    expect(readEditorViewport(memoryStorage())).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("restores the saved position and zoom on a fresh read", () => {
    const persisted = new Map<string, string>();
    writeEditorViewport({ x: 120, y: -40, zoom: 1.5 }, memoryStorage(persisted));

    expect(readEditorViewport(memoryStorage(persisted))).toEqual({ x: 120, y: -40, zoom: 1.5 });
  });

  it("falls back to the default viewport when the saved value is corrupt", () => {
    const storage = memoryStorage();
    storage.setItem(EDITOR_VIEWPORT_STORAGE_KEY, "not json");
    expect(readEditorViewport(storage)).toEqual(DEFAULT_EDITOR_VIEWPORT);

    storage.setItem(EDITOR_VIEWPORT_STORAGE_KEY, JSON.stringify({ x: "left", y: 0, zoom: 1 }));
    expect(readEditorViewport(storage)).toEqual(DEFAULT_EDITOR_VIEWPORT);
  });

  it("is a no-op when storage is unavailable", () => {
    const failing: KeyValueStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => {},
    };

    expect(readEditorViewport(null)).toEqual(DEFAULT_EDITOR_VIEWPORT);
    expect(readEditorViewport(failing)).toEqual(DEFAULT_EDITOR_VIEWPORT);
    expect(() => writeEditorViewport({ x: 1, y: 2, zoom: 1 }, null)).not.toThrow();
    expect(() => writeEditorViewport({ x: 1, y: 2, zoom: 1 }, failing)).not.toThrow();
    expect(readNodeLibraryOpen(null)).toBe(true);
    expect(readNodeLibraryOpen(failing)).toBe(true);
    expect(() => writeNodeLibraryOpen(false, null)).not.toThrow();
    expect(() => writeNodeLibraryOpen(false, failing)).not.toThrow();
  });

  it("restores whether the node library was open", () => {
    const persisted = new Map<string, string>();
    writeNodeLibraryOpen(false, memoryStorage(persisted));
    expect(readNodeLibraryOpen(memoryStorage(persisted))).toBe(false);

    writeNodeLibraryOpen(true, memoryStorage(persisted));
    expect(readNodeLibraryOpen(memoryStorage(persisted))).toBe(true);
  });

  it("treats missing or corrupt node library state as open", () => {
    const storage = memoryStorage();
    expect(readNodeLibraryOpen(storage)).toBe(true);
    storage.setItem(NODE_LIBRARY_STORAGE_KEY, "garbage");
    expect(readNodeLibraryOpen(storage)).toBe(true);
  });

  it("clamps a saved zoom to the editor's zoom bounds", () => {
    const storage = memoryStorage();
    storage.setItem(EDITOR_VIEWPORT_STORAGE_KEY, JSON.stringify({ x: 10, y: 20, zoom: 99 }));
    expect(readEditorViewport(storage)).toEqual({ x: 10, y: 20, zoom: 2 });

    storage.setItem(EDITOR_VIEWPORT_STORAGE_KEY, JSON.stringify({ x: 10, y: 20, zoom: 0.01 }));
    expect(readEditorViewport(storage)).toEqual({ x: 10, y: 20, zoom: 0.5 });
  });
});
