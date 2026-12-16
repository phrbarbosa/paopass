import { Hono, type Context } from "hono";
import * as v from "valibot";
import { concat, equalBytes, lp, verifyPublicKeys } from "@paopass/core";
import type { AppEnv, HonoEnv } from "../env.ts";
import { isGuardAbort } from "../lib/account-deletion.ts";
import { requireAuth } from "../lib/auth.ts";
import { auditBatch, AuditLog, auditStmt, writeAudit } from "../lib/audit.ts";
import { requireTwoFactor, sessionMaxMs } from "../lib/config.ts";
import { requireChallenge } from "../lib/challenge.ts";
import { ApiError } from "../lib/errors.ts";
import { identifiers, opaqueInput, opaqueServer } from "../lib/opaque.ts";
import { requestBodyHash, verifyProof } from "../lib/proof.ts";
import {
  LIMITS,
  beginLogin,
  consumeOnceAt,
  enforce,
  enforceAccount,
  enforceBackoff,
  ipKey,
  loginFailed,
  trustPair,
} from "../lib/ratelimit.ts";
import { SEALED_KEY_MAX, b64u, deviceName, email, json, p256Jwk, publicKeys, uuid } from "../lib/schema.ts";
import { disconnectSockets } from "../lib/notify.ts";
import { newSession } from "../lib/sessions.ts";
import { alertUser } from "../lib/alerts.ts";
import { hasSecondFactor, hasTotp, verifySecondFactor } from "./twofa.ts";
import { verifyWebauthnLogin, webauthnLoginOptions } from "./webauthn.ts";
import { ACCESS_TTL_S, REFRESH_TTL_MS, credentialsTag, decoyKey, issueAccessToken, openTicket, sealTicket } from "../lib/tokens.ts";
import { fromB64u, hmac, hmacKey, jwkThumbprint, now, randomToken, sha256b64u, timingSafeEqual, uuidFromBytes } from "../lib/util.ts";

type Role = "owner" | "admin" | "member";

/** A refresh token unused for this long is dead even before its absolute expiry. */
export const SESSION_IDLE_MS = 14 * 24 * 3600 * 1000;

const RegisterStart = v.strictObject({
  email,
  invite: v.optional(b64u(64)),
  bootstrap: v.optional(v.pipe(v.string(), v.maxLength(200))),
  registrationRequest: b64u(200),
});

const Device = v.strictObject({ name: deviceName, jwk: p256Jwk });

const RegisterFinish = v.strictObject({
  ticket: b64u(2000),
  registrationRecord: b64u(400),
  account: v.strictObject({ wrappedAk: b64u(200), wrappedPrivateKeys: b64u(400), publicKeys }),
  personalVault: v.strictObject({ id: uuid, meta: b64u(4000), sealedKey: b64u(SEALED_KEY_MAX) }),
  device: Device,
});

const LoginStart = v.strictObject({ email, startLoginRequest: b64u(200) });
const LoginFinish = v.strictObject({
  ticket: b64u(2000),
  finishLoginRequest: b64u(200),
  device: Device,
  deviceMac: b64u(43),
  /** ECDSA signature by the device key over the login ticket: proves possession, not just knowledge of the public key. */
  deviceSig: b64u(100),
});

const Refresh = v.strictObject({ refreshToken: v.pipe(v.string(), v.maxLength(100)) });
/** Shape of the refresh tokens newSession() and /refresh issue. */
const REFRESH_TOKEN = /^ppr1\.[A-Za-z0-9_-]{43}$/;

interface RegisterTicket {
  uid: string;
  email: string;
  role: Role;
  inviteHash: string | null;
}
interface LoginTicket {
  uid: string;
  st: string;
  /** 1 for an existing account, 0 for a decoy (a number, so the sealed ticket has the same length). */
  known: 0 | 1;
  /** credentialsTag(opaque_record) when the ticket was minted; a decoy tag of the same length otherwise. */
  rh: string;
  /** Minted for an (e-mail, IP) pair that signed in recently: exempt from the account ceiling. */
  tr?: true;
}

/** Decoy id for unknown e-mails so login/start does not reveal which accounts exist. */
async function decoyUserId(env: AppEnv, mail: string): Promise<string> {
  return uuidFromBytes(await hmac(await decoyKey(env), "decoy-user-id", mail));
}

async function verifyDeviceLogin(jwk: { x: string; y: string }, sig: string, ticket: string, userId: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const msg = concat(lp("paopass/v1/device-login"), lp(await sha256b64u(ticket)), lp(userId));
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(sig), msg);
  } catch {
    return false;
  }
}

export async function deviceBindingMac(sessionKeyB64u: string, jkt: string, userId: string): Promise<Uint8Array> {
  return hmac(await hmacKey(fromB64u(sessionKeyB64u)), "paopass/v1/device-bind", jkt, userId);
}

export const auth = new Hono<HonoEnv>();

auth.post("/register/start", async (c) => {
  const body = await json(c.req.raw, RegisterStart);
  // Nothing to check without an invite or a bootstrap token: refuse before spending a limiter call.
  if (body.bootstrap === undefined && body.invite === undefined) throw new ApiError("forbidden", "an invite is required");
  // Bot check (when enabled) before any Durable Object or D1 call.
  await requireChallenge(c, "register");
  await enforce(c.env, "register:ip", ipKey(c.req.raw), LIMITS.registerIp, { req: c.req.raw, userId: null });

  let role: Role;
  let inviteHash: string | null = null;
  if (body.bootstrap !== undefined) {
    if (!c.env.BOOTSTRAP_TOKEN || !timingSafeEqual(body.bootstrap, c.env.BOOTSTRAP_TOKEN)) {
      throw new ApiError("forbidden", "invalid bootstrap token");
    }
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<number>("n");
    if (n !== 0) throw new ApiError("forbidden", "instance already bootstrapped");
    role = "owner";
  } else if (body.invite !== undefined) {
    inviteHash = await sha256b64u(body.invite);
    const inv = await c.env.DB.prepare("SELECT email, role FROM invites WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?")
      .bind(inviteHash, now())
      .first<{ email: string; role: Role }>();
    if (!inv || inv.email.toLowerCase() !== body.email) throw new ApiError("forbidden", "invalid invite");
    role = inv.role;
  } else {
    throw new ApiError("forbidden", "an invite is required");
  }

  const exists = await c.env.DB.prepare("SELECT 1 AS x FROM users WHERE email = ?").bind(body.email).first();
  if (exists) throw new ApiError("conflict", "e-mail already registered");

  const uid = crypto.randomUUID();
  const { o, setup } = await opaqueServer(c.env);
  const { registrationResponse } = opaqueInput(() =>
    o.createRegistrationResponse({ serverSetup: setup, userIdentifier: uid, registrationRequest: body.registrationRequest }),
  );
  const ticket = await sealTicket(c.env, "register", { uid, email: body.email, role, inviteHash } satisfies RegisterTicket, 15 * 60_000);
  return c.json({ userId: uid, registrationResponse, ticket, serverIdentifier: c.env.INSTANCE_ORIGIN });
});

auth.post("/register/finish", async (c) => {
  const body = await json(c.req.raw, RegisterFinish);
  // A forged ticket fails here, before it can cost a limiter call.
  const t = await openTicket<RegisterTicket>(c.env, "register", body.ticket);
  await enforce(c.env, "register-finish:ip", ipKey(c.req.raw), LIMITS.registerIp, { req: c.req.raw, userId: null });
  if (!verifyPublicKeys(t.uid, body.account.publicKeys)) throw new ApiError("bad_request", "public keys are not self-signed");

  const ts = now();
  const db = c.env.DB;
  if (t.inviteHash) {
    const claim = await db
      .prepare("UPDATE invites SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?")
      .bind(ts, t.inviteHash, ts)
      .run();
    if (claim.meta.changes !== 1) throw new ApiError("conflict", "invite already used or expired");
  }

  const jkt = await jwkThumbprint(body.device.jwk);
  const deviceId = crypto.randomUUID();
  const { stmt: sessionStmt, issued } = await newSession(c.env, { userId: t.uid, deviceId, role: t.role, jwk: body.device.jwk });
  const pk = body.account.publicKeys;
  const userInsert =
    t.role === "owner"
      ? // Only the very first account may be an owner; guards against a bootstrap race.
        db
          .prepare(
            `INSERT INTO users (id, email, role, opaque_record, wrapped_ak, wrapped_private_keys, enc_pk, sign_pk, self_sig, created_at, updated_at)
             SELECT ?, ?, 'owner', ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
          )
          .bind(
            t.uid,
            t.email,
            body.registrationRecord,
            body.account.wrappedAk,
            body.account.wrappedPrivateKeys,
            pk.encPk,
            pk.signPk,
            pk.selfSig,
            ts,
            ts,
          )
      : db
          .prepare(
            `INSERT INTO users (id, email, role, opaque_record, wrapped_ak, wrapped_private_keys, enc_pk, sign_pk, self_sig, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            t.uid,
            t.email,
            t.role,
            body.registrationRecord,
            body.account.wrappedAk,
            body.account.wrappedPrivateKeys,
            pk.encPk,
            pk.signPk,
            pk.selfSig,
            ts,
            ts,
          );

  const pv = body.personalVault;
  const stmts = [
    userInsert,
    db
      .prepare("INSERT INTO vaults (id, owner_id, kind, meta, created_at, updated_at) VALUES (?, ?, 'personal', ?, ?, ?)")
      .bind(pv.id, t.uid, pv.meta, ts, ts),
    db
      .prepare(
        "INSERT INTO vault_members (vault_id, user_id, role, key_version, sealed_key, added_by, created_at) VALUES (?, ?, 'owner', 1, ?, ?, ?)",
      )
      .bind(pv.id, t.uid, pv.sealedKey, t.uid, ts),
    db
      .prepare("INSERT INTO devices (id, user_id, name, jkt, jwk, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(deviceId, t.uid, body.device.name, jkt, JSON.stringify(body.device.jwk), ts, ts),
    sessionStmt,
    await auditStmt(c.env, c.req.raw, { userId: t.uid, event: "account.created", deviceId, detail: { role: t.role } }),
  ];
  if (t.inviteHash) stmts.push(db.prepare("UPDATE invites SET used_by = ? WHERE code_hash = ?").bind(t.uid, t.inviteHash));

  try {
    await auditBatch(c.env, stmts);
  } catch (e) {
    if (t.inviteHash) await db.prepare("UPDATE invites SET used_at = NULL WHERE code_hash = ?").bind(t.inviteHash).run();
    const msg = String(e);
    if (/UNIQUE|FOREIGN KEY|constraint/i.test(msg)) throw new ApiError("conflict", "account could not be created");
    throw e;
  }
  return c.json({ userId: t.uid, email: t.email, role: t.role, session: issued }, 201);
});

auth.post("/login/start", async (c) => {
  const body = await json(c.req.raw, LoginStart);
  // Bot check (when enabled) before any Durable Object or D1 call.
  await requireChallenge(c, "login");
  const ip = ipKey(c.req.raw);
  const audit = { req: c.req.raw, userId: null };
  await enforce(c.env, "login:ip", ip, LIMITS.loginIp, audit);
  // The per-account ceiling counts failed finishes only (beginLogin/loginFailed): starts are
  // free for the account, so nobody can exhaust it by spraying login/start from many networks.
  const { trusted } = await enforceBackoff(c.env, "login:backoff", ip && `${body.email}|${ip}`, audit);

  const user = await c.env.DB.prepare("SELECT id, opaque_record FROM users WHERE email = ? AND disabled_at IS NULL")
    .bind(body.email)
    .first<{ id: string; opaque_record: string }>();
  const uid = user?.id ?? (await decoyUserId(c.env, body.email));
  const { o, setup } = await opaqueServer(c.env);
  const { serverLoginState, loginResponse } = opaqueInput(() =>
    o.startLogin({
      serverSetup: setup,
      registrationRecord: user?.opaque_record ?? null,
      startLoginRequest: body.startLoginRequest,
      userIdentifier: uid,
      identifiers: identifiers(c.env, uid),
    }),
  );
  // Same fields and lengths for a decoy as for a real account: the ticket's size reveals nothing.
  const ticket = await sealTicket(
    c.env,
    "login",
    {
      uid,
      st: serverLoginState,
      known: user ? 1 : 0,
      rh: await credentialsTag(user ? user.opaque_record : `decoy:${uid}`),
      ...(trusted ? { tr: true } : {}),
    } satisfies LoginTicket,
    2 * 60_000,
  );
  return c.json({ userId: uid, loginResponse, ticket, serverIdentifier: c.env.INSTANCE_ORIGIN });
});

auth.post("/login/finish", async (c) => {
  const body = await json(c.req.raw, LoginFinish);
  const t = await openTicket<LoginTicket>(c.env, "login", body.ticket);
  const db = c.env.DB;
  // A decoy (unknown e-mail) goes through the same steps as a real account: its ticket is single
  // use and its failures count against the same ceiling, so neither a replay nor a 429 tells
  // them apart. Only real accounts get activity rows.
  const known = !!t.known;
  // One call to the account's limiter: spends the ticket (single use) and applies the ceiling.
  await beginLogin(c.env, t.uid, await sha256b64u(body.ticket), t.exp, !!t.tr, { req: c.req.raw, userId: known ? t.uid : null });
  const fail = async () => {
    // Failures are counted per window; only the first one of a window gets an activity row, and
    // it reports how many were not logged since the previous row (no flooding of the chain).
    const f = await loginFailed(c.env, t.uid);
    if (f.log && known) {
      await writeAudit(c.env, c.req.raw, {
        userId: t.uid,
        event: "login.failure",
        ...(f.suppressed ? { detail: { suppressed: f.suppressed } } : {}),
      });
    }
    return new ApiError("unauthorized", "invalid credentials");
  };

  const { o } = await opaqueServer(c.env);
  let sessionKey: string;
  try {
    ({ sessionKey } = o.finishLogin({
      serverLoginState: t.st,
      finishLoginRequest: body.finishLoginRequest,
      identifiers: identifiers(c.env, t.uid),
    }));
  } catch {
    throw await fail();
  }
  if (!known) throw await fail();

  const jkt = await jwkThumbprint(body.device.jwk);
  let mac: Uint8Array;
  try {
    mac = fromB64u(body.deviceMac);
  } catch {
    throw await fail();
  }
  if (!equalBytes(mac, await deviceBindingMac(sessionKey, jkt, t.uid))) throw await fail();
  if (!(await verifyDeviceLogin(body.device.jwk, body.deviceSig, body.ticket, t.uid))) throw await fail();

  const user = await db
    .prepare(
      "SELECT id, email, role, opaque_record, wrapped_ak, wrapped_private_keys, enc_pk, sign_pk, self_sig FROM users WHERE id = ? AND disabled_at IS NULL",
    )
    .bind(t.uid)
    .first<UserRow & { opaque_record: string }>();
  // A ticket minted before a password change or a recovery is dead.
  if (!user || (await credentialsTag(user.opaque_record)) !== t.rh) throw await fail();

  const existing = await db
    .prepare("SELECT id, revoked_at FROM devices WHERE user_id = ? AND jkt = ?")
    .bind(user.id, jkt)
    .first<{ id: string; revoked_at: number | null }>();
  if (existing?.revoked_at) throw new ApiError("forbidden", "this device was revoked");

  // A new device must pass the second factor (if enabled) before it gets a session.
  if (!existing && (await hasSecondFactor(c.env, user.id))) {
    const totp = await hasTotp(c.env, user.id);
    const webauthn = await webauthnLoginOptions(c.env, user.id);
    const ticket = await sealTicket(
      c.env,
      "login-2fa",
      { uid: user.id, name: body.device.name, jwk: body.device.jwk, ch: webauthn?.challenge, rh: t.rh } satisfies TwoFactorTicket,
      5 * 60_000,
    );
    const methods = [...(totp ? ["totp"] : []), ...(webauthn ? ["webauthn"] : [])];
    return c.json({ twoFactorRequired: true, ticket, methods, ...(webauthn ? { webauthn } : {}) });
  }
  return c.json(await completeLogin(c, user, { name: body.device.name, jwk: body.device.jwk, jkt }, existing?.id));
});

interface TwoFactorTicket {
  uid: string;
  name: string;
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
  /** WebAuthn challenge, when the user has a security key. */
  ch?: string;
  /** credentialsTag(opaque_record) of the login it continues. */
  rh: string;
}

const LoginTwoFactor = v.strictObject({ ticket: b64u(2000), code: v.pipe(v.string(), v.trim(), v.maxLength(32)) });

/**
 * The second-factor ticket survives a mistyped code (the SDK retries with the same ticket), but
 * it is spent once it has produced a session: its hash is checked on every attempt, on the same
 * limiter key that counts them, and recorded on success.
 */
async function openSecondFactorTicket(c: Context<HonoEnv>, ticket: string) {
  const t = await openTicket<TwoFactorTicket>(c.env, "login-2fa", ticket);
  const jti = await sha256b64u(ticket);
  await enforce(c.env, "login:2fa", t.uid, LIMITS.secondFactor, { req: c.req.raw, userId: t.uid }, jti);
  return { t, jti };
}

auth.post("/login/2fa", async (c) => {
  const body = await json(c.req.raw, LoginTwoFactor);
  const { t, jti } = await openSecondFactorTicket(c, body.ticket);
  const kind = await verifySecondFactor(c.env, t.uid, body.code);
  if (!kind) {
    await writeAudit(c.env, c.req.raw, { userId: t.uid, event: "login.2fa_failure" });
    throw new ApiError("unauthorized", "invalid code");
  }
  if (kind === "recovery") await writeAudit(c.env, c.req.raw, { userId: t.uid, event: "twofa.recovery_code_used" });
  return c.json(await finishSecondFactor(c, t, jti));
});

const LoginWebauthn = v.strictObject({ ticket: b64u(2000), response: v.unknown() });

auth.post("/login/webauthn", async (c) => {
  const body = await json(c.req.raw, LoginWebauthn);
  const { t, jti } = await openSecondFactorTicket(c, body.ticket);
  if (!t.ch || !(await verifyWebauthnLogin(c.env, t.uid, t.ch, body.response))) {
    await writeAudit(c.env, c.req.raw, { userId: t.uid, event: "login.2fa_failure", detail: { method: "webauthn" } });
    throw new ApiError("unauthorized", "security key not accepted");
  }
  return c.json(await finishSecondFactor(c, t, jti));
});

async function finishSecondFactor(c: Context<HonoEnv>, t: TwoFactorTicket & { exp: number }, jti: string) {
  const user = await c.env.DB.prepare(
    "SELECT id, email, role, opaque_record, wrapped_ak, wrapped_private_keys, enc_pk, sign_pk, self_sig FROM users WHERE id = ? AND disabled_at IS NULL",
  )
    .bind(t.uid)
    .first<UserRow & { opaque_record: string }>();
  if (!user || (await credentialsTag(user.opaque_record)) !== t.rh) throw new ApiError("unauthorized", "invalid or expired ticket");
  if (!(await consumeOnceAt(c.env, "login:2fa", t.uid, jti, t.exp))) throw new ApiError("unauthorized", "invalid or expired ticket");
  const jkt = await jwkThumbprint(t.jwk);
  const existing = await c.env.DB.prepare("SELECT id, revoked_at FROM devices WHERE user_id = ? AND jkt = ?")
    .bind(user.id, jkt)
    .first<{ id: string; revoked_at: number | null }>();
  if (existing?.revoked_at) throw new ApiError("forbidden", "this device was revoked");
  return completeLogin(c, user, { name: t.name, jwk: t.jwk, jkt }, existing?.id);
}

interface UserRow {
  id: string;
  email: string;
  role: Role;
  wrapped_ak: string;
  wrapped_private_keys: string;
  enc_pk: string;
  sign_pk: string;
  self_sig: string;
}

async function completeLogin(
  c: Context<HonoEnv>,
  user: UserRow & { opaque_record: string },
  device: { name: string; jwk: { kty: "EC"; crv: "P-256"; x: string; y: string }; jkt: string },
  existingId: string | undefined,
) {
  const db = c.env.DB;
  const ts = now();
  const deviceId = existingId ?? crypto.randomUUID();
  const log = new AuditLog(c.env, c.req.raw);
  const stmts: D1PreparedStatement[] = [
    // The checks above ran on rows read earlier. A password change, a recovery, disabling the account
    // or revoking this device that committed since then must not be followed by a fresh session.
    db
      .prepare(
        `INSERT INTO batch_guard (ok) SELECT 1
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = ?1 AND opaque_record = ?2 AND disabled_at IS NULL)
            OR EXISTS (SELECT 1 FROM devices WHERE user_id = ?1 AND jkt = ?3 AND revoked_at IS NOT NULL)`,
      )
      .bind(user.id, user.opaque_record, device.jkt),
  ];
  if (existingId) {
    stmts.push(
      db.prepare("UPDATE devices SET last_seen_at = ?, name = ? WHERE id = ?").bind(ts, device.name, deviceId),
      // A new sign-in rewrites the device's local state: a PIN set before it can't be used anymore.
      db.prepare("DELETE FROM device_pins WHERE device_id = ?").bind(deviceId),
    );
  } else {
    stmts.push(
      db
        .prepare("INSERT INTO devices (id, user_id, name, jkt, jwk, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(deviceId, user.id, device.name, device.jkt, JSON.stringify(device.jwk), ts, ts),
      await log.stmt({ userId: user.id, event: "device.new", deviceId, detail: { name: device.name } }),
    );
  }
  const { stmt, issued } = await newSession(c.env, { userId: user.id, deviceId, role: user.role, jwk: device.jwk });
  stmts.push(stmt, await log.stmt({ userId: user.id, event: "login.success", deviceId }));
  try {
    await auditBatch(c.env, stmts);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("unauthorized", "invalid credentials");
    throw e;
  }
  const ip = ipKey(c.req.raw);
  await trustPair(c.env, "login:backoff", ip && `${user.email}|${ip}`);
  if (!existingId) {
    const cf = (c.req.raw as Request & { cf?: { country?: string; city?: string } }).cf;
    const where = [cf?.city, cf?.country].filter(Boolean).join(", ") || "unknown location";
    alertUser(c, { email: user.email }, "new_device", { Device: device.name, Where: where });
  }
  const mustEnrol = requireTwoFactor(c.env) && !(await hasSecondFactor(c.env, user.id));
  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    newDevice: !existingId,
    ...(mustEnrol ? { twofa_required: true } : {}),
    account: {
      wrappedAk: user.wrapped_ak,
      wrappedPrivateKeys: user.wrapped_private_keys,
      publicKeys: { encPk: user.enc_pk, signPk: user.sign_pk, selfSig: user.self_sig },
    },
    session: issued,
  };
}

auth.post("/refresh", async (c) => {
  const bodyHash = await requestBodyHash(c.req.raw);
  const body = await json(c.req.raw, Refresh);
  // Something that can't be a refresh token is refused before it costs a limiter call.
  if (!REFRESH_TOKEN.test(body.refreshToken)) throw new ApiError("unauthorized", "invalid refresh token");
  const db = c.env.DB;
  const hash = await sha256b64u(body.refreshToken);
  const row = await db
    .prepare(
      `SELECT s.id, s.user_id, s.device_id, s.created_at, s.last_used_at, s.expires_at, s.revoked_at,
              d.jwk, d.revoked_at AS device_revoked, u.role, u.disabled_at
       FROM sessions s JOIN devices d ON d.id = s.device_id JOIN users u ON u.id = s.user_id
       WHERE s.refresh_hash = ?`,
    )
    .bind(hash)
    .first<{
      id: string;
      user_id: string;
      device_id: string;
      created_at: number;
      last_used_at: number;
      expires_at: number;
      revoked_at: number | null;
      jwk: string;
      device_revoked: number | null;
      role: Role;
      disabled_at: number | null;
    }>();
  const ts = now();
  if (!row) {
    // Only unknown tokens spend the per-IP limiter (a Durable Object call): a device's routine
    // refresh costs none, so devices stay signed in even if a flood used up the DO quota.
    await enforce(c.env, "refresh:ip", ipKey(c.req.raw), LIMITS.refresh);
    // A rotated-out token was presented again: someone else holds a copy. Kill the session.
    const stolen = await db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE prev_refresh_hash = ? AND revoked_at IS NULL RETURNING id, user_id, device_id")
      .bind(ts, hash)
      .first<{ id: string; user_id: string; device_id: string }>();
    if (stolen) {
      await writeAudit(c.env, c.req.raw, { userId: stolen.user_id, event: "session.refresh_reuse", deviceId: stolen.device_id });
      alertUser(c, { userId: stolen.user_id }, "refresh_reuse");
      disconnectSockets(c, stolen.user_id, { sessions: [stolen.id] });
    }
    throw new ApiError("unauthorized", "invalid refresh token");
  }
  await enforceAccount(c.env, row.user_id);
  const idle = ts - row.last_used_at > SESSION_IDLE_MS;
  if (row.revoked_at || row.device_revoked || row.disabled_at || row.expires_at < ts || idle) {
    throw new ApiError("unauthorized", "session ended");
  }
  const jwk = JSON.parse(row.jwk) as { x: string; y: string };
  await verifyProof(c.req.raw, body.refreshToken, jwk, bodyHash);

  const next = "ppr1." + randomToken(32);
  const rotated = await db
    .prepare(
      "UPDATE sessions SET prev_refresh_hash = refresh_hash, refresh_hash = ?, last_used_at = ?, expires_at = ? WHERE id = ? AND refresh_hash = ?",
    )
    .bind(await sha256b64u(next), ts, Math.min(ts + REFRESH_TTL_MS, row.created_at + sessionMaxMs(c.env)), row.id, hash)
    .run();
  if (rotated.meta.changes !== 1) throw new ApiError("unauthorized", "concurrent refresh");
  const accessToken = await issueAccessToken(c.env, {
    sub: row.user_id,
    sid: row.id,
    did: row.device_id,
    role: row.role,
    x: jwk.x,
    y: jwk.y,
  });
  return c.json({ accessToken, refreshToken: next, expiresIn: ACCESS_TTL_S });
});

auth.post("/logout", requireAuth, async (c) => {
  const a = c.get("auth");
  await auditBatch(c.env, [
    c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now(), a.sessionId),
    c.env.DB.prepare("DELETE FROM device_pins WHERE device_id = ?").bind(a.deviceId),
    await auditStmt(c.env, c.req.raw, { userId: a.userId, event: "session.logout", deviceId: a.deviceId }),
  ]);
  disconnectSockets(c, a.userId, { sessions: [a.sessionId] });
  return c.body(null, 204);
});
