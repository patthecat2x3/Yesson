import { createUuidV7, TeamspaceListResponseSchema, TeamspaceSchema } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

let pgAvailable = false;
{
  const probeDb = createDatabase(DATABASE_URL);
  try {
    pgAvailable = await checkPostgresHealth(probeDb);
  } catch {
    pgAvailable = false;
  } finally {
    await probeDb.destroy();
  }
}

describe.skipIf(!pgAvailable)('P-M02-04 Basic Teamspaces CRUD & Page Moves (Postgres)', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  const workspaceId = createUuidV7();
  const otherWorkspaceId = createUuidV7();

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);

    await db
      .insertInto('workspace')
      .values([
        { id: workspaceId, slug: `ts-ws-${workspaceId.slice(-8)}`, name: 'Teamspaces Test WS' },
        { id: otherWorkspaceId, slug: `ts-other-${otherWorkspaceId.slice(-8)}`, name: 'Other WS' },
      ])
      .execute();

    app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        nodeEnv: 'test',
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      enableReminderScheduler: false,
    });
  });

  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.deleteFrom('workspace').where('id', 'in', [workspaceId, otherWorkspaceId]).execute();
      await db.destroy();
    }
  });

  it('creates, lists, renames/updates, archives, and restores teamspaces with workspace isolation', async () => {
    const createOpen = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      payload: {
        workspace_id: workspaceId,
        name: 'Engineering',
        icon: '⚙️',
        description: 'Core engineering docs',
        visibility: 'open',
      },
    });
    expect(createOpen.statusCode).toBe(201);
    const eng = TeamspaceSchema.parse(createOpen.json());
    expect(eng.name).toBe('Engineering');
    expect(eng.visibility).toBe('open');
    expect(eng.archived_at).toBeNull();

    const createPrivate = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      payload: {
        workspace_id: workspaceId,
        name: 'Security',
        icon: '🛡️',
        visibility: 'private',
      },
    });
    expect(createPrivate.statusCode).toBe(201);
    const sec = TeamspaceSchema.parse(createPrivate.json());
    expect(sec.visibility).toBe('private');

    // Workspace isolation: otherWorkspaceId sees 0 teamspaces
    const otherList = await app.inject({
      method: 'GET',
      url: `/api/teamspaces?workspace_id=${otherWorkspaceId}`,
    });
    expect(otherList.statusCode).toBe(200);
    expect(TeamspaceListResponseSchema.parse(otherList.json()).results).toHaveLength(0);

    // Rename & update visibility
    const renameRes = await app.inject({
      method: 'PATCH',
      url: `/api/teamspaces/${eng.id}`,
      payload: {
        workspace_id: workspaceId,
        name: 'Platform Engineering',
        visibility: 'closed',
      },
    });
    expect(renameRes.statusCode).toBe(200);
    const renamed = TeamspaceSchema.parse(renameRes.json());
    expect(renamed.name).toBe('Platform Engineering');
    expect(renamed.visibility).toBe('closed');

    // Archive teamspace -> hidden from default list, visible with include_archived=true
    const archiveRes = await app.inject({
      method: 'POST',
      url: `/api/teamspaces/${sec.id}/archive`,
      payload: { workspace_id: workspaceId },
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(TeamspaceSchema.parse(archiveRes.json()).archived_at).not.toBeNull();

    const activeList = await app.inject({
      method: 'GET',
      url: `/api/teamspaces?workspace_id=${workspaceId}`,
    });
    expect(TeamspaceListResponseSchema.parse(activeList.json()).results.map((t) => t.id)).toEqual([
      eng.id,
    ]);

    const allList = await app.inject({
      method: 'GET',
      url: `/api/teamspaces?workspace_id=${workspaceId}&include_archived=true`,
    });
    expect(TeamspaceListResponseSchema.parse(allList.json()).results).toHaveLength(2);

    // Restore archived teamspace
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/teamspaces/${sec.id}/restore`,
      payload: { workspace_id: workspaceId },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(TeamspaceSchema.parse(restoreRes.json()).archived_at).toBeNull();
  });

  it('moves a page and its nested children between Private and a Teamspace', async () => {
    const tsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      payload: {
        workspace_id: workspaceId,
        name: 'Product',
        icon: '🚀',
        visibility: 'open',
      },
    });
    const productTs = TeamspaceSchema.parse(tsRes.json());

    // Create Private parent page and child page
    const parentRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        title: 'Roadmap Parent',
        teamspace_id: null,
      },
    });
    expect(parentRes.statusCode).toBe(201);
    const parentPage = parentRes.json() as { id: string; teamspace_id: string | null };
    expect(parentPage.teamspace_id).toBeNull();

    const childRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        parent_id: parentPage.id,
        title: 'Roadmap Child',
        teamspace_id: null,
      },
    });
    expect(childRes.statusCode).toBe(201);
    const childPage = childRes.json() as { id: string; teamspace_id: string | null };

    // Move parent page into Product teamspace
    const moveToTs = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${parentPage.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: null,
        teamspace_id: productTs.id,
      },
    });
    expect(moveToTs.statusCode).toBe(200);
    expect((moveToTs.json() as { teamspace_id: string | null }).teamspace_id).toBe(productTs.id);

    // Child should inherit Product teamspace automatically
    const childAfterTs = await app.inject({
      method: 'GET',
      url: `/internal/pages/${childPage.id}?workspace_id=${workspaceId}`,
    });
    expect(childAfterTs.statusCode).toBe(200);
    expect((childAfterTs.json() as { teamspace_id: string | null }).teamspace_id).toBe(
      productTs.id,
    );

    // Move back to Private (teamspace_id: null)
    const moveBackPrivate = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${parentPage.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: null,
        teamspace_id: null,
      },
    });
    expect(moveBackPrivate.statusCode).toBe(200);
    expect((moveBackPrivate.json() as { teamspace_id: string | null }).teamspace_id).toBeNull();

    const childAfterPrivate = await app.inject({
      method: 'GET',
      url: `/internal/pages/${childPage.id}?workspace_id=${workspaceId}`,
    });
    expect((childAfterPrivate.json() as { teamspace_id: string | null }).teamspace_id).toBeNull();
  });
});
