import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";

export type VaultRole = "owner" | "manage" | "write" | "read";
const RANK: Record<VaultRole, number> = { read: 1, write: 2, manage: 3, owner: 4 };

export interface Membership {
  role: VaultRole;
  kind: "personal" | "shared";
  keyVersion: number;
}

/** Loads the caller's membership; 404 (not 403) when absent so vault ids don't leak. */
export async function requireVaultRole(env: AppEnv, vaultId: string, userId: string, min: VaultRole): Promise<Membership> {
  const m = await env.DB.prepare(
    `SELECT m.role, v.kind, v.key_version FROM vault_members m JOIN vaults v ON v.id = m.vault_id
     WHERE m.vault_id = ? AND m.user_id = ? AND v.deleted_at IS NULL`,
  )
    .bind(vaultId, userId)
    .first<{ role: VaultRole; kind: "personal" | "shared"; key_version: number }>();
  if (!m) throw new ApiError("not_found", "vault not found");
  if (RANK[m.role] < RANK[min]) throw new ApiError("forbidden", `requires ${min} access`);
  return { role: m.role, kind: m.kind, keyVersion: m.key_version };
}
