// audit:prod, optional: the extension packages an instance publishes (pnpm run
// provision-extension). When /ext/index.json is there, every package it lists must be served
// with the hash it lists and the type browsers need, and updates.json must only point Firefox at
// packages on this instance whose hashes match. A mismatch means the files on the instance are
// not the ones the operator provisioned (Firefox would still refuse a package Mozilla didn't
// sign for this add-on, but a Chrome zip has no such check).
import { createHash } from "node:crypto";

const NAME = /^paopass-\d{1,9}(?:\.\d{1,9}){0,3}(?:\.xpi|-chrome\.zip)$/;
const TYPES = { xpi: "application/x-xpinstall", zip: "application/zip" };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

/**
 * @param {{ base: string, fetch: typeof fetch }} o
 * @returns {Promise<{ name: string, status: "pass" | "warn" | "fail" | "info", detail?: string }[]>}
 */
export async function auditExtension({ base, fetch }) {
  const out = [];
  const add = (name, status, detail = "") => out.push({ name, status, detail });
  // Like a page's fetch(), so a missing file isn't answered with the vault's HTML by mistake for a navigation.
  const get = (path) =>
    fetch(`${base}${path}`, { redirect: "manual", headers: { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" } }).catch(() => null);
  const isJson = (r) => !!r?.ok && (r.headers.get("content-type") ?? "").includes("application/json");

  const idx = await get("/ext/index.json");
  if (!isJson(idx)) {
    add("extension packages", "info", "none published (pnpm run provision-extension)");
    return out;
  }
  let index;
  try {
    index = await idx.json();
  } catch {
    add("/ext/index.json is valid JSON", "fail");
    return out;
  }
  add(
    "/ext/index.json is no-cache",
    idx.headers.get("cache-control") === "no-cache" ? "pass" : "warn",
    idx.headers.get("cache-control") ?? "missing",
  );

  const served = new Map();
  async function check(name) {
    if (served.has(name)) return served.get(name);
    const r = await get(`/ext/${name}`);
    const v = r?.ok
      ? { hash: sha256(Buffer.from(await r.arrayBuffer())), type: (r.headers.get("content-type") ?? "").split(";")[0].trim() }
      : null;
    served.set(name, v);
    return v;
  }

  const files = Array.isArray(index?.files) ? index.files : [];
  if (!files.length) add("/ext/index.json lists packages", "fail", "no files");
  for (const f of files) {
    const name = String(f?.name ?? "");
    if (!NAME.test(name)) {
      add(`index.json entry "${name.slice(0, 60)}" is a package name`, "fail", "not fetched");
      continue;
    }
    const got = await check(name);
    if (!got) {
      add(`${name} is served`, "fail", "missing");
      continue;
    }
    add(
      `${name} matches index.json`,
      got.hash === f.sha256 ? "pass" : "fail",
      got.hash === f.sha256 ? `sha256 ${got.hash.slice(0, 16)}…` : `served ${got.hash.slice(0, 16)}…`,
    );
    const want = name.endsWith(".xpi") ? TYPES.xpi : TYPES.zip;
    add(`${name} served as ${want}`, got.type === want ? "pass" : "fail", got.type || "no type");
    if (f.browser === "firefox")
      add(
        "Firefox package signed by Mozilla",
        f.signed === true ? "pass" : "warn",
        f.signed === true ? "" : "index.json says unsigned (a --no-sign dry run?)",
      );
  }

  const up = await get("/ext/firefox/updates.json");
  if (!isJson(up)) {
    if (files.some((f) => f?.browser === "firefox")) add("/ext/firefox/updates.json is served", "fail", "missing: Firefox can't update");
    return out;
  }
  add(
    "updates.json is no-cache",
    up.headers.get("cache-control") === "no-cache" ? "pass" : "warn",
    up.headers.get("cache-control") ?? "missing",
  );
  let updates;
  try {
    updates = Object.values((await up.json())?.addons ?? {}).flatMap((a) => (Array.isArray(a?.updates) ? a.updates : []));
  } catch {
    add("updates.json is valid JSON", "fail");
    return out;
  }
  for (const u of updates) {
    let link;
    try {
      link = new URL(u.update_link);
    } catch {
      link = null;
    }
    const name = link?.pathname.startsWith("/ext/") ? link.pathname.slice(5) : "";
    if (!link || link.origin !== base || !NAME.test(name)) {
      add(`updates.json ${u?.version}: link on this instance`, "fail", String(u?.update_link).slice(0, 80));
      continue;
    }
    const got = await check(name);
    const ok = !!got && u.update_hash === `sha256:${got.hash}`;
    add(`updates.json ${u.version}: ${name} hash matches`, ok ? "pass" : "fail", got ? "" : "missing");
  }
  return out;
}
