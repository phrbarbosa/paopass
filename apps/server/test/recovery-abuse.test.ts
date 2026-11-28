import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { MemoryKV, formatRecoveryKey, generateRecoveryKey, hkdf, login, recoverAccount, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";
import { call } from "./client.ts";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
/** `ip` sets CF-Connecting-IP; `seen` collects the JSON bodies sent to recover/finish. */
function platform(o: { ip?: string; seen?: string[] } = {}): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv: new MemoryKV(),
    fetch: (i: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (o.ip) headers.set("CF-Connecting-IP", o.ip);
      const url = i instanceof Request ? i.url : i instanceof URL ? i.href : i;
      if (url.endsWith("/auth/recover/finish") && typeof init?.body === "string") o.seen?.push(init.body);
      return worker.fetch(i, { ...init, headers });
    },
    localKdf: fastKdf,
  };
}

const email = "kit@example.com";
const INITIAL = { password: "recovery abuse password" };
/** The current credentials; each recovery replaces all of them. */
let current: Promise<{ rk: string; secretKey: string; password: string }> | undefined;
const account = () =>
  (current ??= (async () => {
    const { password } = INITIAL;
    const { session, secretKey } = await register(platform(), { email, password, bootstrap: "test-bootstrap-token", deviceName: "laptop" });
    return { rk: await session.setupRecovery(password), secretKey, password };
  })());

async function recover(p: Platform) {
  const { rk } = await account();
  const password = `new password ${crypto.randomUUID()}`;
  const r = await recoverAccount(p, { email, recoveryKey: rk, newPassword: password, deviceName: "new" });
  current = Promise.resolve({ rk: r.recoveryKey, secretKey: r.secretKey, password });
  return r;
}

const wrongKey = (ip: string) =>
  recoverAccount(platform({ ip }), {
    email,
    recoveryKey: formatRecoveryKey(generateRecoveryKey()),
    newPassword: "x".repeat(12),
    deviceName: "x",
  });

describe("account recovery abuse", () => {
  it("wrong keys from a few networks don't lock the owner's recovery; a used ticket can't be replayed", async () => {
    await account();
    // The old ceiling counted every recover/start (5 per hour per e-mail), wrong or not.
    for (let i = 0; i < 8; i++) await expect(wrongKey(`192.0.2.${i + 1}`)).rejects.toMatchObject({ status: 401 });
    const seen: string[] = [];
    await recover(platform({ seen }));
    expect(seen).toHaveLength(1);
    const replay = await call("/auth/recover/finish", { method: "POST", headers: { "Content-Type": "application/json" }, body: seen[0]! });
    expect(replay.status).toBe(401);
  });

  it("once the e-mail is locked, still lets the owner recover from a network they signed in from", async () => {
    const { secretKey, password } = await account();
    const home = "198.51.100.33";
    await login(platform({ ip: home }), { email, password, secretKey, deviceName: "home" });
    const bucket = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`recover:email:${email}`));
    await runInDurableObject(bucket, async (_obj, state) => {
      const t = Date.now();
      await state.storage.put("b", { count: 21, windowStart: t, lockedUntil: 0, reported: true, until: t + 3_600_000 });
    });
    await expect(recover(platform({ ip: "203.0.113.9" }))).rejects.toMatchObject({ status: 429 });
    await expect(recover(platform({ ip: home }))).resolves.toBeDefined();
  });
});
