/**
 * Tamper evidence for the per-user activity log (crypto-spec §5.2):
 *   hash = b64u(SHA-256(lp("paopass/v1/audit") ‖ lp(prev_hash) ‖ lp(canonical(row))))
 * where prev_hash is the hash of the user's previous row ("" for the first one).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { b64u, concat, lp } from "./bytes.ts";

export interface AuditRow {
  userId: string | null;
  at: number;
  event: string;
  deviceId: string | null;
  ip: string | null;
  country: string | null;
  ua: string | null;
  detail: string | null;
}

export interface ChainedAuditRow extends AuditRow {
  id: number;
  prevHash: string | null;
  hash: string | null;
}

export function auditCanonical(r: AuditRow): string {
  return JSON.stringify([r.userId, r.at, r.event, r.deviceId, r.ip, r.country, r.ua, r.detail]);
}

export function auditHash(prevHash: string, r: AuditRow): string {
  return b64u(sha256(concat(lp("paopass/v1/audit"), lp(prevHash), lp(auditCanonical(r)))));
}

export interface ChainCheck {
  ok: boolean;
  checked: number;
  brokenAt?: number;
}

/**
 * Verifies hashes and links of rows sorted by ascending id. Rows written before chaining existed
 * (no hash) are accepted only before the first hashed row, and that row must then start the
 * chain (prev_hash ""): a hashless row anywhere else is a forgery that would otherwise reset the
 * link check and hide an edit or a deletion next to it. Ids must strictly increase.
 */
export function verifyAuditChain(rows: ChainedAuditRow[]): ChainCheck {
  let checked = 0;
  let prev: ChainedAuditRow | undefined;
  let legacy = false;
  let lastId = -Infinity;
  for (const r of rows) {
    if (!(r.id > lastId)) return { ok: false, checked, brokenAt: r.id };
    lastId = r.id;
    if (r.hash === null) {
      if (prev !== undefined) return { ok: false, checked, brokenAt: r.id };
      legacy = true;
      continue;
    }
    const linked = prev === undefined ? !legacy || r.prevHash === "" : r.prevHash === prev.hash;
    if (!linked || r.prevHash === null || auditHash(r.prevHash, r) !== r.hash) return { ok: false, checked, brokenAt: r.id };
    checked++;
    prev = r;
  }
  return { ok: true, checked };
}
