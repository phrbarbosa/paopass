import { Hono } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { requireAdmin } from "../lib/auth.ts";
import { auditStmt, writeAudit } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { email, json, sha256Id, uuid } from "../lib/schema.ts";
import { now, randomToken, sha256b64u } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const CreateInvite = v.strictObject({ email, role: v.picklist(["admin", "member"]) });
const SetDisabled = v.strictObject({ disabled: v.boolean() });

export const admin = new Hono<HonoEnv>();
admin.use(requireAdmin);

admin.post("/invites", async (c) => {
  const { userId, role } = c.get("auth");
  const body = await json(c.req.raw, CreateInvite);
  await requireFreshAuth(c);
  await enforce(c.env, "invite:create", userId, LIMITS.inviteCreate, { req: c.req.raw, userId });
  if (body.role === "admin" && role !== "owner") throw new ApiError("forbidden", "only the owner can invite admins");
  const exists = await c.env.DB.prepare("SELECT 1 AS x FROM users WHERE email = ?").bind(body.email).first();
  if (exists) throw new ApiError("conflict", "e-mail already registered");
  const code = randomToken(18);
  const ts = now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO invites (code_hash, email, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
      await sha256b64u(code),
      body.email,
      body.role,
      userId,
      ts,
      ts + INVITE_TTL_MS,
    ),
    await auditStmt(c.env, c.req.raw, { userId, event: "invite.created", detail: { email: body.email, role: body.role } }),
  ]);
  // The code is returned once and never stored in clear.
  return c.json({ code, email: body.email, role: body.role, expiresAt: ts + INVITE_TTL_MS }, 201);
});

admin.get("/invites", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT code_hash AS id, email, role, created_at AS createdAt, expires_at AS expiresAt, used_at AS usedAt
     FROM invites ORDER BY created_at DESC LIMIT 100`,
  ).all();
  return c.json({ invites: results });
});

admin.delete("/invites/:id", async (c) => {
  const { userId } = c.get("auth");
  const id = v.parse(sha256Id, c.req.param("id"));
  const r = await c.env.DB.prepare("DELETE FROM invites WHERE code_hash = ? AND used_at IS NULL").bind(id).run();
  if (r.meta.changes !== 1) throw new ApiError("not_found", "invite not found");
  await writeAudit(c.env, c.req.raw, { userId, event: "invite.revoked" });
  return c.body(null, 204);
});

admin.get("/users", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.role, u.created_at AS createdAt, u.disabled_at AS disabledAt,
            (SELECT MAX(last_seen_at) FROM devices d WHERE d.user_id = u.id) AS lastSeenAt
     FROM users u ORDER BY u.created_at`,
  ).all();
  return c.json({ users: results });
});

admin.put("/users/:id", async (c) => {
  const { userId, role } = c.get("auth");
  const target = v.parse(uuid, c.req.param("id"));
  const body = await json(c.req.raw, SetDisabled);
  await requireFreshAuth(c);
  if (target === userId) throw new ApiError("forbidden", "you cannot disable yourself");
  const t = await c.env.DB.prepare("SELECT role FROM users WHERE id = ?").bind(target).first<{ role: string }>();
  if (!t) throw new ApiError("not_found", "user not found");
  if (t.role === "owner" || (t.role === "admin" && role !== "owner")) throw new ApiError("forbidden", "insufficient role");
  const ts = now();
  const db = c.env.DB;
  const stmts = [
    db.prepare("UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?").bind(body.disabled ? ts : null, ts, target),
    await auditStmt(c.env, c.req.raw, { userId, event: body.disabled ? "user.disabled" : "user.enabled", detail: { target } }),
  ];
  if (body.disabled) stmts.push(db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(ts, target));
  await db.batch(stmts);
  return c.body(null, 204);
});
