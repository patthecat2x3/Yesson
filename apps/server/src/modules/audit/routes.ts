import {
  AuditChainVerificationResponseSchema,
  AuditLogListResponseSchema,
  AuditLogProcessResponseSchema,
  AuditLogQuerySchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { AuditLogService } from './service.js';
import type { AuditLogWorker } from './worker.js';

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

export function registerAuditRoutes(
  app: FastifyInstance,
  auditService: AuditLogService,
  auditWorker: AuditLogWorker,
  securityPolicyService: SecurityPolicyService,
): void {
  const prefixes = ['/api/workspaces', '/internal/workspaces'] as const;

  for (const prefix of prefixes) {
    app.get(`${prefix}/:workspaceId/audit-log`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const queryObj = (request.query ?? {}) as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, queryObj['request_actor_id']);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      // Drain pending outbox events opportunistically so admin sees fresh events immediately
      await auditWorker.processPendingEvents(workspaceId);

      const parsedQuery = parseOrThrow(AuditLogQuerySchema, {
        ...(queryObj['actor_id'] ? { actor_id: queryObj['actor_id'] } : {}),
        ...(queryObj['event_type'] ? { event_type: queryObj['event_type'] } : {}),
        ...(queryObj['category'] ? { category: queryObj['category'] } : {}),
        ...(queryObj['target_id'] ? { target_id: queryObj['target_id'] } : {}),
        ...(queryObj['date_from'] ? { date_from: queryObj['date_from'] } : {}),
        ...(queryObj['date_to'] ? { date_to: queryObj['date_to'] } : {}),
        ...(queryObj['search'] ? { search: queryObj['search'] } : {}),
        ...(queryObj['cursor'] ? { cursor: queryObj['cursor'] } : {}),
        ...(queryObj['limit'] !== undefined ? { limit: queryObj['limit'] } : {}),
      });

      const res = await auditService.queryAuditEvents(workspaceId, parsedQuery);
      return reply.status(200).send(AuditLogListResponseSchema.parse(res));
    });

    app.get(`${prefix}/:workspaceId/audit-log/export`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const queryObj = (request.query ?? {}) as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, queryObj['request_actor_id']);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      await auditWorker.processPendingEvents(workspaceId);

      const rawFormat = String(queryObj['format'] ?? 'json').toLowerCase();
      if (rawFormat !== 'csv' && rawFormat !== 'json') {
        throw new HttpError(400, 'validation_error', 'format must be csv or json');
      }

      const parsedQuery = parseOrThrow(AuditLogQuerySchema, {
        ...(queryObj['actor_id'] ? { actor_id: queryObj['actor_id'] } : {}),
        ...(queryObj['event_type'] ? { event_type: queryObj['event_type'] } : {}),
        ...(queryObj['category'] ? { category: queryObj['category'] } : {}),
        ...(queryObj['target_id'] ? { target_id: queryObj['target_id'] } : {}),
        ...(queryObj['date_from'] ? { date_from: queryObj['date_from'] } : {}),
        ...(queryObj['date_to'] ? { date_to: queryObj['date_to'] } : {}),
        ...(queryObj['search'] ? { search: queryObj['search'] } : {}),
      });

      const exported = await auditService.exportAuditEvents(workspaceId, parsedQuery, rawFormat);
      return reply
        .status(200)
        .header('Content-Type', exported.contentType)
        .header('Content-Disposition', `attachment; filename="${exported.filename}"`)
        .send(exported.body);
    });

    app.post(`${prefix}/:workspaceId/audit-log/process`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const actorId = resolveRequestActorId(request);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      const result = await auditWorker.processPendingEvents(workspaceId);
      return reply.status(200).send(AuditLogProcessResponseSchema.parse(result));
    });

    app.get(`${prefix}/:workspaceId/audit/verify`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const queryObj = (request.query ?? {}) as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, queryObj['request_actor_id']);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      await auditWorker.processPendingEvents(workspaceId);
      const result = await auditService.verifyAuditChain(workspaceId);
      return reply.status(200).send(AuditChainVerificationResponseSchema.parse(result));
    });
  }
}
