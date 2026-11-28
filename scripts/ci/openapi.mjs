#!/usr/bin/env node
// Generate a minimal OpenAPI 3 description of the Worker API by reading the Hono route
// declarations. Used by the OWASP ZAP API scan (every route gets probed, authenticated or not).
//   node scripts/ci/openapi.mjs <base-url> > reports/openapi.json
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const src = new URL("../../apps/server/src/", import.meta.url).pathname;
const base = process.argv[2] ?? "http://localhost:8790";
const index = readFileSync(join(src, "index.ts"), "utf8");

// router variable -> mount prefixes
const mounts = new Map();
for (const m of index.matchAll(/api\.route\("([^"]+)",\s*(\w+)\)/g)) mounts.set(m[2], [...(mounts.get(m[2]) ?? []), m[1]]);

const paths = {};
const add = (method, path) => {
  const oaPath = "/api/v1" + path.replace(/:(\w+)/g, "{$1}").replace(/\/$/, "");
  const params = [...oaPath.matchAll(/\{(\w+)\}/g)].map((p) => ({ name: p[1], in: "path", required: true, schema: { type: "string" } }));
  const op = { responses: { default: { description: "response" } }, parameters: params };
  if (method !== "get" && method !== "delete")
    op.requestBody = { content: { "application/json": { schema: { type: "object", additionalProperties: true } } } };
  (paths[oaPath] ??= {})[method] = op;
};
add("get", "/health");
for (const f of readdirSync(join(src, "routes"))) {
  const code = readFileSync(join(src, "routes", f), "utf8");
  for (const r of code.matchAll(/^(\w+)\.(get|post|put|delete|patch)\(\s*"([^"]*)"/gm)) {
    for (const prefix of mounts.get(r[1]) ?? []) add(r[2], prefix + r[3]);
  }
}
const doc = { openapi: "3.0.3", info: { title: "PaoPass API", version: "1" }, servers: [{ url: base }], paths };
process.stdout.write(JSON.stringify(doc, null, 2) + "\n");
console.error(`openapi: ${Object.keys(paths).length} paths`);
