import { describe, expect, it } from "vitest";
import { DecryptError, aad } from "../src/crypto/aead.ts";
import { utf8 } from "../src/crypto/bytes.ts";
import { XWING_PK_LEN, generateEncKeyPair, open, seal } from "../src/crypto/seal.ts";
import { fingerprint, generateSignKeyPair, sign, verify } from "../src/crypto/sign.ts";

describe("hybrid seal (X-Wing)", () => {
  it("round-trips to the right recipient only", async () => {
    const alice = generateEncKeyPair();
    const bob = generateEncKeyPair();
    expect(alice.publicKey.length).toBe(XWING_PK_LEN);
    const pt = utf8("vault key bytes");
    const sealed = await seal(alice.publicKey, pt, aad("vault-key", "v", "alice", "1"));
    expect(await open(alice.secretKey, sealed, aad("vault-key", "v", "alice", "1"))).toEqual(pt);
    await expect(open(bob.secretKey, sealed, aad("vault-key", "v", "alice", "1"))).rejects.toBeInstanceOf(DecryptError);
    await expect(open(alice.secretKey, sealed, aad("vault-key", "v", "bob", "1"))).rejects.toBeInstanceOf(DecryptError);
    const t = sealed.slice();
    t[10]! ^= 1;
    await expect(open(alice.secretKey, t, aad("vault-key", "v", "alice", "1"))).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("Ed25519", () => {
  it("verifies and enforces domain separation", () => {
    const k = generateSignKeyPair();
    const msg = utf8("manifest");
    const sig = sign(k.secretKey, "paopass/v1/manifest", msg);
    expect(verify(k.publicKey, "paopass/v1/manifest", msg, sig)).toBe(true);
    expect(verify(k.publicKey, "paopass/v1/other", msg, sig)).toBe(false);
    expect(verify(generateSignKeyPair().publicKey, "paopass/v1/manifest", msg, sig)).toBe(false);
    expect(verify(k.publicKey, "paopass/v1/manifest", msg, new Uint8Array(3))).toBe(false);
  });

  it("fingerprints are stable and 8×5 digits", () => {
    const enc = new Uint8Array(XWING_PK_LEN).fill(7);
    const sig = new Uint8Array(32).fill(9);
    const f = fingerprint("user-1", enc, sig);
    expect(f).toMatch(/^(\d{5} ){7}\d{5}$/);
    expect(f).toBe(fingerprint("user-1", enc, sig));
    expect(f).not.toBe(fingerprint("user-2", enc, sig));
    expect(f).toMatchSnapshot();
  });
});
