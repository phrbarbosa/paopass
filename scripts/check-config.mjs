#!/usr/bin/env node
// Repository configuration guard (CI gate). Fails when a committed file would weaken the
// security posture: instance-specific or remote bindings in wrangler.jsonc, unpinned GitHub
// Actions or tool images, secrets tracked by git, or expired scanner exceptions.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { stripJsonc } from "./jsonc.mjs";

const root = new URL("..", import.meta.url).pathname;
const problems = [];
const fail = (m) => problems.push(m);
const read = (p) => readFileSync(join(root, p), "utf8");

// 1. wrangler.jsonc is the generic dev template: no instance data, no remote resources.
const wr = JSON.parse(stripJsonc(read("apps/server/wrangler.jsonc")));
const walk = (o, path = "") => {
  if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      if (k === "remote" && v === true) fail(`wrangler.jsonc: remote binding at ${path}`);
      if (k === "database_id")
        fail(`wrangler.jsonc: database_id committed at ${path} (instance-specific; belongs in wrangler.production.jsonc)`);
      walk(v, `${path}/${k}`);
    }
};
walk(wr);
const expected = new Set(["DB", "FILES", "MAILER", "RATE_LIMITER", "SYNC_HUB", "ACCOUNT_LIMITER"]);
const bindings = [
  ...(wr.d1_databases ?? []).map((b) => b.binding),
  ...(wr.r2_buckets ?? []).map((b) => b.binding),
  ...(wr.send_email ?? []).map((b) => b.name),
  ...(wr.ratelimits ?? []).map((b) => b.name),
  ...(wr.durable_objects?.bindings ?? []).map((b) => b.name),
];
for (const b of bindings) if (!expected.has(b)) fail(`wrangler.jsonc: unexpected binding "${b}"`);
if (new Set(bindings).size !== bindings.length) fail("wrangler.jsonc: duplicate binding names");
if (wr.routes) fail("wrangler.jsonc: routes are instance-specific (use the setup script)");
// A workers.dev or preview URL bypasses the zone's WAF / rate-limiting rules.
if (wr.workers_dev !== false) fail("wrangler.jsonc: workers_dev must be false (serve only on the custom domain)");
if (wr.preview_urls !== false) fail("wrangler.jsonc: preview_urls must be false");
if (!/^http:\/\/localhost(:\d+)?$/.test(wr.vars?.INSTANCE_ORIGIN ?? ""))
  fail("wrangler.jsonc: INSTANCE_ORIGIN must stay the localhost dev default");
const requiredVars = ["INSTANCE_ORIGIN", "INSTANCE_NAME", "SECURITY_CONTACT", "SESSION_MAX_DAYS", "REQUIRE_2FA"];
const knownVars = new Set([...requiredVars, "ALIAS_DOMAIN", "ALIAS_MAX_PER_USER", "ALERT_FROM", "ATTACHMENT_QUOTA_MB", "CHALLENGE_ORIGIN"]);
// Bot protection is instance-specific: the committed template keeps it off.
if ((wr.vars?.CHALLENGE_ORIGIN ?? "") !== "") fail("wrangler.jsonc: CHALLENGE_ORIGIN must stay empty (set by the setup script)");
for (const k of requiredVars) if (!(k in (wr.vars ?? {}))) fail(`wrangler.jsonc: missing var ${k}`);
for (const k of Object.keys(wr.vars ?? {})) if (!knownVars.has(k)) fail(`wrangler.jsonc: unexpected var "${k}"`);
if (wr.vars?.REQUIRE_2FA !== undefined && !["true", "false"].includes(wr.vars.REQUIRE_2FA))
  fail('wrangler.jsonc: REQUIRE_2FA must be "true" or "false"');
if (wr.vars?.SESSION_MAX_DAYS !== undefined && !(Number(wr.vars.SESSION_MAX_DAYS) >= 1))
  fail("wrangler.jsonc: SESSION_MAX_DAYS must be a positive number of days");
const age = (Date.now() - Date.parse(wr.compatibility_date)) / 86_400_000;
if (!(age <= 90)) fail(`wrangler.jsonc: compatibility_date ${wr.compatibility_date} is older than 90 days`);

// 1b. The challenge Worker (Turnstile page): same rules, and it must stay binding-free.
const chPath = "apps/challenge/wrangler.jsonc";
const ch = JSON.parse(stripJsonc(read(chPath)));
const chWalk = (o, path = "") => {
  if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      if (k === "remote" && v === true) fail(`${chPath}: remote binding at ${path}`);
      chWalk(v, `${path}/${k}`);
    }
};
chWalk(ch);
const chBindingKeys = [
  "d1_databases",
  "r2_buckets",
  "kv_namespaces",
  "durable_objects",
  "services",
  "queues",
  "send_email",
  "ratelimits",
  "analytics_engine_datasets",
  "vectorize",
  "hyperdrive",
  "ai",
  "browser",
  "assets",
  "workflows",
  "secrets_store_secrets",
];
for (const k of chBindingKeys)
  if (ch[k] !== undefined) fail(`${chPath}: "${k}" is not allowed (the challenge Worker has no bindings or assets)`);
if (ch.routes || ch.route) fail(`${chPath}: routes are instance-specific (use the setup script)`);
if (ch.workers_dev !== false) fail(`${chPath}: workers_dev must be false (serve only on the custom domain)`);
if (ch.preview_urls !== false) fail(`${chPath}: preview_urls must be false`);
if (ch.vars?.SITE_KEY !== "1x00000000000000000000AA") fail(`${chPath}: SITE_KEY must stay Cloudflare's test key 1x00000000000000000000AA`);
if (!/^http:\/\/localhost(:\d+)?$/.test(ch.vars?.PARENT_ORIGIN ?? "")) fail(`${chPath}: PARENT_ORIGIN must stay a localhost dev default`);
if (!/^http:\/\/localhost(:\d+)?$/.test(ch.vars?.CHALLENGE_ORIGIN ?? ""))
  fail(`${chPath}: CHALLENGE_ORIGIN must stay a localhost dev default`);
for (const k of Object.keys(ch.vars ?? {}))
  if (!["SITE_KEY", "PARENT_ORIGIN", "CHALLENGE_ORIGIN"].includes(k)) fail(`${chPath}: unexpected var "${k}"`);
const chAge = (Date.now() - Date.parse(ch.compatibility_date)) / 86_400_000;
if (!(chAge <= 90)) fail(`${chPath}: compatibility_date ${ch.compatibility_date} is older than 90 days`);

// 2. Files that must never be tracked.
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
const forbidden = [
  /(^|\/)\.dev\.vars$/,
  /wrangler\.production\.jsonc$/,
  /(^|\/)\.secrets-.*\.json$/,
  /instance-secrets-.*\.json$/,
  /paopass-setup-token-.*\.txt$/,
  /(^|\/)\.env(\..+)?$/,
  /\.pem$/,
  /\.p12$/,
  /(^|\/)branding\/custom\//,
];
for (const f of tracked) if (forbidden.some((r) => r.test(f))) fail(`tracked file must not be committed: ${f}`);

// 3. GitHub Actions pinned by full commit SHA.
const wfDir = join(root, ".github/workflows");
if (existsSync(wfDir))
  for (const f of readdirSync(wfDir)) {
    const lines = read(`.github/workflows/${f}`).split("\n");
    lines.forEach((l, i) => {
      const m = l.match(/^\s*-?\s*uses:\s*([^\s#]+)/);
      if (m && !m[1].startsWith("./") && !/@[0-9a-f]{40}$/.test(m[1])) fail(`${f}:${i + 1}: action not pinned by commit SHA: ${m[1]}`);
    });
  }

// 4. Tool images pinned by digest.
const tools = JSON.parse(read("scripts/ci/tools.json"));
for (const [n, t] of Object.entries(tools))
  if (!n.startsWith("$") && !/^sha256:[0-9a-f]{64}$/.test(t.digest ?? "")) fail(`tools.json: ${n} has no digest`);

// 5. Scanner exceptions must carry a reason and must not be expired.
const today = new Date().toISOString().slice(0, 10);
if (existsSync(join(root, "osv-scanner.toml"))) {
  const blocks = read("osv-scanner.toml").split("[[IgnoredVulns]]").slice(1);
  for (const b of blocks) {
    const id = b.match(/id\s*=\s*"([^"]+)"/)?.[1];
    const until = b.match(/ignoreUntil\s*=\s*([0-9-]{10})/)?.[1];
    if (!/reason\s*=\s*"[^"]{10,}"/.test(b)) fail(`osv-scanner.toml: ${id} needs a reason`);
    if (!until || until < today) fail(`osv-scanner.toml: ${id} exception expired or has no ignoreUntil`);
  }
}
if (existsSync(join(root, ".trivyignore.yaml"))) {
  const entries = read(".trivyignore.yaml")
    .split(/\n(?=\s*- id:)/)
    .filter((b) => /- id:/.test(b));
  for (const b of entries) {
    const id = b.match(/- id:\s*(\S+)/)?.[1];
    const until = b.match(/expired_at:\s*([0-9-]{10})/)?.[1];
    if (!/statement:\s*\S.{9,}/.test(b)) fail(`.trivyignore.yaml: ${id} needs a statement (why it is safe to ignore)`);
    if (!until || until < today) fail(`.trivyignore.yaml: ${id} exception expired or has no expired_at`);
  }
}
if (existsSync(join(root, ".zap/rules.tsv"))) {
  read(".zap/rules.tsv")
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("#"))
    .forEach((l, i) => {
      const [id, action, why] = l.split("\t");
      if (!/^\d+$/.test(id ?? "") || !["IGNORE", "WARN", "FAIL"].includes(action ?? ""))
        fail(`.zap/rules.tsv:${i + 1}: expected "<plugin id> TAB <IGNORE|WARN|FAIL> TAB <justification>"`);
      else if ((why ?? "").trim().length < 20) fail(`.zap/rules.tsv: rule ${id} needs a justification`);
    });
}

if (problems.length) {
  console.error(`check-config: ${problems.length} problem(s)\n` + problems.map((p) => `  ✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log("check-config: ok");
