import {
  ControlRagBackfillRequestSchema,
  RagBackfillJobListResponseSchema,
  RagBackfillJobSchema,
  RagProviderConfigSchema,
  RagRetrieveRequestSchema,
  RagRetrieveResponseSchema,
  StartRagBackfillRequestSchema,
  UpdateRagProviderConfigRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { IntegrationsService } from '../integrations/service.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { RagBackfillService, RagBackfillWorker } from './backfill-worker.js';
import type { HybridRetrievalService } from './hybrid-retrieval.js';
import type { RagIndexingService } from './indexing-service.js';
import { createReadableAclScope } from './interfaces.js';

function parseOrThrow<T>(
  schema: {
    safeParse: (
      v: unknown,
    ) => { success: true; data: T } | { success: false; error: { issues: unknown[] } };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_error', 'Request validation failed', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export interface RegisterRagRoutesDeps {
  readonly ragIndexingService: RagIndexingService;
  readonly hybridRetrievalService: HybridRetrievalService;
  readonly ragBackfillService: RagBackfillService;
  readonly ragBackfillWorker?: RagBackfillWorker;
  readonly securityPolicyService: SecurityPolicyService;
  readonly permissionsService: PermissionsService;
  readonly integrationsService?: IntegrationsService;
}

export function registerRagRoutes(app: FastifyInstance, deps: RegisterRagRoutesDeps): void {
  const {
    ragIndexingService,
    hybridRetrievalService,
    ragBackfillService,
    ragBackfillWorker,
    securityPolicyService,
    permissionsService,
    integrationsService,
  } = deps;

  // 1. Read workspace RAG provider configuration (redacted; default-OFF) — workspace_admin
  app.get('/api/workspaces/:workspaceId/rag/config', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const config = await ragIndexingService.getProviderConfig(workspaceId);
    return reply.status(200).send(RagProviderConfigSchema.parse(config));
  });

  // 2. Update workspace RAG provider configuration — workspace_admin
  app.put('/api/workspaces/:workspaceId/rag/config', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const body = parseOrThrow(UpdateRagProviderConfigRequestSchema, request.body);
    const updated = await ragIndexingService.updateProviderConfig(workspaceId, body, actorId);
    return reply.status(200).send(RagProviderConfigSchema.parse(updated));
  });

  // 3. Execute mandatory-ACL hybrid RRF retrieval — workspace_acl (users, guests & bots)
  app.post('/api/workspaces/:workspaceId/rag/retrieve', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);

    // Support authenticated session/actor OR integration bot Bearer token
    let actorId = resolveRequestActorId(request);
    if (!actorId && integrationsService) {
      const authHeader = request.headers.authorization;
      if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.slice(7).trim();
        if (token.length > 0) {
          const botAuth = await integrationsService.resolveBearerToken(token);
          if (!botAuth) {
            throw new HttpError(401, 'unauthorized', 'Invalid integration bearer token');
          }
          if (botAuth.workspaceId !== workspaceId) {
            throw new HttpError(403, 'forbidden', 'Integration token belongs to another workspace');
          }
          if (!botAuth.capabilities.read_retrieval && !botAuth.capabilities.read_content) {
            throw new HttpError(
              403,
              'forbidden',
              'Integration token lacks read_retrieval or read_content capability',
            );
          }
          actorId = botAuth.botUserId;
        }
      }
    }

    const resolvedActor = await permissionsService.resolveActor(workspaceId, actorId);
    if (!resolvedActor.isLegacyOpenWorkspace && !resolvedActor.userId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required for RAG retrieval');
    }

    const rawBody =
      request.body && typeof request.body === 'object'
        ? { ...(request.body as Record<string, unknown>), workspace_id: workspaceId }
        : { workspace_id: workspaceId };
    const body = parseOrThrow(RagRetrieveRequestSchema, rawBody);

    const scope = createReadableAclScope(workspaceId, resolvedActor.userId);
    const response = await hybridRetrievalService.retrieve(scope, body);
    return reply.status(200).send(RagRetrieveResponseSchema.parse(response));
  });

  // 4. List workspace RAG backfill jobs — workspace_admin
  app.get('/api/workspaces/:workspaceId/rag/backfill', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const jobs = await ragBackfillService.listJobs(workspaceId);
    return reply.status(200).send(RagBackfillJobListResponseSchema.parse(jobs));
  });

  // 5. Start a crash-resumable, rate-throttled RAG backfill job — workspace_admin
  app.post('/api/workspaces/:workspaceId/rag/backfill', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const body = parseOrThrow(StartRagBackfillRequestSchema, request.body ?? {});
    const job = await ragBackfillService.startJob(workspaceId, body, actorId);

    if (ragBackfillWorker) {
      await ragBackfillWorker.enqueue(job.id, workspaceId);
    }

    return reply.status(201).send(RagBackfillJobSchema.parse(job));
  });

  // 6. Pause, resume, or cancel a RAG backfill job — workspace_admin
  app.patch('/api/workspaces/:workspaceId/rag/backfill/:jobId', async (request, reply) => {
    const { workspaceId: rawWs, jobId: rawJobId } = request.params as {
      workspaceId: string;
      jobId: string;
    };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const jobId = parseOrThrow(uuidV7Schema, rawJobId);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const body = parseOrThrow(ControlRagBackfillRequestSchema, request.body);
    const { job, shouldEnqueue } = await ragBackfillService.controlJob(
      workspaceId,
      jobId,
      body,
      actorId,
    );

    if (shouldEnqueue && ragBackfillWorker) {
      await ragBackfillWorker.enqueue(job.id, workspaceId);
    }

    return reply.status(200).send(RagBackfillJobSchema.parse(job));
  });
}
