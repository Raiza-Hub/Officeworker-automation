// localStorage wrapper that namespaces every key by the signed-in user so a
// second account on the same browser never inherits another user's draft.

export type KeyValueStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export const DRAFT_STORAGE_PREFIX = "officeworker:draft:";

export function createUserScopedStorage(
  getSubject: () => string | null,
  storage: KeyValueStorage,
): KeyValueStorage {
  const scopedKey = (key: string) => {
    const subject = getSubject();
    return subject ? `${DRAFT_STORAGE_PREFIX}${subject}:${key}` : null;
  };

  return {
    getItem(key) {
      const scoped = scopedKey(key);
      return scoped ? storage.getItem(scoped) : null;
    },
    setItem(key, value) {
      const scoped = scopedKey(key);
      if (scoped) storage.setItem(scoped, value);
    },
    removeItem(key) {
      const scoped = scopedKey(key);
      if (scoped) storage.removeItem(scoped);
    },
  };
}
