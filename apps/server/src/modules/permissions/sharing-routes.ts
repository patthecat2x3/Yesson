import {
  ShareInviteRequestSchema,
  ShareInviteResultSchema,
  ShareSnapshotSchema,
  UpdateGeneralAccessRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from './request-context.js';
import type { SharingRequestContext, SharingService } from './sharing.js';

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

function buildContext(request: FastifyRequest, fallbackActorId?: unknown): SharingRequestContext {
  const actorId = resolveRequestActorId(request, fallbackActorId);
  return { actorId, enforce: shouldEnforceAcl(request, actorId) };
}

/** Share Menu routes (`SDD-04` §2.3). */
export function registerSharingRoutes(app: FastifyInstance, sharingService: SharingService): void {
  app.get('/api/pages/:id/share', async (request, reply) => {
    const blockId = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const snapshot = await sharingService.getSnapshot(
      workspaceId,
      blockId,
      buildContext(request, q['actor_id']),
    );
    return reply.status(200).send(ShareSnapshotSchema.parse(snapshot));
  });

  app.put('/api/pages/:id/share/general-access', async (request, reply) => {
    const blockId = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const body = parseOrThrow(UpdateGeneralAccessRequestSchema, request.body);
    const snapshot = await sharingService.setGeneralAccess(
      blockId,
      body,
      buildContext(request, body.actor_id),
    );
    return reply.status(200).send(ShareSnapshotSchema.parse(snapshot));
  });

  app.post('/api/pages/:id/share/invite', async (request, reply) => {
    const blockId = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const body = parseOrThrow(ShareInviteRequestSchema, request.body);
    const result = await sharingService.invite(blockId, body, buildContext(request, body.actor_id));
    return reply.status(200).send(ShareInviteResultSchema.parse(result));
  });
}
