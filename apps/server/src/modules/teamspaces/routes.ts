import {
  CreateTeamspaceRequestSchema,
  TeamspaceListResponseSchema,
  TeamspaceMutationWorkspaceBodySchema,
  TeamspaceSchema,
  UpdateTeamspaceRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { TeamspacesService } from './service.js';

function parseOrThrow<T>(
  schema: {
    safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown[] } };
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

export function registerTeamspaceRoutes(
  app: FastifyInstance,
  teamspacesService: TeamspacesService,
): void {
  const prefixes = ['/api/teamspaces', '/internal/teamspaces'] as const;

  for (const prefix of prefixes) {
    app.get(prefix, async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const includeArchived =
        query['include_archived'] === 'true' || query['include_archived'] === true;

      const results = await teamspacesService.listTeamspaces(workspaceId, { includeArchived });
      const payload = TeamspaceListResponseSchema.parse({ object: 'list', results });
      return reply.status(200).send(payload);
    });

    app.get(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);

      const item = await teamspacesService.getTeamspace(workspaceId, teamspaceId);
      return reply.status(200).send(TeamspaceSchema.parse(item));
    });

    app.post(prefix, async (request, reply) => {
      const body = parseOrThrow(CreateTeamspaceRequestSchema, request.body);
      const created = await teamspacesService.createTeamspace(body);
      return reply.status(201).send(TeamspaceSchema.parse(created));
    });

    app.patch(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateTeamspaceRequestSchema, request.body);
      const updated = await teamspacesService.updateTeamspace(teamspaceId, body);
      return reply.status(200).send(TeamspaceSchema.parse(updated));
    });

    app.post(`${prefix}/:id/archive`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const archived = await teamspacesService.archiveTeamspace(
        teamspaceId,
        body.workspace_id,
        body.actor_id ?? null,
      );
      return reply.status(200).send(TeamspaceSchema.parse(archived));
    });

    app.post(`${prefix}/:id/restore`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const restored = await teamspacesService.restoreTeamspace(
        teamspaceId,
        body.workspace_id,
        body.actor_id ?? null,
      );
      return reply.status(200).send(TeamspaceSchema.parse(restored));
    });
  }
}
