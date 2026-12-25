import {
  BlockSchema,
  InboxNotificationListResponseSchema,
  InboxNotificationSchema,
  ProcessDueRemindersResponseSchema,
  ReminderListResponseSchema,
  ReminderSchema,
  SearchResponseSchema,
  WorkspaceSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import type { SearchAdapter } from './modules/search/adapter.js';

const TEST_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M02-02: Postgres Search (FTS + pg_trgm + unaccent), Reminders Scheduler & Inbox', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let workspaceId: string;
  const aliceId = createUuidV7();
  const bobId = createUuidV7();
  const teamspaceEngId = createUuidV7();
  const teamspaceDesignId = createUuidV7();

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDatabase(TEST_DATABASE_URL);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: TEST_DATABASE_URL,
        storageDriver: 'local-fs',
      },
    });

    const slug = `test-m02-02-${createUuidV7().slice(0, 8)}`;
    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: { slug, name: 'P-M02-02 Search & Inbox Workspace' },
    });
    expect(wsRes.statusCode).toBe(201);
    workspaceId = WorkspaceSchema.parse(wsRes.json()).id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    await app.close();
    await db.destroy();
  });

  it('supports diacritic-aware (unaccent) and Unicode-safe search over block titles and block_projection text', async () => {
    const createPage = async (
      title: string,
      actorId: string,
      parentId: string | null = null,
      teamspaceId: string | null = null,
    ) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        payload: {
          workspace_id: workspaceId,
          title,
          parent_id: parentId,
          teamspace_id: teamspaceId,
          actor_id: actorId,
        },
      });
      expect(res.statusCode).toBe(201);
      return BlockSchema.parse(res.json());
    };

    const cafePage = await createPage('Café Résumé Notes', aliceId, null, teamspaceDesignId);
    const vnPage = await createPage('Kế hoạch Tiếng Việt', bobId, cafePage.id, teamspaceEngId);
    const bodyOnlyPage = await createPage('Plain Spec', aliceId, null, teamspaceEngId);
    const tokyoPage = await createPage('東京都 Engineering Guide', bobId, null, teamspaceEngId);

    // Populate block_projection rows (position > 0 = body content)
    await db
      .insertInto('block_projection')
      .values([
        {
          workspace_id: workspaceId,
          page_block_id: cafePage.id,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 1,
          plain_text: 'Espresso brewing notes and résumé review checklist.',
        },
        {
          workspace_id: workspaceId,
          page_block_id: bodyOnlyPage.id,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 1,
          plain_text: 'Hidden body reference to Café Crème Brûlée inside body text.',
        },
        {
          workspace_id: workspaceId,
          page_block_id: vnPage.id,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 1,
          plain_text: 'Tài liệu thiết kế hệ thống tìm kiếm không dấu.',
        },
      ])
      .execute();

    // 1. Diacritic-insensitive query "cafe" matches both Café title and Café body
    const cafeRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: 'cafe',
      },
    });
    expect(cafeRes.statusCode).toBe(200);
    const cafeData = SearchResponseSchema.parse(cafeRes.json());
    expect(cafeData.engine).toBe('postgres');
    const cafeIds = cafeData.items.map((i) => i.page_id);
    expect(cafeIds).toContain(cafePage.id);
    expect(cafeIds).toContain(bodyOnlyPage.id);
    // Title match ranks ahead of body-only match
    expect(cafeData.items[0]?.page_id).toBe(cafePage.id);
    expect(cafeData.items[0]?.match_source).toBe('title');

    // 2. Title-only filter excludes body-only matches
    const titleOnlyRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: 'cafe',
        title_only: true,
      },
    });
    const titleOnlyData = SearchResponseSchema.parse(titleOnlyRes.json());
    expect(titleOnlyData.items.map((i) => i.page_id)).toEqual([cafePage.id]);

    // 3. Vietnamese diacritic-insensitive search ("tieng viet" matches "Kế hoạch Tiếng Việt")
    const vnRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: 'tieng viet',
      },
    });
    const vnData = SearchResponseSchema.parse(vnRes.json());
    expect(vnData.items.map((i) => i.page_id)).toContain(vnPage.id);
    expect(vnData.items.find((i) => i.page_id === vnPage.id)?.breadcrumb_titles).toEqual([
      'Café Résumé Notes',
    ]);

    // 4. Unicode / CJK safety ("東京" matches "東京都 Engineering Guide")
    const cjkRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: '東京',
      },
    });
    const cjkData = SearchResponseSchema.parse(cjkRes.json());
    expect(cjkData.items.map((i) => i.page_id)).toContain(tokyoPage.id);

    // 5. Filter: created_by
    const byBobRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: '',
        created_by: bobId,
      },
    });
    const byBobData = SearchResponseSchema.parse(byBobRes.json());
    expect(byBobData.items.every((i) => i.created_by === bobId)).toBe(true);
    expect(byBobData.items.map((i) => i.page_id)).toContain(vnPage.id);
    expect(byBobData.items.map((i) => i.page_id)).not.toContain(cafePage.id);

    // 6. Filter: in_page_id (subtree scope)
    const inCafeRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: '',
        in_page_id: cafePage.id,
      },
    });
    const inCafeIds = SearchResponseSchema.parse(inCafeRes.json()).items.map((i) => i.page_id);
    expect(inCafeIds).toContain(cafePage.id);
    expect(inCafeIds).toContain(vnPage.id);
    expect(inCafeIds).not.toContain(tokyoPage.id);

    // 7. Filter: teamspace_id
    const inDesignRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: '',
        teamspace_id: teamspaceDesignId,
      },
    });
    expect(SearchResponseSchema.parse(inDesignRes.json()).items.map((i) => i.page_id)).toEqual([
      cafePage.id,
    ]);

    // 8. Filter: date range + sort (edited_asc vs edited_desc)
    await sql`
      UPDATE block SET updated_at = '2026-01-01T00:00:00Z'::timestamptz, created_at = '2026-01-01T00:00:00Z'::timestamptz
      WHERE id = ${bodyOnlyPage.id}::uuid
    `.execute(db);

    const dateFilteredRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: workspaceId,
        query: '',
        date_from: '2026-06-01T00:00:00.000Z',
        sort: 'created_asc',
      },
    });
    const dateFilteredIds = SearchResponseSchema.parse(dateFilteredRes.json()).items.map(
      (i) => i.page_id,
    );
    expect(dateFilteredIds).not.toContain(bodyOnlyPage.id);
    expect(dateFilteredIds).toContain(cafePage.id);
  });

  it('supports swapping the SearchAdapter implementation cleanly without changing routes', async () => {
    const stubAdapter: SearchAdapter = {
      engine: 'custom-stub',
      async search(input) {
        return {
          items: [],
          total: 0,
          query: input.query,
          engine: 'custom-stub',
        };
      },
    };

    const customApp = await buildServer({
      config: { nodeEnv: 'test', databaseUrl: '' },
      searchAdapter: stubAdapter,
    });

    const res = await customApp.inject({
      method: 'POST',
      url: '/internal/search',
      payload: { workspace_id: workspaceId, query: 'hello' },
    });
    expect(res.statusCode).toBe(200);
    const parsed = SearchResponseSchema.parse(res.json());
    expect(parsed.engine).toBe('custom-stub');
    expect(parsed.query).toBe('hello');
    await customApp.close();
  });

  it('delivers due reminders to Inbox idempotently and supports Unread/All/Archived filters + read/unread toggles', async () => {
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        title: 'Release Checklist',
      },
    });
    const page = BlockSchema.parse(pageRes.json());
    const targetBlockUuid = createUuidV7();

    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();

    // Schedule one due reminder and one future reminder
    const dueRes = await app.inject({
      method: 'POST',
      url: '/internal/reminders',
      payload: {
        workspace_id: workspaceId,
        user_id: 'user-khoi',
        page_id: page.id,
        block_uuid: targetBlockUuid,
        title: 'Ship MS-02 Part 2',
        remind_at: pastIso,
      },
    });
    expect(dueRes.statusCode).toBe(201);
    const dueReminder = ReminderSchema.parse(dueRes.json());

    const futureRes = await app.inject({
      method: 'POST',
      url: '/internal/reminders',
      payload: {
        workspace_id: workspaceId,
        user_id: 'user-khoi',
        page_id: page.id,
        title: 'Future review',
        remind_at: futureIso,
      },
    });
    expect(futureRes.statusCode).toBe(201);
    const futureReminder = ReminderSchema.parse(futureRes.json());

    // Process due reminders -> delivers ONLY the due reminder
    const proc1 = await app.inject({
      method: 'POST',
      url: '/internal/reminders/process-due',
      payload: { workspace_id: workspaceId },
    });
    expect(proc1.statusCode).toBe(200);
    const proc1Data = ProcessDueRemindersResponseSchema.parse(proc1.json());
    expect(proc1Data.delivered_count).toBe(1);
    const deliveredNotif = proc1Data.notifications[0]!;
    expect(deliveredNotif.kind).toBe('reminder');
    expect(deliveredNotif.page_id).toBe(page.id);
    expect(deliveredNotif.block_uuid).toBe(targetBlockUuid);
    expect(deliveredNotif.reminder_id).toBe(dueReminder.id);
    expect(deliveredNotif.is_read).toBe(false);

    // Running process-due again is idempotent (0 duplicates)
    const proc2 = await app.inject({
      method: 'POST',
      url: '/internal/reminders/process-due',
      payload: { workspace_id: workspaceId },
    });
    expect(ProcessDueRemindersResponseSchema.parse(proc2.json()).delivered_count).toBe(0);

    // Future reminder remains scheduled
    const scheduledList = await app.inject({
      method: 'GET',
      url: `/internal/reminders?workspace_id=${workspaceId}&user_id=user-khoi&status=scheduled`,
    });
    const scheduledItems = ReminderListResponseSchema.parse(scheduledList.json()).items;
    expect(scheduledItems.map((r) => r.id)).toEqual([futureReminder.id]);

    // Inbox: Unread filter contains delivered notification
    const unreadRes = await app.inject({
      method: 'GET',
      url: `/internal/inbox?workspace_id=${workspaceId}&user_id=user-khoi&filter=unread`,
    });
    const unreadData = InboxNotificationListResponseSchema.parse(unreadRes.json());
    expect(unreadData.unread_count).toBe(1);
    expect(unreadData.items.map((n) => n.id)).toContain(deliveredNotif.id);

    // Mark read -> disappears from Unread, remains in All
    const markReadRes = await app.inject({
      method: 'PATCH',
      url: `/internal/inbox/${deliveredNotif.id}`,
      payload: { workspace_id: workspaceId, is_read: true },
    });
    expect(InboxNotificationSchema.parse(markReadRes.json()).is_read).toBe(true);

    const unreadAfterRead = InboxNotificationListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/inbox?workspace_id=${workspaceId}&user_id=user-khoi&filter=unread`,
        })
      ).json(),
    );
    expect(unreadAfterRead.unread_count).toBe(0);
    expect(unreadAfterRead.items).toHaveLength(0);

    const allAfterRead = InboxNotificationListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/inbox?workspace_id=${workspaceId}&user_id=user-khoi&filter=all`,
        })
      ).json(),
    );
    expect(allAfterRead.items.map((n) => n.id)).toContain(deliveredNotif.id);

    // Archive -> appears in Archived, hidden from All
    await app.inject({
      method: 'PATCH',
      url: `/internal/inbox/${deliveredNotif.id}`,
      payload: { workspace_id: workspaceId, is_archived: true },
    });

    const archivedList = InboxNotificationListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/inbox?workspace_id=${workspaceId}&user_id=user-khoi&filter=archived`,
        })
      ).json(),
    );
    expect(archivedList.items.map((n) => n.id)).toContain(deliveredNotif.id);
  });
});
