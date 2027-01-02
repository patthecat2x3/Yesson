import {
  TestTranslationConnectionRequestSchema,
  TestTranslationConnectionResponseSchema,
  TranslateContentRequestSchema,
  TranslateContentResponseSchema,
  UpdateWorkspaceTranslationConfigRequestSchema,
  WorkspaceTranslationConfigSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { parseOrThrow } from '../../lib/helpers.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { TranslationService } from './service.js';

export function registerTranslationRoutes(
  app: FastifyInstance,
  translation: TranslationService,
  securityPolicyService: SecurityPolicyService,
): void {
  const workspaceParam = (params: unknown): string =>
    parseOrThrow(uuidV7Schema, (params as { workspaceId?: string }).workspaceId);

  app.get('/api/workspaces/:workspaceId/translation/config', async (request, reply) => {
    const workspaceId = workspaceParam(request.params);
    const config = await translation.getConfig(workspaceId, resolveRequestActorId(request));
    return reply.status(200).send(WorkspaceTranslationConfigSchema.parse(config));
  });

  app.put('/api/workspaces/:workspaceId/translation/config', async (request, reply) => {
    const workspaceId = workspaceParam(request.params);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    const body = parseOrThrow(UpdateWorkspaceTranslationConfigRequestSchema, request.body);
    const config = await translation.updateConfig(workspaceId, body, actorId);
    return reply.status(200).send(WorkspaceTranslationConfigSchema.parse(config));
  });

  app.post('/api/workspaces/:workspaceId/translation/test', async (request, reply) => {
    const workspaceId = workspaceParam(request.params);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
    const body = parseOrThrow(TestTranslationConnectionRequestSchema, request.body);
    const result = await translation.testConnection(workspaceId, body, actorId);
    return reply.status(200).send(TestTranslationConnectionResponseSchema.parse(result));
  });

  app.post('/api/workspaces/:workspaceId/translation/translate', async (request, reply) => {
    const workspaceId = workspaceParam(request.params);
    const actorId = resolveRequestActorId(request);
    await securityPolicyService.assertWorkspaceMember(workspaceId, actorId, { allowGuest: false });
    const body = parseOrThrow(TranslateContentRequestSchema, request.body);

    // Closing the preview stops the work instead of letting the service finish it for nobody.
    const abort = new AbortController();
    const onClose = () => {
      if (!reply.raw.writableFinished) abort.abort();
    };
    reply.raw.once('close', onClose);
    try {
      const result = await translation.translate(workspaceId, body, actorId, abort.signal);
      return reply.status(200).send(TranslateContentResponseSchema.parse(result));
    } finally {
      reply.raw.off('close', onClose);
    }
  });
}
