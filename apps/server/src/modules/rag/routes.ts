import {
  ControlRagBackfillRequestSchema,
  RagBackfillJobListResponseSchema,
  RagBackfillJobSchema,
  RagChunkItemSchema,
  RagChunkListQuerySchema,
  RagChunkListResponseSchema,
  RagChunkUpdateRequestSchema,
  RagProviderConfigSchema,
  RagRetrieveRequestSchema,
  RagRetrieveResponseSchema,
  StartRagBackfillRequestSchema,
  UpdateRagProviderConfigRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { IntegrationsService } from '../integrations/service.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { RagBackfillService, RagBackfillWorker } from './backfill-worker.js';
import type { HybridRetrievalService } from './hybrid-retrieval.js';
import type { RagIndexingService } from './indexing-service.js';
import { createReadableAclScope } from './interfaces.js';
import { parseOrThrow } from '../../lib/helpers.js';

export interface RegisterRagRoutesDeps {
  readonly db?: Kysely<Database>;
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
    db,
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
    let botIntegrationId: string | null = null;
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
          // Strictly enforce `read_retrieval` capability (no read_content fallback — BUG-040)
          if (!botAuth.capabilities.read_retrieval) {
            if (db) {
              await db
                .insertInto('event_outbox')
                .values({
                  workspace_id: workspaceId,
                  event_type: 'retrieval.access_denied',
                  actor_id: botAuth.botUserId,
                  payload: JSON.stringify({
                    workspace_id: workspaceId,
                    integration_app_id: botAuth.integrationAppId,
                    reason: 'missing_read_retrieval_capability',
                    route: '/api/workspaces/:workspaceId/rag/retrieve',
                    request_id: request.id,
                  }),
                })
                .execute()
                .catch(() => {});
            }
            throw new HttpError(
              403,
              'forbidden',
              'Integration token lacks required read_retrieval capability',
            );
          }
          actorId = botAuth.botUserId;
          botIntegrationId = botAuth.integrationAppId;
        }
      }
    }

    const resolvedActor = await permissionsService.resolveActor(workspaceId, actorId);
    if (!resolvedActor.isLegacyOpenWorkspace && !resolvedActor.userId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required for RAG retrieval');
    }
    // Reject cross-tenant outsiders who are not workspace members, guests, or workspace bots (BUG-032/BUG-040)
    if (!resolvedActor.isLegacyOpenWorkspace && !botIntegrationId && !resolvedActor.workspaceRole) {
      throw new HttpError(403, 'forbidden', 'Workspace access required for RAG retrieval');
    }

    const rawBody =
      request.body && typeof request.body === 'object'
        ? { ...(request.body as Record<string, unknown>), workspace_id: workspaceId }
        : { workspace_id: workspaceId };
    const body = parseOrThrow(RagRetrieveRequestSchema, rawBody);

    const scope = createReadableAclScope(workspaceId, resolvedActor.userId);
    const response = await hybridRetrievalService.retrieve(scope, body);

    if (db) {
      await db
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'rag.retrieve',
          actor_id: resolvedActor.userId,
          payload: JSON.stringify({
            workspace_id: workspaceId,
            ...(botIntegrationId ? { integration_app_id: botIntegrationId } : {}),
            mode: response.mode_executed,
            result_count: response.results.length,
            truncated: response.truncated,
            request_id: request.id,
          }),
        })
        .execute()
        .catch(() => {});
    }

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

  // 7. List & search indexed workspace RAG chunks (admin inspector) — workspace_admin
  app.get('/api/workspaces/:workspaceId/rag/chunks', async (request, reply) => {
    const { workspaceId: rawWs } = request.params as { workspaceId: string };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const query = parseOrThrow(RagChunkListQuerySchema, request.query ?? {});
    const list = await ragIndexingService.listChunks(workspaceId, query);
    return reply.status(200).send(RagChunkListResponseSchema.parse(list));
  });

  // 8. Manually edit a RAG chunk (+ SHA-256 hash recalc + optional re-embed) — workspace_admin
  app.patch('/api/workspaces/:workspaceId/rag/chunks/:chunkId', async (request, reply) => {
    const { workspaceId: rawWs, chunkId: rawChunkId } = request.params as {
      workspaceId: string;
      chunkId: string;
    };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const chunkId = parseOrThrow(uuidV7Schema, rawChunkId);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const body = parseOrThrow(RagChunkUpdateRequestSchema, request.body);
    const updated = await ragIndexingService.updateChunk(workspaceId, chunkId, body, actorId);
    return reply.status(200).send(RagChunkItemSchema.parse(updated));
  });

  // 9. Delete an indexed RAG chunk — workspace_admin
  app.delete('/api/workspaces/:workspaceId/rag/chunks/:chunkId', async (request, reply) => {
    const { workspaceId: rawWs, chunkId: rawChunkId } = request.params as {
      workspaceId: string;
      chunkId: string;
    };
    const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
    const chunkId = parseOrThrow(uuidV7Schema, rawChunkId);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const result = await ragIndexingService.deleteChunk(workspaceId, chunkId, actorId);
    return reply.status(200).send(result);
  });
}
