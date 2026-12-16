/**
 * Account recovery with the printed recovery key. Proving knowledge of HKDF(RK,"recovery-auth")
 * lets the client re-register OPAQUE (new master password + new Secret Key) and re-wrap the
 * same Account Key, so no vault data is lost. Every session is revoked afterwards.
 */
import { Hono } from "hono";
import * as v from "valibot";
import { equalBytes, verifyPublicKeys } from "@paopass/core";
import type { HonoEnv } from "../env.ts";
import { isGuardAbort } from "../lib/account-deletion.ts";
import { auditBatch, auditStmt } from "../lib/audit.ts";
import { requireChallenge } from "../lib/challenge.ts";
import { ApiError } from "../lib/errors.ts";
import { alertUser } from "../lib/alerts.ts";
import { opaqueInput, opaqueServer } from "../lib/opaque.ts";
import { requireFreshAuth } from "./reauth.ts";
import { LIMITS, enforce, enforceFailures, ipKey, isTrustedPair } from "../lib/ratelimit.ts";
import { b64u, deviceName, email, json, p256Jwk } from "../lib/schema.ts";
import { disconnectSockets } from "../lib/notify.ts";
import { newSession } from "../lib/sessions.ts";
import { credentialsTag, openTicket, sealTicket } from "../lib/tokens.ts";
import { fromB64u, jwkThumbprint, now, sha256b64u, utf8 } from "../lib/util.ts";

const SetRecovery = v.strictObject({ wrappedAkRecovery: b64u(200), verifier: b64u(43) });
/** recoveryAuth is HKDF(RK, "recovery-auth"): exactly 32 bytes. */
const Start = v.strictObject({ email, recoveryAuth: v.pipe(b64u(43), v.length(43)), registrationRequest: b64u(200) });
const Finish = v.strictObject({
  ticket: b64u(2000),
  registrationRecord: b64u(400),
  wrappedAk: b64u(200),
  recovery: SetRecovery,
  device: v.strictObject({ name: deviceName, jwk: p256Jwk }),
});

interface RecoverTicket {
  uid: string;
  /** credentialsTag(opaque_record, recovery_verifier) when the recovery key was checked. */
  rh: string;
}

/** Authenticated: enable or replace the Recovery Kit. */
export const recoverySettings = new Hono<HonoEnv>();
recoverySettings.get("/", async (c) => {
  const r = await c.env.DB.prepare("SELECT recovery_verifier FROM users WHERE id = ?")
    .bind(c.get("auth").userId)
    .first<{ recovery_verifier: string | null }>();
  return c.json({ enabled: !!r?.recovery_verifier });
});
recoverySettings.put("/", async (c) => {
  const { userId, deviceId } = c.get("auth");
  await requireFreshAuth(c);
  const body = await json(c.req.raw, SetRecovery);
  await auditBatch(c.env, [
    c.env.DB.prepare("UPDATE users SET wrapped_ak_recovery = ?, recovery_verifier = ?, updated_at = ? WHERE id = ?").bind(
      body.wrappedAkRecovery,
      body.verifier,
      now(),
      userId,
    ),
    await auditStmt(c.env, c.req.raw, { userId, event: "recovery.set", deviceId }),
  ]);
  alertUser(c, { userId }, "recovery_changed");
  return c.body(null, 204);
});

/** Unauthenticated recovery flow. */
export const recovery = new Hono<HonoEnv>();

recovery.post("/start", async (c) => {
  const body = await json(c.req.raw, Start);
  // Bot check (when enabled) before any Durable Object or D1 call.
  await requireChallenge(c, "recover");
  const audit = { req: c.req.raw, userId: null };
  const ip = ipKey(c.req.raw);
  await enforce(c.env, "recover:ip", ip, LIMITS.registerIp, audit);
  const u = await c.env.DB.prepare(
    "SELECT id, opaque_record, wrapped_ak_recovery, recovery_verifier FROM users WHERE email = ? AND disabled_at IS NULL",
  )
    .bind(body.email)
    .first<{ id: string; opaque_record: string; wrapped_ak_recovery: string | null; recovery_verifier: string | null }>();
  const presented = await sha256b64u(fromB64u(body.recoveryAuth));
  // Same error whether the account exists, has no kit, or the key is wrong.
  const ok = !!u?.recovery_verifier && !!u.wrapped_ak_recovery && equalBytes(utf8(presented), utf8(u.recovery_verifier));
  // Only wrong keys count against the e-mail, so nobody can use up the owner's attempts with
  // cheap requests; once it is locked, a pair that signed in recently still gets through.
  try {
    await enforceFailures(c.env, "recover:email", body.email, LIMITS.recoverFailures, !ok, audit);
  } catch (e) {
    if (!(
      ok &&
      e instanceof ApiError &&
      e.code === "rate_limited" &&
      (await isTrustedPair(c.env, "login:backoff", ip && `${body.email}|${ip}`))
    )) {
      throw e;
    }
  }
  if (!ok || !u) throw new ApiError("unauthorized", "invalid recovery key");
  const { o, setup } = await opaqueServer(c.env);
  const { registrationResponse } = opaqueInput(() =>
    o.createRegistrationResponse({ serverSetup: setup, userIdentifier: u.id, registrationRequest: body.registrationRequest }),
  );
  const rh = await credentialsTag(u.opaque_record, u.recovery_verifier);
  const ticket = await sealTicket(c.env, "recover", { uid: u.id, rh } satisfies RecoverTicket, 10 * 60_000);
  return c.json({
    userId: u.id,
    registrationResponse,
    ticket,
    serverIdentifier: c.env.INSTANCE_ORIGIN,
    wrappedAkRecovery: u.wrapped_ak_recovery,
  });
});

recovery.post("/finish", async (c) => {
  const body = await json(c.req.raw, Finish);
  // A forged ticket fails here, before it can cost a limiter call.
  const t = await openTicket<RecoverTicket>(c.env, "recover", body.ticket);
  await enforce(c.env, "recover-finish:ip", ipKey(c.req.raw), LIMITS.registerIp, { req: c.req.raw, userId: null });
  const user = await c.env.DB.prepare(
    `SELECT id, email, role, opaque_record, recovery_verifier, wrapped_private_keys, enc_pk, sign_pk, self_sig
     FROM users WHERE id = ? AND disabled_at IS NULL`,
  )
    .bind(t.uid)
    .first<{
      id: string;
      email: string;
      role: "owner" | "admin" | "member";
      opaque_record: string;
      recovery_verifier: string | null;
      wrapped_private_keys: string;
      enc_pk: string;
      sign_pk: string;
      self_sig: string;
    }>();
  if (!user || !verifyPublicKeys(user.id, { encPk: user.enc_pk, signPk: user.sign_pk, selfSig: user.self_sig }))
    throw new ApiError("unauthorized", "invalid ticket");
  // Dead after a password change, a new Recovery Kit, or its own use (which replaces the record).
  if ((await credentialsTag(user.opaque_record, user.recovery_verifier)) !== t.rh) {
    throw new ApiError("unauthorized", "invalid or expired ticket");
  }
  const ts = now();
  const db = c.env.DB;
  const deviceId = crypto.randomUUID();
  const jkt = await jwkThumbprint(body.device.jwk);
  const { stmt, issued } = await newSession(c.env, { userId: user.id, deviceId, role: user.role, jwk: body.device.jwk });
  const stmts = [
    // Single use: a concurrent finish with the same ticket finds the record already replaced. The
    // ticket check above also ran on rows read earlier: a new kit or a disable since then aborts.
    db
      .prepare(
        `INSERT INTO batch_guard (ok) SELECT 1 WHERE NOT EXISTS
           (SELECT 1 FROM users WHERE id = ? AND opaque_record = ? AND recovery_verifier IS ? AND disabled_at IS NULL)`,
      )
      .bind(user.id, user.opaque_record, user.recovery_verifier),
    db
      .prepare(
        "UPDATE users SET opaque_record = ?, wrapped_ak = ?, wrapped_ak_recovery = ?, recovery_verifier = ?, updated_at = ? WHERE id = ?",
      )
      .bind(body.registrationRecord, body.wrappedAk, body.recovery.wrappedAkRecovery, body.recovery.verifier, ts, user.id),
    // Everything that was logged in before is signed out; the old Secret Key no longer works.
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(ts, user.id),
    db.prepare("DELETE FROM twofa WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM webauthn_credentials WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM device_pins WHERE user_id = ?").bind(user.id),
    db
      .prepare("INSERT OR IGNORE INTO devices (id, user_id, name, jkt, jwk, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(deviceId, user.id, body.device.name, jkt, JSON.stringify(body.device.jwk), ts, ts),
    stmt,
    await auditStmt(c.env, c.req.raw, { userId: user.id, event: "recovery.used", deviceId }),
  ];
  try {
    await auditBatch(c.env, stmts);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("unauthorized", "invalid or expired ticket");
    throw e;
  }
  alertUser(c, { email: user.email }, "recovered");
  disconnectSockets(c, user.id, { all: true, exceptSession: issued.sessionId });
  return c.json({
    userId: user.id,
    email: user.email,
    role: user.role,
    account: {
      wrappedAk: body.wrappedAk,
      wrappedPrivateKeys: user.wrapped_private_keys,
      publicKeys: { encPk: user.enc_pk, signPk: user.sign_pk, selfSig: user.self_sig },
    },
    session: issued,
  });
});
