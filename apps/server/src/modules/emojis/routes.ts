import {
  CreateWorkspaceCustomEmojiRequestSchema,
  WorkspaceCustomEmojiListResponseSchema,
  WorkspaceCustomEmojiSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { parseOrThrow } from '../../lib/helpers.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { CustomEmojiService } from './service.js';

export function registerCustomEmojiRoutes(app: FastifyInstance, emojis: CustomEmojiService): void {
  const param = (params: unknown, name: string): string =>
    parseOrThrow(uuidV7Schema, (params as Record<string, unknown>)[name]);

  app.get('/api/workspaces/:workspaceId/emojis', async (request, reply) => {
    const workspaceId = param(request.params, 'workspaceId');
    const results = await emojis.list(workspaceId, resolveRequestActorId(request));
    return reply
      .status(200)
      .send(WorkspaceCustomEmojiListResponseSchema.parse({ object: 'list', results }));
  });

  app.post('/api/workspaces/:workspaceId/emojis', async (request, reply) => {
    const workspaceId = param(request.params, 'workspaceId');
    const body = parseOrThrow(CreateWorkspaceCustomEmojiRequestSchema, request.body);
    const created = await emojis.create(workspaceId, body, resolveRequestActorId(request));
    return reply.status(201).send(WorkspaceCustomEmojiSchema.parse(created));
  });

  app.delete('/api/workspaces/:workspaceId/emojis/:emojiId', async (request, reply) => {
    const workspaceId = param(request.params, 'workspaceId');
    const emojiId = param(request.params, 'emojiId');
    return reply
      .status(200)
      .send(await emojis.delete(workspaceId, emojiId, resolveRequestActorId(request)));
  });
}
