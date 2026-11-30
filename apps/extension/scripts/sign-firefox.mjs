#!/usr/bin/env node
/**
 * Build the Firefox extension and have Mozilla sign it as an *unlisted* add-on: a private .xpi
 * that regular Firefox installs permanently, never published on addons.mozilla.org.
 *
 *   pnpm --filter @paopass/extension run sign:firefox
 *
 * For the packages your instance hands out (with the server baked in and updates from the
 * instance), use `pnpm run provision-extension` instead; both share scripts/lib.
 *
 * Credentials (scripts/lib/amo.mjs): https://addons.mozilla.org/developers/addon/api/key/ ("JWT
 * issuer" and "JWT secret"), in a file readable only by you (default ~/.amo-credentials, or
 * AMO_CREDENTIALS=path):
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
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAmoCredentials, signFailureHelp, signUnlisted } from "./lib/amo.mjs";
import { operatorGeckoId } from "./lib/gecko-id.mjs";
import { nextSignVersion, recordSigned } from "./lib/sign-version.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = process.env.AMO_CREDENTIALS ?? join(homedir(), ".amo-credentials");

function die(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

let credentials;
try {
  credentials = loadAmoCredentials({ file });
} catch (e) {
  die(e.message);
}

let gecko;
const geckoFile = join(root, ".gecko-id");
try {
  gecko = operatorGeckoId({ file: geckoFile });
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

console.log("Uploading to addons.mozilla.org for signing (unlisted; usually a few minutes)…");
let xpi;
try {
  xpi = signUnlisted({
    root,
    sourceDir: join(root, ".output", "firefox-mv3"),
    artifactsDir: join(root, ".output", "signed"),
    credentials,
    exec: (cmd, args, o) => execFileSync(cmd, args, o),
  });
} catch (e) {
  if (!e.signed) die(signFailureHelp({ version, n, counter, geckoId: gecko.id, geckoFile }));
  recordSigned(counter, n);
  die(e.message);
}
// Mozilla has this version now: the next sign must use another one.
recordSigned(counter, n);
console.log(`\n✔ Signed: ${xpi}`);
console.log("Install: Firefox → about:addons → gear icon → “Install Add-on From File…” → pick that file.");
