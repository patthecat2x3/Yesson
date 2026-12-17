import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import {
  BlockListResponseSchema,
  BlockMutationWorkspaceBodySchema,
  BlockProjectionSchema,
  BlockSchema,
  CreatePageRequestSchema,
  CreateSnapshotRequestSchema,
  CreateWorkspaceRequestSchema,
  DuplicatePageRequestSchema,
  LinkSchema,
  MoveBlockRequestSchema,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  PageSnapshotSummarySchema,
  PermanentDeleteResponseSchema,
  RestoreSnapshotRequestSchema,
  RestoreSnapshotResponseSchema,
  UpdatePageRequestSchema,
  WorkspaceSchema,
} from './blocks.js';
import { ApiErrorEnvelopeSchema } from './errors.js';
import {
  BlobAssetSchema,
  OEmbedMetadataSchema,
  UnfurlRequestSchema,
  UnfurlResponseSchema,
} from './media.js';
import { PaginationQuerySchema } from './pagination.js';
import { HealthResponseSchema, MetaResponseSchema } from './routes.js';

export interface OpenApiOptions {
  version?: string;
  serverUrl?: string;
}

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: Array<{ url: string; description?: string }>;
  paths?: Record<string, Record<string, unknown>>;
  components?: Record<string, unknown>;
}

export function buildOpenApiDocument(options: OpenApiOptions = {}): OpenApiDocument {
  const registry = new OpenAPIRegistry();

  registry.register('ApiErrorEnvelope', ApiErrorEnvelopeSchema);
  registry.register('PaginationQuery', PaginationQuerySchema);
  registry.register('HealthResponse', HealthResponseSchema);
  registry.register('MetaResponse', MetaResponseSchema);
  registry.register('Workspace', WorkspaceSchema);
  registry.register('CreateWorkspaceRequest', CreateWorkspaceRequestSchema);
  registry.register('Block', BlockSchema);
  registry.register('CreatePageRequest', CreatePageRequestSchema);
  registry.register('UpdatePageRequest', UpdatePageRequestSchema);
  registry.register('MoveBlockRequest', MoveBlockRequestSchema);
  registry.register('BlockListResponse', BlockListResponseSchema);
  registry.register('PermanentDeleteResponse', PermanentDeleteResponseSchema);
  registry.register('BlockProjection', BlockProjectionSchema);
  registry.register('Link', LinkSchema);
  registry.register('BlobAsset', BlobAssetSchema);
  registry.register('OEmbedMetadata', OEmbedMetadataSchema);
  registry.register('UnfurlRequest', UnfurlRequestSchema);
  registry.register('UnfurlResponse', UnfurlResponseSchema);
  registry.register('DuplicatePageRequest', DuplicatePageRequestSchema);
  registry.register('PageSnapshotSummary', PageSnapshotSummarySchema);
  registry.register('PageSnapshotDetail', PageSnapshotDetailSchema);
  registry.register('PageSnapshotListResponse', PageSnapshotListResponseSchema);
  registry.register('CreateSnapshotRequest', CreateSnapshotRequestSchema);
  registry.register('RestoreSnapshotRequest', RestoreSnapshotRequestSchema);
  registry.register('RestoreSnapshotResponse', RestoreSnapshotResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/health',
    summary: 'Service health check',
    description: 'Returns server liveness and dependency health status.',
    tags: ['System'],
    responses: {
      200: {
        description: 'Service is healthy or degraded',
        content: {
          'application/json': {
            schema: HealthResponseSchema,
          },
        },
      },
      503: {
        description: 'Service unavailable',
        content: {
          'application/json': {
            schema: ApiErrorEnvelopeSchema,
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/meta',
    summary: 'Server metadata and capabilities',
    description: 'Returns Yesson server version, API contract version, and enabled capabilities.',
    tags: ['System'],
    responses: {
      200: {
        description: 'Server metadata',
        content: {
          'application/json': {
            schema: MetaResponseSchema,
          },
        },
      },
      500: {
        description: 'Internal server error',
        content: {
          'application/json': {
            schema: ApiErrorEnvelopeSchema,
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages',
    summary: 'Create a page or block',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: CreatePageRequestSchema },
        },
      },
    },
    responses: {
      201: {
        description: 'Created page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/pages/{id}',
    summary: 'Get page metadata',
    tags: ['Internal Blocks'],
    responses: {
      200: {
        description: 'Page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/internal/pages/{id}',
    summary: 'Update page metadata or settings',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: UpdatePageRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/move',
    summary: 'Move or reorder a block using fractional indexing',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: MoveBlockRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Moved block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/trash',
    summary: 'Soft-delete a block and its subtree to Trash',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: BlockMutationWorkspaceBodySchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Soft-deleted block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/restore',
    summary: 'Restore a block and its subtree from Trash',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: BlockMutationWorkspaceBodySchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Restored block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/internal/blocks/{id}',
    summary: 'Permanently delete a block',
    tags: ['Internal Blocks'],
    responses: {
      200: {
        description: 'Block permanently deleted',
        content: { 'application/json': { schema: PermanentDeleteResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blobs',
    summary: 'Stream-upload a media/file asset to BlobStore with SHA-256 deduplication',
    tags: ['Internal Media'],
    responses: {
      201: {
        description: 'Uploaded blob asset metadata',
        content: { 'application/json': { schema: BlobAssetSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/blobs/{id}',
    summary: 'Safely serve a blob asset with Range, ETag, and CSP/Content-Disposition headers',
    tags: ['Internal Media'],
    responses: {
      200: {
        description: 'Full blob content stream',
      },
      206: {
        description: 'Partial blob content stream (HTTP Range)',
      },
      304: {
        description: 'Not modified (ETag match)',
      },
      404: {
        description: 'Blob asset not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/unfurl',
    summary: 'SSRF-hardened OpenGraph & oEmbed URL unfurler',
    tags: ['Internal Media'],
    request: {
      body: {
        content: {
          'application/json': { schema: UnfurlRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Unfurled URL metadata',
        content: { 'application/json': { schema: UnfurlResponseSchema } },
      },
      400: {
        description: 'Invalid or SSRF-blocked URL',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages/{id}/duplicate',
    summary: 'Duplicate a page including its Yjs content',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: { 'application/json': { schema: DuplicatePageRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Duplicated page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/pages/{id}/snapshots',
    summary: 'List unlimited version history snapshots for a page',
    tags: ['Internal History'],
    responses: {
      200: {
        description: 'List of page snapshots (unlimited history)',
        content: { 'application/json': { schema: PageSnapshotListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages/{id}/snapshots/{snapshotId}/restore',
    summary: 'Restore a page to a historical snapshot with pre-restore checkpoint',
    tags: ['Internal History'],
    request: {
      body: {
        content: { 'application/json': { schema: RestoreSnapshotRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Restored snapshot confirmation',
        content: { 'application/json': { schema: RestoreSnapshotResponseSchema } },
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  const serverUrl = options.serverUrl ?? 'http://localhost:3001';

  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Yesson API',
      version: options.version ?? '0.1.0',
      description: 'Yesson contracts-first REST API specification.',
    },
    servers: [{ url: serverUrl }],
  }) as unknown as OpenApiDocument;
}
