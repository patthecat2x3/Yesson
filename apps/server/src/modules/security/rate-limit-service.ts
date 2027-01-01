import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Redis as IoRedis } from 'ioredis';
import { parseValkeyUrl } from '../../valkey.js';
import { HttpError } from '../blocks/errors.js';

export type RateLimitSurface =
  | 'auth'
  | 'internal_api'
  | 'public_api'
  | 'search'
  | 'uploads'
  | 'public_forms'
  | 'ws_upgrade'
  | 'mcp_http';

export interface SurfaceRateLimitRule {
  maxRequests: number;
  windowMs: number;
}

export interface LockoutPolicy {
  /** Number of consecutive failures before triggering initial lockout (default: 5). */
  threshold: number;
  /** Initial lockout duration in seconds (default: 60). */
  baseLockoutSeconds: number;
  /** Maximum progressive lockout duration in seconds (default: 3600). */
  maxLockoutSeconds: number;
  /** Sliding window in ms during which failures accumulate (default: 15 min). */
  failureWindowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  surface: RateLimitSurface;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
  backend: 'valkey' | 'memory';
}

export interface LockoutStatus {
  locked: boolean;
  retryAfterSeconds: number;
  lockedUntilMs: number;
  failures: number;
  lockoutCount: number;
  backend: 'valkey' | 'memory';
}

export interface RecordAuthFailureResult extends LockoutStatus {
  newlyLocked: boolean;
}

export interface ValkeyRateLimitClient {
  eval(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, pxToken: 'PX', ttlMs: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  disconnect(reconnect?: boolean): void;
}

export interface RateLimitServiceOptions {
  /** Optional Valkey URL (`VALKEY_URL`). When omitted, uses bounded in-memory fallback. */
  valkeyUrl?: string | undefined;
  /** Optional pre-constructed Valkey client (used for tests or shared connections). */
  valkeyClient?: ValkeyRateLimitClient | undefined;
  /** Key prefix in Valkey (default: `'yesson:rl'`). */
  keyPrefix?: string | undefined;
  /** Per-surface sliding-window limits. */
  rules?: Partial<Record<RateLimitSurface, Partial<SurfaceRateLimitRule>>> | undefined;
  /** Progressive brute-force lockout configuration. */
  lockout?: Partial<LockoutPolicy> | undefined;
  /** Maximum distinct buckets retained in the in-memory fallback store (default: 50_000). */
  maxMemoryBuckets?: number | undefined;
  /** Injectable clock for deterministic tests. */
  now?: (() => number) | undefined;
  /** Optional warning callback when Valkey falls back to in-memory store. */
  onValkeyFallback?: ((err: unknown) => void) | undefined;
}

interface StoredLockoutState {
  failures: number;
  lockoutCount: number;
  lockedUntilMs: number;
  lastFailureAtMs: number;
}

export const DEFAULT_PRODUCTION_RATE_LIMITS: Readonly<
  Record<RateLimitSurface, SurfaceRateLimitRule>
> = {
  auth: { maxRequests: 30, windowMs: 60_000 },
  internal_api: { maxRequests: 600, windowMs: 60_000 },
  public_api: { maxRequests: 180, windowMs: 60_000 },
  search: { maxRequests: 120, windowMs: 60_000 },
  uploads: { maxRequests: 60, windowMs: 60_000 },
  public_forms: { maxRequests: 20, windowMs: 60_000 },
  ws_upgrade: { maxRequests: 120, windowMs: 60_000 },
  mcp_http: { maxRequests: 120, windowMs: 60_000 },
};

export const DEFAULT_TEST_RATE_LIMITS: Readonly<Record<RateLimitSurface, SurfaceRateLimitRule>> = {
  auth: { maxRequests: 5_000, windowMs: 60_000 },
  internal_api: { maxRequests: 20_000, windowMs: 60_000 },
  public_api: { maxRequests: 180, windowMs: 60_000 },
  search: { maxRequests: 5_000, windowMs: 60_000 },
  uploads: { maxRequests: 5_000, windowMs: 60_000 },
  public_forms: { maxRequests: 20, windowMs: 60_000 },
  ws_upgrade: { maxRequests: 5_000, windowMs: 60_000 },
  mcp_http: { maxRequests: 5_000, windowMs: 60_000 },
};

export const DEFAULT_LOCKOUT_POLICY: Readonly<LockoutPolicy> = {
  threshold: 5,
  baseLockoutSeconds: 60,
  maxLockoutSeconds: 3_600,
  failureWindowMs: 15 * 60 * 1_000,
};

/**
 * Atomic Valkey/Redis sliding-window Lua script using a sorted set (ZSET).
 * Returns `{allowed (1|0), count, retryAfterMs, resetAtMs}`.
 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_ts = tonumber(oldest[2]) or now
  local reset_at = oldest_ts + window_ms
  local retry_ms = math.max(1000, reset_at - now)
  return {0, count, retry_ms, reset_at}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms + 1000)
return {1, count + 1, 0, now + window_ms}
`;

function clampPositiveInt(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

/**
 * Unified multi-surface sliding-window rate limiter and progressive brute-force
 * lockout service.
 *
 * - Uses Valkey (via atomic Lua ZSET sliding-window script) whenever `VALKEY_URL`
 *   is configured.
 * - Automatically falls back to a bounded LRU-evicting in-memory store when
 *   `VALKEY_URL` is unset or Valkey is temporarily unreachable (never OOMs, never
 *   fails open).
 */
export class RateLimitService {
  private readonly rules: Record<RateLimitSurface, SurfaceRateLimitRule>;
  private readonly lockoutPolicy: LockoutPolicy;
  private readonly keyPrefix: string;
  private readonly maxMemoryBuckets: number;
  private readonly nowFn: () => number;
  private readonly onValkeyFallback: ((err: unknown) => void) | undefined;

  private valkeyClient: ValkeyRateLimitClient | null = null;
  private readonly ownsValkeyClient: boolean;
  private seq = 0;

  // Bounded in-memory fallback maps (insertion order used as LRU)
  private readonly memoryBuckets = new Map<string, { timestamps: number[]; windowMs: number }>();
  private readonly memoryLockouts = new Map<string, StoredLockoutState>();

  constructor(options: RateLimitServiceOptions = {}, isTestEnv = false) {
    const baseDefaults = isTestEnv ? DEFAULT_TEST_RATE_LIMITS : DEFAULT_PRODUCTION_RATE_LIMITS;
    this.rules = {} as Record<RateLimitSurface, SurfaceRateLimitRule>;
    for (const surface of Object.keys(baseDefaults) as RateLimitSurface[]) {
      const def = baseDefaults[surface];
      const override = options.rules?.[surface];
      this.rules[surface] = {
        maxRequests: clampPositiveInt(override?.maxRequests ?? def.maxRequests, def.maxRequests),
        windowMs: clampPositiveInt(override?.windowMs ?? def.windowMs, def.windowMs),
      };
    }

    this.lockoutPolicy = {
      threshold: clampPositiveInt(
        options.lockout?.threshold ?? DEFAULT_LOCKOUT_POLICY.threshold,
        DEFAULT_LOCKOUT_POLICY.threshold,
      ),
      baseLockoutSeconds: clampPositiveInt(
        options.lockout?.baseLockoutSeconds ?? DEFAULT_LOCKOUT_POLICY.baseLockoutSeconds,
        DEFAULT_LOCKOUT_POLICY.baseLockoutSeconds,
      ),
      maxLockoutSeconds: clampPositiveInt(
        options.lockout?.maxLockoutSeconds ?? DEFAULT_LOCKOUT_POLICY.maxLockoutSeconds,
        DEFAULT_LOCKOUT_POLICY.maxLockoutSeconds,
      ),
      failureWindowMs: clampPositiveInt(
        options.lockout?.failureWindowMs ?? DEFAULT_LOCKOUT_POLICY.failureWindowMs,
        DEFAULT_LOCKOUT_POLICY.failureWindowMs,
      ),
    };

    this.keyPrefix = options.keyPrefix ?? 'yesson:rl';
    this.maxMemoryBuckets = clampPositiveInt(options.maxMemoryBuckets ?? 50_000, 50_000);
    this.nowFn = options.now ?? (() => Date.now());
    this.onValkeyFallback = options.onValkeyFallback;

    if (options.valkeyClient) {
      this.valkeyClient = options.valkeyClient;
      this.ownsValkeyClient = false;
    } else if (options.valkeyUrl && options.valkeyUrl.trim().length > 0) {
      const conn = parseValkeyUrl(options.valkeyUrl);
      const client = new IoRedis({
        host: conn.host,
        port: conn.port,
        ...conn.options,
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        commandTimeout: 1_500,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      });
      client.on('error', (err) => {
        this.onValkeyFallback?.(err);
      });
      this.valkeyClient = client as unknown as ValkeyRateLimitClient;
      this.ownsValkeyClient = true;
    } else {
      this.ownsValkeyClient = false;
    }
  }

  get valkeyConfigured(): boolean {
    return this.valkeyClient !== null;
  }

  getRule(surface: RateLimitSurface): SurfaceRateLimitRule {
    return { ...this.rules[surface] };
  }

  getMemoryBucketCount(): number {
    return this.memoryBuckets.size;
  }

  private evictMemoryBucketsIfNeeded(nowMs: number): void {
    if (this.memoryBuckets.size < this.maxMemoryBuckets) {
      return;
    }
    // Pass 1: prune fully expired buckets
    for (const [k, entry] of this.memoryBuckets.entries()) {
      const cutoff = nowMs - entry.windowMs;
      if (
        entry.timestamps.length === 0 ||
        entry.timestamps[entry.timestamps.length - 1]! <= cutoff
      ) {
        this.memoryBuckets.delete(k);
      }
    }
    // Pass 2: LRU eviction of oldest keys if still at/above cap
    while (this.memoryBuckets.size >= this.maxMemoryBuckets) {
      const oldestKey = this.memoryBuckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.memoryBuckets.delete(oldestKey);
    }
  }

  private evictMemoryLockoutsIfNeeded(nowMs: number): void {
    if (this.memoryLockouts.size < this.maxMemoryBuckets) {
      return;
    }
    for (const [k, state] of this.memoryLockouts.entries()) {
      const stale =
        state.lockedUntilMs <= nowMs &&
        nowMs - state.lastFailureAtMs > this.lockoutPolicy.failureWindowMs;
      if (stale) {
        this.memoryLockouts.delete(k);
      }
    }
    while (this.memoryLockouts.size >= this.maxMemoryBuckets) {
      const oldestKey = this.memoryLockouts.keys().next().value;
      if (oldestKey === undefined) break;
      this.memoryLockouts.delete(oldestKey);
    }
  }

  private consumeMemory(
    surface: RateLimitSurface,
    bucketKey: string,
    rule: SurfaceRateLimitRule,
    nowMs: number,
  ): RateLimitDecision {
    const cutoff = nowMs - rule.windowMs;
    const existing = this.memoryBuckets.get(bucketKey);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];

    // Touch for LRU ordering
    if (existing) {
      this.memoryBuckets.delete(bucketKey);
    } else {
      this.evictMemoryBucketsIfNeeded(nowMs);
    }

    if (active.length >= rule.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const resetAtMs = oldest + rule.windowMs;
      const retryAfterMs = Math.max(1_000, resetAtMs - nowMs);
      this.memoryBuckets.set(bucketKey, { timestamps: active, windowMs: rule.windowMs });
      return {
        allowed: false,
        surface,
        limit: rule.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1_000)),
        backend: 'memory',
      };
    }

    active.push(nowMs);
    this.memoryBuckets.set(bucketKey, { timestamps: active, windowMs: rule.windowMs });
    return {
      allowed: true,
      surface,
      limit: rule.maxRequests,
      remaining: Math.max(0, rule.maxRequests - active.length),
      resetAtMs: nowMs + rule.windowMs,
      retryAfterSeconds: 0,
      backend: 'memory',
    };
  }

  /**
   * Consumes 1 request token from the sliding window for `(surface, key)`.
   */
  async consume(
    surface: RateLimitSurface,
    key: string,
    overrideRule?: Partial<SurfaceRateLimitRule>,
    nowMs: number = this.nowFn(),
  ): Promise<RateLimitDecision> {
    const base = this.rules[surface];
    const rule: SurfaceRateLimitRule = {
      maxRequests: clampPositiveInt(
        overrideRule?.maxRequests ?? base.maxRequests,
        base.maxRequests,
      ),
      windowMs: clampPositiveInt(overrideRule?.windowMs ?? base.windowMs, base.windowMs),
    };
    const safeKey = key.trim() || 'anonymous';
    const fullKey = `${this.keyPrefix}:sw:${surface}:${safeKey}`;

    if (this.valkeyClient) {
      this.seq = (this.seq + 1) % 1_000_000;
      const member = `${nowMs}:${this.seq}:${crypto.randomBytes(4).toString('hex')}`;
      try {
        const raw = (await this.valkeyClient.eval(
          SLIDING_WINDOW_LUA,
          1,
          fullKey,
          nowMs,
          rule.windowMs,
          rule.maxRequests,
          member,
        )) as [number | string, number | string, number | string, number | string];

        if (Array.isArray(raw) && raw.length >= 4) {
          const allowed = Number(raw[0]) === 1;
          const count = Number(raw[1]);
          const retryMs = Number(raw[2]);
          const resetAtMs = Number(raw[3]);
          return {
            allowed,
            surface,
            limit: rule.maxRequests,
            remaining: allowed ? Math.max(0, rule.maxRequests - count) : 0,
            resetAtMs: Number.isFinite(resetAtMs) ? resetAtMs : nowMs + rule.windowMs,
            retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryMs / 1_000)),
            backend: 'valkey',
          };
        }
      } catch (err) {
        this.onValkeyFallback?.(err);
      }
    }

    return this.consumeMemory(surface, fullKey, rule, nowMs);
  }

  // ---------------------------------------------------------------------------
  // Progressive Brute-Force Lockout (`login` by email, `mfa` by userId)
  // ---------------------------------------------------------------------------

  private lockoutKey(scope: 'login' | 'mfa', identifier: string): string {
    const normalized = identifier.trim().toLowerCase();
    return `${this.keyPrefix}:lockout:${scope}:${normalized}`;
  }

  private async readLockoutState(
    key: string,
  ): Promise<{ state: StoredLockoutState | null; backend: 'valkey' | 'memory' }> {
    if (this.valkeyClient) {
      try {
        const raw = await this.valkeyClient.get(key);
        if (!raw) {
          return { state: null, backend: 'valkey' };
        }
        const parsed = JSON.parse(raw) as Partial<StoredLockoutState>;
        if (
          typeof parsed.failures === 'number' &&
          typeof parsed.lockoutCount === 'number' &&
          typeof parsed.lockedUntilMs === 'number' &&
          typeof parsed.lastFailureAtMs === 'number'
        ) {
          return { state: parsed as StoredLockoutState, backend: 'valkey' };
        }
        return { state: null, backend: 'valkey' };
      } catch (err) {
        this.onValkeyFallback?.(err);
      }
    }
    return { state: this.memoryLockouts.get(key) ?? null, backend: 'memory' };
  }

  private async writeLockoutState(
    key: string,
    state: StoredLockoutState,
    nowMs: number,
  ): Promise<'valkey' | 'memory'> {
    const ttlMs = Math.max(
      this.lockoutPolicy.failureWindowMs,
      Math.max(0, state.lockedUntilMs - nowMs) + this.lockoutPolicy.failureWindowMs,
    );
    if (this.valkeyClient) {
      try {
        await this.valkeyClient.set(key, JSON.stringify(state), 'PX', ttlMs);
        return 'valkey';
      } catch (err) {
        this.onValkeyFallback?.(err);
      }
    }
    this.memoryLockouts.delete(key);
    this.evictMemoryLockoutsIfNeeded(nowMs);
    this.memoryLockouts.set(key, state);
    return 'memory';
  }

  async checkLockout(
    scope: 'login' | 'mfa',
    identifier: string,
    nowMs: number = this.nowFn(),
  ): Promise<LockoutStatus> {
    const key = this.lockoutKey(scope, identifier);
    const { state, backend } = await this.readLockoutState(key);
    if (!state) {
      return {
        locked: false,
        retryAfterSeconds: 0,
        lockedUntilMs: 0,
        failures: 0,
        lockoutCount: 0,
        backend,
      };
    }

    if (state.lockedUntilMs > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((state.lockedUntilMs - nowMs) / 1_000));
      return {
        locked: true,
        retryAfterSeconds,
        lockedUntilMs: state.lockedUntilMs,
        failures: state.failures,
        lockoutCount: state.lockoutCount,
        backend,
      };
    }

    return {
      locked: false,
      retryAfterSeconds: 0,
      lockedUntilMs: 0,
      failures: state.failures,
      lockoutCount: state.lockoutCount,
      backend,
    };
  }

  async recordAuthFailure(
    scope: 'login' | 'mfa',
    identifier: string,
    nowMs: number = this.nowFn(),
  ): Promise<RecordAuthFailureResult> {
    const key = this.lockoutKey(scope, identifier);
    const { state: existing } = await this.readLockoutState(key);

    let failures = 0;
    let lockoutCount = 0;
    let lockedUntilMs = 0;

    if (existing) {
      const withinWindow =
        nowMs - existing.lastFailureAtMs <= this.lockoutPolicy.failureWindowMs ||
        existing.lockedUntilMs > nowMs ||
        nowMs - existing.lockedUntilMs <= this.lockoutPolicy.failureWindowMs;

      if (withinWindow) {
        failures = existing.failures;
        lockoutCount = existing.lockoutCount;
        lockedUntilMs = existing.lockedUntilMs > nowMs ? existing.lockedUntilMs : 0;
      }
    }

    failures += 1;
    let newlyLocked = false;

    if (failures >= this.lockoutPolicy.threshold) {
      lockoutCount += 1;
      const exponent = Math.min(20, Math.max(0, lockoutCount - 1));
      const durationSec = Math.min(
        this.lockoutPolicy.maxLockoutSeconds,
        this.lockoutPolicy.baseLockoutSeconds * 2 ** exponent,
      );
      lockedUntilMs = nowMs + durationSec * 1_000;
      newlyLocked = true;
    }

    const nextState: StoredLockoutState = {
      failures,
      lockoutCount,
      lockedUntilMs,
      lastFailureAtMs: nowMs,
    };

    const backend = await this.writeLockoutState(key, nextState, nowMs);
    const locked = lockedUntilMs > nowMs;
    const retryAfterSeconds = locked ? Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1_000)) : 0;

    return {
      locked,
      newlyLocked,
      retryAfterSeconds,
      lockedUntilMs,
      failures,
      lockoutCount,
      backend,
    };
  }

  async clearAuthFailures(scope: 'login' | 'mfa', identifier: string): Promise<void> {
    const key = this.lockoutKey(scope, identifier);
    this.memoryLockouts.delete(key);
    if (this.valkeyClient) {
      try {
        await this.valkeyClient.del(key);
      } catch (err) {
        this.onValkeyFallback?.(err);
      }
    }
  }

  resetMemory(): void {
    this.memoryBuckets.clear();
    this.memoryLockouts.clear();
  }

  close(): void {
    if (this.ownsValkeyClient && this.valkeyClient) {
      try {
        this.valkeyClient.disconnect(false);
      } catch {
        // ignore disconnect errors during shutdown
      }
      this.valkeyClient = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Fastify Surface Classification & Global Hook Registration
// ---------------------------------------------------------------------------

export function extractClientIp(request: FastifyRequest): string {
  return request.ip || '127.0.0.1';
}

export function applyRateLimitHeaders(reply: FastifyReply, decision: RateLimitDecision): void {
  reply.header('X-RateLimit-Limit', String(decision.limit));
  reply.header('X-RateLimit-Remaining', String(decision.remaining));
  reply.header('X-RateLimit-Reset', String(Math.ceil(decision.resetAtMs / 1_000)));
  if (!decision.allowed) {
    reply.header('Retry-After', String(decision.retryAfterSeconds));
  }
}

const AUTH_EXACT_PATHS = new Set<string>([
  '/api/auth/sign-in/email',
  '/api/auth/sign-up/email',
  '/api/auth/password-reset/request',
  '/api/auth/password-reset/confirm',
  '/api/auth/bootstrap',
  '/api/auth/oauth/google',
  '/api/auth/sso/discover',
  '/api/auth/mfa/totp/verify',
  '/api/auth/mfa/totp/disable',
  '/api/auth/mfa/recovery-codes/verify',
  '/api/auth/mfa/passkeys/authenticate/verify',
  '/oauth/token',
]);

/**
 * Classifies an HTTP request into its rate-limit surface.
 * Returns `null` for routes that either skip global limiting (health/docs/OPTIONS)
 * or enforce a dedicated resource-keyed limit inside their handler (`/v1/*` per
 * integration app and `/api/forms/:id/submit` per form + IP).
 */
export function classifyHttpRateLimitSurface(
  method: string,
  rawUrl: string,
): RateLimitSurface | null {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'OPTIONS' || upperMethod === 'HEAD') {
    return null;
  }
  const rawPath = rawUrl.split('?')[0] ?? rawUrl;
  let pathEnd = rawPath.length;
  while (pathEnd > 0 && rawPath.charCodeAt(pathEnd - 1) === 47) {
    pathEnd -= 1;
  }
  const pathOnly = (pathEnd === rawPath.length ? rawPath : rawPath.slice(0, pathEnd)) || '/';

  if (
    pathOnly === '/health' ||
    pathOnly === '/v1/meta' ||
    pathOnly === '/openapi.json' ||
    pathOnly === '/docs/api' ||
    pathOnly.startsWith('/docs/api/')
  ) {
    return null;
  }

  // Dedicated per-integration limiter in `registerPublicApiRoutes`
  if (pathOnly.startsWith('/v1/')) {
    return null;
  }

  // Dedicated per-form+IP limiter in `submitFormResponse`
  if (
    upperMethod === 'POST' &&
    (/^\/api\/forms\/[^/]+\/submit$/.test(pathOnly) ||
      /^\/internal\/forms\/[^/]+\/submit$/.test(pathOnly))
  ) {
    return null;
  }

  // Auth surface (login, signup, password reset, MFA verification, SSO, OAuth token, mutating /host-admin/*)
  if (
    AUTH_EXACT_PATHS.has(pathOnly) ||
    ((pathOnly === '/host-admin' || pathOnly.startsWith('/host-admin/')) &&
      upperMethod !== 'GET') ||
    /^\/api\/auth\/sso\/[^/]+\/initiate$/.test(pathOnly) ||
    /^\/api\/auth\/sso\/saml\/[^/]+\/acs$/.test(pathOnly) ||
    /^\/api\/auth\/sso\/oidc\/[^/]+\/callback$/.test(pathOnly)
  ) {
    return 'auth';
  }

  // Uploads & Unfurl surface
  if (
    (upperMethod === 'POST' && pathOnly === '/internal/blobs') ||
    pathOnly === '/internal/unfurl'
  ) {
    return 'uploads';
  }

  // Search surface
  if (
    pathOnly === '/internal/search' ||
    /^\/api\/public\/[^/]+\/search$/.test(pathOnly) ||
    /^\/public-data\/[^/]+\/search$/.test(pathOnly)
  ) {
    return 'search';
  }

  // Internal, workspace & read-only host-admin API surface
  if (
    pathOnly === '/host-admin' ||
    pathOnly.startsWith('/host-admin/') ||
    pathOnly.startsWith('/api/') ||
    pathOnly.startsWith('/internal/') ||
    pathOnly.startsWith('/pages/') ||
    pathOnly.startsWith('/workspaces/') ||
    pathOnly.startsWith('/export/') ||
    pathOnly.startsWith('/scim/v2') ||
    pathOnly.startsWith('/public-data/')
  ) {
    return 'internal_api';
  }

  return null;
}

export interface RegisterRateLimitingOptions {
  rateLimitService: RateLimitService;
  /** Optional dynamic cap provider (e.g., from active security profile preset). */
  getAuthRateLimitOverride?: () => number | undefined;
  /** Optional callback when an auth request is rate limited (for audit logging). */
  onAuthRateLimited?: (
    request: FastifyRequest,
    decision: RateLimitDecision,
  ) => void | Promise<void>;
}

/**
 * Registers Fastify preHandler rate limiting across Auth, Uploads, Search,
 * and Internal API surfaces, emitting standard `X-RateLimit-*` and `Retry-After` headers.
 */
export function registerRateLimiting(
  app: FastifyInstance,
  options: RegisterRateLimitingOptions,
): void {
  app.addHook('preHandler', async (request, reply) => {
    const surface = classifyHttpRateLimitSurface(request.method, request.url);
    if (!surface) {
      return;
    }

    const clientIp = extractClientIp(request);
    const actorId = request.actorId ?? null;

    // Auth is always keyed by client IP; authenticated surfaces key by actorId (fallback IP)
    const bucketKey =
      surface === 'auth' ? `ip:${clientIp}` : actorId ? `actor:${actorId}` : `ip:${clientIp}`;

    const authMaxOverride = surface === 'auth' ? options.getAuthRateLimitOverride?.() : undefined;
    const override = authMaxOverride !== undefined ? { maxRequests: authMaxOverride } : undefined;

    const decision = await options.rateLimitService.consume(surface, bucketKey, override);
    applyRateLimitHeaders(reply, decision);

    if (!decision.allowed) {
      if (surface === 'auth' && options.onAuthRateLimited) {
        await Promise.resolve(options.onAuthRateLimited(request, decision)).catch(() => {});
      }
      throw new HttpError(
        429,
        'rate_limited',
        `Rate limit exceeded for ${surface}. Retry after ${decision.retryAfterSeconds} second(s).`,
        {
          surface,
          retry_after_seconds: decision.retryAfterSeconds,
          limit: decision.limit,
        },
      );
    }
  });
}
