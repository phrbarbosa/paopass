import type { AppEnv } from "./env.ts";
import { openAtRest, sealAtRest } from "./lib/tokens.ts";
import { filesBucket } from "./routes/attachments.ts";

const DAY = 24 * 3600 * 1000;
export const TRASH_DAYS = 30;
export const DELETED_VAULT_DAYS = 30;
export const TOMBSTONE_DAYS = 90;
const R2_BATCH = 500;
const R2_ORPHAN_GRACE_MS = 3600_000;
const TOTP_RESEAL_BATCH = 200;

type Step = (env: AppEnv, t: number) => Promise<void>;

/** Daily housekeeping (cron). Small, bounded steps; one failing step doesn't stop the others. */
export async function runMaintenance(env: AppEnv): Promise<void> {
  const t = Date.now();
  const steps: [string, Step][] = [
    ["housekeeping", housekeeping],
    ["deleted-item attachments", queueDeletedItemAttachments],
    ["deleted vaults", purgeDeletedVaults],
    ["tombstones", purgeTombstones],
    ["r2 deletion queue", drainR2Deletions],
    ["r2 reconciliation", (e) => reconcileR2(e)],
    [
      "totp re-seal",
      async (e) => {
        await resealTotpSeeds(e);
      },
    ],
  ];
  for (const [name, step] of steps) {
    try {
      await step(env, t);
    } catch (e) {
      console.error("maintenance step failed", name, e instanceof Error ? e.message : "unknown error");
    }
  }
}

async function housekeeping(env: AppEnv, t: number): Promise<void> {
  const db = env.DB;
  await db.batch([
    // Items in the trash for 30+ days become tombstones (other devices learn via sync).
    db
      .prepare(
        `UPDATE items SET wrapped_key = NULL, content = NULL, size = 0, deleted_at = ?1, updated_at = ?1,
         rev = (SELECT rev + 1 FROM vaults WHERE vaults.id = items.vault_id)
       WHERE trashed_at IS NOT NULL AND trashed_at < ?2 AND deleted_at IS NULL`,
      )
      .bind(t, t - TRASH_DAYS * DAY),
    db.prepare(`UPDATE vaults SET rev = rev + 1 WHERE id IN (SELECT vault_id FROM items WHERE deleted_at = ?)`).bind(t),
    db.prepare("DELETE FROM item_history WHERE item_id IN (SELECT id FROM items WHERE deleted_at IS NOT NULL)"),
    db.prepare("DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)").bind(t, t - 7 * DAY),
    db.prepare("DELETE FROM invites WHERE used_at IS NULL AND expires_at < ?").bind(t - 7 * DAY),
    db.prepare("DELETE FROM audit_log WHERE at < ?").bind(t - 365 * DAY),
    db.prepare("DELETE FROM sends WHERE expires_at < ? OR views >= max_views").bind(t),
    db.prepare("DELETE FROM proof_jti WHERE exp < ?").bind(t),
  ]);
}

/** Attachments of deleted (or trash-purged) items: queue their objects, drop the rows. */
async function queueDeletedItemAttachments(env: AppEnv, t: number): Promise<void> {
  const db = env.DB;
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO r2_deletions (key, enqueued_at)
         SELECT 'v/' || a.vault_id || '/' || a.id, ? FROM attachments a JOIN items i ON i.id = a.item_id WHERE i.deleted_at IS NOT NULL`,
      )
      .bind(t),
    db.prepare("DELETE FROM attachments WHERE item_id IN (SELECT id FROM items WHERE deleted_at IS NOT NULL)"),
  ]);
}

/** Vaults deleted 30+ days ago go for good, with their items, members and files. */
async function purgeDeletedVaults(env: AppEnv, t: number): Promise<void> {
  const db = env.DB;
  const before = t - DELETED_VAULT_DAYS * DAY;
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO r2_deletions (key, enqueued_at)
         SELECT 'v/' || vault_id || '/' || id, ?2 FROM attachments
         WHERE vault_id IN (SELECT id FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?1)`,
      )
      .bind(before, t),
    db
      .prepare("DELETE FROM attachments WHERE vault_id IN (SELECT id FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?)")
      .bind(before),
    db
      .prepare(
        `DELETE FROM item_history WHERE item_id IN
           (SELECT id FROM items WHERE vault_id IN (SELECT id FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?))`,
      )
      .bind(before),
    db.prepare("DELETE FROM items WHERE vault_id IN (SELECT id FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?)").bind(before),
    db
      .prepare("DELETE FROM vault_members WHERE vault_id IN (SELECT id FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?)")
      .bind(before),
    db.prepare("DELETE FROM vaults WHERE deleted_at IS NOT NULL AND deleted_at < ?").bind(before),
  ]);
}

/**
 * Tombstones older than 90 days are dropped. The vault remembers the newest purged rev so a
 * device that last synced before it is told to resync instead of keeping a deleted item.
 */
async function purgeTombstones(env: AppEnv, t: number): Promise<void> {
  const db = env.DB;
  const horizon = t - TOMBSTONE_DAYS * DAY;
  await db.batch([
    db
      .prepare(
        `UPDATE vaults SET purged_rev = MAX(purged_rev,
           (SELECT MAX(rev) FROM items WHERE items.vault_id = vaults.id AND deleted_at IS NOT NULL AND deleted_at < ?1))
         WHERE id IN (SELECT vault_id FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?1)`,
      )
      .bind(horizon),
    db.prepare("DELETE FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?").bind(horizon),
  ]);
}

async function drainR2Deletions(env: AppEnv): Promise<void> {
  const db = env.DB;
  const { results } = await db.prepare("SELECT key FROM r2_deletions ORDER BY enqueued_at LIMIT ?").bind(R2_BATCH).all<{ key: string }>();
  if (!results.length) return;
  const keys = results.map((r) => r.key);
  const bucket = filesBucket(env);
  if (bucket) await bucket.delete(keys);
  await db.prepare("DELETE FROM r2_deletions WHERE key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys)).run();
}

/**
 * Objects in R2 with no attachment row (an interrupted upload, a lost queue entry) are deleted,
 * walking the bucket a page per run with a cursor kept in D1. Fresh objects get a grace period.
 */
export async function reconcileR2(env: AppEnv, graceMs = R2_ORPHAN_GRACE_MS): Promise<void> {
  const bucket = filesBucket(env);
  if (!bucket) return;
  const db = env.DB;
  const cursor = await db.prepare("SELECT v FROM maintenance_state WHERE k = 'r2_cursor'").first<string>("v");
  const page = await bucket.list({ prefix: "v/", limit: R2_BATCH, ...(cursor ? { cursor } : {}) });
  const ids = page.objects.map((o) => o.key.split("/")[2] ?? "");
  const { results } = await db
    .prepare("SELECT id FROM attachments WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids))
    .all<{ id: string }>();
  const known = new Set(results.map((r) => r.id));
  const cutoff = Date.now() - graceMs;
  const orphans = page.objects.filter((o, i) => !known.has(ids[i]!) && o.uploaded.getTime() <= cutoff).map((o) => o.key);
  if (orphans.length) await bucket.delete(orphans);
  await (page.truncated
    ? db
        .prepare("INSERT INTO maintenance_state (k, v) VALUES ('r2_cursor', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
        .bind(page.cursor)
        .run()
    : db.prepare("DELETE FROM maintenance_state WHERE k = 'r2_cursor'").run());
}

/**
 * During a TOKEN_KEY rotation, re-seals TOTP seeds still sealed under TOKEN_KEY_PREVIOUS (a seed
 * is otherwise re-sealed only when its owner next uses a code), walking the table a bounded page
 * per run with a cursor in D1: reads, plus one write per stale seed and one for the cursor. Only
 * runs while TOKEN_KEY_PREVIOUS is set; it can go once a pass that started after the rotation has
 * logged "pass complete" (docs/security/key-management.md).
 */
export async function resealTotpSeeds(
  env: AppEnv,
  batch = TOTP_RESEAL_BATCH,
): Promise<{ resealed: number; unreadable: number; done: boolean }> {
  const out = { resealed: 0, unreadable: 0, done: false };
  if (!env.TOKEN_KEY_PREVIOUS?.trim()) return out;
  const db = env.DB;
  const cursor = (await db.prepare("SELECT v FROM maintenance_state WHERE k = 'totp_reseal_cursor'").first<string>("v")) ?? "";
  const { results } = await db
    .prepare("SELECT user_id, totp_secret FROM twofa WHERE user_id > ? ORDER BY user_id LIMIT ?")
    .bind(cursor, batch)
    .all<{ user_id: string; totp_secret: string }>();
  const updates: D1PreparedStatement[] = [];
  for (const r of results) {
    try {
      const opened = await openAtRest(env, "totp", r.totp_secret);
      if (!opened.stale) continue;
      const box = await sealAtRest(env, "totp", opened.data);
      updates.push(
        db.prepare("UPDATE twofa SET totp_secret = ? WHERE user_id = ? AND totp_secret = ?").bind(box, r.user_id, r.totp_secret),
      );
    } catch {
      out.unreadable++;
    }
  }
  out.resealed = updates.length;
  out.done = results.length < batch;
  const last = results[results.length - 1]?.user_id;
  updates.push(
    out.done || !last
      ? db.prepare("DELETE FROM maintenance_state WHERE k = 'totp_reseal_cursor'")
      : db
          .prepare("INSERT INTO maintenance_state (k, v) VALUES ('totp_reseal_cursor', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
          .bind(last),
  );
  await db.batch(updates);
  if (out.resealed || out.unreadable || out.done) {
    console.warn(
      `totp re-seal: ${out.resealed} re-sealed, ${out.unreadable} unreadable with either key${out.done ? "; pass complete" : ""}`,
    );
  }
  return out;
}
