import {
  BacklinksResponseSchema,
  GraphQuerySchema,
  GraphResponseSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { GraphService } from './service.js';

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

function parseCsvParam(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function registerGraphRoutes(app: FastifyInstance, graphService: GraphService): void {
  const handleGraphGet = async (
    request: FastifyRequest,
    queryRaw: Record<string, unknown>,
  ): Promise<ReturnType<typeof GraphResponseSchema.parse>> => {
    const resolvedActor = resolveRequestActorId(request, queryRaw['actor_id']);
    const normalized = {
      workspace_id: queryRaw['workspace_id'],
      actor_id: resolvedActor,
      teamspace_id:
        typeof queryRaw['teamspace_id'] === 'string' && queryRaw['teamspace_id'].length > 0
          ? queryRaw['teamspace_id']
          : null,
      node_types: parseCsvParam(queryRaw['node_types'] ?? queryRaw['types']),
      edge_kinds: parseCsvParam(queryRaw['edge_kinds'] ?? queryRaw['kinds']),
      search:
        typeof queryRaw['search'] === 'string'
          ? queryRaw['search']
          : typeof queryRaw['q'] === 'string'
            ? queryRaw['q']
            : undefined,
      center_id:
        typeof queryRaw['center_id'] === 'string' && queryRaw['center_id'].length > 0
          ? queryRaw['center_id']
          : null,
      depth: queryRaw['depth'] !== undefined ? Number(queryRaw['depth']) : 1,
      direction:
        typeof queryRaw['direction'] === 'string' && queryRaw['direction'].length > 0
          ? queryRaw['direction']
          : 'both',
      include_orphans:
        queryRaw['include_orphans'] === undefined
          ? true
          : queryRaw['include_orphans'] !== 'false' && queryRaw['include_orphans'] !== false,
    };

    const parsed = parseOrThrow(GraphQuerySchema, normalized);
    const result = await graphService.getGraph(parsed);
    return GraphResponseSchema.parse(result);
  };

  // Serve both /api/graph (direct server calls) and /graph + /internal/graph (Vite proxy / internal calls)
  app.get('/api/graph', async (request, reply) => {
    const payload = await handleGraphGet(request, request.query as Record<string, unknown>);
    return reply.status(200).send(payload);
  });

  app.get('/internal/graph', async (request, reply) => {
    const payload = await handleGraphGet(request, request.query as Record<string, unknown>);
    return reply.status(200).send(payload);
  });

  const handleBacklinksGet = async (
    request: FastifyRequest,
    pageIdRaw: unknown,
    queryRaw: Record<string, unknown>,
  ): Promise<ReturnType<typeof BacklinksResponseSchema.parse>> => {
    const pageId = parseOrThrow(uuidV7Schema, pageIdRaw);
    const workspaceId = parseOrThrow(uuidV7Schema, queryRaw['workspace_id']);
    const actorId = resolveRequestActorId(request, queryRaw['actor_id']);
    const result = await graphService.getBacklinks(workspaceId, pageId, actorId);
    return BacklinksResponseSchema.parse(result);
  };

  app.get('/api/pages/:id/backlinks', async (request, reply) => {
    const { id } = request.params as { id: string };
    const payload = await handleBacklinksGet(request, id, request.query as Record<string, unknown>);
    return reply.status(200).send(payload);
  });

  app.get('/internal/blocks/:id/backlinks', async (request, reply) => {
    const { id } = request.params as { id: string };
    const payload = await handleBacklinksGet(request, id, request.query as Record<string, unknown>);
    return reply.status(200).send(payload);
  });
}
