// Produces a Workers-compatible build of @serenity-kit/opaque.
//
// The upstream ESM bundle embeds its WASM as base64 and compiles it at runtime,
// which the Workers runtime forbids (no dynamic code generation). We extract the
// exact same bytes into a .wasm file (which Wrangler uploads as a pre-compiled
// module) and rewrite the init call to use it. The JS glue is otherwise untouched.
//
// The upstream file is pinned by SHA-256 so a dependency update cannot silently
// change what we ship; bump EXPECTED_SHA256 deliberately after reviewing a release.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_SHA256 = "1e8d56383a77948e453085b6d4f52dcb9645f8bfff32395738b63d3a2e2fcb52";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("@serenity-kit/opaque/package.json"));
const src = readFileSync(join(pkgDir, "esm/index.js"), "utf8");

const sha = createHash("sha256").update(src).digest("hex");
if (EXPECTED_SHA256 !== "PIN_ME" && sha !== EXPECTED_SHA256) {
  console.error(`@serenity-kit/opaque esm/index.js hash mismatch:\n  expected ${EXPECTED_SHA256}\n  got      ${sha}`);
  process.exit(1);
}

const m = src.match(/function wasmData\(imports\)\{return _loadWasmModule\(0, null, '([A-Za-z0-9+/=]+)'(?:, imports)?\);?\}/);
if (!m) {
  console.error("could not locate embedded wasm in @serenity-kit/opaque; upstream layout changed");
  process.exit(1);
}
const wasm = Buffer.from(m[1], "base64");
if (wasm.subarray(0, 4).toString("hex") !== "0061736d") {
  console.error("embedded payload is not a wasm module");
  process.exit(1);
}

let out = src.replace(m[0], "");
const initCall = "__wbg_init({ module_or_path: wasmData() })";
if (!out.includes(initCall)) {
  console.error("could not locate wasm init call; upstream layout changed");
  process.exit(1);
}
out = 'import wasmModule from "./opaque.wasm";\n' + out.replace(initCall, "__wbg_init({ module_or_path: wasmModule })");

const outDir = join(here, "../src/vendor/opaque");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "index.js"), out);
writeFileSync(join(outDir, "opaque.wasm"), wasm);
copyFileSync(join(pkgDir, "index.d.ts"), join(outDir, "index.d.ts"));
console.log(`vendored @serenity-kit/opaque (upstream sha256 ${sha}, wasm ${wasm.length} bytes)`);
