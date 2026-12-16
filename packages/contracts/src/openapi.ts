import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { ApiErrorEnvelopeSchema } from './errors.js';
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
