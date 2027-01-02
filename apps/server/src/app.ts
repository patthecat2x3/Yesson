import scalarApiReference from '@scalar/fastify-api-reference';
import {
  HealthResponseSchema,
  MetaResponseSchema,
  buildOpenApiDocument,
  createApiError,
  type ServiceStatus,
} from '@yesson/contracts';
import { createBlobStore, type BlobStore } from '@yesson/storage';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { loadConfig, type ServerConfig } from './config.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import type { Database } from './db/types.js';
import { HttpError } from './modules/blocks/errors.js';
import { registerBlockRoutes } from './modules/blocks/routes.js';
import { BlocksService } from './modules/blocks/service.js';
import { registerSyncedBlockRoutes } from './modules/blocks/synced-routes.js';
import { registerGraphRoutes } from './modules/graph/routes.js';
import { GraphService } from './modules/graph/service.js';
import { registerHostingRoutes } from './modules/hosting/routes.js';
import {
  HostingControlPlaneService,
  type HostingControlPlaneServiceOptions,
} from './modules/hosting/service.js';
import { registerStaticWebDist } from './modules/hosting/static-web.js';
import { registerCommentRoutes } from './modules/comments/routes.js';
import { CommentsService } from './modules/comments/service.js';
import { registerInboxRoutes } from './modules/inbox/routes.js';
import { InboxService, ReminderScheduler } from './modules/inbox/service.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerCustomEmojiRoutes } from './modules/emojis/routes.js';
import { CustomEmojiService } from './modules/emojis/service.js';
import { registerTranslationRoutes } from './modules/translation/routes.js';
import {
  TranslationService,
  type TranslationServiceOptions,
} from './modules/translation/service.js';
import { NotificationPreferencesService } from './modules/notifications/preferences.js';
import { type EmailDigestTransport, SmtpEmailTransport } from './modules/notifications/smtp.js';
import { NotificationWorker, NotificationWorkerScheduler } from './modules/notifications/worker.js';
import { registerUpdateRoutes } from './modules/updates/routes.js';
import { UpdatesService } from './modules/updates/service.js';
import { registerMediaRoutes } from './modules/media/routes.js';
import type { UnfurlOptions } from './modules/media/unfurl.js';
import type { SearchAdapter } from './modules/search/adapter.js';
import { PostgresSearchAdapter } from './modules/search/postgres-adapter.js';
import { registerSearchRoutes } from './modules/search/routes.js';
import { registerTeamspaceRoutes } from './modules/teamspaces/routes.js';
import { TeamspacesService } from './modules/teamspaces/service.js';
import { registerWikiVerificationRoutes } from './modules/wiki/routes.js';
import { WikiVerificationScheduler, WikiVerificationService } from './modules/wiki/service.js';
import { registerAuditRoutes } from './modules/audit/routes.js';
import { AuditLogService } from './modules/audit/service.js';
import { AuditLogWorker, AuditLogWorkerScheduler } from './modules/audit/worker.js';
import { registerAnalyticsRoutes } from './modules/analytics/routes.js';
import { AnalyticsService } from './modules/analytics/service.js';
import { registerRetentionRoutes } from './modules/retention/routes.js';
import { RetentionService, TrashRetentionScheduler } from './modules/retention/service.js';
import type { PublicFormRateLimitOptions } from './modules/databases/forms.js';
import { RecurringTemplateScheduler } from './modules/databases/recurring-templates.js';
import { cleanupOrphanPropertyExpressionIndexes } from './modules/databases/indexes.js';
import { registerDatabaseRoutes } from './modules/databases/routes.js';
import { DatabasesService } from './modules/databases/service.js';
import { AutomationService, AutomationWorkerScheduler } from './modules/automation/engine.js';
import { registerAutomationRoutes } from './modules/automation/routes.js';
import type { WebhookDeliveryOptions } from './modules/automation/webhook.js';
import { registerSystemTemplateAndHomeRoutes } from './modules/templates/routes.js';
import { SystemTemplatesService } from './modules/templates/seeder.js';
import {
  type AuthAdapter,
  type AuthResetEmailPayload,
  BetterAuthAdapter,
  buildTrustedOrigins,
} from './modules/identity/auth-adapter.js';
import { MfaService } from './modules/identity/mfa-service.js';
import { registerIdentityRoutes } from './modules/identity/routes.js';
import { IdentityService } from './modules/identity/service.js';
import { registerAuthContextHook } from './modules/permissions/request-context.js';
import { registerPermissionRoutes } from './modules/permissions/routes.js';
import { PermissionsService } from './modules/permissions/service.js';
import { registerSharingRoutes } from './modules/permissions/sharing-routes.js';
import { SharingService } from './modules/permissions/sharing.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';
import {
  type OutboundEgressPolicy,
  registerHttpHardening,
} from './modules/security/http-hardening.js';
import {
  InstanceSecurityConfigService,
  type InstanceSecurityConfigServiceOptions,
} from './modules/security/instance-config-service.js';
import {
  assertLocalOnlyBootSafe,
  isLoopbackOrUnixSocketHost,
  registerLocalOnlyGuard,
} from './modules/security/local-only-guard.js';
import { buildFastifyLoggerOptions } from './modules/security/log-redaction.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import {
  RateLimitService,
  type RateLimitServiceOptions,
  registerRateLimiting,
} from './modules/security/rate-limit-service.js';
import { attachRuntimeRouteRegistry } from './modules/security/route-manifest.js';
import { registerSecurityRoutes } from './modules/security/routes.js';
import { ScimService } from './modules/security/scim-service.js';
import { SsoService } from './modules/security/sso-service.js';
import { BulkExportService, BulkExportWorker } from './modules/portability/bulk-export-service.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import { ExportMirrorScheduler } from './modules/portability/export-mirror-scheduler.js';
import type { FetchLike } from './modules/portability/notion-client.js';
import { PortabilityImportService } from './modules/portability/notion-importer.js';
import {
  evaluatePdfExportCapability,
  type PdfCapabilityProbeOptions,
  type PdfExportCapabilityStatus,
  type PdfRenderer,
  PlaywrightPdfRenderer,
} from './modules/portability/pdf-renderer.js';
import { registerPortabilityRoutes } from './modules/portability/routes.js';
import { registerPublishRoutes } from './modules/publish/routes.js';
import { PublishService } from './modules/publish/service.js';
import { OAuthService } from './modules/integrations/oauth.js';
import { registerIntegrationRoutes } from './modules/integrations/routes.js';
import { IntegrationsService } from './modules/integrations/service.js';
import {
  PublicApiRateLimiter,
  type PublicApiRateLimitOptions,
} from './modules/public_api/rate-limit.js';
import { registerPublicApiRoutes } from './modules/public_api/routes.js';
import { registerWebhookRoutes } from './modules/webhooks/routes.js';
import { WebhooksService } from './modules/webhooks/service.js';
import {
  WebhookWorker,
  type WebhookWorkerOptions,
  WebhookWorkerScheduler,
} from './modules/webhooks/worker.js';
import {
  createRealtimeBundle,
  type RealtimeBundle,
  type RealtimeDatabaseBroadcaster,
} from './realtime/hocuspocus.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import {
  RagBackfillService,
  type RagBackfillServiceOptions,
  RagBackfillWorker,
} from './modules/rag/backfill-worker.js';
import { HybridRetrievalService } from './modules/rag/hybrid-retrieval.js';
import {
  RagIndexingService,
  type RagIndexingServiceOptions,
} from './modules/rag/indexing-service.js';
import { registerRagRoutes } from './modules/rag/routes.js';
import { checkValkeyHealth } from './valkey.js';

export interface BuildServerOptions {
  config?: Partial<ServerConfig>;
  blobStore?: BlobStore;
  maxUploadBytes?: number;
  unfurlOptions?: UnfurlOptions;
  searchAdapter?: SearchAdapter;
  authAdapter?: AuthAdapter;
  onSendResetPassword?: (payload: AuthResetEmailPayload) => void | Promise<void>;
  enableReminderScheduler?: boolean;
  enableNotificationWorker?: boolean;
  emailDigestTransport?: EmailDigestTransport | null;
  databaseBroadcaster?: RealtimeDatabaseBroadcaster;
  notionFetchFn?: FetchLike;
  notionRetryBaseDelayMs?: number;
  publicFormRateLimit?: PublicFormRateLimitOptions;
  publicApiRateLimit?: Partial<PublicApiRateLimitOptions>;
  rateLimit?: RateLimitServiceOptions;
  loggerStream?: NodeJS.WritableStream;
  enableAutomationWorker?: boolean;
  webhookOptions?: WebhookDeliveryOptions;
  enableWebhookWorker?: boolean;
  outboundWebhookOptions?: WebhookWorkerOptions;
  ssoFetchFn?: FetchLike;
  allowPrivateSsoUrls?: boolean;
  enableAuditLogWorker?: boolean;
  enableWikiVerificationScheduler?: boolean;
  enableRetentionScheduler?: boolean;
  enableBulkExportWorker?: boolean;
  enableRagBackfillWorker?: boolean;
  ragAutoRunBackfillInProcess?: boolean;
  ragIndexingOptions?: Omit<RagIndexingServiceOptions, 'keyring'>;
  ragBackfillOptions?: RagBackfillServiceOptions;
  translationOptions?: Pick<TranslationServiceOptions, 'fetchImpl'> & {
    resolveDns?: TranslationServiceOptions['egress']['resolveDns'];
  };
  pdfRenderer?: PdfRenderer;
  runtimeCapabilities?: PdfCapabilityProbeOptions;
  instanceSecurityConfig?: InstanceSecurityConfigServiceOptions;
  hosting?: HostingControlPlaneServiceOptions;
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const baseConfig = loadConfig();
  const config: ServerConfig = {
    ...baseConfig,
    ...options.config,
  };
  if (options.config?.allowActorSpoofing === undefined) {
    config.allowActorSpoofing = config.nodeEnv === 'test' && !config.requireAuth;
  }

  const instanceConfigService = new InstanceSecurityConfigService(
    config,
    options.instanceSecurityConfig,
  );
  const localOnlyActive = instanceConfigService.isLocalOnlyActive();
  assertLocalOnlyBootSafe(config.host, localOnlyActive);

  if (
    config.nodeEnv === 'production' &&
    !config.requireAuth &&
    !(localOnlyActive && isLoopbackOrUnixSocketHost(config.host))
  ) {
    throw new Error('REQUIRE_AUTH=false is forbidden when NODE_ENV=production');
  }

  const keyring = createCryptoKeyring({
    authSecret: config.authSecret,
    encryptionKeys: config.encryptionKeys,
    activeKid: config.encryptionActiveKid,
  });

  const resolvedTrustProxy = instanceConfigService.isLocalOnlyActive()
    ? false
    : typeof config.trustProxy === 'number'
      ? (_address: string, hop: number) => hop < (config.trustProxy as number)
      : config.trustProxy;

  const app = Fastify({
    logger: buildFastifyLoggerOptions({
      nodeEnv: config.nodeEnv,
      logLevel: config.logLevel,
      ...(options.loggerStream ? { stream: options.loggerStream } : {}),
    }),
    trustProxy: resolvedTrustProxy,
  });

  const isTestEnv = config.nodeEnv === 'test';
  const rateLimitService = new RateLimitService(
    {
      ...(options.rateLimit?.valkeyUrl !== undefined
        ? { valkeyUrl: options.rateLimit.valkeyUrl }
        : config.valkeyUrl
          ? { valkeyUrl: config.valkeyUrl }
          : {}),
      ...(options.rateLimit?.valkeyClient ? { valkeyClient: options.rateLimit.valkeyClient } : {}),
      keyPrefix: options.rateLimit?.keyPrefix ?? `${config.valkeyPrefix}:rl`,
      rules: {
        ...(!isTestEnv
          ? {
              auth: {
                maxRequests: config.authRateLimitMax,
                windowMs: config.authRateLimitWindowMs,
              },
              internal_api: {
                maxRequests: config.internalApiRateLimitMax,
                windowMs: config.internalApiRateLimitWindowMs,
              },
              public_api: {
                maxRequests: config.publicApiRateLimitMax,
                windowMs: config.publicApiRateLimitWindowMs,
              },
              search: {
                maxRequests: config.searchRateLimitMax,
                windowMs: config.searchRateLimitWindowMs,
              },
              uploads: {
                maxRequests: config.uploadsRateLimitMax,
                windowMs: config.uploadsRateLimitWindowMs,
              },
              public_forms: {
                maxRequests: config.publicFormRateLimitMax,
                windowMs: config.publicFormRateLimitWindowMs,
              },
              ws_upgrade: {
                maxRequests: config.wsUpgradeRateLimitMax,
                windowMs: config.wsUpgradeRateLimitWindowMs,
              },
            }
          : {}),
        ...(options.rateLimit?.rules ?? {}),
      },
      lockout: {
        threshold: config.authLockoutThreshold,
        baseLockoutSeconds: config.authLockoutBaseSeconds,
        maxLockoutSeconds: config.authLockoutMaxSeconds,
        ...(options.rateLimit?.lockout ?? {}),
      },
      ...(options.rateLimit?.maxMemoryBuckets !== undefined
        ? { maxMemoryBuckets: options.rateLimit.maxMemoryBuckets }
        : {}),
      ...(options.rateLimit?.now ? { now: options.rateLimit.now } : {}),
      onValkeyFallback:
        options.rateLimit?.onValkeyFallback ??
        ((err) => {
          app.log.warn({ err }, 'RateLimitService falling back to bounded in-memory store');
        }),
    },
    isTestEnv,
  );

  attachRuntimeRouteRegistry(app);

  registerLocalOnlyGuard(app, {
    isLocalOnlyActive: () => instanceConfigService.isLocalOnlyActive(),
  });

  const egressPolicy: OutboundEgressPolicy | undefined =
    config.egressAllowedDomains.length > 0 || config.egressDeniedDomains.length > 0
      ? {
          allowedDomains: config.egressAllowedDomains,
          deniedDomains: config.egressDeniedDomains,
        }
      : undefined;

  const { allowedOrigins, setBearerVerifier } = await registerHttpHardening(app, {
    authSecret: config.authSecret,
    authBaseUrl: config.authBaseUrl,
    nodeEnv: config.nodeEnv,
    corsAllowedOrigins: config.corsAllowedOrigins,
    authTrustedOrigins: config.authTrustedOrigins,
    allowNativeClients: config.allowNativeClients,
    ipAllowlist: config.ipAllowlist,
    ipDenylist: config.ipDenylist,
    csrfRequireDoubleSubmit: config.csrfRequireDoubleSubmit,
    hstsMaxAgeSeconds: config.hstsMaxAgeSeconds,
    ...(config.usercontentOrigin ? { usercontentOrigin: config.usercontentOrigin } : {}),
  });

  const db: Kysely<Database> | null = config.databaseUrl
    ? createDatabase(config.databaseUrl)
    : null;

  const blobStore: BlobStore =
    options.blobStore ??
    (config.storageDriver === 's3'
      ? createBlobStore({
          driver: 's3',
          bucket: config.blobStoreS3Bucket,
          region: config.blobStoreS3Region,
          forcePathStyle: config.blobStoreS3ForcePathStyle,
          ...(config.blobStoreS3Endpoint !== undefined
            ? { endpoint: config.blobStoreS3Endpoint }
            : {}),
          ...(config.blobStoreS3AccessKeyId !== undefined
            ? { accessKeyId: config.blobStoreS3AccessKeyId }
            : {}),
          ...(config.blobStoreS3SecretAccessKey !== undefined
            ? { secretAccessKey: config.blobStoreS3SecretAccessKey }
            : {}),
        })
      : config.storageDriver === 'gdrive'
        ? createBlobStore({
            driver: 'gdrive',
            folderId: config.blobStoreGdriveFolderId,
            ...(config.blobStoreGdriveAccessToken !== undefined
              ? { accessToken: config.blobStoreGdriveAccessToken }
              : {}),
            ...(config.blobStoreGdriveClientId &&
            config.blobStoreGdriveClientSecret &&
            config.blobStoreGdriveRefreshToken
              ? {
                  oauth: {
                    clientId: config.blobStoreGdriveClientId,
                    clientSecret: config.blobStoreGdriveClientSecret,
                    refreshToken: config.blobStoreGdriveRefreshToken,
                    ...(config.blobStoreGdriveTokenUrl
                      ? { tokenUrl: config.blobStoreGdriveTokenUrl }
                      : {}),
                  },
                }
              : {}),
            ...(config.blobStoreGdriveApiBaseUrl !== undefined
              ? { apiBaseUrl: config.blobStoreGdriveApiBaseUrl }
              : {}),
            ...(config.blobStoreGdriveUploadBaseUrl !== undefined
              ? { uploadBaseUrl: config.blobStoreGdriveUploadBaseUrl }
              : {}),
          })
        : createBlobStore({
            driver: 'local-fs',
            rootDir: config.blobStoreLocalDir,
          }));

  let reminderScheduler: ReminderScheduler | null = null;
  let notificationScheduler: NotificationWorkerScheduler | null = null;
  let exportMirrorScheduler: ExportMirrorScheduler | null = null;
  let recurringTemplateScheduler: RecurringTemplateScheduler | null = null;
  let automationScheduler: AutomationWorkerScheduler | null = null;
  let webhookScheduler: WebhookWorkerScheduler | null = null;
  let auditLogScheduler: AuditLogWorkerScheduler | null = null;
  let wikiVerificationScheduler: WikiVerificationScheduler | null = null;
  let trashRetentionScheduler: TrashRetentionScheduler | null = null;
  let bulkExportWorker: BulkExportWorker | null = null;
  let ragBackfillWorker: RagBackfillWorker | null = null;
  let ownedPdfRenderer: PdfRenderer | null = null;
  let realtimeBundle: RealtimeBundle | null = null;

  app.addHook('onClose', async () => {
    reminderScheduler?.stop();
    notificationScheduler?.stop();
    exportMirrorScheduler?.stop();
    automationScheduler?.stop();
    webhookScheduler?.stop();
    auditLogScheduler?.stop();
    wikiVerificationScheduler?.stop();
    trashRetentionScheduler?.stop();
    if (bulkExportWorker) {
      await bulkExportWorker.stop();
      bulkExportWorker = null;
    }
    if (ragBackfillWorker) {
      await ragBackfillWorker.stop();
      ragBackfillWorker = null;
    }
    if (ownedPdfRenderer) {
      await ownedPdfRenderer.close();
      ownedPdfRenderer = null;
    }
    if (recurringTemplateScheduler) {
      await recurringTemplateScheduler.stop();
      recurringTemplateScheduler = null;
    }
    if (realtimeBundle) {
      await realtimeBundle.close();
      realtimeBundle = null;
    }
    rateLimitService.close();
    if (db) {
      await db.destroy();
    }
  });

  if (!config.serveWebDist) {
    app.setNotFoundHandler((request, reply) => {
      const err = createApiError(
        404,
        'not_found',
        `Route ${request.method} ${request.url} not found`,
        {
          requestId: request.id,
        },
      );
      return reply.status(404).send(err);
    });
  }

  app.setErrorHandler((error, request, reply) => {
    const isProduction =
      config.nodeEnv === 'production' || process.env['NODE_ENV'] === 'production';

    if (error instanceof HttpError) {
      if (
        error.statusCode === 429 &&
        !reply.getHeader('retry-after') &&
        error.details &&
        typeof error.details['retry_after_seconds'] === 'number'
      ) {
        reply.header('Retry-After', String(error.details['retry_after_seconds']));
      }
      const redact500 = isProduction && error.statusCode >= 500;
      const envelope = createApiError(
        error.statusCode,
        error.code,
        redact500 ? 'Internal server error' : error.message,
        {
          requestId: request.id,
          ...(!redact500 && error.details !== undefined ? { details: error.details } : {}),
        },
      );
      return reply.status(envelope.status).send(envelope);
    }

    request.log.error(error);
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    const safeStatus = statusCode >= 400 && statusCode <= 599 ? statusCode : 500;
    const safeMessage =
      safeStatus >= 500 && isProduction
        ? 'Internal server error'
        : error instanceof Error
          ? error.message
          : 'Internal server error';
    const envelope = createApiError(
      safeStatus,
      safeStatus === 400 ? 'validation_error' : 'internal_error',
      safeMessage,
      { requestId: request.id },
    );
    return reply.status(envelope.status).send(envelope);
  });

  app.get('/health', async (_request, reply) => {
    const postgres: ServiceStatus = db
      ? (await checkPostgresHealth(db))
        ? 'up'
        : 'down'
      : 'unconfigured';

    const valkey: ServiceStatus = config.valkeyUrl
      ? (await checkValkeyHealth(config.valkeyUrl))
        ? 'up'
        : 'down'
      : 'unconfigured';

    const storage: ServiceStatus = blobStore ? 'up' : 'down';
    const isDegraded = postgres === 'down' || valkey === 'down' || storage === 'down';

    const payload = HealthResponseSchema.parse({
      status: isDegraded ? 'degraded' : 'ok',
      service: 'yesson-server',
      version: config.version,
      timestamp: new Date().toISOString(),
      uptime_seconds: Number(process.uptime().toFixed(2)),
      checks: {
        postgres,
        valkey,
        storage,
      },
    });

    return reply.status(200).send(payload);
  });

  const resolvePdfCapability = (): PdfExportCapabilityStatus =>
    evaluatePdfExportCapability({
      ...(options.runtimeCapabilities ?? {}),
      ...(options.pdfRenderer && options.runtimeCapabilities?.chromiumAvailable === undefined
        ? { chromiumAvailable: true }
        : {}),
    });

  app.get('/v1/meta', async (_request, reply) => {
    const pdfCapability = resolvePdfCapability();
    const payload = MetaResponseSchema.parse({
      name: 'Yesson',
      version: config.version,
      api_version: config.apiVersion,
      node_version: process.version,
      storage_driver: config.storageDriver,
      capabilities: {
        realtime: config.enableHocuspocus,
        jobs: config.enablePgBoss,
        openapi: true,
        pdf_export: pdfCapability.available,
        pdf_export_reason: pdfCapability.message,
        valkey: Boolean(config.valkeyUrl),
        memory_limit_mb: pdfCapability.memoryLimitMb,
      },
    });

    return reply.status(200).send(payload);
  });

  app.get('/openapi.json', async (_request, reply) => {
    const doc = buildOpenApiDocument({
      version: config.version,
      serverUrl: `http://localhost:${config.port}`,
    });
    return reply.status(200).send(doc);
  });

  await app.register(scalarApiReference, {
    routePrefix: '/docs/api',
    configuration: {
      title: 'Yesson API Reference',
      url: '/openapi.json',
      theme: 'default',
    },
  });

  let resolvedPermissionsService: PermissionsService | undefined;

  if (db) {
    const authAdapter: AuthAdapter =
      options.authAdapter ??
      new BetterAuthAdapter({
        db,
        secret: config.authSecret,
        baseUrl: config.authBaseUrl,
        nodeEnv: config.nodeEnv,
        trustedOrigins: config.authTrustedOrigins,
        allowNativeClients: config.allowNativeClients,
        sessionIdleTtlSeconds: config.sessionIdleTtlSeconds,
        sessionAbsoluteTtlSeconds: config.sessionAbsoluteTtlSeconds,
        ...(config.googleClientId ? { googleClientId: config.googleClientId } : {}),
        ...(config.googleClientSecret ? { googleClientSecret: config.googleClientSecret } : {}),
        ...(options.onSendResetPassword
          ? { onSendResetPassword: options.onSendResetPassword }
          : {}),
      });

    setBearerVerifier(async (request) => {
      const authHeader = request.headers.authorization;
      if (
        typeof authHeader !== 'string' ||
        !authHeader.trim().toLowerCase().startsWith('bearer ')
      ) {
        return false;
      }
      const headers = new Headers();
      headers.set('authorization', authHeader.trim());
      const session = await authAdapter.getSession(headers);
      if (!session) {
        return false;
      }
      request.authSession = session;
      request.actorId = session.user.id;
      return true;
    });

    const securityPolicyService = new SecurityPolicyService(db, {
      ...(config.bootstrapToken ? { bootstrapToken: config.bootstrapToken } : {}),
      instanceConfigService,
    });

    registerAuthContextHook(app, authAdapter, {
      requireAuth: config.requireAuth,
      allowActorSpoofing: config.allowActorSpoofing,
      serveWebDist: config.serveWebDist,
      db,
      securityPolicyService,
    });

    const identityService = new IdentityService(db, securityPolicyService);

    registerRateLimiting(app, {
      rateLimitService,
      ...(!isTestEnv && !options.rateLimit?.rules?.auth
        ? {
            getAuthRateLimitOverride: () => {
              const snapshot = instanceConfigService.getSnapshot();
              const presetVal = snapshot.controls.auth_rate_limit_per_minute?.effectiveValue;
              return typeof presetVal === 'number' && presetVal > 0 ? presetVal : undefined;
            },
          }
        : {}),
      onAuthRateLimited: async (request) => {
        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, unknown>)
            : null;
        const email = typeof body?.['email'] === 'string' ? body['email'] : null;
        const userId = request.actorId ?? null;
        if (email || userId) {
          await identityService.recordAuthSecurityAudit('auth.rate_limited', {
            userId,
            email,
            ipAddress: request.ip || null,
            userAgent:
              typeof request.headers['user-agent'] === 'string'
                ? request.headers['user-agent']
                : null,
            reason: 'auth_rate_limit_exceeded',
          });
        }
      },
    });

    const permissionsService = new PermissionsService(db, identityService, securityPolicyService);
    resolvedPermissionsService = permissionsService;

    const mfaService = new MfaService(db, keyring, {
      rpId: config.webauthnRpId,
      rpName: config.webauthnRpName,
      expectedOrigins: buildTrustedOrigins({
        baseUrl: config.authBaseUrl,
        nodeEnv: config.nodeEnv,
        allowNativeClients: config.allowNativeClients,
        extraOrigins: config.authTrustedOrigins,
      }),
    });

    registerIdentityRoutes(
      app,
      identityService,
      authAdapter,
      permissionsService,
      securityPolicyService,
      mfaService,
      rateLimitService,
      { allowNativeClients: config.allowNativeClients },
    );
    registerPermissionRoutes(app, permissionsService);
    registerSharingRoutes(
      app,
      new SharingService(db, identityService, permissionsService, securityPolicyService),
    );

    const ssoService = new SsoService(db, authAdapter, securityPolicyService, {
      baseUrl: config.authBaseUrl,
      authSecret: config.authSecret,
      keyring,
      oidcOptions: {
        ...(options.ssoFetchFn ? { fetchFn: options.ssoFetchFn } : {}),
        ...(options.allowPrivateSsoUrls !== undefined
          ? { allowPrivateSsoUrls: options.allowPrivateSsoUrls }
          : {}),
        ...(egressPolicy ? { egressPolicy } : {}),
      },
    });
    const scimService = new ScimService(db, authAdapter, securityPolicyService, config.authBaseUrl);
    registerSecurityRoutes(
      app,
      securityPolicyService,
      ssoService,
      scimService,
      authAdapter,
      instanceConfigService,
      { allowNativeClients: config.allowNativeClients },
    );

    const teamspacesService = new TeamspacesService(db, identityService);
    registerTeamspaceRoutes(app, teamspacesService);

    const blocksService = new BlocksService(db);
    registerBlockRoutes(
      app,
      blocksService,
      permissionsService,
      securityPolicyService,
      teamspacesService,
    );

    const searchAdapter =
      options.searchAdapter ?? new PostgresSearchAdapter(db, permissionsService);
    registerSearchRoutes(app, searchAdapter);

    const inboxService = new InboxService(db);
    registerInboxRoutes(app, inboxService, permissionsService, securityPolicyService);

    const commentsService = new CommentsService(db, permissionsService);
    registerCommentRoutes(app, commentsService);

    const updatesService = new UpdatesService(db, permissionsService);
    registerUpdateRoutes(app, updatesService);

    const emailTransport: EmailDigestTransport | null =
      options.emailDigestTransport !== undefined
        ? options.emailDigestTransport
        : config.smtpHost
          ? new SmtpEmailTransport({
              host: config.smtpHost,
              port: config.smtpPort,
              secure: config.smtpSecure,
              ...(config.smtpUser ? { user: config.smtpUser } : {}),
              ...(config.smtpPass ? { pass: config.smtpPass } : {}),
              from: config.smtpFrom,
            })
          : null;

    const notificationWorker = new NotificationWorker(
      db,
      permissionsService,
      emailTransport,
      config.smtpFrom,
    );
    registerNotificationRoutes(
      app,
      notificationWorker,
      new NotificationPreferencesService(db),
      securityPolicyService,
    );
    registerCustomEmojiRoutes(app, new CustomEmojiService(db, identityService));
    registerTranslationRoutes(
      app,
      new TranslationService(db, permissionsService, securityPolicyService, {
        keyring,
        fetchImpl: options.translationOptions?.fetchImpl,
        egress: {
          isLocalOnlyActive: () => instanceConfigService.isLocalOnlyActive(),
          egressPolicy,
          resolveDns: options.translationOptions?.resolveDns,
        },
      }),
      securityPolicyService,
    );

    const graphService = new GraphService(db, undefined, permissionsService);
    registerGraphRoutes(app, graphService);

    // MS-09 Part 2: Wiki Verification, Immutable Audit Log, Analytics & Data Retention
    const wikiVerificationService = new WikiVerificationService(db, permissionsService);
    registerWikiVerificationRoutes(app, wikiVerificationService, securityPolicyService);

    const auditLogWorker = new AuditLogWorker(db);
    const auditLogService = new AuditLogService(db);
    registerAuditRoutes(app, auditLogService, auditLogWorker, securityPolicyService);

    const analyticsService = new AnalyticsService(
      db,
      permissionsService,
      securityPolicyService,
      config.authSecret,
    );
    registerAnalyticsRoutes(app, analyticsService);

    const retentionService = new RetentionService(db, securityPolicyService);
    registerRetentionRoutes(app, retentionService, securityPolicyService);

    const ragIndexingService = new RagIndexingService(db, permissionsService, {
      keyring,
      ...(egressPolicy
        ? {
            validationOptions: {
              hostEgressPolicy: egressPolicy,
              ...(options.ragIndexingOptions?.validationOptions ?? {}),
            },
          }
        : options.ragIndexingOptions?.validationOptions
          ? { validationOptions: options.ragIndexingOptions.validationOptions }
          : {}),
      ...(options.ragIndexingOptions?.fetchImpl
        ? { fetchImpl: options.ragIndexingOptions.fetchImpl }
        : {}),
      ...(options.ragIndexingOptions?.embeddingTimeoutMs !== undefined
        ? { embeddingTimeoutMs: options.ragIndexingOptions.embeddingTimeoutMs }
        : {}),
      ...(options.ragIndexingOptions?.embeddingMaxBatchSize !== undefined
        ? { embeddingMaxBatchSize: options.ragIndexingOptions.embeddingMaxBatchSize }
        : {}),
      ...(options.ragIndexingOptions?.rerankTimeoutMs !== undefined
        ? { rerankTimeoutMs: options.ragIndexingOptions.rerankTimeoutMs }
        : {}),
      ...(options.ragIndexingOptions?.qdrantEndpointMode
        ? { qdrantEndpointMode: options.ragIndexingOptions.qdrantEndpointMode }
        : {}),
    });
    const hybridRetrievalService = new HybridRetrievalService(
      db,
      searchAdapter,
      ragIndexingService,
    );
    const ragBackfillService = new RagBackfillService(
      db,
      ragIndexingService,
      options.ragBackfillOptions,
    );
    const shouldRunRagBackfillPgBoss =
      options.enableRagBackfillWorker ?? (config.nodeEnv !== 'test' && config.enablePgBoss);
    ragBackfillWorker = new RagBackfillWorker(ragBackfillService, {
      ...(shouldRunRagBackfillPgBoss && config.databaseUrl
        ? { databaseUrl: config.databaseUrl }
        : {}),
      ...(options.ragAutoRunBackfillInProcess !== undefined
        ? { autoRunInProcess: options.ragAutoRunBackfillInProcess }
        : {}),
      onError: (err) => {
        app.log.error({ err }, 'RagBackfillWorker job failed');
      },
    });
    if (shouldRunRagBackfillPgBoss) {
      await ragBackfillWorker.start();
    }

    let databaseBroadcaster = options.databaseBroadcaster;
    if (config.enableHocuspocus) {
      const projectionsWorker = new ProjectionsWorker(db, { ragIndexer: ragIndexingService });
      realtimeBundle = createRealtimeBundle({
        db,
        permissionsService,
        securityPolicyService,
        authAdapter,
        rateLimitService,
        allowedOrigins,
        trustProxy: config.trustProxy,
        requireAuth: config.requireAuth,
        allowActorSpoofing: config.allowActorSpoofing,
        ...(config.valkeyUrl ? { valkeyUrl: config.valkeyUrl } : {}),
        valkeyPrefix: config.valkeyPrefix,
        ...(instanceConfigService.isLocalOnlyActive() ? { address: config.host } : {}),
        port: config.hocuspocusPort,
        onAfterStoreDocument: async (workspaceId) => {
          try {
            await projectionsWorker.processPendingEvents(workspaceId);
          } catch (err) {
            app.log.error({ err, workspaceId }, 'ProjectionsWorker post-store projection failed');
          }
        },
      });
      await realtimeBundle.broadcaster.start();
      await realtimeBundle.server.listen();
      databaseBroadcaster ??= realtimeBundle.broadcaster;

      // Live WebSocket revocation hook on permission, membership, session, or lock changes (BUG-039)
      const activeRealtime = realtimeBundle;
      app.addHook('onResponse', async (request, reply) => {
        if (reply.statusCode < 200 || reply.statusCode >= 300) return;
        const method = request.method.toUpperCase();
        if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

        const routeUrl = request.routeOptions?.url ?? '';
        const params = (request.params ?? {}) as Record<string, string | undefined>;
        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, unknown>)
            : {};

        if (
          (routeUrl === '/api/pages/:id' || routeUrl === '/internal/pages/:id') &&
          body['is_locked'] === true &&
          params['id']
        ) {
          activeRealtime.revokeConnections({
            blockId: params['id'],
            onlyWriters: true,
            reason: 'Page locked',
          });
        } else if (
          routeUrl.includes('/permissions') ||
          routeUrl.includes('/share') ||
          routeUrl.includes('/general-access') ||
          routeUrl.includes('/restrict-access')
        ) {
          const blockId =
            params['id'] ??
            params['blockId'] ??
            params['pageId'] ??
            request.changedPermissionBlockId;
          if (blockId) {
            activeRealtime.revokeConnections({
              blockId,
              reason: 'Page permissions updated',
            });
          }
        } else if (
          routeUrl.includes('/members/') ||
          routeUrl === '/api/auth/logout' ||
          routeUrl === '/api/auth/sign-out' ||
          routeUrl.includes('/sessions')
        ) {
          const targetUserId = params['userId'] ?? request.authSession?.user.id;
          const targetWsId = params['workspaceId'];
          if (targetUserId) {
            activeRealtime.revokeConnections({
              userId: targetUserId,
              ...(targetWsId ? { workspaceId: targetWsId } : {}),
              reason: 'Session or membership revoked',
            });
          }
        }
      });
    }

    const databasesService = new DatabasesService(db, permissionsService);
    const shouldRunRecurring = config.nodeEnv !== 'test' && config.enablePgBoss;
    if (shouldRunRecurring) {
      recurringTemplateScheduler = new RecurringTemplateScheduler(db, databasesService, {
        ...(config.databaseUrl ? { databaseUrl: config.databaseUrl } : {}),
      });
      await recurringTemplateScheduler.start();
    }
    registerDatabaseRoutes(
      app,
      databasesService,
      permissionsService,
      databaseBroadcaster,
      {
        ...(options.publicFormRateLimit ?? {}),
        rateLimitService,
      },
      recurringTemplateScheduler,
      securityPolicyService,
    );

    const systemTemplatesService = new SystemTemplatesService(blocksService, databasesService);
    registerSystemTemplateAndHomeRoutes(
      app,
      systemTemplatesService,
      databasesService,
      permissionsService,
    );

    const automationService = new AutomationService(db, databasesService, {
      permissionsService,
      keyring,
      ...(options.webhookOptions || egressPolicy
        ? {
            webhookOptions: {
              ...(egressPolicy ? { egressPolicy } : {}),
              ...(options.webhookOptions ?? {}),
            },
          }
        : {}),
    });
    registerAutomationRoutes(app, db, automationService, permissionsService);

    // Integrations, OAuth 2.1 + PKCE & Notion-Compatible Public REST API (/v1/*) (MS-08 Part 1)
    const integrationsService = new IntegrationsService(db, permissionsService);
    const oauthService = new OAuthService(db, permissionsService);
    registerIntegrationRoutes(
      app,
      integrationsService,
      oauthService,
      config.authBaseUrl,
      securityPolicyService,
    );

    // MS-19: Opt-In Mandatory-ACL RAG Infrastructure routes (/api/workspaces/:workspaceId/rag/*)
    registerRagRoutes(app, {
      db,
      ragIndexingService,
      hybridRetrievalService,
      ragBackfillService,
      ...(ragBackfillWorker ? { ragBackfillWorker } : {}),
      securityPolicyService,
      permissionsService,
      integrationsService,
    });

    const publicApiRateLimiter = new PublicApiRateLimiter({
      maxRequests:
        options.publicApiRateLimit?.maxRequests ??
        options.rateLimit?.rules?.public_api?.maxRequests ??
        config.publicApiRateLimitMax,
      windowMs:
        options.publicApiRateLimit?.windowMs ??
        options.rateLimit?.rules?.public_api?.windowMs ??
        config.publicApiRateLimitWindowMs,
      rateLimitService,
    });
    registerPublicApiRoutes(app, {
      db,
      baseUrl: config.authBaseUrl,
      integrationsService,
      permissionsService,
      blocksService,
      databasesService,
      commentsService,
      searchAdapter,
      graphService,
      hybridRetrievalService,
      rateLimiter: publicApiRateLimiter,
    });

    // Signed Outbound Webhooks (MS-08 Part 2 — migrated to unified keyring in P-M13-02)
    const webhooksService = new WebhooksService(db, keyring, {
      ...(options.outboundWebhookOptions?.resolveDns
        ? { resolveDns: options.outboundWebhookOptions.resolveDns }
        : {}),
      ...(egressPolicy ? { egressPolicy } : {}),
    });
    const webhookWorker = new WebhookWorker(db, permissionsService, keyring, {
      ...(egressPolicy ? { egressPolicy } : {}),
      ...(options.outboundWebhookOptions ?? {}),
    });
    registerWebhookRoutes(app, webhooksService, webhookWorker, securityPolicyService);

    const shouldRunWebhookWorker = options.enableWebhookWorker ?? config.nodeEnv !== 'test';
    if (shouldRunWebhookWorker) {
      webhookScheduler = new WebhookWorkerScheduler(webhookWorker, 2_000, (err) => {
        app.log.error({ err }, 'WebhookWorkerScheduler tick failed');
      });
      webhookScheduler.start();
    }

    const shouldRunAutomationWorker = options.enableAutomationWorker ?? config.nodeEnv !== 'test';
    if (shouldRunAutomationWorker) {
      automationScheduler = new AutomationWorkerScheduler(automationService, 2_000, (err) => {
        app.log.error({ err }, 'AutomationWorkerScheduler tick failed');
      });
      automationScheduler.start();
    }

    const portabilityService = new PortabilityImportService(db, blobStore);
    const exportMirrorService = new ExportMirrorService(db, blobStore);
    const pdfRenderer = options.pdfRenderer ?? new PlaywrightPdfRenderer();
    if (!options.pdfRenderer) {
      ownedPdfRenderer = pdfRenderer;
    }
    const bulkExportService = new BulkExportService(
      db,
      blobStore,
      permissionsService,
      securityPolicyService,
      pdfRenderer,
      resolvePdfCapability,
    );
    const shouldRunBulkExportWorker = options.enableBulkExportWorker ?? config.nodeEnv !== 'test';
    if (shouldRunBulkExportWorker) {
      bulkExportWorker = new BulkExportWorker(bulkExportService, {
        ...(config.databaseUrl ? { databaseUrl: config.databaseUrl } : {}),
        onError: (err) => {
          app.log.error({ err }, 'BulkExportWorker job failed');
        },
      });
      await bulkExportWorker.start();
    }

    registerPortabilityRoutes(app, portabilityService, {
      exportMirrorService,
      ...(config.exportMirrorOutDir ? { exportMirrorOutDir: config.exportMirrorOutDir } : {}),
      ...(config.exportMirrorWorkspaceId
        ? { exportMirrorWorkspaceId: config.exportMirrorWorkspaceId }
        : {}),
      permissionsService,
      securityPolicyService,
      bulkExportService,
      ...(bulkExportWorker ? { bulkExportWorker } : {}),
      ...(options.notionFetchFn ? { notionFetchFn: options.notionFetchFn } : {}),
      ...(egressPolicy ? { egressPolicy } : {}),
      ...(options.notionRetryBaseDelayMs !== undefined
        ? { retryBaseDelayMs: options.notionRetryBaseDelayMs }
        : {}),
    });

    // Publish to Web (MS-09 Part 3)
    const publishService = new PublishService(
      db,
      permissionsService,
      securityPolicyService,
      config.authSecret,
      {
        ...(config.usercontentOrigin ? { usercontentOrigin: config.usercontentOrigin } : {}),
        blobSignedUrlTtlSeconds: config.blobSignedUrlTtlSeconds,
      },
    );
    registerPublishRoutes(app, publishService);

    if (
      config.exportMirrorEnabled &&
      config.exportMirrorWorkspaceId &&
      config.exportMirrorOutDir &&
      config.nodeEnv !== 'test'
    ) {
      exportMirrorScheduler = new ExportMirrorScheduler({
        db,
        mirrorService: exportMirrorService,
        workspaceId: config.exportMirrorWorkspaceId,
        outDir: config.exportMirrorOutDir,
        schedule: config.exportMirrorSchedule,
        onError: (err) => {
          app.log.error({ err }, 'ExportMirrorScheduler run failed');
        },
      });
      exportMirrorScheduler.start();
    }

    const shouldRunScheduler = options.enableReminderScheduler ?? config.nodeEnv !== 'test';
    if (shouldRunScheduler) {
      reminderScheduler = new ReminderScheduler(inboxService, 15_000, (err) => {
        app.log.error({ err }, 'ReminderScheduler tick failed');
      });
      reminderScheduler.start();
    }

    const shouldRunNotifWorker = options.enableNotificationWorker ?? config.nodeEnv !== 'test';
    if (shouldRunNotifWorker) {
      notificationScheduler = new NotificationWorkerScheduler(notificationWorker, 5_000, (err) => {
        app.log.error({ err }, 'NotificationWorker tick failed');
      });
      notificationScheduler.start();
    }

    const shouldRunAuditWorker = options.enableAuditLogWorker ?? config.nodeEnv !== 'test';
    if (shouldRunAuditWorker) {
      auditLogScheduler = new AuditLogWorkerScheduler(auditLogWorker, 5_000, (err) => {
        app.log.error({ err }, 'AuditLogWorker tick failed');
      });
      auditLogScheduler.start();
    }

    const shouldRunWikiScheduler =
      options.enableWikiVerificationScheduler ?? config.nodeEnv !== 'test';
    if (shouldRunWikiScheduler) {
      wikiVerificationScheduler = new WikiVerificationScheduler(
        wikiVerificationService,
        60_000,
        (err) => {
          app.log.error({ err }, 'WikiVerificationScheduler tick failed');
        },
      );
      wikiVerificationScheduler.start();
    }

    const shouldRunRetentionScheduler =
      options.enableRetentionScheduler ?? config.nodeEnv !== 'test';
    if (shouldRunRetentionScheduler) {
      trashRetentionScheduler = new TrashRetentionScheduler(retentionService, 3_600_000, (err) => {
        app.log.error({ err }, 'TrashRetentionScheduler tick failed');
      });
      trashRetentionScheduler.start();
    }

    if (config.nodeEnv !== 'test') {
      void cleanupOrphanPropertyExpressionIndexes(db)
        .then(({ dropped }) => {
          if (dropped.length > 0) {
            app.log.info(
              { droppedCount: dropped.length },
              'Cleaned up orphan property expression indexes on startup',
            );
          }
        })
        .catch((err) => {
          app.log.warn({ err }, 'Startup orphan property expression index cleanup failed');
        });
    }
  } else {
    registerAuthContextHook(app, options.authAdapter ?? null, {
      requireAuth: config.requireAuth,
      allowActorSpoofing: config.allowActorSpoofing,
      serveWebDist: config.serveWebDist,
    });
    registerRateLimiting(app, { rateLimitService });
    if (options.searchAdapter) {
      registerSearchRoutes(app, options.searchAdapter);
    }
  }
  // Dedicated machine-level Host Control Plane (`/host-admin/*` — ADR-0009).
  // Registered unconditionally outside `if (db)` so bootstrap diagnostics, backup listing,
  // and rollback remain operational even when PostgreSQL is stopped or unconfigured.
  const hostingService = new HostingControlPlaneService(
    config,
    instanceConfigService,
    db,
    blobStore,
    options.hosting,
  );
  await registerHostingRoutes(app, hostingService, {
    ...(config.hostAdminToken ? { hostAdminToken: config.hostAdminToken } : {}),
    allowLoopbackIpc: config.hostAdminAllowLoopback,
    isLoopbackOnlyEnforced: () =>
      config.hostAdminLoopbackOnly || instanceConfigService.isLocalOnlyActive(),
    allowedOrigins,
  });

  registerSyncedBlockRoutes(app, db, resolvedPermissionsService);
  registerMediaRoutes(app, {
    db,
    blobStore,
    ...(resolvedPermissionsService ? { permissionsService: resolvedPermissionsService } : {}),
    authSecret: config.authSecret,
    ...(config.usercontentOrigin ? { usercontentOrigin: config.usercontentOrigin } : {}),
    blobSignedUrlTtlSeconds: config.blobSignedUrlTtlSeconds,
    ...(options.maxUploadBytes !== undefined ? { maxUploadBytes: options.maxUploadBytes } : {}),
    ...(options.unfurlOptions || egressPolicy
      ? {
          unfurlOptions: {
            ...(egressPolicy ? { egressPolicy } : {}),
            ...(options.unfurlOptions ?? {}),
          },
        }
      : {}),
  });

  // Single-node static web serving (`SERVE_WEB_DIST=true` — ADR-0009 / P-M16-02).
  // Registered last so every API, auth, public, media, and `/host-admin/*` route
  // matches first, while static assets and SPA routes serve cleanly via `@fastify/static`.
  if (config.serveWebDist) {
    await registerStaticWebDist(app, {
      webDistDir: config.webDistDir,
      ...(config.usercontentOrigin ? { usercontentOrigin: config.usercontentOrigin } : {}),
    });
  }

  return app;
}
