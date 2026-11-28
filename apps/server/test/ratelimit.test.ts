import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { fromB64u, sealSend, sendAuth } from "@paopass/core";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { ipKey } from "../src/lib/ratelimit.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { Device, call, login, register, type TestUser } from "./client.ts";

let ownerPromise: Promise<TestUser> | undefined;
const owner = () => (ownerPromise ??= register("limits@example.com", "rate limit owner password", { bootstrap: "test-bootstrap-token" }));

async function loginStart(email: string, ip: string): Promise<Response> {
  await opaque.ready;
  const { startLoginRequest } = opaque.client.startLogin({ password: "guess" });
  return call("/auth/login/start", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ email, startLoginRequest }),
  });
}

const req = (ip: string) => new Request("https://pass.test/", { headers: { "CF-Connecting-IP": ip } });

describe("client identity for rate limits", () => {
  it("groups IPv6 by /64 and never shares an 'unknown' bucket", () => {
    expect(ipKey(req("203.0.113.9"))).toBe("203.0.113.9");
    expect(ipKey(req("2001:db8:1:2::1"))).toBe("2001:db8:1:2::/64");
    expect(ipKey(req("2001:0DB8:0001:0002:ffff:eeee:dddd:cccc"))).toBe("2001:db8:1:2::/64");
    expect(ipKey(req("2001:db8::1"))).toBe("2001:db8:0:0::/64");
    expect(ipKey(req("::ffff:198.51.100.4"))).toBe("198.51.100.4");
    expect(ipKey(req("not-an-ip"))).toBeNull();
    expect(ipKey(new Request("https://pass.test/"))).toBeNull();
  });
});

describe("login backoff", () => {
  it("slows down one IP without locking the account owner out from another", async () => {
    const o = await owner();
    const attacker = "192.0.2.50";
    for (let i = 0; i < 5; i++) expect((await loginStart(o.email, attacker)).status).toBe(200);
    const blocked = await loginStart(o.email, attacker);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);

    const fromHome = await login(o.email, o.password, o.secretKey, await Device.create(), { ip: "198.51.100.77" });
    expect(fromHome.status).toBe(200);
    expect((await loginStart(o.email, attacker)).status).toBe(429);
  });

  it("treats a whole IPv6 /64 as one client", async () => {
    const o = await owner();
    for (let i = 0; i < 5; i++) expect((await loginStart(o.email, `2001:db8:5:6::${i + 1}`)).status).toBe(200);
    expect((await loginStart(o.email, "2001:db8:5:6:ffff:eeee:dddd:1")).status).toBe(429);
    expect((await loginStart(o.email, "2001:db8:5:7::1")).status).toBe(200);
  });
});

describe("Send access", () => {
  it("locks a Send for an hour after 10 wrong attempts from anywhere, even for the right key", async () => {
    const o = await owner();
    const s = await sealSend({ text: "door code 4711" });
    const created = await o.api("POST", "/sends", {
      id: s.id,
      ciphertext: s.ciphertext,
      authHash: s.authHash,
      maxViews: 5,
      expiresInHours: 1,
    });
    expect(created.status).toBe(201);
    const open = (auth: string, ip: string) =>
      call(`/public/sends/${s.id}/open`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
        body: JSON.stringify({ auth }),
      });
    for (let i = 0; i < 10; i++) expect((await open("A".repeat(43), `198.51.100.${i + 1}`)).status).toBe(401);
    expect((await open("A".repeat(43), "198.51.100.200")).status).toBe(429);
    const right = await sendAuth(fromB64u(s.key));
    const locked = await open(right, "203.0.113.200");
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("Retry-After"))).toBeGreaterThan(3500);

    const hits = await env.DB.prepare("SELECT detail FROM audit_log WHERE event = 'ratelimit.hit' AND user_id IS NULL").all<{
      detail: string;
    }>();
    expect(hits.results.filter((h) => JSON.parse(h.detail).limit === "send:id")).toHaveLength(1);
  });
});

describe("per-account ceiling", () => {
  it("refuses authenticated requests once the account limiter says no", async () => {
    const o = await owner();
    const body = JSON.stringify({ vaults: {} });
    const make = async () =>
      new Request("https://pass.test/api/v1/sync", {
        method: "POST",
        headers: {
          Authorization: `PP ${o.session.accessToken}`,
          "PP-Proof": await o.device.proof("POST", "https://pass.test/api/v1/sync", o.session.accessToken, undefined, body),
          "Content-Type": "application/json",
        },
        body,
      });
    const seen: string[] = [];
    const limiter = {
      limit: async ({ key }: { key: string }) => {
        seen.push(key);
        return { success: false };
      },
    };
    const ctx = createExecutionContext();
    const r = await app.fetch(await make(), { ...(env as unknown as AppEnv), ACCOUNT_LIMITER: limiter as unknown as RateLimit }, ctx);
    await waitOnExecutionContext(ctx);
    expect(r.status).toBe(429);
    expect(seen).toEqual([o.userId]);
    expect((await call("/sync", { method: "POST", headers: Object.fromEntries((await make()).headers), body })).status).toBe(200);
  });
});
