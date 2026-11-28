import { describe, expect, it } from "vitest";
import { generatePassphrase, generatePassword, passphraseEntropy, randomInt } from "../src/items/generator.ts";
import { hotp, parseTotp, totp } from "../src/items/totp.ts";
import { searchableText } from "../src/items/model.ts";

const ascii = (s: string) => new TextEncoder().encode(s);

describe("TOTP (RFC 6238 Appendix B vectors)", () => {
  const cases: [number, string, string, "SHA-1" | "SHA-256" | "SHA-512"][] = [
    [59, "94287082", "12345678901234567890", "SHA-1"],
    [59, "46119246", "12345678901234567890123456789012", "SHA-256"],
    [59, "90693936", "1234567890123456789012345678901234567890123456789012345678901234", "SHA-512"],
    [1111111109, "07081804", "12345678901234567890", "SHA-1"],
    [1234567890, "89005924", "12345678901234567890", "SHA-1"],
    [20000000000, "65353130", "12345678901234567890", "SHA-1"],
  ];
  for (const [t, code, secret, algorithm] of cases) {
    it(`${algorithm} @ ${t}`, async () => {
      const r = await totp({ secret: ascii(secret), algorithm, digits: 8, period: 30 }, t * 1000);
      expect(r.code).toBe(code);
    });
  }

  it("HOTP RFC 4226 vectors", async () => {
    const expected = ["755224", "287082", "359152", "969429", "338314"];
    for (let i = 0; i < expected.length; i++) {
      expect(await hotp({ secret: ascii("12345678901234567890"), algorithm: "SHA-1", digits: 6 }, i)).toBe(expected[i]);
    }
  });

  it("parses otpauth URIs, bare secrets and steam", () => {
    const p = parseTotp(
      "otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=60",
    );
    expect(p).toMatchObject({ algorithm: "SHA-256", digits: 8, period: 60, issuer: "ACME Co", account: "john@example.com" });
    expect(parseTotp("jbsw y3dp ehpk 3pxp").secret).toEqual(p.secret);
    expect(parseTotp("steam://JBSWY3DPEHPK3PXP").steam).toBe(true);
    expect(() => parseTotp("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP")).toThrow();
    expect(() => parseTotp("not base32!")).toThrow();
  });

  it("generates 5-char steam codes", async () => {
    const r = await totp(parseTotp("steam://JBSWY3DPEHPK3PXP"), 1_700_000_000_000);
    expect(r.code).toMatch(/^[23456789BCDFGHJKMNPQRTVWXY]{5}$/);
  });
});

describe("generator", () => {
  it("honours length and character sets", () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassword({ length: 16, symbols: true, avoidAmbiguous: true });
      expect(p).toHaveLength(16);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).toMatch(/[^A-Za-z0-9]/);
      expect(p).not.toMatch(/[Il1O0o]/);
    }
    expect(generatePassword({ length: 8, lower: false, upper: false, digits: true })).toMatch(/^\d{8}$/);
    expect(() => generatePassword({ length: 8, lower: false, upper: false, digits: false })).toThrow();
  });

  it("is roughly uniform", () => {
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) counts[randomInt(10)]++;
    for (const c of counts) expect(Math.abs(c - 2000)).toBeLessThan(250);
  });

  it("builds passphrases from the EFF list", () => {
    const p = generatePassphrase({ words: 5, separator: "-", capitalize: true, includeNumber: true });
    expect(p.split("-")).toHaveLength(5);
    expect(p).toMatch(/\d/);
    expect(passphraseEntropy({ words: 5 })).toBeCloseTo(64.6, 1);
  });
});

describe("searchableText", () => {
  it("never includes secrets", () => {
    const s = searchableText({
      type: "login",
      title: "Bank",
      username: "me",
      password: "TOPSECRET",
      totp: "JBSWY3DPEHPK3PXP",
      fields: [{ name: "pin", kind: "hidden", value: "9999" }],
      createdAt: 0,
      updatedAt: 0,
    });
    expect(s).toContain("bank");
    expect(s).not.toContain("topsecret");
    expect(s).not.toContain("9999");
    expect(s).not.toContain("jbswy");
  });
});

import { findReused, pwnedCount, quickStrength } from "../src/items/health.ts";

describe("health", () => {
  it("finds reused passwords", () => {
    const mk = (id: string, password: string) => ({
      id,
      payload: { type: "login" as const, title: id, password, createdAt: 0, updatedAt: 0 },
    });
    expect(findReused([mk("a", "x"), mk("b", "y"), mk("c", "x")])).toEqual([["a", "c"]]);
  });
  it("queries HIBP by 5-char SHA-1 prefix only", async () => {
    let asked = "";
    // sha1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
    const f = (async (url: string) => {
      asked = url;
      return new Response("1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n0000000000000000000000000000000000:0\r\n");
    }) as unknown as typeof fetch;
    expect(await pwnedCount("password", f)).toBe(9545824);
    expect(asked).toBe("https://api.pwnedpasswords.com/range/5BAA6");
    expect(await pwnedCount("something else entirely", f)).toBe(0);
  });
  it("rates strength", () => {
    expect(quickStrength("123")).toBe(0);
    expect(quickStrength("password123")).toBe(0);
    expect(quickStrength("Tr0ub4dor&3")).toBeGreaterThanOrEqual(2);
    expect(quickStrength("correct-horse-battery-staple-9")).toBe(4);
  });
});
