import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { FetchLike } from './modules/portability/notion-client.js';
import { PortabilityImportService } from './modules/portability/notion-importer.js';
import { buildZipBuffer } from './modules/portability/zip-reader.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

// Recorded Notion API fixture IDs (32-hex Notion UUID format)
const FX = {
  rootPage: '11111111-1111-4111-8111-111111111101',
  childPage: '11111111-1111-4111-8111-111111111102',
  projectsDb: '22222222-2222-4222-8222-222222222201',
  tasksDb: '22222222-2222-4222-8222-222222222202',
  projectRowAlpha: '33333333-3333-4333-8333-333333333301',
  taskRowBuild: '44444444-4444-4444-8444-444444444401',
  taskRowShip: '44444444-4444-4444-8444-444444444402',
  syncedOriginBlock: '55555555-5555-4555-8555-555555555501',
  syncedRefBlock: '55555555-5555-4555-8555-555555555502',
  aiSummaryBlock: '66666666-6666-4666-8666-666666666601',
  meetingNotesBlock: '66666666-6666-4666-8666-666666666602',
  discussion1: '77777777-7777-4777-8777-777777777701',
  comment1: '88888888-8888-4888-8888-888888888801',
  comment2: '88888888-8888-4888-8888-888888888802',
};

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/**
 * Deterministic recorded Notion API mock transport implementing `/v1/search`,
 * `/v1/databases/:id/query`, `/v1/blocks/:id/children`, `/v1/comments`,
 * Notion-hosted S3 file downloads, and simulated 429 Retry-After rate limits.
 */
function createRecordedNotionFixtureFetch(options: { inject429Once?: boolean } = {}): {
  fetchFn: FetchLike;
  rateLimitCount: () => number;
} {
  let injected429 = false;
  let rateLimits = 0;

  const fetchFn: FetchLike = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);

    // Simulate Notion 429 rate-limit response on first search call
    if (options.inject429Once && !injected429 && parsed.pathname === '/v1/search') {
      injected429 = true;
      rateLimits += 1;
      return jsonResponse(
        { object: 'error', status: 429, code: 'rate_limited', message: 'Rate limited' },
        429,
        { 'retry-after': '0' },
      );
    }

    // Re-hostable Notion-hosted file downloads
    if (parsed.hostname === 'prod-files-secure.s3.us-west-2.amazonaws.com') {
      return new Response(TINY_PNG, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }

    // 1. POST /v1/search (2 pages of cursor pagination)
    if (parsed.pathname === '/v1/search' && init?.method === 'POST') {
      const body = init.body ? (JSON.parse(String(init.body)) as { start_cursor?: string }) : {};
      if (!body.start_cursor) {
        return jsonResponse({
          object: 'list',
          has_more: true,
          next_cursor: 'search-page-2',
          results: [
            {
              object: 'page',
              id: FX.rootPage,
              parent: { type: 'workspace', workspace: true },
              icon: { type: 'emoji', emoji: '🧭' },
              cover: {
                type: 'file',
                file: {
                  url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/ws/cover-hero.png?X-Amz-Expires=3600',
                },
              },
              properties: {
                title: {
                  type: 'title',
                  title: [
                    {
                      type: 'text',
                      plain_text: 'Engineering Hub',
                      text: { content: 'Engineering Hub' },
                    },
                  ],
                },
              },
            },
            {
              object: 'page',
              id: FX.childPage,
              parent: { type: 'page_id', page_id: FX.rootPage },
              icon: { type: 'emoji', emoji: '📘' },
              properties: {
                title: {
                  type: 'title',
                  title: [
                    {
                      type: 'text',
                      plain_text: 'Architecture Spec',
                      text: { content: 'Architecture Spec' },
                    },
                  ],
                },
              },
            },
          ],
        });
      }

      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'database',
            id: FX.projectsDb,
            parent: { type: 'page_id', page_id: FX.rootPage },
            title: [{ type: 'text', plain_text: 'Projects', text: { content: 'Projects' } }],
            is_inline: false,
            properties: {
              Name: { id: 'title', name: 'Name', type: 'title' },
              Tasks: {
                id: 'rel_proj_tasks',
                name: 'Tasks',
                type: 'relation',
                relation: {
                  database_id: FX.tasksDb,
                  type: 'dual_property',
                  dual_property: {
                    synced_property_id: 'rel_task_proj',
                    synced_property_name: 'Project',
                  },
                },
              },
              'Total Hours': {
                id: 'rollup_hours',
                name: 'Total Hours',
                type: 'rollup',
                rollup: {
                  relation_property_name: 'Tasks',
                  rollup_property_name: 'Hours',
                  function: 'sum',
                },
              },
            },
          },
          {
            object: 'database',
            id: FX.tasksDb,
            parent: { type: 'page_id', page_id: FX.rootPage },
            title: [{ type: 'text', plain_text: 'Tasks', text: { content: 'Tasks' } }],
            is_inline: false,
            properties: {
              Name: { id: 'title', name: 'Name', type: 'title' },
              Hours: {
                id: 'num_hours',
                name: 'Hours',
                type: 'number',
                number: { format: 'number' },
              },
              Done: { id: 'chk_done', name: 'Done', type: 'checkbox' },
              Attachments: { id: 'files_att', name: 'Attachments', type: 'files' },
              Project: {
                id: 'rel_task_proj',
                name: 'Project',
                type: 'relation',
                relation: {
                  database_id: FX.projectsDb,
                  type: 'dual_property',
                  dual_property: {
                    synced_property_id: 'rel_proj_tasks',
                    synced_property_name: 'Tasks',
                  },
                },
              },
              'Effort Score': {
                id: 'form_effort',
                name: 'Effort Score',
                type: 'formula',
                formula: { expression: 'prop("Hours") * 2' },
              },
              Summary: {
                id: 'form_summary',
                name: 'Summary',
                type: 'formula',
                formula: { expression: 'prop("Name") + " (" + format(prop("Hours")) + "h)"' },
              },
            },
          },
        ],
      });
    }

    // 2. POST /v1/databases/:id/query
    if (parsed.pathname === `/v1/databases/${FX.projectsDb}/query`) {
      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'page',
            id: FX.projectRowAlpha,
            parent: { type: 'database_id', database_id: FX.projectsDb },
            properties: {
              Name: {
                type: 'title',
                title: [
                  { type: 'text', plain_text: 'Project Alpha', text: { content: 'Project Alpha' } },
                ],
              },
              Tasks: {
                type: 'relation',
                relation: [{ id: FX.taskRowBuild }, { id: FX.taskRowShip }],
              },
            },
          },
        ],
      });
    }

    if (parsed.pathname === `/v1/databases/${FX.tasksDb}/query`) {
      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'page',
            id: FX.taskRowBuild,
            parent: { type: 'database_id', database_id: FX.tasksDb },
            properties: {
              Name: {
                type: 'title',
                title: [
                  {
                    type: 'text',
                    plain_text: 'Build Importer',
                    text: { content: 'Build Importer' },
                  },
                ],
              },
              Hours: { type: 'number', number: 6 },
              Done: { type: 'checkbox', checkbox: true },
              Attachments: {
                type: 'files',
                files: [
                  {
                    type: 'file',
                    name: 'diagram.png',
                    file: {
                      url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/ws/diagram.png?X-Amz-Expires=3600',
                    },
                  },
                ],
              },
              Project: { type: 'relation', relation: [{ id: FX.projectRowAlpha }] },
              'Effort Score': { type: 'formula', formula: { type: 'number', number: 12 } },
              Summary: {
                type: 'formula',
                formula: { type: 'string', string: 'Build Importer (6h)' },
              },
            },
          },
          {
            object: 'page',
            id: FX.taskRowShip,
            parent: { type: 'database_id', database_id: FX.tasksDb },
            properties: {
              Name: {
                type: 'title',
                title: [
                  { type: 'text', plain_text: 'Ship Cutover', text: { content: 'Ship Cutover' } },
                ],
              },
              Hours: { type: 'number', number: 4 },
              Done: { type: 'checkbox', checkbox: false },
              Attachments: { type: 'files', files: [] },
              Project: { type: 'relation', relation: [{ id: FX.projectRowAlpha }] },
              'Effort Score': { type: 'formula', formula: { type: 'number', number: 8 } },
              Summary: {
                type: 'formula',
                formula: { type: 'string', string: 'Ship Cutover (4h)' },
              },
            },
          },
        ],
      });
    }

    // 3. GET /v1/blocks/:id/children
    if (parsed.pathname === `/v1/blocks/${FX.rootPage}/children`) {
      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'block',
            id: 'b0000001-0000-4000-8000-000000000001',
            type: 'heading_1',
            heading_1: {
              rich_text: [
                {
                  type: 'text',
                  plain_text: 'Welcome to Yesson',
                  text: { content: 'Welcome to Yesson' },
                },
              ],
            },
          },
          {
            object: 'block',
            id: 'b0000001-0000-4000-8000-000000000002',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                { type: 'text', plain_text: 'Read ', text: { content: 'Read ' } },
                {
                  type: 'mention',
                  plain_text: 'Architecture Spec',
                  mention: { type: 'page', page: { id: FX.childPage } },
                },
                { type: 'text', plain_text: ' and ', text: { content: ' and ' } },
                {
                  type: 'text',
                  plain_text: 'direct link',
                  text: {
                    content: 'direct link',
                    link: {
                      url: `https://www.notion.so/Architecture-Spec-${FX.childPage.replace(/-/g, '')}`,
                    },
                  },
                },
              ],
            },
          },
          {
            object: 'block',
            id: FX.aiSummaryBlock,
            type: 'ai_block',
            ai_block: {
              rich_text: [{ type: 'text', plain_text: 'Notion AI summary should be skipped' }],
            },
          },
          {
            object: 'block',
            id: FX.meetingNotesBlock,
            type: 'unsupported',
            unsupported: { block_type: 'meeting_notes' },
          },
          {
            object: 'block',
            id: 'b0000001-0000-4000-8000-000000000003',
            type: 'image',
            image: {
              type: 'file',
              file: {
                url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/ws/screenshot.png?X-Amz-Expires=3600',
              },
              caption: [
                {
                  type: 'text',
                  plain_text: 'Architecture diagram',
                  text: { content: 'Architecture diagram' },
                },
              ],
            },
          },
          {
            object: 'block',
            id: FX.syncedOriginBlock,
            type: 'synced_block',
            has_children: true,
            synced_block: { synced_from: null },
          },
        ],
      });
    }

    if (parsed.pathname === `/v1/blocks/${FX.syncedOriginBlock}/children`) {
      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'block',
            id: 'b0000001-0000-4000-8000-000000000010',
            type: 'callout',
            callout: {
              icon: { type: 'emoji', emoji: '📌' },
              rich_text: [
                {
                  type: 'text',
                  plain_text: 'Synced release checklist',
                  text: { content: 'Synced release checklist' },
                },
              ],
            },
          },
        ],
      });
    }

    if (parsed.pathname === `/v1/blocks/${FX.childPage}/children`) {
      return jsonResponse({
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: [
          {
            object: 'block',
            id: FX.syncedRefBlock,
            type: 'synced_block',
            has_children: false,
            synced_block: {
              synced_from: { type: 'block_id', block_id: FX.syncedOriginBlock },
            },
          },
          {
            object: 'block',
            id: 'b0000002-0000-4000-8000-000000000001',
            type: 'link_to_page',
            link_to_page: { type: 'page_id', page_id: FX.rootPage },
          },
        ],
      });
    }

    // Default empty children for rows
    if (parsed.pathname.endsWith('/children')) {
      return jsonResponse({ object: 'list', has_more: false, next_cursor: null, results: [] });
    }

    // 4. GET /v1/comments
    if (parsed.pathname === '/v1/comments') {
      const blockId = parsed.searchParams.get('block_id');
      if (blockId === FX.rootPage) {
        return jsonResponse({
          object: 'list',
          has_more: false,
          next_cursor: null,
          results: [
            {
              object: 'comment',
              id: FX.comment1,
              parent: { type: 'page_id', page_id: FX.rootPage },
              discussion_id: FX.discussion1,
              rich_text: [
                {
                  type: 'text',
                  plain_text: 'Looks ready for cutover!',
                  text: { content: 'Looks ready for cutover!' },
                },
              ],
            },
            {
              object: 'comment',
              id: FX.comment2,
              parent: { type: 'page_id', page_id: FX.rootPage },
              discussion_id: FX.discussion1,
              rich_text: [
                {
                  type: 'text',
                  plain_text: 'Confirmed zero duplicates.',
                  text: { content: 'Confirmed zero duplicates.' },
                },
              ],
            },
          ],
        });
      }
      return jsonResponse({ object: 'list', has_more: false, next_cursor: null, results: [] });
    }

    return jsonResponse(
      { object: 'error', status: 404, code: 'object_not_found', message: `Not mocked: ${url}` },
      404,
    );
  };

  return { fetchFn, rateLimitCount: () => rateLimits };
}

describe('P-M05-01: Resumable Notion API & ZIP Importer + Parity Report', () => {
  let db: ReturnType<typeof createDatabase>;
  let tempBlobDir: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tempBlobDir = mkdtempSync(path.join(os.tmpdir(), 'yesson-p-m05-01-'));
  });

  afterAll(async () => {
    if (db) {
      await db.destroy();
    }
    if (tempBlobDir) {
      rmSync(tempBlobDir, { recursive: true, force: true });
    }
  });

  async function createTestWorkspace(prefix: string): Promise<string> {
    const id = createUuidV7();
    await db
      .insertInto('workspace')
      .values({
        id,
        slug: `${prefix}-${id.slice(-8)}`,
        name: `Test Workspace ${prefix}`,
      })
      .execute();
    return id;
  }

  it('imports Notion workspace via API with 429 retry, 2-way relations, rollups, exact Formula 2.0 parity, file re-hosting, AI-block skipping, and comments', async () => {
    const workspaceId = await createTestWorkspace('notion-full');
    const blobStore = createBlobStore({
      driver: 'local-fs',
      rootDir: path.join(tempBlobDir, 'full'),
    });
    const fixture = createRecordedNotionFixtureFetch({ inject429Once: true });

    const app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        nodeEnv: 'test',
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      blobStore,
      notionFetchFn: fixture.fetchFn,
      notionRetryBaseDelayMs: 5,
    });

    try {
      const dummyToken = 'ntn_ephemeral_test_token_never_persisted';
      const res = await app.inject({
        method: 'POST',
        url: '/api/import/notion/api',
        payload: {
          workspace_id: workspaceId,
          notion_token: dummyToken,
          include_comments: true,
          wait: true,
        },
      });

      expect(res.statusCode).toBe(201);
      const job = res.json();
      expect(job.status).toBe('completed');
      expect(job.phase).toBe('done');
      expect(job.stats.percent).toBe(100);
      expect(job.stats.pages_imported).toBe(2);
      expect(job.stats.databases_imported).toBe(2);
      expect(job.stats.rows_imported).toBe(3);
      expect(job.stats.rate_limit_retries).toBeGreaterThanOrEqual(1);
      expect(fixture.rateLimitCount()).toBe(1);

      // R1: AI-only blocks skipped cleanly and logged in Parity Report
      expect(job.stats.skipped_ai_blocks).toBe(2);
      expect(job.parity_report.skipped_ai_blocks).toHaveLength(2);
      expect(
        job.parity_report.skipped_ai_blocks
          .map((s: { notion_type: string }) => s.notion_type)
          .sort(),
      ).toEqual(['ai_block', 'unsupported']);

      // Exact Formula 2.0 parity comparison (2 formulas x 2 task rows = 4 checks, 100% matched)
      expect(job.stats.formulas_checked).toBe(4);
      expect(job.stats.formulas_matched).toBe(4);
      expect(job.parity_report.formula_checks.every((fc: { matched: boolean }) => fc.matched)).toBe(
        true,
      );

      // 2-way relations & rollups resolved
      expect(job.stats.relations_resolved).toBeGreaterThanOrEqual(2);
      expect(job.stats.rollups_resolved).toBe(1);

      const relEdges = await db
        .selectFrom('relation_edge')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();
      // Both forward (Project -> 2 Tasks) and reverse (2 Tasks -> Project) edges exist
      expect(relEdges.length).toBe(4);

      // Re-hosted Notion files into BlobStore (cover + diagram attachment + image block = 3)
      expect(job.stats.files_rehosted).toBe(3);
      const blobs = await db
        .selectFrom('blob_asset')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();
      expect(blobs.length).toBe(3);

      // Internal links & synced blocks resolved
      expect(job.stats.links_resolved).toBeGreaterThanOrEqual(2);
      expect(job.stats.synced_blocks_resolved).toBe(2);

      // Comments imported (1 thread with 2 messages)
      expect(job.stats.comments_imported).toBe(2);
      const threads = await db
        .selectFrom('comment_thread')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();
      expect(threads).toHaveLength(1);

      // Verify token is NEVER stored in Postgres import_job table
      const jobDbRow = await db
        .selectFrom('import_job')
        .selectAll()
        .where('id', '=', job.id)
        .executeTakeFirstOrThrow();
      expect(JSON.stringify(jobDbRow)).not.toContain(dummyToken);

      // Downloadable Parity Report in both JSON and Markdown
      const mdRes = await app.inject({
        method: 'GET',
        url: `/api/import/jobs/${job.id}/report?workspace_id=${workspaceId}&format=markdown`,
      });
      expect(mdRes.statusCode).toBe(200);
      expect(mdRes.headers['content-type']).toContain('text/markdown');
      expect(mdRes.body).toContain('# Yesson Notion Import Parity Report');
      expect(mdRes.body).toContain('Formula 2.0 Exact Parity Comparison');
      expect(mdRes.body).toContain('Skipped Notion-AI-Only Blocks');

      const jsonRes = await app.inject({
        method: 'GET',
        url: `/api/import/jobs/${job.id}/report?workspace_id=${workspaceId}&format=json`,
      });
      expect(jsonRes.statusCode).toBe(200);
      expect(jsonRes.json().summary.formulas_matched).toBe(4);
    } finally {
      await app.close();
    }
  });

  it('resumes cleanly after simulated mid-Pass-1 and mid-Pass-2 crashes with 0 duplicate pages, DBs, rows, or comments', async () => {
    const workspaceId = await createTestWorkspace('crash-resume');
    const blobStore = createBlobStore({
      driver: 'local-fs',
      rootDir: path.join(tempBlobDir, 'resume'),
    });
    const service = new PortabilityImportService(db, blobStore);
    const fixture = createRecordedNotionFixtureFetch();

    // Run 1: Simulate abrupt crash right after Pass 1 creates the first database
    const createdJob = await service.createImportJob({
      workspaceId,
      source: 'notion_api',
      includeComments: true,
    });

    await expect(
      service.runNotionApiImport({
        workspaceId,
        notionToken: 'ntn_resume_test_token',
        resumeJobId: createdJob.id,
        fetchFn: fixture.fetchFn,
        retryBaseDelayMs: 5,
        onCheckpoint: (phase, detail) => {
          if (phase === 'pass1_databases' && detail?.startsWith('db:')) {
            throw new Error('SIMULATED_CRASH_PASS1');
          }
        },
      }),
    ).rejects.toThrow('SIMULATED_CRASH_PASS1');

    const failedPass1 = await service.getImportJob(workspaceId, createdJob.id);
    expect(failedPass1.status).toBe('failed');
    expect(failedPass1.phase).toBe('pass1_databases');

    // Run 2: Resume and simulate a second crash mid-Pass-2 (after pass2_links)
    await expect(
      service.runNotionApiImport({
        workspaceId,
        notionToken: 'ntn_resume_test_token',
        resumeJobId: createdJob.id,
        fetchFn: fixture.fetchFn,
        retryBaseDelayMs: 5,
        onCheckpoint: (phase) => {
          if (phase === 'pass2_links') {
            throw new Error('SIMULATED_CRASH_PASS2');
          }
        },
      }),
    ).rejects.toThrow('SIMULATED_CRASH_PASS2');

    const failedPass2 = await service.getImportJob(workspaceId, createdJob.id);
    expect(failedPass2.status).toBe('failed');
    expect(failedPass2.phase).toBe('pass2_links');

    // Run 3: Final resume to completion
    const completed = await service.runNotionApiImport({
      workspaceId,
      notionToken: 'ntn_resume_test_token',
      resumeJobId: createdJob.id,
      fetchFn: fixture.fetchFn,
      retryBaseDelayMs: 5,
    });

    expect(completed.status).toBe('completed');
    expect(completed.stats.percent).toBe(100);
    expect(completed.stats.formulas_checked).toBe(4);
    expect(completed.stats.formulas_matched).toBe(4);

    // Run 4: Idempotent re-run on already-completed job must create 0 duplicates
    const rerun = await service.runNotionApiImport({
      workspaceId,
      notionToken: 'ntn_resume_test_token',
      resumeJobId: createdJob.id,
      fetchFn: fixture.fetchFn,
      retryBaseDelayMs: 5,
    });
    expect(rerun.status).toBe('completed');

    // Assert ZERO duplicate pages, databases, rows, or comments in Postgres
    const blocks = await db
      .selectFrom('block')
      .select(['id', 'type', 'title'])
      .where('workspace_id', '=', workspaceId)
      .execute();

    expect(blocks.filter((b) => b.type === 'page')).toHaveLength(2);
    expect(blocks.filter((b) => b.type === 'database')).toHaveLength(2);
    expect(blocks.filter((b) => b.type === 'row')).toHaveLength(3);

    const messages = await db
      .selectFrom('comment_message')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(messages).toHaveLength(2);
  });

  it('imports a standard Notion Markdown & CSV ZIP export offline with re-hosted images and resolved links', async () => {
    const workspaceId = await createTestWorkspace('notion-zip');
    const blobStore = createBlobStore({
      driver: 'local-fs',
      rootDir: path.join(tempBlobDir, 'zip'),
    });

    const rootNotionId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const childNotionId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const dbNotionId = 'cccccccccccccccccccccccccccccccc';

    const zipBuf = buildZipBuffer([
      {
        name: `Team Wiki ${rootNotionId}.md`,
        content: [
          '# Team Wiki',
          '',
          `See [Onboarding Guide](Team%20Wiki%20${rootNotionId}/Onboarding%20Guide%20${childNotionId}.md).`,
          '',
          `![Hero](Team%20Wiki%20${rootNotionId}/hero.png)`,
        ].join('\n'),
      },
      {
        name: `Team Wiki ${rootNotionId}/Onboarding Guide ${childNotionId}.md`,
        content: [
          '# Onboarding Guide',
          '',
          '- [x] Clone Yesson repo',
          '- [ ] Import workspace',
        ].join('\n'),
      },
      {
        name: `Team Wiki ${rootNotionId}/hero.png`,
        content: TINY_PNG,
      },
      {
        name: `Team Wiki ${rootNotionId}/Roadmap ${dbNotionId}.csv`,
        content: ['Name,Effort,Shipped', 'Importer,5,true', 'Mirror,3,false'].join('\n'),
      },
    ]);

    const app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        nodeEnv: 'test',
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      blobStore,
    });

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/import/notion/zip',
        payload: {
          workspace_id: workspaceId,
          filename: 'notion-export.zip',
          zip_base64: zipBuf.toString('base64'),
        },
      });

      expect(res.statusCode).toBe(201);
      const job = res.json();
      expect(job.status).toBe('completed');
      expect(job.source).toBe('notion_zip');
      expect(job.stats.pages_imported).toBe(2);
      expect(job.stats.databases_imported).toBe(1);
      expect(job.stats.rows_imported).toBe(2);
      expect(job.stats.files_rehosted).toBe(1);
      expect(job.stats.links_resolved).toBe(1);

      // Verify nested parent hierarchy & resolved internal link edge
      const pages = await db
        .selectFrom('block')
        .select(['id', 'parent_id', 'title', 'type'])
        .where('workspace_id', '=', workspaceId)
        .execute();

      const wikiPage = pages.find((p) => p.title === 'Team Wiki');
      const onboardingPage = pages.find((p) => p.title === 'Onboarding Guide');
      const roadmapDb = pages.find((p) => p.title === 'Roadmap' && p.type === 'database');
      expect(wikiPage).toBeDefined();
      expect(onboardingPage?.parent_id).toBe(wikiPage?.id);
      expect(roadmapDb?.parent_id).toBe(wikiPage?.id);

      const links = await db
        .selectFrom('link')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('source_block_id', '=', wikiPage!.id)
        .execute();
      expect(links.some((l) => l.target_block_id === onboardingPage!.id)).toBe(true);
    } finally {
      await app.close();
    }
  });
});
