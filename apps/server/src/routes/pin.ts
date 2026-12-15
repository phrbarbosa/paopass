/**
 * PIN unlock (crypto-spec §5.4). A device keeps its Account Key wrapped under a key derived from
 * the PIN AND a random `share` that only the server holds. The server releases the share to the
 * device (proved by its device key) that sends the PIN verifier, and counts every attempt before
 * checking it: the fifth wrong one deletes the share, so the PIN can't be guessed offline from a
 * copied disk, and only PIN_ATTEMPTS times online.
 */
import { Hono } from "hono";
import * as v from "valibot";
import { PIN_ATTEMPTS, pinProofToken } from "@paopass/core";
import type { HonoEnv } from "../env.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, auditStmt, writeAudit } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { consumeProof, requestBodyHash, verifyProof } from "../lib/proof.ts";
import { LIMITS, enforce, enforceAccount, ipKey } from "../lib/ratelimit.ts";
import { b64u, json, sha256Id, uuid } from "../lib/schema.ts";
import { fromB64u, now, sha256b64u, timingSafeEqual } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";
import { SESSION_IDLE_MS } from "./auth.ts";

/** 32-byte values in unpadded base64url. */
const key32 = v.pipe(b64u(43), v.length(43));

const PinSet = v.strictObject({ verifier: key32, share: key32 });
const PinUnlock = v.strictObject({ userId: uuid, jkt: sha256Id, verifier: key32 });

const verifierHash = (verifier: string) => sha256b64u(fromB64u(verifier));

/** /account/pin: turn PIN unlock on (with a fresh master password step-up) or off for this device. */
export const pinSettings = new Hono<HonoEnv>();

pinSettings.put("/", async (c) => {
  const { userId, deviceId } = c.get("auth");
  await requireFreshAuth(c);
  const body = await json(c.req.raw, PinSet);
  const ts = now();
  await auditBatch(c.env, [
    c.env.DB.prepare(
      `INSERT INTO device_pins (device_id, user_id, verifier_hash, share, failures, created_at) VALUES (?, ?, ?, ?, 0, ?)
       ON CONFLICT (device_id) DO UPDATE SET verifier_hash = excluded.verifier_hash, share = excluded.share, failures = 0,
         created_at = excluded.created_at`,
    ).bind(deviceId, userId, await verifierHash(body.verifier), body.share, ts),
    await auditStmt(c.env, c.req.raw, { userId, event: "pin.set", deviceId }),
  ]);
  return c.body(null, 204);
});

pinSettings.delete("/", async (c) => {
  const { userId, deviceId } = c.get("auth");
  const r = await c.env.DB.prepare("DELETE FROM device_pins WHERE device_id = ? AND user_id = ?").bind(deviceId, userId).run();
  if (r.meta.changes === 1) await writeAudit(c.env, c.req.raw, { userId, event: "pin.removed", deviceId });
  return c.body(null, 204);
});

/** /auth/pin/unlock: no access token (the device is locked); the device key's proof authenticates. */
export const pinAuth = new Hono<HonoEnv>();

pinAuth.post("/unlock", async (c) => {
  const bodyHash = await requestBodyHash(c.req.raw);
  const body = await json(c.req.raw, PinUnlock);
  await enforce(c.env, "pin:ip", ipKey(c.req.raw), LIMITS.pinIp);
  const db = c.env.DB;
  const device = await db
    .prepare(
      `SELECT d.id, d.jwk FROM devices d JOIN users u ON u.id = d.user_id
       WHERE d.user_id = ? AND d.jkt = ? AND d.revoked_at IS NULL AND u.disabled_at IS NULL`,
    )
    .bind(body.userId, body.jkt)
    .first<{ id: string; jwk: string }>();
  if (!device) throw new ApiError("unauthorized", "unknown device");
  await verifyProof(c.req.raw, pinProofToken(body.userId), JSON.parse(device.jwk) as { x: string; y: string }, bodyHash);
  await consumeProof(db, c.req.raw);
  await enforceAccount(c.env, body.userId);

  const ts = now();
  // The PIN only reopens a device that is still signed in: logout, revocation, recovery, a password
  // change elsewhere or an idle/expired session all end it, exactly as they end the refresh token.
  const live = await db
    .prepare(`SELECT 1 AS ok FROM sessions WHERE device_id = ? AND revoked_at IS NULL AND expires_at > ? AND last_used_at > ? LIMIT 1`)
    .bind(device.id, ts, ts - SESSION_IDLE_MS)
    .first<number>("ok");
  if (!live) {
    await db.prepare("DELETE FROM device_pins WHERE device_id = ?").bind(device.id).run();
    throw new ApiError("pin_unavailable", "this device's session ended; unlock with the master password");
  }

  // Spend an attempt BEFORE checking it, atomically: parallel guesses can't exceed PIN_ATTEMPTS.
  const row = await db
    .prepare("UPDATE device_pins SET failures = failures + 1 WHERE device_id = ? AND failures < ? RETURNING verifier_hash, share, failures")
    .bind(device.id, PIN_ATTEMPTS)
    .first<{ verifier_hash: string; share: string; failures: number }>();
  if (!row) throw new ApiError("pin_unavailable", "PIN unlock is not set up on this device");

  if (timingSafeEqual(await verifierHash(body.verifier), row.verifier_hash)) {
    await auditBatch(c.env, [
      db.prepare("UPDATE device_pins SET failures = 0 WHERE device_id = ?").bind(device.id),
      await auditStmt(c.env, c.req.raw, { userId: body.userId, event: "pin.unlock", deviceId: device.id }),
    ]);
    return c.json({ share: row.share });
  }

  const attemptsLeft = PIN_ATTEMPTS - row.failures;
  if (attemptsLeft <= 0) {
    await auditBatch(c.env, [
      db.prepare("DELETE FROM device_pins WHERE device_id = ?").bind(device.id),
      await auditStmt(c.env, c.req.raw, { userId: body.userId, event: "pin.erased", deviceId: device.id }),
    ]);
    const name = await db.prepare("SELECT name FROM devices WHERE id = ?").bind(device.id).first<string>("name");
    alertUser(c, { userId: body.userId }, "pin_erased", { Device: name ?? device.id });
    throw new ApiError("pin_unavailable", "too many wrong PINs: the PIN was erased", { erased: true });
  }
  await writeAudit(c.env, c.req.raw, { userId: body.userId, event: "pin.failure", deviceId: device.id, detail: { attemptsLeft } });
  throw new ApiError("pin_wrong", "wrong PIN", { attemptsLeft });
});
