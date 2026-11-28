/**
 * Account recovery with the printed recovery key. Proving knowledge of HKDF(RK,"recovery-auth")
 * lets the client re-register OPAQUE (new master password + new Secret Key) and re-wrap the
 * same Account Key, so no vault data is lost. Every session is revoked afterwards.
 */
import { Hono } from "hono";
import * as v from "valibot";
import { equalBytes, verifyPublicKeys } from "@paopass/core";
import type { HonoEnv } from "../env.ts";
import { auditStmt } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { sendAlert } from "../lib/mail.ts";
import { opaqueServer } from "../lib/opaque.ts";
import { requireFreshAuth } from "./reauth.ts";
import { LIMITS, enforce, ipKey } from "../lib/ratelimit.ts";
import { b64u, deviceName, email, json, p256Jwk } from "../lib/schema.ts";
import { newSession } from "../lib/sessions.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";
import { fromB64u, jwkThumbprint, now, sha256b64u, utf8 } from "../lib/util.ts";

const SetRecovery = v.strictObject({ wrappedAkRecovery: b64u(200), verifier: b64u(43) });
const Start = v.strictObject({ email, recoveryAuth: b64u(43), registrationRequest: b64u(200) });
const Finish = v.strictObject({
  ticket: b64u(2000),
  registrationRecord: b64u(400),
  wrappedAk: b64u(200),
  recovery: SetRecovery,
  device: v.strictObject({ name: deviceName, jwk: p256Jwk }),
});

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
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET wrapped_ak_recovery = ?, recovery_verifier = ?, updated_at = ? WHERE id = ?").bind(
      body.wrappedAkRecovery,
      body.verifier,
      now(),
      userId,
    ),
    await auditStmt(c.env, c.req.raw, { userId, event: "recovery.set", deviceId }),
  ]);
  return c.body(null, 204);
});

/** Unauthenticated recovery flow. */
export const recovery = new Hono<HonoEnv>();

recovery.post("/start", async (c) => {
  const body = await json(c.req.raw, Start);
  const audit = { req: c.req.raw, userId: null };
  await enforce(c.env, "recover:ip", ipKey(c.req.raw), LIMITS.registerIp, audit);
  await enforce(c.env, "recover:email", body.email, LIMITS.recoverAccount, audit);
  const u = await c.env.DB.prepare("SELECT id, wrapped_ak_recovery, recovery_verifier FROM users WHERE email = ? AND disabled_at IS NULL")
    .bind(body.email)
    .first<{ id: string; wrapped_ak_recovery: string | null; recovery_verifier: string | null }>();
  const presented = await sha256b64u(fromB64u(body.recoveryAuth));
  // Same error whether the account exists, has no kit, or the key is wrong.
  if (!u?.recovery_verifier || !u.wrapped_ak_recovery || !equalBytes(utf8(presented), utf8(u.recovery_verifier))) {
    throw new ApiError("unauthorized", "invalid recovery key");
  }
  const { o, setup } = await opaqueServer(c.env);
  const { registrationResponse } = o.createRegistrationResponse({
    serverSetup: setup,
    userIdentifier: u.id,
    registrationRequest: body.registrationRequest,
  });
  const ticket = await sealTicket(c.env, "recover", { uid: u.id }, 10 * 60_000);
  return c.json({
    userId: u.id,
    registrationResponse,
    ticket,
    serverIdentifier: c.env.INSTANCE_ORIGIN,
    wrappedAkRecovery: u.wrapped_ak_recovery,
  });
});

recovery.post("/finish", async (c) => {
  await enforce(c.env, "recover-finish:ip", ipKey(c.req.raw), LIMITS.registerIp, { req: c.req.raw, userId: null });
  const body = await json(c.req.raw, Finish);
  const t = await openTicket<{ uid: string }>(c.env, "recover", body.ticket);
  const user = await c.env.DB.prepare(
    "SELECT id, email, role, wrapped_private_keys, enc_pk, sign_pk, self_sig FROM users WHERE id = ? AND disabled_at IS NULL",
  )
    .bind(t.uid)
    .first<{
      id: string;
      email: string;
      role: "owner" | "admin" | "member";
      wrapped_private_keys: string;
      enc_pk: string;
      sign_pk: string;
      self_sig: string;
    }>();
  if (!user || !verifyPublicKeys(user.id, { encPk: user.enc_pk, signPk: user.sign_pk, selfSig: user.self_sig }))
    throw new ApiError("unauthorized", "invalid ticket");
  const ts = now();
  const db = c.env.DB;
  const deviceId = crypto.randomUUID();
  const jkt = await jwkThumbprint(body.device.jwk);
  const { stmt, issued } = await newSession(c.env, { userId: user.id, deviceId, role: user.role, jwk: body.device.jwk });
  await db.batch([
    db
      .prepare(
        "UPDATE users SET opaque_record = ?, wrapped_ak = ?, wrapped_ak_recovery = ?, recovery_verifier = ?, updated_at = ? WHERE id = ?",
      )
      .bind(body.registrationRecord, body.wrappedAk, body.recovery.wrappedAkRecovery, body.recovery.verifier, ts, user.id),
    // Everything that was logged in before is signed out; the old Secret Key no longer works.
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(ts, user.id),
    db.prepare("DELETE FROM twofa WHERE user_id = ?").bind(user.id),
    db
      .prepare("INSERT OR IGNORE INTO devices (id, user_id, name, jkt, jwk, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(deviceId, user.id, body.device.name, jkt, JSON.stringify(body.device.jwk), ts, ts),
    stmt,
    await auditStmt(c.env, c.req.raw, { userId: user.id, event: "recovery.used", deviceId }),
  ]);
  c.executionCtx.waitUntil(
    sendAlert(
      c.env,
      user.email,
      "Your PaoPass account was recovered",
      `Your account (${user.email}) was recovered with the Recovery Kit at ${new Date(ts).toUTCString()}. All other devices were signed out and two-factor was reset.\n\nIf this wasn't you, contact your PaoPass admin immediately.`,
    ),
  );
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
