import type { AppEnv } from "../env.ts";
import type { FailureResult, LimitResult } from "../do/rate-limiter.ts";
import { writeAudit } from "./audit.ts";
import { ApiError } from "./errors.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;

export interface Rule {
  limit: number;
  windowMs: number;
  lockMs?: number;
}

export const LIMITS = {
  loginIp: { limit: 30, windowMs: 15 * MIN },
  /**
   * Failed login finishes per account across all IPs. Only failures count (a refused or abandoned
   * login/start costs nothing), it is high, and (e-mail, IP) pairs that signed in recently are
   * exempt, so a third party can't lock the owner out; the per-pair backoff does the real work.
   */
  loginFailures: { limit: 300, windowMs: 15 * MIN },
  secondFactor: { limit: 10, windowMs: 15 * MIN },
  twoFactorManage: { limit: 10, windowMs: 15 * MIN },
  reauth: { limit: 10, windowMs: 15 * MIN },
  registerIp: { limit: 10, windowMs: HOUR },
  /** Wrong recovery keys per e-mail (only failures count; trusted pairs exempt). */
  recoverFailures: { limit: 20, windowMs: HOUR },
  refresh: { limit: 120, windowMs: HOUR },
  aliasCreate: { limit: 30, windowMs: HOUR },
  sendCreate: { limit: 30, windowMs: HOUR },
  inviteCreate: { limit: 20, windowMs: HOUR },
  realtimeTicket: { limit: 60, windowMs: 10 * MIN },
  sendIp: { limit: 60, windowMs: 10 * MIN },
  /** Wrong-key/password opens of one Send, from anywhere; then the Send is locked for an hour. */
  sendId: { limit: 10, windowMs: HOUR, lockMs: HOUR },
  account: { limit: 600, windowMs: MIN },
} as const satisfies Record<string, Rule>;

/** Exponential delay per (e-mail, IP/64) after a few unanswered login attempts; cleared on success. */
export const LOGIN_BACKOFF = { freeAttempts: 5, baseMs: 2_000, maxMs: 15 * MIN, idleResetMs: HOUR } as const;
/** An (e-mail, IP/64) pair that signed in is exempt from the per-account ceilings for this long. */
export const LOGIN_TRUST_MS = 30 * 24 * HOUR;

function stub(env: AppEnv, key: string) {
  const ns = env.RATE_LIMITER;
  return ns.get(ns.idFromName(key));
}

function expandIpv6(ip: string): string[] | null {
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array<string>(Math.max(fill, 0)).fill("0"), ...tail];
  return groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups : null;
}

/**
 * Rate-limit identity of the client: the IPv4 address, or the /64 prefix of an IPv6 address
 * (one subscriber usually holds a whole /64). Null when unknown, so no shared "unknown" bucket exists.
 */
export function ipKey(req: Request): string | null {
  const ip = (req.headers.get("CF-Connecting-IP") ?? "").trim().toLowerCase();
  if (!ip) return null;
  if (!ip.includes(":")) return isIpv4(ip) ? ip : null;
  if (ip.startsWith("::ffff:") && isIpv4(ip.slice(7))) return ip.slice(7);
  const prefix = expandIpv6(ip)?.slice(0, 4);
  return prefix ? `${prefix.map((g) => parseInt(g, 16).toString(16)).join(":")}::/64` : null;
}

function isIpv4(s: string): boolean {
  const parts = s.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

export interface LimitAudit {
  req: Request;
  userId: string | null;
}

async function refuse(env: AppEnv, name: string, r: LimitResult, audit: LimitAudit | undefined): Promise<never> {
  if (r.first && audit) {
    await writeAudit(env, audit.req, { userId: audit.userId, event: "ratelimit.hit", detail: { limit: name } }).catch(() => {});
  }
  throw new ApiError("rate_limited", "too many attempts, try again later", { retryAfter: r.retryAfterS });
}

/**
 * Counts one hit on `name:subject`; a null subject (unknown client IP) is not limited. With
 * `jti`, a one-time value already recorded on this key (consumeOnceAt) is refused as replayed.
 */
export async function enforce(
  env: AppEnv,
  name: string,
  subject: string | null,
  rule: Rule,
  audit?: LimitAudit,
  jti?: string,
): Promise<void> {
  if (subject === null) return;
  const r = await stub(env, `${name}:${subject}`).hit(rule.limit, rule.windowMs, { lockMs: rule.lockMs, jti });
  if (r.replayed) throw new ApiError("unauthorized", "invalid or expired ticket");
  if (!r.allowed) await refuse(env, name, r, audit);
}

/** Like enforce, but only failures count: a locked key refuses even a correct attempt (no oracle). */
export async function enforceFailures(
  env: AppEnv,
  name: string,
  subject: string,
  rule: Rule,
  failed: boolean,
  audit?: LimitAudit,
): Promise<void> {
  const r = await stub(env, `${name}:${subject}`).hit(rule.limit, rule.windowMs, { lockMs: rule.lockMs, count: failed });
  if (!r.allowed) await refuse(env, name, r, audit);
}

/** Login backoff per (e-mail, IP/64); says whether the pair is trusted (signed in recently). */
export async function enforceBackoff(env: AppEnv, name: string, subject: string | null, audit?: LimitAudit): Promise<{ trusted: boolean }> {
  if (subject === null) return { trusted: false };
  const b = LOGIN_BACKOFF;
  const r = await stub(env, `${name}:${subject}`).backoff(b.freeAttempts, b.baseMs, b.maxMs, b.idleResetMs);
  if (!r.allowed) await refuse(env, name, r, audit);
  return { trusted: r.trusted };
}

/** Successful sign-in: clears the pair's backoff and trusts it for LOGIN_TRUST_MS. */
export async function trustPair(env: AppEnv, name: string, subject: string | null): Promise<void> {
  if (subject !== null) await stub(env, `${name}:${subject}`).trust(Date.now() + LOGIN_TRUST_MS);
}

export async function isTrustedPair(env: AppEnv, name: string, subject: string | null): Promise<boolean> {
  return subject !== null && (await stub(env, `${name}:${subject}`).trusted());
}

/**
 * Spends a login ticket (by hash) and applies the per-account failure ceiling, in one call to
 * the account's limiter. A replayed ticket is refused like an expired one.
 */
export async function beginLogin(
  env: AppEnv,
  userId: string,
  jti: string,
  exp: number,
  trusted: boolean,
  audit: LimitAudit,
): Promise<void> {
  const rule = LIMITS.loginFailures;
  const r = await stub(env, `login:user:${userId}`).loginAttempt(jti, exp, rule.limit, rule.windowMs, trusted);
  if (r.replayed) throw new ApiError("unauthorized", "invalid or expired ticket");
  if (!r.allowed) await refuse(env, "login:user", r, audit);
}

/** Counts a failed login; only the first failure of a window gets its own activity row. */
export function loginFailed(env: AppEnv, userId: string): Promise<FailureResult> {
  return stub(env, `login:user:${userId}`).loginFailure(LIMITS.loginFailures.windowMs);
}

/** Records a one-time value under `name:subject` until `exp`; false if it was used before. */
export function consumeOnceAt(env: AppEnv, name: string, subject: string, jti: string, exp: number): Promise<boolean> {
  return stub(env, `${name}:${subject}`).consume(jti, exp);
}

/** General per-account ceiling on authenticated routes, on the Workers rate-limit binding (no DO cost). */
export async function enforceAccount(env: AppEnv, userId: string): Promise<void> {
  if (!env.ACCOUNT_LIMITER) return;
  const { success } = await env.ACCOUNT_LIMITER.limit({ key: userId });
  if (!success) throw new ApiError("rate_limited", "too many requests, slow down", { retryAfter: LIMITS.account.windowMs / 1000 });
}
