import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export interface McpRateLimitOptions {
  maxRequests?: number | undefined;
  windowMs?: number | undefined;
  maxMemoryBuckets?: number | undefined;
  valkeyUrl?: string | undefined;
  keyPrefix?: string | undefined;
  now?: (() => number) | undefined;
}

export interface McpRateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
  backend: 'valkey' | 'memory';
}

export const DEFAULT_MCP_RATE_LIMIT_MAX = 120;
export const DEFAULT_MCP_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_BUCKETS = 10_000;

const MCP_SLIDING_WINDOW_LUA = `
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

function encodeRespArray(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, 'utf8');
    out += `$${byteLen}\r\n${arg}\r\n`;
  }
  return out;
}

function parseRespArrayOfInts(raw: string): number[] | null {
  const lines = raw.split('\r\n');
  if (!lines[0]?.startsWith('*')) return null;
  const count = Number(lines[0].slice(1));
  if (!Number.isInteger(count) || count < 4) return null;
  const values: number[] = [];
  let idx = 1;
  while (values.length < count && idx < lines.length) {
    const line = lines[idx]!;
    if (line.startsWith(':')) {
      values.push(Number(line.slice(1)));
      idx += 1;
    } else if (line.startsWith('$')) {
      values.push(Number(lines[idx + 1] ?? '0'));
      idx += 2;
    } else {
      return null;
    }
  }
  return values.length === count ? values : null;
}

async function evalValkeySlidingWindow(
  valkeyUrl: string,
  key: string,
  nowMs: number,
  windowMs: number,
  limit: number,
  member: string,
  timeoutMs = 1_000,
): Promise<number[] | null> {
  const parsed = new URL(valkeyUrl);
  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? Number(parsed.port) : 6379;
  const useTls = parsed.protocol === 'rediss:';

  return new Promise<number[] | null>((resolve) => {
    const socket = useTls ? tls.connect({ host, port }) : net.createConnection({ host, port });

    let settled = false;
    let buf = '';
    const expectedReplies =
      (parsed.password ? 1 : 0) + (parsed.pathname && parsed.pathname.length > 1 ? 1 : 0) + 1;
    let receivedReplies = 0;

    const finish = (res: number[] | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));

    const sendCommands = () => {
      let payload = '';
      if (parsed.password) {
        const authArgs = parsed.username
          ? ['AUTH', decodeURIComponent(parsed.username), decodeURIComponent(parsed.password)]
          : ['AUTH', decodeURIComponent(parsed.password)];
        payload += encodeRespArray(authArgs);
      }
      if (parsed.pathname && parsed.pathname.length > 1) {
        const dbNum = parsed.pathname.slice(1);
        payload += encodeRespArray(['SELECT', dbNum]);
      }
      payload += encodeRespArray([
        'EVAL',
        MCP_SLIDING_WINDOW_LUA,
        '1',
        key,
        String(nowMs),
        String(windowMs),
        String(limit),
        member,
      ]);
      socket.write(payload);
    };

    socket.once(useTls ? 'secureConnect' : 'connect', sendCommands);

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.includes('-ERR') || buf.includes('-NOAUTH')) {
        finish(null);
        return;
      }
      // Skip preceding simple "+OK\r\n" replies for AUTH / SELECT
      while (receivedReplies < expectedReplies - 1) {
        const crlf = buf.indexOf('\r\n');
        if (crlf === -1) return;
        buf = buf.slice(crlf + 2);
        receivedReplies += 1;
      }
      const parsedInts = parseRespArrayOfInts(buf);
      if (parsedInts) {
        finish(parsedInts);
      }
    });
  });
}

/**
 * Sliding-window rate limiter for `@yesson/mcp` Streamable HTTP transport.
 * Uses Valkey when `VALKEY_URL` is configured, with automatic bounded in-memory
 * fallback (zero external dependencies, 100% OSI).
 */
export class McpHttpRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxMemoryBuckets: number;
  private readonly valkeyUrl: string | undefined;
  private readonly keyPrefix: string;
  private readonly nowFn: () => number;
  private readonly buckets = new Map<string, number[]>();
  private seq = 0;

  constructor(options: McpRateLimitOptions = {}) {
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests ?? DEFAULT_MCP_RATE_LIMIT_MAX));
    this.windowMs = Math.max(
      1_000,
      Math.floor(options.windowMs ?? DEFAULT_MCP_RATE_LIMIT_WINDOW_MS),
    );
    this.maxMemoryBuckets = Math.max(
      10,
      Math.floor(options.maxMemoryBuckets ?? DEFAULT_MAX_BUCKETS),
    );
    this.valkeyUrl = options.valkeyUrl?.trim() || undefined;
    this.keyPrefix = options.keyPrefix ?? 'yesson:rl:sw:mcp_http';
    this.nowFn = options.now ?? (() => Date.now());
  }

  private evictIfNeeded(nowMs: number): void {
    if (this.buckets.size < this.maxMemoryBuckets) return;
    const cutoff = nowMs - this.windowMs;
    for (const [k, ts] of this.buckets.entries()) {
      if (ts.length === 0 || ts[ts.length - 1]! <= cutoff) {
        this.buckets.delete(k);
      }
    }
    while (this.buckets.size >= this.maxMemoryBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  async consume(key: string, nowMs: number = this.nowFn()): Promise<McpRateLimitDecision> {
    const safeKey = key.trim() || 'anonymous';
    const fullKey = `${this.keyPrefix}:${safeKey}`;

    if (this.valkeyUrl) {
      this.seq = (this.seq + 1) % 1_000_000;
      const member = `${nowMs}:${this.seq}:${crypto.randomBytes(4).toString('hex')}`;
      try {
        const res = await evalValkeySlidingWindow(
          this.valkeyUrl,
          fullKey,
          nowMs,
          this.windowMs,
          this.maxRequests,
          member,
        );
        if (res && res.length >= 4) {
          const allowed = res[0] === 1;
          const count = res[1] ?? 0;
          const retryMs = res[2] ?? 1_000;
          const resetAtMs = res[3] ?? nowMs + this.windowMs;
          return {
            allowed,
            limit: this.maxRequests,
            remaining: allowed ? Math.max(0, this.maxRequests - count) : 0,
            resetAtMs,
            retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryMs / 1_000)),
            backend: 'valkey',
          };
        }
      } catch {
        // Fall through to bounded in-memory sliding window
      }
    }

    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(fullKey);
    const active = existing ? existing.filter((ts) => ts > cutoff) : [];
    if (existing) {
      this.buckets.delete(fullKey);
    } else {
      this.evictIfNeeded(nowMs);
    }

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const resetAtMs = oldest + this.windowMs;
      const retryAfterMs = Math.max(1_000, resetAtMs - nowMs);
      this.buckets.set(fullKey, active);
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1_000)),
        backend: 'memory',
      };
    }

    active.push(nowMs);
    this.buckets.set(fullKey, active);
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAtMs: nowMs + this.windowMs,
      retryAfterSeconds: 0,
      backend: 'memory',
    };
  }
}
