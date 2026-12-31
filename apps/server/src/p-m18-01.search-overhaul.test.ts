import {
  AuthSessionResponseSchema,
  BlockSchema,
  CollectionDetailSchema,
  DatabaseRowSchema,
  SearchResponseSchema,
  ShareInviteResultSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { PostgresSearchAdapter } from './modules/search/postgres-adapter.js';
import {
  HEADLINE_END_SENTINEL,
  HEADLINE_START_SENTINEL,
  decodeSearchCursor,
  encodeSearchCursor,
  formatHeadlineSnippet,
  parseSearchQuery,
} from './modules/search/query-parser.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list
    .map((c) => c.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

describe('P-M18-01: Search Query Parser, Cursor Codec & XSS-Safe Headline Formatter (Unit)', () => {
  it('parses quoted phrases, boolean negation, OR, diacritics, and CJK safely', () => {
    const parsed = parseSearchQuery('"quarterly roadmap" postgres -legacy -"old plan"');
    expect(parsed.hasPositiveQuery).toBe(true);
    expect(parsed.hasExclusions).toBe(true);
    expect(parsed.hasQuotes).toBe(true);
    expect(parsed.positivePhrases).toEqual(['quarterly roadmap']);
    expect(parsed.positiveTerms).toEqual(['postgres']);
    expect(parsed.excludedTerms).toEqual(['legacy']);
    expect(parsed.excludedPhrases).toEqual(['old plan']);
    expect(parsed.positiveWebsearch).toBe('"quarterly roadmap" postgres');
    expect(parsed.excludeWebsearch).toBe('legacy OR "old plan"');
    // Quotes disable prefix wildcard expansion so exact phrase semantics stay strict
    expect(parsed.prefixSimpleTsQuery).toBeNull();

    const cjk = parseSearchQuery('東京');
    expect(cjk.prefixSimpleTsQuery).toBe('東京:*');
    expect(cjk.hasCjkOrShortToken).toBe(true);

    const vn = parseSearchQuery('Tiếng Việt');
    expect(vn.prefixSimpleTsQuery).toBe('tieng:* & viet:*');
    expect(vn.normalizedPositiveText).toBe('tieng viet');

    const negOnly = parseSearchQuery('-secret');
    expect(negOnly.hasPositiveQuery).toBe(false);
    expect(negOnly.hasExclusions).toBe(true);
    expect(negOnly.excludeWebsearch).toBe('secret');

    // Adversarial SQLi / unbalanced quotes never throw
    const sqli = parseSearchQuery(`' OR 1=1 -- "; DROP TABLE block; --`);
    expect(sqli.hasQuery).toBe(true);
  });

  it('round-trips keyset search_cursor and rejects tampered or mismatched sort cursors', () => {
    const id = createUuidV7();
    const encoded = encodeSearchCursor({
      v: 1,
      sort: 'relevance',
      score: '12.345600',
      ts: '2026-12-28T15:00:00.123456Z',
      page_id: id,
    });
    const decoded = decodeSearchCursor(encoded, 'relevance');
    expect(decoded.page_id).toBe(id);
    expect(decoded.score).toBe('12.345600');
    expect(decoded.ts).toBe('2026-12-28T15:00:00.123456Z');

    expect(() => decodeSearchCursor(encoded, 'edited_desc')).toThrow(/does not match/);
    expect(() => decodeSearchCursor('not-valid-base64!!!', 'relevance')).toThrow();
    expect(() =>
      decodeSearchCursor(
        Buffer.from(
          JSON.stringify({ v: 1, sort: 'relevance', score: 'NaN', ts: 'bad', page_id: 'bad' }),
        ).toString('base64url'),
        'relevance',
      ),
    ).toThrow();
  });

  it('escapes HTML/XSS while preserving only <mark> highlight tags from ts_headline sentinels', () => {
    const raw = `<script>alert("xss")</script> ${HEADLINE_START_SENTINEL}Café${HEADLINE_END_SENTINEL} & <img onerror=1>`;
    const { plain, html } = formatHeadlineSnippet(raw);
    expect(plain).toBe('<script>alert("xss")</script> Café & <img onerror=1>');
    expect(html).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; <mark>Café</mark> &amp; &lt;img onerror=1&gt;',
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });
});

describe('P-M18-01: PostgresSearchAdapter Algorithmic Overhaul, EXPLAIN Index Plans, Cursor Pagination, Facets & Zero-Leak ACLs', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let authAdapter: BetterAuthAdapter;
  let searchAdapter: PostgresSearchAdapter;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);
    searchAdapter = new PostgresSearchAdapter(db, permissionsService);
    authAdapter = new BetterAuthAdapter({
      db,
      secret: 'yesson-p-m18-01-search-overhaul-test-secret-32-bytes',
      baseUrl: 'http://localhost:3001',
    });
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: DATABASE_URL,
        storageDriver: 'local-fs',
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      searchAdapter,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });
  }, 30_000);

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('block_projection').where('workspace_id', '=', wsId).execute();
      await db.deleteFrom('block').where('workspace_id', '=', wsId).execute();
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    if (createdUserIds.length > 0) {
      await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
    }
    await app?.close();
    await db?.destroy();
  }, 60_000);

  async function createTestWorkspace(name: string): Promise<string> {
    const wsId = createUuidV7();
    await db
      .insertInto('workspace')
      .values({ id: wsId, slug: `ws-m18-${wsId.slice(-12)}`, name })
      .execute();
    createdWorkspaceIds.push(wsId);
    return wsId;
  }

  async function signUp(prefix: string, name: string) {
    const email = `${prefix}-${createUuidV7().slice(-8)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'SearchOverhaul!2026', name },
    });
    expect(res.statusCode).toBe(201);
    const parsed = AuthSessionResponseSchema.parse(res.json());
    createdUserIds.push(parsed.user.id);
    return {
      userId: parsed.user.id,
      email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  it('verifies EXPLAIN index usage (GIN FTS separated from pg_trgm, zero full-table breadcrumb scans, B-Tree keyset browse, and capped total_is_estimate)', async () => {
    const wsId = await createTestWorkspace('MS-18 EXPLAIN Scale Workspace');

    // Seed 1,250 blocks (> TOTAL_COUNT_CAP = 1,000) + 2,500 block_projection rows in bulk
    // so PostgreSQL cost-based planner uses real index statistics (not tiny-table Seq Scans).
    const rootIds: string[] = [];
    const blockRows: Array<{
      id: string;
      workspace_id: string;
      parent_id: string | null;
      type: string;
      title: string;
      sort_key: string;
      created_at: Date;
      updated_at: Date;
    }> = [];
    const projRows: Array<{
      workspace_id: string;
      page_block_id: string;
      block_uuid: string;
      block_type: string;
      position: number;
      plain_text: string;
    }> = [];

    const baseTime = Date.parse('2026-06-01T00:00:00.000Z');
    const grandParentId = createUuidV7();
    const parentId = createUuidV7();
    const childId = createUuidV7();

    blockRows.push(
      {
        id: grandParentId,
        workspace_id: wsId,
        parent_id: null,
        type: 'page',
        title: 'Engineering Knowledge Base',
        sort_key: '000000',
        created_at: new Date(baseTime),
        updated_at: new Date(baseTime),
      },
      {
        id: parentId,
        workspace_id: wsId,
        parent_id: grandParentId,
        type: 'page',
        title: 'Search Infrastructure',
        sort_key: '000001',
        created_at: new Date(baseTime + 1000),
        updated_at: new Date(baseTime + 1000),
      },
      {
        id: childId,
        workspace_id: wsId,
        parent_id: parentId,
        type: 'page',
        title: 'Quantum Indexing Architecture',
        sort_key: '000002',
        created_at: new Date(baseTime + 2000),
        updated_at: new Date(baseTime + 2000),
      },
    );
    projRows.push({
      workspace_id: wsId,
      page_block_id: childId,
      block_uuid: createUuidV7(),
      block_type: 'paragraph',
      position: 1,
      plain_text: 'Detailed quantum bitmap index architecture for enterprise search workloads.',
    });

    // Seed 3,000 blocks so PostgreSQL's planner naturally selects GIN FTS, pg_trgm,
    // block_pkey (recursive breadcrumb CTE), and B-Tree browse indexes on a fresh empty CI DB,
    // while keeping block_projection at 2,495 rows for fast GIN index teardown.
    for (let i = 0; i < 2997; i += 1) {
      const id = createUuidV7();
      if (i < 20) rootIds.push(id);
      const ts = new Date(baseTime + (i + 10) * 1000);
      blockRows.push({
        id,
        workspace_id: wsId,
        parent_id: null,
        type: i % 5 === 0 ? 'row' : 'page',
        title: `Workspace Document ${i} — Operations Log ${i % 17}`,
        sort_key: String(i + 10).padStart(6, '0'),
        created_at: ts,
        updated_at: ts,
      });
      if (i < 1247) {
        projRows.push(
          {
            workspace_id: wsId,
            page_block_id: id,
            block_uuid: createUuidV7(),
            block_type: 'paragraph',
            position: 1,
            plain_text: `Standard operational note number ${i} covering deployment checklist item ${i % 41}.`,
          },
          {
            workspace_id: wsId,
            page_block_id: id,
            block_uuid: createUuidV7(),
            block_type: 'paragraph',
            position: 2,
            plain_text: `Secondary section for document ${i} with routine telemetry summary ${i % 29}.`,
          },
        );
      }
    }

    // Batch insert blocks and projections
    for (let i = 0; i < blockRows.length; i += 250) {
      await db
        .insertInto('block')
        .values(blockRows.slice(i, i + 250))
        .execute();
    }
    for (let i = 0; i < projRows.length; i += 500) {
      await db
        .insertInto('block_projection')
        .values(projRows.slice(i, i + 500))
        .execute();
    }

    // Flush GIN fastupdate pending lists without VACUUM table locks, then refresh planner stats
    await sql`SELECT gin_clean_pending_list('idx_block_title_unaccent_trgm'::regclass)`.execute(db);
    await sql`SELECT gin_clean_pending_list('idx_block_title_unaccent_fts'::regclass)`.execute(db);
    await sql`SELECT gin_clean_pending_list('idx_block_title_english_fts'::regclass)`.execute(db);
    await sql`SELECT gin_clean_pending_list('idx_block_projection_unaccent_trgm'::regclass)`.execute(
      db,
    );
    await sql`SELECT gin_clean_pending_list('idx_block_projection_unaccent_fts'::regclass)`.execute(
      db,
    );
    await sql`ANALYZE block`.execute(db);
    await sql`ANALYZE block_projection`.execute(db);

    // 1. Primary GIN FTS EXPLAIN: uses GIN FTS indexes, does NOT touch pg_trgm, zero Seq Scan
    const ftsPlan = await searchAdapter.explainSearchPlan({
      workspace_id: wsId,
      query: 'quantum architecture',
      limit: 20,
    });
    expect(ftsPlan.seqScanRelations).not.toContain('block');
    expect(ftsPlan.seqScanRelations).not.toContain('block_projection');
    expect(
      ftsPlan.indexesUsed.some((idx) =>
        [
          'idx_block_title_unaccent_fts',
          'idx_block_title_english_fts',
          'idx_block_projection_unaccent_fts',
          'idx_block_projection_fts',
        ].includes(idx),
      ),
      `Expected GIN FTS index in plan, got: ${JSON.stringify(ftsPlan.indexesUsed)}`,
    ).toBe(true);
    expect(ftsPlan.indexesUsed).not.toContain('idx_block_title_unaccent_trgm');
    expect(ftsPlan.indexesUsed).not.toContain('idx_block_projection_unaccent_trgm');

    // 2. Selective pg_trgm fuzzy fallback EXPLAIN: uses gin_trgm_ops indexes, zero Seq Scan
    const fuzzyPlan = await searchAdapter.explainSearchPlan(
      { workspace_id: wsId, query: 'quantm', limit: 20 },
      undefined,
      'fuzzy',
    );
    expect(fuzzyPlan.seqScanRelations).not.toContain('block');
    expect(fuzzyPlan.seqScanRelations).not.toContain('block_projection');
    expect(
      fuzzyPlan.indexesUsed.some(
        (idx) =>
          idx === 'idx_block_title_unaccent_trgm' || idx === 'idx_block_projection_unaccent_trgm',
      ),
      `Expected pg_trgm GIN index in fuzzy plan, got: ${JSON.stringify(fuzzyPlan.indexesUsed)}`,
    ).toBe(true);

    // 3. Bounded recursive ancestor breadcrumb CTE EXPLAIN: uses block_pkey, ZERO full-table Seq Scan
    const breadcrumbPlan = await searchAdapter.explainBreadcrumbPlan(wsId, [
      childId,
      ...rootIds.slice(0, 15),
    ]);
    expect(breadcrumbPlan.seqScanRelations).not.toContain('block');
    expect(breadcrumbPlan.indexesUsed).toContain('block_pkey');

    // 4. Browse mode EXPLAIN: uses B-Tree index idx_block_workspace_updated_id, zero Seq Scan
    const browsePlan = await searchAdapter.explainSearchPlan({
      workspace_id: wsId,
      query: '',
      sort: 'edited_desc',
      limit: 20,
    });
    expect(browsePlan.seqScanRelations).not.toContain('block');
    expect(browsePlan.indexesUsed).toContain('idx_block_workspace_updated_id');

    // 5. Verify capped/estimated total count (`total_is_estimate = true` when > 1,000 matches)
    const browseRes = await searchAdapter.search({
      workspace_id: wsId,
      query: '',
      sort: 'edited_desc',
      limit: 20,
    });
    expect(browseRes.items).toHaveLength(20);
    expect(browseRes.has_more).toBe(true);
    expect(browseRes.next_cursor).toBeTruthy();
    expect(browseRes.total).toBe(1000);
    expect(browseRes.total_is_estimate).toBe(true);

    // 6. Verify bounded breadcrumb chain on deep nested hit
    const ftsRes = await searchAdapter.search({
      workspace_id: wsId,
      query: 'quantum architecture',
      limit: 20,
    });
    expect(ftsRes.used_fuzzy_fallback).toBe(false);
    expect(ftsRes.total).toBe(1);
    expect(ftsRes.total_is_estimate).toBe(false);
    expect(ftsRes.items[0]?.page_id).toBe(childId);
    expect(ftsRes.items[0]?.breadcrumb_titles).toEqual([
      'Engineering Knowledge Base',
      'Search Infrastructure',
    ]);
    expect(ftsRes.items[0]?.snippet_html).toContain('<mark>');
  }, 30_000);

  it('paginates deterministically via search_cursor across all 5 sort modes with microsecond ties and keeps offset backward-compatible', async () => {
    const wsId = await createTestWorkspace('MS-18 Cursor Pagination Workspace');
    const pageIds: string[] = [];

    // Create 11 pages where several share the EXACT same millisecond (differing only in microseconds)
    const sharedMsIso = '2026-08-15T12:00:00.500';
    for (let i = 0; i < 11; i += 1) {
      const id = createUuidV7();
      pageIds.push(id);
      const createdUs = `${sharedMsIso}${String(100 + i).padStart(3, '0')}Z`;
      const updatedUs = `${sharedMsIso}${String(500 + ((i * 7) % 11)).padStart(3, '0')}Z`;
      await db
        .insertInto('block')
        .values({
          id,
          workspace_id: wsId,
          type: 'page',
          title: i < 4 ? `Cursor Target Alpha ${i}` : `Cursor Spec Note ${i}`,
          sort_key: String(i).padStart(4, '0'),
          created_at: sql`${createdUs}::timestamptz` as unknown as Date,
          updated_at: sql`${updatedUs}::timestamptz` as unknown as Date,
        })
        .execute();
    }

    const sorts = [
      'relevance',
      'edited_desc',
      'edited_asc',
      'created_desc',
      'created_asc',
    ] as const;
    for (const sort of sorts) {
      const collectedIds: string[] = [];
      let cursor: string | null = null;
      let pagesFetched = 0;

      while (true) {
        const res = await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: {
            workspace_id: wsId,
            query: sort === 'relevance' ? 'Cursor' : '',
            sort,
            limit: 3,
            ...(cursor ? { search_cursor: cursor } : {}),
          },
        });
        expect(res.statusCode).toBe(200);
        const parsed = SearchResponseSchema.parse(res.json());
        expect(parsed.total).toBe(11);
        expect(parsed.total_is_estimate).toBe(false);
        for (const item of parsed.items) {
          collectedIds.push(item.page_id);
        }
        pagesFetched += 1;
        if (!parsed.has_more) {
          expect(parsed.next_cursor).toBeNull();
          break;
        }
        expect(parsed.next_cursor).toBeTruthy();
        cursor = parsed.next_cursor!;
        expect(pagesFetched).toBeLessThan(10);
      }

      // Exact coverage: 11 unique IDs, 0 duplicates, 0 skips
      expect(collectedIds).toHaveLength(11);
      expect(new Set(collectedIds).size).toBe(11);
      expect(new Set(collectedIds)).toEqual(new Set(pageIds));

      // Verify backward-compatible offset matches exact same order as cursor pagination
      const offsetRes = await app.inject({
        method: 'POST',
        url: '/internal/search',
        payload: {
          workspace_id: wsId,
          query: sort === 'relevance' ? 'Cursor' : '',
          sort,
          limit: 4,
          offset: 3,
        },
      });
      expect(offsetRes.statusCode).toBe(200);
      const offsetParsed = SearchResponseSchema.parse(offsetRes.json());
      expect(offsetParsed.items.map((i) => i.page_id)).toEqual(collectedIds.slice(3, 7));
    }

    // Malformed & sort-mismatched cursors return 400 validation_error
    const firstPage = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: '', sort: 'edited_desc', limit: 3 },
        })
      ).json(),
    );
    const mismatchRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      payload: {
        workspace_id: wsId,
        query: '',
        sort: 'created_asc',
        limit: 3,
        search_cursor: firstPage.next_cursor,
      },
    });
    expect(mismatchRes.statusCode).toBe(400);

    const malformedRes = await app.inject({
      method: 'GET',
      url: `/internal/search?workspace_id=${wsId}&search_cursor=invalid_cursor_payload`,
    });
    expect(malformedRes.statusCode).toBe(400);
  });

  it('supports quoted phrases, page-wide boolean negation, English stemming, diacritics, cross-field queries, selective pg_trgm typo fallback, facets & XSS-safe ts_headline snippets', async () => {
    const wsId = await createTestWorkspace('MS-18 Ranking & Facets Workspace');
    const tsEng = createUuidV7();
    const tsProduct = createUuidV7();
    const authorId = createUuidV7();

    const createPage = async (
      title: string,
      opts: {
        parentId?: string | null;
        teamspaceId?: string | null;
        properties?: Record<string, unknown>;
        bodyText?: string;
      } = {},
    ) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        payload: {
          workspace_id: wsId,
          title,
          parent_id: opts.parentId ?? null,
          teamspace_id: opts.teamspaceId ?? null,
          actor_id: authorId,
        },
      });
      expect(res.statusCode).toBe(201);
      const page = BlockSchema.parse(res.json());
      if (opts.properties) {
        await db
          .updateTable('block')
          .set({ properties: opts.properties })
          .where('id', '=', page.id)
          .execute();
      }
      if (opts.bodyText) {
        await db
          .insertInto('block_projection')
          .values({
            workspace_id: wsId,
            page_block_id: page.id,
            block_uuid: createUuidV7(),
            block_type: 'paragraph',
            position: 1,
            plain_text: opts.bodyText,
          })
          .execute();
      }
      return page;
    };

    const roadmapExact = await createPage('Q4 Planning Doc', {
      teamspaceId: tsProduct,
      properties: { tags: ['roadmap', 'priority-p0'] },
      bodyText: 'Our quarterly roadmap focuses on zero-downtime Postgres indexing.',
    });
    const roadmapScattered = await createPage('Q4 Scattered Review', {
      teamspaceId: tsProduct,
      bodyText: 'A quarterly review of the long-term roadmap and legacy systems.',
    });
    const roadmapLegacyBody = await createPage('Postgres Search Guide', {
      teamspaceId: tsEng,
      properties: { tags: ['engineering', 'postgres'] },
      bodyText: 'Avoid legacy offset queries when migrating to cursor pagination.',
    });
    const roadmapClean = await createPage('Postgres Search Architecture', {
      teamspaceId: tsEng,
      properties: { tags: ['engineering', 'postgres'] },
      bodyText: 'Running fast GIN bitmap scans across architectures with Café Crème Brûlée notes.',
    });
    const xssPage = await createPage('Security Telemetry', {
      teamspaceId: tsEng,
      bodyText: 'Payload <script>alert("xss")</script> & x < 10 triggers telemetry alert handler.',
    });
    const splitFieldPage = await createPage('Orion Observatory', {
      teamspaceId: tsEng,
      bodyText: 'Suborbital telemetry pipeline status report.',
    });

    // Create a Database + Row with select/multi_select properties to test type/tag/property facets
    const dbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      payload: {
        workspace_id: wsId,
        title: 'Launch Tasks DB',
        teamspace_id: tsEng,
        properties: [
          {
            name: 'Tags',
            type: 'multi_select',
            config: {
              options: [
                { id: 'opt-backend', name: 'Backend', color: 'blue' },
                { id: 'opt-urgent', name: 'Urgent', color: 'red' },
              ],
            },
          },
          {
            name: 'Stage',
            type: 'select',
            config: {
              options: [
                { id: 'st-shipped', name: 'Shipped', color: 'green' },
                { id: 'st-draft', name: 'Draft', color: 'gray' },
              ],
            },
          },
        ],
      },
    });
    expect(dbRes.statusCode).toBe(201);
    const collection = CollectionDetailSchema.parse(dbRes.json());
    const tagsProp = collection.properties.find((p) => p.name === 'Tags')!;
    const stageProp = collection.properties.find((p) => p.name === 'Stage')!;

    const rowRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${collection.id}/rows`,
      payload: {
        workspace_id: wsId,
        title: 'Ship Postgres Cursor Pagination',
        properties: {
          [tagsProp.id]: ['opt-backend', 'opt-urgent'],
          [stageProp.id]: 'st-shipped',
        },
      },
    });
    expect(rowRes.statusCode).toBe(201);
    const taskRow = DatabaseRowSchema.parse(rowRes.json());

    // 1. Quoted exact phrase: matches adjacent "quarterly roadmap", rejects scattered words
    const phraseRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: '"quarterly roadmap"' },
        })
      ).json(),
    );
    expect(phraseRes.items.map((i) => i.page_id)).toEqual([roadmapExact.id]);
    expect(phraseRes.items[0]?.snippet_html).toContain('<mark>quarterly</mark>');
    expect(phraseRes.items[0]?.snippet_html).toContain('<mark>roadmap</mark>');

    // 2. Boolean negation (-exclude): page-wide across BOTH title and body!
    //    `roadmapLegacyBody` has "Postgres" in title and "legacy" ONLY in body -> MUST be excluded!
    const negRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'postgres -legacy' },
        })
      ).json(),
    );
    const negIds = negRes.items.map((i) => i.page_id);
    expect(negIds).toContain(roadmapClean.id);
    expect(negIds).toContain(taskRow.id);
    expect(negIds).not.toContain(roadmapLegacyBody.id);
    expect(negIds).not.toContain(roadmapScattered.id);

    // 3. Language-aware English stemming ("architectures" matches "Architecture", "run" matches "Running")
    const stemRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'run architecture' },
        })
      ).json(),
    );
    expect(stemRes.items.map((i) => i.page_id)).toContain(roadmapClean.id);
    expect(stemRes.used_fuzzy_fallback).toBe(false);

    // 4. Diacritic-preserving ts_headline() snippet ("cafe" highlights original "Café")
    const diacriticRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'cafe' },
        })
      ).json(),
    );
    const cleanHit = diacriticRes.items.find((i) => i.page_id === roadmapClean.id);
    expect(cleanHit).toBeDefined();
    expect(cleanHit?.snippet_html).toContain('<mark>Café</mark>');

    // 5. Cross-field (title "Orion" + body "telemetry")
    const crossRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'orion telemetry' },
        })
      ).json(),
    );
    expect(crossRes.items.map((i) => i.page_id)).toContain(splitFieldPage.id);

    // 6. Selective pg_trgm typo fallback ("archtecture" / "observatory" typo "observatry")
    const typoRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'observatry' },
        })
      ).json(),
    );
    expect(typoRes.used_fuzzy_fallback).toBe(true);
    expect(typoRes.items.map((i) => i.page_id)).toContain(splitFieldPage.id);

    // 7. XSS-safe ts_headline(): <script> escaped, matched term highlighted with <mark>
    const xssRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'alert' },
        })
      ).json(),
    );
    const xssHit = xssRes.items.find((i) => i.page_id === xssPage.id);
    expect(xssHit).toBeDefined();
    expect(xssHit?.snippet_html).toContain('<mark>alert</mark>');
    expect(xssHit?.snippet_html).toContain('&quot;xss&quot;');
    expect(xssHit?.snippet_html).toContain('&amp;');
    expect(xssHit?.snippet_html).toContain('&lt;');
    expect(xssHit?.snippet_html).not.toContain('<script>');

    // 8. Type facet (`block_types`) via POST and GET
    const rowOnlyRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/search?workspace_id=${wsId}&q=postgres&block_types=row`,
        })
      ).json(),
    );
    expect(rowOnlyRes.items.map((i) => i.page_id)).toEqual([taskRow.id]);
    expect(rowOnlyRes.items[0]?.block_type).toBe('row');

    const dbOnlyRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'Launch', block_types: ['database'] },
        })
      ).json(),
    );
    expect(dbOnlyRes.items.map((i) => i.page_id)).toEqual([collection.block_id]);

    // 9. Tag facet (direct properties.tags AND DB multi_select option name)
    const directTagRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: '', tags: ['priority-p0'] },
        })
      ).json(),
    );
    expect(directTagRes.items.map((i) => i.page_id)).toEqual([roadmapExact.id]);

    const dbTagRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/search?workspace_id=${wsId}&tags=Backend,Urgent`,
        })
      ).json(),
    );
    expect(dbTagRes.items.map((i) => i.page_id)).toEqual([taskRow.id]);

    // 10. Property facet (by property name + option name AND by property UUID)
    const propFacetRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: {
            workspace_id: wsId,
            query: '',
            property_filters: [{ property_id: 'Stage', value: 'Shipped' }],
          },
        })
      ).json(),
    );
    expect(propFacetRes.items.map((i) => i.page_id)).toEqual([taskRow.id]);

    // 11. Teamspace facet
    const tsFacetRes = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          payload: { workspace_id: wsId, query: 'roadmap', teamspace_id: tsProduct },
        })
      ).json(),
    );
    expect(tsFacetRes.items.every((i) => i.teamspace_id === tsProduct)).toBe(true);
    expect(tsFacetRes.items.map((i) => i.page_id)).toContain(roadmapExact.id);
  });

  it('enforces zero-leak transactional PermissionsService SQL CTE ACL isolation including breadcrumb ancestor redaction, fuzzy fallback, and cursor pagination', async () => {
    const owner = await signUp('m18-owner', 'M18 Owner');
    const member = await signUp('m18-member', 'M18 Member');
    const guest = await signUp('m18-guest', 'M18 Guest');
    const outsider = await signUp('m18-outsider', 'M18 Outsider');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: owner.cookie },
      payload: { slug: `ws-m18-acl-${createUuidV7().slice(-10)}`, name: 'MS-18 ACL Workspace' },
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = (wsRes.json() as { id: string }).id;
    createdWorkspaceIds.push(wsId);

    await identityService.addMember({
      workspace_id: wsId,
      user_id: owner.userId,
      role: 'workspace_owner',
    });
    await identityService.addMember({
      workspace_id: wsId,
      user_id: member.userId,
      role: 'member',
    });

    const createPage = async (title: string, parentId: string | null = null, bodyText?: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        headers: { cookie: owner.cookie },
        payload: { workspace_id: wsId, parent_id: parentId, title },
      });
      expect(res.statusCode).toBe(201);
      const page = BlockSchema.parse(res.json());
      if (bodyText) {
        await db
          .insertInto('block_projection')
          .values({
            workspace_id: wsId,
            page_block_id: page.id,
            block_uuid: createUuidV7(),
            block_type: 'paragraph',
            position: 1,
            plain_text: bodyText,
          })
          .execute();
      }
      return page;
    };

    const SECRET_ANCESTOR = 'CANARY_BOARD_VAULT_M18';
    const SECRET_CHILD = 'CANARY_MERGER_MEMO_M18';

    const openPage = await createPage(
      'Public Handbook',
      null,
      'Open handbook for workspace members.',
    );
    const restrictedParent = await createPage(
      SECRET_ANCESTOR,
      null,
      'Top-secret executive acquisition strategy.',
    );
    const restrictedChild = await createPage(
      SECRET_CHILD,
      restrictedParent.id,
      'Confidential merger valuation figures.',
    );
    const guestShared = await createPage(
      'External Partner Brief',
      restrictedParent.id,
      'Shared deliverable for external partner review.',
    );
    const guestSharedChild = await createPage(
      'External Partner Appendix',
      guestShared.id,
      'Appendix details for external partner.',
    );

    // Restrict the parent vault so neither member nor guest can read it
    const restrictRes = await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${restrictedParent.id}/restrict-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, restrict_access: true },
    });
    expect(restrictRes.statusCode).toBe(200);

    // Invite guest ONLY to guestShared (which is a child of restrictedParent!)
    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${guestShared.id}/share/invite`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, email: guest.email, level: 'can_view' },
    });
    expect(inviteRes.statusCode).toBe(200);
    const invite = ShareInviteResultSchema.parse(inviteRes.json());
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/guest-invites/accept',
      headers: { cookie: guest.cookie },
      payload: { token: invite.invite_token! },
    });
    expect(acceptRes.statusCode).toBe(200);

    // 1. Owner sees everything including restricted ancestor breadcrumbs
    const ownerSearch = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: owner.cookie },
          payload: { workspace_id: wsId, query: 'External Partner' },
        })
      ).json(),
    );
    const ownerAppendix = ownerSearch.items.find((i) => i.page_id === guestSharedChild.id);
    expect(ownerAppendix?.breadcrumb_titles).toEqual([SECRET_ANCESTOR, 'External Partner Brief']);

    // 2. Guest sees ONLY guestShared + guestSharedChild, and NEVER sees restrictedParent in breadcrumbs!
    const guestSearch = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: guest.cookie },
          payload: { workspace_id: wsId, query: 'External Partner' },
        })
      ).json(),
    );
    expect(guestSearch.items.map((i) => i.page_id).sort()).toEqual(
      [guestShared.id, guestSharedChild.id].sort(),
    );
    const guestSharedHit = guestSearch.items.find((i) => i.page_id === guestShared.id);
    const guestAppendixHit = guestSearch.items.find((i) => i.page_id === guestSharedChild.id);
    expect(guestSharedHit?.breadcrumb_titles).toEqual([]);
    expect(guestAppendixHit?.breadcrumb_titles).toEqual(['External Partner Brief']);
    expect(JSON.stringify(guestSearch)).not.toContain(SECRET_ANCESTOR);
    expect(JSON.stringify(guestSearch)).not.toContain(SECRET_CHILD);

    // 3. Guest browse mode (empty query) returns ONLY the 2 shared pages, NOT openPage or restricted vault
    const guestBrowse = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: guest.cookie },
          payload: { workspace_id: wsId, query: '' },
        })
      ).json(),
    );
    expect(guestBrowse.items.map((i) => i.page_id).sort()).toEqual(
      [guestShared.id, guestSharedChild.id].sort(),
    );
    expect(guestBrowse.items.map((i) => i.page_id)).not.toContain(openPage.id);
    expect(JSON.stringify(guestBrowse)).not.toContain(SECRET_ANCESTOR);

    // 4. Member cannot find restricted pages via exact FTS, typo fuzzy fallback, or browse
    for (const probeQuery of [
      'CANARY_BOARD_VAULT_M18',
      'CANARY_MERGER',
      'valution',
      'acquisition',
      '',
    ]) {
      const memberRes = await app.inject({
        method: 'POST',
        url: '/internal/search',
        headers: { cookie: member.cookie },
        payload: { workspace_id: wsId, query: probeQuery },
      });
      expect(memberRes.statusCode).toBe(200);
      const parsed = SearchResponseSchema.parse(memberRes.json());
      expect(JSON.stringify(parsed.items)).not.toContain(SECRET_ANCESTOR);
      expect(JSON.stringify(parsed.items)).not.toContain(SECRET_CHILD);
      expect(parsed.items.map((i) => i.page_id)).not.toContain(restrictedParent.id);
      expect(parsed.items.map((i) => i.page_id)).not.toContain(restrictedChild.id);
    }

    // 5. Outsider sees strictly 0 pages across FTS, fuzzy fallback, and browse
    for (const probeQuery of ['Public Handbook', 'Handbok', 'External Partner', '']) {
      const outsiderRes = SearchResponseSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/internal/search',
            headers: { cookie: outsider.cookie },
            payload: { workspace_id: wsId, query: probeQuery },
          })
        ).json(),
      );
      expect(outsiderRes.items).toHaveLength(0);
      expect(outsiderRes.total).toBe(0);
    }

    // 6. P-M18-03 fast-path EXPLAIN regression: single-word prefix & boolean OR use GIN FTS
    //    with zero Seq Scan on block or block_projection, and body-only typo fallback works.
    const prefixPlan = await searchAdapter.explainSearchPlan(
      { workspace_id: wsId, query: 'handb', limit: 20 },
      { actorId: member.userId, enforceAcl: true },
    );
    expect(prefixPlan.seqScanRelations).not.toContain('block');
    expect(prefixPlan.seqScanRelations).not.toContain('block_projection');

    const orPlan = await searchAdapter.explainSearchPlan(
      { workspace_id: wsId, query: 'Public OR External', limit: 20 },
      { actorId: member.userId, enforceAcl: true },
    );
    expect(orPlan.seqScanRelations).not.toContain('block');
    expect(orPlan.seqScanRelations).not.toContain('block_projection');
  }, 30_000);
});
