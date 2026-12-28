import crypto from 'node:crypto';
import type { HostAdminAuthMethod } from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { parseCookieHeader } from '../security/http-hardening.js';
import {
  detectProxyHeaders,
  extractHostnameFromHostHeader,
  isLoopbackHostname,
  isLoopbackIpAddress,
  isLoopbackOrigin,
} from '../security/local-only-guard.js';

export const HOST_ADMIN_TOKEN_HEADER = 'x-host-admin-token';
export const HOST_ADMIN_IPC_HEADER = 'x-yesson-host-ipc';

const WORKSPACE_SESSION_COOKIE_NAMES = [
  'better-auth.session_token',
  '__Secure-better-auth.session_token',
] as const;

export interface HostAdminAuthContext {
  authMethod: HostAdminAuthMethod;
  clientIp: string;
  isLoopback: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    hostAdminAuth: HostAdminAuthContext | null;
  }
}

export interface HostAdminGuardOptions {
  /** Explicit high-entropy `HOST_ADMIN_TOKEN` (if configured). */
  hostAdminToken?: string | undefined;
  /** Allow verified local loopback IPC (`X-Yesson-Host-Ipc: 1`) when no token is configured. */
  allowLoopbackIpc: boolean;
  /** Require loopback-only origin/socket (no proxy headers) even when using `HOST_ADMIN_TOKEN`. */
  isLoopbackOnlyEnforced: () => boolean;
  /** Allowed browser origins (for Hosting Portal requests authenticated with `HOST_ADMIN_TOKEN`). */
  allowedOrigins?: readonly string[] | undefined;
}

function firstHeaderValue(raw: string | string[] | undefined): string | undefined {
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) return raw[0]?.trim();
  return undefined;
}

function constantTimeTokenMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    // Perform a dummy comparison of equal length to avoid timing leak on length mismatch
    crypto.timingSafeEqual(b, b);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function extractPresentedHostToken(request: FastifyRequest): string | null {
  const directHeader = firstHeaderValue(request.headers[HOST_ADMIN_TOKEN_HEADER]);
  if (directHeader && directHeader.length > 0) {
    return directHeader;
  }

  const authHeader = firstHeaderValue(request.headers.authorization);
  if (authHeader && /^bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^bearer\s+/i, '').trim();
    if (token.length > 0) {
      return token;
    }
  }

  return null;
}

function hasWorkspaceAuthArtifacts(request: FastifyRequest): boolean {
  if (request.authSession) {
    return true;
  }
  const cookies = parseCookieHeader(request.headers.cookie);
  for (const cookieName of WORKSPACE_SESSION_COOKIE_NAMES) {
    const val = cookies.get(cookieName);
    if (val && val.trim().length > 0) {
      return true;
    }
  }
  const spoofHeader = firstHeaderValue(request.headers['x-actor-id']);
  if (spoofHeader && spoofHeader.length > 0) {
    return true;
  }
  return false;
}

function isLocalUnixSocketOrPipe(request: FastifyRequest): boolean {
  const socket = request.raw.socket as
    { remoteAddress?: string; server?: { address?: () => unknown } } | undefined;
  const serverAddr = socket?.server?.address?.();
  return typeof serverAddr === 'string' && serverAddr.length > 0 && !socket?.remoteAddress;
}

function checkStrictLoopbackRequest(request: FastifyRequest): {
  ok: boolean;
  reason?: string;
} {
  const proxyHeaders = detectProxyHeaders(request.headers);
  if (proxyHeaders.length > 0) {
    return { ok: false, reason: `proxy_headers_present:${proxyHeaders.join(',')}` };
  }

  if (isLocalUnixSocketOrPipe(request)) {
    return { ok: true };
  }

  const socketAddr = request.socket?.remoteAddress;
  if (socketAddr && !isLoopbackIpAddress(socketAddr)) {
    return { ok: false, reason: 'non_loopback_remote_address' };
  }

  if (request.ip && !isLoopbackIpAddress(request.ip)) {
    return { ok: false, reason: 'non_loopback_client_ip' };
  }

  const hostHeader = firstHeaderValue(request.headers.host);
  if (hostHeader !== undefined) {
    const hostname = extractHostnameFromHostHeader(hostHeader);
    if (!isLoopbackHostname(hostname)) {
      return { ok: false, reason: 'non_loopback_host_header' };
    }
  }

  return { ok: true };
}

function enforceBrowserOriginSafety(
  request: FastifyRequest,
  allowedOrigins: ReadonlySet<string>,
): void {
  const originHeader = firstHeaderValue(request.headers.origin);
  const secFetchSite = firstHeaderValue(request.headers['sec-fetch-site'])?.toLowerCase();
  if (secFetchSite === 'cross-site') {
    throw new HttpError(403, 'forbidden', 'Cross-site requests to /host-admin/* are forbidden', {
      reason: 'host_admin_origin_rejected',
      sec_fetch_site: secFetchSite,
    });
  }
  if (secFetchSite === 'same-site') {
    const isOriginAllowed =
      originHeader !== undefined &&
      (isLoopbackOrigin(originHeader) || allowedOrigins.has(originHeader.toLowerCase()));
    if (!isOriginAllowed) {
      throw new HttpError(403, 'forbidden', 'Cross-site requests to /host-admin/* are forbidden', {
        reason: 'host_admin_origin_rejected',
        sec_fetch_site: secFetchSite,
      });
    }
  }

  if (originHeader !== undefined) {
    const normalized = originHeader.toLowerCase();
    const isAllowed = isLoopbackOrigin(originHeader) || allowedOrigins.has(normalized);
    if (!isAllowed) {
      throw new HttpError(403, 'forbidden', 'Origin is not permitted on /host-admin/*', {
        reason: 'host_admin_origin_rejected',
      });
    }
  }

  const refererHeader = firstHeaderValue(request.headers.referer);
  if (refererHeader !== undefined) {
    let refererOrigin: string | null = null;
    try {
      refererOrigin = new URL(refererHeader).origin.toLowerCase();
    } catch {
      refererOrigin = null;
    }
    const isAllowed =
      isLoopbackOrigin(refererHeader) ||
      (refererOrigin !== null && allowedOrigins.has(refererOrigin));
    if (!isAllowed) {
      throw new HttpError(403, 'forbidden', 'Referer is not permitted on /host-admin/*', {
        reason: 'host_admin_origin_rejected',
      });
    }
  }
}

/**
 * Enforces the ADR-0009 machine-level Host Control-Plane Trust Boundary on `/host-admin/*`.
 *
 * Security invariants:
 * 1. Workspace session cookies (`better-auth.session_token`, `__Secure-better-auth.session_token`)
 *    and `x-actor-id` headers NEVER authenticate `/host-admin/*` — callers presenting them
 *    without a valid `HOST_ADMIN_TOKEN` receive `403 Forbidden`.
 * 2. Tokens in URL query strings are strictly rejected (`401`).
 * 3. Only constant-time verified `HOST_ADMIN_TOKEN` (`Authorization: Bearer` / `X-Host-Admin-Token`)
 *    or verified local IPC (Unix socket / Windows named pipe, or explicitly enabled loopback IPC
 *    with `X-Yesson-Host-Ipc: 1`, zero proxy headers, and zero workspace cookies) is accepted.
 * 4. Anonymous requests with no host credentials fail closed with `401 Unauthorized`.
 */
export function authenticateHostAdminRequest(
  request: FastifyRequest,
  options: HostAdminGuardOptions,
): HostAdminAuthContext {
  const allowedOriginSet = new Set(
    (options.allowedOrigins ?? []).map((o) => o.trim().toLowerCase()),
  );

  // 1. Block cross-site / untrusted browser origins immediately
  enforceBrowserOriginSafety(request, allowedOriginSet);

  // 2. Reject tokens passed in URL query string to prevent log/Referer leakage
  const query = request.query as Record<string, unknown> | undefined;
  if (typeof query?.['host_admin_token'] === 'string' || typeof query?.['token'] === 'string') {
    throw new HttpError(
      401,
      'unauthorized',
      'Host admin tokens must be passed in Authorization or X-Host-Admin-Token headers, never in query parameters',
      { reason: 'host_admin_query_token_forbidden' },
    );
  }

  const loopbackCheck = checkStrictLoopbackRequest(request);
  const loopbackOnly = options.isLoopbackOnlyEnforced();
  const presentedToken = extractPresentedHostToken(request);

  // 3. Explicit HOST_ADMIN_TOKEN authentication channel
  if (presentedToken !== null) {
    const configuredToken = options.hostAdminToken;
    if (!configuredToken || !constantTimeTokenMatch(presentedToken, configuredToken)) {
      throw new HttpError(401, 'unauthorized', 'Invalid host admin token', {
        reason: 'host_admin_token_invalid',
      });
    }

    if (loopbackOnly && !loopbackCheck.ok) {
      throw new HttpError(
        403,
        'forbidden',
        'Host admin access is restricted to direct loopback connections',
        { reason: 'host_admin_loopback_required', detail: loopbackCheck.reason },
      );
    }

    return {
      authMethod: 'host_token',
      clientIp: request.ip || '127.0.0.1',
      isLoopback: loopbackCheck.ok,
    };
  }

  // 4. Unconditionally reject Workspace Owners, Workspace Admins, Members, and spoofed actors (403)
  if (hasWorkspaceAuthArtifacts(request)) {
    throw new HttpError(
      403,
      'forbidden',
      'Workspace session cookies cannot access /host-admin/*; authenticate with HOST_ADMIN_TOKEN or local host IPC',
      { reason: 'host_admin_workspace_cookie_forbidden' },
    );
  }

  // 5. Local IPC / Loopback channel (Unix socket / named pipe, OR explicit loopback IPC without token)
  const isUnixIpc = isLocalUnixSocketOrPipe(request);
  const hasIpcHeader = firstHeaderValue(request.headers[HOST_ADMIN_IPC_HEADER]) === '1';
  const eligibleForLoopbackIpc =
    isUnixIpc || (options.allowLoopbackIpc && !options.hostAdminToken && hasIpcHeader);

  if (eligibleForLoopbackIpc) {
    if (!loopbackCheck.ok) {
      throw new HttpError(
        403,
        'forbidden',
        'Local host IPC requires a direct loopback connection with zero proxy forwarding headers',
        { reason: 'host_admin_loopback_required', detail: loopbackCheck.reason },
      );
    }

    const originHeader = firstHeaderValue(request.headers.origin);
    if (originHeader !== undefined && !isLoopbackOrigin(originHeader)) {
      throw new HttpError(403, 'forbidden', 'Non-loopback Origin is forbidden for local host IPC', {
        reason: 'host_admin_origin_rejected',
      });
    }

    return {
      authMethod: 'local_ipc',
      clientIp: request.ip || '127.0.0.1',
      isLoopback: true,
    };
  }

  // 6. Fail closed on anonymous requests (401)
  throw new HttpError(
    401,
    'unauthorized',
    'Host admin authentication required (provide HOST_ADMIN_TOKEN or local host IPC)',
    { reason: 'host_admin_auth_required' },
  );
}

export function registerHostAdminGuardHook(
  app: FastifyInstance,
  options: HostAdminGuardOptions,
): void {
  if (!app.hasRequestDecorator('hostAdminAuth')) {
    app.decorateRequest('hostAdminAuth', null);
  }

  app.addHook('preHandler', async (request) => {
    request.hostAdminAuth = authenticateHostAdminRequest(request, options);
  });
}
