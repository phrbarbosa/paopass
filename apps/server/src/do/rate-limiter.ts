import { DurableObject } from "cloudflare:workers";

interface Bucket {
  count: number;
  windowStart: number;
  lockedUntil: number;
  reported: boolean;
  /** When the bucket can be dropped (end of window or lock). */
  until?: number;
}

interface Backoff {
  attempts: number;
  last: number;
  reported: boolean;
  until?: number;
}

/** Failed logins of one account in the current window, and how many of them were not logged. */
interface Failures {
  count: number;
  windowStart: number;
  /** A login.failure row was written in this window. */
  logged: boolean;
  /** Failures not logged individually since the last logged one (reported in the next row). */
  suppressed: number;
  reported: boolean;
  until: number;
}

export interface LimitResult {
  allowed: boolean;
  retryAfterS: number;
  /** True on the first refusal of a window, so callers can log it once instead of on every hit. */
  first: boolean;
  /** A one-time value (ticket) was presented again. */
  replayed?: boolean;
}

export interface BackoffResult extends LimitResult {
  /** This (e-mail, IP) pair signed in successfully recently. */
  trusted: boolean;
}

export interface FailureResult {
  /** Write a login.failure row for this one (the first failure of the window). */
  log: boolean;
  /** Failures since the previous logged one that got no row of their own. */
  suppressed: number;
}

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

/**
 * One Durable Object per key (e.g. "login:ip:203.0.113.7"). Shapes:
 *  - hit(): fixed-window counter, optionally locking the key for lockMs once the limit is passed;
 *  - backoff(): exponential delay after a number of free attempts; trust() clears it on success
 *    and remembers the pair as trusted for a while;
 *  - loginAttempt() / loginFailure(): per account, single-use login tickets, a ceiling on failed
 *    logins (waived for trusted pairs) and at most one logged failure per window;
 *  - consume(): records a one-time value (ticket hash) until it expires.
 * Each record carries its own expiry; the alarm drops what has expired and re-arms for the rest.
 */
export class RateLimiter extends DurableObject {
  async hit(limit: number, windowMs: number, opts: { lockMs?: number; count?: boolean; jti?: string } = {}): Promise<LimitResult> {
    const t = Date.now();
    if (opts.jti && (await this.used(opts.jti))) return { allowed: false, retryAfterS: 0, first: false, replayed: true };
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
    b.until = Math.max(b.windowStart + windowMs, b.lockedUntil);
    await this.ctx.storage.put("b", b);
    await this.arm(b.until);
    return res;
  }

  async backoff(freeAttempts: number, baseMs: number, maxMs: number, idleResetMs: number): Promise<BackoffResult> {
    const t = Date.now();
    const trusted = ((await this.ctx.storage.get<number>("t")) ?? 0) > t;
    let s = (await this.ctx.storage.get<Backoff>("k")) ?? { attempts: 0, last: 0, reported: false };
    if (t - s.last > idleResetMs) s = { attempts: 0, last: 0, reported: false };
    if (s.attempts >= freeAttempts) {
      const wait = Math.min(maxMs, baseMs * 2 ** (s.attempts - freeAttempts));
      if (t < s.last + wait) {
        const res = { allowed: false, retryAfterS: seconds(s.last + wait - t), first: !s.reported, trusted };
        if (!s.reported) await this.ctx.storage.put("k", { ...s, reported: true });
        return res;
      }
    }
    s = { attempts: s.attempts + 1, last: t, reported: false, until: t + idleResetMs };
    await this.ctx.storage.put("k", s);
    await this.arm(s.until!);
    return { allowed: true, retryAfterS: 0, first: false, trusted };
  }

  /** Successful login from this pair: clear the backoff and trust the pair until `until`. */
  async trust(until: number): Promise<void> {
    await this.ctx.storage.delete("k");
    await this.ctx.storage.put("t", until);
    await this.arm(until);
  }

  async trusted(): Promise<boolean> {
    return ((await this.ctx.storage.get<number>("t")) ?? 0) > Date.now();
  }

  /**
   * Start of a login finish for this account: the ticket is spent (replayed → refused), then the
   * ceiling on failed logins applies unless the ticket came from a trusted (e-mail, IP) pair.
   */
  async loginAttempt(jti: string, exp: number, limit: number, windowMs: number, trusted: boolean): Promise<LimitResult> {
    if (!(await this.consume(jti, exp))) return { allowed: false, retryAfterS: 0, first: false, replayed: true };
    const f = await this.failures(windowMs);
    if (trusted || f.count < limit) return { allowed: true, retryAfterS: 0, first: false };
    const res = { allowed: false, retryAfterS: seconds(f.until - Date.now()), first: !f.reported };
    if (!f.reported) await this.ctx.storage.put("f", { ...f, reported: true });
    return res;
  }

  async loginFailure(windowMs: number): Promise<FailureResult> {
    const f = await this.failures(windowMs);
    f.count++;
    let res: FailureResult;
    if (!f.logged) {
      res = { log: true, suppressed: f.suppressed };
      f.logged = true;
      f.suppressed = 0;
    } else {
      res = { log: false, suppressed: 0 };
      f.suppressed++;
    }
    await this.ctx.storage.put("f", f);
    await this.arm(f.until);
    return res;
  }

  /** Records a one-time value until `exp`; false if it was recorded before. */
  async consume(jti: string, exp: number): Promise<boolean> {
    const t = Date.now();
    const used = (await this.ctx.storage.get<Record<string, number>>("j")) ?? {};
    for (const [k, e] of Object.entries(used)) if (e < t) delete used[k];
    if (used[jti] !== undefined) return false;
    used[jti] = exp;
    await this.ctx.storage.put("j", used);
    await this.arm(exp);
    return true;
  }

  async reset(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    const t = Date.now();
    const s = this.ctx.storage;
    let next = Infinity;
    const live = (until: number | undefined) => {
      if (until === undefined || until <= t) return false;
      next = Math.min(next, until);
      return true;
    };
    const b = await s.get<Bucket>("b");
    if (b && !live(b.until)) await s.delete("b");
    const k = await s.get<Backoff>("k");
    if (k && !live(k.until)) await s.delete("k");
    const tr = await s.get<number>("t");
    if (tr !== undefined && !live(tr)) await s.delete("t");
    const f = await s.get<Failures>("f");
    // An expired window keeps only the count of failures still waiting to be reported.
    if (f && !live(f.until)) {
      await (f.suppressed
        ? s.put("f", { count: 0, windowStart: 0, logged: false, suppressed: f.suppressed, reported: false, until: 0 })
        : s.delete("f"));
    }
    const j = await s.get<Record<string, number>>("j");
    if (j) {
      for (const [key, e] of Object.entries(j)) if (!live(e)) delete j[key];
      await (Object.keys(j).length ? s.put("j", j) : s.delete("j"));
    }
    if (next !== Infinity) await s.setAlarm(next);
  }

  private async used(jti: string): Promise<boolean> {
    const e = (await this.ctx.storage.get<Record<string, number>>("j"))?.[jti];
    return e !== undefined && e >= Date.now();
  }

  private async failures(windowMs: number): Promise<Failures> {
    const t = Date.now();
    const f = await this.ctx.storage.get<Failures>("f");
    if (f && f.until > t) return f;
    return { count: 0, windowStart: t, logged: false, suppressed: f?.suppressed ?? 0, reported: false, until: t + windowMs };
  }

  /** Keeps the alarm at the earliest expiry of anything stored. */
  private async arm(until: number): Promise<void> {
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > until) await this.ctx.storage.setAlarm(until);
  }
}
