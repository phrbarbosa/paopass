import { describe, expect, it } from "vitest";
import { allowedWith, fillDecision, fillDecisionNoSite, isLocalHost, linkPlan, sameSite, updateTarget } from "../lib/policy.ts";

const top = (frameUrl: string, matches = true) => fillDecision({ frameUrl, topUrl: frameUrl, isTop: true, matches });
const sub = (frameUrl: string, topUrl: string | undefined, matches = true) => fillDecision({ frameUrl, topUrl, isTop: false, matches });

describe("fill policy", () => {
  it("allows a matching https top frame", () => {
    expect(top("https://login.example.com/signin")).toEqual({ allow: true });
  });

  it("never fills a frame the item does not match, even with confirmation", () => {
    const d = top("https://evil.example/", false);
    expect(d).toEqual({ allow: false, deny: "noMatch" });
    expect(allowedWith(d, true)).toBe(false);
  });

  it("refuses non-web URLs", () => {
    expect(top("about:blank")).toMatchObject({ deny: "badUrl" });
    expect(top(["javascript", "alert(1)"].join(":"))).toMatchObject({ deny: "badUrl" });
    expect(top("not a url")).toMatchObject({ deny: "badUrl" });
  });

  it("allows a same-site iframe (accounts.example.com inside www.example.com)", () => {
    expect(sub("https://accounts.example.com/frame", "https://www.example.com/")).toEqual({ allow: true });
  });

  it("asks before filling a matching iframe embedded by another site", () => {
    const d = sub("https://login.example.com/frame", "https://evil.example/");
    expect(d).toEqual({ allow: false, confirm: "crossSite" });
    expect(allowedWith(d, false)).toBe(false);
    expect(allowedWith(d, true)).toBe(true);
  });

  it("treats look-alike top sites as cross-site", () => {
    expect(sub("https://login.example.com/", "https://example.com.evil.io/")).toMatchObject({ confirm: "crossSite" });
    expect(sub("https://login.example.com/", "https://evil-example.com/")).toMatchObject({ confirm: "crossSite" });
  });

  it("asks when the top frame is unknown", () => {
    expect(sub("https://login.example.com/", undefined)).toMatchObject({ confirm: "crossSite" });
  });

  it("uses the public suffix list: different github.io sites are different sites", () => {
    expect(sameSite("https://alice.github.io/", "https://bob.github.io/")).toBe(false);
    expect(sameSite("https://a.example.co.uk/", "https://b.example.co.uk/")).toBe(true);
  });

  it("asks on plain http, except localhost", () => {
    expect(top("http://example.com/login")).toEqual({ allow: false, confirm: "insecure" });
    expect(top("http://localhost:8080/login")).toEqual({ allow: true });
    expect(top("http://127.0.0.1/login")).toEqual({ allow: true });
    expect(top("http://app.localhost/")).toEqual({ allow: true });
    expect(sub("https://login.example.com/", "http://www.example.com/")).toMatchObject({ confirm: "insecure" });
  });

  it("card/identity fills skip the site check but not the http check", () => {
    expect(fillDecisionNoSite({ frameUrl: "https://js.payments.example/", topUrl: "https://shop.example/", isTop: false })).toEqual({
      allow: true,
    });
    expect(fillDecisionNoSite({ frameUrl: "http://shop.example/", topUrl: "http://shop.example/", isTop: true })).toMatchObject({
      confirm: "insecure",
    });
  });

  it("knows local hosts", () => {
    expect(isLocalHost("localhost")).toBe(true);
    expect(isLocalHost("[::1]")).toBe(true);
    expect(isLocalHost("localhost.evil.com")).toBe(false);
  });
});

describe("updateTarget", () => {
  const personal = { id: "mine", shared: false, username: "ana@example.com", password: "old" };
  const planted = { id: "planted", shared: true, username: "ana@example.com", password: "x" };
  it("prefers the user's own login over a same-username login in a shared vault", () => {
    expect(updateTarget([planted, personal], "ana@example.com")?.id).toBe("mine");
    expect(updateTarget([personal, planted], "ana@example.com")?.id).toBe("mine");
  });
  it("still finds a shared login when it is the only match (the prompt names the vault)", () => {
    expect(updateTarget([planted], "ana@example.com")?.id).toBe("planted");
    expect(updateTarget([planted], "bob@example.com")).toBeUndefined();
    expect(updateTarget([planted], "")?.id).toBe("planted");
    expect(updateTarget([planted, personal], "")).toBeUndefined();
  });
});

describe("linkPlan (\u201cUse here\u201d)", () => {
  const base = { matches: false, saved: [] as string[] };
  it("always asks first, also for a login with no saved website", () => {
    expect(linkPlan({ ...base, pageUrl: "https://intranet.acme.example/login" })).toEqual({
      confirm: { page: "intranet.acme.example", domain: "acme.example", origin: "https://intranet.acme.example", saved: [] },
    });
    expect(linkPlan({ ...base, saved: ["bank.example"], vault: "Family", pageUrl: "https://bank.test/x" })).toEqual({
      confirm: { page: "bank.test", origin: "https://bank.test", saved: ["bank.example"], vault: "Family" },
    });
  });
  it("asks about the exact host it links, with its registrable domain as context", () => {
    // Linking covers this host only, so the question names this host, not the whole domain.
    expect(linkPlan({ ...base, saved: ["bank.example"], pageUrl: "https://promo.bank.example/offer" })).toEqual({
      confirm: { page: "promo.bank.example", domain: "bank.example", origin: "https://promo.bank.example", saved: ["bank.example"] },
    });
    expect(linkPlan({ ...base, pageUrl: "https://Bank.Test:8443/" })).toEqual({
      confirm: { page: "bank.test:8443", origin: "https://bank.test:8443", saved: [] },
    });
  });
  it("links this host only once confirmed for the same origin", () => {
    const pageUrl = "https://intranet.acme.example/login";
    expect(linkPlan({ ...base, pageUrl, confirmOrigin: "https://intranet.acme.example" })).toEqual({
      add: { url: "https://intranet.acme.example", match: "host" },
    });
    expect(linkPlan({ ...base, saved: ["bank.example"], pageUrl: "https://bank.test/", confirmOrigin: "https://bank.test" })).toEqual({
      add: { url: "https://bank.test", match: "host" },
    });
  });
  it("refuses a confirmation given for another page (the tab navigated in between)", () => {
    expect(linkPlan({ ...base, pageUrl: "https://bank.test.evil.example/", confirmOrigin: "https://bank.test" })).toEqual({
      error: "err.expired",
    });
    expect(linkPlan({ ...base, pageUrl: "https://bank.test:8443/", confirmOrigin: "https://bank.test" })).toEqual({ error: "err.expired" });
  });
  it("never links plain http or non-web pages; a matching page needs nothing", () => {
    expect(linkPlan({ ...base, pageUrl: "http://bank.test/", confirmOrigin: "http://bank.test" })).toEqual({ error: "err.linkHttp" });
    expect(linkPlan({ ...base, pageUrl: "chrome://settings" })).toEqual({ error: "err.notForSite" });
    expect(linkPlan({ ...base, pageUrl: undefined })).toEqual({ error: "err.notForSite" });
    expect(linkPlan({ ...base, matches: true, pageUrl: "https://bank.example/" })).toEqual({ linked: true });
  });
});
