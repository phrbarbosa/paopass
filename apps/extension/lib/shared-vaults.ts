/**
 * Shared vaults owned by someone else, as the popup's "Shared vaults" view lists them. Until the
 * owner's safety number is confirmed on this device (`VaultInfo.verified`), the core refuses to
 * save into such a vault (`vault_unverified`): its key may be one the server chose.
 */
import type { VaultInfo } from "@paopass/core";

export interface SharedVault {
  id: string;
  name: string;
  verified: boolean;
  /** "read": verifying lets them trust what they read there, not save (they can't). */
  role: VaultInfo["role"];
}

/** Unverified first (they need attention), then by name. Personal and own vaults are left out. */
export function othersSharedVaults(vaults: readonly VaultInfo[], userId: string): SharedVault[] {
  return vaults
    .filter((v) => v.kind === "shared" && v.ownerId !== userId)
    .map((v) => ({ id: v.id, name: v.name, verified: v.verified, role: v.role }))
    .sort((a, b) => Number(a.verified) - Number(b.verified) || a.name.localeCompare(b.name));
}

/** Blocks of five digits, as the web vault shows it (Settings → Account → Safety number). */
export function groupSafetyNumber(fp: string): string {
  return fp.replace(/(\d{5}) ?/g, "$1 ").trim();
}
