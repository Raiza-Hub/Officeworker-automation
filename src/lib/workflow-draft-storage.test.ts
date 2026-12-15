import { describe, expect, it } from "vitest";
import { DRAFT_STORAGE_PREFIX, createUserScopedStorage, type KeyValueStorage } from "./workflow-draft-storage";

function memoryStorage(): KeyValueStorage & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe("createUserScopedStorage", () => {
  it("no-ops until a subject is known", () => {
    const storage = memoryStorage();
    let subject: string | null = null;
    const scoped = createUserScopedStorage(() => subject, storage);

    scoped.setItem("draft", "value");
    expect(scoped.getItem("draft")).toBeNull();
    expect(storage.dump()).toEqual({});

    subject = "user-a";
    scoped.setItem("draft", "value");
    expect(scoped.getItem("draft")).toBe("value");
  });

  it("namespaces entries by subject so users never see each other's drafts", () => {
    const storage = memoryStorage();
    let subject: string | null = "user-a";
    const scoped = createUserScopedStorage(() => subject, storage);

    scoped.setItem("draft", "a");
    subject = "user-b";
    expect(scoped.getItem("draft")).toBeNull();
    scoped.setItem("draft", "b");

    expect(storage.dump()).toEqual({
      [`${DRAFT_STORAGE_PREFIX}user-a:draft`]: "a",
      [`${DRAFT_STORAGE_PREFIX}user-b:draft`]: "b",
    });

    subject = "user-a";
    expect(scoped.getItem("draft")).toBe("a");
  });

  it("removes only the current subject's entry", () => {
    const storage = memoryStorage();
    let subject: string | null = "user-a";
    const scoped = createUserScopedStorage(() => subject, storage);

    scoped.setItem("draft", "a");
    subject = "user-b";
    scoped.setItem("draft", "b");

    subject = "user-a";
    scoped.removeItem("draft");
    expect(scoped.getItem("draft")).toBeNull();

    subject = "user-b";
    expect(scoped.getItem("draft")).toBe("b");
  });
});
