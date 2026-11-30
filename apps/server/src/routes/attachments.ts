import { Hono } from "hono";
import * as v from "valibot";
import type { AppEnv, HonoEnv } from "../env.ts";
import { writeAudit } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { uuid } from "../lib/schema.ts";
import { now } from "../lib/util.ts";
import { requireVaultRole } from "../lib/vault-access.ts";

/** Upper bound per file: the Workers request body limit on the free plan is 100 MB. */
const MAX_FILE = 95 * 1024 * 1024;

export function filesBucket(env: AppEnv): R2Bucket | null {
  return (env as unknown as { FILES?: R2Bucket }).FILES ?? null;
}
const keyOf = (vaultId: string, aid: string) => `v/${vaultId}/${aid}`;

/** The R2 key is queued for deletion (drained by the cron) in the same batch that drops the rows. */
export function deleteItemAttachments(env: AppEnv, vaultId: string, itemId: string): D1PreparedStatement[] {
  return [
    env.DB.prepare(
      `INSERT OR IGNORE INTO r2_deletions (key, enqueued_at)
       SELECT 'v/' || vault_id || '/' || id, ? FROM attachments WHERE item_id = ? AND vault_id = ?`,
    ).bind(now(), itemId, vaultId),
    env.DB.prepare("DELETE FROM attachments WHERE item_id = ? AND vault_id = ?").bind(itemId, vaultId),
  ];
}

export const attachments = new Hono<HonoEnv>();

// Scoped to the attachment paths: this sub-app is mounted on /vaults next to the vault routes, and
// an unscoped middleware would apply to every one of them.
attachments.use("/:vid/attachments/*", async (c, next) => {
  if (!filesBucket(c.env)) throw new ApiError("forbidden", "attachments are not enabled on this server (no R2 bucket)");
  await next();
});

attachments.put("/:vid/attachments/:aid", async (c) => {
  const { userId } = c.get("auth");
  const vid = v.parse(uuid, c.req.param("vid"));
  const aid = v.parse(uuid, c.req.param("aid"));
  const itemId = v.parse(uuid, c.req.header("X-Item-Id"));
  await requireVaultRole(c.env, vid, userId, "write");
  const size = Number(c.req.header("Content-Length"));
  if (!Number.isSafeInteger(size) || size <= 0) throw new ApiError("bad_request", "Content-Length required");
  if (size > MAX_FILE) throw new ApiError("payload_too_large", "file too large");
  const quota = Number(c.env.ATTACHMENT_QUOTA_MB ?? 1024) * 1024 * 1024;
  const used =
    (await c.env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM attachments WHERE user_id = ?").bind(userId).first<number>("n")) ?? 0;
  if (used + size > quota) throw new ApiError("forbidden", "attachment quota exceeded");
  const item = await c.env.DB.prepare("SELECT 1 AS x FROM items WHERE id = ? AND vault_id = ? AND deleted_at IS NULL")
    .bind(itemId, vid)
    .first();
  if (!item) throw new ApiError("not_found", "item not found");
  // The row reserves the space before the upload. The quota is checked again inside the insert, so
  // parallel uploads that all passed the check above can't overshoot it together.
  const ins = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO attachments (id, vault_id, item_id, user_id, size, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COALESCE(SUM(size), 0) FROM attachments WHERE user_id = ?4) + ?5 <= ?7
       AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = ?2 AND user_id = ?4 AND role IN ('owner', 'manage', 'write'))`,
  )
    .bind(aid, vid, itemId, userId, size, now(), quota)
    .run();
  if (ins.meta.changes !== 1) {
    // Write access may have been revoked since the check above.
    await requireVaultRole(c.env, vid, userId, "write");
    const taken = await c.env.DB.prepare("SELECT 1 AS x FROM attachments WHERE id = ?").bind(aid).first();
    throw taken ? new ApiError("conflict", "attachment id already used") : new ApiError("forbidden", "attachment quota exceeded");
  }
  try {
    // Stream straight to R2; the Worker never buffers the file.
    await filesBucket(c.env)!.put(keyOf(vid, aid), c.req.raw.body, { customMetadata: { itemId } });
  } catch (e) {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT OR IGNORE INTO r2_deletions (key, enqueued_at) VALUES (?, ?)").bind(keyOf(vid, aid), now()),
      c.env.DB.prepare("DELETE FROM attachments WHERE id = ?").bind(aid),
    ]);
    throw e;
  }
  await writeAudit(c.env, c.req.raw, { userId, event: "attachment.added", detail: { vault: vid, size } });
  return c.json({ id: aid, size }, 201);
});

/** Page size of the attachment listing. */
const LIST_PAGE = 1000;

/**
 * The stored (encrypted) size of each attachment of a vault, and the item it was uploaded for, for
 * any member. Item payloads, which any writer of a shared vault chooses, claim a size too: clients
 * budget an export from these sizes instead, and know which referenced files were never uploaded.
 * `item` (added later; absent from older servers) tells an export which of several items that
 * reference one attachment id holds the file. Paged by id (`after`).
 */
attachments.get("/:vid/attachments", async (c) => {
  const vid = v.parse(uuid, c.req.param("vid"));
  await requireVaultRole(c.env, vid, c.get("auth").userId, "read");
  const after = c.req.query("after");
  const from = after === undefined ? "" : v.parse(uuid, after);
  const rows = await c.env.DB.prepare("SELECT id, size, item_id FROM attachments WHERE vault_id = ? AND id > ? ORDER BY id LIMIT ?")
    .bind(vid, from, LIST_PAGE + 1)
    .all<{ id: string; size: number; item_id: string }>();
  const list = rows.results.slice(0, LIST_PAGE);
  return c.json({
    attachments: list.map((r) => ({ id: r.id, size: r.size, item: r.item_id })),
    more: rows.results.length > LIST_PAGE,
  });
});

attachments.get("/:vid/attachments/:aid", async (c) => {
  const vid = v.parse(uuid, c.req.param("vid"));
  const aid = v.parse(uuid, c.req.param("aid"));
  await requireVaultRole(c.env, vid, c.get("auth").userId, "read");
  // The database row is the source of truth: a deleted attachment's object waits in the R2
  // deletion queue until the cron removes it and must not be served meanwhile.
  const row = await c.env.DB.prepare("SELECT 1 AS x FROM attachments WHERE id = ? AND vault_id = ?").bind(aid, vid).first("x");
  if (!row) throw new ApiError("not_found", "attachment not found");
  const obj = await filesBucket(c.env)!.get(keyOf(vid, aid));
  if (!obj) throw new ApiError("not_found", "attachment not found");
  return new Response(obj.body, {
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(obj.size), "Cache-Control": "no-store" },
  });
});

attachments.delete("/:vid/attachments/:aid", async (c) => {
  const vid = v.parse(uuid, c.req.param("vid"));
  const aid = v.parse(uuid, c.req.param("aid"));
  const { userId } = c.get("auth");
  await requireVaultRole(c.env, vid, userId, "write");
  const db = c.env.DB;
  // Membership is re-checked inside the batch: a member removed mid-request deletes nothing.
  const [, r] = await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO r2_deletions (key, enqueued_at) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM attachments WHERE id = ? AND vault_id = ?) AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = ? AND user_id = ? AND role IN ('owner', 'manage', 'write'))",
      )
      .bind(keyOf(vid, aid), now(), aid, vid, vid, userId),
    db
      .prepare(
        "DELETE FROM attachments WHERE id = ? AND vault_id = ? AND EXISTS (SELECT 1 FROM vault_members WHERE vault_id = ? AND user_id = ? AND role IN ('owner', 'manage', 'write'))",
      )
      .bind(aid, vid, vid, userId),
  ]);
  if (r!.meta.changes !== 1) throw new ApiError("not_found", "attachment not found");
  return c.body(null, 204);
});
