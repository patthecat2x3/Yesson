import {
  CommentAnchorTypeSchema,
  CommentMessageSchema,
  CommentThreadSchema,
  CommentThreadStatusSchema,
  CreateCommentReplyRequestSchema,
  CreateCommentThreadRequestSchema,
  ListCommentThreadsResponseSchema,
  ResolveCommentThreadRequestSchema,
  ToggleCommentReactionRequestSchema,
  ToggleCommentReactionResponseSchema,
  UpdateCommentMessageRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { CommentsService } from './service.js';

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

export function registerCommentRoutes(
  app: FastifyInstance,
  commentsService: CommentsService,
): void {
  app.get('/api/pages/:pageId/comments', async (request, reply) => {
    const pageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['pageId'],
    );
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const status =
      typeof q['status'] === 'string' && q['status'].length > 0
        ? parseOrThrow(CommentThreadStatusSchema, q['status'])
        : undefined;
    const anchorType =
      typeof q['anchor_type'] === 'string' && q['anchor_type'].length > 0
        ? parseOrThrow(CommentAnchorTypeSchema, q['anchor_type'])
        : undefined;
    const propertyId =
      typeof q['property_id'] === 'string' && q['property_id'].length > 0
        ? parseOrThrow(uuidV7Schema, q['property_id'])
        : undefined;

    const actorId = resolveRequestActorId(request, q['actor_id']);
    const res = await commentsService.listThreads(workspaceId, pageId, {
      ...(status ? { status } : {}),
      ...(anchorType ? { anchorType } : {}),
      ...(propertyId ? { propertyId } : {}),
      actorId,
      enforceAcl: shouldEnforceAcl(request, actorId),
    });

    return reply.status(200).send(ListCommentThreadsResponseSchema.parse(res));
  });

  app.post('/api/pages/:pageId/comments', async (request, reply) => {
    const pageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['pageId'],
    );
    const input = parseOrThrow(CreateCommentThreadRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, input.author_id);
    const created = await commentsService.createThread(
      pageId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(201).send(CommentThreadSchema.parse(created));
  });

  app.post('/api/comments/:threadId/replies', async (request, reply) => {
    const threadId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['threadId'],
    );
    const input = parseOrThrow(CreateCommentReplyRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, input.author_id);
    const created = await commentsService.addReply(
      threadId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(201).send(CommentMessageSchema.parse(created));
  });

  app.patch('/api/comments/messages/:messageId', async (request, reply) => {
    const messageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['messageId'],
    );
    const input = parseOrThrow(UpdateCommentMessageRequestSchema, request.body);
    const actorId = resolveRequestActorId(request);
    const updated = await commentsService.updateMessage(
      messageId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send(CommentMessageSchema.parse(updated));
  });

  app.delete('/api/comments/messages/:messageId', async (request, reply) => {
    const messageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['messageId'],
    );
    const q = request.query as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, q['workspace_id']);
    const actorId = resolveRequestActorId(request, q['actor_id']);
    const res = await commentsService.deleteMessage(
      workspaceId,
      messageId,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send(res);
  });

  app.patch('/api/comments/:threadId/status', async (request, reply) => {
    const threadId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['threadId'],
    );
    const input = parseOrThrow(ResolveCommentThreadRequestSchema, request.body);
    const actorId = resolveRequestActorId(request);
    const updated = await commentsService.setThreadStatus(
      threadId,
      input.workspace_id,
      input.status,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send(CommentThreadSchema.parse(updated));
  });

  app.post('/api/comments/messages/:messageId/reactions', async (request, reply) => {
    const messageId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['messageId'],
    );
    const input = parseOrThrow(ToggleCommentReactionRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, input.user_id);
    const res = await commentsService.toggleReaction(
      messageId,
      input,
      actorId,
      shouldEnforceAcl(request, actorId),
    );
    return reply.status(200).send(ToggleCommentReactionResponseSchema.parse(res));
  });
}
