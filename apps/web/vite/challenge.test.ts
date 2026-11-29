import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { challengeOrigin, withFrameSrc } from "./challenge.ts";

const headers = readFileSync(join(import.meta.dirname, "../public/_headers"), "utf8");
const csp = (h: string) => /^\s*Content-Security-Policy:\s*(.*)$/m.exec(h)![1]!;

describe("PAOPASS_CHALLENGE_ORIGIN", () => {
  it("accepts an https origin (and loopback http for development)", () => {
    expect(challengeOrigin("https://verify.example.com")).toBe("https://verify.example.com");
    expect(challengeOrigin(" https://verify.example.com ")).toBe("https://verify.example.com");
    expect(challengeOrigin("http://localhost:8792")).toBe("http://localhost:8792");
    expect(challengeOrigin(undefined)).toBe("");
    expect(challengeOrigin("")).toBe("");
  });

  it("fails the build on anything else", () => {
    for (const bad of [
      "verify.example.com",
      "http://verify.example.com",
      "https://verify.example.com/",
      "https://verify.example.com/path",
      "https://verify.example.com; script-src *",
      "https://*.example.com",
      "javascript:alert(1)",
      "'self'",
    ])
      expect(() => challengeOrigin(bad), bad).toThrow(/PAOPASS_CHALLENGE_ORIGIN/);
  });
});

describe("_headers", () => {
  it("is unchanged without a challenge origin", () => {
    expect(withFrameSrc(headers, "")).toBe(headers);
    expect(csp(headers)).not.toContain("frame-src");
    expect(csp(headers)).toMatch(/^default-src 'none';/);
  });

  it("gets frame-src for exactly that origin, nothing else changes", () => {
    const out = withFrameSrc(headers, "https://verify.example.com");
    expect(csp(out)).toContain("; frame-src https://verify.example.com; frame-ancestors 'none';");
    expect(csp(out).replace(" frame-src https://verify.example.com;", "")).toBe(csp(headers));
    expect(out.replace(csp(out), "")).toBe(headers.replace(csp(headers), ""));
    // COEP and the other isolation headers stay.
    expect(out).toContain("Cross-Origin-Embedder-Policy: require-corp");
    expect(out).toContain("X-Frame-Options: DENY");
  });

  it("refuses a template that already has frame-src", () => {
    expect(() => withFrameSrc(withFrameSrc(headers, "https://a.example"), "https://b.example")).toThrow(/frame-src/);
  });
});
