import {
  BlockListResponseSchema,
  BlockMutationWorkspaceBodySchema,
  BlockSchema,
  CreatePageRequestSchema,
  CreateWorkspaceRequestSchema,
  MoveBlockRequestSchema,
  PermanentDeleteResponseSchema,
  UpdatePageRequestSchema,
  WorkspaceSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';
import type { BlocksService } from './service.js';

interface SafeParseSchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: unknown[] } };
}

function parseOrThrow<T>(schema: SafeParseSchema<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(400, 'validation_error', 'Request validation failed', {
      issues: result.error.issues,
    });
  }
  return result.data;
}

function resolveWorkspaceIdFromRequest(request: FastifyRequest): string {
  const query = request.query as Record<string, unknown> | undefined;
  const headerVal = request.headers['x-workspace-id'];
  const raw =
    (typeof query?.['workspace_id'] === 'string' ? query['workspace_id'] : undefined) ??
    (typeof headerVal === 'string' ? headerVal : undefined);
  return parseOrThrow(uuidV7Schema, raw);
}

export function registerBlockRoutes(app: FastifyInstance, blocksService: BlocksService): void {
  // Create workspace
  app.post('/internal/workspaces', async (request, reply) => {
    const body = parseOrThrow(CreateWorkspaceRequestSchema, request.body);
    const workspace = await blocksService.createWorkspace(body);
    return reply.status(201).send(WorkspaceSchema.parse(workspace));
  });

  // List pages in a workspace (optionally filtered by parent_id or trash)
  app.get('/internal/workspaces/:workspaceId/pages', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
    const query = request.query as Record<string, unknown> | undefined;

    const hasParentParam = query !== undefined && 'parent_id' in query;
    const rawParent = query?.['parent_id'];
    const parentId =
      rawParent === undefined || rawParent === null || rawParent === '' || rawParent === 'null'
        ? null
        : parseOrThrow(uuidV7Schema, rawParent);

    const includeDeleted = query?.['include_deleted'] === 'true';
    const trashOnly = query?.['trash_only'] === 'true';

    const pages = await blocksService.listPages(workspaceId, {
      parentId,
      filterByParent: hasParentParam,
      includeDeleted,
      trashOnly,
    });

    return reply.status(200).send(
      BlockListResponseSchema.parse({
        object: 'list',
        results: pages,
      }),
    );
  });

  // Create page / block
  app.post('/internal/pages', async (request, reply) => {
    const body = parseOrThrow(CreatePageRequestSchema, request.body);
    const created = await blocksService.createPage(body);
    return reply.status(201).send(BlockSchema.parse(created));
  });

  // Get page metadata
  app.get('/internal/pages/:id', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const page = await blocksService.getPage(workspaceId, id);
    return reply.status(200).send(BlockSchema.parse(page));
  });

  // Get ordered child blocks of a page
  app.get('/internal/pages/:id/children', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const children = await blocksService.listPages(workspaceId, {
      parentId: id,
      filterByParent: true,
    });
    return reply.status(200).send(
      BlockListResponseSchema.parse({
        object: 'list',
        results: children,
      }),
    );
  });

  // Update page metadata & settings
  app.patch('/internal/pages/:id', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(UpdatePageRequestSchema, request.body);
    const updated = await blocksService.updatePage(id, body);
    return reply.status(200).send(BlockSchema.parse(updated));
  });

  // Move / reorder block via fractional indexing
  app.post('/internal/blocks/:id/move', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(MoveBlockRequestSchema, request.body);
    const moved = await blocksService.moveBlock(id, body);
    return reply.status(200).send(BlockSchema.parse(moved));
  });

  // Soft-delete to Trash
  app.post('/internal/blocks/:id/trash', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(BlockMutationWorkspaceBodySchema, request.body);
    const trashed = await blocksService.trashBlock(id, body.workspace_id, body.actor_id ?? null);
    return reply.status(200).send(BlockSchema.parse(trashed));
  });

  // Restore from Trash
  app.post('/internal/blocks/:id/restore', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(BlockMutationWorkspaceBodySchema, request.body);
    const restored = await blocksService.restoreBlock(id, body.workspace_id, body.actor_id ?? null);
    return reply.status(200).send(BlockSchema.parse(restored));
  });

  // Permanent delete
  app.delete('/internal/blocks/:id', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const result = await blocksService.permanentDeleteBlock(id, workspaceId);
    return reply.status(200).send(PermanentDeleteResponseSchema.parse(result));
  });
}
