import { DurableObject } from "cloudflare:workers";

interface Bucket {
  count: number;
  windowStart: number;
}

/**
 * Fixed-window counter, one Durable Object per key (e.g. "login:ip:1.2.3.4").
 * Used only on unauthenticated, abuse-prone endpoints, so it stays within the free tier.
 */
export class RateLimiter extends DurableObject {
  async hit(limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfterS: number; count: number }> {
    const t = Date.now();
    let b = (await this.ctx.storage.get<Bucket>("b")) ?? { count: 0, windowStart: t };
    if (t - b.windowStart >= windowMs) b = { count: 0, windowStart: t };
    b.count++;
    await this.ctx.storage.put("b", b);
    // Let the object clean itself up once the window has passed.
    await this.ctx.storage.setAlarm(b.windowStart + windowMs);
    const allowed = b.count <= limit;
    return { allowed, retryAfterS: allowed ? 0 : Math.ceil((b.windowStart + windowMs - t) / 1000), count: b.count };
  }

  async reset(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
