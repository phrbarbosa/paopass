import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";
import { buildInfoPlugin } from "./build-info.ts";
import { copyExtPackages } from "./ext.ts";

const dir = mkdtempSync(join(tmpdir(), "paopass-ext-plugin-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function files(root: string, list: Record<string, string>) {
  for (const [p, body] of Object.entries(list)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}
const walk = (d: string) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => !f.endsWith("firefox")).sort();

describe("extension packages (apps/web/ext, from provision-extension) → dist/ext", () => {
  it("copies the packages and manifests provision-extension writes, and nothing else", () => {
    const src = files(join(dir, "src"), {
      "index.json": "{}",
      "firefox/updates.json": "{}",
      "paopass-0.2.0.3.xpi": "x",
      "paopass-0.2.0.3-chrome.zip": "z",
      "notes.html": "<script>alert(1)</script>",
      "firefox/other.json": "{}",
      "sub/paopass-0.2.0.3.xpi": "x",
      ".DS_Store": "",
    });
    const out = join(dir, "dist");
    expect(copyExtPackages(src, out).sort()).toEqual([
      "firefox/updates.json",
      "index.json",
      "paopass-0.2.0.3-chrome.zip",
      "paopass-0.2.0.3.xpi",
    ]);
    expect(walk(join(out, "ext"))).toEqual(["firefox/updates.json", "index.json", "paopass-0.2.0.3-chrome.zip", "paopass-0.2.0.3.xpi"]);
  });

  it("does nothing when the instance has no packages", () => {
    expect(copyExtPackages(join(dir, "missing"), join(dir, "dist-none"))).toEqual([]);
  });

  it("keeps them out of build-info.json: they belong to the instance, not to the reproducible vault build", () => {
    const out = files(join(dir, "dist-info"), {
      "index.html": "<html>",
      "assets/a.js": "a",
      "ext/index.json": "{}",
      "ext/paopass-1.xpi": "x",
    });
    const p = buildInfoPlugin() as unknown as { configResolved: (c: unknown) => void; closeBundle: () => void };
    p.configResolved({ build: { outDir: out } });
    p.closeBundle();
    const info = JSON.parse(readFileSync(join(out, "build-info.json"), "utf8")) as { files: Record<string, string> };
    expect(Object.keys(info.files).sort()).toEqual(["assets/a.js", "index.html"]);
  });
});

describe("serving /ext/", () => {
  it("is static assets: the Worker (API guards, deny-all CSP, no-store) never sees /ext/ or /extension", () => {
    const cfg = readFileSync(join(import.meta.dirname, "../../server/wrangler.jsonc"), "utf8");
    const first = JSON.parse(/"run_worker_first":\s*(\[[^\]]*\])/.exec(cfg)![1]!) as string[];
    expect(first.length).toBeGreaterThan(0);
    for (const p of first)
      expect(["/ext/x.xpi", "/ext/index.json", "/extension"].some((u) => u.startsWith(p.replace(/\*$/, "")))).toBe(false);
    expect(cfg).toMatch(/"directory": "\.\.\/web\/dist"/);
  });

  it("_headers: no-cache, so a new updates.json or index.json is seen at once", () => {
    const headers = readFileSync(join(import.meta.dirname, "../public/_headers"), "utf8");
    expect(headers).toMatch(/^\/ext\/\*\n {2}Cache-Control: no-cache$/m);
  });

  it("the service worker leaves /ext/ to the network (Firefox's install prompt, downloads)", () => {
    const code = readFileSync(join(import.meta.dirname, "../public/sw.js"), "utf8");
    const handlers: Record<string, (e: unknown) => void> = {};
    const self = {
      location: { origin: "https://pass.example.com" },
      addEventListener: (t: string, h: (e: unknown) => void) => (handlers[t] = h),
    };
    const caches = { match: () => Promise.resolve(undefined), open: () => Promise.resolve({ put: () => {} }) };
    runInNewContext(code, { self, URL, caches, fetch: () => Promise.reject(new Error("no network")) });
    const handled = (path: string, mode = "navigate") => {
      let responded = false;
      handlers.fetch!({ request: { url: `https://pass.example.com${path}`, method: "GET", mode }, respondWith: () => (responded = true) });
      return responded;
    };
    expect(handled("/items")).toBe(true);
    for (const p of ["/ext/paopass-0.2.0.3.xpi", "/ext/paopass-0.2.0.3-chrome.zip", "/ext/index.json", "/ext/firefox/updates.json"]) {
      expect(handled(p), p).toBe(false);
      expect(handled(p, "cors"), p).toBe(false);
    }
  });
});
