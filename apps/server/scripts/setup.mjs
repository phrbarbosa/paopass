#!/usr/bin/env node
// Interactive first-time deployment to your Cloudflare account.
//
//   pnpm --filter @paopass/server run setup
//
// What it does (each step is printed before it runs):
//   1. checks `wrangler whoami`
//   2. writes wrangler.production.jsonc (gitignored) with your domain(s)
//   3. creates the D1 database (if missing) and applies migrations
//   4. generates and uploads secrets (OPAQUE setup, token key, bootstrap token) on a first deploy
//      only; never replaces them without the operator typing the hostname (lib/secrets-plan.mjs)
//   5. optional bot protection (Cloudflare Turnstile): uploads TURNSTILE_SECRET from stdin and
//      writes apps/challenge/wrangler.production.jsonc (gitignored) for the challenge Worker
//   6. builds the web vault and deploys the Worker(s) on your custom domain(s) (scripts/deploy.mjs)
//   7. optional: configures Email Routing through the Cloudflare API (routing DNS for the alias
//      domain, catch-all → Worker, your destination address, a security@ forward)
//   8. prints the setup token you use once to create the owner account and saves it to
//      ~/paopass-setup-token-<host>.txt (`run bootstrap --done` deletes both after sign-up)
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolveMx } from "node:dns/promises";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../../scripts/jsonc.mjs";
import {
  CfApiError,
  catchAllPlan,
  cfApi,
  describeRule,
  dmarcWarning,
  emailRouting,
  findZone,
  routedByCloudflare,
  ruleFor,
} from "./lib/email-routing.mjs";
import { NEVER_ROTATE, parseSecretNames, secretsPlan } from "./lib/secrets-plan.mjs";
import { saveSetupToken, signUpSteps } from "./lib/setup-token.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, def) => (await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def || "";
/** Like ask(), without echoing what is typed (secrets). */
const askHidden = async (q) => {
  const write = rl._writeToOutput;
  process.stdout.write(`${q}: `);
  rl._writeToOutput = () => {};
  try {
    return (await rl.question("")).trim();
  } finally {
    rl._writeToOutput = write;
    process.stdout.write("\n");
  }
};
/** Runs wrangler. `opts.input` goes to its stdin (secrets: never in argv, never printed). */
const wr = (args, opts = {}) => {
  console.log(`\n$ wrangler ${args.join(" ")}`);
  const r = spawnSync("npx", ["wrangler", ...args], {
    cwd: root,
    stdio: [opts.input !== undefined ? "pipe" : "inherit", opts.capture ? "pipe" : "inherit", "inherit"],
    encoding: "utf8",
    ...(opts.input !== undefined ? { input: opts.input } : {}),
  });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`wrangler ${args[0]} failed`);
  return r.stdout ?? "";
};
/** `wrangler secret list --format json`: names only (Cloudflare never returns values). */
const listSecrets = () => {
  console.log("\n$ wrangler secret list --format json -c wrangler.production.jsonc");
  const r = spawnSync("npx", ["wrangler", "secret", "list", "--format", "json", "-c", "wrangler.production.jsonc"], {
    cwd: root,
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
  });
  if (r.stderr) process.stderr.write(r.stderr);
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

console.log("PaoPass setup — deploys to YOUR Cloudflare account.\n");
wr(["whoami"]);

// Re-running setup keeps the answers already in wrangler.production.jsonc as defaults.
const prevPath = join(root, "wrangler.production.jsonc");
/** The parsed file, or undefined if there is none (read directly: no exists-then-read window). */
const readJsoncIfAny = (path) => {
  try {
    return parseJsonc(readFileSync(path, "utf8"));
  } catch (e) {
    if (e?.code === "ENOENT") return undefined;
    throw e;
  }
};
const prevFile = readJsoncIfAny(prevPath);
// Setup already ran here: a Worker that "doesn't exist" may still have had users.
const hadProdConfig = prevFile !== undefined;
const prev = prevFile ?? {};
const prevHost = prev.vars?.INSTANCE_ORIGIN ? new URL(prev.vars.INSTANCE_ORIGIN).host : "";
const EMAIL = /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const hasMx = async (domain) => (await resolveMx(domain).catch(() => [])).length > 0;

const host = (await ask("Domain for the vault (must be on Cloudflare), e.g. pass.example.com", prevHost)).toLowerCase();
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("invalid domain");
const aliasDomain = (
  await ask("Domain for e-mail aliases (empty to disable), e.g. alias.example.com", prev.vars?.ALIAS_DOMAIN ?? "")
).toLowerCase();
if (aliasDomain && !(await hasMx(aliasDomain)))
  console.log(`⚠ ${aliasDomain} has no MX records yet: after the deploy, setup offers to enable Email Routing on it for you.`);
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
const DEFAULT_CONTACT = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8")).vars.SECURITY_CONTACT;
const defaultContact = !contact || contact === DEFAULT_CONTACT;
if (defaultContact)
  console.log(
    `⚠ No contact of your own: security.txt points to the PaoPass project, which can't act on your instance.${aliasDomain ? " Setup can create security@ for you later." : ""}`,
  );
const dbName = await ask("D1 database name", prev.d1_databases?.[0]?.database_name ?? "paopass");

// Bot protection (optional): Cloudflare Turnstile on its own hostname (apps/challenge).
const challengeDir = join(root, "../challenge");
const chProdPath = join(challengeDir, "wrangler.production.jsonc");
const prevCh = readJsoncIfAny(chProdPath) ?? {};
const prevChHost = prev.vars?.CHALLENGE_ORIGIN ? new URL(prev.vars.CHALLENGE_ORIGIN).host : "";
// The parent domain of the vault host (pass.example.com → example.com). The bot-check page must
// live under it: the extension only frames a challenge page on the vault's own domain.
const parentDomain = host.split(".").length > 2 ? host.split(".").slice(1).join(".") : host;
console.log(`
Bot protection (optional): before sign-in, sign-up, recovery and opening a Send, browsers pass a
Cloudflare Turnstile check (usually invisible), so scripts can't burn your free daily quota.
The check runs on a hostname of its own (a second, tiny Worker), so Turnstile's script never runs
on your vault's page. Privacy: Turnstile sends browser signals to Cloudflare, which already hosts
your instance.`);
const challenge = (await ask("Enable bot protection? (y/n)", prevChHost ? "y" : "n")).toLowerCase().startsWith("y");
let chHost = "";
let siteKey = "";
let turnstileSecret = "";
if (challenge) {
  chHost = (await ask("Hostname for the bot-check page", prevChHost || `verify.${parentDomain}`)).toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(chHost) || chHost === host || chHost === aliasDomain)
    throw new Error("the bot-check hostname must be a hostname of its own, e.g. verify.example.com");
  if (!chHost.endsWith(`.${parentDomain}`))
    throw new Error(`the bot-check hostname must be under ${parentDomain} (e.g. verify.${parentDomain})`);
  console.log(`
Create the widget first: Cloudflare dashboard → Turnstile → Add widget
  • Widget name: ${instanceNameHint()}
  • Hostname: ${parentDomain}   (covers ${chHost}; Turnstile accepts subdomains of a listed hostname)
  • Widget mode: Managed        • Pre-clearance: No
Then copy its Site Key and Secret Key.`);
  siteKey = await ask(
    "Turnstile site key",
    prevCh.vars?.SITE_KEY && prevCh.vars.SITE_KEY !== "1x00000000000000000000AA" ? prevCh.vars.SITE_KEY : "",
  );
  if (!/^[0-9A-Za-z_-]{10,100}$/.test(siteKey)) throw new Error("that doesn't look like a Turnstile site key");
  const haveSecret = hadProdConfig && (parseSecretNames(listSecrets().stdout) ?? []).includes("TURNSTILE_SECRET");
  turnstileSecret = await askHidden(`Turnstile secret key (hidden${haveSecret ? "; Enter keeps the current one" : ""})`);
  if (!turnstileSecret && !haveSecret) throw new Error("the Turnstile secret key is required");
  if (turnstileSecret && !/^[\x21-\x7e]{10,200}$/.test(turnstileSecret)) throw new Error("that doesn't look like a Turnstile secret key");
} else if (prevChHost) {
  console.log("Bot protection will be turned off.");
}

function instanceNameHint() {
  return existsSync(join(root, "../../branding/custom/brand.json"))
    ? JSON.parse(readFileSync(join(root, "../../branding/custom/brand.json"), "utf8")).name
    : "PaoPass";
}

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
cfg.vars.CHALLENGE_ORIGIN = challenge ? `https://${chHost}` : "";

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
if (challenge) {
  // The challenge Worker: no bindings, only its own custom domain, the vault as the only web parent.
  const ch = parseJsonc(readFileSync(join(challengeDir, "wrangler.jsonc"), "utf8"));
  ch.vars = { CHALLENGE_ORIGIN: `https://${chHost}`, PARENT_ORIGIN: `https://${host}`, SITE_KEY: siteKey };
  ch.routes = [{ pattern: chHost, custom_domain: true }];
  ch.workers_dev = false;
  ch.preview_urls = false;
  ch.$schema = "./node_modules/wrangler/config-schema.json";
  writeFileSync(chProdPath, JSON.stringify(ch, null, 2));
  console.log(`wrote ${chProdPath}`);
}

wr(["d1", "migrations", "apply", dbName, "--remote", "-c", "wrangler.production.jsonc"]);

// Fail closed: new secrets are generated only when the Worker provably doesn't exist yet, or the
// operator confirms by typing the hostname. A replaced OPAQUE_SERVER_SETUP locks out every account.
const plan = secretsPlan(listSecrets(), { workerName: cfg.name, hadProdConfig });
const keep = join(root, `instance-secrets-${host}.json`);
if (plan.action === "fatal") {
  console.error(`\n✖ ${plan.reason}.`);
  console.error("  Nothing was changed on your secrets. Check `npx wrangler whoami` and your network, then run setup again.");
  process.exit(1);
}
if (plan.action === "confirm") {
  console.log(`\n⚠ ${plan.reason}.`);
  console.log(`  Creating NEW secrets replaces ${NEVER_ROTATE}: if this instance ever had accounts, EVERY account is`);
  console.log("  locked out (logins fail; only Recovery Kits or exports from trusted devices get users back).");
  console.log("  If you have the saved instance-secrets file, stop here and upload it first");
  console.log("  (docs/security/backup-restore.md, procedure C).");
  const typed = (await ask(`Type the vault hostname (${host}) to create NEW secrets, or Enter to abort`, "")).toLowerCase();
  if (typed !== host) {
    console.log("Aborted: secrets unchanged.");
    process.exit(1);
  }
}
if (plan.action !== "keep" && existsSync(keep)) {
  console.error(`\n✖ ${keep} already exists: it may be the only copy of this instance's secrets.`);
  console.error("  Move it to your offline backup (and off this computer) first, then run setup again.");
  process.exit(1);
}
let bootstrap = "";
let tokenFile = "";
if (plan.action !== "keep") {
  execFileSync("node", [join(here, "vendor-opaque.mjs")], { stdio: "inherit" });
  const out = execFileSync("node", [join(here, "gen-secrets.mjs"), "--json"], { cwd: root, encoding: "utf8" });
  const secrets = JSON.parse(out);
  bootstrap = secrets.BOOTSTRAP_TOKEN;
  // Cloudflare secrets can't be read back. Without OPAQUE_SERVER_SETUP nobody can log in again
  // (e.g. after re-creating the Worker), and TOKEN_KEY is needed to rotate keys without breaking
  // two-factor. Keep a copy offline (docs/security/key-management.md). Written before the upload,
  // so no secret ever reaches Cloudflare without a local copy.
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
    { mode: 0o600, flag: "wx" }, // never overwrite: it may be the only copy of older secrets
  );
  const tmp = join(root, `.secrets-${randomBytes(6).toString("hex")}.json`);
  writeFileSync(tmp, out, { mode: 0o600 });
  try {
    wr(["secret", "bulk", tmp, "-c", "wrangler.production.jsonc"]);
  } catch (e) {
    console.error(`\n✖ Uploading the secrets failed. ${keep} holds the secrets of this attempt; if no account was`);
    console.error("  ever created on this instance, delete it and run setup again (it refuses to overwrite it).");
    throw e;
  } finally {
    rmSync(tmp, { force: true });
  }
  // The token is printed at the very end, in a long output: keep it in a file too, until sign-up.
  tokenFile = saveSetupToken(host, bootstrap);
  console.log(`\n⚠ Saved the instance secrets to ${keep} (readable only by you, gitignored).`);
  console.log("  Move this file to an offline backup (e.g. a secure note in another password manager, or an encrypted USB stick)");
  console.log("  and then delete it from this computer. You need it to restore the instance; it can't be downloaded from Cloudflare.");
} else {
  console.log("\nSecrets already exist; keeping them (rotating OPAQUE_SERVER_SETUP would lock everyone out).");
}

// Before the deploy that sets CHALLENGE_ORIGIN: the secret alone changes nothing (no outage).
// Read by wrangler from stdin: never on the command line, never printed.
if (challenge && turnstileSecret) wr(["secret", "put", "TURNSTILE_SECRET", "-c", "wrangler.production.jsonc"], { input: turnstileSecret });

// Challenge Worker first (if enabled), then the vault built with PAOPASS_CHALLENGE_ORIGIN.
execFileSync("node", [join(here, "deploy.mjs")], { stdio: "inherit", cwd: root });

console.log(`\n✔ PaoPass is live at https://${host}`);
if (challenge) {
  console.log(`✔ Bot protection is on: the check runs on https://${chHost}.`);
  console.log(`  Check it from outside: pnpm run audit:prod ${host} --challenge-host ${chHost}`);
} else if (prevChHost) {
  console.log(`\nBot protection is off. The old bot-check Worker and its secret are unused; remove them with:`);
  console.log(`  cd apps/challenge && npx wrangler delete -c wrangler.production.jsonc`);
  console.log(`  cd apps/server && npx wrangler secret delete TURNSTILE_SECRET -c wrangler.production.jsonc`);
}
// ---------------------------------------------------------------- e-mail (Email Routing)
const yes = (s) => s.toLowerCase().startsWith("y");
const workerName = cfg.name;
/** Domains whose routing DNS this run enabled (Cloudflare publishes MX, SPF and DKIM there). */
const enabledDns = new Set();

function manualEmailSteps() {
  console.log(`\nE-mail aliases: in the Cloudflare dashboard → ${aliasDomain.split(".").slice(-2).join(".")} → Email → Email Routing:`);
  console.log(`  1. enable Email Routing for ${aliasDomain} (adds MX/SPF/DKIM records)`);
  console.log(`  2. Routing rules → Catch-all → Action "Send to a Worker" → ${workerName}`);
  console.log(`  3. Destination addresses → add and verify every family member's e-mail`);
  return "";
}

/** `wrangler auth token --json`, captured and never printed. */
function wranglerAuth() {
  const r = spawnSync("npx", ["wrangler", "auth", "token", "--json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  } catch {
    return null;
  }
}

/** Returns the security contact to publish when one was created here, else "". */
async function configureEmail() {
  console.log(`
Aliases at ${aliasDomain} need Cloudflare Email Routing: routing turned on for that domain, the
zone's catch-all rule sending to the Worker "${workerName}" (it refuses every address outside
${aliasDomain}), and each member's login e-mail as a verified destination.`);
  if (!yes(await ask("Configure Email Routing automatically now? (y/n)", "y"))) return manualEmailSteps();
  const auth = wranglerAuth();
  if (!auth) {
    console.log("⚠ Could not read wrangler's credentials (npx wrangler login).");
    return manualEmailSteps();
  }
  const api = cfApi(auth);
  const zone = await findZone(api, aliasDomain);
  if (!zone) {
    console.log(`⚠ ${aliasDomain} isn't on a zone of this Cloudflare account.`);
    return manualEmailSteps();
  }
  const er = emailRouting(api, { zoneId: zone.id, accountId: zone.accountId });

  // 1. Routing DNS for the alias domain (a subdomain, or the zone itself).
  const mx = await routedByCloudflare(aliasDomain);
  if (mx.cloudflare) console.log(`✔ Email Routing already receives mail for ${aliasDomain}.`);
  else if (mx.any)
    console.log(`⚠ ${aliasDomain} has MX records of another mail provider; leaving them alone (aliases need Email Routing there).`);
  else {
    await er.enableDns(aliasDomain);
    enabledDns.add(aliasDomain);
    console.log(`✔ Enabled Email Routing for ${aliasDomain} (Cloudflare adds its MX, SPF and DKIM records).`);
  }

  // 2. The zone's catch-all rule → the Worker. Literal rules (e.g. hello@${zone.name}) still win.
  const rule = await er.catchAll(); // unreadable → stop: never overwrite a rule we could not see
  const plan = catchAllPlan(rule, workerName);
  if (plan === "ok") console.log(`✔ The catch-all rule of ${zone.name} already sends to the Worker ${workerName}.`);
  else {
    let go = plan === "set";
    if (plan === "ask") {
      console.log(`\nThe catch-all rule of ${zone.name} is currently ${describeRule(rule)}.`);
      console.log(
        `Aliases need it to send to the Worker ${workerName}; mail to other unknown addresses of ${zone.name} would then be refused.`,
      );
      go = yes(await ask(`Replace it with "Send to Worker ${workerName}"? (y/n)`, "n"));
    }
    if (go) {
      await er.setCatchAllWorker(workerName);
      console.log(`✔ Catch-all of ${zone.name} → Worker ${workerName}.`);
    } else console.log(`⚠ Kept it. Aliases won't receive mail until the catch-all sends to the Worker ${workerName}.`);
  }

  // 3. The owner's destination address (Cloudflare only forwards to verified addresses).
  const owner = (await ask("Your e-mail (the login of the owner account you'll create; alias mail and alerts go there)", "")).trim();
  if (!EMAIL.test(owner)) {
    console.log("Skipped. Add destination addresses later: Email Routing → Destination addresses.");
    return "";
  }
  const addresses = await er.addresses();
  const found = addresses.find((a) => a.email?.toLowerCase() === owner.toLowerCase());
  if (!found) {
    await er.createAddress(owner);
    console.log(`✔ Added ${owner} as a destination. Cloudflare just e-mailed it a verification link: click it.`);
  } else if (!found.verified)
    console.log(`⚠ ${owner} is a destination but not verified yet: click the link in Cloudflare's e-mail (the dashboard can resend it).`);
  else console.log(`✔ ${owner} is a verified destination.`);
  console.log("  Family members: add and verify each login e-mail too (Email Routing → Destination addresses).");

  // 4. security@ for security.txt, unless the operator already gave a contact of their own.
  if (!defaultContact) return "";
  const apexRouted = (await routedByCloudflare(zone.name)).cloudflare || enabledDns.has(zone.name);
  if (!apexRouted) {
    console.log(`\n${zone.name} doesn't receive mail through Email Routing, so setup can't create security@${zone.name} there.`);
    return "";
  }
  const address = `security@${zone.name}`;
  const existing = ruleFor(await er.rules(), address);
  if (existing) {
    console.log(`\n${address} already has a rule (${describeRule(existing)}).`);
    return yes(await ask(`Publish ${address} as this instance's security contact? (y/n)`, "y")) ? address : "";
  }
  if (!yes(await ask(`\nCreate ${address} → ${owner} and publish it as this instance's security contact? (y/n)`, "y"))) return "";
  await er.createForward(address, owner);
  console.log(`✔ ${address} forwards to ${owner} (once ${owner} is verified).`);
  return address;
}

let newContact = "";
if (aliasDomain) {
  try {
    newContact = await configureEmail();
  } catch (e) {
    console.log(`\n⚠ ${e instanceof CfApiError ? e.message : `Email Routing setup failed: ${e?.message ?? e}`}`);
    if (e instanceof CfApiError && (e.status === 401 || e.status === 403))
      console.log("  Your wrangler login may lack Email Routing permissions. Finish it in the dashboard:");
    manualEmailSteps();
  }
}
if (newContact) {
  // A var: one more (quick) deploy of the already built Worker publishes it in security.txt.
  cfg.vars.SECURITY_CONTACT = newContact;
  writeFileSync(prodCfg, JSON.stringify(cfg, null, 2));
  wr(["deploy", "-c", "wrangler.production.jsonc"]);
  console.log(`✔ security.txt now lists mailto:${newContact}`);
}

// Alerts from a subdomain without DKIM fail strict DMARC alignment of the parent: spam folder.
const alertDomain = alertFrom.split("@")[1];
if (alertDomain && !enabledDns.has(alertDomain)) {
  const w = await dmarcWarning(alertDomain);
  if (w) console.log(`\n⚠ ${w}`);
}

if (bootstrap) {
  console.log(`\nSetup token (use it ONCE to create the owner account):\n\n    ${bootstrap}\n`);
  console.log(`Also saved to ${tokenFile} (readable only by you). On the vault:`);
  for (const [i, s] of signUpSteps(host).entries()) console.log(`  ${i + 1}. ${s}`);
  console.log("Lost it before signing up? pnpm --filter @paopass/server run bootstrap   (makes a new one)");
} else {
  console.log("\nNo owner account yet, or lost the setup token? pnpm --filter @paopass/server run bootstrap");
}
rl.close();
