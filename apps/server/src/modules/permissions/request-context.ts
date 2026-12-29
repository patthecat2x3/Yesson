import { type AuthSessionResponse, isUuidV7 } from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { isReservedBackendPath } from '../hosting/static-web.js';
import type { AuthAdapter } from '../identity/auth-adapter.js';
import { fastifyHeadersToWebHeaders } from '../identity/routes.js';

declare module 'fastify' {
  interface FastifyRequest {
    authSession: AuthSessionResponse | null;
    actorId: string | null;
    isPublicLinkRequest: boolean;
    allowActorSpoofing: boolean;
  }
}

const PUBLIC_ROUTE_PREFIXES = [
  '/health',
  '/v1/',
  '/scim/v2',
  '/openapi.json',
  '/docs/api',
  '/api/auth/',
  '/oauth/token',
  '/oauth/revoke',
  '/public/',
  '/api/public/',
  '/public-data/',
] as const;

const PROTECTED_AUTH_PREFIXES = ['/api/auth/sessions', '/api/auth/mfa/'] as const;

function isHostAdminRoute(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
  return pathOnly === '/host-admin' || pathOnly.startsWith('/host-admin/');
}

function isDedicatedBearerRoute(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
  return (
    (pathOnly.startsWith('/v1/') && pathOnly !== '/v1/meta') ||
    pathOnly === '/scim/v2' ||
    pathOnly.startsWith('/scim/v2/') ||
    pathOnly === '/oauth/token' ||
    pathOnly === '/oauth/revoke' ||
    isHostAdminRoute(pathOnly)
  );
}

function isProtectedAuthRoute(pathOnly: string): boolean {
  return PROTECTED_AUTH_PREFIXES.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(prefix),
  );
}

function isPublicRoute(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
  // Authenticated session & MFA management routes under `/api/auth/` must never bypass `requireAuth`.
  if (isProtectedAuthRoute(pathOnly)) {
    return false;
  }
  // Authenticated mutations on published pages must never bypass `requireAuth`.
  if (
    (pathOnly.startsWith('/api/public/') || pathOnly.startsWith('/public-data/')) &&
    (pathOnly.endsWith('/duplicate') || pathOnly.endsWith('/content'))
  ) {
    return false;
  }
  return PUBLIC_ROUTE_PREFIXES.some((prefix) => pathOnly === prefix || pathOnly.startsWith(prefix));
}

function isSignedBlobFetchRequest(request: FastifyRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return false;
  }
  const pathOnly = request.url.split('?')[0] ?? request.url;
  if (!pathOnly.startsWith('/internal/blobs/')) {
    return false;
  }
  const query = request.query as Record<string, unknown> | undefined;
  const hasToken = typeof query?.['token'] === 'string' && query['token'].trim().length > 0;
  const hasSignedUrl =
    typeof query?.['exp'] === 'string' &&
    query['exp'].trim().length > 0 &&
    typeof query?.['sig'] === 'string' &&
    query['sig'].trim().length > 0;
  return hasToken || hasSignedUrl;
}

function isRagRetrieveBearerRequest(request: FastifyRequest): boolean {
  if (request.method.toUpperCase() !== 'POST') {
    return false;
  }
  const pathOnly = request.url.split('?')[0] ?? request.url;
  if (!/^\/api\/workspaces\/[^/]+\/rag\/retrieve$/i.test(pathOnly)) {
    return false;
  }
  const auth = request.headers.authorization;
  return typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ') && auth.length > 7;
}

function isStaticWebDistRoute(request: FastifyRequest, serveWebDist: boolean): boolean {
  if (!serveWebDist) {
    return false;
  }
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }
  const pathOnly = request.url.split('?')[0] ?? '/';
  return !isReservedBackendPath(pathOnly);
}

/**
 * Registers Fastify preHandler hook that resolves the authenticated actor from
 * Better Auth session cookies (or `x-actor-id` header strictly in `NODE_ENV=test`
 * non-strict test harness mode when `allowActorSpoofing` is enabled).
 */
export function registerAuthContextHook(
  app: FastifyInstance,
  authAdapter: AuthAdapter | null,
  options: { requireAuth: boolean; allowActorSpoofing?: boolean; serveWebDist?: boolean },
): void {
  const allowActorSpoofing = Boolean(options.allowActorSpoofing);
  const serveWebDist = Boolean(options.serveWebDist);

  app.decorateRequest('authSession', null);
  app.decorateRequest('actorId', null);
  app.decorateRequest('isPublicLinkRequest', false);
  app.decorateRequest('allowActorSpoofing', false);

  app.addHook('preHandler', async (request) => {
    request.authSession = null;
    request.actorId = null;
    request.allowActorSpoofing = allowActorSpoofing;
    request.isPublicLinkRequest =
      request.headers['x-public-link'] === 'true' ||
      (request.query as Record<string, unknown> | undefined)?.['public_link'] === 'true';

    if (
      authAdapter &&
      !isDedicatedBearerRoute(request.url) &&
      (request.headers.cookie || request.headers.authorization)
    ) {
      const headers = fastifyHeadersToWebHeaders(request);
      const session = await authAdapter.getSession(headers);
      if (session) {
        request.authSession = session;
        request.actorId = session.user.id;
      }
    }

    // Allow explicit x-actor-id header ONLY in `NODE_ENV=test` non-strict mode
    if (!request.actorId && allowActorSpoofing) {
      const headerActor = request.headers['x-actor-id'];
      if (typeof headerActor === 'string' && isUuidV7(headerActor)) {
        request.actorId = headerActor;
      }
    }

    if (
      options.requireAuth &&
      !request.actorId &&
      !request.isPublicLinkRequest &&
      !isPublicRoute(request.url) &&
      !isHostAdminRoute(request.url) &&
      !isSignedBlobFetchRequest(request) &&
      !isRagRetrieveBearerRequest(request) &&
      !isStaticWebDistRoute(request, serveWebDist)
    ) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
  });
}

/**
 * Resolves the authoritative actor ID for a request:
 * 1. Authenticated Better Auth session user ID (cannot be spoofed via query/body).
 * 2. `x-actor-id` header (strictly when `allowActorSpoofing === true` in `NODE_ENV=test`).
 * 3. Optional fallback `actor_id` from query/body (strictly when `allowActorSpoofing === true`).
 */
export function resolveRequestActorId(
  request: FastifyRequest,
  fallbackActorId?: unknown,
): string | null {
  if (request.authSession) {
    return request.authSession.user.id;
  }
  if (request.actorId) {
    return request.actorId;
  }
  if (
    request.allowActorSpoofing &&
    typeof fallbackActorId === 'string' &&
    isUuidV7(fallbackActorId)
  ) {
    return fallbackActorId;
  }
  return null;
}

/**
 * Returns true if ACL checks should be enforced on this request.
 * Always true so anonymous callers cannot bypass block/workspace ACL checks
 * even when `REQUIRE_AUTH` is false (BUG-001). Legacy workspaces with zero
 * members and no restriction/rule rows remain accessible in non-strict mode
 * through `PermissionsService` evaluation, while restricted pages, ruled
 * pages, and membered workspaces fail closed unless a matching `public_link`
 * rule exists.
 */
export function shouldEnforceAcl(_request: FastifyRequest, _actorId: string | null): boolean {
  return true;
}
