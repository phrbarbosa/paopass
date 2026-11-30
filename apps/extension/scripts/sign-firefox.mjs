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
 * version for every upload, so the build is signed as "<package.json version>.<n>", with n from
 * apps/extension/.sign-counter (gitignored), counted up after each successful sign: the tracked
 * package.json stays as it is and `git pull` never conflicts (scripts/lib/sign-version.mjs).
 *
 * Add-on ID: AMO requires it to be unique across all developers, so this build uses an ID of
 * your own instead of paopass@paopass.dev (reserved for an official listing): PAOPASS_GECKO_ID
 * if set, else apps/extension/.gecko-id, generated once as a {GUID} (gitignored). Keep that file:
 * Firefox only updates an installed add-on from a build with the same ID.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { operatorGeckoId } from "./lib/gecko-id.mjs";
import { nextSignVersion, recordSigned } from "./lib/sign-version.mjs";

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

let gecko;
try {
  gecko = operatorGeckoId({ file: join(root, ".gecko-id") });
} catch (e) {
  die(e.message);
}
if (gecko.created) console.log(`Generated your add-on ID ${gecko.id} in ${gecko.source} (gitignored: keep it, updates need the same ID).`);
else console.log(`Add-on ID ${gecko.id} (from ${gecko.source}).`);

const counter = join(root, ".sign-counter");
let version, n;
try {
  ({ version, n } = nextSignVersion({ file: counter, pkgVersion: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version }));
} catch (e) {
  die(e.message);
}
console.log(`Building the Firefox extension ${version}…`);
execFileSync("pnpm", ["exec", "wxt", "build", "-b", "firefox", "--mv3"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, PAOPASS_GECKO_ID: gecko.id, PAOPASS_EXT_VERSION: version },
});
const built = JSON.parse(readFileSync(join(root, ".output", "firefox-mv3", "manifest.json"), "utf8"));
if (built.browser_specific_settings?.gecko?.id !== gecko.id)
  die(`the build has add-on ID ${built.browser_specific_settings?.gecko?.id}, not ${gecko.id}`);
if (built.version !== version) die(`the build has version ${built.version}, not ${version}`);

const out = join(root, ".output", "signed");
console.log("Uploading to addons.mozilla.org for signing (unlisted; usually a few minutes)…");
try {
  execFileSync(
    "pnpm",
    ["exec", "web-ext", "sign", "--channel", "unlisted", "--source-dir", join(root, ".output", "firefox-mv3"), "--artifacts-dir", out],
    { cwd: root, stdio: "inherit", env },
  );
} catch {
  die(
    [
      "signing failed.",
      `  • "version already exists": ${version} was uploaded before (a sign that failed after the upload?). Write a`,
      `    higher number than ${n} into ${counter} and run this again.`,
      `  • "Duplicate add-on ID" / the ID is already in use: ${gecko.id} belongs to another AMO account. Each`,
      `    operator needs an ID of their own: unset PAOPASS_GECKO_ID or delete ${join(root, ".gecko-id")} to get a`,
      "    new one (Firefox then treats it as a different add-on: install the new .xpi, remove the old one).",
    ].join("\n"),
  );
}
// Mozilla has this version now: the next sign must use another one.
recordSigned(counter, n);
const xpi = existsSync(out)
  ? readdirSync(out)
      .filter((f) => f.endsWith(".xpi"))
      .map((f) => join(out, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
  : undefined;
if (!xpi) die(`no .xpi in ${out}`);
console.log(`\n✔ Signed: ${xpi}`);
console.log("Install: Firefox → about:addons → gear icon → “Install Add-on From File…” → pick that file.");
