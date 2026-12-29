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
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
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

export function registerInboxRoutes(
  app: FastifyInstance,
  inboxService: InboxService,
  permissionsService?: PermissionsService,
  securityPolicyService?: SecurityPolicyService,
): void {
  const requireWorkspaceMemberActor = async (
    request: FastifyRequest,
    workspaceId: string,
  ): Promise<{ actorId: string | null; isLegacyOpen: boolean }> => {
    const actorId = resolveRequestActorId(request);
    if (permissionsService) {
      const actor = await permissionsService.resolveActor(workspaceId, actorId);
      if (actor.isLegacyOpenWorkspace && !request.authSession && request.allowActorSpoofing) {
        return { actorId, isLegacyOpen: true };
      }
      if (!actorId) {
        throw new HttpError(401, 'unauthorized', 'Authentication required');
      }
      if (!actor.isWorkspaceMember) {
        throw new HttpError(403, 'forbidden', 'Workspace membership required');
      }
      return { actorId, isLegacyOpen: false };
    }
    if (securityPolicyService) {
      await securityPolicyService.assertWorkspaceMember(workspaceId, actorId, { allowGuest: true });
      return { actorId, isLegacyOpen: false };
    }
    return { actorId, isLegacyOpen: false };
  };

  const assertSelfUserParam = (
    actorId: string | null,
    isLegacyOpen: boolean,
    requestedUserId: string | undefined,
    fallback: string | undefined = undefined,
  ): string => {
    if (isLegacyOpen && !actorId) {
      return requestedUserId ?? fallback ?? 'local-user';
    }
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (requestedUserId && requestedUserId !== actorId) {
      throw new HttpError(403, 'forbidden', 'Cannot access another user’s inbox or reminders');
    }
    return actorId;
  };

  // Reminders
  app.get('/internal/reminders', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(request, workspaceId);
    const requestedUserId =
      typeof q['user_id'] === 'string' && q['user_id'].length > 0 ? q['user_id'] : undefined;
    const effectiveUserId =
      isLegacyOpen && !actorId
        ? requestedUserId
        : assertSelfUserParam(actorId, isLegacyOpen, requestedUserId);
    const status =
      typeof q['status'] === 'string' && q['status'].length > 0
        ? parseOrThrow(ReminderStatusSchema, q['status'])
        : undefined;
    const res = await inboxService.listReminders(workspaceId, effectiveUserId, status);
    return reply.status(200).send(ReminderListResponseSchema.parse(res));
  });

  app.post('/internal/reminders', async (request, reply) => {
    const input = parseOrThrow(CreateReminderRequestSchema, request.body);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(
      request,
      input.workspace_id,
    );
    const effectiveUserId = assertSelfUserParam(actorId, isLegacyOpen, input.user_id);
    if (permissionsService && !isLegacyOpen) {
      await permissionsService.assertCan(input.workspace_id, input.page_id, actorId, 'read');
    }
    const created = await inboxService.createReminder({
      ...input,
      user_id: effectiveUserId,
    });
    return reply.status(201).send(ReminderSchema.parse(created));
  });

  app.patch('/internal/reminders/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const input = parseOrThrow(UpdateReminderRequestSchema, request.body);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(
      request,
      input.workspace_id,
    );
    const ownerUserId = isLegacyOpen && !actorId ? undefined : (actorId ?? undefined);
    const updated = await inboxService.updateReminder(id, input, ownerUserId);
    return reply.status(200).send(ReminderSchema.parse(updated));
  });

  app.delete('/internal/reminders/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(request, workspaceId);
    const ownerUserId = isLegacyOpen && !actorId ? undefined : (actorId ?? undefined);
    await inboxService.deleteReminder(workspaceId, id, ownerUserId);
    return reply.status(200).send({ deleted: true, id });
  });

  app.post('/internal/reminders/process-due', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const now = typeof body['now'] === 'string' ? new Date(body['now']) : new Date();
    const workspaceId =
      typeof body['workspace_id'] === 'string' && body['workspace_id'].length > 0
        ? parseOrThrow(uuidV7Schema, body['workspace_id'])
        : undefined;
    const actorId = resolveRequestActorId(request);
    if (securityPolicyService) {
      let allowLegacyTest = false;
      if (workspaceId && permissionsService && !request.authSession && request.allowActorSpoofing) {
        const actor = await permissionsService.resolveActor(workspaceId, actorId);
        allowLegacyTest = actor.isLegacyOpenWorkspace;
      }
      if (!allowLegacyTest) {
        if (!actorId) {
          throw new HttpError(401, 'unauthorized', 'Authentication required');
        }
        if (workspaceId) {
          await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
        } else {
          await securityPolicyService.assertInstanceOwner(actorId);
        }
      }
    }
    const res = await inboxService.processDueReminders(now, workspaceId);
    return reply.status(200).send(ProcessDueRemindersResponseSchema.parse(res));
  });

  // Inbox Notifications
  app.get('/internal/inbox', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(request, workspaceId);
    const requestedUserId =
      typeof q['user_id'] === 'string' && q['user_id'].length > 0 ? q['user_id'] : undefined;
    const userId = assertSelfUserParam(actorId, isLegacyOpen, requestedUserId, 'local-user');
    const filter =
      typeof q['filter'] === 'string' && q['filter'].length > 0
        ? parseOrThrow(InboxFilterSchema, q['filter'])
        : 'all';
    const res = await inboxService.listNotifications(workspaceId, userId, filter);
    return reply.status(200).send(InboxNotificationListResponseSchema.parse(res));
  });

  app.post('/internal/inbox', async (request, reply) => {
    const input = parseOrThrow(CreateInboxNotificationRequestSchema, request.body);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(
      request,
      input.workspace_id,
    );
    if (!isLegacyOpen) {
      if (!actorId) {
        throw new HttpError(401, 'unauthorized', 'Authentication required');
      }
      if (input.user_id !== actorId) {
        if (!securityPolicyService) {
          throw new HttpError(
            403,
            'forbidden',
            'Cannot create inbox notifications for other users',
          );
        }
        await securityPolicyService.assertWorkspaceAdmin(input.workspace_id, actorId);
      }
    }
    const created = await inboxService.createNotification({
      ...input,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(201).send(InboxNotificationSchema.parse(created));
  });

  app.patch('/internal/inbox/:id', async (request, reply) => {
    const id = parseOrThrow(uuidV7Schema, (request.params as Record<string, unknown>)['id']);
    const input = parseOrThrow(UpdateInboxNotificationRequestSchema, request.body);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(
      request,
      input.workspace_id,
    );
    const ownerUserId = isLegacyOpen && !actorId ? undefined : (actorId ?? undefined);
    const updated = await inboxService.updateNotification(id, input, ownerUserId);
    return reply.status(200).send(InboxNotificationSchema.parse(updated));
  });

  app.post('/internal/inbox/mark-all-read', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id']);
    const { actorId, isLegacyOpen } = await requireWorkspaceMemberActor(request, workspaceId);
    const requestedUserId =
      typeof body['user_id'] === 'string' && body['user_id'].length > 0
        ? body['user_id']
        : undefined;
    const userId = assertSelfUserParam(actorId, isLegacyOpen, requestedUserId, 'local-user');
    const updated = await inboxService.markAllRead(workspaceId, userId);
    return reply.status(200).send({ updated_count: updated });
  });
}
