import {
  ApiErrorEnvelopeSchema,
  HealthResponseSchema,
  MetaResponseSchema,
} from '@yesson/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './app.js';

describe('@yesson/server HTTP routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        storageDriver: 'local-fs',
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns valid HealthResponse', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = HealthResponseSchema.parse(res.json());
    expect(body.service).toBe('yesson-server');
    expect(body.version).toBe('0.1.0-test');
    expect(body.checks.storage).toBe('up');
  });

  it('GET /v1/meta returns valid MetaResponse', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/meta' });
    expect(res.statusCode).toBe(200);
    const body = MetaResponseSchema.parse(res.json());
    expect(body.name).toBe('Yesson');
    expect(body.capabilities.openapi).toBe(true);
  });

  it('GET /openapi.json serves OpenAPI 3.1 schema', async () => {
    const res = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const doc = res.json() as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths['/health']).toBeDefined();
    expect(doc.paths['/v1/meta']).toBeDefined();
  });

  it('returns ApiErrorEnvelope for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    const err = ApiErrorEnvelopeSchema.parse(res.json());
    expect(err.code).toBe('not_found');
  });
});
