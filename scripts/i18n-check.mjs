#!/usr/bin/env node
// Fails when a string passed to t()/tn() in apps/web has no Portuguese translation, or when an
// id-style key ("kit.explain") has no English text. Run by `pnpm run ci` (step "i18n").
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const src = join(root, "apps/web/src");
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(svelte|ts)$/.test(f) && !p.includes("/locales/")) files.push(p);
  }
})(src);

const keys = new Set();
const str = String.raw`"((?:[^"\\]|\\.)*)"`;
const callT = new RegExp(String.raw`\bt\(\s*` + str, "g");
const callTn = new RegExp(String.raw`\btn\(\s*[^,]+,\s*` + str + String.raw`\s*,\s*` + str, "g");
const labels = /^\s*(?:"[\w.]+"|\w+): \["([^"]+)"/gm; // Activity labels table (quoted or bare keys)
for (const f of files) {
  const code = readFileSync(f, "utf8");
  for (const m of code.matchAll(callT)) keys.add(JSON.parse(`"${m[1]}"`));
  for (const m of code.matchAll(callTn)) {
    keys.add(JSON.parse(`"${m[1]}"`));
    keys.add(JSON.parse(`"${m[2]}"`));
  }
  if (f.endsWith("Activity.svelte")) for (const m of code.matchAll(labels)) keys.add(m[1]);
}

const load = (name) => {
  const code = readFileSync(join(src, "lib/locales", name), "utf8");
  const dict = new Map();
  for (const m of code.matchAll(/^\s*("(?:[^"\\]|\\.)*"|[\w$]+):\s*$/gm)) void m; // multi-line values handled below
  // Parse `"key": "value",` and `key: "value",` entries (values may continue on the next line).
  const re = /^\s*(?:"((?:[^"\\]|\\.)*)"|([\w$]+)):\s*\n?\s*"((?:[^"\\]|\\.)*)",?\s*$/gm;
  for (const m of code.matchAll(re)) dict.set(JSON.parse(`"${m[1] ?? m[2]}"`), m[3]);
  return dict;
};
const pt = load("pt.ts");
const en = load("en.ts");
const missingPt = [...keys].filter((k) => !pt.has(k)).sort();
const missingEn = [...keys].filter((k) => /^[a-z0-9]+\.[a-zA-Z0-9.]+$/.test(k) && !en.has(k)).sort();
const unusedPt = [...pt.keys()].filter((k) => !keys.has(k)).sort();

if (process.argv.includes("--list")) {
  console.log(JSON.stringify({ missingPt, missingEn }, null, 2));
  process.exit(0);
}
if (unusedPt.length) console.warn(`i18n: ${unusedPt.length} unused pt entries (not an error):\n  ${unusedPt.slice(0, 20).join("\n  ")}`);
if (missingPt.length || missingEn.length) {
  if (missingPt.length) console.error(`i18n: ${missingPt.length} strings without a Portuguese translation:\n  ${missingPt.join("\n  ")}`);
  if (missingEn.length) console.error(`i18n: ${missingEn.length} id keys without English text:\n  ${missingEn.join("\n  ")}`);
  process.exit(1);
}
console.log(`i18n: ok (${keys.size} strings)`);
