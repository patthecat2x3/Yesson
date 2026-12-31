import {
  ApiErrorEnvelopeSchema,
  createUuidV7,
  HealthResponseSchema,
  MetaResponseSchema,
  SyncedBlockStateSchema,
  UnsyncAllResponseSchema,
} from '@yesson/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import * as Y from 'yjs';
import { buildServer } from './app.js';

describe('@yesson/server HTTP routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: undefined,
        storageDriver: 'local-fs',
        requireAuth: false,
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

  it('resolves, merges Yjs state, and unsyncs Synced Blocks scoped by workspace_id', async () => {
    const workspaceId = createUuidV7();
    const syncGroupId = createUuidV7();

    const doc1 = new Y.Doc();
    doc1.getMap<string>('syncedContent').set('contentJson', '[{"type":"paragraph"}]');
    const updateBase64 = Buffer.from(Y.encodeStateAsUpdate(doc1)).toString('base64');
    doc1.destroy();

    const putRes = await app.inject({
      method: 'PUT',
      url: `/internal/synced-blocks/${syncGroupId}`,
      payload: { workspace_id: workspaceId, state_base64: updateBase64 },
    });
    expect(putRes.statusCode).toBe(200);
    const putBody = SyncedBlockStateSchema.parse(putRes.json());
    expect(putBody.sync_group_id).toBe(syncGroupId);
    expect(putBody.unsynced).toBe(false);

    const getRes = await app.inject({
      method: 'GET',
      url: `/internal/synced-blocks/${syncGroupId}?workspace_id=${workspaceId}`,
    });
    expect(getRes.statusCode).toBe(200);
    const getBody = SyncedBlockStateSchema.parse(getRes.json());
    const hydrated = new Y.Doc();
    Y.applyUpdate(hydrated, new Uint8Array(Buffer.from(getBody.state_base64, 'base64')));
    expect(hydrated.getMap<string>('syncedContent').get('contentJson')).toBe(
      '[{"type":"paragraph"}]',
    );
    hydrated.destroy();

    const unsyncRes = await app.inject({
      method: 'POST',
      url: `/internal/synced-blocks/${syncGroupId}/unsync-all?workspace_id=${workspaceId}`,
    });
    expect(unsyncRes.statusCode).toBe(200);
    expect(UnsyncAllResponseSchema.parse(unsyncRes.json()).unsynced).toBe(true);
  });
});
