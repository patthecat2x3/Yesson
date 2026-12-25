import {
  CreateInboxNotificationRequestSchema,
  CreateReminderRequestSchema,
  InboxFilterSchema,
  InboxNotificationListResponseSchema,
  InboxNotificationSchema,
  ProcessDueRemindersResponseSchema,
  ReminderListResponseSchema,
  ReminderSchema,
  ReminderStatusSchema,
  UpdateInboxNotificationRequestSchema,
  UpdateReminderRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { InboxService } from './service.js';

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

export function registerInboxRoutes(app: FastifyInstance, inboxService: InboxService): void {
  // Reminders
  app.get('/internal/reminders', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const userId =
      typeof q['user_id'] === 'string' && q['user_id'].length > 0 ? q['user_id'] : undefined;
    const status =
      typeof q['status'] === 'string' && q['status'].length > 0
        ? parseOrThrow(ReminderStatusSchema, q['status'])
        : undefined;
    const res = await inboxService.listReminders(workspaceId, userId, status);
    return reply.status(200).send(ReminderListResponseSchema.parse(res));
  });

  app.post('/internal/reminders', async (request, reply) => {
    const input = parseOrThrow(CreateReminderRequestSchema, request.body);
    const created = await inboxService.createReminder(input);
    return reply.status(201).send(ReminderSchema.parse(created));
  });

  app.patch('/internal/reminders/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const input = parseOrThrow(UpdateReminderRequestSchema, request.body);
    const updated = await inboxService.updateReminder(id, input);
    return reply.status(200).send(ReminderSchema.parse(updated));
  });

  app.delete('/internal/reminders/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    await inboxService.deleteReminder(workspaceId, id);
    return reply.status(200).send({ deleted: true, id });
  });

  app.post('/internal/reminders/process-due', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const now = typeof body['now'] === 'string' ? new Date(body['now']) : new Date();
    const workspaceId =
      typeof body['workspace_id'] === 'string' && body['workspace_id'].length > 0
        ? parseOrThrow(uuidV7Schema, body['workspace_id'])
        : undefined;
    const res = await inboxService.processDueReminders(now, workspaceId);
    return reply.status(200).send(ProcessDueRemindersResponseSchema.parse(res));
  });

  // Inbox Notifications
  app.get('/internal/inbox', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const userId =
      typeof q['user_id'] === 'string' && q['user_id'].length > 0 ? q['user_id'] : 'local-user';
    const filter =
      typeof q['filter'] === 'string' && q['filter'].length > 0
        ? parseOrThrow(InboxFilterSchema, q['filter'])
        : 'all';
    const res = await inboxService.listNotifications(workspaceId, userId, filter);
    return reply.status(200).send(InboxNotificationListResponseSchema.parse(res));
  });

  app.post('/internal/inbox', async (request, reply) => {
    const input = parseOrThrow(CreateInboxNotificationRequestSchema, request.body);
    const created = await inboxService.createNotification(input);
    return reply.status(201).send(InboxNotificationSchema.parse(created));
  });

  app.patch('/internal/inbox/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const input = parseOrThrow(UpdateInboxNotificationRequestSchema, request.body);
    const updated = await inboxService.updateNotification(id, input);
    return reply.status(200).send(InboxNotificationSchema.parse(updated));
  });

  app.post('/internal/inbox/mark-all-read', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id']);
    const userId =
      typeof body['user_id'] === 'string' && body['user_id'].length > 0
        ? body['user_id']
        : 'local-user';
    const updated = await inboxService.markAllRead(workspaceId, userId);
    return reply.status(200).send({ updated_count: updated });
  });
}
