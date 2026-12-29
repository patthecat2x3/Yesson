import {
  ConnectPageIntegrationRequestSchema,
  CreateIntegrationRequestSchema,
  INTEGRATION_SCOPES,
  OAUTH_READ_ONLY_DEFAULT_SCOPES,
  OAuthAuthorizeRequestSchema,
  OAuthRevokeRequestSchema,
  OAuthTokenRequestSchema,
  UpdateIntegrationRequestSchema,
  isUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { OAuthService } from './oauth.js';
import type { IntegrationsService } from './service.js';

type SafeParseFailure = {
  success: false;
  error: { issues: Array<{ path: Array<string | number>; message: string }> };
};

interface ParseSchemaLike<T> {
  safeParse: (raw: unknown) => { success: true; data: T } | SafeParseFailure;
}

function parseOrThrow<T>(schema: ParseSchemaLike<T>, raw: unknown): T {
  const res = schema.safeParse(raw);
  if (!res.success) {
    throw new HttpError(
      400,
      'validation_error',
      res.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      { issues: res.error.issues },
    );
  }
  return res.data;
}

function requireUuidField(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !isUuidV7(raw)) {
    throw new HttpError(400, 'validation_error', `${fieldName} must be a valid UUIDv7`);
  }
  return raw;
}

export function registerIntegrationRoutes(
  app: FastifyInstance,
  integrationsService: IntegrationsService,
  oauthService: OAuthService,
  baseUrl = 'http://localhost:3001',
  securityPolicyService?: SecurityPolicyService,
): void {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');

  // RFC 8414 OAuth 2.1 Authorization Server Metadata (consumed by Remote MCP & OpenAPI Actions clients)
  app.get('/.well-known/oauth-authorization-server', async (_request, reply) => {
    return reply.status(200).send({
      issuer: normalizedBaseUrl,
      authorization_endpoint: `${normalizedBaseUrl}/oauth/authorize`,
      token_endpoint: `${normalizedBaseUrl}/oauth/token`,
      revocation_endpoint: `${normalizedBaseUrl}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      scopes_supported: [...INTEGRATION_SCOPES],
      default_read_only_scopes: [...OAUTH_READ_ONLY_DEFAULT_SCOPES],
    });
  });

  // List workspace integrations (active non-guest workspace member required — BUG-030)
  app.get('/api/integrations', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>;
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request, q['actor_id']);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceMember(workspaceId, actorId, {
        allowGuest: false,
      });
    }
    const results = await integrationsService.listIntegrations(workspaceId);
    return reply.status(200).send({ object: 'list', results });
  });

  // Create internal or public OAuth integration (Workspace Admin required — BUG-030)
  app.post('/api/integrations', async (request, reply) => {
    const body = parseOrThrow(CreateIntegrationRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceAdmin(body.workspace_id, actorId);
    }
    const created = await integrationsService.createIntegration(body, actorId);
    return reply.status(201).send(created);
  });

  // Get single integration (active non-guest workspace member required — BUG-030)
  app.get('/api/integrations/:id', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const id = requireUuidField(p['id'], 'id');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request, q['actor_id']);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceMember(workspaceId, actorId, {
        allowGuest: false,
      });
    }
    const item = await integrationsService.getIntegration(workspaceId, id);
    return reply.status(200).send(item);
  });

  // Update integration (Workspace Admin required — BUG-030)
  app.patch('/api/integrations/:id', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const id = requireUuidField(p['id'], 'id');
    const body = parseOrThrow(UpdateIntegrationRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceAdmin(body.workspace_id, actorId);
    }
    const updated = await integrationsService.updateIntegration(id, body, actorId);
    return reply.status(200).send(updated);
  });

  // Delete integration (Workspace Admin required — BUG-030)
  app.delete('/api/integrations/:id', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const id = requireUuidField(p['id'], 'id');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request, q['actor_id']);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    }
    const result = await integrationsService.deleteIntegration(workspaceId, id, actorId);
    return reply.status(200).send(result);
  });

  // Rotate internal secret or OAuth client secret (Workspace Admin required — BUG-030)
  app.post('/api/integrations/:id/rotate-secret', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const b = (request.body ?? {}) as Record<string, unknown>;
    const id = requireUuidField(p['id'], 'id');
    const workspaceId = requireUuidField(b['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request, b['actor_id']);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    }
    const rotated = await integrationsService.rotateSecret(workspaceId, id, actorId);
    return reply.status(200).send(rotated);
  });

  // Revoke an OAuth grant (Workspace Admin required — BUG-030)
  app.delete('/api/integrations/grants/:grantId', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const grantId = requireUuidField(p['grantId'], 'grantId');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request, q['actor_id']);
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    }
    const res = await integrationsService.revokeGrant(workspaceId, grantId);
    return reply.status(200).send(res);
  });

  // List page/database connections
  app.get('/api/pages/:id/connections', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const pageId = requireUuidField(p['id'], 'id');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request);
    const results = await integrationsService.listPageConnections(
      workspaceId,
      pageId,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send({
      object: 'list',
      page_id: pageId,
      results,
    });
  });

  // Connect integration to page/database via permission_rule
  app.post('/api/pages/:id/connections', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const pageId = requireUuidField(p['id'], 'id');
    const body = parseOrThrow(ConnectPageIntegrationRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    const results = await integrationsService.connectIntegrationToPage(pageId, body, actorId);
    return reply.status(201).send({
      object: 'list',
      page_id: pageId,
      results,
    });
  });

  // Disconnect integration from page/database
  app.delete('/api/pages/:id/connections/:appId', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const pageId = requireUuidField(p['id'], 'id');
    const appId = requireUuidField(p['appId'], 'appId');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const actorId = resolveRequestActorId(request);
    const result = await integrationsService.disconnectIntegrationFromPage(
      workspaceId,
      pageId,
      appId,
      actorId,
    );
    return reply.status(200).send(result);
  });

  // OAuth 2.1 + PKCE Authorization Consent Endpoint
  app.post('/oauth/authorize', async (request, reply) => {
    const body = parseOrThrow(OAuthAuthorizeRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    const result = await oauthService.authorize(body, actorId);
    return reply.status(200).send(result);
  });

  // OAuth 2.1 Token Exchange & Refresh Endpoint
  app.post('/oauth/token', async (request, reply) => {
    const body = parseOrThrow(OAuthTokenRequestSchema, request.body);
    const result = await oauthService.exchangeToken(
      body,
      request.headers.authorization,
      request.id,
    );
    return reply.status(200).send(result);
  });

  // OAuth 2.1 Token Revocation Endpoint
  app.post('/oauth/revoke', async (request, reply) => {
    const body = parseOrThrow(OAuthRevokeRequestSchema, request.body);
    const result = await oauthService.revokeToken(body, request.headers.authorization);
    return reply.status(200).send(result);
  });
}
