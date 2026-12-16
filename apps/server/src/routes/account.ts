import { Hono } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, auditStmt } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { disconnectSockets } from "../lib/notify.ts";
import { uuid } from "../lib/schema.ts";
import { now } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";

export const account = new Hono<HonoEnv>();

account.get("/devices", async (c) => {
  const { userId, deviceId } = c.get("auth");
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, created_at AS createdAt, last_seen_at AS lastSeenAt, revoked_at AS revokedAt
     FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC`,
  )
    .bind(userId)
    .all<{ id: string }>();
  return c.json({ devices: results.map((d) => ({ ...d, current: d.id === deviceId })) });
});

account.delete("/devices/:id", async (c) => {
  const { userId } = c.get("auth");
  const id = v.parse(uuid, c.req.param("id"));
  await requireFreshAuth(c);
  const ts = now();
  const db = c.env.DB;
  const [r] = await auditBatch(c.env, [
    db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(ts, id, userId),
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE device_id = ? AND user_id = ? AND revoked_at IS NULL").bind(ts, id, userId),
    db.prepare("DELETE FROM device_pins WHERE device_id = ? AND user_id = ?").bind(id, userId),
    await auditStmt(c.env, c.req.raw, { userId, event: "device.revoked", deviceId: id }),
  ]);
  if (r!.meta.changes !== 1) throw new ApiError("not_found", "device not found");
  const name = await c.env.DB.prepare("SELECT name FROM devices WHERE id = ?").bind(id).first<string>("name");
  alertUser(c, { userId }, "device_revoked", { Device: name ?? id });
  disconnectSockets(c, userId, { devices: [id] });
  return c.body(null, 204);
});

const AuditPage = v.object({
  before: v.optional(v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(1))),
  limit: v.optional(v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(1), v.maxValue(500))),
});

/** The caller's activity log, newest first, with the hash-chain fields needed to verify it. */
/** Signs out every other session of this account (lost device, shared computer); devices stay trusted. */
account.post("/sessions/revoke-others", async (c) => {
  const { userId, sessionId, deviceId } = c.get("auth");
  const db = c.env.DB;
  const [r] = await auditBatch(c.env, [
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL").bind(now(), userId, sessionId),
    await auditStmt(c.env, c.req.raw, { userId, event: "session.revoked_others", deviceId }),
  ]);
  disconnectSockets(c, userId, { all: true, exceptSession: sessionId });
  return c.json({ revoked: r!.meta.changes });
});

account.get("/audit", async (c) => {
  const { userId } = c.get("auth");
  const q = v.parse(AuditPage, c.req.query());
  const { results } = await c.env.DB.prepare(
    `SELECT id, at, event, device_id AS deviceId, ip, country, ua, detail, prev_hash AS prevHash, hash
     FROM audit_log WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
  )
    .bind(userId, q.before ?? Number.MAX_SAFE_INTEGER, q.limit ?? 200)
    .all();
  return c.json({ events: results });
});

/** Public keys of another member of this instance (for sharing). Verify the fingerprint out of band. */
account.get("/users/:id/public-keys", async (c) => {
  const id = v.parse(uuid, c.req.param("id"));
  const u = await c.env.DB.prepare("SELECT id, email, enc_pk, sign_pk, self_sig FROM users WHERE id = ? AND disabled_at IS NULL")
    .bind(id)
    .first<{ id: string; email: string; enc_pk: string; sign_pk: string; self_sig: string }>();
  if (!u) throw new ApiError("not_found", "user not found");
  return c.json({ id: u.id, email: u.email, publicKeys: { encPk: u.enc_pk, signPk: u.sign_pk, selfSig: u.self_sig } });
});

/** Everyone on this instance you could share a vault with (family scope). */
account.get("/directory", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, email, enc_pk, sign_pk, self_sig FROM users WHERE disabled_at IS NULL ORDER BY email",
  ).all<{ id: string; email: string; enc_pk: string; sign_pk: string; self_sig: string }>();
  return c.json({
    users: results.map((u) => ({ id: u.id, email: u.email, publicKeys: { encPk: u.enc_pk, signPk: u.sign_pk, selfSig: u.self_sig } })),
  });
});
