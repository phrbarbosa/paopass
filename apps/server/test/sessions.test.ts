import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { b64u, randomBytes } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { openAtRest, openTicket, sealAtRest, sealTicket, issueAccessToken, verifyAccessToken } from "../src/lib/tokens.ts";
import { Device, call, jsonOf, login, register, type TestUser } from "./client.ts";

const DAY = 24 * 3600 * 1000;
let ownerPromise: Promise<TestUser> | undefined;
const owner = () => (ownerPromise ??= register("sessions@example.com", "session owner password", { bootstrap: "test-bootstrap-token" }));
const newSession = async (name = "device") => {
  const o = await owner();
  return (await login(o.email, o.password, o.secretKey, await Device.create(name))).user!;
};

async function refresh(u: TestUser): Promise<Response> {
  const rt = u.session.refreshToken;
  const body = JSON.stringify({ refreshToken: rt });
  return call("/auth/refresh", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PP-Proof": await u.device.proof("POST", "https://pass.test/api/v1/auth/refresh", rt, undefined, body),
    },
    body,
  });
}

const sessionIdOf = (u: TestUser) => JSON.parse(atob(u.session.accessToken.split(".")[2]!.replace(/-/g, "+").replace(/_/g, "/"))).sid;

describe("device proofs", () => {
  it("rejects a replayed signed request and proofs older than 30 seconds", async () => {
    const u = await newSession();
    const url = "https://pass.test/api/v1/realtime/ticket";
    const headers = { Authorization: `PP ${u.session.accessToken}`, "PP-Proof": await u.device.proof("POST", url, u.session.accessToken) };
    expect((await call("/realtime/ticket", { method: "POST", headers })).status).toBe(200);
    const replay = await call("/realtime/ticket", { method: "POST", headers });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ message: "replayed request" });

    const old = await u.device.proof("POST", url, u.session.accessToken, Math.floor(Date.now() / 1000) - 45);
    expect((await call("/realtime/ticket", { method: "POST", headers: { ...headers, "PP-Proof": old } })).status).toBe(401);
  });
});

describe("session lifetime", () => {
  it("caps a session at SESSION_MAX_DAYS no matter how often it refreshes", async () => {
    const u = await newSession();
    const sid = sessionIdOf(u);
    const row = await env.DB.prepare("SELECT created_at, expires_at FROM sessions WHERE id = ?")
      .bind(sid)
      .first<{ created_at: number; expires_at: number }>();
    expect(row!.expires_at - row!.created_at).toBeLessThanOrEqual(90 * DAY);
    await env.DB.prepare("UPDATE sessions SET created_at = ? WHERE id = ?")
      .bind(Date.now() - 89.99 * DAY, sid)
      .run();
    const r = await refresh(u);
    expect(r.status).toBe(200);
    const after = await env.DB.prepare("SELECT created_at, expires_at FROM sessions WHERE id = ?")
      .bind(sid)
      .first<{ created_at: number; expires_at: number }>();
    expect(after!.expires_at).toBe(after!.created_at + 90 * DAY);
    u.session = { ...u.session, ...(await jsonOf<{ accessToken: string; refreshToken: string }>(r)) };
    await env.DB.prepare("UPDATE sessions SET created_at = ?, expires_at = ? WHERE id = ?")
      .bind(Date.now() - 91 * DAY, Date.now() - DAY, sid)
      .run();
    expect((await refresh(u)).status).toBe(401);
    expect((await u.api("POST", "/sync", { vaults: {} })).status).toBe(401);
  });

  it("ends a session that was not used for 14 days", async () => {
    const u = await newSession();
    await env.DB.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?")
      .bind(Date.now() - 15 * DAY, sessionIdOf(u))
      .run();
    expect((await refresh(u)).status).toBe(401);
  });

  it("signs out every other session on request and logs it", async () => {
    const a = await newSession("keeper");
    const b = await newSession("old laptop");
    const c = await newSession("library pc");
    const r = await a.api("POST", "/account/sessions/revoke-others");
    expect(r.status).toBe(200);
    expect((await jsonOf<{ revoked: number }>(r)).revoked).toBeGreaterThanOrEqual(2);
    expect((await b.api("POST", "/sync", { vaults: {} })).status).toBe(401);
    expect((await c.api("POST", "/sync", { vaults: {} })).status).toBe(401);
    expect((await a.api("POST", "/sync", { vaults: {} })).status).toBe(200);
    const events = (await jsonOf<{ events: { event: string }[] }>(await a.api("GET", "/account/audit"))).events;
    expect(events[0]!.event).toBe("session.revoked_others");
  });
});

describe("step-up re-authentication", () => {
  it("is required to delete a vault and to invite", async () => {
    const u = await newSession();
    const vid = crypto.randomUUID();
    expect((await u.api("POST", "/vaults", { id: vid, meta: "AAAA", sealedKey: "AAAA" })).status).toBe(201);
    expect((await u.api("DELETE", `/vaults/${vid}`)).status).toBe(403);
    await u.reauth();
    expect((await u.api("DELETE", `/vaults/${vid}`)).status).toBe(204);
    expect((await (await newSession()).api("POST", "/admin/invites", { email: "x@example.com", role: "member" })).status).toBe(403);
  });
});

describe("TOKEN_KEY rotation", () => {
  it("accepts tokens, tickets and sealed secrets made with TOKEN_KEY_PREVIOUS, for reading only", async () => {
    const oldKey = b64u(randomBytes(32));
    const newKey = b64u(randomBytes(32));
    const base = env as unknown as AppEnv;
    const before = { ...base, TOKEN_KEY: oldKey };
    const during = { ...base, TOKEN_KEY: newKey, TOKEN_KEY_PREVIOUS: oldKey };
    const after = { ...base, TOKEN_KEY: newKey };
    const claims = { sub: "u", sid: "s", did: "d", role: "member" as const, x: "x", y: "y" };

    const oldToken = await issueAccessToken(before, claims);
    expect(await verifyAccessToken(during, oldToken)).toMatchObject(claims);
    await expect(verifyAccessToken(after, oldToken)).rejects.toMatchObject({ code: "unauthorized" });
    const newToken = await issueAccessToken(during, claims);
    expect(newToken.split(".")[1]).not.toBe(oldToken.split(".")[1]);
    expect(await verifyAccessToken(after, newToken)).toMatchObject(claims);
    await expect(verifyAccessToken(before, newToken)).rejects.toMatchObject({ code: "unauthorized" });

    const ticket = await sealTicket(before, "test", { n: 1 }, 60_000);
    expect(await openTicket(during, "test", ticket)).toMatchObject({ n: 1 });
    await expect(openTicket(after, "test", ticket)).rejects.toMatchObject({ code: "unauthorized" });

    const box = await sealAtRest(before, "totp", new TextEncoder().encode("JBSWY3DP"));
    const opened = await openAtRest(during, "totp", box);
    expect(new TextDecoder().decode(opened.data)).toBe("JBSWY3DP");
    expect(opened.stale).toBe(true);
    expect((await openAtRest(during, "totp", await sealAtRest(during, "totp", opened.data))).stale).toBe(false);
  });
});
