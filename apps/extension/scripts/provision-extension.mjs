#!/usr/bin/env node
/**
 * The extension your instance distributes itself (scripts/lib/provision.mjs):
 *
 *   pnpm run provision-extension [--server https://pass.example.com] [--no-sign] [--keep 3] [--out <dir>]
 *   pnpm --filter @paopass/server run deploy
 *
 * Builds Chrome/Edge and Firefox with your instance baked in (from INSTANCE_ORIGIN in
 * apps/server/wrangler.production.jsonc, or --server), has Mozilla sign the Firefox build as an
 * unlisted add-on with your AMO key (~/.amo-credentials, see docs/self-host.md §6; never on the
 * server), and writes the packages to apps/web/ext/ (gitignored), which the web build publishes
 * at https://<instance>/ext/. Your family then installs from https://<instance>/extension;
 * Firefox updates itself from https://<instance>/ext/firefox/updates.json.
 *
 * --no-sign: a dry run that contacts nobody; its Firefox package is unsigned (Firefox refuses
 * it, and updates.json never offers it).
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { provisionExtension } from "./lib/provision.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
try {
  await provisionExtension({
    root,
    repo: join(root, "../.."),
    args: process.argv.slice(2),
    exec: (cmd, args, o = {}) => execFileSync(cmd, args, o),
  });
} catch (e) {
  console.error(`✖ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
