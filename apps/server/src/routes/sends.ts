import { Hono } from "hono";
import * as v from "valibot";
import { equalBytes } from "@paopass/core";
import type { HonoEnv } from "../env.ts";
import { writeAudit } from "../lib/audit.ts";
import { requireChallenge } from "../lib/challenge.ts";
import { ApiError } from "../lib/errors.ts";
import { LIMITS, enforce, enforceFailures, ipKey } from "../lib/ratelimit.ts";
import { b64u, json, sendId } from "../lib/schema.ts";
import { fromB64u, now, sha256b64u, utf8 } from "../lib/util.ts";

const Create = v.strictObject({
  /** 16 random bytes chosen by the client (bound into the AEAD associated data). */
  id: v.pipe(b64u(22), v.length(22)),
  ciphertext: b64u(70_000),
  authHash: b64u(43),
  passwordSalt: v.optional(b64u(24)),
  maxViews: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100)),
  expiresInHours: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(24 * 30)),
});
/** sendAuth() output: exactly 32 bytes. */
const Open = v.strictObject({ auth: v.pipe(b64u(43), v.length(43)) });
const MAX_ACTIVE_SENDS = 200;

/** Authenticated management. */
export const sends = new Hono<HonoEnv>();

sends.post("/", async (c) => {
  const { userId } = c.get("auth");
  const body = await json(c.req.raw, Create);
  await enforce(c.env, "send:create", userId, LIMITS.sendCreate, { req: c.req.raw, userId });
  const id = body.id;
  const ts = now();
  // The limit on active Sends is checked inside the insert, so parallel requests can't overshoot it.
  const ins = await c.env.DB.prepare(
    `INSERT INTO sends (id, user_id, ciphertext, auth_hash, password_salt, max_views, expires_at, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE (SELECT COUNT(*) FROM sends WHERE user_id = ?2 AND expires_at > ?8) < ?9`,
  )
    .bind(
      id,
      userId,
      body.ciphertext,
      body.authHash,
      body.passwordSalt ?? null,
      body.maxViews,
      ts + body.expiresInHours * 3600_000,
      ts,
      MAX_ACTIVE_SENDS,
    )
    .run()
    .catch(() => null);
  if (!ins) throw new ApiError("conflict", "id already used");
  if (ins.meta.changes !== 1) throw new ApiError("forbidden", "too many active sends");
  await writeAudit(c.env, c.req.raw, { userId, event: "send.created", detail: { maxViews: body.maxViews, hours: body.expiresInHours } });
  return c.json({ id, expiresAt: ts + body.expiresInHours * 3600_000 }, 201);
});

sends.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, max_views AS maxViews, views, expires_at AS expiresAt, created_at AS createdAt, password_salt IS NOT NULL AS hasPassword
     FROM sends WHERE user_id = ? AND expires_at > ? AND views < max_views ORDER BY created_at DESC`,
  )
    .bind(c.get("auth").userId, now())
    .all();
  return c.json({ sends: results });
});

sends.delete("/:id", async (c) => {
  const id = v.parse(sendId, c.req.param("id"));
  const r = await c.env.DB.prepare("DELETE FROM sends WHERE id = ? AND user_id = ?").bind(id, c.get("auth").userId).run();
  if (r.meta.changes !== 1) throw new ApiError("not_found", "send not found");
  return c.body(null, 204);
});

/** Public, unauthenticated. POST (not GET) so link previews and crawlers don't consume views. */
export const publicSends = new Hono<HonoEnv>();

/** Step 1: is there such a send, and does it need a password (salt)? Doesn't count a view. */
publicSends.post("/:id/info", async (c) => {
  const id = v.parse(sendId, c.req.param("id"));
  await enforce(c.env, "send:ip", ipKey(c.req.raw), LIMITS.sendIp, { req: c.req.raw, userId: null });
  const s = await c.env.DB.prepare("SELECT password_salt FROM sends WHERE id = ? AND views < max_views AND expires_at > ?")
    .bind(id, now())
    .first<{ password_salt: string | null }>();
  if (!s) throw new ApiError("not_found", "this link has expired or was already used");
  return c.json({ passwordSalt: s.password_salt });
});

/** Step 2: prove you hold the key (and password); only then is a view counted. */
publicSends.post("/:id/open", async (c) => {
  const id = v.parse(sendId, c.req.param("id"));
  const body = await json(c.req.raw, Open);
  // Bot check (when enabled) before any Durable Object or D1 call: without it, anyone who has a
  // Send's id could lock it with wrong keys.
  await requireChallenge(c, "send");
  await enforce(c.env, "send:ip", ipKey(c.req.raw), LIMITS.sendIp, { req: c.req.raw, userId: null });
  const s = await c.env.DB.prepare("SELECT auth_hash FROM sends WHERE id = ? AND views < max_views AND expires_at > ?")
    .bind(id, now())
    .first<{ auth_hash: string }>();
  if (!s) throw new ApiError("not_found", "this link has expired or was already used");
  const ok = equalBytes(utf8(await sha256b64u(fromB64u(body.auth))), utf8(s.auth_hash));
  await enforceFailures(c.env, "send:id", id, LIMITS.sendId, !ok, { req: c.req.raw, userId: null });
  if (!ok) throw new ApiError("unauthorized", "wrong password");
  const r = await c.env.DB.prepare(
    "UPDATE sends SET views = views + 1 WHERE id = ? AND views < max_views AND expires_at > ? RETURNING ciphertext, max_views - views AS remaining",
  )
    .bind(id, now())
    .first<{ ciphertext: string; remaining: number }>();
  if (!r) throw new ApiError("not_found", "this link has expired or was already used");
  return c.json({ ciphertext: r.ciphertext, remainingViews: r.remaining });
});
