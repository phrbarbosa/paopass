import type { AppEnv } from "../env.ts";
import type { LimitResult } from "../do/rate-limiter.ts";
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
  /** Per e-mail across all IPs: high, so a third party can't lock the owner out; backoff does the real work. */
  loginEmail: { limit: 300, windowMs: 15 * MIN },
  secondFactor: { limit: 10, windowMs: 15 * MIN },
  twoFactorManage: { limit: 10, windowMs: 15 * MIN },
  reauth: { limit: 10, windowMs: 15 * MIN },
  registerIp: { limit: 10, windowMs: HOUR },
  recoverAccount: { limit: 5, windowMs: HOUR },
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

/** Counts one hit on `name:subject`; a null subject (unknown client IP) is not limited. */
export async function enforce(env: AppEnv, name: string, subject: string | null, rule: Rule, audit?: LimitAudit): Promise<void> {
  if (subject === null) return;
  const r = await stub(env, `${name}:${subject}`).hit(rule.limit, rule.windowMs, { lockMs: rule.lockMs });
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

export async function enforceBackoff(env: AppEnv, name: string, subject: string | null, audit?: LimitAudit): Promise<void> {
  if (subject === null) return;
  const b = LOGIN_BACKOFF;
  const r = await stub(env, `${name}:${subject}`).backoff(b.freeAttempts, b.baseMs, b.maxMs, b.idleResetMs);
  if (!r.allowed) await refuse(env, name, r, audit);
}

export async function resetLimit(env: AppEnv, name: string, subject: string | null): Promise<void> {
  if (subject !== null) await stub(env, `${name}:${subject}`).reset();
}

/** General per-account ceiling on authenticated routes, on the Workers rate-limit binding (no DO cost). */
export async function enforceAccount(env: AppEnv, userId: string): Promise<void> {
  if (!env.ACCOUNT_LIMITER) return;
  const { success } = await env.ACCOUNT_LIMITER.limit({ key: userId });
  if (!success) throw new ApiError("rate_limited", "too many requests, slow down", { retryAfter: LIMITS.account.windowMs / 1000 });
}
