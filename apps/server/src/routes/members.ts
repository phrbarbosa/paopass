/**
 * Shared-vault membership. Only the vault owner changes membership, and every change carries
 * a new owner-signed manifest (crypto-spec §4.4) whose version must be exactly current + 1.
 * The server cannot verify signatures meaningfully for clients (it could lie), but it stores
 * them so every member can; it does enforce ordering and set consistency.
 */
import { Hono, type Context } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { isGuardAbort } from "../lib/account-deletion.ts";
import { writeAudit } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { notifyUsers, notifyVault } from "../lib/notify.ts";
import { SEALED_KEY_MAX, b64u, json, posInt, uuid } from "../lib/schema.ts";
import { now } from "../lib/util.ts";
import { requireVaultRole } from "../lib/vault-access.ts";

const Role = v.picklist(["write", "read"]);
const Manifest = v.pipe(v.string(), v.maxLength(64_000));

const AddMember = v.strictObject({
  userId: uuid,
  role: Role,
  keyVersion: posInt,
  sealedKey: b64u(SEALED_KEY_MAX),
  manifest: Manifest,
  manifestVersion: posInt,
});
const ChangeRole = v.strictObject({ role: Role, manifest: Manifest, manifestVersion: posInt });
const Rotate = v.strictObject({
  removeUserId: v.optional(uuid),
  /** Vault rev the client based this rotation on: any write since then aborts the rotation. */
  expectedRev: posInt,
  keyVersion: posInt,
  meta: b64u(4000),
  members: v.pipe(v.array(v.strictObject({ userId: uuid, sealedKey: b64u(SEALED_KEY_MAX) })), v.minLength(1), v.maxLength(100)),
  items: v.pipe(v.array(v.strictObject({ id: uuid, wrappedKey: b64u(200) })), v.maxLength(20_000)),
  manifest: Manifest,
  manifestVersion: posInt,
});

export const members = new Hono<HonoEnv>();

async function ownedSharedVault(c: Context<HonoEnv>, vid: string) {
  const { userId } = c.get("auth");
  const m = await requireVaultRole(c.env, vid, userId, "owner");
  if (m.kind !== "shared") throw new ApiError("forbidden", "the personal vault can't be shared; create a shared vault");
  const v = await c.env.DB.prepare("SELECT manifest_version, key_version FROM vaults WHERE id = ?")
    .bind(vid)
    .first<{ manifest_version: number; key_version: number }>();
  return v!;
}

members.post("/:vid/members", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const body = await json(c.req.raw, AddMember);
  const cur = await ownedSharedVault(c, vid);
  if (body.keyVersion !== cur.key_version) throw new ApiError("conflict", "vault key changed, sync and retry");
  if (body.manifestVersion !== cur.manifest_version + 1) throw new ApiError("conflict", "membership changed, sync and retry");
  const target = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND disabled_at IS NULL").bind(body.userId).first();
  if (!target) throw new ApiError("not_found", "user not found");
  const ts = now();
  const db = c.env.DB;
  try {
    const res = await db.batch([
      db
        .prepare(
          "UPDATE vaults SET manifest = ?, manifest_version = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND manifest_version = ?",
        )
        .bind(body.manifest, body.manifestVersion, ts, vid, cur.manifest_version),
      // Guards compare against THIS request's manifest, so a request that lost a race applies nothing.
      db
        .prepare(
          `INSERT INTO vault_members (vault_id, user_id, role, key_version, sealed_key, added_by, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT manifest FROM vaults WHERE id = ?) = ? AND (SELECT key_version FROM vaults WHERE id = ?) = ?`,
        )
        .bind(vid, body.userId, body.role, body.keyVersion, body.sealedKey, userId, ts, vid, body.manifest, vid, body.keyVersion),
      db
        .prepare("UPDATE users SET account_rev = account_rev + 1 WHERE id = ? AND (SELECT manifest FROM vaults WHERE id = ?) = ?")
        .bind(body.userId, vid, body.manifest),
    ]);
    if (res[0]!.meta.changes !== 1 || res[1]!.meta.changes !== 1) throw new ApiError("conflict", "membership changed, sync and retry");
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (/UNIQUE|constraint/i.test(String(e))) throw new ApiError("conflict", "already a member");
    throw e;
  }
  await writeAudit(
    c.env,
    c.req.raw,
    { userId, event: "member.added", detail: { vault: vid, user: body.userId, role: body.role } },
    { userId: body.userId, event: "member.added", detail: { vault: vid, by: userId, role: body.role } },
  );
  notifyVault(c, vid);
  notifyUsers(c, [body.userId], "vault-shared");
  return c.body(null, 204);
});

members.put("/:vid/members/:uid", async (c) => {
  const vid = v.parse(uuid, c.req.param("vid"));
  const uid = v.parse(uuid, c.req.param("uid"));
  const body = await json(c.req.raw, ChangeRole);
  const cur = await ownedSharedVault(c, vid);
  if (uid === c.get("auth").userId) throw new ApiError("forbidden", "the owner's role can't change");
  if (body.manifestVersion !== cur.manifest_version + 1) throw new ApiError("conflict", "membership changed, sync and retry");
  const db = c.env.DB;
  let res: D1Result[];
  try {
    res = await db.batch([
      // Not a (non-owner) member: abort before the new manifest is stored, not after.
      db
        .prepare(
          "INSERT INTO batch_guard (ok) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM vault_members WHERE vault_id = ? AND user_id = ? AND role != 'owner')",
        )
        .bind(vid, uid),
      db
        .prepare(
          "UPDATE vaults SET manifest = ?, manifest_version = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND manifest_version = ?",
        )
        .bind(body.manifest, body.manifestVersion, now(), vid, cur.manifest_version),
      db
        .prepare(
          "UPDATE vault_members SET role = ? WHERE vault_id = ? AND user_id = ? AND role != 'owner' AND (SELECT manifest FROM vaults WHERE id = ?) = ?",
        )
        .bind(body.role, vid, uid, vid, body.manifest),
    ]);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("conflict", "membership changed or user not a member");
    throw e;
  }
  if (res[1]!.meta.changes !== 1 || res[2]!.meta.changes !== 1) throw new ApiError("conflict", "membership changed or user not a member");
  notifyVault(c, vid);
  return c.body(null, 204);
});

/**
 * Key rotation (and member removal). The client sends the new vault key sealed for every
 * remaining member and every item key re-wrapped under it; the server checks that both sets
 * are complete so nobody is silently left with an unreadable vault.
 */
members.post("/:vid/rotate", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const body = await json(c.req.raw, Rotate);
  const cur = await ownedSharedVault(c, vid);
  if (body.keyVersion !== cur.key_version + 1) throw new ApiError("conflict", "vault key changed, sync and retry");
  if (body.manifestVersion !== cur.manifest_version + 1) throw new ApiError("conflict", "membership changed, sync and retry");
  if (body.removeUserId === userId) throw new ApiError("forbidden", "the owner can't remove themselves");
  const db = c.env.DB;
  const [mRes, iRes] = await db.batch([
    db.prepare("SELECT user_id FROM vault_members WHERE vault_id = ?").bind(vid),
    db.prepare("SELECT id FROM items WHERE vault_id = ? AND deleted_at IS NULL").bind(vid),
  ]);
  const currentMembers = new Set((mRes!.results as { user_id: string }[]).map((r) => r.user_id));
  if (body.removeUserId && !currentMembers.has(body.removeUserId)) {
    // A member whose account was deleted is already gone from the table but still in the manifest.
    const exists = await db.prepare("SELECT 1 AS x FROM users WHERE id = ?").bind(body.removeUserId).first();
    if (exists) throw new ApiError("not_found", "not a member");
  }
  const expectedMembers = [...currentMembers].filter((u) => u !== body.removeUserId).sort();
  const gotMembers = body.members.map((m) => m.userId).sort();
  if (expectedMembers.join() !== gotMembers.join()) throw new ApiError("conflict", "member set changed, sync and retry");
  const expectedItems = (iRes!.results as { id: string }[]).map((r) => r.id).sort();
  const gotItems = body.items.map((i) => i.id).sort();
  if (expectedItems.join() !== gotItems.join()) throw new ApiError("conflict", "items changed, sync and retry");

  const ts = now();
  const stmts: D1PreparedStatement[] = [
    // Atomic precondition: if anything in the vault changed since the client's snapshot (an edit
    // with a fresh item key, a new item), abort the whole batch instead of overwriting it.
    db.prepare("INSERT INTO batch_guard (ok) SELECT 1 WHERE (SELECT rev FROM vaults WHERE id = ?) != ?").bind(vid, body.expectedRev),
    db
      .prepare(
        `UPDATE vaults SET key_version = ?, meta = ?, manifest = ?, manifest_version = ?, rev = rev + 1, updated_at = ?
         WHERE id = ? AND key_version = ? AND manifest_version = ?`,
      )
      .bind(body.keyVersion, body.meta, body.manifest, body.manifestVersion, ts, vid, cur.key_version, cur.manifest_version),
  ];
  // Every dependent statement is guarded by this request's freshly encrypted meta (unique random
  // nonce): if another rotation won the race, none of these apply.
  if (body.removeUserId) {
    stmts.push(
      db
        .prepare(`DELETE FROM vault_members WHERE vault_id = ? AND user_id = ? AND (SELECT meta FROM vaults WHERE id = ?) = ?`)
        .bind(vid, body.removeUserId, vid, body.meta),
      db
        .prepare(`UPDATE users SET account_rev = account_rev + 1 WHERE id = ? AND (SELECT meta FROM vaults WHERE id = ?) = ?`)
        .bind(body.removeUserId, vid, body.meta),
    );
  }
  for (const m of body.members) {
    stmts.push(
      db
        .prepare(
          `UPDATE vault_members SET sealed_key = ?, key_version = ? WHERE vault_id = ? AND user_id = ? AND (SELECT meta FROM vaults WHERE id = ?) = ?`,
        )
        .bind(m.sealedKey, body.keyVersion, vid, m.userId, vid, body.meta),
    );
  }
  for (const it of body.items) {
    stmts.push(
      db
        .prepare(
          `UPDATE items SET wrapped_key = ?, key_version = ?, rev = (SELECT rev FROM vaults WHERE id = ?), updated_at = ? WHERE id = ? AND vault_id = ? AND (SELECT meta FROM vaults WHERE id = ?) = ?`,
        )
        .bind(it.wrappedKey, body.keyVersion, vid, ts, it.id, vid, vid, body.meta),
    );
  }
  // Old versions were wrapped under the retired key; a removed member may have kept it.
  stmts.push(
    db
      .prepare(
        `DELETE FROM item_history WHERE item_id IN (SELECT id FROM items WHERE vault_id = ?) AND (SELECT meta FROM vaults WHERE id = ?) = ?`,
      )
      .bind(vid, vid, body.meta),
  );
  let res: D1Result[];
  try {
    res = await db.batch(stmts);
  } catch (e) {
    if (/CHECK constraint/i.test(String(e))) throw new ApiError("conflict", "vault changed during rotation, sync and retry");
    throw e;
  }
  if (res[1]!.meta.changes !== 1) throw new ApiError("conflict", "vault changed, sync and retry");
  const removed = body.removeUserId;
  await writeAudit(
    c.env,
    c.req.raw,
    { userId, event: "vault.rotated", detail: { vault: vid, keyVersion: body.keyVersion } },
    ...(removed
      ? [
          { userId, event: "member.removed" as const, detail: { vault: vid, user: removed } },
          { userId: removed, event: "member.removed" as const, detail: { vault: vid, by: userId } },
        ]
      : []),
  );
  notifyVault(c, vid);
  if (removed) notifyUsers(c, [removed], "vault-removed");
  return c.body(null, 204);
});
