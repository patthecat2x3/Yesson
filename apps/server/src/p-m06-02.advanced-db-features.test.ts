import {
  CollectionDetailSchema,
  CollectionSchema,
  CollectionTemplateSchema,
  DatabaseRowSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import {
  RecurringTemplateScheduler,
  buildCronExpression,
  computeNextRunAt,
} from './modules/databases/recurring-templates.js';
import { DatabasesService } from './modules/databases/service.js';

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
  'P-M06-02 Sub-Items, Dependencies, Recurring Templates, Page Layouts & DB Lock (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    let databasesService: DatabasesService;
    const workspaceId = createUuidV7();
    let collectionId = '';
    let datePropId = '';
    let statusPropId = '';
    let notesPropId = '';
    let pointsPropId = '';
    let tagPropId = '';

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `m0602-ws-${workspaceId.slice(-8)}`,
          name: 'MS-06 Part 2 Advanced DB Test Workspace',
        })
        .execute();

      databasesService = new DatabasesService(db);
      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          nodeEnv: 'test',
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
      });

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Project Roadmap',
          properties: [
            { name: 'Timeline', type: 'date' },
            { name: 'Status', type: 'status' },
            { name: 'Notes', type: 'text' },
            { name: 'Points', type: 'number' },
            { name: 'Category', type: 'text' },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const created = CollectionDetailSchema.parse(createRes.json());
      collectionId = created.id;
      datePropId = created.properties.find((p) => p.name === 'Timeline')!.id;
      statusPropId = created.properties.find((p) => p.name === 'Status')!.id;
      notesPropId = created.properties.find((p) => p.name === 'Notes')!.id;
      pointsPropId = created.properties.find((p) => p.name === 'Points')!.id;
      tagPropId = created.properties.find((p) => p.name === 'Category')!.id;
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('1-click enables Sub-Items (paired Parent/Sub-item self-relation) and syncs nested parent-child links', async () => {
      const enableRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/sub-items`,
        payload: { workspace_id: workspaceId, enabled: true },
      });
      expect(enableRes.statusCode).toBe(200);
      const detail = CollectionDetailSchema.parse(enableRes.json());
      expect(detail.sub_items_config?.enabled).toBe(true);

      const parentPropId = detail.sub_items_config!.parent_property_id;
      const subItemPropId = detail.sub_items_config!.sub_item_property_id;
      const parentProp = detail.properties.find((p) => p.id === parentPropId);
      const subItemProp = detail.properties.find((p) => p.id === subItemPropId);
      expect(parentProp?.name).toBe('Parent item');
      expect(subItemProp?.name).toBe('Sub-item');

      // Create parent & child rows
      const parentRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/rows`,
        payload: { workspace_id: workspaceId, title: 'Epic: Launch v1' },
      });
      expect(parentRowRes.statusCode).toBe(201);
      const parentRow = DatabaseRowSchema.parse(parentRowRes.json());

      const childRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Task: Write launch blog',
          properties: { [parentPropId]: [parentRow.id] },
        },
      });
      expect(childRowRes.statusCode).toBe(201);
      const childRow = DatabaseRowSchema.parse(childRowRes.json());
      expect(childRow.properties[parentPropId]).toEqual([parentRow.id]);

      // Verify reverse 2-way Sub-item property on parent was automatically populated
      const refreshedParentRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}/rows/${parentRow.id}?workspace_id=${workspaceId}`,
      });
      expect(refreshedParentRes.statusCode).toBe(200);
      const refreshedParent = DatabaseRowSchema.parse(refreshedParentRes.json());
      expect(refreshedParent.properties[subItemPropId]).toEqual([childRow.id]);
    });

    it('1-click enables Dependencies and enforces all 3 Notion auto-shift modes transitively', async () => {
      const depRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/dependencies`,
        payload: {
          workspace_id: workspaceId,
          enabled: true,
          date_property_id: datePropId,
          shift_mode: 'shift_only_when_overlapping',
        },
      });
      expect(depRes.statusCode).toBe(200);
      const detail = CollectionDetailSchema.parse(depRes.json());
      expect(detail.dependencies_config?.enabled).toBe(true);
      expect(detail.dependencies_config?.shift_mode).toBe('shift_only_when_overlapping');

      const blockingPropId = detail.dependencies_config!.blocking_property_id;
      const blockedByPropId = detail.dependencies_config!.blocked_by_property_id;

      // Create 3 rows: A (Dec 1..5), B (Dec 8..10), C (Dec 12..14)
      const createRow = async (title: string, start: string, end: string) => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/databases/${collectionId}/rows`,
          payload: {
            workspace_id: workspaceId,
            title,
            properties: { [datePropId]: { start, end } },
          },
        });
        expect(res.statusCode).toBe(201);
        return DatabaseRowSchema.parse(res.json());
      };

      const rowA = await createRow('Dep A', '2026-12-01', '2026-12-05');
      const rowB = await createRow('Dep B', '2026-12-08', '2026-12-10');
      const rowC = await createRow('Dep C', '2026-12-12', '2026-12-14');

      // Link A -> blocks B, B -> blocks C
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowA.id}`,
        payload: { workspace_id: workspaceId, properties: { [blockingPropId]: [rowB.id] } },
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowB.id}`,
        payload: { workspace_id: workspaceId, properties: { [blockingPropId]: [rowC.id] } },
      });

      const getDate = async (rowId: string) => {
        const r = await app.inject({
          method: 'GET',
          url: `/api/databases/${collectionId}/rows/${rowId}?workspace_id=${workspaceId}`,
        });
        const parsed = DatabaseRowSchema.parse(r.json());
        return parsed.properties[datePropId] as { start: string; end: string | null };
      };

      // Verify reverse Blocked by synced on B
      const rowBCheck = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}/rows/${rowB.id}?workspace_id=${workspaceId}`,
      });
      expect(DatabaseRowSchema.parse(rowBCheck.json()).properties[blockedByPropId]).toEqual([
        rowA.id,
      ]);

      // Mode 1A: shift_only_when_overlapping — moving A to Dec 1..6 does NOT overlap B (Dec 8)
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowA.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [datePropId]: { start: '2026-12-01', end: '2026-12-06' } },
        },
      });
      expect(await getDate(rowB.id)).toMatchObject({ start: '2026-12-08', end: '2026-12-10' });

      // Mode 1B: shift_only_when_overlapping — moving A to Dec 1..9 overlaps B (Dec 8),
      // so B shifts to Dec 10..12 (preserving 2-day duration), which overlaps C (Dec 12),
      // cascading C to Dec 13..15!
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowA.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [datePropId]: { start: '2026-12-01', end: '2026-12-09' } },
        },
      });
      expect(await getDate(rowB.id)).toMatchObject({ start: '2026-12-10', end: '2026-12-12' });
      expect(await getDate(rowC.id)).toMatchObject({ start: '2026-12-13', end: '2026-12-15' });

      // Mode 2: shift_and_maintain_time — moving A forward by +3 days shifts B & C by +3 days
      const mode2Res = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/dependencies`,
        payload: { workspace_id: workspaceId, shift_mode: 'shift_and_maintain_time' },
      });
      expect(mode2Res.statusCode).toBe(200);

      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowA.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [datePropId]: { start: '2026-12-04', end: '2026-12-12' } },
        },
      });
      expect(await getDate(rowB.id)).toMatchObject({ start: '2026-12-13', end: '2026-12-15' });
      expect(await getDate(rowC.id)).toMatchObject({ start: '2026-12-16', end: '2026-12-18' });

      // Mode 3: do_not_shift — moving A leaves B & C untouched
      const mode3Res = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/dependencies`,
        payload: { workspace_id: workspaceId, shift_mode: 'do_not_shift' },
      });
      expect(mode3Res.statusCode).toBe(200);

      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${rowA.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [datePropId]: { start: '2026-12-20', end: '2026-12-25' } },
        },
      });
      expect(await getDate(rowB.id)).toMatchObject({ start: '2026-12-13', end: '2026-12-15' });
      expect(await getDate(rowC.id)).toMatchObject({ start: '2026-12-16', end: '2026-12-18' });
    }, 15_000);

    it('schedules Recurring Database Templates across timezones with mock clock and stamps @Today / @Now cleanly', async () => {
      // Create a template containing @Today and @Now in title, properties, and Yjs body
      const createTmplRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/templates`,
        payload: {
          workspace_id: workspaceId,
          name: 'Daily Standup @Today (@Now)',
          default_properties: {
            [datePropId]: '@Today',
            [notesPropId]: 'Prepared on @Today at @Now',
          },
        },
      });
      expect(createTmplRes.statusCode).toBe(201);
      const tmpl = CollectionTemplateSchema.parse(createTmplRes.json());

      // Seed Yjs body on template with @Today / @Now text
      const ydoc = new Y.Doc();
      const frag = ydoc.getXmlFragment('default');
      const para = new Y.XmlElement('paragraph');
      const txt = new Y.XmlText('Agenda for @Today — stamped at @Now');
      para.insert(0, [txt]);
      frag.insert(0, [para]);
      const snapshot = Buffer.from(Y.encodeStateAsUpdate(ydoc));
      ydoc.destroy();
      await db
        .updateTable('yjs_doc')
        .set({ snapshot })
        .where('block_id', '=', tmpl.block_id)
        .execute();

      // Configure Daily 09:00 Asia/Ho_Chi_Minh (UTC+7 => 02:00 UTC) starting 2026-12-19
      const mockNow = new Date('2026-12-18T10:00:00.000Z');
      const scheduled = await databasesService.updateTemplateRecurrence(
        collectionId,
        tmpl.id,
        {
          workspace_id: workspaceId,
          recurrence: {
            enabled: true,
            frequency: 'daily',
            interval: 1,
            time_of_day: '09:00',
            timezone: 'Asia/Ho_Chi_Minh',
            starts_at: '2026-12-19',
          },
        },
        mockNow,
      );
      expect(scheduled.recurrence?.cron_expression).toBe('0 9 * * *');
      expect(scheduled.recurrence?.next_run_at).toBe('2026-12-19T02:00:00.000Z');

      let currentTime = new Date('2026-12-19T01:59:00.000Z');
      const scheduler = new RecurringTemplateScheduler(db, databasesService, {
        clock: () => currentTime,
      });

      // Before due time: 0 rows instantiated
      expect(await scheduler.processDueTemplates()).toHaveLength(0);

      // Advance mock clock to 09:00 Asia/Ho_Chi_Minh (02:00 UTC)
      currentTime = new Date('2026-12-19T02:00:00.000Z');
      const createdRows = await scheduler.processDueTemplates();
      expect(createdRows).toHaveLength(1);

      const created = createdRows[0]!;
      expect(created.title).toBe('Daily Standup 2026-12-19 (2026-12-19 09:00)');
      expect(created.properties[datePropId]).toMatchObject({
        start: '2026-12-19',
        timezone: 'Asia/Ho_Chi_Minh',
      });
      expect(created.properties[notesPropId]).toBe('Prepared on 2026-12-19 at 2026-12-19 09:00');

      // Verify cloned Yjs body was cleanly stamped with @Today and @Now
      const rowYjs = await db
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', created.id)
        .executeTakeFirstOrThrow();
      const verifyDoc = new Y.Doc();
      Y.applyUpdate(verifyDoc, new Uint8Array(rowYjs.snapshot));
      const bodyText = verifyDoc.getXmlFragment('default').toString();
      verifyDoc.destroy();
      expect(bodyText).toContain('Agenda for 2026-12-19 — stamped at 2026-12-19 09:00');

      // Idempotency: re-running at same timestamp produces 0 duplicate rows
      expect(await scheduler.processDueTemplates()).toHaveLength(0);

      // Verify next_run_at rolled forward to Dec 20 02:00 UTC
      const updatedTmpl = await db
        .selectFrom('collection_template')
        .select(['next_run_at'])
        .where('id', '=', tmpl.id)
        .executeTakeFirstOrThrow();
      expect(updatedTmpl.next_run_at?.toISOString()).toBe('2026-12-20T02:00:00.000Z');

      // Verify Weekly, Monthly, Yearly cron & next-run calculations
      const weeklyRec = {
        enabled: true,
        frequency: 'weekly' as const,
        interval: 1,
        time_of_day: '08:30',
        timezone: 'UTC',
        days_of_week: [1, 3, 5],
      };
      expect(buildCronExpression(weeklyRec)).toBe('30 8 * * 1,3,5');
      expect(computeNextRunAt(weeklyRec, new Date('2026-12-21T08:00:00.000Z'))?.toISOString()).toBe(
        '2026-12-21T08:30:00.000Z',
      );

      const monthlyRec = {
        enabled: true,
        frequency: 'monthly' as const,
        interval: 1,
        time_of_day: '10:00',
        timezone: 'UTC',
        day_of_month: 15,
      };
      expect(buildCronExpression(monthlyRec)).toBe('0 10 15 * *');
      expect(
        computeNextRunAt(monthlyRec, new Date('2026-12-16T00:00:00.000Z'))?.toISOString(),
      ).toBe('2027-01-15T10:00:00.000Z');

      const yearlyRec = {
        enabled: true,
        frequency: 'yearly' as const,
        interval: 1,
        time_of_day: '00:00',
        timezone: 'UTC',
        month_of_year: 1,
        day_of_month: 1,
      };
      expect(buildCronExpression(yearlyRec)).toBe('0 0 1 1 *');
      expect(computeNextRunAt(yearlyRec, new Date('2026-12-18T12:00:00.000Z'))?.toISOString()).toBe(
        '2027-01-01T00:00:00.000Z',
      );
    });

    it('persists Customizable Page Layouts (max 4 pinned properties, sections/tabs, side-panel modules)', async () => {
      // Reject > 4 pinned properties
      const invalidRes = await app.inject({
        method: 'PUT',
        url: `/api/databases/${collectionId}/page-layout`,
        payload: {
          workspace_id: workspaceId,
          page_layout: {
            pinned_property_ids: [datePropId, statusPropId, notesPropId, pointsPropId, tagPropId],
            sections: [],
            use_tabs: false,
            side_panel_modules: [],
          },
        },
      });
      expect(invalidRes.statusCode).toBe(400);

      // Persist valid layout with 3 pinned properties, 2 tabbed sections, and side-panel modules
      const saveRes = await app.inject({
        method: 'PUT',
        url: `/api/databases/${collectionId}/page-layout`,
        payload: {
          workspace_id: workspaceId,
          page_layout: {
            pinned_property_ids: [statusPropId, datePropId, pointsPropId],
            sections: [
              {
                id: 'sec-1',
                title: 'Overview',
                property_ids: [notesPropId],
                collapsed_by_default: false,
              },
              {
                id: 'sec-2',
                title: 'Metadata',
                property_ids: [tagPropId],
                collapsed_by_default: true,
              },
            ],
            use_tabs: true,
            side_panel_modules: [
              { id: 'mod-bl', type: 'backlinks', title: 'Backlinks', enabled: true },
              { id: 'mod-cm', type: 'comments', title: 'Comments', enabled: true },
            ],
          },
        },
      });
      expect(saveRes.statusCode).toBe(200);
      const updatedCol = CollectionSchema.parse(saveRes.json());
      expect(updatedCol.page_layout?.pinned_property_ids).toEqual([
        statusPropId,
        datePropId,
        pointsPropId,
      ]);
      expect(updatedCol.page_layout?.use_tabs).toBe(true);
      expect(updatedCol.page_layout?.sections).toHaveLength(2);
      expect(updatedCol.page_layout?.side_panel_modules).toHaveLength(2);

      // Re-fetch collection detail and confirm persistence
      const getRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}?workspace_id=${workspaceId}`,
      });
      const detail = CollectionDetailSchema.parse(getRes.json());
      expect(detail.page_layout?.use_tabs).toBe(true);
      expect(detail.page_layout?.pinned_property_ids).toHaveLength(3);
    });

    it('enforces Database Lock (423 on schema/view/layout/sub-items/dependencies edits while allowing row edits)', async () => {
      // Lock the database
      const lockRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}`,
        payload: { workspace_id: workspaceId, is_locked: true },
      });
      expect(lockRes.statusCode).toBe(200);
      expect(CollectionSchema.parse(lockRes.json()).is_locked).toBe(true);

      // Schema & view & layout & sub-items & dependencies mutations MUST be rejected with 423
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${collectionId}/properties`,
            payload: { workspace_id: workspaceId, name: 'Blocked Prop', type: 'text' },
          })
        ).statusCode,
      ).toBe(423);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${collectionId}/views`,
            payload: { workspace_id: workspaceId, name: 'Blocked View', type: 'board' },
          })
        ).statusCode,
      ).toBe(423);

      expect(
        (
          await app.inject({
            method: 'PUT',
            url: `/api/databases/${collectionId}/page-layout`,
            payload: {
              workspace_id: workspaceId,
              page_layout: {
                pinned_property_ids: [],
                sections: [],
                use_tabs: false,
                side_panel_modules: [],
              },
            },
          })
        ).statusCode,
      ).toBe(423);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${collectionId}/sub-items`,
            payload: { workspace_id: workspaceId, enabled: false },
          })
        ).statusCode,
      ).toBe(423);

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/databases/${collectionId}/dependencies`,
            payload: { workspace_id: workspaceId, shift_mode: 'do_not_shift' },
          })
        ).statusCode,
      ).toBe(423);

      // Row creation, editing, and deletion MUST STILL SUCCEED while database is locked!
      const createRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Row created while DB locked',
          properties: { [notesPropId]: 'Allowed!' },
        },
      });
      expect(createRowRes.statusCode).toBe(201);
      const lockedDbRow = DatabaseRowSchema.parse(createRowRes.json());

      const editRowRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${lockedDbRow.id}`,
        payload: {
          workspace_id: workspaceId,
          title: 'Row edited while DB locked',
          properties: { [notesPropId]: 'Still editable!' },
        },
      });
      expect(editRowRes.statusCode).toBe(200);
      expect(DatabaseRowSchema.parse(editRowRes.json()).title).toBe('Row edited while DB locked');

      const deleteRowRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${collectionId}/rows/${lockedDbRow.id}?workspace_id=${workspaceId}`,
      });
      expect(deleteRowRes.statusCode).toBe(200);

      // Unlock database and confirm schema edits work again
      const unlockRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}`,
        payload: { workspace_id: workspaceId, is_locked: false },
      });
      expect(unlockRes.statusCode).toBe(200);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${collectionId}/properties`,
            payload: { workspace_id: workspaceId, name: 'Unlocked Prop', type: 'text' },
          })
        ).statusCode,
      ).toBe(201);
    });
  },
);
