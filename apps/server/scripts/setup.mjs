#!/usr/bin/env node
// Interactive first-time deployment to your Cloudflare account.
//
//   pnpm --filter @paopass/server run setup
//
// What it does (each step is printed before it runs):
//   1. checks `wrangler whoami`
//   2. writes wrangler.production.jsonc (gitignored) with your domain(s)
//   3. creates the D1 database (if missing) and applies migrations
//   4. generates and uploads secrets (OPAQUE setup, token key, bootstrap token)
//   5. builds the web vault and deploys the Worker on your custom domain
//   6. prints the bootstrap token you use once to create the owner account
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolveMx } from "node:dns/promises";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../../scripts/jsonc.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, def) => (await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def || "";
const wr = (args, opts = {}) => {
  console.log(`\n$ wrangler ${args.join(" ")}`);
  const r = spawnSync("npx", ["wrangler", ...args], {
    cwd: root,
    stdio: opts.capture ? ["inherit", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`wrangler ${args[0]} failed`);
  return r.stdout ?? "";
};

console.log("PaoPass setup — deploys to YOUR Cloudflare account.\n");
wr(["whoami"]);

// Re-running setup keeps the answers already in wrangler.production.jsonc as defaults.
const prevPath = join(root, "wrangler.production.jsonc");
const prev = existsSync(prevPath) ? parseJsonc(readFileSync(prevPath, "utf8")) : {};
const prevHost = prev.vars?.INSTANCE_ORIGIN ? new URL(prev.vars.INSTANCE_ORIGIN).host : "";
const EMAIL = /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const hasMx = async (domain) => (await resolveMx(domain).catch(() => [])).length > 0;

const host = (await ask("Domain for the vault (must be on Cloudflare), e.g. pass.example.com", prevHost)).toLowerCase();
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("invalid domain");
const aliasDomain = (
  await ask("Domain for e-mail aliases (empty to disable), e.g. alias.example.com", prev.vars?.ALIAS_DOMAIN ?? "")
).toLowerCase();
if (aliasDomain && !(await hasMx(aliasDomain)))
  console.log(
    `⚠ ${aliasDomain} has no MX records yet: enable Email Routing on it (catch-all → Send to Worker), or aliases won't receive mail.`,
  );
console.log("\nSecurity alerts (new device, stolen-token reuse, password/2FA changes) are e-mailed to the account owner.");
const alertFrom = (
  await ask("Sender address for security alerts, on a domain with Email Routing (empty disables alerts)", prev.vars?.ALERT_FROM ?? "")
).trim();
if (alertFrom && !EMAIL.test(alertFrom)) throw new Error("alert sender must be an e-mail address");
if (!alertFrom) console.log("⚠ Without an alert sender nobody is told about suspicious sign-ins. Not recommended.");
else if (!(await hasMx(alertFrom.split("@")[1])))
  console.log(`⚠ ${alertFrom.split("@")[1]} has no MX records: enable Email Routing there.`);
const contact = (
  await ask("Security contact for this instance (e-mail or URL, published in /.well-known/security.txt)", prev.vars?.SECURITY_CONTACT ?? "")
).trim();
if (!contact) console.log("⚠ No contact: security.txt points to the PaoPass project, which can't act on your instance.");
const dbName = await ask("D1 database name", prev.d1_databases?.[0]?.database_name ?? "paopass");

// White-label (optional): your own name and color. Logos/icons: edit branding/custom/*.svg later.
const brandDir = join(root, "../../branding/custom");
let instanceName = "PaoPass";
if (existsSync(join(brandDir, "brand.json"))) {
  instanceName = JSON.parse(readFileSync(join(brandDir, "brand.json"), "utf8")).name;
  console.log(`Using your brand from branding/custom ("${instanceName}").`);
} else {
  const name = (await ask("Name shown to your users (Enter keeps PaoPass)", "")).trim();
  const color = (await ask("Brand color as #rrggbb (optional)", "")).trim();
  if (name || color) {
    if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error("brand color must look like #0a7d6f");
    instanceName = name || "PaoPass";
    cpSync(join(root, "../../branding/default"), brandDir, { recursive: true });
    const brand = JSON.parse(readFileSync(join(brandDir, "brand.json"), "utf8"));
    Object.assign(brand, { name: instanceName, shortName: instanceName.slice(0, 15), emailFromName: instanceName });
    if (color) Object.assign(brand, { accent: color, defaultTheme: "brand", themes: "all", iconBackground: color });
    writeFileSync(join(brandDir, "brand.json"), JSON.stringify(brand, null, 2) + "\n");
    console.log("Created branding/custom (gitignored). Replace icon.svg/logo.svg there with your own and run setup again.");
  }
}

const cfg = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
cfg.vars.INSTANCE_ORIGIN = `https://${host}`;
cfg.vars.ALIAS_DOMAIN = aliasDomain;
cfg.vars.INSTANCE_NAME = instanceName;
cfg.vars.ALERT_FROM = alertFrom;
if (contact) cfg.vars.SECURITY_CONTACT = contact;

cfg.routes = [{ pattern: host, custom_domain: true }];
// Only the custom domain: workers.dev and preview URLs would bypass the zone's WAF rules.
cfg.workers_dev = false;
cfg.preview_urls = false;
// Keep only the bindings PaoPass expects (older wrangler versions may have appended extra
// auto-provisioned bindings to wrangler.jsonc).
cfg.d1_databases = cfg.d1_databases.filter((d) => d.binding === "DB").map(({ remote: _r, ...d }) => d);
cfg.r2_buckets = (cfg.r2_buckets ?? []).filter((b) => b.binding === "FILES").map(({ remote: _r, ...b }) => b);
cfg.d1_databases[0].database_name = dbName;
cfg.$schema = "./node_modules/wrangler/config-schema.json";

const list = wr(["d1", "list", "--json"], { capture: true });
let db = JSON.parse(list || "[]").find((d) => d.name === dbName);
if (!db) {
  // --update-config=false: never let wrangler rewrite the committed wrangler.jsonc.
  wr(["d1", "create", dbName, "--update-config=false"]);
  db = JSON.parse(wr(["d1", "list", "--json"], { capture: true })).find((d) => d.name === dbName);
}
cfg.d1_databases[0].database_id = db.uuid;
// Attachments need an R2 bucket; R2 may require a payment method on the account.
const bucket = cfg.r2_buckets?.[0]?.bucket_name;
if (bucket) {
  const buckets = wr(["r2", "bucket", "list"], { capture: true, allowFail: true });
  const ok =
    buckets.includes(bucket) ||
    (console.log(""),
    spawnSync("npx", ["wrangler", "r2", "bucket", "create", bucket, "--update-config=false"], { cwd: root, stdio: "inherit" }).status ===
      0);
  if (!ok) {
    console.log("\n⚠ Could not create the R2 bucket (is R2 enabled on your account?). Attachments will be disabled.");
    delete cfg.r2_buckets;
  }
}
const prodCfg = prevPath;
writeFileSync(prodCfg, JSON.stringify(cfg, null, 2));
console.log(`\nwrote ${prodCfg}`);

wr(["d1", "migrations", "apply", dbName, "--remote", "-c", "wrangler.production.jsonc"]);

const existing = wr(["secret", "list", "-c", "wrangler.production.jsonc"], { capture: true, allowFail: true });
let bootstrap = "";
if (!existing.includes("OPAQUE_SERVER_SETUP")) {
  execFileSync("node", [join(here, "vendor-opaque.mjs")], { stdio: "inherit" });
  const out = execFileSync("node", [join(here, "gen-secrets.mjs"), "--json"], { cwd: root, encoding: "utf8" });
  const secrets = JSON.parse(out);
  bootstrap = secrets.BOOTSTRAP_TOKEN;
  const tmp = join(root, `.secrets-${randomBytes(6).toString("hex")}.json`);
  writeFileSync(tmp, out, { mode: 0o600 });
  try {
    wr(["secret", "bulk", tmp, "-c", "wrangler.production.jsonc"]);
  } finally {
    rmSync(tmp, { force: true });
  }
  // Cloudflare secrets can't be read back. Without OPAQUE_SERVER_SETUP nobody can log in again
  // (e.g. after re-creating the Worker), and TOKEN_KEY is needed to rotate keys without breaking
  // two-factor. Keep a copy offline (docs/security/key-management.md).
  const keep = join(root, `instance-secrets-${host}.json`);
  writeFileSync(
    keep,
    JSON.stringify(
      {
        instance: `https://${host}`,
        createdAt: new Date().toISOString(),
        OPAQUE_SERVER_SETUP: secrets.OPAQUE_SERVER_SETUP,
        TOKEN_KEY: secrets.TOKEN_KEY,
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
  console.log(`\n⚠ Saved the instance secrets to ${keep} (readable only by you, gitignored).`);
  console.log("  Move this file to an offline backup (e.g. a secure note in another password manager, or an encrypted USB stick)");
  console.log("  and then delete it from this computer. You need it to restore the instance; it can't be downloaded from Cloudflare.");
} else {
  console.log("\nSecrets already exist; keeping them (rotating OPAQUE_SERVER_SETUP would lock everyone out).");
}

console.log("\n$ pnpm --filter @paopass/web run build");
execFileSync("pnpm", ["--filter", "@paopass/web", "run", "build"], { stdio: "inherit", cwd: join(root, "../..") });
execFileSync("node", [join(here, "vendor-opaque.mjs")], { stdio: "inherit" });
wr(["deploy", "-c", "wrangler.production.jsonc"]);

console.log(`\n✔ PaoPass is live at https://${host}`);
if (bootstrap) {
  console.log(`\nBootstrap token (use it ONCE to create the owner account, then delete it):\n\n    ${bootstrap}\n`);
  console.log(`Afterwards: npx wrangler secret delete BOOTSTRAP_TOKEN -c wrangler.production.jsonc`);
}
if (aliasDomain) {
  console.log(`\nE-mail aliases: in the Cloudflare dashboard → ${aliasDomain.split(".").slice(-2).join(".")} → Email → Email Routing:`);
  console.log(`  1. enable Email Routing for ${aliasDomain} (adds MX/SPF records)`);
  console.log(`  2. Routing rules → Catch-all → Action "Send to a Worker" → paopass`);
  console.log(`  3. Destination addresses → add and verify every family member's e-mail`);
}
rl.close();
