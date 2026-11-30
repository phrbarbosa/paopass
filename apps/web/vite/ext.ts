/**
 * Publishes the instance's own extension packages at /ext/ (Workers static assets).
 *
 * `pnpm run provision-extension` writes them to apps/web/ext/ (gitignored; PAOPASS_EXT_DIR
 * overrides it, for the e2e fixture). They are not in public/ on purpose: Vite would copy them
 * before build-info.json is written, and the vault's reproducible build would then list one
 * instance's packages. They are copied after the bundle instead, and build-info skips ext/;
 * index.json carries their own hashes. Only the names provision-extension writes are copied, so
 * nothing else dropped into that folder ends up on the site.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

const PACKAGE = /^paopass-\d+(\.\d+){0,3}(\.xpi|-chrome\.zip)$/;

/** Copy `src` (apps/web/ext) to `<outDir>/ext`; returns the copied paths, relative to ext/. */
export function copyExtPackages(src: string, outDir: string): string[] {
  if (!existsSync(src)) return [];
  const wanted = readdirSync(src).filter((f) => (f === "index.json" || PACKAGE.test(f)) && statSync(join(src, f)).isFile());
  if (existsSync(join(src, "firefox", "updates.json"))) wanted.push("firefox/updates.json");
  for (const f of wanted) {
    mkdirSync(join(outDir, "ext", f, ".."), { recursive: true });
    copyFileSync(join(src, f), join(outDir, "ext", f));
  }
  return wanted;
}

export function extPlugin(): Plugin {
  const src = resolve(process.env.PAOPASS_EXT_DIR ?? join(import.meta.dirname, "../ext"));
  let outDir = "";
  return {
    name: "paopass-ext",
    apply: "build",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    // writeBundle runs before any closeBundle (build-info), and public/ is on disk by then.
    writeBundle() {
      const copied = copyExtPackages(src, outDir);
      if (copied.length) this.info(`extension packages → ext/: ${copied.join(", ")}`);
    },
  };
}
