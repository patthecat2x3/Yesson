import {
  PageVerificationResponseSchema,
  PageVerificationSchema,
  ProcessVerificationExpiryResponseSchema,
  VerifyPageRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { WikiVerificationService } from './service.js';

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

export function registerWikiVerificationRoutes(
  app: FastifyInstance,
  wikiService: WikiVerificationService,
  securityPolicyService?: SecurityPolicyService,
): void {
  const pagePrefixes = ['/api/pages', '/internal/pages'] as const;

  for (const prefix of pagePrefixes) {
    app.get(`${prefix}/:id/verification`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const blockId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);

      const verification = await wikiService.getVerification(workspaceId, blockId, actorId);
      return reply
        .status(200)
        .send(PageVerificationResponseSchema.parse({ verification }));
    });

    app.put(`${prefix}/:id/verification`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const blockId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(VerifyPageRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);

      const saved = await wikiService.verifyPage(blockId, body, actorId);
      return reply.status(200).send(PageVerificationSchema.parse(saved));
    });

    app.delete(`${prefix}/:id/verification`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const blockId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = resolveRequestActorId(request, body['actor_id'] ?? query['actor_id']);

      const result = await wikiService.unverifyPage(workspaceId, blockId, actorId);
      return reply.status(200).send(result);
    });
  }

  const wsPrefixes = ['/api/workspaces', '/internal/workspaces'] as const;
  for (const prefix of wsPrefixes) {
    app.post(`${prefix}/:workspaceId/wiki/process-expirations`, async (request, reply) => {
      const { workspaceId: rawWs } = request.params as { workspaceId: string };
      const workspaceId = parseOrThrow(uuidV7Schema, rawWs);
      const actorId = resolveRequestActorId(request);
      if (securityPolicyService) {
        await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
      }
      const result = await wikiService.processExpiredVerifications(new Date(), workspaceId);
      return reply.status(200).send(ProcessVerificationExpiryResponseSchema.parse(result));
    });
  }
}
