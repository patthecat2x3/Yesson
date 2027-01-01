import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M23D-03: Opt-In Page Viewer History & Editors Analytics (Zero-PII Default)', () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof createDatabase>;

  const workspaceId = createUuidV7();
  const ownerId = createUuidV7();
  const memberId = createUuidV7();
  const outsiderId = createUuidV7();
  let pageId: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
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
    });

    const now = new Date();
    const suffix = workspaceId.slice(-12);

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: 'P-M23D-03 Viewer History WS',
        slug: `p-m23d-03-${suffix}`,
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('user')
      .values([
        {
          id: ownerId,
          email: `owner-${suffix}@yesson.test`,
          email_verified: true,
          name: 'Owner User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: memberId,
          email: `member-${suffix}@yesson.test`,
          email_verified: true,
          name: 'Member User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: outsiderId,
          email: `outsider-${suffix}@yesson.test`,
          email_verified: true,
          name: 'Outsider User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerId,
          role: 'workspace_owner',
          created_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: memberId,
          role: 'member',
          created_at: now,
        },
      ])
      .execute();

    const createPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        title: 'Analytics Parity Test Page',
      },
    });
    expect(createPageRes.statusCode).toBe(201);
    pageId = (createPageRes.json() as { id: string }).id;
  });

  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
      await db.deleteFrom('user').where('id', 'in', [ownerId, memberId, outsiderId]).execute();
      await db.destroy();
    }
  });

  it('defaults to opted-out (zero rows in page_view_history) while recording zero-PII daily counts', async () => {
    const viewRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/views`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(viewRes.statusCode).toBe(200);

    const rawRows = await sql<{ count: string }>`
      SELECT COUNT(*) AS count
      FROM page_view_history
      WHERE workspace_id = ${workspaceId}::uuid AND block_id = ${pageId}::uuid
    `.execute(db);
    expect(Number(rawRows.rows[0]?.count ?? 0)).toBe(0);

    const analyticsRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/analytics?workspace_id=${workspaceId}&days=28`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(analyticsRes.statusCode).toBe(200);
    const body = analyticsRes.json() as {
      total_views: number;
      unique_viewers: number;
      viewer_history_allowed: boolean;
      viewers: unknown[];
      created_by: { name: string } | null;
      last_edited_by: { name: string } | null;
    };
    expect(body.total_views).toBeGreaterThanOrEqual(1);
    expect(body.unique_viewers).toBeGreaterThanOrEqual(1);
    expect(body.viewer_history_allowed).toBe(false);
    expect(body.viewers).toEqual([]);
    expect(body.created_by?.name).toBe('Owner User');
    expect(body.last_edited_by?.name).toBe('Owner User');
  });

  it('records named viewer history when opted in (Allow) and erases it immediately when opted out (Dont allow)', async () => {
    const optIn = await app.inject({
      method: 'PUT',
      url: `/api/pages/${pageId}/analytics/viewer-preference`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, allow: true },
    });
    expect(optIn.statusCode).toBe(200);
    expect(optIn.json()).toEqual({
      workspace_id: workspaceId,
      block_id: pageId,
      allow: true,
    });

    // Record another view after opting in -> increments view_count
    const viewAgain = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/views`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(viewAgain.statusCode).toBe(200);

    const afterAllow = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/analytics?workspace_id=${workspaceId}&days=28`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(afterAllow.statusCode).toBe(200);
    const allowedBody = afterAllow.json() as {
      viewer_history_allowed: boolean;
      viewers: Array<{ user_id: string; name: string; view_count: number }>;
    };
    expect(allowedBody.viewer_history_allowed).toBe(true);
    expect(allowedBody.viewers).toHaveLength(1);
    expect(allowedBody.viewers[0]?.user_id).toBe(ownerId);
    expect(allowedBody.viewers[0]?.name).toBe('Owner User');
    expect(allowedBody.viewers[0]?.view_count).toBeGreaterThanOrEqual(2);

    // Opt out -> immediately deletes owner's row from page_view_history
    const optOut = await app.inject({
      method: 'PUT',
      url: `/api/pages/${pageId}/analytics/viewer-preference`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, allow: false },
    });
    expect(optOut.statusCode).toBe(200);

    const afterDeny = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/analytics?workspace_id=${workspaceId}&days=28`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(afterDeny.statusCode).toBe(200);
    const deniedBody = afterDeny.json() as {
      total_views: number;
      viewer_history_allowed: boolean;
      viewers: unknown[];
    };
    expect(deniedBody.viewer_history_allowed).toBe(false);
    expect(deniedBody.viewers).toEqual([]);
    expect(deniedBody.total_views).toBeGreaterThanOrEqual(2);
  });

  it('rejects outsiders without read ACL on viewer-preference endpoint', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: `/api/pages/${pageId}/analytics/viewer-preference`,
      headers: { 'x-actor-id': outsiderId },
      payload: { workspace_id: workspaceId, allow: true },
    });
    expect([403, 404]).toContain(res.statusCode);
  });
});
