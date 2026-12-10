// Pure string helpers for vault references. No crypto imports: this module is
// safe to import from the Convex default runtime, Next.js client, and tests.

export const VAULT_REF_PREFIX = "vault:";

export function vaultRef(secretId: string): string {
  return `${VAULT_REF_PREFIX}${secretId}`;
}

// Returns the secret id for "vault:<id>" references, null for anything else
// (including empty payloads and near-miss prefixes like "vaulted:").
export function parseVaultRef(value: string): string | null {
  if (!value.startsWith(VAULT_REF_PREFIX)) return null;
  const id = value.slice(VAULT_REF_PREFIX.length);
  return id.length > 0 ? id : null;
}

export function isVaultRef(value: string): boolean {
  return parseVaultRef(value) !== null;
}
