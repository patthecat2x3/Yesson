import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { type FetchLike, YessonApiClientError, YessonPublicApiClient } from '../api-client.js';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION, createYessonMcpServer } from '../server.js';
import { McpHttpRateLimiter, type McpRateLimitOptions } from './rate-limit.js';

export const DEFAULT_MCP_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_MCP_SESSION_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_MCP_SESSION_ABSOLUTE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
export const DEFAULT_MCP_MAX_SESSIONS = 100;
export const DEFAULT_MCP_SWEEP_INTERVAL_MS = 60 * 1000; // 60 seconds

export interface HttpMcpServerOptions {
  apiBaseUrl: string;
  host?: string;
  port?: number;
  resourceBaseUrl?: string;
  notionVersion?: string;
  fetchImpl?: FetchLike;
  /** Strict CORS & Origin allowlist (DNS-rebinding defense). Wildcard `*` is forbidden. */
  allowedOrigins?: readonly string[];
  /** Strict Host header allowlist (DNS-rebinding defense). */
  allowedHosts?: readonly string[];
  /** Maximum request body size in bytes (default: 1 MiB). */
  maxBodyBytes?: number;
  /** Idle session expiration in ms (default: 30 minutes). */
  sessionIdleTtlMs?: number;
  /** Absolute session expiration in ms (default: 4 hours). */
  sessionAbsoluteTtlMs?: number;
  /** Maximum number of concurrent MCP HTTP sessions (default: 100). */
  maxSessions?: number;
  /** Background sweeper interval in ms (default: 60 seconds). */
  sessionSweepIntervalMs?: number;
  /** Expected OAuth / JWT token audience (defaults to `${resourceOrigin}/mcp`). */
  expectedAudience?: string;
  /** When true, rejects tokens lacking an explicit matching `aud`/`audience`/`resource` claim. */
  requireExplicitAudience?: boolean;
  /** When true (or when YESSON_LOCAL_ONLY=true / YESSON_SECURITY_PRESET=local_only), refuses remote MCP HTTP startup. */
  localOnly?: boolean;
  /** Optional sliding-window rate limiter configuration (Valkey + bounded in-memory fallback). */
  rateLimit?: McpRateLimitOptions;
  /** Injectable clock for deterministic TTL tests. */
  now?: () => number;
}

export interface RunningHttpMcpServer {
  httpServer: http.Server;
  host: string;
  port: number;
  url: string;
  mcpUrl: string;
  getActiveSessionCount: () => number;
  sweepExpiredSessions: () => Promise<number>;
  close: () => Promise<void>;
}

interface ActiveMcpSession {
  sessionId: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  tokenHash: string;
  createdAtMs: number;
  lastActiveAtMs: number;
}

class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeds maximum allowed size of ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function stripTrailingSlashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  if (trimmed.length <= 7 || trimmed.slice(0, 6).toLowerCase() !== 'bearer') {
    return null;
  }
  const sep = trimmed.charCodeAt(6);
  if (sep !== 32 && sep !== 9) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

function normalizeOriginStrict(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('MCP allowed origin must not be empty');
  }
  if (trimmed === '*') {
    throw new Error('Wildcard "*" is forbidden in MCP allowedOrigins');
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'tauri://localhost' ||
    lower === 'http://tauri.localhost' ||
    lower === 'https://tauri.localhost'
  ) {
    return lower;
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'tauri:') {
    throw new Error(`Unsupported MCP origin protocol "${parsed.protocol}"`);
  }
  return parsed.protocol === 'tauri:'
    ? `tauri://${parsed.host.toLowerCase()}`
    : parsed.origin.toLowerCase();
}

function tryNormalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed === '*') return null;
  try {
    return normalizeOriginStrict(trimmed);
  } catch {
    return null;
  }
}

function extractHostnameFromHostHeader(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    if (endBracket <= 1) return null;
    return trimmed.slice(1, endBracket);
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

function normalizeHostEntry(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    return endBracket > 1 ? trimmed.slice(1, endBracket) : trimmed;
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

function isLoopbackBindHost(host: string): boolean {
  const normalized = normalizeHostEntry(host);
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

function normalizeAudience(raw: string): string {
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    const pathname = stripTrailingSlashes(parsed.pathname);
    return `${parsed.origin.toLowerCase()}${pathname}`;
  } catch {
    return stripTrailingSlashes(trimmed).toLowerCase();
  }
}

function audienceMatches(claim: unknown, expectedNormalized: string): boolean {
  if (typeof claim === 'string') {
    return normalizeAudience(claim) === expectedNormalized;
  }
  if (Array.isArray(claim)) {
    return claim.some(
      (item) => typeof item === 'string' && normalizeAudience(item) === expectedNormalized,
    );
  }
  return false;
}

function tryDecodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];
  if (!headerSeg || !payloadSeg || !sigSeg) return null;
  try {
    const header = JSON.parse(Buffer.from(headerSeg, 'base64url').toString('utf8')) as unknown;
    const payload = JSON.parse(Buffer.from(payloadSeg, 'base64url').toString('utf8')) as unknown;
    if (
      !header ||
      typeof header !== 'object' ||
      Array.isArray(header) ||
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    ) {
      return null;
    }
    const headerRec = header as Record<string, unknown>;
    if (typeof headerRec['alg'] !== 'string' && typeof headerRec['typ'] !== 'string') {
      return null;
    }
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}

function verifyAudienceBinding(params: {
  bearerToken: string;
  mePayload?: Record<string, unknown>;
  expectedAudience: string;
  requireExplicitAudience: boolean;
  nowMs: number;
}): { ok: true } | { ok: false; message: string } {
  const expectedNormalized = normalizeAudience(params.expectedAudience);
  let explicitAudienceVerified = false;

  // 1. Check JWT `aud` / `resource` / `exp` if bearer token is a JWT
  const jwtPayload = tryDecodeJwtPayload(params.bearerToken);
  if (jwtPayload) {
    if (typeof jwtPayload['exp'] === 'number') {
      const nowSec = Math.floor(params.nowMs / 1000);
      if (jwtPayload['exp'] <= nowSec) {
        return { ok: false, message: 'Bearer JWT token has expired' };
      }
    }
    const jwtAud = jwtPayload['aud'] ?? jwtPayload['resource'];
    if (jwtAud === undefined) {
      return {
        ok: false,
        message: 'Bearer JWT token is missing required audience (aud) claim for MCP resource',
      };
    }
    if (!audienceMatches(jwtAud, expectedNormalized)) {
      return {
        ok: false,
        message: 'Bearer JWT token audience does not match this MCP server resource',
      };
    }
    explicitAudienceVerified = true;
  }

  // 2. Check audience / resource claims returned by upstream token introspection / getMe()
  if (params.mePayload) {
    const botObj =
      params.mePayload['bot'] && typeof params.mePayload['bot'] === 'object'
        ? (params.mePayload['bot'] as Record<string, unknown>)
        : undefined;
    const meAud =
      params.mePayload['aud'] ??
      params.mePayload['audience'] ??
      params.mePayload['resource'] ??
      botObj?.['aud'] ??
      botObj?.['audience'] ??
      botObj?.['resource'];

    if (meAud !== undefined) {
      if (!audienceMatches(meAud, expectedNormalized)) {
        return {
          ok: false,
          message: 'Bearer token audience does not match this MCP server resource',
        };
      }
      explicitAudienceVerified = true;
    }
  }

  if (params.requireExplicitAudience && !explicitAudienceVerified) {
    return {
      ok: false,
      message: 'Token is missing required audience binding for this MCP server',
    };
  }

  return { ok: true };
}

async function readJsonBody(req: IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  const rawContentLength = req.headers['content-length'];
  if (typeof rawContentLength === 'string' && rawContentLength.trim().length > 0) {
    const declared = Number(rawContentLength.trim());
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      throw new PayloadTooLargeError(maxBodyBytes);
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBodyBytes) {
      req.resume();
      throw new PayloadTooLargeError(maxBodyBytes);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks, totalBytes).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw) as unknown;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(raw);
}

export async function createHttpMcpServer(
  options: HttpMcpServerOptions,
): Promise<RunningHttpMcpServer> {
  const effectiveLocalOnly =
    options.localOnly ??
    (process.env['YESSON_LOCAL_ONLY'] === 'true' ||
      process.env['YESSON_SECURITY_PRESET'] === 'local_only');
  if (effectiveLocalOnly) {
    throw new Error(
      'Remote MCP HTTP transport is disabled in local_only security mode; use stdio transport instead.',
    );
  }

  const apiBaseUrl = stripTrailingSlashes(options.apiBaseUrl);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 3002;
  const maxBodyBytes = Math.max(1, Math.floor(options.maxBodyBytes ?? DEFAULT_MCP_MAX_BODY_BYTES));
  const sessionIdleTtlMs = Math.max(
    1,
    Math.floor(options.sessionIdleTtlMs ?? DEFAULT_MCP_SESSION_IDLE_TTL_MS),
  );
  const sessionAbsoluteTtlMs = Math.max(
    1,
    Math.floor(options.sessionAbsoluteTtlMs ?? DEFAULT_MCP_SESSION_ABSOLUTE_TTL_MS),
  );
  const maxSessions = Math.max(1, Math.floor(options.maxSessions ?? DEFAULT_MCP_MAX_SESSIONS));
  const sessionSweepIntervalMs = Math.max(
    50,
    Math.floor(options.sessionSweepIntervalMs ?? DEFAULT_MCP_SWEEP_INTERVAL_MS),
  );
  const requireExplicitAudience = Boolean(options.requireExplicitAudience);
  const nowFn = options.now ?? (() => Date.now());
  const rateLimiter = new McpHttpRateLimiter({
    valkeyUrl: options.rateLimit?.valkeyUrl ?? process.env['VALKEY_URL'],
    ...(options.rateLimit ?? {}),
    now: options.rateLimit?.now ?? nowFn,
  });

  const configuredAllowedOrigins = options.allowedOrigins
    ? Array.from(new Set(options.allowedOrigins.map(normalizeOriginStrict)))
    : null;

  const sessions = new Map<string, ActiveMcpSession>();

  let resolvedBaseUrl = options.resourceBaseUrl
    ? stripTrailingSlashes(options.resourceBaseUrl)
    : '';
  let allowedOriginSet = new Set<string>(configuredAllowedOrigins ?? []);
  const allowedHostSet = new Set<string>();

  const seedAllowedHosts = (baseUrl: string): void => {
    if (options.allowedHosts && options.allowedHosts.length > 0) {
      for (const h of options.allowedHosts) {
        const norm = normalizeHostEntry(h);
        if (norm) allowedHostSet.add(norm);
      }
      return;
    }
    if (baseUrl) {
      try {
        allowedHostSet.add(normalizeHostEntry(new URL(baseUrl).hostname));
      } catch {
        // ignore invalid resourceBaseUrl
      }
    }
    const boundNorm = normalizeHostEntry(host);
    if (isLoopbackBindHost(boundNorm) || boundNorm === '0.0.0.0' || boundNorm === '::') {
      allowedHostSet.add('127.0.0.1');
      allowedHostSet.add('localhost');
      allowedHostSet.add('::1');
    } else if (boundNorm) {
      allowedHostSet.add(boundNorm);
    }
  };

  const isSessionExpired = (session: ActiveMcpSession, nowMs: number): boolean => {
    return (
      nowMs - session.lastActiveAtMs > sessionIdleTtlMs ||
      nowMs - session.createdAtMs > sessionAbsoluteTtlMs
    );
  };

  const evictSession = async (sessionId: string): Promise<void> => {
    const existing = sessions.get(sessionId);
    if (!existing) return;
    sessions.delete(sessionId);
    try {
      await existing.transport.close();
    } catch {
      // ignore close errors during eviction
    }
    try {
      await existing.server.close();
    } catch {
      // ignore close errors during eviction
    }
  };

  const sweepExpiredSessions = async (): Promise<number> => {
    const nowMs = nowFn();
    const expiredIds: string[] = [];
    for (const [sid, session] of sessions.entries()) {
      if (isSessionExpired(session, nowMs)) {
        expiredIds.push(sid);
      }
    }
    for (const sid of expiredIds) {
      await evictSession(sid);
    }
    return expiredIds.length;
  };

  const sweepTimer = setInterval(() => {
    void sweepExpiredSessions();
  }, sessionSweepIntervalMs);
  sweepTimer.unref();

  const httpServer = http.createServer(async (req, res) => {
    try {
      const resourceOrigin = resolvedBaseUrl || `http://${host}:${requestedPort}`;
      const expectedAudience = options.expectedAudience ?? `${resourceOrigin}/mcp`;
      const resourceMetadataUrl = `${resourceOrigin}/.well-known/oauth-protected-resource`;

      // Baseline security headers (never emit wildcard Access-Control-Allow-Origin: *)
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
      res.setHeader('vary', 'Origin');

      // 1. DNS-rebinding Host header validation
      const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
      if (hostHeader !== undefined) {
        const reqHostname = extractHostnameFromHostHeader(hostHeader);
        if (!reqHostname || (allowedHostSet.size > 0 && !allowedHostSet.has(reqHostname))) {
          sendJson(res, 403, {
            error: 'forbidden_host',
            message: 'Host header is not allowed (DNS-rebinding protection)',
          });
          return;
        }
      }

      // 2. Strict Origin header validation (DNS-rebinding defense) + allowlisted CORS
      const rawOrigin = Array.isArray(req.headers.origin)
        ? req.headers.origin[0]
        : req.headers.origin;
      if (rawOrigin !== undefined) {
        const normalizedOrigin = tryNormalizeOrigin(rawOrigin);
        if (!normalizedOrigin || !allowedOriginSet.has(normalizedOrigin)) {
          sendJson(res, 403, {
            error: 'forbidden_origin',
            message: 'Origin header is not in the MCP allowed origins list',
          });
          return;
        }
        res.setHeader('access-control-allow-origin', normalizedOrigin);
        res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader(
          'access-control-allow-headers',
          'Authorization, Content-Type, Accept, Mcp-Session-Id, Last-Event-ID',
        );
        res.setHeader('access-control-expose-headers', 'Mcp-Session-Id');
      }

      if (req.method === 'OPTIONS') {
        if (rawOrigin === undefined) {
          sendJson(res, 403, {
            error: 'forbidden_origin',
            message: 'CORS preflight requires an allowlisted Origin header',
          });
          return;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url ?? '/', resourceOrigin);
      const pathname = reqUrl.pathname;

      if (pathname === '/health' && req.method === 'GET') {
        sendJson(res, 200, {
          status: 'ok',
          service: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
          transport: 'streamable-http',
        });
        return;
      }

      // RFC 9728 Protected Resource Metadata (OAuth 2.1 discovery for Streamable HTTP MCP clients)
      // Supports both root `/.well-known/oauth-protected-resource` and RFC 9728 §3.1 path-insertion `/mcp`.
      if (
        (pathname === '/.well-known/oauth-protected-resource' ||
          pathname === '/.well-known/oauth-protected-resource/mcp') &&
        req.method === 'GET'
      ) {
        sendJson(res, 200, {
          resource: expectedAudience,
          authorization_servers: [apiBaseUrl],
          bearer_methods_supported: ['header'],
          resource_documentation: `${apiBaseUrl}/docs/api`,
          scopes_supported: [
            'read_content',
            'insert_content',
            'update_content',
            'read_comments',
            'insert_comments',
            'read_retrieval',
            'read_user_info_no_email',
            'read_user_info_with_email',
          ],
          default_read_only_scopes: ['read_content', 'read_comments', 'read_retrieval'],
        });
        return;
      }

      // RFC 8414 OAuth 2.1 Authorization Server Metadata
      if (pathname === '/.well-known/oauth-authorization-server' && req.method === 'GET') {
        sendJson(res, 200, {
          issuer: apiBaseUrl,
          authorization_endpoint: `${apiBaseUrl}/oauth/authorize`,
          token_endpoint: `${apiBaseUrl}/oauth/token`,
          revocation_endpoint: `${apiBaseUrl}/oauth/revoke`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
          scopes_supported: [
            'read_content',
            'insert_content',
            'update_content',
            'read_comments',
            'insert_comments',
            'read_retrieval',
            'read_user_info_no_email',
            'read_user_info_with_email',
          ],
          default_read_only_scopes: ['read_content', 'read_comments', 'read_retrieval'],
        });
        return;
      }

      if (pathname !== '/mcp') {
        sendJson(res, 404, {
          error: 'not_found',
          message: `Route ${req.method} ${pathname} not found`,
        });
        return;
      }

      // 2b. Pre-auth IP sliding-window rate limit for MCP HTTP requests (BUG-040).
      // Key strictly by client IP BEFORE authenticating the Bearer token so an attacker
      // rotating random invalid Bearer tokens cannot bypass the rate limit.
      const clientIp = req.socket.remoteAddress?.trim() || '127.0.0.1';
      const rlDecision = await rateLimiter.consume(`ip:${clientIp}`);
      res.setHeader('x-ratelimit-limit', String(rlDecision.limit));
      res.setHeader('x-ratelimit-remaining', String(rlDecision.remaining));
      res.setHeader('x-ratelimit-reset', String(Math.ceil(rlDecision.resetAtMs / 1_000)));
      if (!rlDecision.allowed) {
        sendJson(
          res,
          429,
          {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: `Rate limit exceeded. Retry after ${rlDecision.retryAfterSeconds} second(s).`,
            },
            id: null,
          },
          { 'retry-after': String(rlDecision.retryAfterSeconds) },
        );
        return;
      }

      // 3. Authenticate Bearer token & enforce audience binding
      const bearerToken = extractBearer(req.headers.authorization);
      if (!bearerToken) {
        sendJson(
          res,
          401,
          {
            error: 'unauthorized',
            message: 'Missing Authorization: Bearer <token> header',
          },
          {
            'www-authenticate': `Bearer realm="yesson-mcp", resource_metadata="${resourceMetadataUrl}"`,
          },
        );
        return;
      }

      // Fail closed immediately if a JWT bearer token targets the wrong audience
      const preAudienceCheck = verifyAudienceBinding({
        bearerToken,
        expectedAudience,
        requireExplicitAudience: false,
        nowMs: nowFn(),
      });
      if (!preAudienceCheck.ok) {
        sendJson(
          res,
          401,
          {
            error: 'invalid_token',
            message: preAudienceCheck.message,
          },
          {
            'www-authenticate': `Bearer realm="yesson-mcp", error="invalid_token", resource_metadata="${resourceMetadataUrl}"`,
          },
        );
        return;
      }

      const apiClient = new YessonPublicApiClient({
        apiBaseUrl,
        token: bearerToken,
        retrievalChannel: 'mcp_http',
        ...(options.notionVersion ? { notionVersion: options.notionVersion } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });

      let mePayload: Record<string, unknown>;
      try {
        mePayload = await apiClient.getMe();
      } catch (err) {
        const status = err instanceof YessonApiClientError && err.status === 403 ? 403 : 401;
        sendJson(
          res,
          status,
          {
            error: err instanceof YessonApiClientError ? err.code : 'unauthorized',
            message: err instanceof Error ? err.message : 'Invalid or revoked Bearer token',
          },
          status === 401
            ? {
                'www-authenticate': `Bearer realm="yesson-mcp", error="invalid_token", resource_metadata="${resourceMetadataUrl}"`,
              }
            : {},
        );
        return;
      }

      const postAudienceCheck = verifyAudienceBinding({
        bearerToken,
        mePayload,
        expectedAudience,
        requireExplicitAudience,
        nowMs: nowFn(),
      });
      if (!postAudienceCheck.ok) {
        sendJson(
          res,
          401,
          {
            error: 'invalid_token',
            message: postAudienceCheck.message,
          },
          {
            'www-authenticate': `Bearer realm="yesson-mcp", error="invalid_token", resource_metadata="${resourceMetadataUrl}"`,
          },
        );
        return;
      }

      const tokenHash = hashToken(bearerToken);
      const rawSessionId = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(rawSessionId) ? rawSessionId[0] : rawSessionId;

      if (req.method === 'POST') {
        let parsedBody: unknown;
        try {
          parsedBody = await readJsonBody(req, maxBodyBytes);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, {
              jsonrpc: '2.0',
              error: { code: -32000, message: err.message },
              id: null,
            });
            return;
          }
          sendJson(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32700, message: 'Parse error: invalid JSON body' },
            id: null,
          });
          return;
        }

        if (sessionId) {
          const existing = sessions.get(sessionId);
          const nowMs = nowFn();
          if (!existing || existing.tokenHash !== tokenHash) {
            sendJson(res, 404, {
              jsonrpc: '2.0',
              error: { code: -32001, message: 'Session not found' },
              id: null,
            });
            return;
          }
          if (isSessionExpired(existing, nowMs)) {
            await evictSession(sessionId);
            sendJson(res, 404, {
              jsonrpc: '2.0',
              error: { code: -32001, message: 'Session expired' },
              id: null,
            });
            return;
          }
          existing.lastActiveAtMs = nowMs;
          await existing.transport.handleRequest(req, res, parsedBody);
          return;
        }

        if (!isInitializeRequest(parsedBody)) {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Bad Request: missing Mcp-Session-Id or initialize request',
            },
            id: null,
          });
          return;
        }

        await sweepExpiredSessions();
        if (sessions.size >= maxSessions) {
          sendJson(res, 429, {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: `Too many concurrent MCP sessions (limit: ${maxSessions})`,
            },
            id: null,
          });
          return;
        }

        const mcpServer = createYessonMcpServer(apiClient);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: (sid) => {
            const nowMs = nowFn();
            sessions.set(sid, {
              sessionId: sid,
              server: mcpServer,
              transport,
              tokenHash,
              createdAtMs: nowMs,
              lastActiveAtMs: nowMs,
            });
          },
        });

        transport.onclose = () => {
          if (transport.sessionId) {
            sessions.delete(transport.sessionId);
          }
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
        return;
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!sessionId) {
          sendJson(res, 400, {
            error: 'validation_error',
            message: 'Mcp-Session-Id header is required',
          });
          return;
        }
        const existing = sessions.get(sessionId);
        const nowMs = nowFn();
        if (!existing || existing.tokenHash !== tokenHash) {
          sendJson(res, 404, { error: 'not_found', message: 'Session not found' });
          return;
        }
        if (isSessionExpired(existing, nowMs)) {
          await evictSession(sessionId);
          sendJson(res, 404, { error: 'not_found', message: 'Session expired' });
          return;
        }
        existing.lastActiveAtMs = nowMs;
        await existing.transport.handleRequest(req, res);
        if (req.method === 'DELETE') {
          await evictSession(sessionId);
        }
        return;
      }

      sendJson(res, 405, {
        error: 'method_not_allowed',
        message: `Method ${req.method} not allowed`,
      });
    } catch (err) {
      if (!res.headersSent) {
        const isProd = process.env['NODE_ENV'] === 'production';
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: isProd
              ? 'Internal MCP server error'
              : err instanceof Error
                ? err.message
                : 'Internal MCP server error',
          },
          id: null,
        });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const boundPort = addr.port;
  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const url = `http://${formattedHost}:${boundPort}`;
  if (!resolvedBaseUrl) {
    resolvedBaseUrl = url;
  }
  if (!configuredAllowedOrigins) {
    allowedOriginSet = new Set([normalizeOriginStrict(resolvedBaseUrl)]);
  }
  seedAllowedHosts(resolvedBaseUrl);

  return {
    httpServer,
    host,
    port: boundPort,
    url,
    mcpUrl: `${url}/mcp`,
    getActiveSessionCount: () => sessions.size,
    sweepExpiredSessions,
    close: async () => {
      clearInterval(sweepTimer);
      rateLimiter.close();
      for (const sid of Array.from(sessions.keys())) {
        await evictSession(sid);
      }
      sessions.clear();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}
