import {
  InstallSystemTemplateRequestSchema,
  InstallSystemTemplateResponseSchema,
  MyTasksResponseSchema,
  SystemTemplateCatalogResponseSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { DatabasesService } from '../databases/service.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SystemTemplatesService } from './seeder.js';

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

export function registerSystemTemplateAndHomeRoutes(
  app: FastifyInstance,
  templatesService: SystemTemplatesService,
  databasesService: DatabasesService,
  permissionsService?: PermissionsService,
): void {
  const templatePrefixes = ['/api/templates', '/internal/templates'] as const;
  for (const prefix of templatePrefixes) {
    app.get(`${prefix}/system`, async (_request, reply) => {
      const results = [...templatesService.listCatalog()];
      return reply.status(200).send(
        SystemTemplateCatalogResponseSchema.parse({
          object: 'list',
          results,
        }),
      );
    });

    app.post(`${prefix}/system/install`, async (request, reply) => {
      const body = parseOrThrow(InstallSystemTemplateRequestSchema, request.body);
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
          if (!actor.isLegacyOpenWorkspace) {
            if (!actorId) {
              throw new HttpError(401, 'unauthorized', 'Authentication required');
            }
            if (!actor.isNonGuestMember) {
              throw new HttpError(
                403,
                'forbidden',
                'Workspace member access required to install templates at workspace root',
              );
            }
          }
        }
      }
      const installed = await templatesService.installTemplate({
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      return reply.status(201).send(InstallSystemTemplateResponseSchema.parse(installed));
    });
  }

  const homePrefixes = ['/api/home', '/internal/home'] as const;
  for (const prefix of homePrefixes) {
    app.get(`${prefix}/my-tasks`, async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const assigneeParam =
        typeof query['assignee_id'] === 'string' && query['assignee_id'].trim()
          ? query['assignee_id'].trim()
          : actorId;
      const scopeAll = query['scope'] === 'all';
      const includeUnassigned = query['include_unassigned'] === 'true';
      const rawStatusGroup =
        typeof query['status_group'] === 'string' ? query['status_group'] : 'all';
      const statusGroup =
        rawStatusGroup === 'active' ||
        rawStatusGroup === 'to_do' ||
        rawStatusGroup === 'in_progress' ||
        rawStatusGroup === 'complete'
          ? rawStatusGroup
          : 'all';

      let readableBlockIds: ReadonlySet<string> | null = null;
      if (permissionsService && shouldEnforceAcl(request, actorId)) {
        const actor = await permissionsService.resolveActor(workspaceId, actorId);
        if (!actor.isLegacyOpenWorkspace) {
          if (!actorId) {
            throw new HttpError(401, 'unauthorized', 'Authentication required');
          }
          if (!actor.isWorkspaceMember) {
            throw new HttpError(403, 'forbidden', 'Workspace membership required');
          }
        }
        readableBlockIds = await permissionsService.getReadableBlockIds(workspaceId, actorId);
      }

      const result = await databasesService.getMyTasks(workspaceId, {
        assigneeId: scopeAll ? null : assigneeParam,
        includeUnassigned,
        statusGroup,
        readableBlockIds,
      });

      return reply.status(200).send(MyTasksResponseSchema.parse(result));
    });
  }
}
