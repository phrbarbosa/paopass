import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { MemoryKV, b64u, concat, hkdf, lp, opaquePassword, parseSecretKey, register, type Platform } from "@paopass/core";
import type { RateLimiter } from "../src/do/rate-limiter.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { Device, call } from "./client.ts";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv: new MemoryKV(),
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i, init),
    localKdf: fastKdf,
  };
}

const creds = { email: "abuse@example.com", password: "login abuse password" };
let accountPromise: ReturnType<typeof register> | undefined;
const account = () => (accountPromise ??= register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" }));

const post = (path: string, body: unknown, ip: string) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(body) });

/** login/start, then the client half of OPAQUE; `finish()` sends login/finish (as often as asked). */
async function startLogin(o: { email?: string; password?: string; ip: string; device?: Device }) {
  await opaque.ready;
  const { secretKey } = await account();
  const pw = opaquePassword(o.password ?? creds.password, parseSecretKey(secretKey));
  const device = o.device ?? (await Device.create());
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
  const r1 = await post("/auth/login/start", { email: o.email ?? creds.email, startLoginRequest }, o.ip);
  if (r1.status !== 200) return { status: r1.status, finish: undefined };
  const s = await r1.json<{ userId: string; loginResponse: string; ticket: string; serverIdentifier: string }>();
  const fin = opaque.client.finishLogin({
    password: pw,
    clientLoginState,
    loginResponse: s.loginResponse,
    identifiers: { client: s.userId, server: s.serverIdentifier },
    keyStretching: "memory-constrained",
  });
  const finishLoginRequest = fin?.finishLoginRequest ?? b64u(new Uint8Array(120));
  let deviceMac = "A".repeat(43);
  if (fin) {
    const key = await crypto.subtle.importKey("raw", decodeB64u(fin.sessionKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    deviceMac = b64u(
      new Uint8Array(await crypto.subtle.sign("HMAC", key, concat(lp("paopass/v1/device-bind"), lp(await device.jkt()), lp(s.userId)))),
    );
  }
  const body = {
    ticket: s.ticket,
    finishLoginRequest,
    device: { name: device.name, jwk: device.jwk },
    deviceMac,
    deviceSig: await device.loginSig(s.ticket, s.userId),
  };
  return { status: 200, userId: s.userId, finish: (ip = o.ip) => post("/auth/login/finish", body, ip) };
}

function decodeB64u(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}

const failureRows = async (userId: string) =>
  (
    await env.DB.prepare("SELECT detail FROM audit_log WHERE user_id = ? AND event = 'login.failure' ORDER BY id")
      .bind(userId)
      .all<{ detail: string | null }>()
  ).results;

const limiter = (key: string) => env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(key)) as DurableObjectStub<RateLimiter>;

describe("login tickets", () => {
  it("are single use, whether the login succeeded or failed", async () => {
    await account();
    const ok = await startLogin({ ip: "198.51.100.1" });
    expect((await ok.finish!()).status).toBe(200);
    const replay = await ok.finish!("203.0.113.1");
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ message: "invalid or expired ticket" });

    const bad = await startLogin({ ip: "198.51.100.2", password: "not the password" });
    expect(await (await bad.finish!()).json()).toMatchObject({ message: "invalid credentials" });
    expect(await (await bad.finish!()).json()).toMatchObject({ message: "invalid or expired ticket" });
  });

  it("minted before a password change no longer work after it", async () => {
    const { session } = await account();
    const before = await startLogin({ ip: "198.51.100.3" });
    await session.changeMasterPassword(creds.password, "a brand new password");
    try {
      const r = await before.finish!();
      expect(r.status).toBe(401);
      expect((await startLogin({ ip: "198.51.100.4", password: "a brand new password" }).then((x) => x.finish!())).status).toBe(200);
    } finally {
      await session.changeMasterPassword("a brand new password", creds.password);
    }
  });
});

describe("failed logins", () => {
  it("produce at most one activity row per window, with the count of the ones not logged", async () => {
    await account();
    const userId = (await startLogin({ ip: "198.51.100.9" })).userId!;
    const already = (await failureRows(userId)).length;
    for (let i = 0; i < 8; i++) {
      const s = await startLogin({ ip: `192.0.2.${100 + i}`, password: `wrong ${i}` });
      expect((await s.finish!()).status).toBe(401);
    }
    const rows = await failureRows(userId);
    expect(rows.length - already).toBeLessThanOrEqual(1);

    // Next window: one new row that reports what the previous window didn't log.
    const pending = await runInDurableObject(limiter(`login:user:${userId}`), async (_obj, state) => {
      const f = (await state.storage.get<{ until: number; suppressed: number }>("f"))!;
      await state.storage.put("f", { ...f, until: Date.now() - 1 });
      return f.suppressed;
    });
    expect(pending).toBeGreaterThanOrEqual(7);
    const s = await startLogin({ ip: "192.0.2.120", password: "wrong again" });
    expect((await s.finish!()).status).toBe(401);
    const after = await failureRows(userId);
    expect(after).toHaveLength(rows.length + 1);
    expect(JSON.parse(after[after.length - 1]!.detail!)).toEqual({ suppressed: pending });
  });

  it("can't lock the owner out: login/start from many networks costs the account nothing", async () => {
    await account();
    // 305 starts from 61 IPv6 /64s (5 each, inside the per-network backoff): the old per-e-mail
    // ceiling (300 starts per 15 minutes, counted before anything else) would now refuse everyone.
    for (let n = 0; n < 61; n++) {
      await Promise.all(
        Array.from({ length: 5 }, async (_, i) => {
          const { startLoginRequest } = opaque.client.startLogin({ password: "guess" });
          const r = await post("/auth/login/start", { email: creds.email, startLoginRequest }, `2001:db8:${n.toString(16)}:1::${i + 1}`);
          expect(r.status).toBe(200);
        }),
      );
    }
    expect((await (await startLogin({ ip: "203.0.113.50" })).finish!()).status).toBe(200);
  });

  it("past the per-account failure ceiling, still let in a network the owner signed in from", async () => {
    await account();
    const home = "198.51.100.200";
    const homeDevice = await Device.create("home");
    const s = await startLogin({ ip: home, device: homeDevice });
    expect((await s.finish!()).status).toBe(200);
    await runInDurableObject(limiter(`login:user:${s.userId}`), async (_obj, state) => {
      await state.storage.put("f", {
        count: 300,
        windowStart: Date.now(),
        logged: true,
        suppressed: 0,
        reported: false,
        until: Date.now() + 600_000,
      });
    });
    expect((await (await startLogin({ ip: "203.0.113.77" })).finish!()).status).toBe(429);
    expect((await (await startLogin({ ip: home, device: homeDevice })).finish!()).status).toBe(200);
    await runInDurableObject(limiter(`login:user:${s.userId}`), async (_obj, state) => state.storage.delete("f"));
  });
});
