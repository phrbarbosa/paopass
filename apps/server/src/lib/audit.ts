import { auditHash, type AuditRow } from "@paopass/core";
import type { AppEnv } from "../env.ts";

export type AuditEvent =
  | "account.created"
  | "account.deleted"
  | "login.success"
  | "login.failure"
  | "login.2fa_failure"
  | "reauth"
  | "2fa.enabled"
  | "2fa.disabled"
  | "twofa.recovery_code_used"
  | "webauthn.added"
  | "webauthn.removed"
  | "recovery.set"
  | "recovery.used"
  | "password.changed"
  | "device.new"
  | "device.revoked"
  | "session.refresh_reuse"
  | "session.logout"
  | "session.revoked_others"
  | "ratelimit.hit"
  | "vault.created"
  | "vault.deleted"
  | "vault.rotated"
  | "member.added"
  | "member.removed"
  | "send.created"
  | "alias.created"
  | "alias.deleted"
  | "attachment.added"
  | "invite.created"
  | "invite.revoked"
  | "user.disabled"
  | "user.enabled"
  | "admin.role_changed"
  | "admin.user_deleted";

export interface AuditEntry {
  userId: string | null;
  event: AuditEvent;
  deviceId?: string | null;
  detail?: object;
}

const HEAD = "SELECT hash FROM audit_log WHERE user_id IS ? ORDER BY id DESC LIMIT 1";
const INSERT = `INSERT INTO audit_log (user_id, at, event, device_id, ip, country, ua, detail, prev_hash, hash)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
  WHERE COALESCE((SELECT hash FROM audit_log WHERE user_id IS ?1 ORDER BY id DESC LIMIT 1), '') = ?9`;

/**
 * Hash-chained audit inserts for one request (one chain per user, crypto-spec §5.2). Build every
 * entry of a batch through the same instance and run the statements in the order they were
 * built; an insert whose chain head moved concurrently is skipped instead of forking the chain.
 */
export class AuditLog {
  private readonly heads = new Map<string | null, string>();

  constructor(
    private readonly env: AppEnv,
    private readonly req: Request,
  ) {}

  private async head(userId: string | null): Promise<string> {
    const known = this.heads.get(userId);
    if (known !== undefined) return known;
    return (await this.env.DB.prepare(HEAD).bind(userId).first<string | null>("hash")) ?? "";
  }

  async stmt(e: AuditEntry): Promise<D1PreparedStatement> {
    const cf = (this.req as Request & { cf?: { country?: string } }).cf;
    const row: AuditRow = {
      userId: e.userId,
      at: Date.now(),
      event: e.event,
      deviceId: e.deviceId ?? null,
      ip: this.req.headers.get("CF-Connecting-IP"),
      country: cf?.country ?? null,
      ua: (this.req.headers.get("User-Agent") ?? "").slice(0, 200),
      detail: e.detail ? JSON.stringify(e.detail) : null,
    };
    const prev = await this.head(e.userId);
    const hash = auditHash(prev, row);
    this.heads.set(e.userId, hash);
    return this.env.DB.prepare(INSERT).bind(
      row.userId,
      row.at,
      row.event,
      row.deviceId,
      row.ip,
      row.country,
      row.ua,
      row.detail,
      prev,
      hash,
    );
  }
}

export function auditStmt(env: AppEnv, req: Request, e: AuditEntry): Promise<D1PreparedStatement> {
  return new AuditLog(env, req).stmt(e);
}

export async function writeAudit(env: AppEnv, req: Request, ...entries: AuditEntry[]): Promise<void> {
  const log = new AuditLog(env, req);
  const stmts: D1PreparedStatement[] = [];
  for (const e of entries) stmts.push(await log.stmt(e));
  await env.DB.batch(stmts);
}
