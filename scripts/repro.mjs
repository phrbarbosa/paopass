#!/usr/bin/env node
// Reproducible-build check: builds the web vault and the extension twice from clean output
// directories, with SOURCE_DATE_EPOCH pinned to the commit time, and compares the SHA-256 of
// every file. Any difference fails. The same check runs in .github/workflows/release.yml.
//   pnpm run repro
// To check an instance's extension (its /extension page lists the settings), build the same
// commit with them: PAOPASS_SERVER=https://… PAOPASS_EXT_VERSION=… pnpm run repro prints the
// SHA-256 of the Chrome zip the instance should be offering.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { zipDir } from "../apps/extension/scripts/lib/zip.mjs";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "reports/repro");
const epoch = execFileSync("git", ["log", "-1", "--format=%ct"], { cwd: root, encoding: "utf8" }).trim();
// Default brand unless one is asked for explicitly: release builds are compared as shipped.
const env = {
  ...process.env,
  PAOPASS_BRAND_DIR: process.env.PAOPASS_BRAND_DIR ?? join(root, "branding/default"),
  // The vault as built, without an instance's extension packages (apps/web/ext, vite/ext.ts).
  PAOPASS_EXT_DIR: join(root, "reports/repro/no-ext"),
  SOURCE_DATE_EPOCH: epoch,
  TZ: "UTC",
  LC_ALL: "C",
};
const targets = { web: "apps/web/dist", chrome: "apps/extension/.output/chrome-mv3", firefox: "apps/extension/.output/firefox-mv3" };

function hashes(dir) {
  const map = {};
  (function walk(d) {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else map[relative(dir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  })(dir);
  return map;
}

rmSync(out, { recursive: true, force: true });
const runs = [];
for (const n of [1, 2]) {
  for (const d of Object.values(targets)) rmSync(join(root, d), { recursive: true, force: true });
  execFileSync("pnpm", ["--filter", "@paopass/web", "run", "build"], { cwd: root, env, stdio: "ignore" });
  execFileSync("pnpm", ["--filter", "@paopass/extension", "run", "build"], { cwd: root, env, stdio: "ignore" });
  const run = {};
  for (const [name, d] of Object.entries(targets)) {
    cpSync(join(root, d), join(out, `run${n}`, name), { recursive: true });
    run[name] = hashes(join(root, d));
  }
  runs.push(run);
}

const diffs = [];
for (const name of Object.keys(targets)) {
  const [a, b] = [runs[0][name], runs[1][name]];
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[f] !== b[f]) diffs.push(`${name}/${f}`);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "hashes.json"), JSON.stringify(runs[0], null, 2));
const files = Object.values(runs[0]).reduce((n, m) => n + Object.keys(m).length, 0);
if (diffs.length) {
  console.error(`repro: ${diffs.length} file(s) differ between two builds:\n  ${diffs.join("\n  ")}\n(see reports/repro/run1 vs run2)`);
  process.exit(1);
}
console.log(`repro: ${files} files identical across two clean builds (SOURCE_DATE_EPOCH=${epoch}) → reports/repro/hashes.json`);
// Built for an instance (the settings its /extension page lists): the Chrome zip it hands out is
// this build, zipped reproducibly, so one SHA-256 says whether the two match.
if (process.env.PAOPASS_SERVER) {
  const zip = zipDir(join(out, "run1", "chrome"));
  const name = `paopass-${process.env.PAOPASS_EXT_VERSION || "dev"}-chrome.zip`;
  writeFileSync(join(out, name), zip);
  console.log(`repro: ${name} for ${process.env.PAOPASS_SERVER}: SHA-256 ${createHash("sha256").update(zip).digest("hex")}`);
}
