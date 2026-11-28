import type { AppEnv } from "../env.ts";
import type { RateLimiter } from "../do/rate-limiter.ts";
import { ApiError } from "./errors.ts";

export const LIMITS = {
  loginIp: { limit: 30, windowMs: 15 * 60_000 },
  loginAccount: { limit: 10, windowMs: 15 * 60_000 },
  registerIp: { limit: 10, windowMs: 60 * 60_000 },
  refresh: { limit: 120, windowMs: 60 * 60_000 },
} as const;

function stub(env: AppEnv, key: string) {
  const ns = env.RATE_LIMITER as unknown as DurableObjectNamespace<RateLimiter>;
  return ns.get(ns.idFromName(key));
}

export async function enforce(env: AppEnv, key: string, rule: { limit: number; windowMs: number }): Promise<void> {
  const r = await stub(env, key).hit(rule.limit, rule.windowMs);
  if (!r.allowed) throw new ApiError("rate_limited", "too many attempts, try again later", { retryAfter: r.retryAfterS });
}

export async function resetLimit(env: AppEnv, key: string): Promise<void> {
  await stub(env, key).reset();
}
