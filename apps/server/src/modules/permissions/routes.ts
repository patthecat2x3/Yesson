import {
  EffectivePermissionResponseSchema,
  PermissionRuleListResponseSchema,
  PermissionRuleSchema,
  UpdateRestrictAccessRequestSchema,
  UpsertPermissionRuleRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { resolveRequestActorId } from './request-context.js';
import type { PermissionsService } from './service.js';
import { parseOrThrow } from '../../lib/helpers.js';

export function registerPermissionRoutes(
  app: FastifyInstance,
  permissionsService: PermissionsService,
): void {
  const prefixes = ['/api/permissions', '/internal/permissions'] as const;

  for (const prefix of prefixes) {
    app.get(`${prefix}/rules`, async (request, reply) => {
      const q = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
      const blockId = parseOrThrow(uuidV7Schema, q['block_id']);
      const actorId = resolveRequestActorId(request, q['actor_id']);
      const results = await permissionsService.listRules(workspaceId, blockId, actorId);
      return reply
        .status(200)
        .send(PermissionRuleListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/rules`, async (request, reply) => {
      const body = parseOrThrow(UpsertPermissionRuleRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const saved = await permissionsService.upsertRule(body, actorId);
      request.changedPermissionBlockId = saved.block_id;
      return reply.status(200).send(PermissionRuleSchema.parse(saved));
    });

    app.delete(`${prefix}/rules/:ruleId`, async (request, reply) => {
      const ruleId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['ruleId'],
      );
      const q = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? q['workspace_id']);
      const actorId = resolveRequestActorId(request, body['actor_id'] ?? q['actor_id']);
      const result = await permissionsService.deleteRule(workspaceId, ruleId, actorId);
      request.changedPermissionBlockId = result.block_id;
      return reply.status(200).send(result);
    });

    app.get(`${prefix}/effective`, async (request, reply) => {
      const q = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
      const blockId = parseOrThrow(uuidV7Schema, q['block_id']);
      const actorId = resolveRequestActorId(request, q['actor_id']);
      const eff = await permissionsService.evaluate(workspaceId, blockId, actorId);
      return reply.status(200).send(EffectivePermissionResponseSchema.parse(eff));
    });

    app.patch(`${prefix}/blocks/:blockId/restrict-access`, async (request, reply) => {
      const blockId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['blockId'],
      );
      const body = parseOrThrow(UpdateRestrictAccessRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const result = await permissionsService.setRestrictAccess(
        body.workspace_id,
        blockId,
        body.restrict_access,
        actorId,
      );
      return reply.status(200).send(result);
    });
  }
}
