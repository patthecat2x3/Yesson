import {
  CollectionDetailSchema,
  CollectionTemplateListResponseSchema,
  CollectionTemplateSchema,
  CollectionViewSchema,
  DatabaseRowSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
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

describe.skipIf(!pgAvailable)(
  'P-M03-05 Database Templates CRUD, Default Instantiation & Yjs Body Cloning (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `m0305-ws-${workspaceId.slice(-8)}`,
          name: 'MS-03 Part 5 Templates Test Workspace',
        })
        .execute();

      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          nodeEnv: 'test',
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
      });
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('creates templates, instantiates default collection & view templates with Yjs body cloning, and applies template to empty row', async () => {
      const createColRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Product Roadmap',
          properties: [
            { name: 'Points', type: 'number', config: { format: 'number', display: 'plain' } },
            { name: 'Due Date', type: 'date', config: {} },
          ],
        },
      });
      expect(createColRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(createColRes.json());
      const pointsProp = col.properties.find((p) => p.name === 'Points')!;
      const dueDateProp = col.properties.find((p) => p.name === 'Due Date')!;

      // Create a Gallery view and a Calendar view
      const calViewRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/views`,
        payload: {
          workspace_id: workspaceId,
          name: 'Calendar',
          type: 'calendar',
          view_settings: { calendarDatePropertyId: dueDateProp.id, calendarMode: 'month' },
        },
      });
      expect(calViewRes.statusCode).toBe(201);
      const calView = CollectionViewSchema.parse(calViewRes.json());

      // 1. Create collection-default template "Feature Spec"
      const tmpl1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/templates`,
        payload: {
          workspace_id: workspaceId,
          name: 'Feature Spec',
          default_properties: { [pointsProp.id]: 8 },
          is_default: true,
        },
      });
      expect(tmpl1Res.statusCode).toBe(201);
      const tmpl1 = CollectionTemplateSchema.parse(tmpl1Res.json());
      expect(tmpl1.is_default).toBe(true);

      // Seed Yjs body content into tmpl1's block
      const tmplDoc = new Y.Doc();
      tmplDoc.getText('body').insert(0, 'Template checklist body');
      const tmplSnapshot = Buffer.from(Y.encodeStateAsUpdate(tmplDoc));
      tmplDoc.destroy();
      await db
        .updateTable('yjs_doc')
        .set({ snapshot: tmplSnapshot })
        .where('block_id', '=', tmpl1.block_id)
        .where('workspace_id', '=', workspaceId)
        .execute();

      // 2. Create a second view-specific default template on Calendar view
      const tmpl2Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/templates`,
        payload: {
          workspace_id: workspaceId,
          name: 'Release Milestone',
          default_properties: { [pointsProp.id]: 13 },
          is_default: true,
          view_id: calView.id,
        },
      });
      expect(tmpl2Res.statusCode).toBe(201);
      const tmpl2 = CollectionTemplateSchema.parse(tmpl2Res.json());

      // List templates
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${col.id}/templates?workspace_id=${workspaceId}`,
      });
      expect(listRes.statusCode).toBe(200);
      const list = CollectionTemplateListResponseSchema.parse(listRes.json());
      expect(list.results).toHaveLength(2);

      // 3. Create a row without explicit template -> inherits collection default (Points: 8 + Yjs body!)
      const row1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Auto-instantiated row',
        },
      });
      expect(row1Res.statusCode).toBe(201);
      const row1 = DatabaseRowSchema.parse(row1Res.json());
      expect(row1.properties[pointsProp.id]).toBe(8);

      const row1Yjs = await db
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', row1.id)
        .executeTakeFirstOrThrow();
      const verifyDoc = new Y.Doc();
      Y.applyUpdate(verifyDoc, new Uint8Array(row1Yjs.snapshot));
      expect(verifyDoc.getText('body').toString()).toBe('Template checklist body');
      verifyDoc.destroy();

      // 4. Create a row scoped to Calendar view -> inherits view default (Points: 13) + preserves caller date override
      const row2Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Calendar release',
          view_id: calView.id,
          properties: { [dueDateProp.id]: { start: '2026-12-25' } },
        },
      });
      expect(row2Res.statusCode).toBe(201);
      const row2 = DatabaseRowSchema.parse(row2Res.json());
      expect(row2.properties[pointsProp.id]).toBe(13);
      expect(row2.properties[dueDateProp.id]).toMatchObject({ start: '2026-12-25' });

      // 5. Create blank row (skip_default_template: true) and apply template afterward
      const blankRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Blank row',
          skip_default_template: true,
        },
      });
      expect(blankRes.statusCode).toBe(201);
      const blankRow = DatabaseRowSchema.parse(blankRes.json());
      expect(blankRow.properties[pointsProp.id]).toBeUndefined();

      const applyRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows/${blankRow.id}/apply-template`,
        payload: {
          workspace_id: workspaceId,
          template_id: tmpl2.id,
        },
      });
      expect(applyRes.statusCode).toBe(200);
      const applied = DatabaseRowSchema.parse(applyRes.json());
      expect(applied.properties[pointsProp.id]).toBe(13);

      // 6. Delete template cleans up references cleanly
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${col.id}/templates/${tmpl2.id}?workspace_id=${workspaceId}`,
      });
      expect(delRes.statusCode).toBe(200);
    });
  },
);
