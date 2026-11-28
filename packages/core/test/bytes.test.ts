import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { b64u, equalBytes, fromB64u, lp } from "../src/crypto/bytes.ts";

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
