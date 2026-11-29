// node --test scripts/lib/  (run by `pnpm --filter @paopass/server run test`)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
  txt,
} from "./email-routing.mjs";

const TOKEN = "test-token-not-real";

/** A fetch that answers from `routes` ("METHOD /path" → body or (req) => body) and records calls. */
function mockFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method ?? "GET"} ${u.pathname.replace("/client/v4", "")}`;
    const call = { key, search: u.search, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const route = routes[key];
    if (route === undefined)
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: "no route" }] }), { status: 404 });
    const body = typeof route === "function" ? route(call, u) : route;
    return new Response(JSON.stringify(body), { status: body.success === false ? 400 : 200 });
  };
  return { f, calls };
}
const ok = (result, extra = {}) => ({ success: true, errors: [], result, ...extra });

describe("cfApi", () => {
  it("sends the token as a bearer header and JSON bodies", async () => {
    const { f, calls } = mockFetch({ "POST /zones/z1/email/routing/dns": ok({ name: "alias.example.com" }) });
    const api = cfApi({ type: "oauth", token: TOKEN }, f);
    assert.deepEqual(await api.request("POST", "/zones/z1/email/routing/dns", { name: "alias.example.com" }), {
      name: "alias.example.com",
    });
    assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(calls[0].headers["Content-Type"], "application/json");
    assert.deepEqual(calls[0].body, { name: "alias.example.com" });
  });

  it("uses the global API key headers for api_key credentials", async () => {
    const { f, calls } = mockFetch({ "GET /zones": ok([]) });
    await cfApi({ type: "api_key", key: "k", email: "admin@example.com" }, f).request("GET", "/zones");
    assert.equal(calls[0].headers["X-Auth-Key"], "k");
    assert.equal(calls[0].headers["X-Auth-Email"], "admin@example.com");
    assert.equal(calls[0].headers.Authorization, undefined);
  });

  it("refuses to run without credentials", () => {
    assert.throws(() => cfApi({ type: "oauth" }), /wrangler login/);
  });

  it("turns API errors into CfApiError without leaking the token", async () => {
    const { f } = mockFetch({
      "GET /zones/z1/email/routing": { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
    });
    const err = await cfApi({ type: "api_token", token: TOKEN }, f)
      .request("GET", "/zones/z1/email/routing")
      .catch((e) => e);
    assert.ok(err instanceof CfApiError);
    assert.match(err.message, /10000: Authentication error/);
    assert.doesNotMatch(err.message, new RegExp(TOKEN));
  });

  it("follows pagination", async () => {
    const { f, calls } = mockFetch({
      "GET /accounts/a1/email/routing/addresses": (_c, u) => {
        const page = Number(u.searchParams.get("page"));
        return ok([{ email: `p${page}@example.com` }], { result_info: { page, total_pages: 3 } });
      },
    });
    const items = await emailRouting(cfApi({ type: "oauth", token: TOKEN }, f), { zoneId: "z1", accountId: "a1" }).addresses();
    assert.deepEqual(
      items.map((i) => i.email),
      ["p1@example.com", "p2@example.com", "p3@example.com"],
    );
    assert.equal(calls.length, 3);
    assert.match(calls[0].search, /per_page=50/);
  });
});

describe("findZone", () => {
  it("walks up from a subdomain to its zone", async () => {
    const { f, calls } = mockFetch({
      "GET /zones": (_c, u) =>
        ok(u.searchParams.get("name") === "example.com" ? [{ id: "z1", name: "example.com", account: { id: "a1" } }] : []),
    });
    assert.deepEqual(await findZone(cfApi({ type: "oauth", token: TOKEN }, f), "vault.example.com"), {
      id: "z1",
      name: "example.com",
      accountId: "a1",
    });
    assert.deepEqual(
      calls.map((c) => new URLSearchParams(c.search).get("name")),
      ["vault.example.com", "example.com"],
    );
  });

  it("returns null when the domain is not on this account", async () => {
    const { f } = mockFetch({ "GET /zones": ok([]) });
    assert.equal(await findZone(cfApi({ type: "oauth", token: TOKEN }, f), "alias.example.org"), null);
  });
});

describe("emailRouting", () => {
  const setup = (routes) => {
    const m = mockFetch(routes);
    return { ...m, er: emailRouting(cfApi({ type: "oauth", token: TOKEN }, m.f), { zoneId: "z1", accountId: "a1" }) };
  };

  it("points the catch-all at the Worker", async () => {
    const { er, calls } = setup({ "PUT /zones/z1/email/routing/rules/catch_all": ok({}) });
    await er.setCatchAllWorker("paopass");
    assert.deepEqual(calls[0].body, {
      enabled: true,
      matchers: [{ type: "all" }],
      actions: [{ type: "worker", value: ["paopass"] }],
    });
  });

  it("enables routing DNS for the alias subdomain", async () => {
    const { er, calls } = setup({ "POST /zones/z1/email/routing/dns": ok({}) });
    await er.enableDns("alias.example.com");
    assert.equal(calls[0].key, "POST /zones/z1/email/routing/dns");
    assert.deepEqual(calls[0].body, { name: "alias.example.com" });
  });

  it("creates a literal forward rule and destination addresses", async () => {
    const { er, calls } = setup({
      "POST /zones/z1/email/routing/rules": ok({ id: "r1" }),
      "POST /accounts/a1/email/routing/addresses": ok({ email: "owner@example.net", verified: null }),
    });
    await er.createForward("security@example.com", "owner@example.net");
    await er.createAddress("owner@example.net");
    assert.deepEqual(calls[0].body.matchers, [{ type: "literal", field: "to", value: "security@example.com" }]);
    assert.deepEqual(calls[0].body.actions, [{ type: "forward", value: ["owner@example.net"] }]);
    assert.deepEqual(calls[1].body, { email: "owner@example.net" });
  });
});

describe("rule helpers", () => {
  const worker = { enabled: true, matchers: [{ type: "all" }], actions: [{ type: "worker", value: ["paopass"] }] };
  it("plans the catch-all change", () => {
    assert.equal(catchAllPlan(worker, "paopass"), "ok");
    assert.equal(catchAllPlan({ ...worker, enabled: false }, "paopass"), "set");
    assert.equal(catchAllPlan({ enabled: false, actions: [{ type: "drop" }] }, "paopass"), "set");
    assert.equal(catchAllPlan(undefined, "paopass"), "set");
    assert.equal(catchAllPlan({ enabled: true, actions: [{ type: "forward", value: ["someone@example.net"] }] }, "paopass"), "ask");
    assert.equal(catchAllPlan({ enabled: true, actions: [{ type: "worker", value: ["other"] }] }, "paopass"), "ask");
    assert.equal(catchAllPlan({ enabled: true, actions: [{ type: "drop" }] }, "paopass"), "ask");
  });

  it("describes rules", () => {
    assert.equal(describeRule(worker), "enabled: send to Worker paopass");
    assert.equal(
      describeRule({ enabled: true, actions: [{ type: "forward", value: ["a@example.net"] }] }),
      "enabled: forward to a@example.net",
    );
    assert.equal(describeRule({ enabled: false, actions: [{ type: "drop" }] }), "disabled: drop");
  });

  it("finds the literal rule for an address", () => {
    const rules = [
      { id: "1", matchers: [{ type: "literal", field: "to", value: "hello@example.com" }] },
      { id: "2", matchers: [{ type: "literal", field: "to", value: "Security@example.com" }] },
    ];
    assert.equal(ruleFor(rules, "security@example.com")?.id, "2");
    assert.equal(ruleFor(rules, "abuse@example.com"), undefined);
  });
});

describe("DNS checks", () => {
  /** DoH answers: name/type → data strings. */
  const dns = (records) => async (url) => {
    const u = new URL(url);
    const data = records[`${u.searchParams.get("name")}/${u.searchParams.get("type")}`] ?? [];
    return new Response(JSON.stringify({ Status: 0, Answer: data.map((d) => ({ data: d })) }));
  };

  it("joins quoted TXT chunks", async () => {
    assert.deepEqual(await txt("_dmarc.example.com", dns({ "_dmarc.example.com/TXT": ['"v=DMARC1; p=reject; " "adkim=s"'] })), [
      "v=DMARC1; p=reject; adkim=s",
    ]);
  });

  it("recognizes Cloudflare MX records", async () => {
    const f = dns({ "alias.example.com/MX": ["13 route1.mx.cloudflare.net."], "example.com/MX": ["10 mx.example.net."] });
    assert.deepEqual(await routedByCloudflare("alias.example.com", f), { any: true, cloudflare: true });
    assert.deepEqual(await routedByCloudflare("example.com", f), { any: true, cloudflare: false });
    assert.deepEqual(await routedByCloudflare("none.example.com", f), { any: false, cloudflare: false });
  });

  it("warns about strict DMARC alignment on the parent without DKIM on the alert domain", async () => {
    const strict = { "_dmarc.example.com/TXT": ['"v=DMARC1; p=quarantine; adkim=s; aspf=s"'] };
    const w = await dmarcWarning("alias.example.com", dns(strict));
    assert.match(w, /DMARC on example\.com uses strict alignment \(adkim=s, aspf=s\)/);
    assert.match(w, /cf2024-1\._domainkey\.alias\.example\.com/);
  });

  it("stays quiet with relaxed alignment, a DKIM key, or no DMARC", async () => {
    assert.equal(await dmarcWarning("alias.example.com", dns({ "_dmarc.example.com/TXT": ['"v=DMARC1; p=reject"'] })), null);
    assert.equal(
      await dmarcWarning(
        "alias.example.com",
        dns({
          "_dmarc.example.com/TXT": ['"v=DMARC1; p=reject; adkim=s"'],
          "cf2024-1._domainkey.alias.example.com/TXT": ['"v=DKIM1; h=sha256; k=rsa; p=MIIB"'],
        }),
      ),
      null,
    );
    assert.equal(await dmarcWarning("alias.example.com", dns({})), null);
    // A subdomain's own DMARC record wins over the parent's.
    assert.equal(
      await dmarcWarning(
        "alias.example.com",
        dns({ "_dmarc.alias.example.com/TXT": ['"v=DMARC1; p=none"'], "_dmarc.example.com/TXT": ['"v=DMARC1; p=reject; aspf=s"'] }),
      ),
      null,
    );
  });

  it("treats DoH failures as no records", async () => {
    const down = async () => {
      throw new TypeError("network down");
    };
    assert.equal(await dmarcWarning("alias.example.com", down), null);
  });
});
