import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { MemoryKV, hkdf, login, parseTotp, register, totp, type Platform } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { resealTotpSeeds } from "../src/maintenance.ts";
import { openAtRest, sealAtRest } from "../src/lib/tokens.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { call } from "./client.ts";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
/** `seen` collects the JSON bodies sent to login/2fa, `challenges` the tickets login/finish handed out. */
function platform(seen?: string[], challenges?: string[]): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv: new MemoryKV(),
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      const url = i instanceof Request ? i.url : i instanceof URL ? i.href : i;
      if (url.endsWith("/auth/login/2fa") && typeof init?.body === "string") seen?.push(init.body);
      const res = await worker.fetch(i, init);
      if (url.endsWith("/auth/login/finish") && challenges) {
        const body = await res.clone().json<{ ticket?: string }>();
        if (body.ticket) challenges.push(body.ticket);
      }
      return res;
    },
    localKdf: fastKdf,
  };
}

const e = env as unknown as AppEnv;
const randomKey = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const creds = { email: "tfa-hard@example.com", password: "two factor hardening password" };
const { email, password } = creds;
let setupPromise: Promise<Awaited<ReturnType<typeof enrol>>> | undefined;
async function enrol() {
  const { session, secretKey } = await register(platform(), { email, password, bootstrap: "test-bootstrap-token", deviceName: "laptop" });
  const start = await session.startTotp(password);
  const params = parseTotp(start.uri);
  const { recoveryCodes } = await session.confirmTotp(start.ticket, (await totp(params)).code);
  return { session, secretKey, params, recoveryCodes, secret: start.secret };
}
const setup = () => (setupPromise ??= enrol());
const newDevice = (secretKey: string, code: () => Promise<string>, seen?: string[]) =>
  login(platform(seen), { email, password, secretKey, deviceName: "new phone", twoFactorCode: code });

describe("second-factor tickets", () => {
  it("are spent once they produced a session", async () => {
    const { session, secretKey, recoveryCodes } = await setup();
    const seen: string[] = [];
    await newDevice(secretKey, async () => recoveryCodes[0]!, seen);
    expect(seen).toHaveLength(1);
    const { ticket } = JSON.parse(seen[0]!) as { ticket: string };
    const replay = await call("/auth/login/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, code: recoveryCodes[1] }),
    });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ message: "invalid or expired ticket" });
    expect((await session.twoFactorStatus()).recoveryCodesLeft).toBe(9);
  });

  it("minted before a password change no longer work after it", async () => {
    const { session, secretKey, recoveryCodes } = await setup();
    const challenges: string[] = [];
    const cancelled = login(platform(undefined, challenges), {
      email,
      password,
      secretKey,
      deviceName: "new phone",
      twoFactorCode: () => Promise.reject(new Error("cancelled")),
    });
    await expect(cancelled).rejects.toThrow("cancelled");
    expect(challenges).toHaveLength(1);
    await session.changeMasterPassword(password, "changed meanwhile password");
    try {
      const r = await call("/auth/login/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket: challenges[0], code: recoveryCodes[1] }),
      });
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ message: "invalid or expired ticket" });
    } finally {
      await session.changeMasterPassword("changed meanwhile password", password);
    }
  });
});

describe("TOTP seeds and TOKEN_KEY rotation", () => {
  it("the cron re-seals seeds still under TOKEN_KEY_PREVIOUS, so it can be dropped afterwards", async () => {
    const { session } = await setup();
    const row = () => e.DB.prepare("SELECT totp_secret FROM twofa WHERE user_id = ?").bind(session.userId).first<string>("totp_secret");
    const next = { ...e, TOKEN_KEY: randomKey() };
    await expect(openAtRest(next, "totp", (await row())!)).rejects.toThrow();
    expect(await resealTotpSeeds(e)).toEqual({ resealed: 0, unreadable: 0, done: false }); // no rotation in progress: no-op

    const rotating = { ...next, TOKEN_KEY_PREVIOUS: e.TOKEN_KEY };
    expect(await resealTotpSeeds(rotating)).toEqual({ resealed: 1, unreadable: 0, done: true });
    expect((await openAtRest(next, "totp", (await row())!)).stale).toBe(false);
    expect(await resealTotpSeeds(rotating)).toEqual({ resealed: 0, unreadable: 0, done: true });

    // back to the test key
    expect(await resealTotpSeeds({ ...e, TOKEN_KEY_PREVIOUS: next.TOKEN_KEY })).toMatchObject({ resealed: 1 });
    expect((await openAtRest(e, "totp", (await row())!)).stale).toBe(false);
  });

  it("a seed no key opens: 409 twofa_reseal_needed for codes, recovery codes still sign in and disable, then re-enrol", async () => {
    const { session, secretKey, params, recoveryCodes, secret } = await setup();
    const lost = await sealAtRest({ ...e, TOKEN_KEY: randomKey() }, "totp", new TextEncoder().encode(secret));
    await e.DB.prepare("UPDATE twofa SET totp_secret = ? WHERE user_id = ?").bind(lost, session.userId).run();
    expect(await resealTotpSeeds({ ...e, TOKEN_KEY_PREVIOUS: randomKey() })).toMatchObject({ resealed: 0, unreadable: 1 });

    await expect(newDevice(secretKey, async () => (await totp(params)).code)).rejects.toMatchObject({
      status: 409,
      code: "twofa_reseal_needed",
    });
    expect((await newDevice(secretKey, async () => recoveryCodes[2]!)).newDevice).toBe(true);
    await session.disableTwoFactor(recoveryCodes[3]!, password);
    expect((await session.twoFactorStatus()).enabled).toBe(false);
    const again = await session.startTotp(password);
    await session.confirmTotp(again.ticket, (await totp(parseTotp(again.uri))).code);
    expect((await session.twoFactorStatus()).enabled).toBe(true);
  });
});
