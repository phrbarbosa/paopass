import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";
import { now } from "./util.ts";

const OWNS_SHARED_VAULT = `SELECT 1 FROM vaults v JOIN vault_members m ON m.vault_id = v.id
  WHERE v.owner_id = ?1 AND v.deleted_at IS NULL AND m.user_id != ?1`;

/** An account can go only if no live vault it owns has other members (they would lose access). */
export async function assertDeletable(env: AppEnv, userId: string): Promise<void> {
  const shared = await env.DB.prepare(OWNS_SHARED_VAULT).bind(userId).first();
  if (shared) {
    throw new ApiError("owns_shared_vault", "this account owns a vault shared with others: remove its members or delete it first");
  }
}

/** Owners of shared vaults this user belongs to (they should rotate those vault keys). */
export async function sharedVaultOwners(env: AppEnv, userId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT v.owner_id AS id FROM vault_members m JOIN vaults v ON v.id = m.vault_id WHERE m.user_id = ?1 AND v.owner_id != ?1`,
  )
    .bind(userId)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

/**
 * Every row of the account, as one atomic batch: vaults it owns (with items, history, members and
 * files, whose R2 keys are queued for deletion), its memberships elsewhere, devices, sessions,
 * second factors, aliases, Sends, invites and its own activity log. Files it uploaded to other
 * people's vaults stay (they belong to those vaults) and count against the vault owner's quota.
 * The guard re-checks the shared-vault rule inside the batch, so a concurrent share aborts it.
 */
export function deleteAccountStatements(env: AppEnv, userId: string): D1PreparedStatement[] {
  const db = env.DB;
  const s = (sql: string) => db.prepare(sql).bind(userId);
  return [
    db
      .prepare(
        `INSERT INTO batch_guard (ok) SELECT 1 WHERE EXISTS (SELECT 1 FROM vaults v JOIN vault_members m ON m.vault_id = v.id
           WHERE v.owner_id = ?1 AND v.deleted_at IS NULL AND m.user_id != ?1)`,
      )
      .bind(userId),
    db
      .prepare(
        `INSERT OR IGNORE INTO r2_deletions (key, enqueued_at)
         SELECT 'v/' || vault_id || '/' || id, ?2 FROM attachments WHERE vault_id IN (SELECT id FROM vaults WHERE owner_id = ?1)`,
      )
      .bind(userId, now()),
    s(
      `UPDATE attachments SET user_id = (SELECT owner_id FROM vaults WHERE vaults.id = attachments.vault_id)
       WHERE user_id = ?1 AND vault_id NOT IN (SELECT id FROM vaults WHERE owner_id = ?1)`,
    ),
    s("DELETE FROM attachments WHERE vault_id IN (SELECT id FROM vaults WHERE owner_id = ?1)"),
    s("DELETE FROM item_history WHERE item_id IN (SELECT id FROM items WHERE vault_id IN (SELECT id FROM vaults WHERE owner_id = ?1))"),
    s("DELETE FROM items WHERE vault_id IN (SELECT id FROM vaults WHERE owner_id = ?1)"),
    s(
      `UPDATE vault_members SET added_by = (SELECT owner_id FROM vaults WHERE vaults.id = vault_members.vault_id)
       WHERE added_by = ?1 AND vault_id NOT IN (SELECT id FROM vaults WHERE owner_id = ?1)`,
    ),
    s(
      `UPDATE users SET account_rev = account_rev + 1 WHERE id IN
         (SELECT v.owner_id FROM vault_members m JOIN vaults v ON v.id = m.vault_id WHERE m.user_id = ?1 AND v.owner_id != ?1)`,
    ),
    s("DELETE FROM vault_members WHERE user_id = ?1 OR vault_id IN (SELECT id FROM vaults WHERE owner_id = ?1)"),
    s("DELETE FROM vaults WHERE owner_id = ?1"),
    s("DELETE FROM sessions WHERE user_id = ?1"),
    s("DELETE FROM devices WHERE user_id = ?1"),
    s("DELETE FROM twofa WHERE user_id = ?1"),
    s("DELETE FROM webauthn_credentials WHERE user_id = ?1"),
    s("DELETE FROM aliases WHERE user_id = ?1"),
    s("DELETE FROM sends WHERE user_id = ?1"),
    s("DELETE FROM invites WHERE created_by = ?1 OR used_by = ?1 OR (used_at IS NULL AND email = (SELECT email FROM users WHERE id = ?1))"),
    s("DELETE FROM audit_log WHERE user_id = ?1"),
    s("DELETE FROM users WHERE id = ?1"),
  ];
}

export function isGuardAbort(e: unknown): boolean {
  return /CHECK constraint/i.test(String(e));
}
