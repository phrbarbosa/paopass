import { Hono } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { auditBatch, auditStmt } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { MAX_ITEM_CONTENT, SEALED_KEY_MAX, b64u, json, posInt, uuid } from "../lib/schema.ts";
import { now } from "../lib/util.ts";
import { requireVaultRole } from "../lib/vault-access.ts";
import { notifyUsers, notifyVault } from "../lib/notify.ts";
import { deleteItemAttachments } from "./attachments.ts";
import { requireFreshAuth } from "./reauth.ts";

const HISTORY_KEEP = 10;
const MAX_BATCH = 100;

const ItemBody = {
  version: posInt,
  keyVersion: posInt,
  wrappedKey: b64u(200),
  content: b64u(MAX_ITEM_CONTENT),
};
const CreateItems = v.strictObject({
  items: v.pipe(v.array(v.strictObject({ id: uuid, ...ItemBody })), v.minLength(1), v.maxLength(MAX_BATCH)),
});
const UpdateItem = v.strictObject({ expectedRev: posInt, trashed: v.optional(v.boolean()), ...ItemBody });
const CreateVault = v.strictObject({
  id: uuid,
  meta: b64u(4000),
  sealedKey: b64u(SEALED_KEY_MAX),
  manifest: v.optional(v.pipe(v.string(), v.maxLength(64_000))),
});
const UpdateVault = v.strictObject({ expectedRev: posInt, meta: b64u(4000) });

export const vaults = new Hono<HonoEnv>();

/** Create a shared vault owned by the caller. */
vaults.post("/", async (c) => {
  const { userId } = c.get("auth");
  const body = await json(c.req.raw, CreateVault);
  const ts = now();
  const db = c.env.DB;
  try {
    await auditBatch(c.env, [
      db
        .prepare(
          "INSERT INTO vaults (id, owner_id, kind, meta, manifest, manifest_version, created_at, updated_at) VALUES (?, ?, 'shared', ?, ?, ?, ?, ?)",
        )
        .bind(body.id, userId, body.meta, body.manifest ?? null, body.manifest ? 1 : 0, ts, ts),
      db
        .prepare(
          "INSERT INTO vault_members (vault_id, user_id, role, key_version, sealed_key, added_by, created_at) VALUES (?, ?, 'owner', 1, ?, ?, ?)",
        )
        .bind(body.id, userId, body.sealedKey, userId, ts),
      db.prepare("UPDATE users SET account_rev = account_rev + 1 WHERE id = ?").bind(userId),
      await auditStmt(c.env, c.req.raw, { userId, event: "vault.created", detail: { vault: body.id } }),
    ]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e))) throw new ApiError("conflict", "vault id already exists");
    throw e;
  }
  notifyUsers(c, [userId], "vault-created");
  return c.json({ id: body.id, rev: 1 }, 201);
});

vaults.put("/:vid", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  await requireVaultRole(c.env, vid, userId, "manage");
  const body = await json(c.req.raw, UpdateVault);
  const r = await c.env.DB.prepare("UPDATE vaults SET meta = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ? RETURNING rev")
    .bind(body.meta, now(), vid, body.expectedRev)
    .first<{ rev: number }>();
  if (!r) throw new ApiError("conflict", "vault changed, sync and retry");
  notifyVault(c, vid, r.rev);
  return c.json({ rev: r.rev });
});

vaults.delete("/:vid", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const m = await requireVaultRole(c.env, vid, userId, "owner");
  if (m.kind === "personal") throw new ApiError("forbidden", "the personal vault cannot be deleted");
  await requireFreshAuth(c);
  const ts = now();
  const db = c.env.DB;
  await auditBatch(c.env, [
    db.prepare("UPDATE vaults SET deleted_at = ?, updated_at = ? WHERE id = ?").bind(ts, ts, vid),
    db
      .prepare("UPDATE users SET account_rev = account_rev + 1 WHERE id IN (SELECT user_id FROM vault_members WHERE vault_id = ?)")
      .bind(vid),
    await auditStmt(c.env, c.req.raw, { userId, event: "vault.deleted", detail: { vault: vid } }),
  ]);
  notifyVault(c, vid);
  return c.body(null, 204);
});

/** Create up to 100 items (import uses this). Ids are client-generated: they are bound in the AAD. */
vaults.post("/:vid/items", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const m = await requireVaultRole(c.env, vid, userId, "write");
  const body = await json(c.req.raw, CreateItems);
  if (body.items.some((i) => i.keyVersion !== m.keyVersion)) throw new ApiError("conflict", "vault key was rotated, sync and retry");
  const ts = now();
  const db = c.env.DB;
  const stmts = [
    db.prepare("UPDATE vaults SET rev = rev + 1, updated_at = ? WHERE id = ?").bind(ts, vid),
    ...body.items.map((i) =>
      db
        .prepare(
          // Guards: a rotation that committed in between would leave this item under a retired key, and
          // a removal or demotion that committed after the role check above must still apply.
          `INSERT INTO items (id, vault_id, rev, version, key_version, wrapped_key, content, size, created_at, updated_at)
           SELECT ?, ?, (SELECT rev FROM vaults WHERE id = ?), ?, ?, ?, ?, ?, ?, ? WHERE (SELECT key_version FROM vaults WHERE id = ?) = ?
             AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = ? AND user_id = ? AND role IN ('owner', 'manage', 'write'))`,
        )
        .bind(i.id, vid, vid, i.version, i.keyVersion, i.wrappedKey, i.content, i.content.length, ts, ts, vid, i.keyVersion, vid, userId),
    ),
  ];
  let res: D1Result[];
  try {
    res = await db.batch(stmts);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e))) throw new ApiError("conflict", "item id already exists");
    throw e;
  }
  if (res.slice(1).some((r) => r.meta.changes !== 1)) {
    await requireVaultRole(c.env, vid, userId, "write");
    throw new ApiError("conflict", "vault key was rotated, sync and retry");
  }
  const rev = await db.prepare("SELECT rev FROM vaults WHERE id = ?").bind(vid).first<number>("rev");
  notifyVault(c, vid, rev ?? undefined);
  return c.json({ rev, created: body.items.length }, 201);
});

/** Update with optimistic concurrency: `expectedRev` must equal the item's current rev. */
vaults.put("/:vid/items/:iid", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const iid = v.parse(uuid, c.req.param("iid"));
  const m = await requireVaultRole(c.env, vid, userId, "write");
  const body = await json(c.req.raw, UpdateItem);
  if (body.keyVersion !== m.keyVersion) throw new ApiError("conflict", "vault key was rotated, sync and retry");
  const ts = now();
  const db = c.env.DB;
  // Both statements below carry the same optimistic-concurrency and membership condition (written
  // out in full so that no SQL is ever built by interpolation): a removal or demotion that committed
  // after the role check above still applies.
  const res = await db.batch([
    db.prepare("UPDATE vaults SET rev = rev + 1, updated_at = ? WHERE id = ?").bind(ts, vid),
    db
      .prepare(
        `INSERT OR IGNORE INTO item_history (item_id, version, key_version, wrapped_key, content, created_at)
         SELECT id, version, key_version, wrapped_key, content, updated_at FROM items WHERE id = ? AND vault_id = ? AND rev = ? AND deleted_at IS NULL AND version < ? AND (SELECT key_version FROM vaults WHERE id = vault_id) = ?
           AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = items.vault_id AND user_id = ? AND role IN ('owner', 'manage', 'write'))`,
      )
      .bind(iid, vid, body.expectedRev, body.version, body.keyVersion, userId),
    db
      .prepare(
        `UPDATE items SET rev = (SELECT rev FROM vaults WHERE id = ?), version = ?, key_version = ?, wrapped_key = ?, content = ?,
           size = ?, updated_at = ?, trashed_at = CASE WHEN ? IS NULL THEN trashed_at WHEN ? = 1 THEN COALESCE(trashed_at, ?) ELSE NULL END
         WHERE id = ? AND vault_id = ? AND rev = ? AND deleted_at IS NULL AND version < ? AND (SELECT key_version FROM vaults WHERE id = vault_id) = ?
           AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = items.vault_id AND user_id = ? AND role IN ('owner', 'manage', 'write')) RETURNING rev`,
      )
      .bind(
        vid,
        body.version,
        body.keyVersion,
        body.wrappedKey,
        body.content,
        body.content.length,
        ts,
        body.trashed === undefined ? null : 1,
        body.trashed ? 1 : 0,
        ts,
        iid,
        vid,
        body.expectedRev,
        body.version,
        body.keyVersion,
        userId,
      ),
    db
      .prepare(
        `DELETE FROM item_history WHERE item_id = ? AND version NOT IN
           (SELECT version FROM item_history WHERE item_id = ? ORDER BY version DESC LIMIT ?)`,
      )
      .bind(iid, iid, HISTORY_KEEP),
  ]);
  const updated = res[2]!.results[0] as { rev: number } | undefined;
  if (!updated) {
    await requireVaultRole(c.env, vid, userId, "write");
    const cur = await db
      .prepare("SELECT rev, version, deleted_at FROM items WHERE id = ? AND vault_id = ?")
      .bind(iid, vid)
      .first<{ rev: number; version: number; deleted_at: number | null }>();
    if (!cur || cur.deleted_at) throw new ApiError("not_found", "item not found");
    throw new ApiError("conflict", "item changed on another device", { currentRev: cur.rev, currentVersion: cur.version });
  }
  notifyVault(c, vid, updated.rev);
  return c.json({ rev: updated.rev });
});

/** Permanent delete: leaves a tombstone so other devices learn about it on sync. */
vaults.delete("/:vid/items/:iid", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const iid = v.parse(uuid, c.req.param("iid"));
  await requireVaultRole(c.env, vid, userId, "write");
  const expectedRev = v.parse(v.pipe(v.string(), v.transform(Number), posInt), c.req.query("expectedRev"));
  const ts = now();
  const db = c.env.DB;
  const res = await db.batch([
    db.prepare("UPDATE vaults SET rev = rev + 1, updated_at = ? WHERE id = ?").bind(ts, vid),
    db
      .prepare(
        `UPDATE items SET rev = (SELECT rev FROM vaults WHERE id = ?), wrapped_key = NULL, content = NULL, size = 0,
           updated_at = ?, deleted_at = ? WHERE id = ? AND vault_id = ? AND rev = ? AND deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = items.vault_id AND user_id = ? AND role IN ('owner', 'manage', 'write')) RETURNING rev`,
      )
      .bind(vid, ts, ts, iid, vid, expectedRev, userId),
    // Only once the item really became this request's tombstone (not on a conflict, and never for an
    // item of another vault that happens to have this id).
    db
      .prepare(
        "DELETE FROM item_history WHERE item_id = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND vault_id = ? AND deleted_at = ?)",
      )
      .bind(iid, iid, vid, ts),
  ]);
  const deleted = res[1]!.results[0] as { rev: number } | undefined;
  if (!deleted) {
    await requireVaultRole(c.env, vid, userId, "write");
    throw new ApiError("conflict", "item changed or already deleted");
  }
  c.executionCtx.waitUntil(db.batch(deleteItemAttachments(c.env, vid, iid)).catch(() => {}));
  notifyVault(c, vid, deleted.rev);
  return c.json({ rev: deleted.rev });
});

vaults.get("/:vid/items/:iid/history", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const iid = v.parse(uuid, c.req.param("iid"));
  await requireVaultRole(c.env, vid, userId, "read");
  const { results } = await c.env.DB.prepare(
    `SELECT h.version, h.key_version AS keyVersion, h.wrapped_key AS wrappedKey, h.content, h.created_at AS createdAt
     FROM item_history h JOIN items i ON i.id = h.item_id WHERE h.item_id = ? AND i.vault_id = ? ORDER BY h.version DESC`,
  )
    .bind(iid, vid)
    .all();
  return c.json({ history: results });
});
