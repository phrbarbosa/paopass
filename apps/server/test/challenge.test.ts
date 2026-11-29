/**
 * Bot protection (Cloudflare Turnstile) on the four expensive unauthenticated endpoints. Siteverify
 * is stubbed by replacing the global fetch; nothing here talks to Cloudflare.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { b64u } from "@paopass/core";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { SITEVERIFY_URL } from "../src/lib/challenge.ts";
import * as opaque from "../src/vendor/opaque/index.js";

const INSTANCE = "https://pass.example";
const CHALLENGE = "https://verify.example";
// Not a real secret: shaped like a production Turnstile secret key (not one of the test keys).
const PROD_SECRET = ["0x4", "A".repeat(32)].join("");
const TEST_SECRET = ["1x", "0".repeat(31), "AA"].join("");
const ON: Partial<AppEnv> = { INSTANCE_ORIGIN: INSTANCE, CHALLENGE_ORIGIN: CHALLENGE, TURNSTILE_SECRET: PROD_SECRET };

let n = 0;
const freshIp = () => `198.19.${Math.floor(++n / 250)}.${(n % 250) + 1}`;

async function send(overrides: Partial<AppEnv>, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const req = new Request(`${INSTANCE}/api/v1${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": freshIp(), ...headers },
    body: JSON.stringify(body),
  });
  const res = await app.fetch(req, { ...(env as unknown as AppEnv), ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function bodies() {
  await opaque.ready;
  return {
    login: { email: "someone@example.com", startLoginRequest: opaque.client.startLogin({ password: "a guess" }).startLoginRequest },
    register: {
      email: "someone@example.com",
      invite: b64u(crypto.getRandomValues(new Uint8Array(32))),
      registrationRequest: opaque.client.startRegistration({ password: "x" }).registrationRequest,
    },
    recover: {
      email: "someone@example.com",
      recoveryAuth: b64u(crypto.getRandomValues(new Uint8Array(32))),
      registrationRequest: opaque.client.startRegistration({ password: "x" }).registrationRequest,
    },
    send: { auth: b64u(crypto.getRandomValues(new Uint8Array(32))) },
  };
}

const ROUTES = [
  { action: "login", path: "/auth/login/start" },
  { action: "register", path: "/auth/register/start" },
  { action: "recover", path: "/auth/recover/start" },
  { action: "send", path: `/public/sends/${"C".repeat(22)}/open` },
] as const;

type Verdict = Record<string, unknown> | "down" | "500" | "garbage";
/** Replaces fetch with a fake Siteverify; returns the requests it received. */
function stubSiteverify(verdict: (token: string) => Verdict) {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    seen.push({ url, body });
    if (url !== SITEVERIFY_URL) throw new Error(`unexpected outbound request to ${url}`);
    const v = verdict(String(body.response));
    if (v === "down") throw new TypeError("network error");
    if (v === "500") return new Response("oops", { status: 500 });
    if (v === "garbage") return new Response("<html>", { status: 200 });
    return Response.json(v);
  });
  return seen;
}

/** Bindings that record any use and then fail, to prove nothing reached D1 or a Durable Object. */
function trap() {
  const calls: string[] = [];
  const fail = (what: string) => () => {
    calls.push(what);
    throw new Error(`${what} touched`);
  };
  return {
    calls,
    env: {
      DB: { prepare: fail("DB.prepare"), batch: fail("DB.batch"), exec: fail("DB.exec") } as unknown as D1Database,
      RATE_LIMITER: { idFromName: fail("RATE_LIMITER.idFromName"), get: fail("RATE_LIMITER.get") } as unknown as AppEnv["RATE_LIMITER"],
    },
  };
}

const good = (action: string) => ({ success: true, action, hostname: "verify.example", "error-codes": [] });

afterEach(() => vi.restoreAllMocks());

describe("bot protection off (default)", () => {
  it("needs no header, calls no Siteverify and does not advertise a challenge", async () => {
    const seen = stubSiteverify(() => good("login"));
    const b = await bodies();
    const r = await send({ INSTANCE_ORIGIN: INSTANCE }, "/auth/login/start", b.login);
    // The secret alone (uploaded before the deploy that sets CHALLENGE_ORIGIN) changes nothing.
    const secretOnly = await send({ INSTANCE_ORIGIN: INSTANCE, TURNSTILE_SECRET: PROD_SECRET }, "/auth/login/start", b.login);
    expect(secretOnly.status).toBe(200);
    expect(r.status).toBe(200);
    const inst = await app.fetch(new Request(`${INSTANCE}/api/v1/instance`), { ...(env as unknown as AppEnv), INSTANCE_ORIGIN: INSTANCE });
    const features = (await inst.json<{ features: Record<string, unknown> }>()).features;
    expect(features.challenge).toBeUndefined();
    expect(seen).toHaveLength(0);
  });

  it("refuses to run with an origin but no secret, a bad origin or the vault's own origin", async () => {
    for (const bad of [
      { INSTANCE_ORIGIN: INSTANCE, CHALLENGE_ORIGIN: CHALLENGE },
      { ...ON, CHALLENGE_ORIGIN: INSTANCE },
      { ...ON, CHALLENGE_ORIGIN: "http://verify.example" },
      { ...ON, CHALLENGE_ORIGIN: "https://verify.example/path" },
      { ...ON, CHALLENGE_ORIGIN: "https://*.example" },
    ]) {
      const r = await send(bad, "/auth/login/start", (await bodies()).login);
      expect(r.status, JSON.stringify(bad)).toBe(503);
      expect((await r.json<{ error: string }>()).error).toBe("misconfigured");
    }
  });
});

describe("bot protection on", () => {
  it("advertises the challenge origin in /instance", async () => {
    const r = await app.fetch(new Request(`${INSTANCE}/api/v1/instance`), { ...(env as unknown as AppEnv), ...ON });
    expect((await r.json<{ features: { challenge: string } }>()).features.challenge).toBe(CHALLENGE);
  });

  for (const { action, path } of ROUTES) {
    it(`${path}: a missing token gets 403 challenge_required, before any D1 or Durable Object call`, async () => {
      const seen = stubSiteverify(() => good(action));
      const t = trap();
      const r = await send({ ...ON, ...t.env }, path, (await bodies())[action]);
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({
        error: "challenge_required",
        message: expect.any(String),
        challenge: { origin: CHALLENGE, action },
      });
      expect(t.calls).toEqual([]);
      expect(seen).toHaveLength(0);
    });

    it(`${path}: a refused token gets 403 challenge_failed, before any D1 or Durable Object call`, async () => {
      stubSiteverify(() => ({ success: false, "error-codes": ["invalid-input-response"] }));
      const t = trap();
      const r = await send({ ...ON, ...t.env }, path, (await bodies())[action], { "PP-Challenge": "bad-token" });
      expect(r.status).toBe(403);
      expect((await r.json<{ error: string }>()).error).toBe("challenge_failed");
      expect(t.calls).toEqual([]);
    });

    it(`${path}: a valid token lets the request through to the usual checks`, async () => {
      const seen = stubSiteverify(() => good(action));
      const t = trap();
      vi.spyOn(console, "error").mockImplementation(() => {});
      // With trapped bindings the handler fails at its first D1 / DO call: proof it got past the check.
      const r = await send({ ...ON, ...t.env }, path, (await bodies())[action], { "PP-Challenge": "good-token" });
      expect(r.status).toBe(500);
      expect(t.calls.length).toBeGreaterThan(0);
      expect(seen).toHaveLength(1);
    });
  }

  it("sends secret, token, client IP and a fresh idempotency key to Siteverify", async () => {
    const seen = stubSiteverify(() => good("login"));
    const r = await send(ON, "/auth/login/start", (await bodies()).login, { "PP-Challenge": "tok-123", "CF-Connecting-IP": "203.0.113.7" });
    expect(r.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.body).toEqual({
      secret: PROD_SECRET,
      response: "tok-123",
      remoteip: "203.0.113.7",
      idempotency_key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
  });

  it("the real endpoints answer normally after a valid token", async () => {
    stubSiteverify((tok) => good(tok));
    const b = await bodies();
    const statuses = [];
    for (const { action, path } of ROUTES) statuses.push((await send(ON, path, b[action], { "PP-Challenge": action })).status);
    // login/start 200 (decoy), register 403 invalid invite, recover 401 invalid key, send 404.
    expect(statuses).toEqual([200, 403, 401, 404]);
  });

  it("refuses a token minted for another action or on another hostname", async () => {
    const cases: [string, Verdict][] = [
      ["wrong action", { success: true, action: "send", hostname: "verify.example" }],
      ["no action", { success: true, hostname: "verify.example" }],
      ["wrong hostname", { success: true, action: "login", hostname: "evil.example" }],
      ["vault hostname", { success: true, action: "login", hostname: "pass.example" }],
      ["test-key answer under a real secret", { success: true, hostname: "example.com" }],
      ["success not exactly true", { success: "true", action: "login", hostname: "verify.example" }],
      ["spent token", { success: false, "error-codes": ["timeout-or-duplicate"] }],
    ];
    for (const [label, verdict] of cases) {
      stubSiteverify(() => verdict);
      const t = trap();
      const r = await send({ ...ON, ...t.env }, "/auth/login/start", (await bodies()).login, { "PP-Challenge": "x" });
      expect(r.status, label).toBe(403);
      expect((await r.json<{ error: string }>()).error, label).toBe("challenge_failed");
      expect(t.calls, label).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it("refuses an oversized token without calling Siteverify", async () => {
    const seen = stubSiteverify(() => good("login"));
    const r = await send(ON, "/auth/login/start", (await bodies()).login, { "PP-Challenge": "a".repeat(2049) });
    expect(r.status).toBe(403);
    expect((await r.json<{ error: string }>()).error).toBe("challenge_failed");
    expect(seen).toHaveLength(0);
  });

  it("fails closed with 503 challenge_unavailable when Siteverify is down, erroring or unreadable", async () => {
    for (const v of ["down", "500", "garbage"] as const) {
      stubSiteverify(() => v);
      const t = trap();
      const r = await send({ ...ON, ...t.env }, "/auth/login/start", (await bodies()).login, { "PP-Challenge": "x" });
      expect(r.status, v).toBe(503);
      expect((await r.json<{ error: string }>()).error, v).toBe("challenge_unavailable");
      expect(t.calls, v).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it("reports a wrong secret as the operator's problem (503), not the visitor's", async () => {
    stubSiteverify(() => ({ success: false, "error-codes": ["invalid-input-secret"] }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await send(ON, "/auth/login/start", (await bodies()).login, { "PP-Challenge": "x" });
    expect(r.status).toBe(503);
    expect((await r.json<{ error: string }>()).error).toBe("challenge_unavailable");
    expect(err).toHaveBeenCalledWith(expect.stringContaining("check TURNSTILE_SECRET"));
    expect(String(err.mock.calls[0]?.[0])).not.toContain(PROD_SECRET);
  });

  it("skips the action and hostname checks only for Cloudflare's test secrets", async () => {
    // What the always-pass test secret really answers (hostname example.com, no action).
    stubSiteverify(() => ({ success: true, hostname: "example.com", "error-codes": [], metadata: { result_with_testing_key: true } }));
    const r = await send({ ...ON, TURNSTILE_SECRET: TEST_SECRET }, "/auth/login/start", (await bodies()).login, {
      "PP-Challenge": "XXXX.DUMMY.TOKEN.XXXX",
    });
    expect(r.status).toBe(200);
    vi.restoreAllMocks();
    stubSiteverify(() => ({ success: false, "error-codes": ["invalid-input-response"] }));
    const failing = await send(
      { ...ON, TURNSTILE_SECRET: ["2x", "0".repeat(31), "AA"].join("") },
      "/auth/login/start",
      (await bodies()).login,
      {
        "PP-Challenge": "XXXX.DUMMY.TOKEN.XXXX",
      },
    );
    expect(failing.status).toBe(403);
  });

  it("keeps cheap validation first: malformed bodies are refused without a token or Siteverify call", async () => {
    const seen = stubSiteverify(() => good("login"));
    const t = trap();
    expect((await send({ ...ON, ...t.env }, "/auth/login/start", { email: "nope" })).status).toBe(400);
    expect((await send({ ...ON, ...t.env }, "/auth/register/start", { email: "a@example.com", registrationRequest: "AAAA" })).status).toBe(
      403,
    );
    expect((await send({ ...ON, ...t.env }, `/public/sends/${"C".repeat(22)}/open`, { auth: "!" })).status).toBe(400);
    expect(t.calls).toEqual([]);
    expect(seen).toHaveLength(0);
  });

  it("the challenge hostname is not served by the main Worker", async () => {
    const r = await app.fetch(new Request(`${CHALLENGE}/api/v1/health`), { ...(env as unknown as AppEnv), ...ON });
    expect(r.status).toBe(421);
    const page = await app.fetch(new Request(`${CHALLENGE}/?action=login`), { ...(env as unknown as AppEnv), ...ON });
    expect(page.status).toBe(421);
  });
});
