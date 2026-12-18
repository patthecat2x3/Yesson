import {
  ProcessNotificationsResponseSchema,
  SendEmailDigestResponseSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { NotificationWorker } from './worker.js';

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
): void {
  app.post('/internal/notifications/process', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOptionalWorkspaceId(body['workspace_id']);
    const res = await worker.processPendingEvents(workspaceId);
    return reply.status(200).send(ProcessNotificationsResponseSchema.parse(res));
  });

  app.post('/internal/notifications/send-digests', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOptionalWorkspaceId(body['workspace_id']);
    const res = await worker.sendPendingEmailDigests(workspaceId);
    return reply.status(200).send(SendEmailDigestResponseSchema.parse(res));
  });
}
