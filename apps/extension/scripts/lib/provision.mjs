// `pnpm run provision-extension`: the extension packages an instance distributes itself.
//
// Builds the Chrome/Edge and Firefox extensions with the instance baked in (PAOPASS_SERVER) and
// Firefox's update_url pointing at the instance, has Mozilla sign the Firefox build as an
// unlisted add-on (on this computer, with the operator's AMO key), and writes into apps/web/ext/
// (gitignored), which the web build copies to /ext/ of the deployed site:
//
//   paopass-<version>.xpi            Firefox, signed by Mozilla (the latest KEEP versions)
//   paopass-<version>-chrome.zip     Chrome/Edge, for "Load unpacked" (latest only)
//   firefox/updates.json             Firefox's update manifest (signed packages only)
//   index.json                       what the vault's "Install the extension" page shows
//
// The server only hosts these files. Firefox installs an update only if Mozilla signed it for the
// same add-on ID, and the Chrome zip can be checked against a reproducible build of the same
// commit, so a compromised server can hold an update back but can't change the extension's code.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseJsonc } from "../../../../scripts/jsonc.mjs";
import { loadAmoCredentials, signFailureHelp, signUnlisted } from "./amo.mjs";
import { operatorGeckoId } from "./gecko-id.mjs";
import { nextSignVersion, recordSigned } from "./sign-version.mjs";
import { isMozillaSigned, zipDir } from "./zip.mjs";

/** .xpi versions kept on the instance (and listed in updates.json). */
export const KEEP = 3;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

export function compareVersions(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export const packageName = (version, browser) => (browser === "firefox" ? `paopass-${version}.xpi` : `paopass-${version}-chrome.zip`);

function parsePackageName(name) {
  const m = /^paopass-(\d+(?:\.\d+){0,3})(\.xpi|-chrome\.zip)$/.exec(name);
  return m ? { name, version: m[1], browser: m[2] === ".xpi" ? "firefox" : "chrome" } : null;
}

/**
 * Firefox's update manifest (https://extensionworkshop.com/documentation/manage/updating-your-extension/).
 * @param {{ geckoId: string, origin: string, xpis: { version: string, name: string, sha256: string }[] }} o
 */
export function updatesManifest({ geckoId, origin, xpis }) {
  const updates = [...xpis]
    .sort((a, b) => compareVersions(a.version, b.version))
    .map((x) => ({ version: x.version, update_link: `${origin}/ext/${x.name}`, update_hash: `sha256:${x.sha256}` }));
  return { addons: { [geckoId]: { updates } } };
}

const json = (v) => JSON.stringify(v, null, 2) + "\n";

/**
 * Write one provisioned version into `outDir`, drop older packages and rewrite the manifests.
 * index.json is written last, so a run that fails halfway leaves the previous index in place.
 */
export function publish({ outDir, origin, geckoId, version, commit, dirty, builtAt, xpi, chromeZip, keep = KEEP }) {
  mkdirSync(join(outDir, "firefox"), { recursive: true });
  const existing = readdirSync(outDir)
    .map(parsePackageName)
    .filter((p) => p?.browser === "firefox" && p.version !== version);
  const higher = existing.find((p) => compareVersions(p.version, version) > 0);
  if (higher) throw new Error(`version ${version} is lower than ${higher.version}, already in ${outDir}: Firefox would never update to it`);

  const xpiName = packageName(version, "firefox");
  const zipName = packageName(version, "chrome");
  writeFileSync(join(outDir, xpiName), xpi);
  writeFileSync(join(outDir, zipName), chromeZip);

  const removed = [];
  const present = readdirSync(outDir).map(parsePackageName).filter(Boolean);
  const xpis = present.filter((p) => p.browser === "firefox").sort((a, b) => compareVersions(b.version, a.version));
  for (const p of [...xpis.slice(keep), ...present.filter((p) => p.browser === "chrome" && p.name !== zipName)]) {
    rmSync(join(outDir, p.name));
    removed.push(p.name);
  }
  const kept = xpis.slice(0, keep).map((p) => {
    const buf = readFileSync(join(outDir, p.name));
    return { ...p, sha256: sha256(buf), signed: isMozillaSigned(buf) };
  });
  // Firefox refuses unsigned packages: a --no-sign dry run is never offered as an update.
  const updates = updatesManifest({ geckoId, origin, xpis: kept.filter((p) => p.signed) });
  writeFileSync(join(outDir, "firefox", "updates.json"), json(updates));

  const index = {
    version,
    commit,
    dirty,
    builtAt,
    server: origin,
    geckoId,
    files: [
      { browser: "firefox", name: xpiName, sha256: sha256(xpi), size: xpi.length, signed: isMozillaSigned(xpi) },
      { browser: "chrome", name: zipName, sha256: sha256(chromeZip), size: chromeZip.length },
    ],
  };
  writeFileSync(join(outDir, "index.json"), json(index));
  return { index, updates, removed };
}

function parseArgs(args) {
  const o = { sign: true, server: undefined, keep: KEEP, out: undefined };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") continue;
    else if (a === "--no-sign") o.sign = false;
    else if (a === "--server") o.server = args[++i];
    else if (a === "--keep") o.keep = Number(args[++i]);
    else if (a === "--out") o.out = args[++i];
    else throw new Error(`unknown option ${a} (options: --server <https://instance>, --no-sign, --keep <n>, --out <dir>)`);
  }
  if (!Number.isSafeInteger(o.keep) || o.keep < 1) throw new Error("--keep needs a number from 1");
  return o;
}

function instanceOrigin(raw, configPath) {
  let v = raw;
  if (v === undefined) {
    if (!existsSync(configPath))
      throw new Error(`${configPath} is missing: run the setup script first, or pass --server https://<your instance>`);
    v = parseJsonc(readFileSync(configPath, "utf8")).vars?.INSTANCE_ORIGIN;
    if (typeof v !== "string") throw new Error(`no INSTANCE_ORIGIN in ${configPath}: pass --server https://<your instance>`);
  }
  let u;
  try {
    u = new URL(String(v).trim());
  } catch {
    throw new Error(`"${v}" is not a server address: pass --server https://<your instance>`);
  }
  // Firefox fetches updates over https only; the instance itself must be https anyway.
  if (u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || u.search || u.hash)
    throw new Error(`the instance must be an https:// origin like https://pass.example.com (got "${v}")`);
  return u.origin;
}

/**
 * @param {{ root: string, repo: string, args: string[], env?: Record<string, string | undefined>,
 *   exec: (cmd: string, args: string[], o?: object) => Buffer | string | null, log?: (s: string) => void,
 *   now?: () => Date }} o
 */
export async function provisionExtension({ root, repo, args, env = process.env, exec, log = console.log, now = () => new Date() }) {
  const opts = parseArgs(args);
  const origin = instanceOrigin(opts.server, join(repo, "apps/server/wrangler.production.jsonc"));
  const outDir = opts.out ?? join(repo, "apps/web/ext");
  // Before building: a missing or world-readable credentials file should fail at once.
  const credentials = opts.sign ? loadAmoCredentials({ file: env.AMO_CREDENTIALS ?? join(homedir(), ".amo-credentials"), env }) : null;

  const geckoFile = join(root, ".gecko-id");
  const gecko = operatorGeckoId({ file: geckoFile, env });
  if (gecko.created) log(`Generated your add-on ID ${gecko.id} in ${gecko.source} (gitignored: keep it, updates need the same ID).`);
  const counter = join(root, ".sign-counter");
  const { version, n } = nextSignVersion({
    file: counter,
    pkgVersion: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
  });
  // Chrome takes at most 65535 in each part of a version.
  if (n > 65535) throw new Error(`build number ${n} in ${counter} is above 65535, which Chrome refuses: bump the package version`);

  const git = (...a) => String(exec("git", a, { cwd: repo, stdio: ["ignore", "pipe", "inherit"] }) ?? "").trim();
  const commit = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain") !== "";
  const updateUrl = `${origin}/ext/firefox/updates.json`;
  // The same settings `pnpm run repro` uses, so the Chrome zip can be rebuilt byte for byte.
  const buildEnv = { ...env };
  for (const k of ["WXT_CLIP_CLEAR_MS", "WEB_EXT_API_KEY", "WEB_EXT_API_SECRET"]) delete buildEnv[k];
  Object.assign(buildEnv, {
    PAOPASS_SERVER: origin,
    PAOPASS_GECKO_ID: gecko.id,
    PAOPASS_EXT_VERSION: version,
    PAOPASS_GECKO_UPDATE_URL: updateUrl,
    SOURCE_DATE_EPOCH: git("log", "-1", "--format=%ct"),
    TZ: "UTC",
    LC_ALL: "C",
  });

  const dirs = { chrome: join(root, ".output", "chrome-mv3"), firefox: join(root, ".output", "firefox-mv3") };
  for (const browser of /** @type {const} */ (["chrome", "firefox"])) {
    log(`Building the ${browser === "chrome" ? "Chrome/Edge" : "Firefox"} extension ${version} for ${origin}…`);
    rmSync(dirs[browser], { recursive: true, force: true });
    exec("pnpm", ["exec", "wxt", "build", ...(browser === "firefox" ? ["-b", "firefox", "--mv3"] : [])], {
      cwd: root,
      stdio: "inherit",
      env: buildEnv,
    });
    const m = JSON.parse(readFileSync(join(dirs[browser], "manifest.json"), "utf8"));
    if (m.version !== version) throw new Error(`the ${browser} build has version ${m.version}, not ${version}`);
    if (browser === "firefox") {
      const g = m.browser_specific_settings?.gecko ?? {};
      if (g.id !== gecko.id) throw new Error(`the Firefox build has add-on ID ${g.id}, not ${gecko.id}`);
      if (g.update_url !== updateUrl) throw new Error(`the Firefox build has update_url ${g.update_url}, not ${updateUrl}`);
    }
    const code = readdirSync(dirs[browser], { recursive: true }).filter((f) => String(f).endsWith(".js"));
    if (!code.some((f) => bundleHasLiteral(readFileSync(join(dirs[browser], String(f)), "utf8"), origin)))
      throw new Error(`the ${browser} build doesn't contain ${origin}`);
  }
  const chromeZip = zipDir(dirs.chrome);

  let xpi;
  if (credentials) {
    log("Uploading the Firefox build to addons.mozilla.org for unlisted signing (usually a few minutes)…");
    let signedPath;
    try {
      signedPath = signUnlisted({
        root,
        sourceDir: dirs.firefox,
        artifactsDir: join(root, ".output", "signed", version),
        credentials,
        env: buildEnv,
        exec,
      });
    } catch (e) {
      if (!e.signed) throw new Error(signFailureHelp({ version, n, counter, geckoId: gecko.id, geckoFile }), { cause: e });
      recordSigned(counter, n);
      throw e;
    }
    // Mozilla has this version now: the next sign must use another one.
    recordSigned(counter, n);
    xpi = readFileSync(signedPath);
    if (!isMozillaSigned(xpi)) throw new Error(`${signedPath} has no Mozilla signature`);
  } else xpi = zipDir(dirs.firefox);

  const r = publish({
    outDir,
    origin,
    geckoId: gecko.id,
    version,
    commit,
    dirty,
    builtAt: now().toISOString(),
    xpi,
    chromeZip,
    keep: opts.keep,
  });
  log(`\n✔ ${outDir}: ${r.index.files.map((f) => f.name).join(", ")}${r.removed.length ? ` (removed ${r.removed.join(", ")})` : ""}`);
  log(`  Chrome zip SHA-256 ${r.index.files[1].sha256}${dirty ? " (uncommitted changes: nobody can rebuild it exactly)" : ""}`);
  if (!credentials) log("  --no-sign: the Firefox package is NOT signed (regular Firefox refuses it, and updates.json doesn't offer it).");
  log("Next: pnpm --filter @paopass/server run deploy  (then your family installs it from /extension)");
  return r;
}

/**
 * Does bundled code contain `value` as a string literal? Minifiers pick the quote: "…", '…' or a
 * template literal `…`.
 */
export function bundleHasLiteral(code, value) {
  return ['"', "'", "`"].some((q) => code.includes(q + value + q));
}
