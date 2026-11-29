#!/usr/bin/env node
/**
 * Build the Firefox extension and have Mozilla sign it as an *unlisted* add-on: a private .xpi
 * that regular Firefox installs permanently, never published on addons.mozilla.org.
 *
 *   pnpm --filter @paopass/extension run sign:firefox
 *
 * Credentials: https://addons.mozilla.org/developers/addon/api/key/ ("JWT issuer" and "JWT
 * secret"), in a file readable only by you (default ~/.amo-credentials, or AMO_CREDENTIALS=path):
 *
 *   WEB_EXT_API_KEY=user:12345:67
 *   WEB_EXT_API_SECRET=…
 *
 * They reach web-ext through its environment, never the command line. Mozilla requires a new
 * version for every upload: bump "version" in apps/extension/package.json first.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = process.env.AMO_CREDENTIALS ?? join(homedir(), ".amo-credentials");

function die(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const env = { ...process.env };
if (!env.WEB_EXT_API_KEY || !env.WEB_EXT_API_SECRET) {
  if (!existsSync(file)) die(`no credentials: create ${file} (see the comment at the top of this script)`);
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0)
    die(`${file} is readable by other users: run  chmod 600 ${file}`);
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(WEB_EXT_API_KEY|WEB_EXT_API_SECRET)\s*=\s*"?([^"\s]+)"?\s*$/.exec(line);
    if (m) env[m[1]] = m[2];
  }
  if (!env.WEB_EXT_API_KEY || !env.WEB_EXT_API_SECRET) die(`${file} must define WEB_EXT_API_KEY and WEB_EXT_API_SECRET`);
}
if (!/^user:\d+:\d+$/.test(env.WEB_EXT_API_KEY)) die("WEB_EXT_API_KEY should look like user:12345:67 (the JWT issuer)");

const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
console.log(`Building the Firefox extension ${version}…`);
execFileSync("pnpm", ["exec", "wxt", "build", "-b", "firefox", "--mv3"], { cwd: root, stdio: "inherit" });

const out = join(root, ".output", "signed");
console.log("Uploading to addons.mozilla.org for signing (unlisted; usually a few minutes)…");
try {
  execFileSync(
    "pnpm",
    ["exec", "web-ext", "sign", "--channel", "unlisted", "--source-dir", join(root, ".output", "firefox-mv3"), "--artifacts-dir", out],
    { cwd: root, stdio: "inherit", env },
  );
} catch {
  die(`signing failed. If it says the version already exists, bump "version" in apps/extension/package.json (now ${version}).`);
}
const xpi = existsSync(out)
  ? readdirSync(out)
      .filter((f) => f.endsWith(".xpi"))
      .map((f) => join(out, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
  : undefined;
if (!xpi) die(`no .xpi in ${out}`);
console.log(`\n✔ Signed: ${xpi}`);
console.log("Install: Firefox → about:addons → gear icon → “Install Add-on From File…” → pick that file.");
