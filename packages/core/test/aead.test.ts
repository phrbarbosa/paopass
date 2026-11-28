import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { DecryptError, aad, decrypt, encrypt, importKey } from "../src/crypto/aead.ts";
import { hex, randomBytes } from "../src/crypto/bytes.ts";

describe("aad", () => {
  it("has a stable byte encoding (test vector)", () => {
    expect(hex(aad("item", "v1", "i1"))).toBe(
      "70616f706173732f7631" + "00000004" + "6974656d" + "00000002" + "7631" + "00000002" + "6931",
    );
  });
  it("is injective", () => {
    expect(hex(aad("item", "ab", "c"))).not.toBe(hex(aad("item", "a", "bc")));
    expect(hex(aad("item-key", "x"))).not.toBe(hex(aad("item", "-key", "x")));
  });
});

describe("AES-256-GCM sealed box", () => {
  it("round-trips arbitrary data", async () => {
    const key = await importKey(randomBytes(32));
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 2048 }), fc.string(), async (pt, ctx) => {
        const box = await encrypt(key, pt, aad("t", ctx));
        expect(await decrypt(key, box, aad("t", ctx))).toEqual(pt);
      }),
      { numRuns: 50 },
    );
  });

  it("uses a fresh nonce each time", async () => {
    const key = await importKey(randomBytes(32));
    const pt = new Uint8Array([1, 2, 3]);
    expect(hex(await encrypt(key, pt, aad("t")))).not.toBe(hex(await encrypt(key, pt, aad("t"))));
  });

  it("rejects wrong context, wrong key, any bit flip, truncation and unknown versions", async () => {
    const key = await importKey(randomBytes(32));
    const other = await importKey(randomBytes(32));
    const box = await encrypt(key, new Uint8Array(64), aad("item", "vault-a", "item-1"));
    await expect(decrypt(key, box, aad("item", "vault-a", "item-2"))).rejects.toBeInstanceOf(DecryptError);
    await expect(decrypt(other, box, aad("item", "vault-a", "item-1"))).rejects.toBeInstanceOf(DecryptError);
    for (const i of [0, 1, 13, box.length - 1]) {
      const t = box.slice();
      t[i]! ^= 0x01;
      await expect(decrypt(key, t, aad("item", "vault-a", "item-1"))).rejects.toBeInstanceOf(DecryptError);
    }
    await expect(decrypt(key, box.subarray(0, 28), aad("item", "vault-a", "item-1"))).rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects keys of the wrong size", async () => {
    await expect(importKey(randomBytes(16))).rejects.toThrow();
  });
});
