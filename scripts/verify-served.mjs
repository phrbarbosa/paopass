#!/usr/bin/env node
// Does the web vault an instance serves match a build you trust?
//
//   pnpm run verify-served https://pass.example.com <build dir>
//
// <build dir> holds build-info.json: an unpacked release (paopass-web-<tag>.tar.gz) or your own
// reproducible build of the same commit and brand (`pnpm run repro` → reports/repro/run1/web).
// Every file it lists (index.html, sw.js and the hashed assets included) is fetched from the
// instance and hashed. A difference means the server, its Cloudflare account or the edge serves
// other code than that build. It is a point-in-time check: a server could serve other code to
// one person only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compareServed, filesToCheck, servedPath } from "./lib/verify-served.mjs";

const [origin, dir] = process.argv.slice(2).filter((a) => a !== "--");
if (!origin || !dir) {
  console.error("usage: pnpm run verify-served <https://instance> <build dir with build-info.json>");
  process.exit(2);
}
const base = new URL(origin);
let expected;
try {
  expected = filesToCheck(JSON.parse(readFileSync(join(resolve(dir), "build-info.json"), "utf8")));
} catch (e) {
  console.error(`verify-served: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
const result = await compareServed(expected, async (name) => {
  // Workers static assets redirect /index.html to /: ask for the folder, as browsers do.
  const r = await fetch(new URL(servedPath(name), base), { cache: "no-store", redirect: "error" }).catch(() => null);
  if (!r?.ok) return null;
  return createHash("sha256")
    .update(Buffer.from(await r.arrayBuffer()))
    .digest("hex");
});
for (const f of result.differ) console.log(`DIFFERS  ${f}`);
for (const f of result.missing) console.log(`MISSING  ${f}`);
if (result.differ.length || result.missing.length) {
  console.log(`\nverify-served: ${result.differ.length} file(s) differ, ${result.missing.length} not served, of ${result.checked}`);
  process.exit(1);
}
console.log(`verify-served: all ${result.checked} files match the build`);
