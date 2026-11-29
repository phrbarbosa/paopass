import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { b64, b64u, equalBytes, fromB64, fromB64u, lp } from "../src/crypto/bytes.ts";

describe("standard base64 (attachment files in exports)", () => {
  it("matches Node's encoder, round-trips every length, and rejects malformed input", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 100, 70_000]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) & 0xff);
      expect(b64(b)).toBe(Buffer.from(b).toString("base64"));
      expect(fromB64(b64(b))).toEqual(b);
    }
    for (const s of ["A", "AA=", "A===", "AA AA", "AA-_", "====", "AB=A", "AB=="]) expect(() => fromB64(s)).toThrow();
  });
});

describe("base64url", () => {
  it("matches Node's encoder and round-trips", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (b) => {
        const s = b64u(b);
        expect(s).toBe(Buffer.from(b).toString("base64url"));
        expect(equalBytes(fromB64u(s), b)).toBe(true);
      }),
    );
  });
  it("rejects invalid and non-canonical input", () => {
    expect(() => fromB64u("a")).toThrow();
    expect(() => fromB64u("ab+c")).toThrow();
    expect(() => fromB64u("AB")).toThrow(); // trailing bits set
    expect(fromB64u("AA")).toEqual(new Uint8Array([0]));
  });
});

describe("lp", () => {
  it("is injective across splits", () => {
    const a = new Uint8Array([...lp("ab"), ...lp("c")]);
    const b = new Uint8Array([...lp("a"), ...lp("bc")]);
    expect(equalBytes(a, b)).toBe(false);
  });
});
