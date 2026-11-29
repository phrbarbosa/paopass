/**
 * Race conditions (TOCTOU) and business-logic abuse. D1 has no interactive transactions, so every
 * check-then-act must be a single conditional statement or a batch with a guard. These tests fire
 * the competing requests concurrently (Promise.all) and assert the invariant, not the winner.
 */
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { b64u, base32Decode, concat, encryptItem, hotp, lp, opaquePassword } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { proofMessage } from "../src/lib/proof.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { Device, call, jsonOf, login, register, type TestUser } from "./client.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const e = env as unknown as AppEnv;
const KS = "memory-constrained" as const;
const JSON_HEADERS = { "Content-Type": "application/json" };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });
const statuses = (rs: Response[]) => rs.map((r) => r.status).sort();
const count = (rs: Response[], status: number) => rs.filter((r) => r.status === status).length;
const randomB64u = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));

// ---------- helpers ----------

let ownerPromise: Promise<TestUser> | undefined;
const owner = () => {
  if (!ownerPromise) throw new Error("the bootstrap race test must run first");
  return ownerPromise;
};

/** The limiters are per user and these tests step up and invite far more than a person would. */
async function resetLimits(userId: string) {
  await Promise.all(
    ["reauth:start", "reauth:finish", "invite:create", "send:create", "alias:create", "2fa:manage"].map((k) =>
      e.RATE_LIMITER.get(e.RATE_LIMITER.idFromName(`${k}:${userId}`)).reset(),
    ),
  );
}

async function freshAuth(u: TestUser) {
  await resetLimits(u.userId);
  await u.reauth();
}

let seq = 0;
async function invitee(role: "admin" | "member" = "member"): Promise<TestUser> {
  const o = await owner();
  await freshAuth(o);
  const email = `race-${++seq}@example.com`;
  const r = await o.api("POST", "/admin/invites", { email, role });
  if (r.status !== 201) throw new Error(`invite ${r.status}: ${await r.text()}`);
  const { code } = await jsonOf<{ code: string }>(r);
  return register(email, `password for ${email}`, { invite: code });
}

/** Runs login/start and builds the login/finish body (without sending it), for replays and races. */
async function prepareLogin(email: string, password: string, secretKey: Uint8Array, device: Device) {
  await opaque.ready;
  const pw = opaquePassword(password, secretKey);
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
  const r1 = await post("/auth/login/start", { email, startLoginRequest });
  const s = await jsonOf<{ userId: string; loginResponse: string; ticket: string; serverIdentifier: string }>(r1);
  const fin = opaque.client.finishLogin({
    password: pw,
    clientLoginState,
    loginResponse: s.loginResponse,
    identifiers: { client: s.userId, server: s.serverIdentifier },
    keyStretching: KS,
  });
  if (!fin) throw new Error("wrong password");
  const key = await crypto.subtle.importKey("raw", fromB64u(fin.sessionKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, concat(lp("paopass/v1/device-bind"), lp(await device.jkt()), lp(s.userId))),
  );
  return {
    ticket: s.ticket,
    finishLoginRequest: fin.finishLoginRequest,
    device: { name: device.name, jwk: device.jwk },
    deviceMac: b64u(mac),
    deviceSig: await device.loginSig(s.ticket, s.userId),
  };
}

function fromB64u(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}

/** An authenticated request signed with an explicit body hash (e.g. "stream" for uploads). */
async function signedRaw(u: TestUser, method: string, path: string, body: BodyInit, headers: Record<string, string>, bodyHash: string) {
  const url = `https://pass.test/api/v1${path}`;
  const iat = Math.floor(Date.now() / 1000);
  const msg = await proofMessage(method, url, iat, u.session.accessToken, bodyHash);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, u.device.keys.privateKey, msg));
  return call(path, {
    method,
    headers: { Authorization: `PP ${u.session.accessToken}`, "PP-Proof": `${iat}.${b64u(sig)}`, ...headers },
    body,
  });
}

const DEVICE_LOOKUP = "SELECT id, revoked_at FROM devices WHERE user_id = ? AND jkt = ?";

/**
 * Deterministic interleaving: runs `run`, and right after the first query containing `sqlPart`
 * returns inside the Worker (the "check"), runs `during` to completion before that request goes
 * on to its "act". The Worker shares this env object, so wrapping DB.prepare reaches its queries.
 */
async function pausing<T>(sqlPart: string, during: () => Promise<unknown>, run: () => Promise<T>): Promise<T> {
  type Stmt = Record<string, (...a: unknown[]) => unknown>;
  const db = e.DB as unknown as { prepare: (sql: string) => Stmt };
  const own = Object.getOwnPropertyDescriptor(db, "prepare");
  const orig = db.prepare;
  let hit = false;
  const restore = () => {
    if (own) Object.defineProperty(db, "prepare", own);
    else delete (db as { prepare?: unknown }).prepare;
  };
  db.prepare = (sql: string) => {
    const st = orig.call(db, sql);
    if (hit || !sql.includes(sqlPart)) return st;
    hit = true;
    restore();
    const bind = st.bind!.bind(st);
    st.bind = (...args: unknown[]) => {
      const b = bind(...args) as Stmt;
      for (const m of ["first", "all", "run", "raw"]) {
        const f = b[m]!.bind(b);
        b[m] = async (...x: unknown[]) => {
          const res = await f(...x);
          await during();
          return res;
        };
      }
      return b;
    };
    return st;
  };
  try {
    const out = await run();
    if (!hit) throw new Error(`the request never ran ${sqlPart}`);
    return out;
  } finally {
    if (!hit) restore();
  }
}

async function addItem(u: TestUser, vaultId = u.personalVault.vaultId, keyVersion = 1) {
  const id = crypto.randomUUID();
  const enc = await encryptItem(u.personalVault, id, 1, { title: "x" });
  const r = await u.api("POST", `/vaults/${vaultId}/items`, {
    items: [{ id, version: 1, keyVersion, wrappedKey: enc.wrappedKey, content: enc.content }],
  });
  if (r.status !== 201) throw new Error(`items ${r.status}: ${await r.text()}`);
  return { id, rev: (await jsonOf<{ rev: number }>(r)).rev };
}

async function sessionLive(accessToken: string, device: Device) {
  const path = "/sync";
  const body = JSON.stringify({ vaults: {} });
  const r = await call(path, {
    method: "POST",
    headers: {
      ...JSON_HEADERS,
      Authorization: `PP ${accessToken}`,
      "PP-Proof": await device.proof("POST", `https://pass.test/api/v1${path}`, accessToken, undefined, body),
    },
    body,
  });
  return r.status === 200;
}

// ---------- single-use things ----------

describe("first account (bootstrap)", () => {
  it("two people racing to register with the bootstrap token produce exactly one owner", async () => {
    await opaque.ready;
    const emails = ["first-a@example.com", "first-b@example.com", "first-c@example.com"];
    // Every start is accepted (no account yet); only one finish may create an owner.
    const results = await Promise.allSettled(emails.map((m) => register(m, "bootstrap password", { bootstrap: "test-bootstrap-token" })));
    const won = results.filter((r): r is PromiseFulfilledResult<TestUser> => r.status === "fulfilled");
    expect(won).toHaveLength(1);
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM users").first<number>("n")).toBe(1);
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM vaults").first<number>("n")).toBe(1);
    ownerPromise = Promise.resolve(won[0]!.value);
  });
});

describe("single-use values under concurrency", () => {
  it("an invite registers exactly one account, even with several tickets finishing at once", async () => {
    const o = await owner();
    await freshAuth(o);
    const email = "invite-race@example.com";
    const { code } = await jsonOf<{ code: string }>(await o.api("POST", "/admin/invites", { email, role: "member" }));
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => register(email, "invite race password", { invite: code })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").bind(email).first<number>("n")).toBe(1);
    const inv = await e.DB.prepare("SELECT used_at, used_by FROM invites WHERE email = ?").bind(email).first<{ used_by: string }>();
    expect(inv!.used_by).toBe((await e.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<string>("id"))!);
  });

  it("a login ticket replayed concurrently yields exactly one session", async () => {
    const u = await invitee();
    const body = await prepareLogin(u.email, u.password, u.secretKey, u.device);
    const rs = await Promise.all(Array.from({ length: 6 }, () => post("/auth/login/finish", body)));
    expect(count(rs, 200)).toBe(1);
  });

  it("a signed state-changing request replayed concurrently runs exactly once", async () => {
    const u = await invitee();
    const path = "/account/sessions/revoke-others";
    const url = `https://pass.test/api/v1${path}`;
    const proof = await u.device.proof("POST", url, u.session.accessToken);
    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        call(path, { method: "POST", headers: { Authorization: `PP ${u.session.accessToken}`, "PP-Proof": proof } }),
      ),
    );
    expect(count(rs, 200)).toBe(1);
    expect(count(rs, 401)).toBe(7);
  });

  it("a refresh token used concurrently rotates once; the old one then revokes the session", async () => {
    const u = await invitee();
    const rt = u.session.refreshToken;
    const body = JSON.stringify({ refreshToken: rt });
    const proof = await u.device.proof("POST", "https://pass.test/api/v1/auth/refresh", rt, undefined, body);
    const rs = await Promise.all(
      Array.from({ length: 6 }, () => call("/auth/refresh", { method: "POST", headers: { ...JSON_HEADERS, "PP-Proof": proof }, body })),
    );
    expect(count(rs, 200)).toBe(1);
    const winner = await jsonOf<{ accessToken: string; refreshToken: string }>(rs.find((r) => r.status === 200)!);
    // Exactly one live refresh token exists for the session.
    const replay = await call("/auth/refresh", { method: "POST", headers: { ...JSON_HEADERS, "PP-Proof": proof }, body });
    expect(replay.status).toBe(401);
    expect(await sessionLive(winner.accessToken, u.device)).toBe(false);
  });

  it("a realtime ticket opens exactly one socket when offered concurrently", async () => {
    const u = await invitee();
    const { ticket } = await jsonOf<{ ticket: string }>(await u.api("POST", "/realtime/ticket"));
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        call("/realtime/connect", { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `paopass.v1, paopass.ticket.${ticket}` } }),
      ),
    );
    expect(count(rs, 101)).toBe(1);
    for (const r of rs) {
      if (r.webSocket) {
        r.webSocket.accept();
        r.webSocket.close();
      }
    }
  });
});

describe("second factor under concurrency", () => {
  async function enrolTotp(u: TestUser) {
    await freshAuth(u);
    const start = await jsonOf<{ secret: string; ticket: string }>(await u.api("POST", "/account/2fa/totp/start"));
    const secret = base32Decode(start.secret);
    const step = Math.floor(Date.now() / 30_000);
    const code = await hotp({ secret, algorithm: "SHA-1", digits: 6 }, step);
    const r = await u.api("POST", "/account/2fa/totp/confirm", { ticket: start.ticket, code });
    const { recoveryCodes } = await jsonOf<{ recoveryCodes: string[] }>(r);
    return { secret, step, recoveryCodes };
  }
  async function twoFactorTicket(u: TestUser, device: Device) {
    const r = await post("/auth/login/finish", await prepareLogin(u.email, u.password, u.secretKey, device));
    const b = await jsonOf<{ twoFactorRequired?: boolean; ticket: string }>(r);
    expect(b.twoFactorRequired).toBe(true);
    return b.ticket;
  }

  it("a TOTP enrolment ticket only confirms on the session that started it", async () => {
    const u = await invitee();
    await freshAuth(u);
    const start = await jsonOf<{ secret: string; ticket: string }>(await u.api("POST", "/account/2fa/totp/start"));
    const other = await login(u.email, u.password, u.secretKey, await Device.create());
    expect(other.status).toBe(200);
    const code = await hotp({ secret: base32Decode(start.secret), algorithm: "SHA-1", digits: 6 }, Math.floor(Date.now() / 30_000));
    const r = await other.user!.api("POST", "/account/2fa/totp/confirm", { ticket: start.ticket, code });
    expect(r.status).toBe(403);
    expect((await u.api("POST", "/account/2fa/totp/confirm", { ticket: start.ticket, code })).status).toBe(200);
  });

  it("one TOTP code presented on two new devices at once signs in only one", async () => {
    const u = await invitee();
    const { secret, step } = await enrolTotp(u);
    const next = await hotp({ secret, algorithm: "SHA-1", digits: 6 }, step + 1);
    const tickets = await Promise.all([twoFactorTicket(u, await Device.create("a")), twoFactorTicket(u, await Device.create("b"))]);
    const rs = await Promise.all(tickets.map((ticket) => post("/auth/login/2fa", { ticket, code: next })));
    expect(statuses(rs)).toEqual([200, 401]);
  });

  it("one 2FA ticket with a recovery code sent several times at once yields one session and burns one code", async () => {
    const u = await invitee();
    const { recoveryCodes } = await enrolTotp(u);
    const ticket = await twoFactorTicket(u, await Device.create("c"));
    const rs = await Promise.all(Array.from({ length: 5 }, () => post("/auth/login/2fa", { ticket, code: recoveryCodes[0] })));
    expect(count(rs, 200)).toBe(1);
    const left = await e.DB.prepare("SELECT recovery_codes FROM twofa WHERE user_id = ?").bind(u.userId).first<string>("recovery_codes");
    expect(JSON.parse(left!)).toHaveLength(9);
  });

  it("one 2FA ticket with two different recovery codes at once yields at most one session", async () => {
    const u = await invitee();
    const { recoveryCodes } = await enrolTotp(u);
    const ticket = await twoFactorTicket(u, await Device.create("d"));
    const rs = await Promise.all([0, 1, 2].map((i) => post("/auth/login/2fa", { ticket, code: recoveryCodes[i] })));
    expect(count(rs, 200)).toBeLessThanOrEqual(1);
    expect(
      await e.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").bind(u.userId).first<number>("n"),
    ).toBeLessThanOrEqual(2);
  });

  it("caps security keys at 10 even when several registrations were started below the cap", async () => {
    const u = await invitee();
    const ins = e.DB.prepare(
      "INSERT INTO webauthn_credentials (id, user_id, name, public_key, counter, created_at) VALUES (?, ?, 'pre', 'AA', 0, 0)",
    );
    await e.DB.batch(Array.from({ length: 9 }, () => ins.bind(randomB64u(16), u.userId)));
    await freshAuth(u);
    const starts = await Promise.all(
      [0, 1, 2].map(async () => jsonOf<{ options: any; ticket: string }>(await u.api("POST", "/account/webauthn/register/start"))),
    );
    for (const s of starts) {
      const key = new SoftAuthenticator(e.INSTANCE_ORIGIN);
      await u.api("POST", "/account/webauthn/register/finish", { ticket: s.ticket, name: "key", response: await key.create(s.options) });
    }
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials WHERE user_id = ?").bind(u.userId).first<number>("n")).toBe(
      10,
    );
  });
});

// ---------- quotas ----------

describe("quotas under parallel requests", () => {
  it("never lets parallel uploads go past the attachment quota", async () => {
    const u = await invitee();
    const { id: itemId } = await addItem(u);
    const quota = Number(e.ATTACHMENT_QUOTA_MB ?? 1024) * 1024 * 1024;
    const MB = 1024 * 1024;
    // Already using all but 1.5 MB.
    await e.DB.prepare("INSERT INTO attachments (id, vault_id, item_id, user_id, size, created_at) VALUES (?, ?, ?, ?, ?, 0)")
      .bind(crypto.randomUUID(), u.personalVault.vaultId, itemId, u.userId, quota - MB - MB / 2)
      .run();
    const rs = await Promise.all(
      Array.from({ length: 4 }, () =>
        signedRaw(
          u,
          "PUT",
          `/vaults/${u.personalVault.vaultId}/attachments/${crypto.randomUUID()}`,
          new Uint8Array(MB),
          { "Content-Type": "application/octet-stream", "Content-Length": String(MB), "X-Item-Id": itemId },
          "stream",
        ),
      ),
    );
    expect(count(rs, 201)).toBe(1);
    const used = await e.DB.prepare("SELECT SUM(size) AS n FROM attachments WHERE user_id = ?").bind(u.userId).first<number>("n");
    expect(used).toBeLessThanOrEqual(quota);
  });

  it("never lets parallel creations go past the alias limit", async () => {
    const u = await invitee();
    const max = Number(e.ALIAS_MAX_PER_USER ?? 500);
    await e.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO aliases (address, user_id, destination, created_at) SELECT 'pre' || i || '.' || ? || '@alias.localhost', ?, ?, 0 FROM n`,
    )
      .bind(max - 1, u.userId, u.userId, u.email)
      .run();
    const rs = await Promise.all(Array.from({ length: 5 }, () => u.api("POST", "/aliases", { mode: "random" })));
    expect(count(rs, 201)).toBe(1);
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM aliases WHERE user_id = ?").bind(u.userId).first<number>("n")).toBe(max);
  });

  it("never lets parallel creations go past the active-Send limit", async () => {
    const u = await invitee();
    await e.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 199)
       INSERT INTO sends (id, user_id, ciphertext, auth_hash, max_views, expires_at, created_at)
       SELECT 'pre-' || ? || '-' || i, ?, 'x', 'x', 1, ?, 0 FROM n`,
    )
      .bind(u.userId, u.userId, Date.now() + 3600_000)
      .run();
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        u.api("POST", "/sends", { id: randomB64u(16), ciphertext: "AAAA", authHash: randomB64u(32), maxViews: 1, expiresInHours: 1 }),
      ),
    );
    expect(count(rs, 201)).toBe(1);
    expect(await e.DB.prepare("SELECT COUNT(*) AS n FROM sends WHERE user_id = ?").bind(u.userId).first<number>("n")).toBe(200);
  });
});

// ---------- Sends ----------

describe("Send links", () => {
  async function createSend(u: TestUser, maxViews: number) {
    const id = randomB64u(16);
    const auth = crypto.getRandomValues(new Uint8Array(32));
    const authHash = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", auth)));
    const r = await u.api("POST", "/sends", { id, ciphertext: "AAAA", authHash, maxViews, expiresInHours: 1 });
    return { r, id, auth: b64u(auth) };
  }

  it("serves exactly max-views opens when many arrive at once", async () => {
    const u = await invitee();
    const { id, auth } = await createSend(u, 3);
    const rs = await Promise.all(Array.from({ length: 12 }, () => post(`/public/sends/${id}/open`, { auth })));
    expect(count(rs, 200)).toBe(3);
    expect(count(rs, 404)).toBe(9);
  });

  it("rejects zero, negative, fractional and huge max-views and lifetimes", async () => {
    const u = await invitee();
    const base = { ciphertext: "AAAA", authHash: randomB64u(32) };
    for (const bad of [
      { maxViews: 0, expiresInHours: 1 },
      { maxViews: -1, expiresInHours: 1 },
      { maxViews: 1.5, expiresInHours: 1 },
      { maxViews: 101, expiresInHours: 1 },
      { maxViews: 1, expiresInHours: 0 },
      { maxViews: 1, expiresInHours: -24 },
      { maxViews: 1, expiresInHours: 24 * 31 },
      { maxViews: 1e308, expiresInHours: 1e308 },
    ]) {
      expect((await u.api("POST", "/sends", { id: randomB64u(16), ...base, ...bad })).status).toBe(400);
    }
  });
});

// ---------- items, membership and rotation ----------

describe("items and shared vaults", () => {
  async function sharedVault(o: TestUser, member?: TestUser) {
    const vid = crypto.randomUUID();
    const r = await o.api("POST", "/vaults", { id: vid, meta: "bWV0YQ", sealedKey: "c2VhbGVk", manifest: "m1" });
    expect(r.status).toBe(201);
    if (member) {
      const a = await o.api("POST", `/vaults/${vid}/members`, {
        userId: member.userId,
        role: "write",
        keyVersion: 1,
        sealedKey: "c2VhbGVk",
        manifest: "m2",
        manifestVersion: 2,
      });
      expect(a.status).toBe(204);
    }
    return vid;
  }
  const rawItem = (keyVersion = 1, version = 1) => ({ version, keyVersion, wrappedKey: randomB64u(40), content: randomB64u(40) });

  it("concurrent edits based on the same rev: exactly one wins, and versions never go back", async () => {
    const u = await invitee();
    const { id, rev } = await addItem(u);
    const path = `/vaults/${u.personalVault.vaultId}/items/${id}`;
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => u.api("PUT", path, { expectedRev: rev, ...rawItem(1, 2 + i) })));
    expect(count(rs, 200)).toBe(1);
    const cur = await e.DB.prepare("SELECT rev, version FROM items WHERE id = ?").bind(id).first<{ rev: number; version: number }>();
    // Rollback to an older (or equal) version with the right rev is refused.
    const back = await u.api("PUT", path, { expectedRev: cur!.rev, ...rawItem(1, cur!.version) });
    expect(back.status).toBe(409);
    const history = await u.api("GET", `${path}/history`);
    expect((await jsonOf<{ history: unknown[] }>(history)).history.length).toBeLessThanOrEqual(10);
  });

  const VAULT_ROLE = "SELECT m.role, v.kind, v.key_version FROM vault_members m JOIN vaults v";

  it("a member removed while their delete is in flight can't delete the item", async () => {
    const o = await owner();
    const m = await invitee();
    const vid = await sharedVault(o, m);
    const id = crypto.randomUUID();
    const { rev } = await jsonOf<{ rev: number }>(await o.api("POST", `/vaults/${vid}/items`, { items: [{ id, ...rawItem() }] }));
    let rot: Response | undefined;
    const del = await pausing(
      VAULT_ROLE,
      async () => {
        rot = await o.api("POST", `/vaults/${vid}/rotate`, {
          removeUserId: m.userId,
          expectedRev: rev,
          keyVersion: 2,
          meta: randomB64u(30),
          members: [{ userId: o.userId, sealedKey: "c2VhbGVk" }],
          items: [{ id, wrappedKey: randomB64u(40) }],
          manifest: "m3",
          manifestVersion: 3,
        });
      },
      // The rotation re-wraps the item, which moves its rev to rev + 1.
      () => m.api("DELETE", `/vaults/${vid}/items/${id}?expectedRev=${rev + 1}`),
    );
    expect(rot!.status).toBe(204);
    expect(del.status).toBe(404);
    expect(await e.DB.prepare("SELECT deleted_at FROM items WHERE id = ?").bind(id).first<number | null>("deleted_at")).toBeNull();
  });

  it("a member removed while their attachment upload or delete is in flight changes nothing", async () => {
    const o = await owner();
    const m = await invitee();
    const vid = await sharedVault(o, m);
    const id = crypto.randomUUID();
    const { rev } = await jsonOf<{ rev: number }>(await o.api("POST", `/vaults/${vid}/items`, { items: [{ id, ...rawItem() }] }));
    const aid = crypto.randomUUID();
    const up = (a: string) =>
      signedRaw(
        m,
        "PUT",
        `/vaults/${vid}/attachments/${a}`,
        new Uint8Array(8),
        {
          "Content-Type": "application/octet-stream",
          "Content-Length": "8",
          "X-Item-Id": id,
        },
        "stream",
      );
    expect((await up(aid)).status).toBe(201);
    const removeM = async () => {
      const r = await o.api("POST", `/vaults/${vid}/rotate`, {
        removeUserId: m.userId,
        expectedRev: rev,
        keyVersion: 2,
        meta: randomB64u(30),
        members: [{ userId: o.userId, sealedKey: "c2VhbGVk" }],
        items: [{ id, wrappedKey: randomB64u(40) }],
        manifest: "m3",
        manifestVersion: 3,
      });
      expect(r.status).toBe(204);
    };
    const del = await pausing(VAULT_ROLE, removeM, () => m.api("DELETE", `/vaults/${vid}/attachments/${aid}`));
    expect(del.status).toBe(404);
    expect(await e.DB.prepare("SELECT 1 AS x FROM attachments WHERE id = ?").bind(aid).first("x")).toBe(1);

    // A fresh vault: m is removed while an upload is in flight.
    const vid2 = await sharedVault(o, m);
    const id2 = crypto.randomUUID();
    const r2 = await jsonOf<{ rev: number }>(await o.api("POST", `/vaults/${vid2}/items`, { items: [{ id: id2, ...rawItem() }] }));
    const removeAgain = async () => {
      const r = await o.api("POST", `/vaults/${vid2}/rotate`, {
        removeUserId: m.userId,
        expectedRev: r2.rev,
        keyVersion: 2,
        meta: randomB64u(30),
        members: [{ userId: o.userId, sealedKey: "c2VhbGVk" }],
        items: [{ id: id2, wrappedKey: randomB64u(40) }],
        manifest: "m3",
        manifestVersion: 3,
      });
      expect(r.status).toBe(204);
    };
    const aid2 = crypto.randomUUID();
    const put = await pausing(VAULT_ROLE, removeAgain, () =>
      signedRaw(
        m,
        "PUT",
        `/vaults/${vid2}/attachments/${aid2}`,
        new Uint8Array(8),
        { "Content-Type": "application/octet-stream", "Content-Length": "8", "X-Item-Id": id2 },
        "stream",
      ),
    );
    expect([403, 404]).toContain(put.status);
    expect(await e.DB.prepare("SELECT 1 AS x FROM attachments WHERE id = ?").bind(aid2).first("x")).toBeNull();
  });

  it("a member made read-only while their edit is in flight can't land it", async () => {
    const o = await owner();
    const m = await invitee();
    const vid = await sharedVault(o, m);
    const id = crypto.randomUUID();
    const { rev } = await jsonOf<{ rev: number }>(await o.api("POST", `/vaults/${vid}/items`, { items: [{ id, ...rawItem() }] }));
    let demote: Response | undefined;
    const edit = await pausing(
      VAULT_ROLE,
      async () => {
        demote = await o.api("PUT", `/vaults/${vid}/members/${m.userId}`, { role: "read", manifest: "m3", manifestVersion: 3 });
      },
      () => m.api("PUT", `/vaults/${vid}/items/${id}`, { expectedRev: rev, ...rawItem(1, 2) }),
    );
    expect(demote!.status).toBe(204);
    expect(edit.status).toBe(403);
    expect(await e.DB.prepare("SELECT version FROM items WHERE id = ?").bind(id).first<number>("version")).toBe(1);
    const created = await pausing(
      VAULT_ROLE,
      async () => {},
      () => m.api("POST", `/vaults/${vid}/items`, { items: [{ id: crypto.randomUUID(), ...rawItem() }] }),
    );
    expect(created.status).toBe(403);
  });

  it("a delete that fails (stale rev, or an item of another vault) leaves the item's history alone", async () => {
    const o = await owner();
    const reader = await invitee();
    const vid = await sharedVault(o);
    await o.api("POST", `/vaults/${vid}/members`, {
      userId: reader.userId,
      role: "read",
      keyVersion: 1,
      sealedKey: "c2VhbGVk",
      manifest: "m2",
      manifestVersion: 2,
    });
    const id = crypto.randomUUID();
    const { rev } = await jsonOf<{ rev: number }>(await o.api("POST", `/vaults/${vid}/items`, { items: [{ id, ...rawItem() }] }));
    const upd = await jsonOf<{ rev: number }>(await o.api("PUT", `/vaults/${vid}/items/${id}`, { expectedRev: rev, ...rawItem(1, 2) }));
    const historyOf = () => e.DB.prepare("SELECT COUNT(*) AS n FROM item_history WHERE item_id = ?").bind(id).first<number>("n");
    expect(await historyOf()).toBe(1);
    // A read-only member aims a delete at that item id through their own vault: refused, and harmless.
    expect((await reader.api("DELETE", `/vaults/${reader.personalVault.vaultId}/items/${id}?expectedRev=${upd.rev}`)).status).toBe(409);
    // The owner's own delete with a stale rev: refused, and harmless.
    expect((await o.api("DELETE", `/vaults/${vid}/items/${id}?expectedRev=${rev}`)).status).toBe(409);
    expect(await historyOf()).toBe(1);
  });

  it("a member removed by a rotation can't land a write under the retired key", async () => {
    const o = await owner();
    const m = await invitee();
    const vid = await sharedVault(o, m);
    const item = await jsonOf<{ rev: number }>(
      await o.api("POST", `/vaults/${vid}/items`, { items: [{ id: crypto.randomUUID(), ...rawItem() }] }),
    );
    const items = await e.DB.prepare("SELECT id FROM items WHERE vault_id = ?").bind(vid).all<{ id: string }>();
    const target = items.results[0]!.id;
    const rotate = o.api("POST", `/vaults/${vid}/rotate`, {
      removeUserId: m.userId,
      expectedRev: item.rev,
      keyVersion: 2,
      meta: randomB64u(30),
      members: [{ userId: o.userId, sealedKey: "c2VhbGVk" }],
      items: [{ id: target, wrappedKey: randomB64u(40) }],
      manifest: "m3",
      manifestVersion: 3,
    });
    const edits = Array.from({ length: 3 }, (_, i) =>
      m.api("PUT", `/vaults/${vid}/items/${target}`, { expectedRev: item.rev, ...rawItem(1, 2 + i) }),
    );
    const [rot, ...ed] = await Promise.all([rotate, ...edits]);
    // Whatever the order: every live item is under the vault's current key.
    const v = await e.DB.prepare("SELECT key_version FROM vaults WHERE id = ?").bind(vid).first<number>("key_version");
    const stale = await e.DB.prepare("SELECT COUNT(*) AS n FROM items WHERE vault_id = ? AND deleted_at IS NULL AND key_version != ?")
      .bind(vid, v)
      .first<number>("n");
    expect(stale).toBe(0);
    expect(rot.status === 204 || ed.some((r) => r.status === 200)).toBe(true);
    if (rot.status === 204) {
      expect(
        await e.DB.prepare("SELECT 1 AS x FROM vault_members WHERE vault_id = ? AND user_id = ?").bind(vid, m.userId).first(),
      ).toBeNull();
    }
  });

  it("deleting an account while sharing one of its vaults never leaves a member in a vault without its owner", async () => {
    const o = await owner();
    for (let i = 0; i < 4; i++) {
      const a = await invitee();
      const b = await invitee();
      const vid = await sharedVault(b);
      await freshAuth(b);
      const [del, share] = await Promise.all([
        b.api("DELETE", "/account"),
        b.api("POST", `/vaults/${vid}/members`, {
          userId: a.userId,
          role: "read",
          keyVersion: 1,
          sealedKey: "c2VhbGVk",
          manifest: "m2",
          manifestVersion: 2,
        }),
      ]);
      expect(del.status === 204 && share.status === 204).toBe(false);
      const orphan = await e.DB.prepare(
        "SELECT COUNT(*) AS n FROM vault_members m LEFT JOIN vaults v ON v.id = m.vault_id LEFT JOIN users u ON u.id = v.owner_id WHERE u.id IS NULL",
      ).first<number>("n");
      expect(orphan).toBe(0);
    }
    void o;
  });

  it("refuses the owner leaving, demoting or removing themselves, and the personal vault being shared", async () => {
    const o = await owner();
    const vid = await sharedVault(o);
    expect(
      (
        await o.api("POST", `/vaults/${vid}/rotate`, {
          removeUserId: o.userId,
          expectedRev: 1,
          keyVersion: 2,
          meta: randomB64u(30),
          members: [{ userId: o.userId, sealedKey: "c2VhbGVk" }],
          items: [],
          manifest: "x",
          manifestVersion: 2,
        })
      ).status,
    ).toBe(403);
    expect((await o.api("PUT", `/vaults/${vid}/members/${o.userId}`, { role: "read", manifest: "x", manifestVersion: 2 })).status).toBe(
      403,
    );
    const m = await invitee();
    expect(
      (
        await o.api("POST", `/vaults/${o.personalVault.vaultId}/members`, {
          userId: m.userId,
          role: "read",
          keyVersion: 1,
          sealedKey: "c2VhbGVk",
          manifest: "x",
          manifestVersion: 1,
        })
      ).status,
    ).toBe(403);
  });

  it("a role change for a non-member leaves the signed manifest untouched", async () => {
    const o = await owner();
    const outsider = await invitee();
    const vid = await sharedVault(o);
    const r = await o.api("PUT", `/vaults/${vid}/members/${outsider.userId}`, { role: "read", manifest: "m-bogus", manifestVersion: 2 });
    expect(r.status).toBe(409);
    const v = await e.DB.prepare("SELECT manifest, manifest_version FROM vaults WHERE id = ?").bind(vid).first();
    expect(v).toEqual({ manifest: "m1", manifest_version: 1 });
  });
});

// ---------- accounts and roles ----------

describe("account changes racing with sign-ins", () => {
  async function prepareRawPasswordChange(u: TestUser, newPassword: string) {
    const pw = opaquePassword(newPassword, u.secretKey);
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: pw });
    const s = await jsonOf<{ registrationResponse: string; ticket: string; serverIdentifier: string; wrappedAk: string }>(
      await u.api("POST", "/account/password/start", { registrationRequest }),
    );
    const fin = opaque.client.finishRegistration({
      password: pw,
      clientRegistrationState,
      registrationResponse: s.registrationResponse,
      identifiers: { client: u.userId, server: s.serverIdentifier },
      keyStretching: KS,
    });
    // The server never opens the wrapped key; a stand-in keeps this test about the race.
    return { ticket: s.ticket, registrationRecord: fin.registrationRecord, wrappedAk: randomB64u(80), previousWrappedAk: s.wrappedAk };
  }

  /** Sets up a Recovery Kit (the server only keeps the verifier) and returns what recovery/start needs. */
  async function recoveryKit(u: TestUser) {
    const recoveryAuth = randomB64u(32);
    const verifier = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", fromB64u(recoveryAuth))));
    await freshAuth(u);
    expect((await u.api("PUT", "/account/recovery", { wrappedAkRecovery: randomB64u(80), verifier })).status).toBe(204);
    return recoveryAuth;
  }
  async function prepareRecovery(u: TestUser, recoveryAuth: string, device: Device) {
    const pw = opaquePassword("recovered password", u.secretKey);
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: pw });
    const s = await jsonOf<{ registrationResponse: string; ticket: string; serverIdentifier: string }>(
      await post("/auth/recover/start", { email: u.email, recoveryAuth, registrationRequest }),
    );
    const fin = opaque.client.finishRegistration({
      password: pw,
      clientRegistrationState,
      registrationResponse: s.registrationResponse,
      identifiers: { client: u.userId, server: s.serverIdentifier },
      keyStretching: KS,
    });
    return {
      ticket: s.ticket,
      registrationRecord: fin.registrationRecord,
      wrappedAk: randomB64u(80),
      recovery: { wrappedAkRecovery: randomB64u(80), verifier: randomB64u(32) },
      device: { name: device.name, jwk: device.jwk },
    };
  }

  /** An attacker who knows the old password and holds a device the account already trusts. */
  async function attackerOn(victim: TestUser) {
    const attacker = await Device.create("attacker laptop");
    expect((await post("/auth/login/finish", await prepareLogin(victim.email, victim.password, victim.secretKey, attacker))).status).toBe(
      200,
    );
    return attacker;
  }

  it("a sign-in with the old password that was in flight during a password change doesn't outlive it", async () => {
    const victim = await invitee();
    const attacker = await attackerOn(victim);
    await freshAuth(victim);
    const change = await prepareRawPasswordChange(victim, "the new password");
    const loginBody = await prepareLogin(victim.email, victim.password, victim.secretKey, attacker);
    let pr: Response | undefined;
    // The login has checked the password record; the change commits before the login writes its session.
    const lr = await pausing(
      DEVICE_LOOKUP,
      async () => (pr = await victim.api("POST", "/account/password/finish", change)),
      () => post("/auth/login/finish", loginBody),
    );
    expect(pr!.status).toBe(204);
    if (lr.status === 200) {
      const { session } = await jsonOf<{ session: { accessToken: string } }>(lr);
      expect(await sessionLive(session.accessToken, attacker)).toBe(false);
    } else {
      expect(lr.status).toBe(401);
    }
  });

  it("a sign-in with the old password that was in flight during a recovery doesn't outlive it", async () => {
    const victim = await invitee();
    const attacker = await attackerOn(victim);
    const recoveryAuth = await recoveryKit(victim);
    const recover = await prepareRecovery(victim, recoveryAuth, await Device.create("victim new phone"));
    const loginBody = await prepareLogin(victim.email, victim.password, victim.secretKey, attacker);
    let rr: Response | undefined;
    const lr = await pausing(
      DEVICE_LOOKUP,
      async () => (rr = await post("/auth/recover/finish", recover)),
      () => post("/auth/login/finish", loginBody),
    );
    expect(rr!.status).toBe(200);
    if (lr.status === 200) {
      const { session } = await jsonOf<{ session: { accessToken: string } }>(lr);
      expect(await sessionLive(session.accessToken, attacker)).toBe(false);
    } else {
      expect(lr.status).toBe(401);
    }
  });

  it("a recovery in flight with a kit the user just replaced is refused", async () => {
    const victim = await invitee();
    const oldKit = await recoveryKit(victim);
    const recover = await prepareRecovery(victim, oldKit, await Device.create("thief phone"));
    let replaced: Response | undefined;
    const rr = await pausing(
      "SELECT id, email, role, opaque_record, recovery_verifier",
      async () => {
        replaced = await victim.api("PUT", "/account/recovery", { wrappedAkRecovery: randomB64u(80), verifier: randomB64u(32) });
      },
      () => post("/auth/recover/finish", recover),
    );
    expect(replaced!.status).toBe(204);
    expect(rr.status).toBe(401);
  });
});

describe("admin and role changes", () => {
  it("an admin's action on a member doesn't land on someone the owner made admin meanwhile", async () => {
    const o = await owner();
    const admin = await invitee("admin");
    for (const act of ["disable", "delete"] as const) {
      const target = await invitee();
      await freshAuth(o);
      await freshAuth(admin);
      let promote: Response | undefined;
      // The admin's request has read the target's role (member) when the owner's promotion commits.
      const r = await pausing(
        "SELECT role FROM users WHERE id = ?",
        async () => {
          promote = await o.api("PUT", `/admin/users/${target.userId}/role`, { role: "admin" });
        },
        () =>
          act === "disable"
            ? admin.api("PUT", `/admin/users/${target.userId}`, { disabled: true })
            : admin.api("DELETE", `/admin/users/${target.userId}`),
      );
      expect(promote!.status).toBe(204);
      expect(r.status).toBe(403);
      expect(await e.DB.prepare("SELECT role, disabled_at FROM users WHERE id = ?").bind(target.userId).first()).toEqual({
        role: "admin",
        disabled_at: null,
      });
    }
  });

  it("keeps the instance owner: can't be deleted, disabled, demoted or self-deleted", async () => {
    const o = await owner();
    const admin = await invitee("admin");
    await freshAuth(admin);
    await freshAuth(o);
    expect((await admin.api("PUT", `/admin/users/${o.userId}`, { disabled: true })).status).toBe(403);
    expect((await admin.api("DELETE", `/admin/users/${o.userId}`)).status).toBe(403);
    expect((await admin.api("PUT", `/admin/users/${o.userId}/role`, { role: "member" })).status).toBe(403);
    expect((await o.api("PUT", `/admin/users/${o.userId}/role`, { role: "member" })).status).toBe(403);
    expect((await o.api("DELETE", "/account")).status).toBe(403);
    expect(await e.DB.prepare("SELECT role, disabled_at FROM users WHERE id = ?").bind(o.userId).first()).toEqual({
      role: "owner",
      disabled_at: null,
    });
  });
});

describe("multi-step flows: skipping or crossing steps", () => {
  it("refuses tickets used with the wrong step, user or session", async () => {
    const a = await invitee();
    const b = await invitee();
    const login = await prepareLogin(a.email, a.password, a.secretKey, a.device);
    // A login ticket is not a second-factor ticket, and vice versa.
    expect((await post("/auth/login/2fa", { ticket: login.ticket, code: "000000" })).status).toBe(401);
    expect((await post("/auth/login/webauthn", { ticket: login.ticket, response: {} })).status).toBe(401);
    // B can't finish a step-up or a password change that A started.
    await opaque.ready;
    const { startLoginRequest } = opaque.client.startLogin({ password: opaquePassword(a.password, a.secretKey) });
    const ra = await jsonOf<{ ticket: string }>(await a.api("POST", "/account/reauth/start", { startLoginRequest }));
    expect((await b.api("POST", "/account/reauth/finish", { ticket: ra.ticket, finishLoginRequest: "AAAA" })).status).toBe(403);
    await freshAuth(a);
    await freshAuth(b);
    const { registrationRequest } = opaque.client.startRegistration({ password: "x" });
    const pa = await jsonOf<{ ticket: string; wrappedAk: string }>(await a.api("POST", "/account/password/start", { registrationRequest }));
    const fin = { ticket: pa.ticket, registrationRecord: "AAAA", wrappedAk: "AAAA", previousWrappedAk: pa.wrappedAk };
    expect((await b.api("POST", "/account/password/finish", fin)).status).toBe(403);
    // Finishing without a start: a forged ticket.
    expect((await a.api("POST", "/account/password/finish", { ...fin, ticket: randomB64u(100) })).status).toBe(401);
    expect((await post("/auth/register/finish", { ticket: randomB64u(100) })).status).toBe(400);
    expect((await post("/auth/recover/finish", { ticket: randomB64u(100) })).status).toBe(400);
  });

  it("concurrent API writes for one user keep one unbroken activity chain", async () => {
    const u = await invitee();
    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        u.api("POST", "/sends", { id: randomB64u(16), ciphertext: "AAAA", authHash: randomB64u(32), maxViews: 1, expiresInHours: 1 }),
      ),
    );
    expect(count(rs, 201)).toBe(8);
    const { verifyAuditChain } = await import("@paopass/core");
    const { results } = await e.DB.prepare(
      `SELECT id, user_id AS userId, at, event, device_id AS deviceId, ip, country, ua, detail, prev_hash AS prevHash, hash
       FROM audit_log WHERE user_id = ? ORDER BY id`,
    )
      .bind(u.userId)
      .all<Parameters<typeof verifyAuditChain>[0][number]>();
    expect(results.filter((r) => r.event === "send.created")).toHaveLength(8);
    expect(verifyAuditChain(results).ok).toBe(true);
  });
});
