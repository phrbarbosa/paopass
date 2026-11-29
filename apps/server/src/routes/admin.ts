import { Hono, type Context } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { requireAdmin } from "../lib/auth.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, AuditLog, auditStmt, writeAudit } from "../lib/audit.ts";
import { disconnectSockets, notifyUsers } from "../lib/notify.ts";
import { ApiError } from "../lib/errors.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { email, json, sha256Id, uuid } from "../lib/schema.ts";
import { now, randomToken, sha256b64u } from "../lib/util.ts";
import { isGuardAbort } from "../lib/account-deletion.ts";
import { deleteAccount } from "./account-lifecycle.ts";
import { onAliasDomain } from "./aliases.ts";
import { requireFreshAuth } from "./reauth.ts";

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const CreateInvite = v.strictObject({ email, role: v.picklist(["admin", "member"]) });
const SetDisabled = v.strictObject({ disabled: v.boolean() });
const SetRole = v.strictObject({ role: v.picklist(["admin", "member"]) });

export const admin = new Hono<HonoEnv>();
admin.use(requireAdmin);

admin.post("/invites", async (c) => {
  const { userId, role } = c.get("auth");
  const body = await json(c.req.raw, CreateInvite);
  await requireFreshAuth(c);
  await enforce(c.env, "invite:create", userId, LIMITS.inviteCreate, { req: c.req.raw, userId });
  if (body.role === "admin" && role !== "owner") throw new ApiError("forbidden", "only the owner can invite admins");
  // Aliases forward to the account e-mail; one on the alias domain would loop back to us.
  if (onAliasDomain(c.env, body.email)) throw new ApiError("bad_request", "the e-mail can't be on the alias domain");
  const exists = await c.env.DB.prepare("SELECT 1 AS x FROM users WHERE email = ?").bind(body.email).first();
  if (exists) throw new ApiError("conflict", "e-mail already registered");
  const code = randomToken(18);
  const ts = now();
  await auditBatch(c.env, [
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
  const { userId, role } = c.get("auth");
  const id = v.parse(sha256Id, c.req.param("id"));
  const inv = await c.env.DB.prepare("SELECT role FROM invites WHERE code_hash = ? AND used_at IS NULL").bind(id).first<{ role: string }>();
  if (!inv) throw new ApiError("not_found", "invite not found");
  // Only the owner creates admins, so only the owner cancels an admin invite.
  if (inv.role === "admin" && role !== "owner") throw new ApiError("forbidden", "only the owner can cancel admin invites");
  const r = await c.env.DB.prepare("DELETE FROM invites WHERE code_hash = ? AND used_at IS NULL AND role = ?").bind(id, inv.role).run();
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

/** Loads the target user and checks the actor may manage them (never yourself, never the owner). */
async function manageable(c: Context<HonoEnv>, target: string, verb: string): Promise<{ role: string }> {
  const { userId, role } = c.get("auth");
  if (target === userId) throw new ApiError("forbidden", `you cannot ${verb} yourself`);
  const t = await c.env.DB.prepare("SELECT role FROM users WHERE id = ?").bind(target).first<{ role: string }>();
  if (!t) throw new ApiError("not_found", "user not found");
  if (t.role === "owner" || (t.role === "admin" && role !== "owner")) throw new ApiError("forbidden", "insufficient role");
  return t;
}

/** Batch guard: manageable() read the role earlier; a promotion committed since then aborts the action. */
const roleUnchanged = (c: Context<HonoEnv>, target: string, role: string) =>
  c.env.DB.prepare("INSERT INTO batch_guard (ok) SELECT 1 WHERE (SELECT role FROM users WHERE id = ?) IS NOT ?").bind(target, role);

admin.put("/users/:id", async (c) => {
  const { userId } = c.get("auth");
  const target = v.parse(uuid, c.req.param("id"));
  const body = await json(c.req.raw, SetDisabled);
  await requireFreshAuth(c);
  const t = await manageable(c, target, "disable");
  const ts = now();
  const db = c.env.DB;
  const event = body.disabled ? "user.disabled" : "user.enabled";
  const log = new AuditLog(c.env, c.req.raw);
  const stmts = [
    roleUnchanged(c, target, t.role),
    db.prepare("UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?").bind(body.disabled ? ts : null, ts, target),
    await log.stmt({ userId, event, detail: { target } }),
    await log.stmt({ userId: target, event, detail: { by: userId } }),
  ];
  if (body.disabled) stmts.push(db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(ts, target));
  try {
    await auditBatch(c.env, stmts);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("forbidden", "insufficient role");
    throw e;
  }
  if (body.disabled) {
    alertUser(c, { userId: target }, "account_disabled");
    disconnectSockets(c, target, { all: true });
  }
  return c.body(null, 204);
});

/** Only the owner changes roles (only the owner can create admins, too). */
admin.put("/users/:id/role", async (c) => {
  const { userId, role } = c.get("auth");
  const target = v.parse(uuid, c.req.param("id"));
  const body = await json(c.req.raw, SetRole);
  await requireFreshAuth(c);
  if (role !== "owner") throw new ApiError("forbidden", "only the owner can change roles");
  const t = await manageable(c, target, "change the role of");
  if (t.role === body.role) return c.body(null, 204);
  const db = c.env.DB;
  const log = new AuditLog(c.env, c.req.raw);
  const [r] = await auditBatch(c.env, [
    db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ? AND role != 'owner'").bind(body.role, now(), target),
    await log.stmt({ userId, event: "admin.role_changed", detail: { target, role: body.role } }),
    await log.stmt({ userId: target, event: "admin.role_changed", detail: { by: userId, role: body.role } }),
  ]);
  if (r!.meta.changes !== 1) throw new ApiError("not_found", "user not found");
  if (body.role === "admin") alertUser(c, { userId: target }, "made_admin");
  return c.body(null, 204);
});

/** Same rules as deleting your own account: refused while the user owns a vault shared with others. */
admin.delete("/users/:id", async (c) => {
  const { userId } = c.get("auth");
  const target = v.parse(uuid, c.req.param("id"));
  await requireFreshAuth(c);
  const t = await manageable(c, target, "delete");
  const owners = await deleteAccount(c.env, c.req.raw, target, { id: userId, guard: roleUnchanged(c, target, t.role) });
  notifyUsers(c, owners, "account-deleted");
  disconnectSockets(c, target, { all: true }, "account-deleted");
  return c.body(null, 204);
});
