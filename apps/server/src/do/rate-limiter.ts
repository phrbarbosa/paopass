import { DurableObject } from "cloudflare:workers";

interface Bucket {
  count: number;
  windowStart: number;
  lockedUntil: number;
  reported: boolean;
}

interface Backoff {
  attempts: number;
  last: number;
  reported: boolean;
}

export interface LimitResult {
  allowed: boolean;
  retryAfterS: number;
  /** True on the first refusal of a window, so callers can log it once instead of on every hit. */
  first: boolean;
}

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

/**
 * One Durable Object per key (e.g. "login:ip:203.0.113.7"). Two shapes:
 *  - hit(): fixed-window counter, optionally locking the key for lockMs once the limit is passed;
 *  - backoff(): exponential delay after a number of free attempts, cleared by reset() on success.
 */
export class RateLimiter extends DurableObject {
  async hit(limit: number, windowMs: number, opts: { lockMs?: number; count?: boolean } = {}): Promise<LimitResult> {
    const t = Date.now();
    let b = (await this.ctx.storage.get<Bucket>("b")) ?? { count: 0, windowStart: t, lockedUntil: 0, reported: false };
    if (b.lockedUntil <= t && t - b.windowStart >= windowMs) b = { count: 0, windowStart: t, lockedUntil: 0, reported: false };
    let res: LimitResult;
    if (b.lockedUntil > t) {
      res = { allowed: false, retryAfterS: seconds(b.lockedUntil - t), first: !b.reported };
    } else {
      if (opts.count !== false) b.count++;
      const allowed = b.count <= limit;
      if (!allowed && opts.lockMs) b.lockedUntil = t + opts.lockMs;
      const until = b.lockedUntil > t ? b.lockedUntil : b.windowStart + windowMs;
      res = { allowed, retryAfterS: allowed ? 0 : seconds(until - t), first: !allowed && !b.reported };
    }
    if (!res.allowed) b.reported = true;
    await this.ctx.storage.put("b", b);
    await this.ctx.storage.setAlarm(Math.max(b.windowStart + windowMs, b.lockedUntil));
    return res;
  }

  async backoff(freeAttempts: number, baseMs: number, maxMs: number, idleResetMs: number): Promise<LimitResult> {
    const t = Date.now();
    let s = (await this.ctx.storage.get<Backoff>("k")) ?? { attempts: 0, last: 0, reported: false };
    if (t - s.last > idleResetMs) s = { attempts: 0, last: 0, reported: false };
    if (s.attempts >= freeAttempts) {
      const wait = Math.min(maxMs, baseMs * 2 ** (s.attempts - freeAttempts));
      if (t < s.last + wait) {
        const res = { allowed: false, retryAfterS: seconds(s.last + wait - t), first: !s.reported };
        if (!s.reported) await this.ctx.storage.put("k", { ...s, reported: true });
        return res;
      }
    }
    s = { attempts: s.attempts + 1, last: t, reported: false };
    await this.ctx.storage.put("k", s);
    await this.ctx.storage.setAlarm(t + idleResetMs);
    return { allowed: true, retryAfterS: 0, first: false };
  }

  async reset(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
