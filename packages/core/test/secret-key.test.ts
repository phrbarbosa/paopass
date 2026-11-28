import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { SecretKeyFormatError, formatSecretKey, generateSecretKey, parseSecretKey } from "../src/crypto/secret-key.ts";

describe("Secret Key", () => {
  it("has a stable format (test vector)", () => {
    const sk = new Uint8Array(16).map((_, i) => i);
    const s = formatSecretKey(sk);
    expect(s).toMatch(/^PP1(-[0-9A-HJKMNP-TV-Z]{5}){5}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(s).toMatchSnapshot();
  });

  it("round-trips and tolerates human formatting", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (sk) => {
        const s = formatSecretKey(sk);
        expect(parseSecretKey(s)).toEqual(sk);
        expect(parseSecretKey(s.toLowerCase().replace(/-/g, " "))).toEqual(sk);
        expect(parseSecretKey(s.replace(/0/g, "O").replace(/1/g, "l"))).toEqual(sk);
      }),
    );
  });

  it("detects typos via checksum", () => {
    const s = formatSecretKey(generateSecretKey());
    const pos = 6;
    const swapped = s.slice(0, pos) + (s[pos] === "A" ? "B" : "A") + s.slice(pos + 1);
    expect(() => parseSecretKey(swapped)).toThrow(SecretKeyFormatError);
    expect(() => parseSecretKey("XX1-" + s.slice(4))).toThrow(SecretKeyFormatError);
    expect(() => parseSecretKey(s.slice(0, -1))).toThrow(SecretKeyFormatError);
  });
});

import {
  formatRecoveryKey,
  generateRecoveryKey,
  parseRecoveryKey,
  recoveryVerifier,
  unwrapAkWithRecovery,
  wrapAkForRecovery,
} from "../src/crypto/recovery.ts";

describe("Recovery key", () => {
  it("round-trips its printed form and wraps the account key", async () => {
    const rk = generateRecoveryKey();
    const s = formatRecoveryKey(rk);
    expect(s).toMatch(/^PPR1(-[0-9A-Z]{5}){11}$/);
    expect(parseRecoveryKey(s.toLowerCase())).toEqual(rk);
    // change a data character (the last one only carries 2 bits plus padding)
    const i = 12;
    expect(() => parseRecoveryKey(s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1))).toThrow(SecretKeyFormatError);
    const ak = new Uint8Array(32).fill(5);
    const w = await wrapAkForRecovery(rk, ak, "u1");
    expect(await unwrapAkWithRecovery(rk, w, "u1")).toEqual(ak);
    await expect(unwrapAkWithRecovery(rk, w, "u2")).rejects.toThrow();
    expect(await recoveryVerifier(rk)).not.toBe(await recoveryVerifier(generateRecoveryKey()));
  });
});
