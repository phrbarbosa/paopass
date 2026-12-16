import { auditHash, type AuditRow } from "@paopass/core";
import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";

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
  | "pin.set"
  | "pin.removed"
  | "pin.unlock"
  | "pin.failure"
  | "pin.erased"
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
/** The audit_chain_head trigger (migration 0013) aborts the insert when `prev_hash` is not the head. */
const INSERT = `INSERT INTO audit_log (user_id, at, event, device_id, ip, country, ua, detail, prev_hash, hash)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`;
const CHAIN_MOVED = /audit_chain_moved/;
const MAX_ATTEMPTS = 8;

/** Audit statements built so far → what auditBatch needs to rebuild them on a newer chain head. */
const built = new WeakMap<D1PreparedStatement, { env: AppEnv; req: Request; entry: AuditEntry }>();

/**
 * Hash-chained audit inserts for one request (one chain per user, crypto-spec §5.2). Build every
 * entry of a batch through the same instance, in the order the batch runs them, and run the
 * batch with auditBatch(): when another writer moved a chain head meanwhile, the database aborts
 * the batch, and auditBatch rebuilds the audit statements on the new head and retries, so an
 * event is never forked off or silently dropped.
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
    const stmt = this.env.DB.prepare(INSERT).bind(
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
    built.set(stmt, { env: this.env, req: this.req, entry: e });
    return stmt;
  }
}

export function auditStmt(env: AppEnv, req: Request, e: AuditEntry): Promise<D1PreparedStatement> {
  return new AuditLog(env, req).stmt(e);
}

/**
 * env.DB.batch for batches that contain audit statements. If a chain head moved under us, the
 * trigger aborted the whole batch (nothing was applied): the audit statements are rebuilt on the
 * current heads, in batch order, and the batch is retried; the other statements run unchanged.
 */
export async function auditBatch<T = unknown>(env: AppEnv, stmts: D1PreparedStatement[]): Promise<D1Result<T>[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await env.DB.batch<T>(stmts);
    } catch (e) {
      if (!CHAIN_MOVED.test(String(e))) throw e;
      if (attempt >= MAX_ATTEMPTS) throw new ApiError("conflict", "the activity log is busy, try again");
      // Jittered pause so concurrent writers of one chain don't keep colliding.
      await new Promise((r) => setTimeout(r, (crypto.getRandomValues(new Uint8Array(1))[0]! & 15) * attempt));
      let log: AuditLog | undefined;
      const next: D1PreparedStatement[] = [];
      for (const s of stmts) {
        const b = built.get(s);
        if (b) next.push(await (log ??= new AuditLog(b.env, b.req)).stmt(b.entry));
        else next.push(s);
      }
      stmts = next;
    }
  }
}

export async function writeAudit(env: AppEnv, req: Request, ...entries: AuditEntry[]): Promise<void> {
  const log = new AuditLog(env, req);
  const stmts: D1PreparedStatement[] = [];
  for (const e of entries) stmts.push(await log.stmt(e));
  await auditBatch(env, stmts);
}
