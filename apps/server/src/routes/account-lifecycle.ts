/**
 * Changing the master password and deleting the account. Both need a fresh OPAQUE proof.
 *
 * Password change: the client registers a new OPAQUE record for the new password with the SAME
 * Secret Key and re-wraps its unchanged Account Key under the new KEK (crypto-spec §3.7). The
 * server swaps record and wrapped key atomically, only if the wrapped key is still the one the
 * client started from, and signs out every other session.
 */
import { Hono } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { assertDeletable, deleteAccountStatements, isGuardAbort, sharedVaultOwners } from "../lib/account-deletion.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, AuditLog } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { disconnectSockets, notifyUsers } from "../lib/notify.ts";
import { opaqueServer } from "../lib/opaque.ts";
import { b64u, json } from "../lib/schema.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";
import { now } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";

const PasswordStart = v.strictObject({ registrationRequest: b64u(200) });
const PasswordFinish = v.strictObject({
  ticket: b64u(2000),
  registrationRecord: b64u(400),
  wrappedAk: b64u(200),
  previousWrappedAk: b64u(200),
});

interface PasswordTicket {
  uid: string;
  sid: string;
}

export const accountLifecycle = new Hono<HonoEnv>();

accountLifecycle.post("/password/start", async (c) => {
  const { userId, sessionId } = c.get("auth");
  await requireFreshAuth(c);
  const body = await json(c.req.raw, PasswordStart);
  const { o, setup } = await opaqueServer(c.env);
  const { registrationResponse } = o.createRegistrationResponse({
    serverSetup: setup,
    userIdentifier: userId,
    registrationRequest: body.registrationRequest,
  });
  const wrappedAk = await c.env.DB.prepare("SELECT wrapped_ak FROM users WHERE id = ?").bind(userId).first<string>("wrapped_ak");
  const ticket = await sealTicket(c.env, "password-change", { uid: userId, sid: sessionId } satisfies PasswordTicket, 10 * 60_000);
  return c.json({ registrationResponse, ticket, serverIdentifier: c.env.INSTANCE_ORIGIN, wrappedAk });
});

accountLifecycle.post("/password/finish", async (c) => {
  const { userId, sessionId, deviceId } = c.get("auth");
  await requireFreshAuth(c);
  const body = await json(c.req.raw, PasswordFinish);
  const t = await openTicket<PasswordTicket>(c.env, "password-change", body.ticket);
  if (t.uid !== userId || t.sid !== sessionId) throw new ApiError("forbidden", "ticket belongs to another session");
  const db = c.env.DB;
  const ts = now();
  const log = new AuditLog(c.env, c.req.raw);
  try {
    await auditBatch(c.env, [
      db
        .prepare("INSERT INTO batch_guard (ok) SELECT 1 WHERE (SELECT wrapped_ak FROM users WHERE id = ?) IS NOT ?")
        .bind(userId, body.previousWrappedAk),
      db
        .prepare("UPDATE users SET opaque_record = ?, wrapped_ak = ?, updated_at = ? WHERE id = ?")
        .bind(body.registrationRecord, body.wrappedAk, ts, userId),
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL").bind(ts, userId, sessionId),
      // A PIN stands in for the master password: a new password retires every PIN (§5.4).
      db.prepare("DELETE FROM device_pins WHERE user_id = ?").bind(userId),
      await log.stmt({ userId, event: "password.changed", deviceId }),
    ]);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("conflict", "the account keys changed meanwhile; sign in again and retry");
    throw e;
  }
  alertUser(c, { userId }, "password_changed");
  disconnectSockets(c, userId, { all: true, exceptSession: sessionId });
  return c.body(null, 204);
});

/** Deletes the caller's account and everything it owns. Refused while it owns a vault shared with others. */
accountLifecycle.delete("/", async (c) => {
  const { userId, role } = c.get("auth");
  await requireFreshAuth(c);
  if (role === "owner") throw new ApiError("forbidden", "the instance owner's account can't be deleted");
  const owners = await deleteAccount(c.env, c.req.raw, userId);
  notifyUsers(c, owners, "account-deleted");
  disconnectSockets(c, userId, { all: true }, "account-deleted");
  return c.body(null, 204);
});

/**
 * Shared by self-deletion and admin deletion. Leaves one minimal tombstone event in the instance
 * log (no e-mail, no device data). Returns the owners of shared vaults the user belonged to.
 * An admin deletion passes its own batch guard (the target's role is still the one it checked).
 */
export async function deleteAccount(
  env: HonoEnv["Bindings"],
  req: Request,
  userId: string,
  admin?: { id: string; guard: D1PreparedStatement },
): Promise<string[]> {
  await assertDeletable(env, userId);
  const owners = await sharedVaultOwners(env, userId);
  const log = new AuditLog(env, req);
  const actor = admin?.id;
  const stmts = [...(admin ? [admin.guard] : []), ...deleteAccountStatements(env, userId)];
  stmts.push(await log.stmt({ userId: null, event: "account.deleted", detail: { user: userId, ...(actor ? { by: actor } : {}) } }));
  if (actor) stmts.push(await log.stmt({ userId: actor, event: "admin.user_deleted", detail: { target: userId } }));
  try {
    await auditBatch(env, stmts);
  } catch (e) {
    if (!isGuardAbort(e)) throw e;
    if (admin) {
      await assertDeletable(env, userId); // the shared-vault guard fired (throws owns_shared_vault)...
      throw new ApiError("forbidden", "insufficient role"); // ...or the role guard did
    }
    throw new ApiError("owns_shared_vault", "this account owns a vault shared with others");
  }
  return owners;
}
