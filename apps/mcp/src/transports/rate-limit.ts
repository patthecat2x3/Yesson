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

function tryConsumeRespReply(
  buf: string,
): { value: number[] | string | null; rest: string; error?: boolean } | null {
  if (buf.length === 0) return null;
  const prefix = buf[0];
  if (prefix === '+' || prefix === '-' || prefix === ':') {
    const crlf = buf.indexOf('\r\n');
    if (crlf === -1) return null;
    const line = buf.slice(1, crlf);
    const rest = buf.slice(crlf + 2);
    if (prefix === '-') return { value: null, rest, error: true };
    return { value: line, rest };
  }
  if (prefix === '*') {
    const firstCrlf = buf.indexOf('\r\n');
    if (firstCrlf === -1) return null;
    const count = Number(buf.slice(1, firstCrlf));
    if (!Number.isInteger(count) || count < 0) {
      return { value: null, rest: buf.slice(firstCrlf + 2), error: true };
    }
    let offset = firstCrlf + 2;
    const values: number[] = [];
    for (let i = 0; i < count; i += 1) {
      if (offset >= buf.length) return null;
      const ch = buf[offset];
      const nl = buf.indexOf('\r\n', offset);
      if (nl === -1) return null;
      if (ch === ':') {
        values.push(Number(buf.slice(offset + 1, nl)));
        offset = nl + 2;
      } else if (ch === '$') {
        const len = Number(buf.slice(offset + 1, nl));
        const bodyStart = nl + 2;
        if (len < 0) {
          values.push(0);
          offset = bodyStart;
        } else {
          const bodyEnd = bodyStart + len;
          if (bodyEnd + 2 > buf.length) return null;
          values.push(Number(buf.slice(bodyStart, bodyEnd)));
          offset = bodyEnd + 2;
        }
      } else {
        return { value: null, rest: buf.slice(nl + 2), error: true };
      }
    }
    return { value: values, rest: buf.slice(offset) };
  }
  return null;
}

interface PendingRespCommand {
  resolve: (val: number[] | null) => void;
  timer: NodeJS.Timeout;
  isEval: boolean;
}

/**
 * Persistent keep-alive Valkey RESP client with serialized command queue (BUG-040).
 * Eliminates TCP/TLS socket-per-request FD exhaustion under burst MCP traffic while
 * remaining 100% zero-dependency OSI.
 */
class PersistentValkeyClient {
  private readonly host: string;
  private readonly port: number;
  private readonly useTls: boolean;
  private readonly username: string | null;
  private readonly password: string | null;
  private readonly dbNum: string | null;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private connectPromise: Promise<net.Socket | tls.TLSSocket | null> | null = null;
  private buffer = '';
  private queue: PendingRespCommand[] = [];
  private closed = false;
  private connectCount = 0;

  constructor(valkeyUrl: string) {
    const parsed = new URL(valkeyUrl);
    this.host = parsed.hostname || '127.0.0.1';
    this.port = parsed.port ? Number(parsed.port) : 6379;
    this.useTls = parsed.protocol === 'rediss:';
    this.username = parsed.username ? decodeURIComponent(parsed.username) : null;
    this.password = parsed.password ? decodeURIComponent(parsed.password) : null;
    this.dbNum = parsed.pathname && parsed.pathname.length > 1 ? parsed.pathname.slice(1) : null;
  }

  get connectionCount(): number {
    return this.connectCount;
  }

  private resetSocket(): void {
    const sock = this.socket;
    this.socket = null;
    this.connectPromise = null;
    this.buffer = '';
    if (sock && !sock.destroyed) {
      sock.destroy();
    }
    const pending = this.queue;
    this.queue = [];
    for (const cmd of pending) {
      clearTimeout(cmd.timer);
      cmd.resolve(null);
    }
  }

  private drainBuffer(): void {
    while (this.queue.length > 0 && this.buffer.length > 0) {
      const parsed = tryConsumeRespReply(this.buffer);
      if (!parsed) break;
      this.buffer = parsed.rest;
      const cmd = this.queue.shift()!;
      clearTimeout(cmd.timer);
      if (parsed.error) {
        cmd.resolve(null);
      } else if (cmd.isEval) {
        cmd.resolve(Array.isArray(parsed.value) ? parsed.value : null);
      } else {
        cmd.resolve([]);
      }
    }
  }

  private ensureConnected(timeoutMs: number): Promise<net.Socket | tls.TLSSocket | null> {
    if (this.closed) return Promise.resolve(null);
    if (this.socket && !this.socket.destroyed && this.socket.writable) {
      return Promise.resolve(this.socket);
    }
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<net.Socket | tls.TLSSocket | null>((resolve) => {
      const sock = this.useTls
        ? tls.connect({ host: this.host, port: this.port })
        : net.createConnection({ host: this.host, port: this.port });
      sock.setKeepAlive(true, 15_000);
      sock.setNoDelay(true);
      this.connectCount += 1;

      let settled = false;
      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          sock.destroy();
          this.connectPromise = null;
          resolve(null);
        }
      }, timeoutMs);
      connectTimer.unref();

      const onFail = () => {
        clearTimeout(connectTimer);
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          resolve(null);
        } else if (this.socket === sock) {
          this.resetSocket();
        }
      };

      sock.on('error', onFail);
      sock.on('close', () => {
        if (this.socket === sock) {
          this.resetSocket();
        }
      });
      sock.on('data', (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8');
        this.drainBuffer();
      });

      sock.once(this.useTls ? 'secureConnect' : 'connect', () => {
        clearTimeout(connectTimer);
        if (this.closed) {
          sock.destroy();
          if (!settled) {
            settled = true;
            this.connectPromise = null;
            resolve(null);
          }
          return;
        }
        this.socket = sock;
        this.connectPromise = null;

        // Enqueue AUTH / SELECT once per persistent connection
        if (this.password) {
          const authArgs = this.username
            ? ['AUTH', this.username, this.password]
            : ['AUTH', this.password];
          const t = setTimeout(() => this.resetSocket(), timeoutMs);
          t.unref();
          this.queue.push({ resolve: () => {}, timer: t, isEval: false });
          sock.write(encodeRespArray(authArgs));
        }
        if (this.dbNum) {
          const t = setTimeout(() => this.resetSocket(), timeoutMs);
          t.unref();
          this.queue.push({ resolve: () => {}, timer: t, isEval: false });
          sock.write(encodeRespArray(['SELECT', this.dbNum]));
        }

        if (!settled) {
          settled = true;
          resolve(sock);
        }
      });
    });

    return this.connectPromise;
  }

  async evalSlidingWindow(
    key: string,
    nowMs: number,
    windowMs: number,
    limit: number,
    member: string,
    timeoutMs = 1_000,
  ): Promise<number[] | null> {
    const sock = await this.ensureConnected(timeoutMs);
    if (!sock || sock.destroyed || !sock.writable) {
      return null;
    }

    return new Promise<number[] | null>((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((c) => c.resolve === resolve);
        if (idx !== -1) this.queue.splice(idx, 1);
        this.resetSocket();
        resolve(null);
      }, timeoutMs);
      timer.unref();

      this.queue.push({ resolve, timer, isEval: true });
      const payload = encodeRespArray([
        'EVAL',
        MCP_SLIDING_WINDOW_LUA,
        '1',
        key,
        String(nowMs),
        String(windowMs),
        String(limit),
        member,
      ]);
      try {
        sock.write(payload);
      } catch {
        clearTimeout(timer);
        this.resetSocket();
        resolve(null);
      }
    });
  }

  close(): void {
    this.closed = true;
    this.resetSocket();
  }
}

/**
 * Sliding-window rate limiter for `@yesson/mcp` Streamable HTTP transport.
 * Reuses a persistent pooled Valkey TCP/TLS client when `VALKEY_URL` is configured,
 * with automatic bounded in-memory fallback (zero external dependencies, 100% OSI).
 */
export class McpHttpRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxMemoryBuckets: number;
  private readonly valkeyClient: PersistentValkeyClient | null;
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
    const valkeyUrl = options.valkeyUrl?.trim() || undefined;
    this.valkeyClient = valkeyUrl ? new PersistentValkeyClient(valkeyUrl) : null;
    this.keyPrefix = options.keyPrefix ?? 'yesson:rl:sw:mcp_http';
    this.nowFn = options.now ?? (() => Date.now());
  }

  get valkeyConnectionCount(): number {
    return this.valkeyClient?.connectionCount ?? 0;
  }

  close(): void {
    this.valkeyClient?.close();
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

    if (this.valkeyClient) {
      this.seq = (this.seq + 1) % 1_000_000;
      const member = `${nowMs}:${this.seq}:${crypto.randomBytes(4).toString('hex')}`;
      try {
        const res = await this.valkeyClient.evalSlidingWindow(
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
