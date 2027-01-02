import {
  NotificationPreferencesSchema,
  ProcessNotificationsResponseSchema,
  SendEmailDigestResponseSchema,
  UpdateNotificationPreferencesRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { NotificationPreferencesService } from './preferences.js';
import type { NotificationWorker } from './worker.js';
import { parseOrThrow } from '../../lib/helpers.js';

function parseOptionalWorkspaceId(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  const parsed = uuidV7Schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_error', 'Invalid workspace_id', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function registerNotificationRoutes(
  app: FastifyInstance,
  worker: NotificationWorker,
  preferences: NotificationPreferencesService,
  securityPolicyService?: SecurityPolicyService,
): void {
  const assertWorkerAdmin = async (
    workspaceId: string | undefined,
    actorId: string | null,
  ): Promise<void> => {
    if (!securityPolicyService) {
      return;
    }
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (workspaceId) {
      await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    } else {
      await securityPolicyService.assertInstanceOwner(actorId);
    }
  };

  /** Preferences are always the caller's own; no request can name another user. */
  const requireSelf = async (workspaceId: string, actorId: string | null): Promise<string> => {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    await securityPolicyService?.assertWorkspaceMember(workspaceId, actorId, { allowGuest: true });
    return actorId;
  };

  app.get('/api/notifications/preferences', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const userId = await requireSelf(workspaceId, resolveRequestActorId(request));
    const res = await preferences.get(workspaceId, userId);
    return reply.status(200).send(NotificationPreferencesSchema.parse(res));
  });

  app.patch('/api/notifications/preferences', async (request, reply) => {
    const { workspace_id: workspaceId, ...patch } = parseOrThrow(
      UpdateNotificationPreferencesRequestSchema,
      request.body,
    );
    const userId = await requireSelf(workspaceId, resolveRequestActorId(request));
    const res = await preferences.update(workspaceId, userId, patch);
    return reply.status(200).send(NotificationPreferencesSchema.parse(res));
  });

  app.post('/internal/notifications/process', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOptionalWorkspaceId(body['workspace_id']);
    const actorId = resolveRequestActorId(request);
    await assertWorkerAdmin(workspaceId, actorId);
    const res = await worker.processPendingEvents(workspaceId);
    return reply.status(200).send(ProcessNotificationsResponseSchema.parse(res));
  });

  app.post('/internal/notifications/send-digests', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOptionalWorkspaceId(body['workspace_id']);
    const actorId = resolveRequestActorId(request);
    await assertWorkerAdmin(workspaceId, actorId);
    const res = await worker.sendPendingEmailDigests(workspaceId);
    return reply.status(200).send(SendEmailDigestResponseSchema.parse(res));
  });
}
