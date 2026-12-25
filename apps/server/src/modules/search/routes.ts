import { SearchQuerySchema, SearchResponseSchema } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { SearchAdapter } from './adapter.js';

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

export function registerSearchRoutes(app: FastifyInstance, adapter: SearchAdapter): void {
  app.post('/internal/search', async (request, reply) => {
    const rawBody = (request.body ?? {}) as Record<string, unknown>;
    const input = parseOrThrow(SearchQuerySchema, request.body);
    const actorId = resolveRequestActorId(request, rawBody['actor_id']);
    const result = await adapter.search(input, {
      actorId,
      enforceAcl: shouldEnforceAcl(request, actorId),
    });
    return reply.status(200).send(SearchResponseSchema.parse(result));
  });

  app.get('/internal/search', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const normalized = {
      workspace_id: q['workspace_id'],
      query: typeof q['query'] === 'string' ? q['query'] : typeof q['q'] === 'string' ? q['q'] : '',
      title_only: q['title_only'] === 'true' || q['title_only'] === true,
      created_by:
        typeof q['created_by'] === 'string' && q['created_by'].length > 0 ? q['created_by'] : null,
      in_page_id:
        typeof q['in_page_id'] === 'string' && q['in_page_id'].length > 0 ? q['in_page_id'] : null,
      teamspace_id:
        typeof q['teamspace_id'] === 'string' && q['teamspace_id'].length > 0
          ? q['teamspace_id']
          : null,
      date_from:
        typeof q['date_from'] === 'string' && q['date_from'].length > 0 ? q['date_from'] : null,
      date_to: typeof q['date_to'] === 'string' && q['date_to'].length > 0 ? q['date_to'] : null,
      sort: typeof q['sort'] === 'string' && q['sort'].length > 0 ? q['sort'] : 'relevance',
      limit: q['limit'] !== undefined ? Number(q['limit']) : 20,
      offset: q['offset'] !== undefined ? Number(q['offset']) : 0,
    };
    const input = parseOrThrow(SearchQuerySchema, normalized);
    const actorId = resolveRequestActorId(request, q['actor_id']);
    const result = await adapter.search(input, {
      actorId,
      enforceAcl: shouldEnforceAcl(request, actorId),
    });
    return reply.status(200).send(SearchResponseSchema.parse(result));
  });
}
