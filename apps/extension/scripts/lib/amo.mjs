// Mozilla "unlisted" signing, shared by `run sign:firefox` and `pnpm run provision-extension`.
// Signing runs on the operator's computer, with the operator's addons.mozilla.org API key; the
// instance never holds that key, so a compromised server can't produce an update Firefox accepts.
//
// Credentials: https://addons.mozilla.org/developers/addon/api/key/ ("JWT issuer" and "JWT
// secret"), in a file readable only by you (default ~/.amo-credentials, or AMO_CREDENTIALS=path):
//
//   WEB_EXT_API_KEY=user:12345:67
//   WEB_EXT_API_SECRET=…
//
// They reach web-ext through its environment, never the command line, and are never printed.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * @param {{ file: string, env?: Record<string, string | undefined> }} o
 * @returns {{ WEB_EXT_API_KEY: string, WEB_EXT_API_SECRET: string }}
 */
export function loadAmoCredentials({ file, env = process.env }) {
  const c = { WEB_EXT_API_KEY: env.WEB_EXT_API_KEY, WEB_EXT_API_SECRET: env.WEB_EXT_API_SECRET };
  if (!c.WEB_EXT_API_KEY || !c.WEB_EXT_API_SECRET) {
    if (!existsSync(file)) throw new Error(`no credentials: create ${file} (see docs/self-host.md, "Browser extension")`);
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0)
      throw new Error(`${file} is readable by other users: run  chmod 600 ${file}`);
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*(WEB_EXT_API_KEY|WEB_EXT_API_SECRET)\s*=\s*"?([^"\s]+)"?\s*$/.exec(line);
      if (m) c[m[1]] = m[2];
    }
    if (!c.WEB_EXT_API_KEY || !c.WEB_EXT_API_SECRET) throw new Error(`${file} must define WEB_EXT_API_KEY and WEB_EXT_API_SECRET`);
  }
  if (!/^user:\d+:\d+$/.test(c.WEB_EXT_API_KEY)) throw new Error("WEB_EXT_API_KEY should look like user:12345:67 (the JWT issuer)");
  return /** @type {{ WEB_EXT_API_KEY: string, WEB_EXT_API_SECRET: string }} */ (c);
}

/**
 * Upload `sourceDir` (a built Firefox extension) to addons.mozilla.org for unlisted signing and
 * return the signed .xpi web-ext wrote to `artifactsDir` (the newest one there). A failed sign
 * throws an error with `signed: false`; a sign that went through without an .xpi on disk throws
 * one with `signed: true` (Mozilla has that version now: count it).
 * @param {{ root: string, sourceDir: string, artifactsDir: string, credentials: object, env?: object,
 *   exec: (cmd: string, args: string[], o: { cwd: string, stdio: string, env: object }) => unknown }} o
 */
export function signUnlisted({ root, sourceDir, artifactsDir, credentials, env = process.env, exec }) {
  try {
    exec("pnpm", ["exec", "web-ext", "sign", "--channel", "unlisted", "--source-dir", sourceDir, "--artifacts-dir", artifactsDir], {
      cwd: root,
      stdio: "inherit",
      env: { ...env, ...credentials },
    });
  } catch {
    throw Object.assign(new Error("web-ext sign failed"), { signed: false });
  }
  const xpi = existsSync(artifactsDir)
    ? readdirSync(artifactsDir)
        .filter((f) => f.endsWith(".xpi"))
        .map((f) => join(artifactsDir, f))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    : undefined;
  if (!xpi) throw Object.assign(new Error(`no .xpi in ${artifactsDir}`), { signed: true });
  return xpi;
}

/** What to do when web-ext sign fails (the two usual causes). */
export function signFailureHelp({ version, n, counter, geckoId, geckoFile }) {
  return [
    "signing failed.",
    `  • "version already exists": ${version} was uploaded before (a sign that failed after the upload?). Write a`,
    `    higher number than ${n} into ${counter} and run this again.`,
    `  • "Duplicate add-on ID" / the ID is already in use: ${geckoId} belongs to another AMO account. Each`,
    `    operator needs an ID of their own: unset PAOPASS_GECKO_ID or delete ${geckoFile} to get a`,
    "    new one (Firefox then treats it as a different add-on: install the new .xpi, remove the old one).",
  ].join("\n");
}
