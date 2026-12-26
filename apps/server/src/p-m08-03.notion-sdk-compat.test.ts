import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  APIResponseError,
  Client,
  isFullBlock,
  isFullDatabase,
  isFullPage,
} from '@notionhq/client';
import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M08-03 — @notionhq/client Drop-In Compatibility Suite (TC-M08) & OpenAPI /docs/api', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let baseUrl: string;

  let workspaceId: string;
  let ownerUserId: string;
  let rootPageId: string;
  let secretUnconnectedPageId: string;
  let botToken: string;
  let botUserId: string;
  let notion: Client;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    workspaceId = createUuidV7();
    ownerUserId = createUuidV7();
    const runTag = crypto.randomBytes(6).toString('hex');
    const now = new Date();

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `ms08-p3-${runTag}`,
        name: 'MS-08 Part 3 Notion SDK Workspace',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('user')
      .values({
        id: ownerUserId,
        email: `owner-p3-${runTag}@yesson.test`,
        email_verified: true,
        name: 'SDK Compatibility Owner',
        avatar_url: null,
        is_bot: false,
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('workspace_member')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        user_id: ownerUserId,
        role: 'workspace_owner',
        created_at: now,
        updated_at: now,
      })
      .execute();

    const rootRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, title: 'SDK Compat Root Hub', type: 'page' },
    });
    expect(rootRes.statusCode).toBe(201);
    rootPageId = (rootRes.json() as { id: string }).id;

    const secretRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, title: 'Top Secret Unconnected Vault', type: 'page' },
    });
    expect(secretRes.statusCode).toBe(201);
    secretUnconnectedPageId = (secretRes.json() as { id: string }).id;

    const intRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Unmodified Notion SDK Bot',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: true,
          insert_comments: true,
          read_user_info: 'with_email',
        },
      },
    });
    expect(intRes.statusCode).toBe(201);
    const createdInt = intRes.json() as {
      integration: { id: string; bot_user_id: string };
      secret: string;
    };
    botToken = createdInt.secret;
    botUserId = createdInt.integration.bot_user_id;

    const connectRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${rootPageId}/connections`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        integration_app_id: createdInt.integration.id,
      },
    });
    expect(connectRes.statusCode).toBe(201);

    // Real, unmodified official @notionhq/client pointing ONLY auth + baseUrl at local Yesson
    notion = new Client({
      auth: botToken,
      baseUrl,
    });
  });

  afterAll(async () => {
    await app.close();
    await db.destroy();
  });

  it('users.me returns authenticated bot user with workspace_id & workspace_name', async () => {
    const me = await notion.users.me({});
    expect(me.object).toBe('user');
    expect(me.id).toBe(botUserId);
    expect(me.type).toBe('bot');
    if (me.type === 'bot') {
      expect(me.bot).toMatchObject({
        owner: { type: 'workspace', workspace: true },
        workspace_name: 'MS-08 Part 3 Notion SDK Workspace',
        workspace_id: workspaceId,
      });
    }

    const usersList = await notion.users.list({ page_size: 10 });
    expect(usersList.object).toBe('list');
    expect(usersList.type).toBe('user');
    expect(usersList.results.some((u) => u.id === ownerUserId)).toBe(true);
    expect(usersList.results.some((u) => u.id === botUserId)).toBe(true);
  });

  it('pages.create / pages.retrieve / pages.update work seamlessly including custom title keys & trash toggle', async () => {
    const created = await notion.pages.create({
      parent: { page_id: rootPageId },
      icon: { type: 'emoji', emoji: '🚀' },
      properties: {
        CustomTitleProp: {
          type: 'title',
          title: [{ type: 'text', text: { content: 'SDK Created Launch Spec' } }],
        },
      },
      children: [
        {
          object: 'block',
          type: 'heading_1',
          heading_1: {
            rich_text: [{ type: 'text', text: { content: 'Initial Overview' } }],
          },
        },
      ],
    });

    expect(isFullPage(created)).toBe(true);
    expect(created.object).toBe('page');
    if (isFullPage(created)) {
      expect(created.archived).toBe(false);
      expect(created.in_trash).toBe(false);
      expect(created.icon).toEqual({ type: 'emoji', emoji: '🚀' });
      const titleProp = created.properties['title'];
      expect(titleProp?.type).toBe('title');
      if (titleProp?.type === 'title') {
        expect(titleProp.title[0]?.plain_text).toBe('SDK Created Launch Spec');
      }
    }

    const retrieved = await notion.pages.retrieve({ page_id: created.id });
    expect(isFullPage(retrieved)).toBe(true);
    expect(retrieved.id).toBe(created.id);

    const updated = await notion.pages.update({
      page_id: created.id,
      icon: { type: 'emoji', emoji: '✅' },
      properties: {
        Headline: {
          type: 'title',
          title: [{ type: 'text', text: { content: 'SDK Updated Launch Spec' } }],
        },
      },
    });
    expect(isFullPage(updated)).toBe(true);
    if (isFullPage(updated)) {
      expect(updated.icon).toEqual({ type: 'emoji', emoji: '✅' });
      const titleProp = updated.properties['title'];
      if (titleProp?.type === 'title') {
        expect(titleProp.title[0]?.plain_text).toBe('SDK Updated Launch Spec');
      }
    }

    const trashed = await notion.pages.update({ page_id: created.id, archived: true });
    if (isFullPage(trashed)) {
      expect(trashed.archived).toBe(true);
      expect(trashed.in_trash).toBe(true);
    }

    const restored = await notion.pages.update({ page_id: created.id, in_trash: false });
    if (isFullPage(restored)) {
      expect(restored.archived).toBe(false);
      expect(restored.in_trash).toBe(false);
    }
  });

  it('blocks.children.append / list (paginated) / blocks.update (incl. callout icon & to_do) / blocks.delete', async () => {
    const page = await notion.pages.create({
      parent: { page_id: rootPageId },
      properties: {
        title: { title: [{ text: { content: 'SDK Blocks Playground' } }] },
      },
    });

    const appended = await notion.blocks.children.append({
      block_id: page.id,
      children: [
        {
          object: 'block',
          type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: 'First paragraph' } }] },
        },
        {
          object: 'block',
          type: 'to_do',
          to_do: {
            rich_text: [{ type: 'text', text: { content: 'Ship SDK suite' } }],
            checked: false,
          },
        },
        {
          object: 'block',
          type: 'callout',
          callout: {
            rich_text: [{ type: 'text', text: { content: 'Heads up' } }],
            icon: { type: 'emoji', emoji: '💡' },
          },
        },
        {
          object: 'block',
          type: 'bulleted_list_item',
          bulleted_list_item: {
            rich_text: [{ type: 'text', text: { content: 'Bullet alpha' } }],
          },
        },
        {
          object: 'block',
          type: 'code',
          code: {
            rich_text: [{ type: 'text', text: { content: 'const ok = true;' } }],
            language: 'typescript',
          },
        },
      ],
    });

    expect(appended.object).toBe('list');
    expect(appended.type).toBe('block');
    expect(appended.results).toHaveLength(5);

    const firstId = appended.results[0]!.id;
    const todoId = appended.results[1]!.id;
    const calloutId = appended.results[2]!.id;
    const bulletId = appended.results[3]!.id;

    // Insert after first block
    await notion.blocks.children.append({
      block_id: page.id,
      after: firstId,
      children: [
        {
          object: 'block',
          type: 'divider',
          divider: {},
        },
      ],
    });

    // Paginate all children with page_size: 2
    const collectedIds: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const pageRes = await notion.blocks.children.list({
        block_id: page.id,
        page_size: 2,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      expect(pageRes.object).toBe('list');
      expect(pageRes.type).toBe('block');
      for (const blk of pageRes.results) {
        collectedIds.push(blk.id);
      }
      if (!pageRes.has_more || !pageRes.next_cursor) break;
      cursor = pageRes.next_cursor;
    }
    expect(collectedIds).toHaveLength(6);
    expect(new Set(collectedIds).size).toBe(6);
    expect(collectedIds[0]).toBe(firstId);

    // Update paragraph, to_do checked state, and callout emoji icon
    const updatedPara = await notion.blocks.update({
      block_id: firstId,
      paragraph: { rich_text: [{ type: 'text', text: { content: 'Edited paragraph' } }] },
    });
    expect(isFullBlock(updatedPara)).toBe(true);
    if (isFullBlock(updatedPara) && updatedPara.type === 'paragraph') {
      expect(updatedPara.paragraph.rich_text[0]?.plain_text).toBe('Edited paragraph');
    }

    const updatedTodo = await notion.blocks.update({
      block_id: todoId,
      to_do: {
        rich_text: [{ type: 'text', text: { content: 'Ship SDK suite (done)' } }],
        checked: true,
      },
    });
    if (isFullBlock(updatedTodo) && updatedTodo.type === 'to_do') {
      expect(updatedTodo.to_do.checked).toBe(true);
      expect(updatedTodo.to_do.rich_text[0]?.plain_text).toBe('Ship SDK suite (done)');
    }

    const updatedCallout = await notion.blocks.update({
      block_id: calloutId,
      callout: {
        rich_text: [{ type: 'text', text: { content: 'Updated callout' } }],
        icon: { type: 'emoji', emoji: '🔥' },
      },
    });
    if (isFullBlock(updatedCallout) && updatedCallout.type === 'callout') {
      expect(updatedCallout.callout.icon).toEqual({ type: 'emoji', emoji: '🔥' });
      expect(updatedCallout.callout.rich_text[0]?.plain_text).toBe('Updated callout');
    }

    // Delete bullet block
    const deleted = await notion.blocks.delete({ block_id: bulletId });
    expect(isFullBlock(deleted)).toBe(true);
    if (isFullBlock(deleted)) {
      expect(deleted.in_trash).toBe(true);
      expect(deleted.archived).toBe(true);
    }

    const afterDelete = await notion.blocks.children.list({ block_id: page.id, page_size: 20 });
    expect(afterDelete.results.some((b) => b.id === bulletId)).toBe(false);
  });

  it('databases.create / retrieve / query with compound AND/OR filters, multi-level sorts & cursor pagination', async () => {
    const dbObj = await notion.databases.create({
      parent: { type: 'page_id', page_id: rootPageId },
      title: [{ type: 'text', text: { content: 'SDK Engineering Backlog' } }],
      properties: {
        Name: { title: {} },
        Status: {
          select: {
            options: [
              { name: 'Todo', color: 'gray' },
              { name: 'In Progress', color: 'blue' },
              { name: 'Done', color: 'green' },
            ],
          },
        },
        Tags: {
          multi_select: {
            options: [
              { name: 'api', color: 'purple' },
              { name: 'sdk', color: 'orange' },
              { name: 'cli', color: 'yellow' },
            ],
          },
        },
        Points: { number: { format: 'number' } },
        Approved: { checkbox: {} },
        Due: { date: {} },
      },
    });

    expect(isFullDatabase(dbObj)).toBe(true);
    expect(dbObj.object).toBe('database');

    const retrievedDb = await notion.databases.retrieve({ database_id: dbObj.id });
    expect(isFullDatabase(retrievedDb)).toBe(true);
    expect(retrievedDb.id).toBe(dbObj.id);

    const rowsToSeed = [
      {
        name: 'Item A',
        status: 'In Progress',
        tags: ['api', 'sdk'],
        points: 5,
        approved: true,
        due: '2026-12-22',
      },
      {
        name: 'Item B',
        status: 'In Progress',
        tags: ['cli'],
        points: 8,
        approved: true,
        due: '2026-12-23',
      },
      {
        name: 'Item C',
        status: 'Todo',
        tags: ['api'],
        points: 3,
        approved: true,
        due: '2026-12-24',
      },
      {
        name: 'Item D',
        status: 'Done',
        tags: ['sdk'],
        points: 13,
        approved: true,
        due: '2026-12-25',
      },
      {
        name: 'Item E',
        status: 'In Progress',
        tags: ['sdk'],
        points: 2,
        approved: false,
        due: '2026-12-26',
      },
      {
        name: 'Item F',
        status: 'Todo',
        tags: ['api', 'cli'],
        points: 8,
        approved: true,
        due: '2026-12-27',
      },
    ];

    for (const row of rowsToSeed) {
      await notion.pages.create({
        parent: { database_id: dbObj.id },
        properties: {
          Name: { title: [{ type: 'text', text: { content: row.name } }] },
          Status: { select: { name: row.status } },
          Tags: { multi_select: row.tags.map((name) => ({ name })) },
          Points: { number: row.points },
          Approved: { checkbox: row.approved },
          Due: { date: { start: row.due } },
        },
      });
    }

    // Compound filter: Approved == true AND (Status == 'In Progress' OR Points >= 8)
    // Matches: Item A (5), Item B (8), Item D (13), Item F (8) -> 4 items
    // Multi-level sort: Points descending, then Name ascending -> Item D (13), Item B (8), Item F (8), Item A (5)
    const matchedNames: string[] = [];
    const matchedIds: string[] = [];
    let cursor: string | undefined;
    let pageCalls = 0;

    for (let guard = 0; guard < 10; guard += 1) {
      const res = await notion.databases.query({
        database_id: dbObj.id,
        filter: {
          and: [
            { property: 'Approved', checkbox: { equals: true } },
            {
              or: [
                { property: 'Status', select: { equals: 'In Progress' } },
                { property: 'Points', number: { greater_than_or_equal_to: 8 } },
              ],
            },
          ],
        },
        sorts: [
          { property: 'Points', direction: 'descending' },
          { property: 'Name', direction: 'ascending' },
        ],
        page_size: 2,
        ...(cursor ? { start_cursor: cursor } : {}),
      });

      pageCalls += 1;
      expect(res.object).toBe('list');
      expect(res.type).toBe('page_or_database');
      expect(res.page_or_database).toEqual({});

      for (const item of res.results) {
        expect(isFullPage(item)).toBe(true);
        matchedIds.push(item.id);
        if (isFullPage(item)) {
          const nameProp = item.properties['Name'];
          if (nameProp?.type === 'title') {
            matchedNames.push(nameProp.title.map((t) => t.plain_text).join(''));
          }
        }
      }

      if (!res.has_more || !res.next_cursor) break;
      cursor = res.next_cursor;
    }

    expect(pageCalls).toBe(2);
    expect(new Set(matchedIds).size).toBe(4);
    expect(matchedNames).toEqual(['Item D', 'Item B', 'Item F', 'Item A']);

    // Multi-version verification: 2025-09-03 & 2026-12-01 data_sources/:id/query
    const notion2025 = new Client({ auth: botToken, baseUrl, notionVersion: '2025-09-03' });
    const dsQuery2025 = (await notion2025.request({
      path: `data_sources/${dbObj.id}/query`,
      method: 'post',
      body: { page_size: 2 },
    })) as {
      object: string;
      type: string;
      page_or_data_source?: Record<string, unknown>;
      results: Array<{ archived?: boolean; in_trash: boolean }>;
    };
    expect(dsQuery2025.object).toBe('list');
    expect(dsQuery2025.type).toBe('page_or_data_source');
    expect(dsQuery2025.page_or_data_source).toEqual({});
    expect(dsQuery2025.results[0]?.archived).toBe(false);

    const notion2026 = new Client({ auth: botToken, baseUrl, notionVersion: '2026-12-01' });
    const dsQuery2026 = (await notion2026.request({
      path: `data_sources/${dbObj.id}/query`,
      method: 'post',
      body: { page_size: 2 },
    })) as {
      object: string;
      type: string;
      page_or_data_source?: Record<string, unknown>;
      results: Array<{ archived?: boolean; properties: Record<string, unknown> }>;
    };
    expect(dsQuery2026.type).toBe('page_or_data_source');
    expect(dsQuery2026.page_or_data_source).toEqual({});
    expect(dsQuery2026.results[0]?.archived).toBeUndefined();
    expect(Object.keys(dsQuery2026.results[0]?.properties ?? {})).toEqual(['Name']);

    const notion202603 = new Client({ auth: botToken, baseUrl, notionVersion: '2026-03-11' });
    const me202603 = await notion202603.users.me({});
    expect(me202603.id).toBe(botUserId);
  });

  it('search returns page_or_database envelope, respects object filters, and leaks zero unconnected pages', async () => {
    const allSearch = await notion.search({ query: 'SDK' });
    expect(allSearch.object).toBe('list');
    expect(allSearch.type).toBe('page_or_database');
    expect(allSearch.page_or_database).toEqual({});
    expect(allSearch.results.length).toBeGreaterThan(0);
    expect(allSearch.results.some((r) => r.id === secretUnconnectedPageId)).toBe(false);

    const secretSearch = await notion.search({ query: 'Top Secret Unconnected Vault' });
    expect(secretSearch.results).toHaveLength(0);
    expect(secretSearch.type).toBe('page_or_database');
    expect(secretSearch.page_or_database).toEqual({});

    const dbOnly = await notion.search({
      query: 'SDK Engineering Backlog',
      filter: { property: 'object', value: 'database' },
    });
    expect(dbOnly.results.length).toBeGreaterThan(0);
    expect(dbOnly.results.every((r) => r.object === 'database')).toBe(true);

    const notion2025 = new Client({ auth: botToken, baseUrl, notionVersion: '2025-09-03' });
    const dbExplicitOn2025 = await notion2025.search({
      query: 'SDK Engineering Backlog',
      filter: { property: 'object', value: 'database' },
    });
    expect(dbExplicitOn2025.results.length).toBeGreaterThan(0);
    expect(dbExplicitOn2025.results.every((r) => r.object === 'database')).toBe(true);
  });

  it('comments.create (new discussion + reply) and comments.list paginate cleanly', async () => {
    const page = await notion.pages.create({
      parent: { page_id: rootPageId },
      properties: {
        title: { title: [{ text: { content: 'SDK Comments Target' } }] },
      },
    });

    const firstComment = await notion.comments.create({
      parent: { page_id: page.id },
      rich_text: [{ text: { content: 'First SDK comment' } }],
    });
    expect(firstComment.object).toBe('comment');
    expect('discussion_id' in firstComment).toBe(true);
    if (!('discussion_id' in firstComment)) {
      throw new Error('Expected full CommentObjectResponse with discussion_id');
    }
    expect(firstComment.discussion_id).toBeTruthy();

    const replyComment = await notion.comments.create({
      discussion_id: firstComment.discussion_id,
      rich_text: [{ text: { content: 'Reply in same discussion' } }],
    });
    expect('discussion_id' in replyComment).toBe(true);
    if ('discussion_id' in replyComment) {
      expect(replyComment.discussion_id).toBe(firstComment.discussion_id);
    }

    const listed1 = await notion.comments.list({ block_id: page.id, page_size: 1 });
    expect(listed1.object).toBe('list');
    expect(listed1.type).toBe('comment');
    expect(listed1.results).toHaveLength(1);
    expect(listed1.has_more).toBe(true);
    expect(listed1.next_cursor).toBeTruthy();

    const listed2 = await notion.comments.list({
      block_id: page.id,
      page_size: 1,
      start_cursor: listed1.next_cursor!,
    });
    expect(listed2.results).toHaveLength(1);
    expect(listed2.results[0]?.id).not.toBe(listed1.results[0]?.id);
  });

  it('enforces zero-leak 404 object_not_found and 401 unauthorized as real APIResponseError instances', async () => {
    let caught404: unknown;
    try {
      await notion.pages.retrieve({ page_id: secretUnconnectedPageId });
    } catch (err) {
      caught404 = err;
    }
    expect(APIResponseError.isAPIResponseError(caught404)).toBe(true);
    if (APIResponseError.isAPIResponseError(caught404)) {
      expect(caught404.status).toBe(404);
      expect(caught404.code).toBe('object_not_found');
    }

    const badClient = new Client({ auth: 'yesson_sec_invalid_token_value', baseUrl });
    let caught401: unknown;
    try {
      await badClient.users.me({});
    } catch (err) {
      caught401 = err;
    }
    expect(APIResponseError.isAPIResponseError(caught401)).toBe(true);
    if (APIResponseError.isAPIResponseError(caught401)) {
      expect(caught401.status).toBe(401);
      expect(caught401.code).toBe('unauthorized');
    }
  });

  it('serves complete OpenAPI 3.1 spec at /openapi.json and interactive Scalar UI at /docs/api without auth', async () => {
    const specRes = await fetch(`${baseUrl}/openapi.json`);
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
      components?: { securitySchemes?: Record<string, unknown> };
    };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.components?.securitySchemes?.['bearerAuth']).toBeDefined();
    expect(spec.paths['/v1/pages/{page_id}']?.['delete']).toBeDefined();
    expect(spec.paths['/v1/data_sources/{data_source_id}']?.['get']).toBeDefined();
    expect(spec.paths['/v1/data_sources/{data_source_id}']?.['patch']).toBeDefined();
    expect(spec.paths['/v1/data_sources/{data_source_id}/templates']?.['get']).toBeDefined();

    const docsRes = await fetch(`${baseUrl}/docs/api`);
    expect(docsRes.status).toBe(200);
    expect(docsRes.headers.get('content-type') ?? '').toContain('text/html');
    const html = await docsRes.text();
    expect(html).toContain('/openapi.json');
    expect(html).toContain('Yesson API Reference');

    // Also verify /docs/api remains accessible under requireAuth: true
    const strictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
    });
    try {
      const strictDocs = await strictApp.inject({ method: 'GET', url: '/docs/api/' });
      expect(strictDocs.statusCode).toBe(200);
      expect(strictDocs.body).toContain('/openapi.json');
    } finally {
      await strictApp.close();
    }
  });
});
