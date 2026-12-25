import {
  CreateTeamspaceRequestSchema,
  TeamspaceListResponseSchema,
  TeamspaceMemberDetailSchema,
  TeamspaceMutationWorkspaceBodySchema,
  TeamspaceSchema,
  UpdateTeamspaceRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { TeamspacesService } from './service.js';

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
      const actorId = resolveRequestActorId(request, query['actor_id']);

      const results = await teamspacesService.listTeamspaces(workspaceId, {
        includeArchived,
        actorId,
      });
      const payload = TeamspaceListResponseSchema.parse({ object: 'list', results });
      return reply.status(200).send(payload);
    });

    app.get(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);

      const item = await teamspacesService.getTeamspace(workspaceId, teamspaceId, actorId);
      return reply.status(200).send(TeamspaceSchema.parse(item));
    });

    app.post(prefix, async (request, reply) => {
      const body = parseOrThrow(CreateTeamspaceRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const created = await teamspacesService.createTeamspace({
        ...body,
        actor_id: actorId,
      });
      return reply.status(201).send(TeamspaceSchema.parse(created));
    });

    app.patch(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateTeamspaceRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const updated = await teamspacesService.updateTeamspace(teamspaceId, {
        ...body,
        actor_id: actorId,
      });
      return reply.status(200).send(TeamspaceSchema.parse(updated));
    });

    app.post(`${prefix}/:id/archive`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const archived = await teamspacesService.archiveTeamspace(
        teamspaceId,
        body.workspace_id,
        actorId,
      );
      return reply.status(200).send(TeamspaceSchema.parse(archived));
    });

    app.post(`${prefix}/:id/restore`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const restored = await teamspacesService.restoreTeamspace(
        teamspaceId,
        body.workspace_id,
        actorId,
      );
      return reply.status(200).send(TeamspaceSchema.parse(restored));
    });

    app.post(`${prefix}/:id/join`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const member = await teamspacesService.joinTeamspace(body.workspace_id, teamspaceId, actorId);
      return reply.status(200).send(TeamspaceMemberDetailSchema.parse(member));
    });

    app.post(`${prefix}/:id/leave`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const teamspaceId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(TeamspaceMutationWorkspaceBodySchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const result = await teamspacesService.leaveTeamspace(
        body.workspace_id,
        teamspaceId,
        actorId,
      );
      return reply.status(200).send(result);
    });
  }
}
