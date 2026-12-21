import { NotionApiError } from './errors.js';

export interface PublicApiRateLimitOptions {
  maxRequests: number;
  windowMs: number;
}

const DEFAULT_RATE_LIMIT: PublicApiRateLimitOptions = {
  maxRequests: 180,
  windowMs: 60_000,
};

/**
 * Zero-dependency sliding-window rate limiter scoped per integration app.
 * Configurable fair-use ceilings with zero paid-tier throttling (R1).
 */
export class PublicApiRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(options?: Partial<PublicApiRateLimitOptions>) {
    this.maxRequests = Math.max(1, options?.maxRequests ?? DEFAULT_RATE_LIMIT.maxRequests);
    this.windowMs = Math.max(1_000, options?.windowMs ?? DEFAULT_RATE_LIMIT.windowMs);
  }

  consume(key: string, nowMs = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    const timestamps = this.buckets.get(key) ?? [];
    const active = timestamps.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1_000, oldest + this.windowMs - nowMs);
      const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1_000));
      this.buckets.set(key, active);
      throw new NotionApiError(
        429,
        'rate_limited',
        `Rate limit exceeded. Retry after ${retryAfterSeconds} second(s).`,
        { retryAfterSeconds },
      );
    }

    active.push(nowMs);
    this.buckets.set(key, active);
  }

  reset(): void {
    this.buckets.clear();
  }
}
