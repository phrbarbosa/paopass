import { describe, expect, it } from "vitest";
import { loginMatches, registrableDomain, urlMatches } from "../src/items/match.ts";

describe("URL matching", () => {
  it("matches the same registrable domain by default", () => {
    expect(urlMatches("https://example.com", undefined, "https://login.example.com/x")).toBe(true);
    expect(urlMatches("example.com", undefined, "https://www.example.com")).toBe(true);
    expect(urlMatches("https://accounts.example.co.uk", undefined, "https://shop.example.co.uk")).toBe(true);
  });

  it("rejects look-alikes and other domains", () => {
    expect(urlMatches("https://example.com", undefined, "https://evil-example.com")).toBe(false);
    expect(urlMatches("https://example.com", undefined, "https://example.com.evil.io")).toBe(false);
    expect(urlMatches("https://example.co.uk", undefined, "https://other.co.uk")).toBe(false);
    // private suffixes (PSL private section) are separate sites
    expect(urlMatches("https://alice.github.io", undefined, "https://mallory.github.io")).toBe(false);
  });

  it("never downgrades https to http and ignores non-web schemes", () => {
    expect(urlMatches("https://example.com", undefined, "http://example.com")).toBe(false);
    expect(urlMatches("http://example.com", undefined, "https://example.com")).toBe(true);
    // eslint-disable-next-line no-script-url -- asserting that script URLs never match
    expect(urlMatches("https://example.com", undefined, "javascript:alert(1)")).toBe(false);
    expect(urlMatches("https://example.com", undefined, "file:///etc/passwd")).toBe(false);
  });

  it("honours host/exact/startsWith/never rules", () => {
    expect(urlMatches("https://a.example.com", "host", "https://b.example.com")).toBe(false);
    expect(urlMatches("https://a.example.com", "host", "https://a.example.com/login")).toBe(true);
    expect(urlMatches("https://example.com/a", "exact", "https://example.com/a")).toBe(true);
    expect(urlMatches("https://example.com/a", "exact", "https://example.com/a/b")).toBe(false);
    expect(urlMatches("https://example.com/app", "startsWith", "https://example.com/app/login")).toBe(true);
    expect(urlMatches("https://example.com", "never", "https://example.com")).toBe(false);
  });

  it("requires exact host for IPs and localhost (incl. port)", () => {
    expect(urlMatches("http://192.168.0.1", undefined, "http://192.168.0.1/admin")).toBe(true);
    expect(urlMatches("http://192.168.0.1", undefined, "http://192.168.0.2")).toBe(false);
    expect(urlMatches("http://localhost:3000", undefined, "http://localhost:4000")).toBe(false);
  });

  it("checks any of an item's URLs", () => {
    const item = {
      type: "login" as const,
      title: "x",
      createdAt: 0,
      updatedAt: 0,
      urls: [{ url: "https://a.com" }, { url: "https://b.com" }],
    };
    expect(loginMatches(item, "https://www.b.com")).toBe(true);
    expect(loginMatches({ ...item, urls: [] }, "https://www.b.com")).toBe(false);
    expect(registrableDomain("https://accounts.google.com/x")).toBe("google.com");
  });
});
