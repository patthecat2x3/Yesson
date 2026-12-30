import {
  AuthSessionResponseSchema,
  BootstrapStatusResponseSchema,
  CreateScimTokenRequestSchema,
  CreateScimTokenResponseSchema,
  CreateSsoProviderRequestSchema,
  EffectiveSecurityPolicySchema,
  InstanceBootstrapRequestSchema,
  InstanceBootstrapResponseSchema,
  InstanceSecurityConfigSnapshotSchema,
  ParseSamlMetadataRequestSchema,
  ParseSamlMetadataResponseSchema,
  ResolvedSecurityProfileSchema,
  ScimGroupSchema,
  ScimPatchRequestSchema,
  ScimTokenListResponseSchema,
  ScimTokenSummarySchema,
  ScimUserSchema,
  SsoDiscoverRequestSchema,
  SsoDiscoverResponseSchema,
  SsoInitiateRequestSchema,
  SsoInitiateResponseSchema,
  SsoProviderListResponseSchema,
  SsoProviderSchema,
  UpdateInstanceSecurityConfigRequestSchema,
  UpdateSsoProviderRequestSchema,
  UpdateWorkspaceSecurityPolicyRequestSchema,
  WorkspaceBootstrapAdminRequestSchema,
  WorkspaceBootstrapAdminResponseSchema,
  WorkspaceSecurityPolicySchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { type AuthAdapter, isNativeTauriOrigin } from '../identity/auth-adapter.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { InstanceSecurityConfigService } from './instance-config-service.js';
import { isRemoteRequest } from './local-only-guard.js';
import type { SecurityPolicyService } from './policy-service.js';
import { parseSamlIdpMetadataXml } from './saml.js';
import { ScimHttpError, type ScimService } from './scim-service.js';
import { type SsoService, validateSafeSsoRedirectTo } from './sso-service.js';
import { parseOrThrow } from '../../lib/helpers.js';

function applySetCookieHeaders(reply: FastifyReply, cookies: string[]): void {
  if (cookies.length === 0) return;
  reply.header('set-cookie', cookies.length === 1 ? cookies[0]! : cookies);
}

async function handleScimRoute(
  request: FastifyRequest,
  reply: FastifyReply,
  scimService: ScimService,
  handler: (auth: {
    workspaceId: string;
    tokenId: string;
  }) => Promise<{ status: number; body?: unknown }>,
): Promise<FastifyReply> {
  try {
    const auth = await scimService.authenticateBearer(request.headers.authorization);
    const result = await handler(auth);
    if (result.status === 204) {
      return reply.status(204).send();
    }
    return reply
      .status(result.status)
      .header('Content-Type', 'application/scim+json; charset=utf-8')
      .send(result.body);
  } catch (err) {
    if (err instanceof ScimHttpError) {
      return reply
        .status(err.statusCode)
        .header('Content-Type', 'application/scim+json; charset=utf-8')
        .send(err.toScimBody());
    }
    const scimErr = new ScimHttpError(
      err instanceof HttpError ? err.statusCode : 500,
      err instanceof Error ? err.message : 'SCIM internal error',
    );
    return reply
      .status(scimErr.statusCode)
      .header('Content-Type', 'application/scim+json; charset=utf-8')
      .send(scimErr.toScimBody());
  }
}

export function registerSecurityRoutes(
  app: FastifyInstance,
  policyService: SecurityPolicyService,
  ssoService: SsoService,
  scimService: ScimService,
  authAdapter?: AuthAdapter,
  instanceConfigService?: InstanceSecurityConfigService,
  options: { allowNativeClients?: boolean } = {},
): void {
  const allowNativeClients = options.allowNativeClients !== false;
  // Content-type parsers for SCIM (`application/scim+json`) and SAML HTTP-POST (`application/x-www-form-urlencoded`)
  if (!app.hasContentTypeParser('application/scim+json')) {
    app.addContentTypeParser('application/scim+json', { parseAs: 'string' }, (_req, body, done) => {
      try {
        const text = typeof body === 'string' ? body : body.toString('utf8');
        done(null, text.trim() ? JSON.parse(text) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    });
  }

  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        try {
          const text = typeof body === 'string' ? body : body.toString('utf8');
          const params = new URLSearchParams(text);
          const obj: Record<string, string> = {};
          for (const [k, v] of params.entries()) {
            obj[k] = v;
          }
          done(null, obj);
        } catch (err) {
          done(err as Error, undefined);
        }
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Workspace Security Policy & Domain Controls (Admin)
  // ---------------------------------------------------------------------------

  const wsPrefixes = ['/api/workspaces', '/internal/workspaces'] as const;

  for (const prefix of wsPrefixes) {
    app.get(`${prefix}/:workspaceId/security/policy`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const policy = await policyService.getPolicy(workspaceId);
      return reply.status(200).send(WorkspaceSecurityPolicySchema.parse(policy));
    });

    app.put(`${prefix}/:workspaceId/security/policy`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(UpdateWorkspaceSecurityPolicyRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const remoteCheck = isRemoteRequest(request, {
        ...(instanceConfigService ? { serverHost: instanceConfigService.getServerHost() } : {}),
      });
      const updated = await policyService.updatePolicy(workspaceId, body, actorId, {
        isRemoteSession: remoteCheck.isRemote,
      });
      return reply.status(200).send(WorkspaceSecurityPolicySchema.parse(updated));
    });

    // Readable by any active workspace member so UI accurately reflects disabled toggles
    app.get(`${prefix}/:workspaceId/security/effective-policy`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const query = request.query as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, query?.['actor_id']);
      await policyService.assertWorkspaceMember(workspaceId, actorId);
      const rawTs = query?.['teamspace_id'];
      const teamspaceId =
        typeof rawTs === 'string' && rawTs.length > 0 ? parseOrThrow(uuidV7Schema, rawTs) : null;
      const remoteCheck = isRemoteRequest(request, {
        ...(instanceConfigService ? { serverHost: instanceConfigService.getServerHost() } : {}),
      });
      const effective = await policyService.resolveEffectivePolicy(workspaceId, teamspaceId, {
        isRemoteSession: remoteCheck.isRemote,
      });
      return reply.status(200).send(EffectiveSecurityPolicySchema.parse(effective));
    });

    // Full 5-tier tightening-only security profile matrix + live exposure warnings (Admin)
    app.get(`${prefix}/:workspaceId/security/profile`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const query = request.query as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, query?.['actor_id']);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const rawTs = query?.['teamspace_id'];
      const teamspaceId =
        typeof rawTs === 'string' && rawTs.length > 0 ? parseOrThrow(uuidV7Schema, rawTs) : null;
      const remoteCheck = isRemoteRequest(request, {
        ...(instanceConfigService ? { serverHost: instanceConfigService.getServerHost() } : {}),
      });
      const profile = await policyService.resolveFullSecurityProfile(workspaceId, teamspaceId, {
        isRemoteSession: remoteCheck.isRemote,
      });
      return reply.status(200).send(ResolvedSecurityProfileSchema.parse(profile));
    });

    app.post(`${prefix}/:workspaceId/security/profile/reset`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = (request.body ?? {}) as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, body['actor_id']);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const reset = await policyService.resetWorkspaceOverrides(workspaceId, actorId);
      return reply.status(200).send(WorkspaceSecurityPolicySchema.parse(reset));
    });

    // Explicit one-time First-Admin Bootstrap for a 0-member workspace (replaces silent bypass)
    app.post(`${prefix}/:workspaceId/security/bootstrap-admin`, async (request, reply) => {
      if (!request.authSession) {
        throw new HttpError(
          401,
          'unauthorized',
          'Authenticated session required for first-admin bootstrap',
        );
      }
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(WorkspaceBootstrapAdminRequestSchema, request.body ?? {});
      const headerToken =
        typeof request.headers['x-bootstrap-token'] === 'string'
          ? request.headers['x-bootstrap-token']
          : undefined;
      const result = await policyService.bootstrapWorkspaceFirstAdmin(
        workspaceId,
        request.authSession.user.id,
        body.bootstrap_token ?? headerToken,
      );
      return reply.status(201).send(WorkspaceBootstrapAdminResponseSchema.parse(result));
    });

    // -------------------------------------------------------------------------
    // SAML 2.0 & OIDC SSO Provider Management (Admin)
    // -------------------------------------------------------------------------

    app.get(`${prefix}/:workspaceId/sso/providers`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const results = await ssoService.listProviders(workspaceId);
      return reply
        .status(200)
        .send(SsoProviderListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/sso/providers`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(CreateSsoProviderRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const created = await ssoService.createProvider(workspaceId, body, actorId);
      return reply.status(201).send(SsoProviderSchema.parse(created));
    });

    app.patch(`${prefix}/:workspaceId/sso/providers/:providerId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const providerId = parseOrThrow(uuidV7Schema, params['providerId']);
      const body = parseOrThrow(UpdateSsoProviderRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const updated = await ssoService.updateProvider(workspaceId, providerId, body, actorId);
      return reply.status(200).send(SsoProviderSchema.parse(updated));
    });

    app.delete(`${prefix}/:workspaceId/sso/providers/:providerId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const providerId = parseOrThrow(uuidV7Schema, params['providerId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const deleted = await ssoService.deleteProvider(workspaceId, providerId, actorId);
      return reply.status(200).send(deleted);
    });

    app.post(`${prefix}/:workspaceId/sso/saml/parse-metadata`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const body = parseOrThrow(ParseSamlMetadataRequestSchema, request.body);
      const parsed = parseSamlIdpMetadataXml(body.metadata_xml);
      return reply.status(200).send(ParseSamlMetadataResponseSchema.parse(parsed));
    });

    // -------------------------------------------------------------------------
    // SCIM 2.0 Bearer Token Management (Admin)
    // -------------------------------------------------------------------------

    app.get(`${prefix}/:workspaceId/scim/tokens`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const results = await scimService.listTokens(workspaceId);
      return reply.status(200).send(ScimTokenListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/scim/tokens`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(CreateScimTokenRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const created = await scimService.createToken(workspaceId, body, actorId);
      return reply.status(201).send(CreateScimTokenResponseSchema.parse(created));
    });

    app.delete(`${prefix}/:workspaceId/scim/tokens/:tokenId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const tokenId = parseOrThrow(uuidV7Schema, params['tokenId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await policyService.assertWorkspaceAdmin(workspaceId, actorId);
      const revoked = await scimService.revokeToken(workspaceId, tokenId, actorId);
      return reply.status(200).send(ScimTokenSummarySchema.parse(revoked));
    });
  }

  // ---------------------------------------------------------------------------
  // Host / Instance Security Profile Configuration (/api/security/instance-config)
  // ---------------------------------------------------------------------------

  app.get('/api/security/instance-config', async (request, reply) => {
    if (!instanceConfigService) {
      throw new HttpError(
        503,
        'service_unavailable',
        'Instance security config service unavailable',
      );
    }
    const actorId = resolveRequestActorId(request);
    await policyService.assertInstanceOwner(actorId);
    const remoteCheck = isRemoteRequest(request, {
      serverHost: instanceConfigService.getServerHost(),
    });
    const snapshot = instanceConfigService.getSnapshot({
      isRemoteSession: remoteCheck.isRemote,
    });
    return reply.status(200).send(InstanceSecurityConfigSnapshotSchema.parse(snapshot));
  });

  app.put('/api/security/instance-config', async (request, reply) => {
    if (!instanceConfigService) {
      throw new HttpError(
        503,
        'service_unavailable',
        'Instance security config service unavailable',
      );
    }
    const actorId = resolveRequestActorId(request);
    await policyService.assertInstanceOwner(actorId);
    const body = parseOrThrow(UpdateInstanceSecurityConfigRequestSchema, request.body ?? {});
    const remoteCheck = isRemoteRequest(request, {
      serverHost: instanceConfigService.getServerHost(),
    });
    const updated = instanceConfigService.updateInstanceConfig(body, {
      isRemoteSession: remoteCheck.isRemote,
      actorId,
    });
    return reply.status(200).send(InstanceSecurityConfigSnapshotSchema.parse(updated));
  });

  // ---------------------------------------------------------------------------
  // Explicit One-Time First-Admin Instance Bootstrap (/api/auth/bootstrap*)
  // ---------------------------------------------------------------------------

  app.get('/api/auth/bootstrap/status', async (_request, reply) => {
    const status = await policyService.getBootstrapStatus();
    return reply.status(200).send(BootstrapStatusResponseSchema.parse(status));
  });

  app.post('/api/auth/bootstrap', async (request, reply) => {
    if (!authAdapter) {
      throw new HttpError(503, 'service_unavailable', 'Auth adapter is not configured');
    }
    const body = parseOrThrow(InstanceBootstrapRequestSchema, request.body ?? {});
    const headerToken =
      typeof request.headers['x-bootstrap-token'] === 'string'
        ? request.headers['x-bootstrap-token']
        : undefined;
    const { response, setCookieHeaders, sessionToken } =
      await policyService.bootstrapFirstInstanceAdmin(
        {
          ...body,
          ...(body.bootstrap_token === undefined && headerToken !== undefined
            ? { bootstrap_token: headerToken }
            : {}),
        },
        authAdapter,
      );
    applySetCookieHeaders(reply, setCookieHeaders);
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
    const includeNativeToken =
      allowNativeClients && isNativeTauriOrigin(origin) && Boolean(sessionToken);
    return reply.status(201).send(
      InstanceBootstrapResponseSchema.parse({
        ...response,
        ...(includeNativeToken && sessionToken ? { token: sessionToken } : {}),
      }),
    );
  });

  // ---------------------------------------------------------------------------
  // Public SSO Auth Flows (/api/auth/sso/*)
  // ---------------------------------------------------------------------------

  app.post('/api/auth/sso/discover', async (request, reply) => {
    const body = parseOrThrow(SsoDiscoverRequestSchema, request.body);
    const result = await ssoService.discover(body);
    return reply.status(200).send(SsoDiscoverResponseSchema.parse(result));
  });

  app.post('/api/auth/sso/:providerId/initiate', async (request, reply) => {
    const providerId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['providerId'],
    );
    const body = parseOrThrow(SsoInitiateRequestSchema, request.body ?? {});
    const result = await ssoService.initiate(providerId, body);
    return reply.status(200).send(SsoInitiateResponseSchema.parse(result));
  });

  app.get('/api/auth/sso/:providerId/initiate', async (request, reply) => {
    const providerId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['providerId'],
    );
    const query = request.query as Record<string, unknown>;
    const redirectTo =
      typeof query?.['redirect_to'] === 'string' ? query['redirect_to'] : undefined;
    const result = await ssoService.initiate(
      providerId,
      redirectTo ? { redirect_to: redirectTo } : {},
    );
    if (query?.['mode'] === 'json') {
      return reply.status(200).send(SsoInitiateResponseSchema.parse(result));
    }
    return reply.redirect(result.redirect_url);
  });

  app.get('/api/auth/sso/saml/:providerId/metadata', async (request, reply) => {
    const providerId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['providerId'],
    );
    const xml = await ssoService.getSpMetadataXml(providerId);
    return reply
      .status(200)
      .header('Content-Type', 'application/samlmetadata+xml; charset=utf-8')
      .send(xml);
  });

  app.post('/api/auth/sso/saml/:providerId/acs', async (request, reply) => {
    const providerId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['providerId'],
    );
    const body = (request.body ?? {}) as Record<string, unknown>;
    const samlResponse =
      typeof body['SAMLResponse'] === 'string'
        ? body['SAMLResponse']
        : typeof body['saml_response'] === 'string'
          ? body['saml_response']
          : '';
    const relayState =
      typeof body['RelayState'] === 'string'
        ? body['RelayState']
        : typeof body['relay_state'] === 'string'
          ? body['relay_state']
          : null;

    if (!samlResponse) {
      throw new HttpError(400, 'validation_error', 'SAMLResponse is required');
    }

    const result = await ssoService.handleSamlAcs(providerId, {
      samlResponse,
      relayState,
    });

    applySetCookieHeaders(reply, result.setCookieHeaders);
    const safeRedirect = validateSafeSsoRedirectTo(result.redirect_to);
    const wantsJson = (request.headers.accept ?? '').includes('application/json') || !safeRedirect;

    if (!wantsJson && safeRedirect) {
      return reply.redirect(safeRedirect);
    }

    return reply.status(200).send({
      ...AuthSessionResponseSchema.parse({
        user: result.user,
        session: result.session,
      }),
      workspace_id: result.workspace_id,
      provider_id: result.provider_id,
      redirect_to: safeRedirect,
    });
  });

  app.get('/api/auth/sso/oidc/:providerId/callback', async (request, reply) => {
    const providerId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['providerId'],
    );
    const query = request.query as Record<string, unknown>;
    const code = typeof query['code'] === 'string' ? query['code'] : '';
    const state = typeof query['state'] === 'string' ? query['state'] : '';

    if (!code || !state) {
      throw new HttpError(
        400,
        'validation_error',
        'OIDC callback requires code and state parameters',
      );
    }

    const result = await ssoService.handleOidcCallback(providerId, { code, state });
    applySetCookieHeaders(reply, result.setCookieHeaders);
    const safeRedirect = validateSafeSsoRedirectTo(result.redirect_to);

    const wantsJson =
      (request.headers.accept ?? '').includes('application/json') ||
      query['format'] === 'json' ||
      !safeRedirect;

    if (!wantsJson && safeRedirect) {
      return reply.redirect(safeRedirect);
    }

    return reply.status(200).send({
      ...AuthSessionResponseSchema.parse({
        user: result.user,
        session: result.session,
      }),
      workspace_id: result.workspace_id,
      provider_id: result.provider_id,
      redirect_to: safeRedirect,
    });
  });

  // ---------------------------------------------------------------------------
  // SCIM 2.0 Provisioning API (/scim/v2/* — RFC 7643 / 7644)
  // ---------------------------------------------------------------------------

  app.get('/scim/v2/ServiceProviderConfig', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async () => ({
      status: 200,
      body: scimService.getServiceProviderConfig(),
    })),
  );

  app.get('/scim/v2/ResourceTypes', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async () => ({
      status: 200,
      body: scimService.getResourceTypes(),
    })),
  );

  app.get('/scim/v2/Schemas', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async () => ({
      status: 200,
      body: scimService.getSchemas(),
    })),
  );

  // /scim/v2/Users
  app.get('/scim/v2/Users', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const q = request.query as Record<string, unknown>;
      const filter = typeof q['filter'] === 'string' ? q['filter'] : undefined;
      const startIndex = q['startIndex'] ? Number(q['startIndex']) : undefined;
      const count = q['count'] ? Number(q['count']) : undefined;
      return {
        status: 200,
        body: await scimService.listUsers(workspaceId, {
          ...(filter !== undefined ? { filter } : {}),
          ...(startIndex !== undefined && Number.isFinite(startIndex) ? { startIndex } : {}),
          ...(count !== undefined && Number.isFinite(count) ? { count } : {}),
        }),
      };
    }),
  );

  app.get('/scim/v2/Users/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      return { status: 200, body: await scimService.getUser(workspaceId, id) };
    }),
  );

  app.post('/scim/v2/Users', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const parsed = ScimUserSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM User payload', 'invalidSyntax');
      }
      return { status: 201, body: await scimService.createUser(workspaceId, parsed.data) };
    }),
  );

  app.put('/scim/v2/Users/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      const parsed = ScimUserSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM User payload', 'invalidSyntax');
      }
      return { status: 200, body: await scimService.replaceUser(workspaceId, id, parsed.data) };
    }),
  );

  app.patch('/scim/v2/Users/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      const parsed = ScimPatchRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM PatchOp payload', 'invalidSyntax');
      }
      return { status: 200, body: await scimService.patchUser(workspaceId, id, parsed.data) };
    }),
  );

  app.delete('/scim/v2/Users/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      await scimService.deleteUser(workspaceId, id);
      return { status: 204 };
    }),
  );

  // /scim/v2/Groups
  app.get('/scim/v2/Groups', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const q = request.query as Record<string, unknown>;
      const filter = typeof q['filter'] === 'string' ? q['filter'] : undefined;
      const startIndex = q['startIndex'] ? Number(q['startIndex']) : undefined;
      const count = q['count'] ? Number(q['count']) : undefined;
      return {
        status: 200,
        body: await scimService.listGroups(workspaceId, {
          ...(filter !== undefined ? { filter } : {}),
          ...(startIndex !== undefined && Number.isFinite(startIndex) ? { startIndex } : {}),
          ...(count !== undefined && Number.isFinite(count) ? { count } : {}),
        }),
      };
    }),
  );

  app.get('/scim/v2/Groups/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      return { status: 200, body: await scimService.getGroup(workspaceId, id) };
    }),
  );

  app.post('/scim/v2/Groups', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const parsed = ScimGroupSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM Group payload', 'invalidSyntax');
      }
      return { status: 201, body: await scimService.createGroup(workspaceId, parsed.data) };
    }),
  );

  app.put('/scim/v2/Groups/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      const parsed = ScimGroupSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM Group payload', 'invalidSyntax');
      }
      return { status: 200, body: await scimService.replaceGroup(workspaceId, id, parsed.data) };
    }),
  );

  app.patch('/scim/v2/Groups/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      const parsed = ScimPatchRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ScimHttpError(400, 'Invalid SCIM PatchOp payload', 'invalidSyntax');
      }
      return { status: 200, body: await scimService.patchGroup(workspaceId, id, parsed.data) };
    }),
  );

  app.delete('/scim/v2/Groups/:id', async (request, reply) =>
    handleScimRoute(request, reply, scimService, async ({ workspaceId }) => {
      const { id } = request.params as { id: string };
      await scimService.deleteGroup(workspaceId, id);
      return { status: 204 };
    }),
  );
}
