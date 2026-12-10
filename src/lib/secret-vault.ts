// Secret vault crypto: AES-256-GCM with per-user key material derived from a
// server-side master key (HKDF-SHA256, salt = owner subject). Wire format is
// base64(iv[12] | authTag[16] | ciphertext). Node-only (node:crypto): import
// from "use node" Convex actions or Next.js server code, never client code.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { VAULT_REF_PREFIX } from "./vault-ref";

export const SECRET_VAULT_KEY_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_INFO = "officeworker/secret-vault/v1";

export { VAULT_REF_PREFIX, isVaultRef, parseVaultRef, vaultRef } from "./vault-ref";

function decodeMasterKey(masterKeyBase64: string): Buffer {
  const key = Buffer.from(masterKeyBase64, "base64");
  if (key.length !== 32) {
    throw new Error("Secret vault master key must decode to exactly 32 bytes");
  }
  return key;
}

function deriveUserKey(masterKeyBase64: string, ownerSubject: string): Buffer {
  const derived = hkdfSync("sha256", decodeMasterKey(masterKeyBase64), ownerSubject, KEY_INFO, 32);
  return Buffer.from(derived);
}

export function masterKeyFromEnv(env: Record<string, string | undefined>): string {
  const value = env.SECRET_VAULT_KEY?.trim();
  if (!value) throw new Error("SECRET_VAULT_KEY is not configured");
  return value;
}

export function encryptSecret(opts: {
  plaintext: string;
  ownerSubject: string;
  masterKeyBase64: string;
}): { ciphertext: string; keyVersion: number } {
  const keyVersion = SECRET_VAULT_KEY_VERSION;
  const key = deriveUserKey(opts.masterKeyBase64, opts.ownerSubject);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertextPart = Buffer.concat([cipher.update(opts.plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const ciphertext = Buffer.concat([iv, authTag, ciphertextPart]).toString("base64");
  return { ciphertext, keyVersion };
}

export function decryptSecret(opts: {
  ciphertext: string;
  ownerSubject: string;
  masterKeyBase64: string;
}): string {
  const key = deriveUserKey(opts.masterKeyBase64, opts.ownerSubject);
  const raw = Buffer.from(opts.ciphertext, "base64");
  if (raw.length <= IV_BYTES + TAG_BYTES) {
    throw new Error("Invalid secret ciphertext");
  }
  const iv = raw.subarray(0, IV_BYTES);
  const authTag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const encrypted = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
