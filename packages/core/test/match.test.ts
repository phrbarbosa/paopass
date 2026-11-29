import { describe, expect, it } from "vitest";
import { loginMatches, loginRelated, registrableDomain, savedDomains, siteKeyword, urlMatches } from "../src/items/match.ts";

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

  it("covers every subdomain with the default rule (one password for *.example.com.br)", () => {
    for (const page of ["https://intranet.example.com.br/login", "https://mail.example.com.br", "https://example.com.br"])
      expect(urlMatches("https://portal.example.com.br", undefined, page)).toBe(true);
    expect(urlMatches("https://portal.example.com.br", undefined, "https://example-com.br")).toBe(false);
    expect(urlMatches("https://portal.example.com.br", undefined, "https://other.com.br")).toBe(false);
  });

  it("extracts the distinctive label of a page's domain", () => {
    expect(siteKeyword("https://intranet.example.com.br/x")).toBe("example");
    expect(siteKeyword("https://accounts.google.com")).toBe("google");
    expect(siteKeyword("http://192.168.0.1")).toBeNull();
    expect(siteKeyword("http://localhost:3000")).toBeNull();
    expect(siteKeyword("https://ab.io")).toBeNull();
    expect(siteKeyword("file:///etc/passwd")).toBeNull();
    // Free hosting suffixes: anyone can register "nubank.netlify.app".
    for (const page of [
      "https://nubank.netlify.app/login",
      "https://bank.pages.dev",
      "https://itau.vercel.app",
      "https://example.github.io",
    ])
      expect(siteKeyword(page)).toBeNull();
  });

  it("does not suggest logins to look-alike pages by substring", () => {
    const base = { type: "login" as const, createdAt: 0, updatedAt: 0 };
    const paypal = { ...base, title: "PayPal", urls: [{ url: "https://www.paypal.com" }] };
    // "pal" is inside "paypal", but it is another site.
    expect(loginRelated(paypal, "https://pal.com.br/signin")).toBe(false);
    expect(loginRelated({ ...base, title: "Itaú" }, "https://ita.com.br")).toBe(false);
    // Hosting suffixes never get suggestions.
    expect(loginRelated({ ...base, title: "Nubank", urls: [{ url: "https://nubank.com.br" }] }, "https://nubank.netlify.app")).toBe(false);
    // Same name under another suffix is still suggested (example.com ↔ example.app): the popup
    // asks for a confirmation naming both domains before linking (savedDomains).
    expect(loginRelated(paypal, "https://paypal.co/signin")).toBe(true);
    expect(savedDomains(paypal)).toEqual(["paypal.com"]);
    expect(savedDomains({ ...base, title: "x" })).toEqual([]);
    // Accents and case in titles.
    expect(loginRelated({ ...base, title: "Itaú Unibanco" }, "https://www.itau.com.br")).toBe(true);
  });

  it("suggests related logins without treating them as matches", () => {
    const base = { type: "login" as const, createdAt: 0, updatedAt: 0 };
    const page = "https://intranet.example.app/login";
    expect(loginRelated({ ...base, title: "Example intranet" }, page)).toBe(true);
    expect(loginRelated({ ...base, title: "Mail", urls: [{ url: "https://example.com" }] }, page)).toBe(true);
    expect(loginRelated({ ...base, title: "Bank" }, page)).toBe(false);
    // Already a match: not a "suggestion".
    expect(loginRelated({ ...base, title: "Example", urls: [{ url: "https://example.app" }] }, page)).toBe(false);
    expect(loginMatches({ ...base, title: "Example intranet" }, page)).toBe(false);
  });
});
