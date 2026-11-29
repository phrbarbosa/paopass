import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { handle } from "../src/index.ts";
import { parseParams, type ChallengeEnv } from "../src/page.ts";

const PROD: ChallengeEnv = {
  CHALLENGE_ORIGIN: "https://verify.example.com",
  PARENT_ORIGIN: "https://pass.example.com",
  SITE_KEY: "0x4AAAAAAAexampleKey",
};
const VAULT = PROD.PARENT_ORIGIN;
const CHROME = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const FIREFOX = "moz-extension://0b0c3e57-1a2b-4c3d-8e9f-0123456789ab";

const get = (path: string, env: ChallengeEnv = PROD, init: RequestInit = {}) =>
  handle(new Request(`https://verify.example.com${path}`, init), env);
const q = (o: Record<string, string>) => new URLSearchParams(o);

describe("parameters", () => {
  it("accepts every action, the vault origin and extension pages", () => {
    for (const action of ["login", "register", "recover", "send"])
      expect(parseParams(PROD, q({ action, parent: VAULT }))).toEqual({ action, parent: VAULT, theme: "light", lang: "en" });
    expect(parseParams(PROD, q({ action: "login", parent: CHROME, theme: "dark", lang: "pt" }))).toEqual({
      action: "login",
      parent: CHROME,
      theme: "dark",
      lang: "pt",
    });
    expect(parseParams(PROD, q({ action: "send", parent: FIREFOX }))?.parent).toBe(FIREFOX);
  });

  it("refuses any other parent", () => {
    for (const parent of [
      "https://evil.example",
      "https://pass.example.com.evil.example",
      "https://pass.example.com/",
      "https://pass.example.com:444",
      "http://pass.example.com",
      "HTTPS://PASS.EXAMPLE.COM",
      "https://sub.pass.example.com",
      "*",
      "null",
      "",
      "chrome-extension://",
      "chrome-extension://abc/popup.html",
      "chrome-extension://ABCDEF",
      "safari-web-extension://abc",
      "javascript:alert(1)",
      "chrome-extension://abc def",
    ])
      expect(parseParams(PROD, q({ action: "login", parent })), parent).toBeNull();
    expect(parseParams(PROD, q({ action: "login" }))).toBeNull();
  });

  it("refuses unknown actions, themes, languages and repeated parameters", () => {
    expect(parseParams(PROD, q({ action: "admin", parent: VAULT }))).toBeNull();
    expect(parseParams(PROD, q({ parent: VAULT }))).toBeNull();
    expect(parseParams(PROD, q({ action: "login", parent: VAULT, theme: "auto" }))).toBeNull();
    expect(parseParams(PROD, q({ action: "login", parent: VAULT, lang: "de" }))).toBeNull();
    expect(parseParams(PROD, new URLSearchParams(`action=login&parent=${VAULT}&parent=https://evil.example`))).toBeNull();
    expect(parseParams(PROD, new URLSearchParams(`action=login&action=send&parent=${VAULT}`))).toBeNull();
  });
});

describe("responses", () => {
  const CSP =
    "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; " +
    "style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; " +
    "frame-ancestors https://pass.example.com chrome-extension: moz-extension:";

  it("serve the page with the security headers and no X-Frame-Options", async () => {
    const r = await get(`/?action=login&parent=${encodeURIComponent(VAULT)}&theme=dark&lang=pt`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("content-security-policy")).toBe(CSP);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(r.headers.get("cross-origin-embedder-policy")).toBe("require-corp");
    expect(r.headers.get("strict-transport-security")).toBe("max-age=63072000; includeSubDomains; preload");
    expect(r.headers.get("x-frame-options")).toBeNull();
    const html = await r.text();
    expect(html).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"></script>');
    expect(html).toContain('<script src="/challenge.js"></script>');
    expect(html).toContain('data-action="login"');
    expect(html).toContain('data-parent="https://pass.example.com"');
    expect(html).toContain('data-sitekey="0x4AAAAAAAexampleKey"');
    expect(html).toContain('data-lang="pt-br"');
    expect(html).toContain('lang="pt-BR" class="dark"');
    // No inline script or style anywhere.
    expect(html).not.toMatch(/<script>|<script(?![^>]*\bsrc=)[^>]*>|<style|\sstyle=|\son\w+=/i);
  });

  it("render an error page without any script for a bad parent", async () => {
    for (const path of [
      `/?action=login&parent=${encodeURIComponent("https://evil.example")}`,
      `/?action=steal&parent=${encodeURIComponent(VAULT)}`,
      "/",
    ]) {
      const r = await get(path);
      expect(r.status, path).toBe(400);
      const html = await r.text();
      expect(html).not.toContain("<script");
      expect(html).toContain('role="alert"');
      expect(r.headers.get("content-security-policy")).toBe(CSP);
    }
  });

  it("escape nothing user-controlled into the page", async () => {
    const r = await get(`/?action=login&parent=${encodeURIComponent('"><script>alert(1)</script>')}`);
    expect(r.status).toBe(400);
    expect(await r.text()).not.toContain("alert(1)");
  });

  it("serve the script and styles from the Worker; everything else is 404", async () => {
    const js = await get("/challenge.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    const src = await js.text();
    expect(src).toContain("turnstile.render");
    expect(src).toContain("postMessage(msg, d.parent)");
    expect(src).not.toContain('"*"');
    const css = await get("/challenge.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
    for (const path of ["/index.html", "/api/v1/health", "/challenge.js.map", "/favicon.ico", "/.well-known/security.txt"]) {
      const r = await get(path);
      expect(r.status, path).toBe(404);
      expect(r.headers.get("content-security-policy")).toBe(CSP);
    }
    expect((await get("/", PROD, { method: "POST" })).status).toBe(405);
  });

  it("refuse any other hostname (workers.dev, preview URLs, the vault's)", async () => {
    for (const host of ["https://paopass-challenge.someone.workers.dev", "https://pass.example.com", "https://evil.example"]) {
      const r = await handle(new Request(`${host}/?action=login&parent=${encodeURIComponent(VAULT)}`), PROD);
      expect(r.status, host).toBe(421);
    }
  });

  it("refuse to render with a broken configuration", async () => {
    for (const env of [
      { ...PROD, SITE_KEY: "" },
      { ...PROD, PARENT_ORIGIN: "http://pass.example.com" },
      { ...PROD, CHALLENGE_ORIGIN: "http://verify.example.com" },
    ]) {
      const r = await handle(new Request(`${env.CHALLENGE_ORIGIN}/?action=login&parent=${encodeURIComponent(env.PARENT_ORIGIN)}`), env);
      expect([503, 421]).toContain(r.status);
      expect(await r.text()).not.toContain("<script");
    }
  });

  it("the committed development config serves the test site key on localhost, without HSTS", async () => {
    const worker = (exports as unknown as { default: Fetcher }).default;
    const r = await worker.fetch(`http://localhost:8792/?action=send&parent=${encodeURIComponent("http://localhost:8787")}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("strict-transport-security")).toBeNull();
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors http://localhost:8787 chrome-extension: moz-extension:");
    expect(await r.text()).toContain('data-sitekey="1x00000000000000000000AA"');
  });
});
