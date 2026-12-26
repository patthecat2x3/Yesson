import { type AuthSessionResponse, isUuidV7 } from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { AuthAdapter } from '../identity/auth-adapter.js';
import { fastifyHeadersToWebHeaders } from '../identity/routes.js';

declare module 'fastify' {
  interface FastifyRequest {
    authSession: AuthSessionResponse | null;
    actorId: string | null;
    isPublicLinkRequest: boolean;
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

function isDedicatedBearerRoute(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
  return (
    (pathOnly.startsWith('/v1/') && pathOnly !== '/v1/meta') ||
    pathOnly === '/scim/v2' ||
    pathOnly.startsWith('/scim/v2/') ||
    pathOnly === '/oauth/token' ||
    pathOnly === '/oauth/revoke'
  );
}

function isPublicRoute(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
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
  return typeof query?.['token'] === 'string' && query['token'].trim().length > 0;
}

/**
 * Registers Fastify preHandler hook that resolves the authenticated actor from
 * Better Auth session cookies (or `x-actor-id` header in non-strict mode).
 */
export function registerAuthContextHook(
  app: FastifyInstance,
  authAdapter: AuthAdapter | null,
  options: { requireAuth: boolean },
): void {
  app.decorateRequest('authSession', null);
  app.decorateRequest('actorId', null);
  app.decorateRequest('isPublicLinkRequest', false);

  app.addHook('preHandler', async (request) => {
    request.authSession = null;
    request.actorId = null;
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

    // Allow explicit x-actor-id header when not in strict session-only mode
    if (!request.actorId && !options.requireAuth) {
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
      !isSignedBlobFetchRequest(request)
    ) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
  });
}

/**
 * Resolves the authoritative actor ID for a request:
 * 1. Authenticated Better Auth session user ID (cannot be spoofed via query/body).
 * 2. `x-actor-id` header (non-strict mode).
 * 3. Optional fallback `actor_id` from query/body (when no session is present).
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
  if (typeof fallbackActorId === 'string' && isUuidV7(fallbackActorId)) {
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
