/**
 * Pre-authentication attack surface, as seen by someone who only knows the hostname: account
 * enumeration, cheap requests that burn Durable Object / D1 quota, malformed input, alias mail.
 */
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { b64u, fromB64u } from "@paopass/core";
import worker from "../src/index.ts";
import type { RateLimiter } from "../src/do/rate-limiter.ts";
import type { AppEnv } from "../src/env.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { Device, call, jsonOf, register, type TestUser } from "./client.ts";

let ownerPromise: Promise<TestUser> | undefined;
const owner = () =>
  (ownerPromise ??= register("preauth-owner@example.com", "preauth owner password", { bootstrap: "test-bootstrap-token" }));

let n = 0;
/** A fresh documentation-range IP per call, so the per-IP limits never interfere between probes. */
const freshIp = () => `198.18.${Math.floor(++n / 250)}.${(n % 250) + 1}`;

const post = (path: string, body: unknown, ip = freshIp()) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(body) });

const limiter = (key: string) => env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(key)) as DurableObjectStub<RateLimiter>;
/** Whether anything was ever stored under a limiter key (i.e. the request cost a DO call that wrote). */
const touched = (key: string) => runInDurableObject(limiter(key), async (_i, state) => (await state.storage.list()).size > 0);

async function loginStart(email: string, startLoginRequest?: string, ip = freshIp()) {
  await opaque.ready;
  const req = startLoginRequest ?? opaque.client.startLogin({ password: "a guess" }).startLoginRequest;
  const r = await post("/auth/login/start", { email, startLoginRequest: req }, ip);
  expect(r.status).toBe(200);
  return jsonOf<{ userId: string; loginResponse: string; ticket: string }>(r);
}

async function garbageFinish(s: { ticket: string; userId: string }, ip = freshIp()) {
  const device = await Device.create();
  return post(
    "/auth/login/finish",
    {
      ticket: s.ticket,
      finishLoginRequest: b64u(new Uint8Array(120)),
      device: { name: "probe", jwk: device.jwk },
      deviceMac: "A".repeat(43),
      deviceSig: await device.loginSig(s.ticket, s.userId),
    },
    ip,
  );
}

const outcome = async (r: Response) => `${r.status} ${(await r.json<{ error: string; message: string }>()).message}`;

describe("account enumeration", () => {
  it("login/start: an existing and an unknown e-mail get responses of the same shape and size", async () => {
    const o = await owner();
    await opaque.ready;
    const { startLoginRequest } = opaque.client.startLogin({ password: "a guess" });
    const known = await loginStart(o.email, startLoginRequest);
    const unknown = await loginStart("nobody-here@example.com", startLoginRequest);
    expect(Object.keys(unknown).sort()).toEqual(Object.keys(known).sort());
    expect(unknown.userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(unknown.loginResponse.length).toBe(known.loginResponse.length);
    // The sealed ticket must not betray, by its length, what it says about the account.
    expect(unknown.ticket.length).toBe(known.ticket.length);
  });

  it("login/start: the fake record is deterministic per e-mail (same OPRF evaluation, same id), whatever the case", async () => {
    await opaque.ready;
    const { startLoginRequest } = opaque.client.startLogin({ password: "a guess" });
    const a = await loginStart("Ghost.User@Example.com", startLoginRequest);
    const b = await loginStart("  ghost.user@example.COM ", startLoginRequest);
    const c = await loginStart("other.ghost@example.com", startLoginRequest);
    expect(b.userId).toBe(a.userId);
    // loginResponse = evaluated OPRF element (32 bytes) ‖ masking nonce ‖ masked response.
    const oprf = (s: { loginResponse: string }) => b64u(fromB64u(s.loginResponse).subarray(0, 32));
    expect(oprf(b)).toBe(oprf(a));
    expect(oprf(c)).not.toBe(oprf(a));
    expect(c.userId).not.toBe(a.userId);
  });

  it("login/finish: replaying a ticket is refused the same way for an existing and an unknown e-mail", async () => {
    const o = await owner();
    const results: Record<string, string[]> = {};
    for (const [label, email] of [
      ["known", o.email],
      ["unknown", "replay-ghost@example.com"],
    ] as const) {
      const s = await loginStart(email);
      results[label] = [await outcome(await garbageFinish(s)), await outcome(await garbageFinish(s))];
    }
    expect(results.unknown).toEqual(results.known);
    expect(results.known).toEqual(["401 invalid credentials", "401 invalid or expired ticket"]);
  });

  it("login/finish: the per-account failure ceiling applies to unknown e-mails too (no oracle in the 429)", async () => {
    const o = await owner();
    const ghost = "ceiling-ghost@example.com";
    const ghostId = (await loginStart(ghost)).userId;
    const full = { count: 300, windowStart: Date.now(), logged: true, suppressed: 0, reported: false, until: Date.now() + 15 * 60_000 };
    for (const uid of [o.userId, ghostId]) {
      await runInDurableObject(limiter(`login:user:${uid}`), (_i, state) => state.storage.put("f", { ...full }));
    }
    const known = await garbageFinish(await loginStart(o.email));
    const unknown = await garbageFinish(await loginStart(ghost));
    expect(known.status).toBe(429);
    expect(unknown.status).toBe(known.status);
    expect(unknown.headers.get("Retry-After")).toBeTruthy();
  });

  it("recovery/start: unknown e-mail, account without a kit and wrong key all look alike", async () => {
    const o = await owner();
    await opaque.ready;
    const { registrationRequest } = opaque.client.startRegistration({ password: "x" });
    const recoveryAuth = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const a = await post("/auth/recover/start", { email: o.email, recoveryAuth, registrationRequest });
    const b = await post("/auth/recover/start", { email: "no-kit-ghost@example.com", recoveryAuth, registrationRequest });
    expect(await outcome(a)).toBe(await outcome(b));
  });
});

describe("malformed pre-auth input is a 400, not a 500", () => {
  it("login/start with bytes that are not an OPAQUE request", async () => {
    const r = await post("/auth/login/start", { email: "x@example.com", startLoginRequest: "AAAA" });
    expect(r.status).toBe(400);
  });

  it("recovery/start with a recovery proof that isn't 32 bytes", async () => {
    await opaque.ready;
    const { registrationRequest } = opaque.client.startRegistration({ password: "x" });
    for (const recoveryAuth of ["A", "AAAAA", "AAAA"]) {
      const r = await post("/auth/recover/start", { email: "x@example.com", recoveryAuth, registrationRequest });
      expect(r.status, recoveryAuth).toBe(400);
    }
  });

  it("public Send open with a key proof that isn't 32 bytes", async () => {
    for (const auth of ["A", "AAAAA"]) {
      const r = await post(`/public/sends/${"B".repeat(22)}/open`, { auth });
      expect(r.status, auth).toBe(400);
    }
  });
});

describe("cheap refusals cost no Durable Object call", () => {
  it("register/start without an invite or bootstrap token", async () => {
    await opaque.ready;
    const { registrationRequest } = opaque.client.startRegistration({ password: "x" });
    const ip = freshIp();
    const r = await post("/auth/register/start", { email: "x@example.com", registrationRequest }, ip);
    expect(r.status).toBe(403);
    expect(await touched(`register:ip:${ip}`)).toBe(false);
  });

  it("register/finish and recover/finish with a forged ticket", async () => {
    const device = await Device.create();
    for (const [path, key, body] of [
      [
        "/auth/register/finish",
        "register-finish:ip",
        {
          ticket: "A".repeat(100),
          registrationRecord: "A".repeat(100),
          account: { wrappedAk: "AAAA", wrappedPrivateKeys: "AAAA", publicKeys: { encPk: "AAAA", signPk: "AAAA", selfSig: "AAAA" } },
          personalVault: { id: crypto.randomUUID(), meta: "AAAA", sealedKey: "AAAA" },
          device: { name: "x", jwk: device.jwk },
        },
      ],
      [
        "/auth/recover/finish",
        "recover-finish:ip",
        {
          ticket: "A".repeat(100),
          registrationRecord: "A".repeat(100),
          wrappedAk: "AAAA",
          recovery: { wrappedAkRecovery: "AAAA", verifier: "AAAA" },
          device: { name: "x", jwk: device.jwk },
        },
      ],
    ] as const) {
      const ip = freshIp();
      const r = await post(path, body, ip);
      expect(r.status, path).toBe(401);
      expect(await touched(`${key}:${ip}`), path).toBe(false);
    }
  });

  it("refresh with something that is not a refresh token", async () => {
    const ip = freshIp();
    const r = await post("/auth/refresh", { refreshToken: "not-a-token" }, ip);
    expect(r.status).toBe(401);
    expect(await touched(`refresh:ip:${ip}`)).toBe(false);
  });

  it("a device's routine refresh costs no limiter call (it keeps working if the DO quota is gone); unknown tokens do", async () => {
    const o = await owner();
    const ip = freshIp();
    const body = JSON.stringify({ refreshToken: o.session.refreshToken });
    const r = await call("/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
        "PP-Proof": await o.device.proof("POST", "https://pass.test/api/v1/auth/refresh", o.session.refreshToken, undefined, body),
      },
      body,
    });
    expect(r.status).toBe(200);
    const next = await r.json<{ accessToken: string; refreshToken: string }>();
    o.session = { accessToken: next.accessToken, refreshToken: next.refreshToken };
    expect(await touched(`refresh:ip:${ip}`)).toBe(false);

    expect((await post("/auth/refresh", { refreshToken: `ppr1.${"A".repeat(43)}` }, ip)).status).toBe(401);
    expect(await touched(`refresh:ip:${ip}`)).toBe(true);
  });

  it("a key that is already refused is answered from memory, not with another DO call", async () => {
    await opaque.ready;
    const ip = freshIp();
    const count = () =>
      runInDurableObject(limiter(`login:ip:${ip}`), async (_i, state) => (await state.storage.get<{ count: number }>("b"))?.count);
    const attempt = () =>
      post(
        "/auth/login/start",
        { email: "flood@example.com", startLoginRequest: opaque.client.startLogin({ password: "x" }).startLoginRequest },
        ip,
      );
    for (let i = 0; i < 30; i++) await attempt();
    const refused = await attempt();
    expect(refused.status).toBe(429);
    expect(await count()).toBe(31);
    for (let i = 0; i < 5; i++) {
      const r = await attempt();
      expect(r.status).toBe(429);
      expect(Number(r.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
    expect(await count()).toBe(31);
  });
});

describe("client IP for rate limits", () => {
  it("only trusts CF-Connecting-IP: X-Forwarded-For / X-Real-IP can't rotate the bucket", async () => {
    await opaque.ready;
    const ip = freshIp();
    for (let i = 0; i < 31; i++) {
      const { startLoginRequest } = opaque.client.startLogin({ password: "x" });
      const r = await call("/auth/login/start", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
          "X-Forwarded-For": `203.0.113.${i}`,
          "X-Real-IP": `203.0.113.${i}`,
          "True-Client-IP": `203.0.113.${i}`,
        },
        body: JSON.stringify({ email: `xff-${i}@example.com`, startLoginRequest }),
      });
      expect(r.status, `attempt ${i + 1}`).toBe(i < 30 ? 200 : 429);
    }
  });
});

describe("alias mail", () => {
  function mail(to: string, from = "sender@outside.example") {
    const calls = { forwarded: [] as string[], rejected: [] as string[] };
    const msg = {
      from,
      to,
      headers: new Headers(),
      raw: new ReadableStream(),
      rawSize: 10,
      setReject: (r: string) => calls.rejected.push(r),
      forward: async (dest: string) => {
        calls.forwarded.push(dest);
      },
      reply: async () => {},
    } as unknown as ForwardableEmailMessage;
    return { msg, calls };
  }
  const deliver = (m: ForwardableEmailMessage) => worker.email(m, env as unknown as AppEnv);

  it("never forwards to an address on the alias domain itself (no mail loops)", async () => {
    const o = await owner();
    const r = await o.api("POST", "/aliases", { mode: "random" });
    const a = await jsonOf<{ address: string }>(r);
    // A destination on the alias domain (an older row, or an account whose e-mail is an alias).
    await env.DB.prepare("UPDATE aliases SET destination = ? WHERE address = ?").bind(a.address, a.address).run();
    const m = mail(a.address);
    await deliver(m.msg);
    expect(m.calls.forwarded).toEqual([]);
    expect(m.calls.rejected).toHaveLength(1);
  });

  it("treats plus-addressing, unknown and foreign-domain recipients alike", async () => {
    const o = await owner();
    const a = await jsonOf<{ address: string }>(await o.api("POST", "/aliases", { mode: "random" }));
    const [local, domain] = a.address.split("@") as [string, string];
    const reasons: string[] = [];
    for (const to of [`${local}+tag@${domain}`, `zz${local}@${domain}`, `${local}@evil.${domain}`, `${local}@${domain}.evil`]) {
      const m = mail(to);
      await deliver(m.msg);
      expect(m.calls.forwarded, to).toEqual([]);
      reasons.push(...m.calls.rejected);
    }
    expect(new Set(reasons).size).toBe(1);
  });

  it("refuses invites for an e-mail on the alias domain", async () => {
    const o = await owner();
    await o.reauth();
    const r = await o.api("POST", "/admin/invites", { email: "someone@alias.localhost", role: "member" });
    expect(r.status).toBe(400);
  });
});
