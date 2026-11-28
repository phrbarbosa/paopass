import type { AppEnv } from "../env.ts";

export type AuditEvent =
  | "account.created"
  | "login.success"
  | "login.failure"
  | "login.2fa_failure"
  | "2fa.enabled"
  | "recovery.set"
  | "recovery.used"
  | "2fa.disabled"
  | "device.new"
  | "device.revoked"
  | "session.refresh_reuse"
  | "session.logout"
  | "invite.created"
  | "invite.revoked"
  | "user.disabled"
  | "user.enabled";

export function auditStmt(
  env: AppEnv,
  req: Request,
  e: { userId: string | null; event: AuditEvent; deviceId?: string | null; detail?: object },
): D1PreparedStatement {
  const cf = (req as Request & { cf?: { country?: string } }).cf;
  return env.DB.prepare(
    "INSERT INTO audit_log (user_id, at, event, device_id, ip, country, ua, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(
    e.userId,
    Date.now(),
    e.event,
    e.deviceId ?? null,
    req.headers.get("CF-Connecting-IP"),
    cf?.country ?? null,
    (req.headers.get("User-Agent") ?? "").slice(0, 200),
    e.detail ? JSON.stringify(e.detail) : null,
  );
}
