import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { auditExtension } from "./ext-audit.mjs";

const base = "https://pass.example.com";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const ID = "{2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60}";
const XPI = "signed firefox package";
const ZIP = "chrome package";

function instance(over = {}) {
  const index = {
    version: "0.2.0.3",
    files: [
      { browser: "firefox", name: "paopass-0.2.0.3.xpi", sha256: sha(XPI), size: XPI.length, signed: true },
      { browser: "chrome", name: "paopass-0.2.0.3-chrome.zip", sha256: sha(ZIP), size: ZIP.length },
    ],
  };
  const updates = {
    addons: {
      [ID]: { updates: [{ version: "0.2.0.3", update_link: `${base}/ext/paopass-0.2.0.3.xpi`, update_hash: `sha256:${sha(XPI)}` }] },
    },
  };
  const files = {
    "/ext/index.json": { body: JSON.stringify(index), type: "application/json" },
    "/ext/firefox/updates.json": { body: JSON.stringify(updates), type: "application/json" },
    "/ext/paopass-0.2.0.3.xpi": { body: XPI, type: "application/x-xpinstall" },
    "/ext/paopass-0.2.0.3-chrome.zip": { body: ZIP, type: "application/zip" },
    ...over,
  };
  const asked = [];
  const fetch = async (url) => {
    const u = new URL(url);
    asked.push(u.href);
    const f = u.origin === base ? files[u.pathname] : undefined;
    // An unknown path gets the vault's index.html, as on a real instance.
    const r = f ?? { body: "<!doctype html>", type: "text/html" };
    return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": r.type, "cache-control": r.cache ?? "no-cache" } });
  };
  return { fetch, asked };
}
const byStatus = (rs, s) => rs.filter((r) => r.status === s).map((r) => r.name);

describe("auditExtension (audit:prod, /ext/)", () => {
  it("passes when every listed package is served as listed, with the right types", async () => {
    const rs = await auditExtension({ base, fetch: instance().fetch });
    assert.deepEqual(byStatus(rs, "fail"), []);
    assert.deepEqual(byStatus(rs, "warn"), []);
    assert.ok(rs.some((r) => r.name.includes("paopass-0.2.0.3.xpi") && r.status === "pass"));
  });

  it("is only informative when the instance publishes no packages", async () => {
    const rs = await auditExtension({ base, fetch: instance({ "/ext/index.json": undefined }).fetch });
    assert.deepEqual(
      rs.map((r) => r.status),
      ["info"],
    );
  });

  it("fails when a served package differs from index.json or updates.json", async () => {
    const rs = await auditExtension({
      base,
      fetch: instance({ "/ext/paopass-0.2.0.3.xpi": { body: "swapped", type: "application/x-xpinstall" } }).fetch,
    });
    assert.ok(byStatus(rs, "fail").some((n) => n.includes("paopass-0.2.0.3.xpi")));
    assert.ok(byStatus(rs, "fail").some((n) => n.includes("updates.json")));
  });

  it("fails on a wrong content type and an update link to another host; warns on caching", async () => {
    const updates = {
      addons: { [ID]: { updates: [{ version: "9", update_link: "https://evil.example/x.xpi", update_hash: "sha256:00" }] } },
    };
    const { fetch, asked } = instance({
      "/ext/paopass-0.2.0.3-chrome.zip": { body: ZIP, type: "text/html" },
      "/ext/firefox/updates.json": { body: JSON.stringify(updates), type: "application/json", cache: "max-age=86400" },
    });
    const rs = await auditExtension({ base, fetch });
    assert.ok(byStatus(rs, "fail").some((n) => n.includes("application/zip")));
    assert.ok(byStatus(rs, "fail").some((n) => n.includes("this instance")));
    assert.ok(byStatus(rs, "warn").some((n) => n.includes("no-cache")));
    // Nothing is fetched from anywhere but the instance.
    assert.ok(asked.every((u) => u.startsWith(`${base}/`)));
  });

  it("refuses odd names in index.json without fetching them", async () => {
    const index = { version: "1", files: [{ browser: "chrome", name: "../../api/v1/health", sha256: "0".repeat(64), size: 1 }] };
    const { fetch, asked } = instance({ "/ext/index.json": { body: JSON.stringify(index), type: "application/json" } });
    const rs = await auditExtension({ base, fetch });
    assert.ok(byStatus(rs, "fail").length > 0);
    assert.ok(!asked.some((u) => u.includes("health")));
  });
});
