import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  isVaultRef,
  parseVaultRef,
  vaultRef,
} from "./secret-vault";

const MASTER_A = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="; // 32 bytes when decoded ("0123456789abcdef" x2)
const USER_A = "user_a";
const USER_B = "user_b";

describe("secret-vault encryption", () => {
  it("round-trips plaintext through encrypt/decrypt for the same user", () => {
    const { ciphertext, keyVersion } = encryptSecret({
      plaintext: "hunter2",
      ownerSubject: USER_A,
      masterKeyBase64: MASTER_A,
    });
    expect(keyVersion).toBe(1);
    const plaintext = decryptSecret({ ciphertext, ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    expect(plaintext).toBe("hunter2");
  });

  it("produces a fresh IV per encryption (same plaintext, different ciphertext)", () => {
    const first = encryptSecret({ plaintext: "same-input", ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    const second = encryptSecret({ plaintext: "same-input", ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("rejects tampered ciphertext (GCM auth tag mismatch)", () => {
    const { ciphertext } = encryptSecret({ plaintext: "hunter2", ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    const raw = Buffer.from(ciphertext, "base64");
    raw[raw.length - 1] ^= 0x01;
    expect(() =>
      decryptSecret({ ciphertext: raw.toString("base64"), ownerSubject: USER_A, masterKeyBase64: MASTER_A }),
    ).toThrow();
  });

  it("fails to decrypt with a different user's key material (per-user derivation)", () => {
    const { ciphertext } = encryptSecret({ plaintext: "hunter2", ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    expect(() =>
      decryptSecret({ ciphertext, ownerSubject: USER_B, masterKeyBase64: MASTER_A }),
    ).toThrow();
  });

  it("uses the documented wire format: base64(iv[12] | authTag[16] | ciphertext)", () => {
    const { ciphertext } = encryptSecret({ plaintext: "1234567890", ownerSubject: USER_A, masterKeyBase64: MASTER_A });
    const raw = Buffer.from(ciphertext, "base64");
    // 12-byte IV + 16-byte tag + 10-byte plaintext
    expect(raw.length).toBe(12 + 16 + 10);
  });

  it("rejects a master key that is not exactly 32 bytes", () => {
    const shortKey = Buffer.alloc(16).toString("base64");
    expect(() =>
      encryptSecret({ plaintext: "x", ownerSubject: USER_A, masterKeyBase64: shortKey }),
    ).toThrow(/32 bytes/);
  });
});

describe("vault references", () => {
  it("builds and parses vault:<id> references", () => {
    const ref = vaultRef("k57abc123");
    expect(ref).toBe("vault:k57abc123");
    expect(parseVaultRef(ref)).toBe("k57abc123");
  });

  it("treats literal values as non-references", () => {
    expect(parseVaultRef("hunter2")).toBeNull();
    expect(parseVaultRef("vault:")).toBeNull();
    expect(parseVaultRef("vaulted:thing")).toBeNull();
    expect(isVaultRef("vault:abc")).toBe(true);
    expect(isVaultRef("abc")).toBe(false);
  });
});
