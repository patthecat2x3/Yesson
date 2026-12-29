import {
  PageActivityCategorySchema,
  PageActivityItemSchema,
  PageFollowStatusSchema,
  PageUpdatesResponseSchema,
  RecordSuggestionEventRequestSchema,
  TogglePageFollowRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { UpdatesService } from './service.js';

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

export function registerUpdateRoutes(app: FastifyInstance, updatesService: UpdatesService): void {
  app.get('/api/pages/:pageId/updates', async (request, reply) => {
    const pageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['pageId'],
    );
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const userId =
      typeof q['user_id'] === 'string' && q['user_id'].length > 0 ? q['user_id'] : undefined;
    const category =
      typeof q['category'] === 'string' && q['category'].length > 0
        ? parseOrThrow(PageActivityCategorySchema, q['category'])
        : undefined;
    const limit = typeof q['limit'] === 'string' ? Number(q['limit']) : undefined;
    const actorId = resolveRequestActorId(request, q['actor_id'] ?? userId);

    const res = await updatesService.listPageUpdates(workspaceId, pageId, {
      ...(userId ? { userId } : {}),
      ...(category ? { category } : {}),
      ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      actorId,
      enforceAcl: shouldEnforceAcl(request, actorId),
    });

    return reply.status(200).send(PageUpdatesResponseSchema.parse(res));
  });

  app.put('/api/pages/:pageId/follow', async (request, reply) => {
    const pageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['pageId'],
    );
    const input = parseOrThrow(TogglePageFollowRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, input.user_id);
    const res = await updatesService.setFollow(
      pageId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send(PageFollowStatusSchema.parse(res));
  });

  app.post('/api/pages/:pageId/suggestions/events', async (request, reply) => {
    const pageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['pageId'],
    );
    const input = parseOrThrow(RecordSuggestionEventRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, input.author_id);
    const res = await updatesService.recordSuggestionEvent(
      pageId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(201).send(PageActivityItemSchema.parse(res));
  });
}
