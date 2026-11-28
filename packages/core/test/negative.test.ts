// Negative-path and misuse tests for the crypto primitives: every malformed, truncated,
// swapped or mis-bound input must fail closed (crypto-spec §10 "fail closed").
import { describe, expect, it } from "vitest";
import { DecryptError, aad } from "../src/crypto/aead.ts";
import { encryptFile, decryptFile } from "../src/crypto/attachment.ts";
import { b64u, fromB64u, randomBytes, utf8 } from "../src/crypto/bytes.ts";
import { hkdf, sha256 } from "../src/crypto/kdf.ts";
import { createVaultKey, decryptItem, encryptItem, rewrapItemKey } from "../src/crypto/keys.ts";
import { signManifest, verifyManifest, type Manifest } from "../src/crypto/manifest.ts";
import { opaquePassword } from "../src/crypto/opaque-input.ts";
import {
  formatRecoveryKey,
  generateRecoveryKey,
  parseRecoveryKey,
  unwrapAkWithRecovery,
  wrapAkForRecovery,
} from "../src/crypto/recovery.ts";
import { XWING_CT_LEN, generateEncKeyPair, open, seal } from "../src/crypto/seal.ts";
import { SecretKeyFormatError, formatSecretKey, fromBase32, generateSecretKey, parseSecretKey } from "../src/crypto/secret-key.ts";
import { openSend, sealSend, sendAuth } from "../src/crypto/send.ts";
import { generateSignKeyPair } from "../src/crypto/sign.ts";

// Deterministic, fast stand-in for Argon2id (the real KDF is covered by the e2e suites).
const fastKdf = async (password: string, salt: Uint8Array) => hkdf(utf8(password), salt, "test-kdf");

describe("Send links", () => {
  it("round-trips without a password and binds the id", async () => {
    const s = await sealSend({ text: "hello", title: "t" }, undefined, fastKdf);
    expect(s.passwordSalt).toBeUndefined();
    await expect(openSend(s.id, s.key, s.ciphertext, undefined, undefined, fastKdf)).resolves.toEqual({ text: "hello", title: "t" });
    const otherId = b64u(randomBytes(16));
    await expect(openSend(otherId, s.key, s.ciphertext, undefined, undefined, fastKdf)).rejects.toBeInstanceOf(DecryptError);
  });

  it("requires the right password and proves it with authHash", async () => {
    const s = await sealSend({ text: "secret" }, "open sesame", fastKdf);
    expect(s.passwordSalt).toBeDefined();
    await expect(openSend(s.id, s.key, s.ciphertext, "open sesame", s.passwordSalt, fastKdf)).resolves.toEqual({ text: "secret" });
    await expect(openSend(s.id, s.key, s.ciphertext, "wrong", s.passwordSalt, fastKdf)).rejects.toBeInstanceOf(DecryptError);
    const auth = await sendAuth(fromB64u(s.key), "open sesame", fromB64u(s.passwordSalt!), fastKdf);
    expect(b64u(await sha256(fromB64u(auth)))).toBe(s.authHash);
    const bad = await sendAuth(fromB64u(s.key), "wrong", fromB64u(s.passwordSalt!), fastKdf);
    expect(b64u(await sha256(fromB64u(bad)))).not.toBe(s.authHash);
  });

  it("rejects a tampered ciphertext", async () => {
    const s = await sealSend({ text: "x" }, undefined, fastKdf);
    const ct = fromB64u(s.ciphertext);
    ct[ct.length - 1]! ^= 1;
    await expect(openSend(s.id, s.key, b64u(ct), undefined, undefined, fastKdf)).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("Recovery Key", () => {
  it("round-trips leniently (case, dashes, O/I/L confusables)", () => {
    const rk = generateRecoveryKey();
    const f = formatRecoveryKey(rk);
    expect(f).toMatch(/^PPR1-/);
    expect(parseRecoveryKey(f.toLowerCase().replace(/-/g, " "))).toEqual(rk);
    expect(parseRecoveryKey(f.replace(/0/g, "O").replace(/1/g, "l"))).toEqual(rk);
  });

  it("rejects bad prefix, length and checksum", () => {
    const f = formatRecoveryKey(generateRecoveryKey());
    expect(() => parseRecoveryKey(f.replace("PPR1", "PPX1"))).toThrow(SecretKeyFormatError);
    expect(() => parseRecoveryKey(f.slice(0, -1))).toThrow(SecretKeyFormatError);
    const last = f.at(-2) === "Z" ? "Y" : "Z";
    expect(() => parseRecoveryKey(f.slice(0, -2) + last + f.at(-1))).toThrow(SecretKeyFormatError);
    expect(() => formatRecoveryKey(new Uint8Array(31))).toThrow(RangeError);
  });

  it("wrapped AK is bound to the user id", async () => {
    const rk = generateRecoveryKey();
    const ak = randomBytes(32);
    const w = await wrapAkForRecovery(rk, ak, "user-a");
    await expect(unwrapAkWithRecovery(rk, w, "user-a")).resolves.toEqual(ak);
    await expect(unwrapAkWithRecovery(rk, w, "user-b")).rejects.toBeInstanceOf(DecryptError);
    await expect(unwrapAkWithRecovery(generateRecoveryKey(), w, "user-a")).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("Secret Key parsing", () => {
  it("rejects invalid characters, lengths and checksums", () => {
    const f = formatSecretKey(generateSecretKey());
    expect(() => parseSecretKey(f.replace("PP1", "PP2"))).toThrow(SecretKeyFormatError);
    expect(() => parseSecretKey(f + "0")).toThrow(SecretKeyFormatError);
    expect(() => parseSecretKey(f.slice(0, -1) + "U")).toThrow(SecretKeyFormatError);
    const last = f.at(-2) === "Z" ? "Y" : "Z";
    expect(() => parseSecretKey(f.slice(0, -2) + last + f.at(-1))).toThrow(SecretKeyFormatError);
    expect(() => formatSecretKey(new Uint8Array(15))).toThrow(RangeError);
    expect(() => fromBase32("0000", 4)).toThrow(SecretKeyFormatError);
  });
});

describe("OPAQUE password input", () => {
  it("normalizes NFKC and rejects bad inputs", () => {
    const sk = generateSecretKey();
    expect(opaquePassword("ｐａｓｓ", sk)).toBe(opaquePassword("pass", sk));
    expect(opaquePassword("pass", sk)).not.toBe(opaquePassword("pass", generateSecretKey()));
    expect(() => opaquePassword("", sk)).toThrow();
    expect(() => opaquePassword("pass", new Uint8Array(8))).toThrow(RangeError);
  });
});

describe("hybrid seal misuse", () => {
  it("fails closed on truncated, garbage or mis-bound ciphertexts", async () => {
    const kp = generateEncKeyPair();
    const ad = aad("test", "ctx");
    const sealed = await seal(kp.publicKey, utf8("k"), ad);
    await expect(open(kp.secretKey, sealed.subarray(0, XWING_CT_LEN), ad)).rejects.toBeInstanceOf(DecryptError);
    await expect(open(kp.secretKey, randomBytes(XWING_CT_LEN + 40), ad)).rejects.toBeInstanceOf(DecryptError);
    await expect(open(kp.secretKey, sealed, aad("test", "other"))).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("signed manifest misuse", () => {
  const m: Manifest = {
    vaultId: "v1",
    version: 1,
    prevHash: "",
    keyVersion: 1,
    keyCommit: "c",
    members: [],
  } as unknown as Manifest;

  it("rejects malformed signatures and wrong signers", () => {
    const owner = generateSignKeyPair();
    const s = signManifest(m, owner.secretKey);
    expect(verifyManifest(s, owner.publicKey)).toBe(true);
    expect(verifyManifest({ ...s, sig: "!!" }, owner.publicKey)).toBe(false);
    expect(verifyManifest(s, generateSignKeyPair().publicKey)).toBe(false);
    expect(verifyManifest({ ...s, m: { ...s.m, version: 2 } }, owner.publicKey)).toBe(false);
  });
});

describe("attachments misuse", () => {
  it("rejects short, truncated and re-bound blobs", async () => {
    const fk = randomBytes(32);
    const blob = await encryptFile(fk, "a1", randomBytes(70_000));
    await expect(decryptFile(fk, "a1", blob.subarray(0, 10))).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptFile(fk, "a1", blob.subarray(0, blob.length - 1))).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptFile(fk, "a2", blob)).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("item keys misuse", () => {
  it("rejects cross-vault rewrap and wrong-version decryption", async () => {
    const vk = await createVaultKey("v1");
    const other = await createVaultKey("v2");
    const enc = await encryptItem(vk, "i1", 1, { title: "x" });
    await expect(rewrapItemKey(vk, other, "i1", enc.wrappedKey)).rejects.toThrow("vault mismatch");
    await expect(decryptItem(vk, { ...enc, version: 2 })).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptItem(other, enc)).rejects.toBeInstanceOf(DecryptError);
    await expect(encryptItem(vk, "i1", 0, {})).rejects.toThrow(RangeError);
  });
});
