import type { AppEnv } from "./env.ts";
import { filesBucket } from "./routes/attachments.ts";

const DAY = 24 * 3600 * 1000;

/** Daily housekeeping (cron). Small, bounded statements to stay within the free CPU budget. */
export async function runMaintenance(env: AppEnv): Promise<void> {
  const t = Date.now();
  const db = env.DB;
  await db.batch([
    // Items in the trash for 30+ days become tombstones (other devices learn via sync).
    db
      .prepare(
        `UPDATE items SET wrapped_key = NULL, content = NULL, size = 0, deleted_at = ?1, updated_at = ?1,
         rev = (SELECT rev + 1 FROM vaults WHERE vaults.id = items.vault_id)
       WHERE trashed_at IS NOT NULL AND trashed_at < ?2 AND deleted_at IS NULL`,
      )
      .bind(t, t - 30 * DAY),
    db.prepare(`UPDATE vaults SET rev = rev + 1 WHERE id IN (SELECT vault_id FROM items WHERE deleted_at = ?)`).bind(t),
    db.prepare("DELETE FROM item_history WHERE item_id IN (SELECT id FROM items WHERE deleted_at IS NOT NULL)"),
    db.prepare("DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)").bind(t, t - 7 * DAY),
    db.prepare("DELETE FROM invites WHERE used_at IS NULL AND expires_at < ?").bind(t - 7 * DAY),
    db.prepare("DELETE FROM audit_log WHERE at < ?").bind(t - 365 * DAY),
    db.prepare("DELETE FROM sends WHERE expires_at < ? OR views >= max_views").bind(t),
    db.prepare("DELETE FROM proof_jti WHERE exp < ?").bind(t),
  ]);
  // Attachments of items that were deleted (or purged from the trash): remove from R2.
  const bucket = filesBucket(env);
  const { results } = await db
    .prepare("SELECT a.id, a.vault_id FROM attachments a JOIN items i ON i.id = a.item_id WHERE i.deleted_at IS NOT NULL LIMIT 500")
    .all<{ id: string; vault_id: string }>();
  if (results.length) {
    if (bucket) await bucket.delete(results.map((r) => `v/${r.vault_id}/${r.id}`));
    await db.batch(results.map((r) => db.prepare("DELETE FROM attachments WHERE id = ?").bind(r.id)));
  }
}
