import { createUuidV7 } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { renderYDocToHtmlBody } from './modules/portability/yjs-html-renderer.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M12-02: Workspaces CRUD Routes & DB-Only Publish to Web Snapshots', () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof createDatabase>;
  let tmpBlobDir: string;
  let ownerUserId: string;
  let ownerCookie: string;
  const createdWorkspaceIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm12-02-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });
    app = await buildServer({
      blobStore,
      config: {
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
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

    const signUpRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        email: `ms12-owner-${createUuidV7().slice(-8)}@yesson.test`,
        password: 'StrongPassword123!',
        name: 'MS12 Owner',
      },
    });
    expect(signUpRes.statusCode).toBe(201);
    ownerUserId = (signUpRes.json() as { user: { id: string } }).user.id;
    const rawCookies = signUpRes.headers['set-cookie'];
    ownerCookie = (Array.isArray(rawCookies) ? rawCookies : [rawCookies ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
  });

  afterAll(async () => {
    await app?.close();
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    if (ownerUserId) {
      await db
        .deleteFrom('user')
        .where('id', '=', ownerUserId)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true });
  });

  it('supports GET /internal/workspaces, GET /:id, PATCH /:id, and client-supplied UUIDv7 page/teamspace IDs', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: {
        name: 'MS12 Workspace',
        slug: `ms12-ws-${createUuidV7().slice(-8)}`,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const ws = createRes.json() as { id: string; name: string; slug: string };
    createdWorkspaceIds.push(ws.id);

    const listRes = await app.inject({
      method: 'GET',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { object: string; results: Array<{ id: string }> };
    expect(listBody.results.some((item) => item.id === ws.id)).toBe(true);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/internal/workspaces/${ws.id}`,
      headers: { cookie: ownerCookie },
      payload: { name: 'MS12 Workspace Renamed' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect((patchRes.json() as { name: string }).name).toBe('MS12 Workspace Renamed');

    const explicitPageId = createUuidV7();
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerCookie },
      payload: {
        id: explicitPageId,
        workspace_id: ws.id,
        title: 'Client UUIDv7 Page',
      },
    });
    expect(pageRes.statusCode).toBe(201);
    expect((pageRes.json() as { id: string }).id).toBe(explicitPageId);
  });

  it('renders full-page database rows and embedded inlineDatabase blocks in /api/public/:slug snapshots', async () => {
    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: {
        name: 'Publish DB Workspace',
        slug: `ms12-pub-${createUuidV7().slice(-8)}`,
      },
    });
    const ws = wsRes.json() as { id: string };
    createdWorkspaceIds.push(ws.id);

    const statusPropId = createUuidV7();
    const optShippedId = createUuidV7();
    const dbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: ownerCookie },
      payload: {
        workspace_id: ws.id,
        title: 'Release Tracker',
        is_inline: false,
        properties: [
          {
            id: statusPropId,
            name: 'Status',
            type: 'select',
            config: {
              options: [{ id: optShippedId, name: 'Shipped', color: 'green' }],
            },
          },
        ],
      },
    });
    expect(dbRes.statusCode).toBe(201);
    const colDetail = dbRes.json() as { id: string; block_id: string };

    const rowRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${colDetail.id}/rows`,
      headers: { cookie: ownerCookie },
      payload: {
        workspace_id: ws.id,
        title: 'Ship MS-12 Part 2',
        properties: { [statusPropId]: optShippedId },
      },
    });
    expect(rowRes.statusCode).toBe(201);

    const slug = `ms12-db-pub-${createUuidV7().slice(-8)}`;
    const pubRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${colDetail.block_id}/publish`,
      headers: { cookie: ownerCookie },
      payload: {
        workspace_id: ws.id,
        slug,
        is_published: true,
      },
    });
    expect(pubRes.statusCode).toBe(200);

    const publicFetch = await app.inject({
      method: 'GET',
      url: `/api/public/${slug}`,
    });
    expect(publicFetch.statusCode).toBe(200);
    const publicJson = publicFetch.json() as { page: { title: string; html: string } };
    expect(publicJson.page.title).toBe('Release Tracker');
    expect(publicJson.page.html).toContain('<table');
    expect(publicJson.page.html).toContain('<th>Name</th><th>Status</th>');
    expect(publicJson.page.html).toContain('Ship MS-12 Part 2');
    expect(publicJson.page.html).toContain('Shipped');

    // Also verify inlineDatabase block HTML rendering via resolveDatabaseHtml
    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    const inlineDbEl = new Y.XmlElement('inlineDatabase');
    inlineDbEl.setAttribute('collectionId', colDetail.id);
    frag.insert(0, [inlineDbEl]);
    const renderedInline = renderYDocToHtmlBody(ydoc, {
      resolveDatabaseHtml: (cid) =>
        cid === colDetail.id ? '<table data-inline="yes"></table>' : null,
    });
    expect(renderedInline).toContain('<table data-inline="yes"></table>');
    ydoc.destroy();
  });
});
