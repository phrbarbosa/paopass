/**
 * Exposes build metadata to the app (Settings → About) and writes /build-info.json with the
 * SHA-256 of every emitted asset, so anyone can compare a running instance against a release
 * (reproducible builds: `pnpm run repro`).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  return {
    name: "paopass-build-info",
    resolveId: (id) => (id === "virtual:build-info" ? "\0virtual:build-info" : null),
    load: (id) => (id === "\0virtual:build-info" ? `export default ${JSON.stringify(info)};` : null),
    generateBundle(_opts, bundle) {
      const assets: Record<string, string> = {};
      for (const [name, chunk] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        const data = chunk.type === "chunk" ? chunk.code : chunk.source;
        assets[name] = createHash("sha256").update(data).digest("hex");
      }
      this.emitFile({ type: "asset", fileName: "build-info.json", source: JSON.stringify({ ...info, assets }, null, 2) });
    },
  };
}
