import {
  PageAnalyticsResponseSchema,
  RecordPageViewRequestSchema,
  RecordPageViewResponseSchema,
  UpdateViewerHistoryPrefRequestSchema,
  UpdateViewerHistoryPrefResponseSchema,
  WorkspaceAnalyticsResponseSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { AnalyticsService } from './service.js';
import { parseOrThrow } from '../../lib/helpers.js';

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  analyticsService: AnalyticsService,
): void {
  const pagePrefixes = ['/api/pages', '/internal/pages'] as const;

  for (const prefix of pagePrefixes) {
    app.post(`${prefix}/:id/views`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const blockId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(RecordPageViewRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);

      const res = await analyticsService.recordPageView(
        body.workspace_id,
        blockId,
        actorId,
        body.viewer_token,
      );
      return reply.status(200).send(RecordPageViewResponseSchema.parse(res));
    });

    app.get(`${prefix}/:id/analytics`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = (request.query ?? {}) as Record<string, unknown>;
      const blockId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const rawDays = query['days'] !== undefined ? Number(query['days']) : 30;
      const days = Number.isFinite(rawDays) ? rawDays : 30;

      const res = await analyticsService.getPageAnalytics(workspaceId, blockId, actorId, days);
      return reply.status(200).send(PageAnalyticsResponseSchema.parse(res));
    });

    app.put(`${prefix}/:id/analytics/viewer-preference`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const blockId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateViewerHistoryPrefRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);

      const res = await analyticsService.setViewerHistoryPreference(
        body.workspace_id,
        blockId,
        actorId,
        body.allow,
      );
      return reply.status(200).send(UpdateViewerHistoryPrefResponseSchema.parse(res));
    });
  }

  const wsPrefixes = ['/api/workspaces', '/internal/workspaces'] as const;

  for (const prefix of wsPrefixes) {
    app.get(`${prefix}/:workspaceId/analytics`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const query = (request.query ?? {}) as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const rawDays = query['days'] !== undefined ? Number(query['days']) : 30;
      const days = Number.isFinite(rawDays) ? rawDays : 30;

      const res = await analyticsService.getWorkspaceAnalytics(workspaceId, actorId, days);
      return reply.status(200).send(WorkspaceAnalyticsResponseSchema.parse(res));
    });
  }
}
