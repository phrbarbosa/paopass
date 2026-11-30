/**
 * Exposes build metadata to the app (Settings → About) and writes /build-info.json with the
 * SHA-256 of every emitted asset, so anyone can compare a running instance against a release
 * (reproducible builds: `pnpm run repro`).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";

function git(...args: string[]): string {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function buildInfoPlugin(): Plugin {
  const commit = process.env.PAOPASS_COMMIT ?? git("rev-parse", "HEAD");
  // SOURCE_DATE_EPOCH (reproducible-builds.org) pins the timestamp; default: commit time.
  const epoch = Number(process.env.SOURCE_DATE_EPOCH ?? (git("log", "-1", "--format=%ct") || 0));
  const info = { version: process.env.npm_package_version ?? "0.0.0", commit, builtAt: new Date(epoch * 1000).toISOString() };
  let outDir = "";
  return {
    name: "paopass-build-info",
    resolveId: (id) => (id === "virtual:build-info" ? "\0virtual:build-info" : null),
    load: (id) => (id === "\0virtual:build-info" ? `export default ${JSON.stringify(info)};` : null),
    configResolved(c) {
      outDir = c.build.outDir;
    },
    // After everything (bundle, index.html, public/ files such as sw.js and _headers) is on disk.
    closeBundle() {
      if (!outDir || !existsSync(outDir)) return;
      const files: Record<string, string> = {};
      (function walk(dir: string) {
        for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
          const f = d.name;
          const p = join(dir, f);
          // ext/: the instance's extension packages (vite/ext.ts), listed in ext/index.json instead.
          if (d.isDirectory()) {
            if (dir !== outDir || f !== "ext") walk(p);
          } else if (f !== "build-info.json") files[relative(outDir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
        }
      })(outDir);
      writeFileSync(join(outDir, "build-info.json"), JSON.stringify({ ...info, files }, null, 2) + "\n");
    },
  };
}
