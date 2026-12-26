import type { RateLimitDecision, RateLimitService } from '../security/rate-limit-service.js';
import { NotionApiError } from './errors.js';

export interface PublicApiRateLimitOptions {
  maxRequests: number;
  windowMs: number;
  rateLimitService?: RateLimitService;
}

const DEFAULT_RATE_LIMIT: PublicApiRateLimitOptions = {
  maxRequests: 180,
  windowMs: 60_000,
};

/**
 * Sliding-window rate limiter scoped per integration app.
 * Delegates to the unified `RateLimitService` (Valkey + bounded in-memory fallback)
 * when provided, preserving zero paid-tier throttling (R1).
 */
export class PublicApiRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly rateLimitService: RateLimitService | undefined;

  constructor(options?: Partial<PublicApiRateLimitOptions>) {
    this.maxRequests = Math.max(1, options?.maxRequests ?? DEFAULT_RATE_LIMIT.maxRequests);
    this.windowMs = Math.max(1_000, options?.windowMs ?? DEFAULT_RATE_LIMIT.windowMs);
    this.rateLimitService = options?.rateLimitService;
  }

  async consumeAsync(key: string, nowMs = Date.now()): Promise<RateLimitDecision> {
    if (this.rateLimitService) {
      const decision = await this.rateLimitService.consume(
        'public_api',
        key,
        { maxRequests: this.maxRequests, windowMs: this.windowMs },
        nowMs,
      );
      if (!decision.allowed) {
        throw new NotionApiError(
          429,
          'rate_limited',
          `Rate limit exceeded. Retry after ${decision.retryAfterSeconds} second(s).`,
          { retryAfterSeconds: decision.retryAfterSeconds },
        );
      }
      return decision;
    }

    const decision = this.consumeMemory(key, nowMs);
    if (!decision.allowed) {
      throw new NotionApiError(
        429,
        'rate_limited',
        `Rate limit exceeded. Retry after ${decision.retryAfterSeconds} second(s).`,
        { retryAfterSeconds: decision.retryAfterSeconds },
      );
    }
    return decision;
  }

  consume(key: string, nowMs = Date.now()): void {
    const decision = this.consumeMemory(key, nowMs);
    if (!decision.allowed) {
      throw new NotionApiError(
        429,
        'rate_limited',
        `Rate limit exceeded. Retry after ${decision.retryAfterSeconds} second(s).`,
        { retryAfterSeconds: decision.retryAfterSeconds },
      );
    }
  }

  private consumeMemory(key: string, nowMs: number): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const timestamps = this.buckets.get(key) ?? [];
    const active = timestamps.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const resetAtMs = oldest + this.windowMs;
      const retryAfterMs = Math.max(1_000, resetAtMs - nowMs);
      const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1_000));
      this.buckets.set(key, active);
      return {
        allowed: false,
        surface: 'public_api',
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
        backend: 'memory',
      };
    }

    active.push(nowMs);
    this.buckets.set(key, active);
    return {
      allowed: true,
      surface: 'public_api',
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAtMs: nowMs + this.windowMs,
      retryAfterSeconds: 0,
      backend: 'memory',
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}
