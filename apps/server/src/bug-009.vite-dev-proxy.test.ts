import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUuidV7, HealthResponseSchema, MetaResponseSchema } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

interface ViteServerLike {
  listen: () => Promise<unknown>;
  close: () => Promise<void>;
  httpServer: { address: () => { port: number } | string | null } | null;
}

describe('BUG-009: Vite dev proxy preserves /api prefix and forwards root routes without mocks', () => {
  let app: FastifyInstance;
  let vite: ViteServerLike;
  let viteUrl = '';
  let apiAddress = '';
  const workspaceId = createUuidV7();
  const pageId = createUuidV7();
  const userId = createUuidV7();

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    const db = createDatabase(DATABASE_URL);
    try {
      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `bug009-proxy-${workspaceId.slice(-8)}`,
          name: 'BUG-009 Dev Proxy Test',
        })
        .execute();
      await db
        .insertInto('user')
        .values({
          id: userId,
          email: `bug009-${workspaceId.slice(-8)}@yesson.test`,
          email_verified: true,
          name: 'BUG-009 Owner',
          avatar_url: null,
          is_bot: false,
        })
        .execute();
      await db
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: userId,
          role: 'workspace_owner',
          status: 'active',
        })
        .execute();
      await db
        .insertInto('block')
        .values({
          id: pageId,
          workspace_id: workspaceId,
          type: 'page',
          title: 'BUG-009 Proxy Smoke Page',
          sort_key: 'a0',
        })
        .execute();
    } finally {
      await db.destroy();
    }

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    apiAddress = await app.listen({ port: 0, host: '127.0.0.1' });

    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const viteMod = (await import(
      pathToFileURL(path.join(repoRoot, 'apps/web/node_modules/vite/dist/node/index.js')).href
    )) as {
      createServer: (config: Record<string, unknown>) => Promise<ViteServerLike>;
    };
    const webConfigMod = (await import(
      pathToFileURL(path.join(repoRoot, 'apps/web/vite.config.ts')).href
    )) as {
      createDevProxyConfig: (target?: string) => Record<string, unknown>;
    };

    vite = await viteMod.createServer({
      configFile: false,
      root: path.join(repoRoot, 'apps/web'),
      server: {
        port: 0,
        host: '127.0.0.1',
        proxy: webConfigMod.createDevProxyConfig(apiAddress),
      },
      logLevel: 'silent',
    });
    await vite.listen();
    const addr = vite.httpServer?.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind Vite dev server port');
    }
    viteUrl = `http://127.0.0.1:${addr.port}`;
  }, 30_000);

  afterAll(async () => {
    if (vite) await vite.close();
    if (app) await app.close();
    const db = createDatabase(DATABASE_URL);
    try {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
      await db.deleteFrom('user').where('id', '=', userId).execute();
    } finally {
      await db.destroy();
    }
  });

  it('forwards /api/* feature routes with /api intact (matching direct API server)', async () => {
    const integrationsDirect = await fetch(
      `${apiAddress}/api/integrations?workspace_id=${workspaceId}`,
      { headers: { 'x-actor-id': userId } },
    );
    const integrationsProxied = await fetch(
      `${viteUrl}/api/integrations?workspace_id=${workspaceId}`,
      { headers: { 'x-actor-id': userId } },
    );
    expect(integrationsDirect.status).toBe(200);
    expect(integrationsProxied.status).toBe(200);
    expect(await integrationsProxied.json()).toEqual({ object: 'list', results: [] });

    const importJobsRes = await fetch(`${viteUrl}/api/import/jobs?workspace_id=${workspaceId}`, {
      headers: { 'x-actor-id': userId },
    });
    expect(importJobsRes.status).toBe(200);

    const securityPolicyRes = await fetch(
      `${viteUrl}/api/workspaces/${workspaceId}/security/policy`,
      { headers: { 'x-actor-id': userId } },
    );
    expect(securityPolicyRes.status).toBe(200);

    const pageViewsRes = await fetch(`${viteUrl}/api/pages/${pageId}/views`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-actor-id': userId },
      body: JSON.stringify({ workspace_id: workspaceId, viewer_id: userId }),
    });
    expect(pageViewsRes.status).not.toBe(404);
    expect(pageViewsRes.ok).toBe(true);

    const verificationRes = await fetch(
      `${viteUrl}/api/pages/${pageId}/verification?workspace_id=${workspaceId}`,
      { headers: { 'x-actor-id': userId } },
    );
    expect(verificationRes.status).not.toBe(404);
  });

  it('forwards root routes (/health, /v1/meta, /internal/*) cleanly', async () => {
    const healthRes = await fetch(`${viteUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthBody = HealthResponseSchema.parse(await healthRes.json());
    expect(healthBody.status).toBe('ok');

    const metaRes = await fetch(`${viteUrl}/v1/meta`);
    expect(metaRes.status).toBe(200);
    const metaBody = MetaResponseSchema.parse(await metaRes.json());
    expect(metaBody.name).toBe('Yesson');

    const inboxRes = await fetch(
      `${viteUrl}/internal/inbox?workspace_id=${workspaceId}&user_id=${userId}`,
      { headers: { 'x-actor-id': userId } },
    );
    expect(inboxRes.status).toBe(200);
  });
});
