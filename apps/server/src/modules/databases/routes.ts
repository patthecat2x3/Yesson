import {
  AddPropertyRequestSchema,
  ApplyTemplateToRowRequestSchema,
  ChangePropertyTypeRequestSchema,
  ChangePropertyTypeResponseSchema,
  ChartAggregateRequestSchema,
  ChartAggregateResponseSchema,
  CollectionDetailSchema,
  CollectionListResponseSchema,
  CollectionSchema,
  CollectionTemplateListResponseSchema,
  CollectionTemplateSchema,
  CollectionViewSchema,
  CreateCollectionRequestSchema,
  CreateCollectionTemplateRequestSchema,
  CreateCollectionViewRequestSchema,
  CreateDatabaseRowRequestSchema,
  CsvExportRequestSchema,
  CsvImportPreviewRequestSchema,
  CsvImportPreviewResponseSchema,
  CsvImportRequestSchema,
  CsvImportResponseSchema,
  CsvMergeRequestSchema,
  CsvMergeResponseSchema,
  DatabaseQueryRequestSchema,
  DatabaseQueryResponseSchema,
  DatabaseRowListResponseSchema,
  DatabaseRowSchema,
  DeleteDatabaseResourceResponseSchema,
  EnableDependenciesRequestSchema,
  EnableSubItemsRequestSchema,
  FormSubmitRequestSchema,
  FormSubmitResponseSchema,
  PropertyDefSchema,
  PublicFormMetaResponseSchema,
  UpdateCollectionRequestSchema,
  UpdateCollectionTemplateRequestSchema,
  UpdateCollectionViewRequestSchema,
  UpdateDatabaseRowRequestSchema,
  UpdateDependenciesConfigRequestSchema,
  UpdatePageLayoutRequestSchema,
  UpdatePropertyRequestSchema,
  UpdateTasksConfigRequestSchema,
  UpdateTemplateRecurrenceRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { RealtimeDatabaseBroadcaster } from '../../realtime/hocuspocus.js';
import { PublicFormRateLimiter, type PublicFormRateLimitOptions } from './forms.js';
import type { RecurringTemplateScheduler } from './recurring-templates.js';
import type { DatabasesService } from './service.js';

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

export function registerDatabaseRoutes(
  app: FastifyInstance,
  databasesService: DatabasesService,
  permissionsService?: PermissionsService,
  databaseBroadcaster?: RealtimeDatabaseBroadcaster,
  formRateLimitOptions?: PublicFormRateLimitOptions,
  recurringScheduler?: RecurringTemplateScheduler | null,
  securityPolicyService?: SecurityPolicyService,
): void {
  const publicFormRateLimiter = new PublicFormRateLimiter(formRateLimitOptions);
  const emitDbEvent = async (input: Parameters<RealtimeDatabaseBroadcaster['emit']>[0]) => {
    if (!databaseBroadcaster) {
      return;
    }
    try {
      await databaseBroadcaster.emit(input);
    } catch {
      // Realtime broadcast failure must not fail the committed Postgres mutation
    }
  };
  const prefixes = ['/api/databases', '/internal/databases'] as const;

  const assertCollectionAccess = async (
    request: FastifyRequest,
    workspaceId: string,
    collectionId: string,
    action: 'read' | 'edit_content' | 'edit' | 'delete',
    fallbackActorId?: unknown,
  ): Promise<{ actorId: string | null; enforceAcl: boolean }> => {
    const actorId = resolveRequestActorId(request, fallbackActorId);
    const enforceAcl = shouldEnforceAcl(request, actorId);
    if (permissionsService && enforceAcl) {
      const blockId = await databasesService.getCollectionBlockId(workspaceId, collectionId);
      await permissionsService.assertCan(workspaceId, blockId, actorId, action);
    }
    return { actorId, enforceAcl };
  };

  const assertRelationTargetCollectionAccess = async (
    request: FastifyRequest,
    workspaceId: string,
    sourceCollectionId: string,
    config: Record<string, unknown> | undefined,
    existingConfig?: Record<string, unknown> | undefined,
    fallbackActorId?: unknown,
  ): Promise<void> => {
    const checks: Array<{ targetId: string; action: 'read' | 'edit' }> = [];

    const inspectCfg = (cfg: Record<string, unknown> | undefined, forceEdit: boolean) => {
      if (!cfg) return;
      const targetId = cfg['target_collection_id'];
      if (
        typeof targetId !== 'string' ||
        targetId === sourceCollectionId ||
        !uuidV7Schema.safeParse(targetId).success
      ) {
        return;
      }
      const isTwoWay = cfg['is_two_way'] === true || forceEdit;
      checks.push({ targetId, action: isTwoWay ? 'edit' : 'read' });
    };

    const existingTwoWay = existingConfig?.['is_two_way'] === true;
    const nextTwoWay = config?.['is_two_way'] === true;
    inspectCfg(config, existingTwoWay || nextTwoWay);
    inspectCfg(existingConfig, existingTwoWay);

    for (const check of checks) {
      await assertCollectionAccess(
        request,
        workspaceId,
        check.targetId,
        check.action,
        fallbackActorId,
      );
    }
  };

  for (const prefix of prefixes) {
    // Collections
    app.post(prefix, async (request, reply) => {
      const body = parseOrThrow(CreateCollectionRequestSchema, request.body);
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
                'Workspace member access required to create root databases',
              );
            }
          }
        }
      }
      const created = await databasesService.createCollection({
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      return reply.status(201).send(CollectionDetailSchema.parse(created));
    });

    app.get(prefix, async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      let results = await databasesService.listCollections(workspaceId);
      if (permissionsService && shouldEnforceAcl(request, actorId) && results.length > 0) {
        const readableBlockIds = await permissionsService.getReadableBlockIds(
          workspaceId,
          actorId,
          results.map((c) => c.block_id),
        );
        results = results.filter((c) => readableBlockIds.has(c.block_id));
      }
      return reply
        .status(200)
        .send(CollectionListResponseSchema.parse({ object: 'list', results }));
    });

    app.get(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      await assertCollectionAccess(request, workspaceId, collectionId, 'read', query['actor_id']);
      const detail = await databasesService.getCollection(workspaceId, collectionId);
      return reply.status(200).send(CollectionDetailSchema.parse(detail));
    });

    app.patch(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateCollectionRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updateCollection(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
        payload: { title: updated.title, is_locked: updated.is_locked },
      });
      return reply.status(200).send(CollectionSchema.parse(updated));
    });

    app.delete(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const { actorId } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'delete',
        body['actor_id'] ?? query['actor_id'],
      );
      const result = await databasesService.deleteCollection(workspaceId, collectionId, actorId);
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Properties (Schema mutations require `can_edit` — rejected for `can_edit_content`)
    app.post(`${prefix}/:id/properties`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(AddPropertyRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      if (body.type === 'relation') {
        await assertRelationTargetCollectionAccess(
          request,
          body.workspace_id,
          collectionId,
          body.config as Record<string, unknown> | undefined,
          undefined,
          body.actor_id,
        );
      }
      const created = await databasesService.addProperty(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'property.created',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: created.id,
        payload: { property: created },
      });
      return reply.status(201).send(PropertyDefSchema.parse(created));
    });

    app.patch(`${prefix}/:id/properties/:propertyId`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const body = parseOrThrow(UpdatePropertyRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const existingProp = await databasesService.getPropertyDef(
        body.workspace_id,
        collectionId,
        parsedPropertyId,
      );
      if (existingProp?.type === 'relation') {
        await assertRelationTargetCollectionAccess(
          request,
          body.workspace_id,
          collectionId,
          body.config as Record<string, unknown> | undefined,
          existingProp.config as Record<string, unknown> | undefined,
          body.actor_id,
        );
      }
      const updated = await databasesService.updateProperty(collectionId, parsedPropertyId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'property.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: updated.id,
        payload: { property: updated },
      });
      return reply.status(200).send(PropertyDefSchema.parse(updated));
    });

    app.post(`${prefix}/:id/properties/:propertyId/change-type`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const body = parseOrThrow(ChangePropertyTypeRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const existingProp = await databasesService.getPropertyDef(
        body.workspace_id,
        collectionId,
        parsedPropertyId,
      );
      if (body.type === 'relation' || existingProp?.type === 'relation') {
        await assertRelationTargetCollectionAccess(
          request,
          body.workspace_id,
          collectionId,
          body.config as Record<string, unknown> | undefined,
          existingProp?.type === 'relation'
            ? (existingProp.config as Record<string, unknown> | undefined)
            : undefined,
          body.actor_id,
        );
      }
      const result = await databasesService.changePropertyType(collectionId, parsedPropertyId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'property.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: parsedPropertyId,
        payload: { property: result.property, migrated_rows: result.migrated_rows },
      });
      return reply.status(200).send(ChangePropertyTypeResponseSchema.parse(result));
    });

    app.delete(`${prefix}/:id/properties/:propertyId`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const { actorId } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'edit',
        body['actor_id'] ?? query['actor_id'],
      );
      const existingProp = await databasesService.getPropertyDef(
        workspaceId,
        collectionId,
        parsedPropertyId,
      );
      if (existingProp?.type === 'relation') {
        await assertRelationTargetCollectionAccess(
          request,
          workspaceId,
          collectionId,
          undefined,
          existingProp.config as Record<string, unknown> | undefined,
          body['actor_id'] ?? query['actor_id'],
        );
      }
      const result = await databasesService.deleteProperty(
        workspaceId,
        collectionId,
        parsedPropertyId,
        actorId,
      );
      await emitDbEvent({
        type: 'property.deleted',
        workspaceId,
        collectionId,
        actorId,
        resourceId: parsedPropertyId,
      });
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Rows (Content mutations require `can_edit_content` — permitted for `can_edit_content`+)
    app.post(`${prefix}/:id/rows`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateDatabaseRowRequestSchema, request.body);
      const { actorId, enforceAcl } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit_content',
        body.actor_id,
      );
      const created = await databasesService.createRow(
        collectionId,
        {
          ...body,
          ...(actorId ? { actor_id: actorId } : {}),
        },
        undefined,
        { actorId, enforceAcl },
      );
      await emitDbEvent({
        type: 'row.created',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: created.id,
        payload: { row: created },
      });
      return reply.status(201).send(DatabaseRowSchema.parse(created));
    });

    app.get(`${prefix}/:id/rows`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const { actorId, enforceAcl } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'read',
        query['actor_id'],
      );
      const rawLimit = query['limit'] !== undefined ? Number(query['limit']) : undefined;
      const { results, total } = await databasesService.listRows(workspaceId, collectionId, {
        ...(rawLimit !== undefined && Number.isFinite(rawLimit) ? { limit: rawLimit } : {}),
        actorId,
        enforceAcl,
      });
      return reply
        .status(200)
        .send(DatabaseRowListResponseSchema.parse({ object: 'list', results, total }));
    });

    app.get(`${prefix}/:id/rows/:rowId`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const enforceAcl = shouldEnforceAcl(request, actorId);
      if (permissionsService && enforceAcl) {
        await permissionsService.assertCan(workspaceId, parsedRowId, actorId, 'read');
      }
      const row = await databasesService.getRow(workspaceId, collectionId, parsedRowId, {
        actorId,
        enforceAcl,
      });
      return reply.status(200).send(DatabaseRowSchema.parse(row));
    });

    app.patch(`${prefix}/:id/rows/:rowId`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const body = parseOrThrow(UpdateDatabaseRowRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const enforceAcl = shouldEnforceAcl(request, actorId);
      if (permissionsService && enforceAcl) {
        await permissionsService.assertCan(body.workspace_id, parsedRowId, actorId, 'edit_content');
      }
      const updated = await databasesService.updateRow(
        collectionId,
        parsedRowId,
        {
          ...body,
          ...(actorId ? { actor_id: actorId } : {}),
        },
        undefined,
        { actorId, enforceAcl },
      );
      await emitDbEvent({
        type: 'row.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: updated.id,
        payload: { row: updated },
      });
      return reply.status(200).send(DatabaseRowSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/rows/:rowId`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = resolveRequestActorId(request, body['actor_id'] ?? query['actor_id']);
      if (permissionsService && shouldEnforceAcl(request, actorId)) {
        await permissionsService.assertCan(workspaceId, parsedRowId, actorId, 'edit_content');
      }
      const result = await databasesService.deleteRow(
        workspaceId,
        collectionId,
        parsedRowId,
        actorId,
      );
      await emitDbEvent({
        type: 'row.deleted',
        workspaceId,
        collectionId,
        actorId,
        resourceId: parsedRowId,
      });
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    const assertDashboardLinkedCollectionsAccess = async (
      request: FastifyRequest,
      workspaceId: string,
      collectionId: string,
      viewSettings: Record<string, unknown> | undefined,
      fallbackActorId?: unknown,
    ): Promise<void> => {
      const dash = viewSettings?.['dashboard'];
      if (!dash || typeof dash !== 'object') return;
      const widgets = (dash as Record<string, unknown>)['widgets'];
      if (!Array.isArray(widgets)) return;
      const linkedIds = new Set<string>();
      for (const w of widgets) {
        if (!w || typeof w !== 'object') continue;
        const rec = w as Record<string, unknown>;
        if (rec['kind'] !== 'linked_view') continue;
        const lv = rec['linked_view'];
        if (!lv || typeof lv !== 'object') continue;
        const src = (lv as Record<string, unknown>)['source_collection_id'];
        if (
          typeof src === 'string' &&
          src !== collectionId &&
          uuidV7Schema.safeParse(src).success
        ) {
          linkedIds.add(src);
        }
      }
      for (const targetColId of linkedIds) {
        await assertCollectionAccess(request, workspaceId, targetColId, 'read', fallbackActorId);
      }
    };

    // Views (Schema/view mutations require `can_edit` — rejected for `can_edit_content`)
    app.post(`${prefix}/:id/views`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateCollectionViewRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      if (body.type === 'dashboard') {
        await assertDashboardLinkedCollectionsAccess(
          request,
          body.workspace_id,
          collectionId,
          body.view_settings,
          body.actor_id,
        );
      }
      const created = await databasesService.createView(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'view.created',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: created.id,
        payload: { view: created },
      });
      return reply.status(201).send(CollectionViewSchema.parse(created));
    });

    app.patch(`${prefix}/:id/views/:viewId`, async (request, reply) => {
      const { id, viewId } = request.params as { id: string; viewId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedViewId = parseOrThrow(uuidV7Schema, viewId);
      const body = parseOrThrow(UpdateCollectionViewRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      if (body.view_settings?.['dashboard'] !== undefined) {
        await assertDashboardLinkedCollectionsAccess(
          request,
          body.workspace_id,
          collectionId,
          body.view_settings,
          body.actor_id,
        );
      }
      const updated = await databasesService.updateView(collectionId, parsedViewId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'view.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: updated.id,
        payload: { view: updated },
      });
      return reply.status(200).send(CollectionViewSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/views/:viewId`, async (request, reply) => {
      const { id, viewId } = request.params as { id: string; viewId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedViewId = parseOrThrow(uuidV7Schema, viewId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const { actorId } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'edit',
        body['actor_id'] ?? query['actor_id'],
      );
      const result = await databasesService.deleteView(
        workspaceId,
        collectionId,
        parsedViewId,
        actorId,
      );
      await emitDbEvent({
        type: 'view.deleted',
        workspaceId,
        collectionId,
        actorId,
        resourceId: parsedViewId,
      });
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Templates (P-M03-05)
    app.get(`${prefix}/:id/templates`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      await assertCollectionAccess(request, workspaceId, collectionId, 'read', query['actor_id']);
      const results = await databasesService.listTemplates(workspaceId, collectionId);
      return reply
        .status(200)
        .send(CollectionTemplateListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:id/templates`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateCollectionTemplateRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const created = await databasesService.createTemplate(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      return reply.status(201).send(CollectionTemplateSchema.parse(created));
    });

    app.patch(`${prefix}/:id/templates/:templateId`, async (request, reply) => {
      const { id, templateId } = request.params as { id: string; templateId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedTemplateId = parseOrThrow(uuidV7Schema, templateId);
      const body = parseOrThrow(UpdateCollectionTemplateRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updateTemplate(collectionId, parsedTemplateId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      return reply.status(200).send(CollectionTemplateSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/templates/:templateId`, async (request, reply) => {
      const { id, templateId } = request.params as { id: string; templateId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedTemplateId = parseOrThrow(uuidV7Schema, templateId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const { actorId } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'edit',
        body['actor_id'] ?? query['actor_id'],
      );
      const result = await databasesService.deleteTemplate(
        workspaceId,
        collectionId,
        parsedTemplateId,
        actorId,
      );
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    app.post(`${prefix}/:id/rows/:rowId/apply-template`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const body = parseOrThrow(ApplyTemplateToRowRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      if (permissionsService && shouldEnforceAcl(request, actorId)) {
        await permissionsService.assertCan(body.workspace_id, parsedRowId, actorId, 'edit_content');
      }
      const updated = await databasesService.applyTemplateToRow(collectionId, parsedRowId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'row.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: updated.id,
        payload: { row: updated },
      });
      return reply.status(200).send(DatabaseRowSchema.parse(updated));
    });

    // Dynamic Indexed Query Engine (enforces read + row/relation/rollup ACL filtering)
    app.post(`${prefix}/:id/query`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(DatabaseQueryRequestSchema, request.body);
      const { actorId, enforceAcl } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'read',
        body.actor_id,
      );
      const result = await databasesService.queryCollection(
        collectionId,
        {
          ...body,
          ...(actorId ? { actor_id: actorId } : {}),
        },
        { actorId, enforceAcl },
      );
      return reply.status(200).send(DatabaseQueryResponseSchema.parse(result));
    });

    // CSV Import, Merge & Export (P-M03-06)
    app.post(`${prefix}/import/csv/preview`, async (request, reply) => {
      const body = parseOrThrow(CsvImportPreviewRequestSchema, request.body);
      const preview = databasesService.previewCsvImport(body.csv);
      return reply.status(200).send(CsvImportPreviewResponseSchema.parse(preview));
    });

    app.post(`${prefix}/import/csv`, async (request, reply) => {
      const body = parseOrThrow(CsvImportRequestSchema, request.body);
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
                'Workspace member access required to import root CSV databases',
              );
            }
          }
        }
      }
      const result = await databasesService.importCsv({
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      return reply.status(201).send(CsvImportResponseSchema.parse(result));
    });

    app.post(`${prefix}/:id/merge/csv`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CsvMergeRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const result = await databasesService.mergeCsv(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.bulk_changed',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        payload: { merged: true },
      });
      return reply.status(200).send(CsvMergeResponseSchema.parse(result));
    });

    app.post(`${prefix}/:id/export/csv`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CsvExportRequestSchema, request.body);
      const { actorId, enforceAcl } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'read',
      );
      if (securityPolicyService) {
        const blockId = await databasesService.getCollectionBlockId(
          body.workspace_id,
          collectionId,
        );
        await securityPolicyService.assertExportAllowed(body.workspace_id, blockId);
      }
      const { filename, csv } = await databasesService.exportCsv(collectionId, body, actorId, {
        actorId,
        enforceAcl,
      });
      return reply
        .status(200)
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(csv);
    });

    app.get(`${prefix}/:id/export/csv`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsed = parseOrThrow(CsvExportRequestSchema, {
        workspace_id: query['workspace_id'],
        view_id: query['view_id'] ?? null,
        scope: query['scope'] ?? 'view',
        timezone: query['timezone'] ?? 'UTC',
      });
      const { actorId, enforceAcl } = await assertCollectionAccess(
        request,
        parsed.workspace_id,
        collectionId,
        'read',
        query['actor_id'],
      );
      if (securityPolicyService) {
        const blockId = await databasesService.getCollectionBlockId(
          parsed.workspace_id,
          collectionId,
        );
        await securityPolicyService.assertExportAllowed(parsed.workspace_id, blockId);
      }
      const { filename, csv } = await databasesService.exportCsv(collectionId, parsed, actorId, {
        actorId,
        enforceAcl,
      });
      return reply
        .status(200)
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(csv);
    });

    // Chart View Server Aggregation (P-M06-01)
    app.post(`${prefix}/:id/chart`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(ChartAggregateRequestSchema, request.body);
      const acl = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'read',
        body.actor_id,
      );
      const result = await databasesService.aggregateChart(collectionId, body, acl);
      return reply.status(200).send(ChartAggregateResponseSchema.parse(result));
    });

    // Sub-Items 1-Click Enable / Disable (P-M06-02)
    app.post(`${prefix}/:id/sub-items`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(EnableSubItemsRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.enableSubItems(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
        payload: { sub_items_config: updated.sub_items_config },
      });
      return reply.status(200).send(CollectionDetailSchema.parse(updated));
    });

    // Dependencies 1-Click Enable / Disable & Shift Mode Update (P-M06-02)
    app.post(`${prefix}/:id/dependencies`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(EnableDependenciesRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.enableDependencies(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
        payload: { dependencies_config: updated.dependencies_config },
      });
      return reply.status(200).send(CollectionDetailSchema.parse(updated));
    });

    app.patch(`${prefix}/:id/dependencies`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateDependenciesConfigRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updateDependenciesConfig(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
        payload: { dependencies_config: updated.dependencies_config },
      });
      return reply.status(200).send(CollectionDetailSchema.parse(updated));
    });

    // Customizable Row Page Layout Builder (P-M06-02)
    app.put(`${prefix}/:id/page-layout`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdatePageLayoutRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updatePageLayout(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
        payload: { page_layout: updated.page_layout },
      });
      return reply.status(200).send(CollectionSchema.parse(updated));
    });

    // Recurring Database Template Schedule (P-M06-02)
    app.put(`${prefix}/:id/templates/:templateId/recurrence`, async (request, reply) => {
      const { id, templateId } = request.params as { id: string; templateId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedTemplateId = parseOrThrow(uuidV7Schema, templateId);
      const body = parseOrThrow(UpdateTemplateRecurrenceRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updateTemplateRecurrence(
        collectionId,
        parsedTemplateId,
        {
          ...body,
          ...(actorId ? { actor_id: actorId } : {}),
        },
      );
      if (recurringScheduler) {
        await recurringScheduler.syncTemplateSchedule({
          workspaceId: body.workspace_id,
          collectionId,
          templateId: parsedTemplateId,
          recurrence: updated.recurrence ?? null,
        });
      }
      return reply.status(200).send(CollectionTemplateSchema.parse(updated));
    });

    // Tasks Database configuration (Home My Tasks rollup binding — P-M06-04)
    app.put(`${prefix}/:id/tasks-config`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateTasksConfigRequestSchema, request.body);
      const { actorId } = await assertCollectionAccess(
        request,
        body.workspace_id,
        collectionId,
        'edit',
        body.actor_id,
      );
      const updated = await databasesService.updateTasksConfig(collectionId, {
        ...body,
        ...(actorId ? { actor_id: actorId } : {}),
      });
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId: body.workspace_id,
        collectionId,
        actorId,
        resourceId: collectionId,
      });
      return reply.status(200).send(CollectionSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/tasks-config`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const { actorId } = await assertCollectionAccess(
        request,
        workspaceId,
        collectionId,
        'edit',
        body['actor_id'] ?? query['actor_id'],
      );
      const updated = await databasesService.disableTasksConfig(collectionId, workspaceId, actorId);
      await emitDbEvent({
        type: 'collection.updated',
        workspaceId,
        collectionId,
        actorId,
        resourceId: collectionId,
      });
      return reply.status(200).send(CollectionSchema.parse(updated));
    });
  }

  // Form View Public & Internal Endpoints (P-M06-01)
  const formPrefixes = ['/api/forms', '/internal/forms'] as const;
  for (const formPrefix of formPrefixes) {
    app.get(`${formPrefix}/:identifier`, async (request, reply) => {
      const { identifier } = request.params as { identifier: string };
      const query = request.query as Record<string, unknown>;
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const meta = await databasesService.getFormMetadata(identifier, { actorId });
      return reply.status(200).send(PublicFormMetaResponseSchema.parse(meta));
    });

    app.post(`${formPrefix}/:identifier/submit`, async (request, reply) => {
      const { identifier } = request.params as { identifier: string };
      const query = request.query as Record<string, unknown>;
      const body = parseOrThrow(FormSubmitRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      // Respect Fastify's `trustProxy` (TRUST_PROXY) — never trust raw X-Forwarded-For blindly (BUG-035)
      const clientIp = request.ip || '127.0.0.1';

      try {
        const result = await databasesService.submitFormResponse(identifier, body, {
          clientIp,
          actorId,
          rateLimiter: publicFormRateLimiter,
        });
        await emitDbEvent({
          type: 'row.created',
          workspaceId: result.workspaceId,
          collectionId: result.collectionId,
          actorId,
          resourceId: result.rowId,
          payload: { source: 'form' },
        });
        return reply.status(201).send(FormSubmitResponseSchema.parse(result.response));
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 429) {
          const retryAfter =
            err.details && typeof err.details['retry_after_seconds'] === 'number'
              ? String(err.details['retry_after_seconds'])
              : '60';
          reply.header('Retry-After', retryAfter);
        }
        throw err;
      }
    });
  }
}
