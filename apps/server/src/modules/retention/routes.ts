import {
  RunTrashRetentionPurgeResponseSchema,
  UpdateWorkspaceRetentionPolicyRequestSchema,
  WorkspaceRetentionPolicySchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { RetentionService } from './service.js';
import { parseOrThrow } from '../../lib/helpers.js';

export function registerRetentionRoutes(
  app: FastifyInstance,
  retentionService: RetentionService,
  securityPolicyService: SecurityPolicyService,
): void {
  const prefixes = ['/api/workspaces', '/internal/workspaces'] as const;

  for (const prefix of prefixes) {
    app.get(`${prefix}/:workspaceId/retention`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const actorId = resolveRequestActorId(request);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      const policy = await retentionService.getPolicy(workspaceId);
      return reply.status(200).send(WorkspaceRetentionPolicySchema.parse(policy));
    });

    app.put(`${prefix}/:workspaceId/retention`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const body = parseOrThrow(UpdateWorkspaceRetentionPolicyRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      const updated = await retentionService.updatePolicy(workspaceId, body, actorId);
      return reply.status(200).send(WorkspaceRetentionPolicySchema.parse(updated));
    });

    app.post(`${prefix}/:workspaceId/retention/purge-now`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const actorId = resolveRequestActorId(request);
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

      const result = await retentionService.runTrashPurge(new Date(), workspaceId);
      return reply.status(200).send(RunTrashRetentionPurgeResponseSchema.parse(result));
    });
  }
}
