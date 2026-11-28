import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { b64u, fromB64u } from "../src/crypto/bytes.ts";
import { SecretKeyFormatError, formatSecretKey, generateSecretKey } from "../src/crypto/secret-key.ts";
import { formatSetupCode, parseSetupCode } from "../src/crypto/setup-code.ts";

// Codes are always generated at runtime: a literal one would trip the paopass-setup-code gitleaks rule.
const sample = () => ({ origin: "https://pass.example.com", email: "ana@example.com", secretKey: formatSecretKey(generateSecretKey()) });

function reason(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof SecretKeyFormatError) return e.reason;
    throw e;
  }
  return undefined;
}

/** Re-encodes a mutated payload with a valid checksum, to reach the checks behind it. */
async function reseal(code: string, mutate: (payload: Uint8Array) => Uint8Array): Promise<string> {
  const { sha256 } = await import("@noble/hashes/sha2.js");
  const raw = fromB64u(code.slice(5));
  const payload = mutate(raw.slice(0, -2));
  const check = sha256(new Uint8Array([...new TextEncoder().encode("paopass/v1/setup-code"), ...payload])).subarray(0, 2);
  return "PPS1-" + b64u(new Uint8Array([...payload, ...check]));
}

describe("device setup code", () => {
  it("round-trips origin, e-mail and Secret Key, normalising them", () => {
    const s = sample();
    const code = formatSetupCode({ ...s, origin: "https://Pass.Example.com/some/path", email: "  Ana@Example.com " });
    expect(code).toMatch(/^PPS1-[A-Za-z0-9_-]+$/);
    expect(parseSetupCode(code)).toEqual(s);
    expect(parseSetupCode(`  ${code.slice(0, 20)}\n${code.slice(20)} `)).toEqual(s);
    expect(parseSetupCode("pps1-" + code.slice(5))).toEqual(s);
  });

  it("round-trips arbitrary inputs and never carries anything but the three fields", () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 16, maxLength: 16 }),
        fc.emailAddress(),
        fc.webUrl({ withQueryParameters: true, withFragments: true }),
        (sk, email, url) => {
          const code = formatSetupCode({ origin: url, email, secretKey: formatSecretKey(sk) });
          const parsed = parseSetupCode(code);
          expect(Object.keys(parsed).sort()).toEqual(["email", "origin", "secretKey"]);
          expect(parsed).toEqual({ origin: new URL(url).origin, email: email.toLowerCase(), secretKey: formatSecretKey(sk) });
        },
      ),
      { numRuns: 200 },
    );
  });

  it("does not contain the master password (it has no field for it)", () => {
    const code = formatSetupCode({ ...sample(), password: "correct horse battery staple" } as never);
    expect(new TextDecoder().decode(fromB64u(code.slice(5)))).not.toContain("correct horse");
  });

  it("rejects typos, other formats and malformed payloads with SecretKeyFormatError", async () => {
    const code = formatSetupCode(sample());
    const flipped = code.slice(0, 12) + (code[12] === "A" ? "B" : "A") + code.slice(13);
    expect(reason(() => parseSetupCode(flipped))).toBe("checksum");
    expect(reason(() => parseSetupCode("PPS1-" + b64u(fromB64u(code.slice(5)).slice(0, -1))))).toBe("checksum");
    expect(reason(() => parseSetupCode("PP1-" + code.slice(5)))).toBe("prefix");
    expect(reason(() => parseSetupCode("PPS1-AAAA"))).toBe("length");
    expect(reason(() => parseSetupCode("PPS1-***"))).toBe("character");
    const cases: [(p: Uint8Array) => Uint8Array, string][] = [
      [(p) => new Uint8Array([2, ...p.subarray(1)]), "version"],
      [(p) => p.subarray(0, p.length - 1), "length"],
      [(p) => new Uint8Array([...p, 0]), "length"],
      [(p) => new Uint8Array([1, 0, 200, ...p.subarray(3)]), "length"],
      [() => new Uint8Array([1, 0, 1, 0x41, 0, 1, 0x40, 0, 16, ...new Uint8Array(16)]), "character"],
    ];
    for (const [mutate, expected] of cases) {
      const bad = await reseal(code, mutate);
      expect(
        reason(() => parseSetupCode(bad)),
        expected,
      ).toBe(expected);
    }
  });

  it("refuses to build a code from bad inputs", () => {
    expect(() => formatSetupCode({ ...sample(), origin: "ftp://pass.example.com" })).toThrow(RangeError);
    expect(() => formatSetupCode({ ...sample(), email: "nobody" })).toThrow(RangeError);
    expect(() => formatSetupCode({ ...sample(), email: `${"a".repeat(600)}@example.com` })).toThrow(RangeError);
    expect(() => formatSetupCode({ ...sample(), secretKey: "PP1-NOPE" })).toThrow(SecretKeyFormatError);
  });
});
