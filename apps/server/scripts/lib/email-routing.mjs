// Cloudflare Email Routing for the setup script: routing DNS for the alias domain, the catch-all
// rule to the Worker, destination addresses and a security@ forward. Plus a DNS-over-HTTPS check
// for DMARC alignment problems that send security alerts to spam.
//
// Every function takes its fetch, so tests run against a mocked API (scripts/lib/*.test.mjs).
// The API token comes from `wrangler auth token --json` and is only ever put in a header.

const API = "https://api.cloudflare.com/client/v4";
const DOH = "https://cloudflare-dns.com/dns-query";

export class CfApiError extends Error {
  constructor(method, path, status, errors) {
    const detail = (errors ?? []).map((e) => `${e.code}: ${e.message}`).join("; ") || `HTTP ${status}`;
    super(`Cloudflare API ${method} ${path.split("?")[0]} failed (${detail})`);
    this.name = "CfApiError";
    this.status = status;
    this.errors = errors ?? [];
  }
}

/**
 * A Cloudflare API client. `auth` is the output of `wrangler auth token --json`:
 * { type: "oauth" | "api_token", token } or { type: "api_key", key, email }.
 */
export function cfApi(auth, fetchImpl = globalThis.fetch) {
  const headers =
    auth?.type === "api_key"
      ? { "X-Auth-Email": auth.email, "X-Auth-Key": auth.key }
      : auth?.token
        ? { Authorization: `Bearer ${auth.token}` }
        : null;
  if (!headers) throw new Error("no Cloudflare credentials: run `npx wrangler login`");
  async function call(method, path, body) {
    const res = await fetchImpl(API + path, {
      method,
      headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new CfApiError(method, path, res.status, data?.errors);
    return data;
  }
  return {
    call,
    /** The `result` of one request. */
    async request(method, path, body) {
      return (await call(method, path, body)).result;
    },
    /** Every item of a paginated GET (50 per page). */
    async list(path) {
      const items = [];
      for (let page = 1; ; page++) {
        const sep = path.includes("?") ? "&" : "?";
        const data = await call("GET", `${path}${sep}page=${page}&per_page=50`);
        items.push(...(data.result ?? []));
        const pages = data.result_info?.total_pages ?? 1;
        if (page >= pages || !data.result?.length) return items;
      }
    },
  };
}

/** The Cloudflare zone holding `domain` (itself or the closest parent): { id, name, accountId }. */
export async function findZone(api, domain) {
  const labels = domain.toLowerCase().split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    const name = labels.slice(i).join(".");
    const zones = await api.request("GET", `/zones?name=${encodeURIComponent(name)}`);
    const z = zones?.find((x) => x.name === name);
    if (z) return { id: z.id, name: z.name, accountId: z.account?.id };
  }
  return null;
}

/** Email Routing calls for one zone (and its account, for destination addresses). */
export function emailRouting(api, { zoneId, accountId }) {
  const z = `/zones/${zoneId}/email/routing`;
  return {
    settings: () => api.request("GET", z),
    /** Enables routing for `name` (the zone itself or a subdomain): Cloudflare adds MX, SPF and DKIM. */
    enableDns: (name) => api.request("POST", `${z}/dns`, { name }),
    catchAll: () => api.request("GET", `${z}/rules/catch_all`),
    setCatchAllWorker: (worker) =>
      api.request("PUT", `${z}/rules/catch_all`, {
        enabled: true,
        matchers: [{ type: "all" }],
        actions: [{ type: "worker", value: [worker] }],
      }),
    rules: () => api.list(`${z}/rules`),
    createForward: (to, destination) =>
      api.request("POST", `${z}/rules`, {
        name: `${to} → ${destination}`,
        enabled: true,
        matchers: [{ type: "literal", field: "to", value: to }],
        actions: [{ type: "forward", value: [destination] }],
      }),
    addresses: () => api.list(`/accounts/${accountId}/email/routing/addresses`),
    createAddress: (email) => api.request("POST", `/accounts/${accountId}/email/routing/addresses`, { email }),
  };
}

/** One line describing a routing rule, for questions like "replace it?". */
export function describeRule(rule) {
  if (!rule) return "none";
  const acts = (rule.actions ?? []).map((a) => {
    const v = (a.value ?? []).join(", ");
    if (a.type === "worker") return `send to Worker ${v}`;
    if (a.type === "forward") return `forward to ${v}`;
    if (a.type === "drop") return "drop";
    return v ? `${a.type} ${v}` : a.type;
  });
  return `${rule.enabled ? "enabled" : "disabled"}: ${acts.join(" + ") || "no action"}`;
}

/**
 * What to do with the zone's catch-all rule so it reaches `worker`: "ok" (already does), "set"
 * (it is off, so nothing changes for other addresses) or "ask" (it does something else now).
 */
export function catchAllPlan(rule, worker) {
  const acts = rule?.actions ?? [];
  if (rule?.enabled && acts.length === 1 && acts[0].type === "worker" && (acts[0].value ?? []).includes(worker)) return "ok";
  if (!rule?.enabled) return "set";
  return "ask";
}

/** The literal rule already handling `address`, if any. */
export const ruleFor = (rules, address) =>
  rules.find((r) => (r.matchers ?? []).some((m) => m.type === "literal" && m.field === "to" && m.value?.toLowerCase() === address));

// ---------------------------------------------------------------- DNS over HTTPS

/** Records of `type` for `name` via DNS over HTTPS ([] on any failure). */
export async function doh(name, type, fetchImpl = globalThis.fetch) {
  try {
    const r = await fetchImpl(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(15_000),
    });
    const d = await r.json();
    return (d.Answer ?? []).map((a) => String(a.data ?? ""));
  } catch {
    return [];
  }
}

/** TXT strings for `name` (quoted chunks joined). */
export const txt = async (name, fetchImpl) =>
  (await doh(name, "TXT", fetchImpl)).map((s) => (s.match(/"((?:[^"\\]|\\.)*)"/g) ?? [s]).map((c) => c.replace(/^"|"$/g, "")).join(""));

/** True when `name` has MX records pointing at Cloudflare Email Routing. */
export async function routedByCloudflare(name, fetchImpl) {
  const mx = await doh(name, "MX", fetchImpl);
  return { any: mx.length > 0, cloudflare: mx.some((m) => /\.mx\.cloudflare\.net\.?$/i.test(m)) };
}

/** Selector of the DKIM key Cloudflare Email Routing publishes. */
export const CF_DKIM_SELECTOR = "cf2024-1";

/**
 * Alerts are sent from `alertDomain`. With strict DMARC alignment (adkim=s or aspf=s) on that
 * domain or the closest parent with a DMARC record, and no DKIM key on `alertDomain` itself,
 * receivers may put them in spam. Returns a warning, or null.
 */
export async function dmarcWarning(alertDomain, fetchImpl) {
  const labels = alertDomain.toLowerCase().split(".");
  let policy = "";
  let at = "";
  for (let i = 0; i < labels.length - 1 && !policy; i++) {
    at = labels.slice(i).join(".");
    policy = (await txt(`_dmarc.${at}`, fetchImpl)).find((t) => /^v=DMARC1/i.test(t)) ?? "";
  }
  if (!policy) return null;
  const strict = [...policy.matchAll(/\b(adkim|aspf)\s*=\s*s\b/gi)].map((m) => `${m[1].toLowerCase()}=s`);
  if (!strict.length) return null;
  const dkim = (await txt(`${CF_DKIM_SELECTOR}._domainkey.${alertDomain}`, fetchImpl)).some((t) => /v=DKIM1|k=rsa|p=/i.test(t));
  if (dkim) return null;
  return (
    `DMARC on ${at} uses strict alignment (${strict.join(", ")}) and ${alertDomain} has no DKIM key ` +
    `(${CF_DKIM_SELECTOR}._domainkey.${alertDomain}), so security alerts from ${alertDomain} may land in spam. ` +
    `Enable Email Routing on ${alertDomain} (Cloudflare publishes the DKIM key), or relax alignment to adkim=r; aspf=r.`
  );
}
