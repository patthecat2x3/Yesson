import type { IncomingHttpHeaders } from 'node:http';
import { createApiError } from '@yesson/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ipMatchesAnyCidr, parseCidrRule } from './http-hardening.js';

const LOOPBACK_CIDR_RULES = [parseCidrRule('127.0.0.0/8'), parseCidrRule('::1/128')] as const;

export const LOCAL_ONLY_FORBIDDEN_PROXY_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
] as const;

const TAURI_LOCAL_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

export function isLoopbackIpAddress(rawIp: string | undefined | null): boolean {
  if (!rawIp) return false;
  const trimmed = rawIp.trim();
  if (!trimmed) return false;
  return ipMatchesAnyCidr(trimmed, LOOPBACK_CIDR_RULES);
}

export function extractHostnameFromHostHeader(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1) return null;
    return trimmed.slice(1, closeIdx);
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

export function isLoopbackHostname(rawHostname: string | undefined | null): boolean {
  if (!rawHostname) return false;
  const normalized = rawHostname.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1') {
    return true;
  }
  if (normalized === '[::1]') {
    return true;
  }
  return isLoopbackIpAddress(normalized);
}

export function isLoopbackOrUnixSocketHost(host: string | undefined | null): boolean {
  if (!host) return false;
  const trimmed = host.trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('unix:') ||
    trimmed.startsWith('\\\\.\\pipe\\')
  ) {
    return true;
  }
  return isLoopbackHostname(trimmed);
}

export function assertLocalOnlyBootSafe(host: string, localOnly: boolean): void {
  if (!localOnly) return;
  if (!isLoopbackOrUnixSocketHost(host)) {
    throw new Error(
      `Local-only mode refuses to boot on non-loopback HOST "${host}". Bind strictly to 127.0.0.1, ::1, localhost, or a Unix socket.`,
    );
  }
}

export function isLoopbackOrigin(rawOrigin: string | undefined | null): boolean {
  if (!rawOrigin) return false;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed === '*') {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (TAURI_LOCAL_ORIGINS.has(lower)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return isLoopbackHostname(parsed.hostname);
}

export function detectProxyHeaders(headers: IncomingHttpHeaders): string[] {
  const present: string[] = [];
  for (const name of LOCAL_ONLY_FORBIDDEN_PROXY_HEADERS) {
    const val = headers[name];
    if (typeof val === 'string' && val.trim().length > 0) {
      present.push(name);
    } else if (Array.isArray(val) && val.some((entry) => entry.trim().length > 0)) {
      present.push(name);
    }
  }
  return present;
}

function firstHeaderString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export interface RemoteSessionCheckResult {
  isRemote: boolean;
  reason?: string;
}

/**
 * Determines whether a request originates from a remote (non-loopback) session,
 * passed through a reverse proxy, or targets a non-loopback server interface.
 * Used to forbid toggling `local_only` mode from any remote session (`403`).
 */
export function isRemoteRequest(
  request: FastifyRequest,
  options: { serverHost?: string; sessionIpAddress?: string | null } = {},
): RemoteSessionCheckResult {
  if (options.serverHost && !isLoopbackOrUnixSocketHost(options.serverHost)) {
    return { isRemote: true, reason: 'non_loopback_server_host' };
  }

  const proxyHeaders = detectProxyHeaders(request.headers);
  if (proxyHeaders.length > 0) {
    return { isRemote: true, reason: `proxy_headers_present:${proxyHeaders.join(',')}` };
  }

  const socketAddr = request.socket?.remoteAddress;
  if (socketAddr && !isLoopbackIpAddress(socketAddr)) {
    return { isRemote: true, reason: 'non_loopback_remote_address' };
  }

  if (request.ip && !isLoopbackIpAddress(request.ip)) {
    return { isRemote: true, reason: 'non_loopback_client_ip' };
  }

  const hostHeader = firstHeaderString(request.headers.host);
  if (hostHeader !== undefined) {
    const hostname = extractHostnameFromHostHeader(hostHeader);
    if (!isLoopbackHostname(hostname)) {
      return { isRemote: true, reason: 'non_loopback_host_header' };
    }
  }

  const originHeader = firstHeaderString(request.headers.origin);
  if (originHeader !== undefined && !isLoopbackOrigin(originHeader)) {
    return { isRemote: true, reason: 'non_loopback_origin_header' };
  }

  const refererHeader = firstHeaderString(request.headers.referer);
  if (refererHeader !== undefined && !isLoopbackOrigin(refererHeader)) {
    return { isRemote: true, reason: 'non_loopback_referer_header' };
  }

  if (options.sessionIpAddress && !isLoopbackIpAddress(options.sessionIpAddress)) {
    return { isRemote: true, reason: 'non_loopback_session_ip' };
  }

  return { isRemote: false };
}

export type LocalOnlyDisabledSurface = 'public_api' | 'remote_mcp_http' | 'publish_to_web';

export function classifyDisabledLocalOnlySurface(
  url: string,
  method: string,
): LocalOnlyDisabledSurface | null {
  const pathOnly = (url.split('?')[0] ?? url).toLowerCase();
  const upperMethod = method.toUpperCase();

  // Disable /v1/* Notion-compatible Public REST API
  if (pathOnly === '/v1' || pathOnly.startsWith('/v1/')) {
    return 'public_api';
  }

  // Disable remote MCP HTTP / OAuth discovery surfaces if mounted
  if (
    pathOnly === '/mcp' ||
    pathOnly.startsWith('/mcp/') ||
    pathOnly.startsWith('/.well-known/oauth-')
  ) {
    return 'remote_mcp_http';
  }

  // Disable Publish-to-Web public read/search/comment/render routes and publishing mutations
  if (
    pathOnly === '/public' ||
    pathOnly.startsWith('/public/') ||
    pathOnly === '/api/public' ||
    pathOnly.startsWith('/api/public/') ||
    pathOnly === '/public-data' ||
    pathOnly.startsWith('/public-data/')
  ) {
    return 'publish_to_web';
  }

  if (
    (upperMethod === 'PUT' || upperMethod === 'POST') &&
    /^\/(?:api\/)?pages\/[^/]+\/publish(?:\/|$)/.test(pathOnly)
  ) {
    return 'publish_to_web';
  }

  return null;
}

export interface LocalOnlyGuardOptions {
  isLocalOnlyActive: () => boolean;
}

function rejectLocalOnly(
  request: FastifyRequest,
  reply: FastifyReply,
  message: string,
  details: Record<string, unknown>,
): FastifyReply {
  const envelope = createApiError(403, 'forbidden', message, {
    requestId: request.id,
    details,
  });
  return reply.status(403).send(envelope);
}

/**
 * Architecture-level `Local-only` transport guard (`ADR-0008` / `ISS-04`).
 * Runs at `onRequest` before CORS, auth, or route handlers whenever `local_only`
 * is active, enforcing loopback-only traffic, rejecting proxy headers and
 * non-loopback Host/Origin/Referer headers, and disabling `/v1/*`, remote MCP
 * HTTP, and Publish-to-Web surfaces.
 */
export function registerLocalOnlyGuard(app: FastifyInstance, options: LocalOnlyGuardOptions): void {
  app.addHook('onRequest', async (request, reply) => {
    if (!options.isLocalOnlyActive()) {
      return;
    }

    // 1. Reject any reverse-proxy / forwarding headers unconditionally
    const proxyHeaders = detectProxyHeaders(request.headers);
    if (proxyHeaders.length > 0) {
      return rejectLocalOnly(
        request,
        reply,
        `Proxy forwarding headers (${proxyHeaders.join(', ')}) are forbidden in local_only mode`,
        {
          reason: 'local_only_proxy_header_rejected',
          headers: proxyHeaders,
        },
      );
    }

    // 2. Reject non-loopback client socket / IP addresses
    const socketAddr = request.socket?.remoteAddress;
    if (socketAddr && !isLoopbackIpAddress(socketAddr)) {
      return rejectLocalOnly(
        request,
        reply,
        'Non-loopback client connections are forbidden in local_only mode',
        { reason: 'local_only_non_loopback_client' },
      );
    }
    if (request.ip && !isLoopbackIpAddress(request.ip)) {
      return rejectLocalOnly(
        request,
        reply,
        'Non-loopback client connections are forbidden in local_only mode',
        { reason: 'local_only_non_loopback_client' },
      );
    }

    // 3. Reject non-loopback Host headers (DNS-rebinding defense)
    const hostHeader = firstHeaderString(request.headers.host);
    if (hostHeader !== undefined) {
      const hostname = extractHostnameFromHostHeader(hostHeader);
      if (!isLoopbackHostname(hostname)) {
        return rejectLocalOnly(
          request,
          reply,
          `Non-loopback Host header "${hostHeader}" is forbidden in local_only mode`,
          { reason: 'local_only_non_loopback_host' },
        );
      }
    }

    // 4. Reject non-loopback Origin / Referer headers
    const originHeader = firstHeaderString(request.headers.origin);
    if (originHeader !== undefined && !isLoopbackOrigin(originHeader)) {
      return rejectLocalOnly(
        request,
        reply,
        `Non-loopback Origin header "${originHeader}" is forbidden in local_only mode`,
        { reason: 'local_only_non_loopback_origin' },
      );
    }

    const refererHeader = firstHeaderString(request.headers.referer);
    if (refererHeader !== undefined && !isLoopbackOrigin(refererHeader)) {
      return rejectLocalOnly(
        request,
        reply,
        'Non-loopback Referer header is forbidden in local_only mode',
        { reason: 'local_only_non_loopback_origin' },
      );
    }

    // 5. Disable /v1/*, remote MCP HTTP, and Publish-to-Web surfaces
    const disabledSurface = classifyDisabledLocalOnlySurface(request.url, request.method);
    if (disabledSurface) {
      const surfaceLabel =
        disabledSurface === 'public_api'
          ? 'Public REST API (/v1/*)'
          : disabledSurface === 'remote_mcp_http'
            ? 'Remote MCP HTTP transport'
            : 'Publish-to-Web';
      return rejectLocalOnly(
        request,
        reply,
        `${surfaceLabel} is disabled while local_only security mode is active`,
        {
          reason: 'local_only_surface_disabled',
          surface: disabledSurface,
        },
      );
    }
  });
}
