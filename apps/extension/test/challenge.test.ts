import { describe, expect, it } from "vitest";
import { challengeAllowed } from "../lib/challenge.ts";
import { isPopupRequest } from "../lib/messages.ts";

describe("challenge origin for a server", () => {
  it("allows a sibling host on the server's registrable domain", () => {
    expect(challengeAllowed("https://verify.example.com", "https://pass.example.com")).toBe(true);
    expect(challengeAllowed("https://verify.example.com", "https://example.com")).toBe(true);
    expect(challengeAllowed("https://verify.family.example.co.uk", "https://pass.example.co.uk")).toBe(true);
    expect(challengeAllowed("http://localhost:8795", "http://localhost:8794")).toBe(true);
  });

  it("refuses other sites, schemes, the server itself and malformed values", () => {
    for (const [c, s] of [
      ["https://verify.evil.example", "https://pass.example.com"],
      ["https://example.com.evil.example", "https://pass.example.com"],
      ["https://evil-example.com", "https://pass.example.com"],
      // Private suffixes: another tenant of workers.dev / pages.dev is another site.
      ["https://someone-else.workers.dev", "https://paopass.me.workers.dev"],
      ["https://attacker.pages.dev", "https://vault.pages.dev"],
      ["http://verify.example.com", "https://pass.example.com"],
      ["https://pass.example.com", "https://pass.example.com"],
      ["https://verify.example.com/path", "https://pass.example.com"],
      ["http://localhost:8795", "https://pass.example.com"],
      ["http://127.0.0.1:8795", "http://127.0.0.1:8794"],
      ["not a url", "https://pass.example.com"],
      ["https://verify.example.com", "not a url"],
    ])
      expect(challengeAllowed(c!, s!), `${c} for ${s}`).toBe(false);
  });
});

describe("login message", () => {
  it("may carry a bot-check token, bounded", () => {
    const base = { t: "login", email: "a@b.c", password: "p", secretKey: "k" };
    expect(isPopupRequest({ ...base, challenge: "XXXX.DUMMY.TOKEN.XXXX" })).toBe(true);
    expect(isPopupRequest({ ...base, code: "123456", challenge: "tok" })).toBe(true);
    expect(isPopupRequest({ ...base, challenge: "x".repeat(2049) })).toBe(false);
    expect(isPopupRequest({ ...base, challenge: 42 })).toBe(false);
  });
});
