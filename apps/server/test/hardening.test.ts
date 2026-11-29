import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { b64u, fromB64u } from "@paopass/core";
import { call, register, type TestUser } from "./client.ts";

let ownerPromise: Promise<TestUser> | undefined;
const owner = () => (ownerPromise ??= register("owner@example.com", "hardening owner password", { bootstrap: "test-bootstrap-token" }));

const API_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

async function withEnv(overrides: Partial<AppEnv>, path: string, init: RequestInit = {}, base?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const host = base ?? (overrides.INSTANCE_ORIGIN ? new URL(overrides.INSTANCE_ORIGIN).origin : "https://pass.test");
  const res = await app.fetch(new Request(`${host}${path}`, init), { ...(env as unknown as AppEnv), ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const loginStart = (headers: Record<string, string>, body = JSON.stringify({ email: "x@example.com", startLoginRequest: "AAAA" })) =>
  call("/auth/login/start", { method: "POST", headers, body });

describe("response security headers", () => {
  it("are set on success, not-found and error responses", async () => {
    const ok = await call("/health");
    const missing = await call("/nope");
    const failed = await call("/sync", { method: "POST" });
    expect([ok.status, missing.status, failed.status]).toEqual([200, 404, 401]);
    for (const r of [ok, missing, failed]) {
      for (const [k, v] of Object.entries(API_HEADERS)) expect(r.headers.get(k), k).toBe(v);
      expect(r.headers.get("strict-transport-security")).toBeNull();
    }
  });

  it("adds HSTS only when the instance origin is https", async () => {
    const r = await withEnv({ INSTANCE_ORIGIN: "https://pass.example" }, "/api/v1/nope");
    expect(r.status).toBe(404);
    expect(r.headers.get("strict-transport-security")).toBe("max-age=63072000; includeSubDomains; preload");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
  });
});

describe("hostname binding", () => {
  const prod = { INSTANCE_ORIGIN: "https://pass.example" };
  it("refuses API and well-known requests on any other hostname (workers.dev, preview URLs)", async () => {
    for (const base of ["https://paopass.someone.workers.dev", "https://abc123-paopass.someone.workers.dev", "https://evil.example"]) {
      for (const path of ["/api/v1/health", "/api/v1/auth/login/start", "/.well-known/security.txt"]) {
        const r = await withEnv(prod, path, { method: path.includes("login") ? "POST" : "GET" }, base);
        expect(r.status, `${base}${path}`).toBe(421);
        expect(r.headers.get("x-frame-options")).toBe("DENY");
      }
    }
  });
  it("serves the instance hostname, case-insensitively", async () => {
    expect((await withEnv(prod, "/api/v1/health", {}, "https://PASS.example")).status).toBe(200);
    expect((await withEnv(prod, "/.well-known/security.txt")).status).toBe(200);
  });
});

describe("cross-site request protection", () => {
  it("rejects a non-JSON body with 415 before any rate-limit bucket is consumed", async () => {
    const ip = "198.51.100.23";
    for (let i = 0; i < 40; i++) {
      const r = await loginStart({ "Content-Type": "text/plain", "CF-Connecting-IP": ip });
      expect(r.status).toBe(415);
    }
    const form = await loginStart({ "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip }, "a=b");
    expect(form.status).toBe(415);
    const real = await loginStart({ "Content-Type": "application/json", "CF-Connecting-IP": ip });
    expect(real.status).not.toBe(429);
  });

  it("rejects foreign web origins and cross-site fetches, accepts the instance, extensions and no Origin", async () => {
    const json = { "Content-Type": "application/json" };
    const evil = await loginStart({ ...json, Origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect(await evil.json()).toMatchObject({ error: "forbidden_origin" });
    expect((await call("/health", { headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await loginStart({ ...json, "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await loginStart({ ...json, Origin: "http://localhost.evil.example" })).status).toBe(403);
    for (const origin of ["chrome-extension://abcdefghijklmnop", "moz-extension://1234-5678", "safari-web-extension://x"]) {
      expect((await loginStart({ ...json, Origin: origin, "Sec-Fetch-Site": "cross-site" })).status, origin).not.toBe(403);
    }
    expect((await loginStart({ ...json, Origin: env.INSTANCE_ORIGIN, "Sec-Fetch-Site": "same-origin" })).status).not.toBe(403);
    expect((await loginStart(json)).status).not.toBe(403);
    const prod = await withEnv({ INSTANCE_ORIGIN: "https://pass.example" }, "/api/v1/health", {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(prod.status).toBe(403);
  });

  it("only accepts octet-stream for attachment uploads", async () => {
    const u = await owner();
    const vid = u.personalVault.vaultId;
    const r = await call(`/vaults/${vid}/attachments/${crypto.randomUUID()}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `PP ${u.session.accessToken}` },
      body: "{}",
    });
    expect(r.status).toBe(415);
  });
});

describe("request body limit", () => {
  it("applies to everything but the attachment upload itself", async () => {
    const u = await owner();
    const vid = u.personalVault.vaultId;
    const big = "x".repeat(5 * 1024 * 1024);
    const json = { "Content-Type": "application/json" };
    for (const [method, path] of [
      ["POST", `/vaults/${vid}/attachments/${crypto.randomUUID()}`],
      ["DELETE", `/vaults/${vid}/attachments/${crypto.randomUUID()}`],
      ["POST", "/attachments/x"],
      ["PUT", `/vaults/${vid}/attachments/${crypto.randomUUID()}/extra`],
    ] as const) {
      const r = await call(path, { method, headers: json, body: big });
      expect(r.status, `${method} ${path}`).toBe(413);
    }
  });
});

describe("device proof replay cache", () => {
  it("rejects a replay whose signature was flipped to its malleable twin (r, n - s)", async () => {
    const u = await owner();
    const url = "https://pass.test/api/v1/realtime/ticket";
    const token = u.session.accessToken;
    const proof = await u.device.proof("POST", url, token);
    const send = (p: string) => call("/realtime/ticket", { method: "POST", headers: { Authorization: `PP ${token}`, "PP-Proof": p } });
    expect((await send(proof)).status).toBe(200);

    const [iat, sigText] = proof.split(".") as [string, string];
    const sig = fromB64u(sigText);
    const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    let s = 0n;
    for (const b of sig.subarray(32)) s = (s << 8n) | BigInt(b);
    let t = n - s;
    const twin = new Uint8Array(sig);
    for (let i = 63; i >= 32; i--) {
      twin[i] = Number(t & 0xffn);
      t >>= 8n;
    }
    const replay = await send(`${iat}.${b64u(twin)}`);
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ message: "replayed request" });
    expect((await send(proof)).status).toBe(401);
  });
});

describe("insecure configuration guard", () => {
  it("refuses to serve the API over plain http on a public origin", async () => {
    const r = await withEnv({ INSTANCE_ORIGIN: "http://pass.example" }, "/api/v1/auth/login/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(r.status).toBe(503);
    const body = await r.json<{ error: string; message: string }>();
    expect(body.error).toBe("misconfigured");
    expect(body.message).toMatch(/INSTANCE_ORIGIN.*https/);
    const health = await withEnv({ INSTANCE_ORIGIN: "http://pass.example" }, "/api/v1/health");
    expect(health.status).toBe(503);
    expect(await health.json()).toEqual({ ok: false });
  });

  it("refuses to serve the API without strong secrets", async () => {
    for (const overrides of [{ TOKEN_KEY: "" }, { TOKEN_KEY: "c2hvcnQ" }, { OPAQUE_SERVER_SETUP: "" }]) {
      const r = await withEnv(overrides, "/api/v1/sync", { method: "POST" });
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ error: "misconfigured", message: expect.stringMatching(/secret/) });
      expect(await (await withEnv(overrides, "/api/v1/health")).json()).toEqual({ ok: false });
    }
    expect(await (await call("/health")).json()).toEqual({ ok: true });
  });
});

describe("input validation", () => {
  it("rejects malformed path parameters before touching the database", async () => {
    const u = await owner();
    for (const path of ["/aliases/not%20an%20alias", "/aliases/x'%20OR%201=1", "/sends/short", "/admin/invites/abc"]) {
      expect((await u.api("DELETE", path)).status, path).toBe(400);
    }
    expect((await u.api("PUT", "/aliases/%3Cscript%3E", { enabled: false })).status).toBe(400);
    const post = (path: string) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect((await post("/public/sends/..%2F..%2Fetc/info")).status).toBe(400);
    expect((await post(`/public/sends/${"A".repeat(22)}/info`)).status).toBe(404);
  });

  it("returns generic validation messages outside localhost", async () => {
    const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "nope" }) };
    const local = await (await call("/auth/login/start", init)).json<{ message: string }>();
    expect(local.message).toMatch(/^invalid email/);
    const prod = await withEnv({ INSTANCE_ORIGIN: "https://pass.example" }, "/api/v1/auth/login/start", init);
    expect(await prod.json()).toEqual({ error: "bad_request", message: "invalid request" });
  });
});

describe("public instance endpoints", () => {
  it("health says only ok", async () => {
    expect(await (await call("/health")).json()).toEqual({ ok: true });
  });

  it("describes the instance and its features", async () => {
    const r = await call("/instance");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      name: "PaoPass",
      version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      features: { aliases: true, attachments: true, sends: true, webauthn: true, require2fa: false },
      minClient: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      // Covered in instance-setup.test.ts (depends on whether this file's owner exists yet).
      setup: expect.any(Boolean),
    });
    const custom = await withEnv({ INSTANCE_NAME: "Família", REQUIRE_2FA: "true", ALIAS_DOMAIN: "" }, "/api/v1/instance");
    expect(await custom.json()).toMatchObject({ name: "Família", features: { aliases: false, require2fa: true } });
  });

  it("serves an RFC 9116 security.txt that expires in about 180 days", async () => {
    const r = await withEnv({}, "/.well-known/security.txt");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    const text = await r.text();
    expect(text).toContain("Contact: https://github.com/phrbarbosa/paopass/security/advisories/new\n");
    expect(text).toContain("Policy: https://github.com/phrbarbosa/paopass/blob/main/SECURITY.md\n");
    const expires = Date.parse(/^Expires: (.+)$/m.exec(text)![1]!);
    expect(Math.round((expires - Date.now()) / 86_400_000)).toBe(180);
    const mail = await (await withEnv({ SECURITY_CONTACT: "security@pass.example" }, "/.well-known/security.txt")).text();
    expect(mail).toContain("Contact: mailto:security@pass.example\n");
  });
});
