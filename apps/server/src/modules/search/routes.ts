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

function parseStringListParam(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const parts = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    for (const piece of part.split(',')) {
      const trimmed = piece.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out.length > 0 ? out : undefined;
}

function parseJsonParam(raw: unknown, fieldName: string): unknown {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'validation_error', `Invalid JSON in query parameter "${fieldName}"`);
  }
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
    const blockTypes = parseStringListParam(q['block_types'] ?? q['type']);
    const tags = parseStringListParam(q['tags'] ?? q['tag']);
    const propertyFilters = parseJsonParam(q['property_filters'], 'property_filters');

    const normalized: Record<string, unknown> = {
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
      search_cursor:
        typeof q['search_cursor'] === 'string' && q['search_cursor'].length > 0
          ? q['search_cursor']
          : null,
      fuzzy: q['fuzzy'] === 'false' || q['fuzzy'] === false ? false : true,
    };

    if (blockTypes) normalized['block_types'] = blockTypes;
    if (tags) normalized['tags'] = tags;
    if (propertyFilters !== undefined) normalized['property_filters'] = propertyFilters;

    const input = parseOrThrow(SearchQuerySchema, normalized);
    const actorId = resolveRequestActorId(request, q['actor_id']);
    const result = await adapter.search(input, {
      actorId,
      enforceAcl: shouldEnforceAcl(request, actorId),
    });
    return reply.status(200).send(SearchResponseSchema.parse(result));
  });
}
