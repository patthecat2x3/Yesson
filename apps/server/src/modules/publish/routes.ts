import {
  DuplicatePublicPageRequestSchema,
  EditPublicPageContentRequestSchema,
  PublicCommentRequestSchema,
  PublicSubtreeSearchQuerySchema,
  PublishPageRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PublishService } from './service.js';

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

export function registerPublishRoutes(
  app: FastifyInstance,
  publishService: PublishService,
): void {
  // Register both `/api/...` and direct `/...` aliases so Vite dev proxy (`/api` rewrite) and direct API calls both work seamlessly
  const pagePrefixes = ['/api/pages', '/pages'] as const;
  for (const prefix of pagePrefixes) {
    app.get<{
      Params: { id: string };
      Querystring: { workspace_id?: string; actor_id?: string };
    }>(`${prefix}/:id/publish`, async (request, reply) => {
      const blockId = parseOrThrow(uuidV7Schema, request.params.id);
      const workspaceId = parseOrThrow(uuidV7Schema, request.query.workspace_id);
      const actorId = resolveRequestActorId(request, request.query.actor_id);
      const state = await publishService.getPagePublishState(workspaceId, blockId, actorId);
      return reply.status(200).send(state);
    });

    app.put<{ Params: { id: string } }>(`${prefix}/:id/publish`, async (request, reply) => {
      const blockId = parseOrThrow(uuidV7Schema, request.params.id);
      const body = parseOrThrow(PublishPageRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      const saved = await publishService.publishOrUpdatePage(
        body.workspace_id,
        blockId,
        body,
        actorId,
      );
      return reply.status(200).send(saved);
    });

    app.delete<{
      Params: { id: string };
      Querystring: { workspace_id?: string; actor_id?: string };
    }>(`${prefix}/:id/publish`, async (request, reply) => {
      const blockId = parseOrThrow(uuidV7Schema, request.params.id);
      const workspaceId = parseOrThrow(uuidV7Schema, request.query.workspace_id);
      const actorId = resolveRequestActorId(request, request.query.actor_id);
      const updated = await publishService.unpublishPage(workspaceId, blockId, actorId);
      return reply.status(200).send(updated);
    });
  }

  const wsPrefixes = ['/api/workspaces', '/workspaces'] as const;
  for (const prefix of wsPrefixes) {
    app.get<{
      Params: { workspaceId: string };
      Querystring: { actor_id?: string };
    }>(`${prefix}/:workspaceId/published-pages`, async (request, reply) => {
      const workspaceId = parseOrThrow(uuidV7Schema, request.params.workspaceId);
      const actorId = resolveRequestActorId(request, request.query.actor_id);
      const items = await publishService.listWorkspacePublishedPages(workspaceId, actorId);
      return reply.status(200).send({ items });
    });
  }

  // Public JSON API endpoints (accessible anonymously when REQUIRE_AUTH=true via PUBLIC_ROUTE_PREFIXES)
  const publicApiPrefixes = ['/api/public', '/public-data'] as const;
  for (const prefix of publicApiPrefixes) {
    app.get<{
      Params: { slug: string };
      Querystring: { page_id?: string };
    }>(`${prefix}/:slug`, async (request, reply) => {
      const pageId = request.query.page_id
        ? parseOrThrow(uuidV7Schema, request.query.page_id)
        : null;
      const actorId = resolveRequestActorId(request);
      const data = await publishService.getPublicPageBySlug(request.params.slug, {
        pageId,
        actorId,
      });
      reply.header('X-Robots-Tag', data.robots_meta);
      return reply.status(200).send(data);
    });

    app.get<{
      Params: { slug: string };
      Querystring: { q?: string; limit?: string };
    }>(`${prefix}/:slug/search`, async (request, reply) => {
      const parsed = parseOrThrow(PublicSubtreeSearchQuerySchema, request.query);
      const result = await publishService.searchPublicSubtree(
        request.params.slug,
        parsed.q,
        parsed.limit,
      );
      return reply.status(200).send(result);
    });

    app.post<{ Params: { slug: string } }>(`${prefix}/:slug/duplicate`, async (request, reply) => {
      const body = parseOrThrow(DuplicatePublicPageRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      const result = await publishService.duplicatePublicPageAsTemplate(
        request.params.slug,
        body,
        actorId,
      );
      return reply.status(201).send(result);
    });

    app.put<{ Params: { slug: string } }>(`${prefix}/:slug/content`, async (request, reply) => {
      const body = parseOrThrow(EditPublicPageContentRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      const result = await publishService.editPublicPageContent(
        request.params.slug,
        body,
        actorId,
      );
      return reply.status(200).send(result);
    });

    app.post<{ Params: { slug: string } }>(`${prefix}/:slug/comments`, async (request, reply) => {
      const body = parseOrThrow(PublicCommentRequestSchema, request.body ?? {});
      const actorId = resolveRequestActorId(request, body.actor_id);
      const result = await publishService.commentOnPublicPage(
        request.params.slug,
        body,
        actorId,
      );
      return reply.status(201).send(result);
    });
  }

  // Server-rendered HTML public page with authoritative <meta name="robots"> & X-Robots-Tag header
  app.get<{
    Params: { slug: string };
    Querystring: { page_id?: string };
  }>('/public/:slug', async (request, reply) => {
    const pageId = request.query.page_id
      ? parseOrThrow(uuidV7Schema, request.query.page_id)
      : null;
    const actorId = resolveRequestActorId(request);
    const { html, robotsMeta } = await publishService.renderPublicPageHtmlDocument(
      request.params.slug,
      { pageId, actorId },
    );
    reply.header('Content-Type', 'text/html; charset=utf-8');
    reply.header('X-Robots-Tag', robotsMeta);
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.status(200).send(html);
  });
}
