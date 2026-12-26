import {
  ChangePropertyTypeResponseSchema,
  CollectionDetailSchema,
  CollectionViewSchema,
  DatabaseRowListResponseSchema,
  DatabaseRowSchema,
  PropertyDefSchema,
  createDefaultStatusConfig,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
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

describe.skipIf(!pgAvailable)(
  'P-M03-01 Database Schema Engine, Property Types & Concurrency (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();
    const otherWorkspaceId = createUuidV7();
    const actorId = createUuidV7();

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values([
          { id: workspaceId, slug: `db-ws-${workspaceId.slice(-8)}`, name: 'DB Test Workspace' },
          {
            id: otherWorkspaceId,
            slug: `db-other-${otherWorkspaceId.slice(-8)}`,
            name: 'Other WS',
          },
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
        await db
          .deleteFrom('workspace')
          .where('id', 'in', [workspaceId, otherWorkspaceId])
          .execute();
        await db.destroy();
      }
    });

    it('creates full-page & inline databases with all core property types, real block+yjs rows, and ADR-0007 indexes', async () => {
      // Create a parent page to host an inline database
      const parentPageRes = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        payload: { workspace_id: workspaceId, title: 'Projects Hub' },
      });
      expect(parentPageRes.statusCode).toBe(201);
      const parentPage = parentPageRes.json() as { id: string };

      const statusConfig = createDefaultStatusConfig();
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          parent_id: parentPage.id,
          title: 'Engineering Tasks',
          is_inline: true,
          actor_id: actorId,
          properties: [
            { name: 'Summary', type: 'text' },
            {
              name: 'Estimate',
              type: 'number',
              config: { format: 'number_with_commas', display: 'bar', divide_by: 100 },
            },
            {
              name: 'Priority',
              type: 'select',
              config: {
                options: [
                  { id: 'p0', name: 'P0', color: 'red' },
                  { id: 'p1', name: 'P1', color: 'orange' },
                ],
              },
            },
            {
              name: 'Tags',
              type: 'multi_select',
              config: {
                options: [
                  { id: 't-db', name: 'Database', color: 'blue' },
                  { id: 't-api', name: 'API', color: 'purple' },
                ],
              },
            },
            { name: 'Status', type: 'status', config: statusConfig },
            { name: 'Due Date', type: 'date' },
            { name: 'Assignee', type: 'person' },
            { name: 'Files', type: 'files' },
            { name: 'Verified', type: 'checkbox' },
            { name: 'Spec URL', type: 'url' },
            { name: 'Contact Email', type: 'email' },
            { name: 'Phone', type: 'phone' },
            { name: 'Created Time', type: 'created_time' },
            { name: 'Created By', type: 'created_by' },
            { name: 'Edited Time', type: 'last_edited_time' },
            { name: 'Edited By', type: 'last_edited_by' },
            { name: 'Task ID', type: 'unique_id', config: { prefix: 'ENG' } },
            { name: 'Office', type: 'place' },
            {
              name: 'Score Formula',
              type: 'formula',
              config: { expression: 'prop("Estimate") * 2', return_type: 'number' },
            },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const collection = CollectionDetailSchema.parse(createRes.json());
      expect(collection.is_inline).toBe(true);
      expect(collection.parent_id).toBe(parentPage.id);
      expect(collection.properties[0]?.type).toBe('title');
      expect(collection.properties[0]?.is_primary).toBe(true);
      expect(collection.views).toHaveLength(1);
      expect(collection.views[0]?.type).toBe('table');

      // Verify ADR-0007 typed partial expression index was created for the number property
      const estimateProp = collection.properties.find((p) => p.name === 'Estimate')!;
      const expectedIdxName = `idx_block_prop_${estimateProp.id.replace(/-/g, '').toLowerCase()}`;
      const idxCheck = await sql<{ indexname: string }>`
      SELECT indexname FROM pg_indexes WHERE tablename = 'block' AND indexname = ${expectedIdxName}
    `.execute(db);
      expect(idxCheck.rows).toHaveLength(1);

      // Workspace isolation check
      const otherListRes = await app.inject({
        method: 'GET',
        url: `/api/databases?workspace_id=${otherWorkspaceId}`,
      });
      expect(otherListRes.statusCode).toBe(200);
      expect(otherListRes.json().results).toHaveLength(0);

      // Create a row populating all writable property types
      const assigneeId = createUuidV7();
      const rowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collection.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          actor_id: actorId,
          title: 'Build Schema Engine',
          properties: {
            Summary: 'Implement P-M03-01 tables and contracts',
            Estimate: '42.5',
            Priority: 'P0',
            Tags: ['Database', 'API'],
            Status: 'In progress',
            'Due Date': {
              start: '2026-12-20T09:00:00Z',
              end: '2026-12-22T17:00:00Z',
              include_time: true,
              timezone: 'Asia/Ho_Chi_Minh',
              reminder: { unit: 'hour', value: 2 },
            },
            Assignee: [assigneeId],
            Files: [
              { name: 'architecture.pdf', kind: 'external', url: 'https://example.com/arch.pdf' },
            ],
            Verified: 'true',
            'Spec URL': 'https://yesson.dev/specs/ms-03',
            'Contact Email': 'ENG@YESSON.DEV',
            Phone: '+84 28 3822 1234',
            Office: { name: 'HCMC HQ', latitude: 10.7769, longitude: 106.7009 },
          },
        },
      });
      expect(rowRes.statusCode).toBe(201);
      const row = DatabaseRowSchema.parse(rowRes.json());
      expect(row.type).toBe('row');
      expect(row.title).toBe('Build Schema Engine');

      const propId = (name: string) => collection.properties.find((p) => p.name === name)!.id;
      expect(row.properties[propId('Name')]).toBe('Build Schema Engine');
      expect(row.properties[propId('Estimate')]).toBe(42.5);
      expect(row.properties[propId('Priority')]).toBe('p0');
      expect(row.properties[propId('Tags')]).toEqual(['t-db', 't-api']);
      expect(row.properties[propId('Status')]).toBe(statusConfig.options[1]!.id);
      expect(row.properties[propId('Verified')]).toBe(true);
      expect(row.properties[propId('Contact Email')]).toBe('eng@yesson.dev');
      expect(row.properties[propId('Task ID')]).toEqual({ prefix: 'ENG', number: 1 });
      expect(row.properties[propId('Created By')]).toEqual({ id: actorId, kind: 'user' });
      expect(row.properties[propId('Edited By')]).toEqual({ id: actorId, kind: 'user' });
      expect(typeof row.properties[propId('Created Time')]).toBe('string');

      // Verify the row is a real `block` with a real `yjs_doc` body
      const yjsDocRow = await db
        .selectFrom('yjs_doc')
        .select(['block_id', 'state_vector_version'])
        .where('block_id', '=', row.id)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();
      expect(yjsDocRow).toBeDefined();
      expect(yjsDocRow?.block_id).toBe(row.id);
    });

    it('renames properties without rewriting existing rows and safely migrates values on type conversion', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Migration Safety DB',
          properties: [
            { name: 'Raw Score', type: 'text' },
            { name: 'Category Text', type: 'text' },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(createRes.json());
      const rawScoreProp = col.properties.find((p) => p.name === 'Raw Score')!;
      const catProp = col.properties.find((p) => p.name === 'Category Text')!;
      const titleProp = col.properties.find((p) => p.is_primary)!;

      const r1 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${col.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Row 1',
              properties: { [rawScoreProp.id]: '1,500.25', [catProp.id]: 'Backend' },
            },
          })
        ).json(),
      );
      const r2 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${col.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Row 2',
              properties: { [rawScoreProp.id]: 'not-numeric', [catProp.id]: 'Frontend' },
            },
          })
        ).json(),
      );

      const beforeRenameRow = await db
        .selectFrom('block')
        .select(['updated_at', 'properties'])
        .where('id', '=', r1.id)
        .executeTakeFirstOrThrow();

      // Rename Raw Score -> Story Points (MUST NOT touch block rows!)
      const renameRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${col.id}/properties/${rawScoreProp.id}`,
        payload: {
          workspace_id: workspaceId,
          name: 'Story Points',
        },
      });
      expect(renameRes.statusCode).toBe(200);
      const renamed = PropertyDefSchema.parse(renameRes.json());
      expect(renamed.id).toBe(rawScoreProp.id);
      expect(renamed.name).toBe('Story Points');

      const afterRenameRow = await db
        .selectFrom('block')
        .select(['updated_at', 'properties'])
        .where('id', '=', r1.id)
        .executeTakeFirstOrThrow();
      expect(afterRenameRow.updated_at.toISOString()).toBe(
        beforeRenameRow.updated_at.toISOString(),
      );
      expect(afterRenameRow.properties[rawScoreProp.id]).toBe('1,500.25');

      // Convert Story Points: text -> number
      const convNumRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties/${rawScoreProp.id}/change-type`,
        payload: {
          workspace_id: workspaceId,
          type: 'number',
          config: { format: 'number_with_commas' },
        },
      });
      expect(convNumRes.statusCode).toBe(200);
      const convNum = ChangePropertyTypeResponseSchema.parse(convNumRes.json());
      expect(convNum.migrated_rows).toBe(2);
      expect(convNum.property.type).toBe('number');

      const rowsAfterNum = DatabaseRowListResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${col.id}/rows?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      const updatedR1 = rowsAfterNum.results.find((r) => r.id === r1.id)!;
      const updatedR2 = rowsAfterNum.results.find((r) => r.id === r2.id)!;
      expect(updatedR1.properties[rawScoreProp.id]).toBe(1500.25);
      expect(updatedR2.properties[rawScoreProp.id]).toBeNull();

      // Convert Category Text: text -> select (auto-creates options)
      const convSelRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties/${catProp.id}/change-type`,
        payload: {
          workspace_id: workspaceId,
          type: 'select',
        },
      });
      expect(convSelRes.statusCode).toBe(200);
      const convSel = ChangePropertyTypeResponseSchema.parse(convSelRes.json());
      const options = convSel.property.config['options'] as Array<{ id: string; name: string }>;
      expect(options.map((o) => o.name).sort()).toEqual(['Backend', 'Frontend']);

      // Primary title property cannot change type or be deleted
      const badChangeRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties/${titleProp.id}/change-type`,
        payload: { workspace_id: workspaceId, type: 'text' },
      });
      expect(badChangeRes.statusCode).toBe(400);

      const badDeleteRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${col.id}/properties/${titleProp.id}?workspace_id=${workspaceId}`,
      });
      expect(badDeleteRes.statusCode).toBe(400);
    });

    it('allocates strictly unique, contiguous atomic Unique IDs under 25-way concurrency', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Concurrent Issues',
          properties: [{ name: 'Issue ID', type: 'unique_id', config: { prefix: 'YES' } }],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(createRes.json());
      const uidPropId = col.properties.find((p) => p.type === 'unique_id')!.id;

      const concurrency = 25;
      const responses = await Promise.all(
        Array.from({ length: concurrency }, (_, i) =>
          app.inject({
            method: 'POST',
            url: `/api/databases/${col.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: `Concurrent Issue #${i + 1}`,
            },
          }),
        ),
      );

      const numbers: number[] = [];
      for (const res of responses) {
        expect(res.statusCode, res.body).toBe(201);
        const row = DatabaseRowSchema.parse(res.json());
        const uid = row.properties[uidPropId] as { prefix: string | null; number: number };
        expect(uid.prefix).toBe('YES');
        numbers.push(uid.number);
      }

      numbers.sort((a, b) => a - b);
      expect(numbers).toEqual(Array.from({ length: concurrency }, (_, i) => i + 1));
    });

    it('supports View CRUD, protects last remaining view, and enforces database lock on schema while allowing row edits', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Views & Lock DB',
        },
      });
      expect(createRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(createRes.json());
      const defaultViewId = col.views[0]!.id;

      // Cannot delete the last remaining view
      const delLastRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${col.id}/views/${defaultViewId}?workspace_id=${workspaceId}`,
      });
      expect(delLastRes.statusCode).toBe(400);

      // Create Board view and update it
      const boardRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/views`,
        payload: {
          workspace_id: workspaceId,
          name: 'Kanban Board',
          type: 'board',
          view_settings: { card_size: 'medium' },
        },
      });
      expect(boardRes.statusCode).toBe(201);
      const boardView = CollectionViewSchema.parse(boardRes.json());
      expect(boardView.type).toBe('board');

      const patchViewRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${col.id}/views/${boardView.id}`,
        payload: {
          workspace_id: workspaceId,
          name: 'Active Board',
          sorts: [{ property_id: col.properties[0]!.id, direction: 'asc' }],
        },
      });
      expect(patchViewRes.statusCode).toBe(200);
      expect(CollectionViewSchema.parse(patchViewRes.json()).name).toBe('Active Board');

      // Now deleting default view succeeds because 2 views exist
      const delFirstRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${col.id}/views/${defaultViewId}?workspace_id=${workspaceId}`,
      });
      expect(delFirstRes.statusCode).toBe(200);

      // Lock database: schema/view mutations return 423, row creation/editing still succeeds
      const lockRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${col.id}`,
        payload: { workspace_id: workspaceId, is_locked: true },
      });
      expect(lockRes.statusCode).toBe(200);

      const blockedAddProp = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties`,
        payload: { workspace_id: workspaceId, name: 'Blocked Col', type: 'text' },
      });
      expect(blockedAddProp.statusCode).toBe(423);

      const allowedRow = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: { workspace_id: workspaceId, title: 'Editable While Schema Locked' },
      });
      expect(allowedRow.statusCode).toBe(201);
    });
  },
);
