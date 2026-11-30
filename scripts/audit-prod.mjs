#!/usr/bin/env node
// External, low-intensity check of a deployed instance — what an attacker sees from outside.
//
//   pnpm run audit:prod vault.example.com [--workers-dev <account-subdomain>] [--alias-domain <domain>] [--challenge-host <host>] [--zone <zone>]
//
// DNS checks (CAA, DNSSEC, SPF, DMARC) run on the zone: the registrable domain of the host
// (Public Suffix List: pass.example.com.br → example.com.br), or --zone for a delegated subzone.
//
// Sends about 30 ordinary requests (no brute force, no login attempts, nothing that consumes
// rate-limit buckets of real accounts; a few more, about 3 MB, when the instance publishes
// extension packages at /ext/) and a few public DNS queries. Writes
// reports/prod-audit-<host>.md (gitignored: it describes one instance's configuration).
// Run it only against an instance you operate.
import { resolveCaa, resolveMx, resolveTxt } from "node:dns/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { connect } from "node:tls";
import { auditExtension } from "./lib/ext-audit.mjs";
import { zoneOf } from "./lib/zone.mjs";

const args = process.argv.slice(2).filter((a) => a !== "--");
const VALUE_FLAGS = ["--workers-dev", "--alias-domain", "--challenge-host", "--zone"];
const host = (args.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.includes(args[i - 1])) ?? "").toLowerCase();
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) {
  console.error(
    "usage: pnpm run audit:prod <vault hostname> [--workers-dev <account-subdomain>] [--alias-domain <domain>] [--challenge-host <host>] [--zone <zone>]",
  );
  process.exit(2);
}
const wdIdx = args.indexOf("--workers-dev");
const workersDev = wdIdx >= 0 ? args[wdIdx + 1] : "";
const chIdx = args.indexOf("--challenge-host");
const challengeHost = (chIdx >= 0 ? (args[chIdx + 1] ?? "") : "").toLowerCase();
if (chIdx >= 0 && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(challengeHost)) {
  console.error("--challenge-host needs the bot-check hostname, e.g. verify.example.com");
  process.exit(2);
}
const base = `https://${host}`;
const results = [];
const check = (area, name, status, detail = "") => {
  results.push({ area, name, status, detail });
  console.log(
    `${status === "pass" ? "✔" : status === "warn" ? "⚠" : status === "info" ? "·" : "✖"} ${area}: ${name}${detail ? ` — ${detail}` : ""}`,
  );
};
const req = (path, init = {}) => fetch(`${base}${path}`, { redirect: "manual", signal: AbortSignal.timeout(15000), ...init });
const zIdx = args.indexOf("--zone");
let zone;
try {
  zone = zoneOf(host, zIdx >= 0 ? (args[zIdx + 1] ?? "") || undefined : undefined);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

// TLS: which protocol versions does the edge accept?
async function tlsAccepts(version) {
  return new Promise((resolve) => {
    const s = connect({ host, port: 443, servername: host, minVersion: version, maxVersion: version, timeout: 10000 }, () => {
      resolve(true);
      s.end();
    });
    s.on("error", () => resolve(false));
    s.on("timeout", () => {
      resolve(false);
      s.destroy();
    });
  });
}
const tls = {};
for (const v of ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"]) tls[v] = await tlsAccepts(v);
if (tls["TLSv1"] === false && tls["TLSv1.1"] === false) check("TLS", "TLS 1.0/1.1 refused", "pass");
else check("TLS", "TLS 1.0/1.1 refused", "fail", "set Minimum TLS Version to 1.2+ (SSL/TLS → Edge Certificates)");
check("TLS", "TLS 1.3 offered", tls["TLSv1.3"] ? "pass" : "fail");
check("TLS", "TLS 1.2", "info", tls["TLSv1.2"] ? "accepted" : "refused (TLS 1.3 only: strongest, drops very old clients)");

// HTTP → HTTPS
const plain = await fetch(`http://${host}/api/v1/health`, { redirect: "manual", signal: AbortSignal.timeout(15000) }).catch(() => null);
const loc = plain?.headers.get("location") ?? "";
check(
  "HTTPS",
  "plain http redirects to https",
  plain && plain.status >= 300 && plain.status < 400 && loc.startsWith("https://") ? "pass" : "fail",
);

// Security headers on the web vault and the API
const page = await req("/");
const ph = page.headers;
const csp = ph.get("content-security-policy") ?? "";
// Cloudflare's "JavaScript detections" (Bot Fight Mode) rewrites HTML to add an inline script.
// The CSP blocks it, but the served page no longer matches the build (and logs CSP violations).
const injected = (html) => html.includes("/cdn-cgi/challenge-platform/");
const pageHtml0 = await page.clone().text();
check(
  "Headers",
  "the edge injects no script into the vault page",
  injected(pageHtml0) ? "warn" : "pass",
  injected(pageHtml0) ? "Cloudflare JavaScript detections is on: turn it off (Security → Bots)" : "",
);
const hsts = ph.get("strict-transport-security") ?? "";
const maxAge = Number(/max-age=(\d+)/.exec(hsts)?.[1] ?? 0);
check(
  "Headers",
  "HSTS ≥ 1 year with includeSubDomains",
  maxAge >= 31536000 && /includesubdomains/i.test(hsts) ? "pass" : "fail",
  hsts || "missing",
);
for (const d of [
  "default-src 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "object-src 'none'",
  "base-uri 'none'",
])
  check("Headers", `CSP ${d}`, csp.includes(d) ? "pass" : "fail");
check("Headers", "CSP has no unsafe-inline/unsafe-eval", /unsafe-inline|'unsafe-eval'/.test(csp) ? "fail" : "pass");
for (const [k, v] of [
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "no-referrer"],
  ["cross-origin-opener-policy", "same-origin"],
  ["cross-origin-embedder-policy", "require-corp"],
])
  check("Headers", `${k}: ${v}`, (ph.get(k) ?? "").toLowerCase() === v.toLowerCase() ? "pass" : "fail", ph.get(k) ?? "missing");
const api = await req("/api/v1/health");
check("Headers", "API responses are no-store", api.headers.get("cache-control") === "no-store" ? "pass" : "fail");
check(
  "Headers",
  "API responses not cached at the edge",
  ["HIT", "STALE"].includes(api.headers.get("cf-cache-status") ?? "") ? "fail" : "pass",
);
const powered = ["x-powered-by", "x-aspnet-version", "server-timing"].filter((h) => api.headers.get(h));
check("Headers", "no technology/timing disclosure headers", powered.length ? "warn" : "pass", powered.join(", "));

// Request guards: cross-site, content type, methods, CORS, error verbosity
const evil = { Origin: "https://evil.example", "Content-Type": "application/json" };
const cross = await req("/api/v1/auth/login/start", { method: "POST", headers: evil, body: "{}" });
check("Guards", "cross-origin POST refused", cross.status === 403 ? "pass" : "fail", `HTTP ${cross.status}`);
const pre = await req("/api/v1/auth/login/start", {
  method: "OPTIONS",
  headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
});
check("Guards", "no CORS grant to other origins", pre.headers.get("access-control-allow-origin") ? "fail" : "pass");
const text = await req("/api/v1/auth/login/start", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
check("Guards", "non-JSON body refused (CSRF via simple request)", text.status === 415 ? "pass" : "fail", `HTTP ${text.status}`);
const trace = await req("/", { method: "TRACE" }).catch(() => null);
check("Guards", "TRACE not allowed", !trace || trace.status >= 400 ? "pass" : "fail");
const bad = await req("/api/v1/auth/login/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"email":1' });
const badBody = await bad.text();
check("Guards", "malformed JSON → generic 400", bad.status === 400 && !/at \w+ \(|stack|valibot|expected/i.test(badBody) ? "pass" : "fail");
// fetch can't send Upgrade headers; use a raw https request.
const ws = await new Promise((resolve) => {
  const r = httpsRequest(
    {
      host,
      path: "/api/v1/realtime",
      timeout: 15000,
      headers: {
        Upgrade: "websocket",
        Connection: "Upgrade",
        Origin: "https://evil.example",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", // gitleaks:allow (RFC 6455 sample nonce)
      },
    },
    (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    },
  );
  r.on("upgrade", (res, socket) => {
    socket.destroy();
    resolve({ status: 101 });
  });
  r.on("error", () => resolve({ status: 0 }));
  r.end();
});
check("Guards", "cross-origin WebSocket refused", ws.status === 403 ? "pass" : "fail", `HTTP ${ws.status}`);
let fuzz500 = 0;
for (const id of ["'", "%22", "A".repeat(300), "%F0%9F%98%80", "..%2f..%2fhealth"])
  for (const ep of ["info", "open"]) {
    const r = await req(`/api/v1/public/sends/${id}/${ep}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (r.status >= 500) fuzz500++;
  }
check("Guards", "malformed public Send requests never 5xx", fuzz500 ? "fail" : "pass", fuzz500 ? `${fuzz500} errors` : "");

// Public metadata
const sec = await req("/.well-known/security.txt");
const secTxt = sec.ok ? await sec.text() : "";
const contact = /^Contact:\s*(.+)$/m.exec(secTxt)?.[1]?.trim() ?? "";
const expires = Date.parse(/^Expires:\s*(.+)$/m.exec(secTxt)?.[1] ?? "");
check("Disclosure", "security.txt present with future Expires", sec.ok && expires > Date.now() ? "pass" : "fail");
let contactOk = !!contact;
if (contact.startsWith("https://")) {
  const r = await fetch(contact, { redirect: "manual", signal: AbortSignal.timeout(15000) }).catch(() => null);
  contactOk = !!r && r.status < 400;
}
check(
  "Disclosure",
  "security.txt Contact is reachable by outsiders",
  contactOk ? (contact.includes("github.com/phrbarbosa/paopass") ? "warn" : "pass") : "fail",
  contactOk
    ? contact.includes("github.com/phrbarbosa/paopass")
      ? "points to the PaoPass project, not to this instance's operator: set SECURITY_CONTACT"
      : contact
    : `${contact || "missing"} is not reachable (private repository?) — set SECURITY_CONTACT`,
);
const inst = await req("/api/v1/instance");
const instText = inst.ok ? await inst.text() : "";
check(
  "Disclosure",
  "instance endpoint exposes only public data",
  inst.ok ? "info" : "warn",
  inst.ok ? instText.slice(0, 200) : `HTTP ${inst.status}`,
);
const map = await req("/assets/index.js.map");
check("Disclosure", "no source maps served", (map.headers.get("content-type") ?? "").includes("json") ? "warn" : "pass");

// Extension packages (pnpm run provision-extension), when the instance publishes them: what
// /ext/index.json and updates.json list is what is served (a few more requests, about 3 MB).
for (const r of await auditExtension({ base, fetch: (url, init) => fetch(url, { signal: AbortSignal.timeout(30000), ...init }) }))
  check("Extension", r.name, r.status, r.detail);

// Bot protection (Cloudflare Turnstile on its own origin), when the instance uses it
if (challengeHost) {
  const chOrigin = `https://${challengeHost}`;
  const advertised = inst.ok ? (JSON.parse(instText || "{}").features?.challenge ?? null) : null;
  check("Bot check", "instance advertises the challenge origin", advertised === chOrigin ? "pass" : "fail", String(advertised));
  const frameSrc = /(?:^|;)\s*frame-src ([^;]*)/.exec(csp)?.[1]?.trim() ?? "";
  check("Bot check", "vault CSP frames only the challenge origin", frameSrc === chOrigin ? "pass" : "fail", frameSrc || "no frame-src");
  const noToken = await req("/api/v1/auth/login/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "audit-probe@example.invalid", startLoginRequest: "AAAA" }),
  });
  const noTokenBody = await noToken.json().catch(() => ({}));
  check(
    "Bot check",
    "login/start without a token is refused before any work",
    noToken.status === 403 && noTokenBody.error === "challenge_required" ? "pass" : "fail",
    `HTTP ${noToken.status} ${noTokenBody.error ?? ""}`,
  );
  const ch = (path) => fetch(`${chOrigin}${path}`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  const pageRes = await ch(`/?action=login&parent=${encodeURIComponent(base)}`);
  const pageHtml = pageRes.ok ? await pageRes.text() : "";
  check(
    "Bot check",
    "challenge page loads for the vault",
    pageRes.status === 200 && pageHtml.includes("/challenge.js") ? "pass" : "fail",
    `HTTP ${pageRes.status}`,
  );
  const chCsp = pageRes.headers.get("content-security-policy") ?? "";
  const ancestors = /(?:^|;)\s*frame-ancestors ([^;]*)/.exec(chCsp)?.[1]?.trim().split(/\s+/) ?? [];
  check(
    "Bot check",
    "challenge CSP frame-ancestors = vault + extension pages",
    ancestors.length === 3 && ancestors.includes(base) && ancestors.includes("chrome-extension:") && ancestors.includes("moz-extension:")
      ? "pass"
      : "fail",
    ancestors.join(" ") || "missing",
  );
  for (const d of [
    "default-src 'none'",
    "script-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "base-uri 'none'",
    "form-action 'none'",
  ])
    check("Bot check", `challenge CSP ${d}`, chCsp.includes(d) ? "pass" : "fail");
  check("Bot check", "challenge CSP has no unsafe-inline/unsafe-eval", /unsafe-inline|'unsafe-eval'|\*/.test(chCsp) ? "fail" : "pass");
  const chHsts = Number(/max-age=(\d+)/.exec(pageRes.headers.get("strict-transport-security") ?? "")?.[1] ?? 0);
  check("Bot check", "challenge HSTS ≥ 1 year", chHsts >= 31536000 ? "pass" : "fail");
  for (const [k, v] of [
    ["referrer-policy", "no-referrer"],
    ["x-content-type-options", "nosniff"],
    ["cache-control", "no-store"],
    ["cross-origin-resource-policy", "cross-origin"],
    ["cross-origin-embedder-policy", "require-corp"],
  ])
    check(
      "Bot check",
      `challenge ${k}: ${v}`,
      (pageRes.headers.get(k) ?? "").toLowerCase() === v ? "pass" : "fail",
      pageRes.headers.get(k) ?? "missing",
    );
  check(
    "Bot check",
    "challenge page sends no X-Frame-Options (framed by the vault)",
    pageRes.headers.get("x-frame-options") ? "fail" : "pass",
  );
  const evilParent = await ch(`/?action=login&parent=${encodeURIComponent("https://evil.example")}`);
  const evilHtml = await evilParent.text();
  check(
    "Bot check",
    "challenge page refuses another parent (no script)",
    evilParent.status === 400 && !evilHtml.includes("/challenge.js") && !evilHtml.includes("challenges.cloudflare.com") ? "pass" : "fail",
    `HTTP ${evilParent.status}`,
  );
  const js = await ch("/challenge.js");
  check(
    "Bot check",
    "challenge script served by the Worker",
    js.status === 200 && (js.headers.get("content-type") ?? "").startsWith("text/javascript") ? "pass" : "fail",
    `HTTP ${js.status}`,
  );
  let other = 0;
  for (const p of ["/index.html", "/api/v1/health", "/.env", "/challenge.js.map", "/admin"]) {
    const r = await ch(p);
    // 403 from Cloudflare's own WAF (e.g. its managed rule for /.env) also means "nothing served".
    const edgeBlock = r.status === 403 && !r.headers.get("content-security-policy");
    if (r.status !== 404 && !edgeBlock) other++;
  }
  check("Bot check", "anything else on the challenge host is 404", other ? "fail" : "pass", other ? `${other} paths answered` : "");
} else check("Bot check", "challenge host", "info", "pass --challenge-host <host> if the instance uses bot protection");

// Alternate hostnames that would bypass the zone's WAF rules
if (workersDev) {
  const r = await fetch(`https://paopass.${workersDev}.workers.dev/api/v1/health`, { signal: AbortSignal.timeout(15000) }).catch(
    () => null,
  );
  check(
    "Exposure",
    "not reachable on workers.dev",
    !r || r.status === 404 || r.status === 421 ? "pass" : "fail",
    r ? `HTTP ${r.status}` : "no answer",
  );
} else check("Exposure", "workers.dev reachability", "info", "pass --workers-dev <account-subdomain> to test");

// DNS: certificate issuance, DNSSEC, mail authentication
const caa = await resolveCaa(zone).catch(() => []);
check(
  "DNS",
  `CAA records on ${zone}`,
  caa.length ? "pass" : "warn",
  caa.length ? caa.map((c) => c.issue ?? c.issuewild ?? c.iodef).join(", ") : "none: any CA may issue certificates for this domain",
);
const ds = await fetch(`https://cloudflare-dns.com/dns-query?name=${zone}&type=DS`, {
  headers: { accept: "application/dns-json" },
  signal: AbortSignal.timeout(15000),
})
  .then((r) => r.json())
  .catch(() => null);
check(
  "DNS",
  `DNSSEC on ${zone}`,
  ds?.Answer?.length ? "pass" : "warn",
  ds?.Answer?.length ? "DS published" : "no DS record: enable DNSSEC (DNS → Settings) and add the DS at the registrar",
);
const txt = async (n) => (await resolveTxt(n).catch(() => [])).map((r) => r.join(""));
const spf = (await txt(zone)).find((t) => t.startsWith("v=spf1")) ?? "";
const dmarc = (await txt(`_dmarc.${zone}`)).find((t) => t.startsWith("v=DMARC1")) ?? "";
check("Mail", `SPF on ${zone}`, spf ? "pass" : "warn", spf || "missing");
check("Mail", `DMARC on ${zone}`, /p=(quarantine|reject)/.test(dmarc) ? "pass" : "warn", dmarc.replace(/rua=[^;]+/g, "rua=…") || "missing");
const aIdx = args.indexOf("--alias-domain");
const aliasDomain = aIdx >= 0 ? args[aIdx + 1] : "";
if (aliasDomain) {
  const mx = await resolveMx(aliasDomain).catch(() => []);
  check(
    "Mail",
    `alias domain ${aliasDomain} has MX (Email Routing)`,
    mx.length ? "pass" : "fail",
    mx.map((m) => m.exchange).join(", ") || "no MX: aliases can't receive mail",
  );
}

const bad2 = results.filter((r) => r.status === "fail").length;
const warn = results.filter((r) => r.status === "warn").length;
const icon = { pass: "✅", warn: "⚠️", fail: "❌", info: "ℹ️" };
const md = [
  `# External check of ${host}`,
  "",
  `${new Date().toISOString()} · \`pnpm run audit:prod ${host}\` · ${results.length} checks, ${bad2} failed, ${warn} warnings.`,
  "",
  "Low-intensity checks only: ordinary requests and public DNS queries, no brute force, no login attempts.",
  "Zone settings that need dashboard access (WAF and rate-limiting rules, Bot Fight Mode, 0-RTT, account 2FA) are listed in docs/self-host.md and are not verified here.",
  "",
  "| | Area | Check | Detail |",
  "|---|---|---|---|",
  ...results.map((r) => `| ${icon[r.status]} | ${r.area} | ${r.name} | ${r.detail.replace(/\|/g, "\\|")} |`),
  "",
].join("\n");
mkdirSync("reports", { recursive: true });
writeFileSync(`reports/prod-audit-${host}.md`, md);
console.log(`\n${results.length} checks, ${bad2} failed, ${warn} warnings → reports/prod-audit-${host}.md`);
process.exit(bad2 ? 1 : 0);
