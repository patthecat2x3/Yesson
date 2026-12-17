import {
  AddPropertyRequestSchema,
  ApplyTemplateToRowRequestSchema,
  ChangePropertyTypeRequestSchema,
  ChangePropertyTypeResponseSchema,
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
  PropertyDefSchema,
  UpdateCollectionRequestSchema,
  UpdateCollectionTemplateRequestSchema,
  UpdateCollectionViewRequestSchema,
  UpdateDatabaseRowRequestSchema,
  UpdatePropertyRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { DatabasesService } from './service.js';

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

export function registerDatabaseRoutes(
  app: FastifyInstance,
  databasesService: DatabasesService,
): void {
  const prefixes = ['/api/databases', '/internal/databases'] as const;

  for (const prefix of prefixes) {
    // Collections
    app.post(prefix, async (request, reply) => {
      const body = parseOrThrow(CreateCollectionRequestSchema, request.body);
      const created = await databasesService.createCollection(body);
      return reply.status(201).send(CollectionDetailSchema.parse(created));
    });

    app.get(prefix, async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const results = await databasesService.listCollections(workspaceId);
      return reply
        .status(200)
        .send(CollectionListResponseSchema.parse({ object: 'list', results }));
    });

    app.get(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const detail = await databasesService.getCollection(workspaceId, collectionId);
      return reply.status(200).send(CollectionDetailSchema.parse(detail));
    });

    app.patch(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(UpdateCollectionRequestSchema, request.body);
      const updated = await databasesService.updateCollection(collectionId, body);
      return reply.status(200).send(CollectionSchema.parse(updated));
    });

    app.delete(`${prefix}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = body['actor_id'] ? parseOrThrow(uuidV7Schema, body['actor_id']) : null;
      const result = await databasesService.deleteCollection(workspaceId, collectionId, actorId);
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Properties
    app.post(`${prefix}/:id/properties`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(AddPropertyRequestSchema, request.body);
      const created = await databasesService.addProperty(collectionId, body);
      return reply.status(201).send(PropertyDefSchema.parse(created));
    });

    app.patch(`${prefix}/:id/properties/:propertyId`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const body = parseOrThrow(UpdatePropertyRequestSchema, request.body);
      const updated = await databasesService.updateProperty(collectionId, parsedPropertyId, body);
      return reply.status(200).send(PropertyDefSchema.parse(updated));
    });

    app.post(`${prefix}/:id/properties/:propertyId/change-type`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const body = parseOrThrow(ChangePropertyTypeRequestSchema, request.body);
      const result = await databasesService.changePropertyType(
        collectionId,
        parsedPropertyId,
        body,
      );
      return reply.status(200).send(ChangePropertyTypeResponseSchema.parse(result));
    });

    app.delete(`${prefix}/:id/properties/:propertyId`, async (request, reply) => {
      const { id, propertyId } = request.params as { id: string; propertyId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = body['actor_id'] ? parseOrThrow(uuidV7Schema, body['actor_id']) : null;
      const result = await databasesService.deleteProperty(
        workspaceId,
        collectionId,
        parsedPropertyId,
        actorId,
      );
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Rows
    app.post(`${prefix}/:id/rows`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateDatabaseRowRequestSchema, request.body);
      const created = await databasesService.createRow(collectionId, body);
      return reply.status(201).send(DatabaseRowSchema.parse(created));
    });

    app.get(`${prefix}/:id/rows`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const rawLimit = query['limit'] !== undefined ? Number(query['limit']) : undefined;
      const { results, total } = await databasesService.listRows(workspaceId, collectionId, {
        ...(rawLimit !== undefined && Number.isFinite(rawLimit) ? { limit: rawLimit } : {}),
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
      const row = await databasesService.getRow(workspaceId, collectionId, parsedRowId);
      return reply.status(200).send(DatabaseRowSchema.parse(row));
    });

    app.patch(`${prefix}/:id/rows/:rowId`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const body = parseOrThrow(UpdateDatabaseRowRequestSchema, request.body);
      const updated = await databasesService.updateRow(collectionId, parsedRowId, body);
      return reply.status(200).send(DatabaseRowSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/rows/:rowId`, async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = body['actor_id'] ? parseOrThrow(uuidV7Schema, body['actor_id']) : null;
      const result = await databasesService.deleteRow(
        workspaceId,
        collectionId,
        parsedRowId,
        actorId,
      );
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Views
    app.post(`${prefix}/:id/views`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateCollectionViewRequestSchema, request.body);
      const created = await databasesService.createView(collectionId, body);
      return reply.status(201).send(CollectionViewSchema.parse(created));
    });

    app.patch(`${prefix}/:id/views/:viewId`, async (request, reply) => {
      const { id, viewId } = request.params as { id: string; viewId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedViewId = parseOrThrow(uuidV7Schema, viewId);
      const body = parseOrThrow(UpdateCollectionViewRequestSchema, request.body);
      const updated = await databasesService.updateView(collectionId, parsedViewId, body);
      return reply.status(200).send(CollectionViewSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/views/:viewId`, async (request, reply) => {
      const { id, viewId } = request.params as { id: string; viewId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedViewId = parseOrThrow(uuidV7Schema, viewId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = body['actor_id'] ? parseOrThrow(uuidV7Schema, body['actor_id']) : null;
      const result = await databasesService.deleteView(
        workspaceId,
        collectionId,
        parsedViewId,
        actorId,
      );
      return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(result));
    });

    // Templates (P-M03-05)
    app.get(`${prefix}/:id/templates`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const results = await databasesService.listTemplates(workspaceId, collectionId);
      return reply
        .status(200)
        .send(CollectionTemplateListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:id/templates`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CreateCollectionTemplateRequestSchema, request.body);
      const created = await databasesService.createTemplate(collectionId, body);
      return reply.status(201).send(CollectionTemplateSchema.parse(created));
    });

    app.patch(`${prefix}/:id/templates/:templateId`, async (request, reply) => {
      const { id, templateId } = request.params as { id: string; templateId: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedTemplateId = parseOrThrow(uuidV7Schema, templateId);
      const body = parseOrThrow(UpdateCollectionTemplateRequestSchema, request.body);
      const updated = await databasesService.updateTemplate(collectionId, parsedTemplateId, body);
      return reply.status(200).send(CollectionTemplateSchema.parse(updated));
    });

    app.delete(`${prefix}/:id/templates/:templateId`, async (request, reply) => {
      const { id, templateId } = request.params as { id: string; templateId: string };
      const query = request.query as Record<string, unknown>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const parsedTemplateId = parseOrThrow(uuidV7Schema, templateId);
      const workspaceId = parseOrThrow(uuidV7Schema, body['workspace_id'] ?? query['workspace_id']);
      const actorId = body['actor_id'] ? parseOrThrow(uuidV7Schema, body['actor_id']) : null;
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
      const updated = await databasesService.applyTemplateToRow(collectionId, parsedRowId, body);
      return reply.status(200).send(DatabaseRowSchema.parse(updated));
    });

    // Dynamic Indexed Query Engine
    app.post(`${prefix}/:id/query`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(DatabaseQueryRequestSchema, request.body);
      const result = await databasesService.queryCollection(collectionId, body);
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
      const result = await databasesService.importCsv(body);
      return reply.status(201).send(CsvImportResponseSchema.parse(result));
    });

    app.post(`${prefix}/:id/merge/csv`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CsvMergeRequestSchema, request.body);
      const result = await databasesService.mergeCsv(collectionId, body);
      return reply.status(200).send(CsvMergeResponseSchema.parse(result));
    });

    app.post(`${prefix}/:id/export/csv`, async (request, reply) => {
      const { id } = request.params as { id: string };
      const collectionId = parseOrThrow(uuidV7Schema, id);
      const body = parseOrThrow(CsvExportRequestSchema, request.body);
      const { filename, csv } = await databasesService.exportCsv(collectionId, body);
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
      const { filename, csv } = await databasesService.exportCsv(collectionId, parsed);
      return reply
        .status(200)
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(csv);
    });
  }
}
