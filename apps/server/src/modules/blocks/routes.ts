import {
  BlockListResponseSchema,
  BlockMutationWorkspaceBodySchema,
  BlockSchema,
  CreatePageRequestSchema,
  CreateSnapshotRequestSchema,
  CreateWorkspaceRequestSchema,
  DuplicatePageRequestSchema,
  MoveBlockRequestSchema,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  PageSnapshotSummarySchema,
  PermanentDeleteResponseSchema,
  RestoreSnapshotRequestSchema,
  RestoreSnapshotResponseSchema,
  UpdatePageRequestSchema,
  UpdateWorkspaceRequestSchema,
  WorkspaceListResponseSchema,
  WorkspaceSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';
import type { BlocksService } from './service.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { TeamspacesService } from '../teamspaces/service.js';

interface SafeParseSchema<T> {
  safeParse(
    input: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: unknown[] } };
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

export function registerBlockRoutes(
  app: FastifyInstance,
  blocksService: BlocksService,
  permissionsService?: PermissionsService,
  securityPolicyService?: SecurityPolicyService,
  teamspacesService?: TeamspacesService,
): void {
  // Workspaces CRUD (registered under /internal/workspaces and /api/workspaces)
  for (const wsPrefix of ['/internal/workspaces', '/api/workspaces'] as const) {
    app.get(wsPrefix, async (request, reply) => {
      const actorId = resolveRequestActorId(request);
      const results = await blocksService.listWorkspaces({
        actorId,
        includeLegacyOpen: !request.authSession,
      });
      return reply.status(200).send(
        WorkspaceListResponseSchema.parse({
          object: 'list',
          results,
        }),
      );
    });

    app.post(wsPrefix, async (request, reply) => {
      if (!request.authSession) {
        throw new HttpError(
          401,
          'unauthorized',
          'Authenticated session required to create a workspace',
        );
      }
      const body = parseOrThrow(CreateWorkspaceRequestSchema, request.body);
      const workspace = await blocksService.createWorkspace(body, request.authSession.user.id);
      return reply.status(201).send(WorkspaceSchema.parse(workspace));
    });

    app.get(`${wsPrefix}/:workspaceId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const actorId = resolveRequestActorId(request);
      if (permissionsService && shouldEnforceAcl(request, actorId)) {
        const actor = await permissionsService.resolveActor(workspaceId, actorId);
        if (!actor.isLegacyOpenWorkspace && !actor.isWorkspaceMember) {
          throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
        }
      }
      const workspace = await blocksService.getWorkspace(workspaceId);
      return reply.status(200).send(WorkspaceSchema.parse(workspace));
    });

    app.patch(`${wsPrefix}/:workspaceId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const actorId = resolveRequestActorId(request);
      if (securityPolicyService) {
        await securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
      }
      const body = parseOrThrow(UpdateWorkspaceRequestSchema, request.body);
      const workspace = await blocksService.updateWorkspace(workspaceId, body);
      return reply.status(200).send(WorkspaceSchema.parse(workspace));
    });
  }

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
    const actorId = resolveRequestActorId(request, query?.['actor_id']);

    let pages = await blocksService.listPages(workspaceId, {
      parentId,
      filterByParent: hasParentParam,
      includeDeleted,
      trashOnly,
    });

    if (permissionsService && shouldEnforceAcl(request, actorId) && pages.length > 0) {
      const readableIds = await permissionsService.getReadableBlockIds(
        workspaceId,
        actorId,
        pages.map((p) => p.id),
      );
      pages = pages.filter((p) => readableIds.has(p.id));
    }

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
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      if (body.parent_id) {
        await permissionsService.assertCan(
          body.workspace_id,
          body.parent_id,
          actorId,
          'edit_content',
        );
      } else {
        const actor = await permissionsService.resolveActor(body.workspace_id, actorId);
        if (!actor.isLegacyOpenWorkspace && !actor.isNonGuestMember) {
          throw new HttpError(
            403,
            'forbidden',
            'Workspace member access required to create root pages',
          );
        }
      }
      if (body.teamspace_id && teamspacesService) {
        await teamspacesService.assertCanPlaceBlockInTeamspace(
          body.workspace_id,
          body.teamspace_id,
          actorId,
        );
      }
    }
    const created = await blocksService.createPage({
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(201).send(BlockSchema.parse(created));
  });

  // Get page metadata
  app.get('/internal/pages/:id', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const actorId = resolveRequestActorId(request, query?.['actor_id']);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(workspaceId, id, actorId, 'read');
    }
    const page = await blocksService.getPage(workspaceId, id);
    return reply.status(200).send(BlockSchema.parse(page));
  });

  // Get ordered child blocks of a page
  app.get('/internal/pages/:id/children', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const actorId = resolveRequestActorId(request, query?.['actor_id']);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(workspaceId, id, actorId, 'read');
    }
    let children = await blocksService.listPages(workspaceId, {
      parentId: id,
      filterByParent: true,
    });
    if (permissionsService && shouldEnforceAcl(request, actorId) && children.length > 0) {
      const readableIds = await permissionsService.getReadableBlockIds(
        workspaceId,
        actorId,
        children.map((c) => c.id),
      );
      children = children.filter((c) => readableIds.has(c.id));
    }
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
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      const requiredAction = body.restrict_access !== undefined ? 'share' : 'edit';
      await permissionsService.assertCan(body.workspace_id, id, actorId, requiredAction);
    }
    const updated = await blocksService.updatePage(id, {
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(200).send(BlockSchema.parse(updated));
  });

  // Move / reorder block via fractional indexing
  app.post('/internal/blocks/:id/move', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(MoveBlockRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'edit');
      if (body.parent_id) {
        await permissionsService.assertCan(
          body.workspace_id,
          body.parent_id,
          actorId,
          'edit_content',
        );
      } else {
        const actor = await permissionsService.resolveActor(body.workspace_id, actorId);
        if (!actor.isLegacyOpenWorkspace) {
          if (!actorId) {
            throw new HttpError(401, 'unauthorized', 'Authentication required');
          }
          if (!actor.isNonGuestMember) {
            throw new HttpError(
              403,
              'forbidden',
              'Workspace member access required to move blocks to workspace root',
            );
          }
        }
      }
      if (body.teamspace_id && teamspacesService) {
        await teamspacesService.assertCanPlaceBlockInTeamspace(
          body.workspace_id,
          body.teamspace_id,
          actorId,
        );
      }
    }
    const moved = await blocksService.moveBlock(id, {
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(200).send(BlockSchema.parse(moved));
  });

  // Soft-delete to Trash
  app.post('/internal/blocks/:id/trash', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(BlockMutationWorkspaceBodySchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'delete');
    }
    const trashed = await blocksService.trashBlock(id, body.workspace_id, actorId);
    return reply.status(200).send(BlockSchema.parse(trashed));
  });

  // Restore from Trash
  app.post('/internal/blocks/:id/restore', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(BlockMutationWorkspaceBodySchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'delete');
    }
    const restored = await blocksService.restoreBlock(id, body.workspace_id, actorId);
    return reply.status(200).send(BlockSchema.parse(restored));
  });

  // Permanent delete
  app.delete('/internal/blocks/:id', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const actorId = resolveRequestActorId(request, query?.['actor_id']);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(workspaceId, id, actorId, 'delete');
    }
    const result = await blocksService.permanentDeleteBlock(id, workspaceId, actorId);
    return reply.status(200).send(PermanentDeleteResponseSchema.parse(result));
  });

  // Duplicate page (metadata + Yjs state, optionally cross-workspace)
  app.post('/internal/pages/:id/duplicate', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(DuplicatePageRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    const destWorkspaceId = body.target_workspace_id ?? body.workspace_id;
    const isCrossWorkspace = destWorkspaceId !== body.workspace_id;

    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'read');
    }

    if (isCrossWorkspace && securityPolicyService) {
      await securityPolicyService.assertCrossWorkspaceDuplicateAllowed(body.workspace_id, id);
    }

    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      const sourcePage = await blocksService.getPage(body.workspace_id, id);
      const effectiveTargetParentId = isCrossWorkspace
        ? (body.parent_id ?? null)
        : body.parent_id !== undefined
          ? body.parent_id
          : sourcePage.parent_id;

      if (effectiveTargetParentId) {
        await permissionsService.assertCan(
          destWorkspaceId,
          effectiveTargetParentId,
          actorId,
          'edit_content',
        );
      } else {
        const destActor = await permissionsService.resolveActor(destWorkspaceId, actorId);
        if (!destActor.isLegacyOpenWorkspace) {
          if (!actorId) {
            throw new HttpError(401, 'unauthorized', 'Authentication required');
          }
          if (!destActor.isNonGuestMember) {
            throw new HttpError(
              403,
              'forbidden',
              'Workspace member access required to duplicate pages to workspace root',
            );
          }
        }
      }

      if (!isCrossWorkspace && sourcePage.teamspace_id && teamspacesService) {
        await teamspacesService.assertCanPlaceBlockInTeamspace(
          destWorkspaceId,
          sourcePage.teamspace_id,
          actorId,
        );
      }
    }
    const duplicated = await blocksService.duplicatePage(id, {
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(201).send(BlockSchema.parse(duplicated));
  });

  // List unlimited page history snapshots
  app.get('/internal/pages/:id/snapshots', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const actorId = resolveRequestActorId(request, query?.['actor_id']);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(workspaceId, id, actorId, 'read');
    }
    const snapshots = await blocksService.listSnapshots(workspaceId, id);
    return reply.status(200).send(
      PageSnapshotListResponseSchema.parse({
        object: 'list',
        results: snapshots,
      }),
    );
  });

  // Create explicit page snapshot checkpoint
  app.post('/internal/pages/:id/snapshots', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const body = parseOrThrow(CreateSnapshotRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'edit');
    }
    const created = await blocksService.createSnapshot(id, {
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(201).send(PageSnapshotSummarySchema.parse(created));
  });

  // Get specific page snapshot detail (including Yjs state)
  app.get('/internal/pages/:id/snapshots/:snapshotId', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const snapshotId = parseOrThrow(uuidV7Schema, params['snapshotId']);
    const workspaceId = resolveWorkspaceIdFromRequest(request);
    const actorId = resolveRequestActorId(request, query?.['actor_id']);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(workspaceId, id, actorId, 'read');
    }
    const detail = await blocksService.getSnapshot(workspaceId, id, snapshotId);
    return reply.status(200).send(PageSnapshotDetailSchema.parse(detail));
  });

  // 1-click Restore snapshot (creates pre-restore checkpoint)
  app.post('/internal/pages/:id/snapshots/:snapshotId/restore', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const id = parseOrThrow(uuidV7Schema, params['id']);
    const snapshotId = parseOrThrow(uuidV7Schema, params['snapshotId']);
    const body = parseOrThrow(RestoreSnapshotRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await permissionsService.assertCan(body.workspace_id, id, actorId, 'edit');
    }
    const result = await blocksService.restoreSnapshot(id, snapshotId, {
      ...body,
      ...(actorId ? { actor_id: actorId } : {}),
    });
    return reply.status(200).send(RestoreSnapshotResponseSchema.parse(result));
  });
}
