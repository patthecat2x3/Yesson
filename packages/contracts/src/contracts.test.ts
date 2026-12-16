import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ApiErrorEnvelopeSchema,
  HealthResponseSchema,
  MetaResponseSchema,
  PaginationQuerySchema,
  buildOpenApiDocument,
  createApiError,
  createPaginatedResponseSchema,
  createUuidV7,
  extractUuidV7Timestamp,
  isUuidV7,
  uuidV7Schema,
} from './index.js';

describe('@yesson/contracts', () => {
  it('generates monotonic RFC 9562 UUIDv7 identifiers', () => {
    const fixedTs = 1_765_000_000_000;
    const ids = Array.from({ length: 16 }, () => createUuidV7(fixedTs));

    for (const id of ids) {
      expect(isUuidV7(id)).toBe(true);
      expect(uuidV7Schema.parse(id)).toBe(id);
      expect(extractUuidV7Timestamp(id)).toBeGreaterThanOrEqual(fixedTs);
    }

    for (let i = 1; i < ids.length; i += 1) {
      expect(ids[i]! > ids[i - 1]!).toBe(true);
    }

    expect(isUuidV7('550e8400-e29b-41d4-a716-446655440000')).toBe(false);
  });

  it('validates error envelopes and helper output', () => {
    const err = createApiError(404, 'not_found', 'Resource not found', {
      requestId: 'req_123',
      details: { resource: 'workspace' },
    });
    expect(ApiErrorEnvelopeSchema.parse(err)).toEqual(err);
  });

  it('validates cursor pagination query and paginated response schemas', () => {
    expect(PaginationQuerySchema.parse({})).toEqual({ page_size: 50 });
    expect(PaginationQuerySchema.parse({ start_cursor: 'abc', page_size: '25' })).toEqual({
      start_cursor: 'abc',
      page_size: 25,
    });

    const pageSchema = createPaginatedResponseSchema(z.object({ id: uuidV7Schema }));
    const id = createUuidV7();
    const parsed = pageSchema.parse({
      object: 'list',
      results: [{ id }],
      next_cursor: null,
      has_more: false,
    });
    expect(parsed.results).toHaveLength(1);
  });

  it('builds OpenAPI 3.1 document containing /health and /v1/meta', () => {
    const doc = buildOpenApiDocument({ version: '0.1.0' });
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths?.['/health']?.get).toBeDefined();
    expect(doc.paths?.['/v1/meta']?.get).toBeDefined();

    const sampleHealth = HealthResponseSchema.parse({
      status: 'ok',
      service: 'yesson-server',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      uptime_seconds: 12.5,
      checks: { postgres: 'up', valkey: 'up', storage: 'up' },
    });
    expect(sampleHealth.status).toBe('ok');

    const sampleMeta = MetaResponseSchema.parse({
      name: 'Yesson',
      version: '0.1.0',
      api_version: '2026-01-01',
      node_version: process.version,
      storage_driver: 'local-fs',
      capabilities: { realtime: false, jobs: false, openapi: true },
    });
    expect(sampleMeta.name).toBe('Yesson');
  });
});
