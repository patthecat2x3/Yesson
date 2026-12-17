import {
  type IconCover,
  type SearchMatchSource,
  type SearchQuery,
  type SearchResponse,
  type SearchResultItem,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SearchAclOptions, SearchAdapter } from './adapter.js';

interface RawSearchRow {
  page_id: string;
  block_uuid: string | null;
  title: string;
  snippet: string;
  icon_cover: Record<string, unknown> | null;
  parent_id: string | null;
  teamspace_id: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  score: number | string;
  match_source: SearchMatchSource;
  total_count: string | number;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * PostgreSQL FTS + `pg_trgm` + `unaccent` SearchAdapter.
 * - Diacritic-aware and Unicode-safe (`yesson_unaccent` + `'simple'` FTS + `pg_trgm` + ILIKE fallback)
 * - Searches both `block.title` and `block_projection.plain_text`
 * - Supports all Notion filters: `title_only`, `created_by`, `in_page_id`, `teamspace_id`, `date_from`, `date_to`, `sort`
 * - Zero AI Q&A (`R1`)
 */
export class PostgresSearchAdapter implements SearchAdapter {
  readonly engine = 'postgres';

  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService?: PermissionsService,
  ) {}

  async search(input: SearchQuery, acl?: SearchAclOptions): Promise<SearchResponse> {
    const trimmed = input.query.trim();
    const hasQuery = trimmed.length > 0;
    const likePattern = `%${escapeLikePattern(trimmed)}%`;

    const orderByClause =
      input.sort === 'edited_desc'
        ? sql`m.updated_at DESC, m.score DESC, m.page_id DESC`
        : input.sort === 'edited_asc'
          ? sql`m.updated_at ASC, m.score DESC, m.page_id ASC`
          : input.sort === 'created_desc'
            ? sql`m.created_at DESC, m.score DESC, m.page_id DESC`
            : input.sort === 'created_asc'
              ? sql`m.created_at ASC, m.score DESC, m.page_id ASC`
              : sql`m.score DESC, m.updated_at DESC, m.page_id DESC`;

    const inPageCte = input.in_page_id
      ? sql`
        RECURSIVE scoped_pages AS (
          SELECT id
          FROM block
          WHERE workspace_id = ${input.workspace_id}::uuid
            AND id = ${input.in_page_id}::uuid
            AND deleted_at IS NULL
          UNION ALL
          SELECT child.id
          FROM block child
          INNER JOIN scoped_pages sp ON child.parent_id = sp.id
          WHERE child.workspace_id = ${input.workspace_id}::uuid
            AND child.deleted_at IS NULL
        )
      `
      : sql`
        scoped_pages AS (
          SELECT id
          FROM block
          WHERE workspace_id = ${input.workspace_id}::uuid
            AND deleted_at IS NULL
        )
      `;

    const filterConditions = [
      sql`b.workspace_id = ${input.workspace_id}::uuid`,
      sql`b.deleted_at IS NULL`,
      sql`b.id IN (SELECT id FROM scoped_pages)`,
    ];

    if (this.permissionsService && (acl?.enforceAcl || acl?.actorId !== undefined)) {
      const { subquery } = await this.permissionsService.getReadableBlocksSql(
        input.workspace_id,
        acl?.actorId ?? null,
      );
      filterConditions.push(sql`b.id IN ${subquery}`);
    }

    if (input.created_by) {
      filterConditions.push(sql`b.created_by = ${input.created_by}::uuid`);
    }
    if (input.teamspace_id) {
      filterConditions.push(sql`b.teamspace_id = ${input.teamspace_id}::uuid`);
    }
    if (input.date_from) {
      filterConditions.push(sql`b.updated_at >= ${input.date_from}::timestamptz`);
    }
    if (input.date_to) {
      filterConditions.push(sql`b.updated_at <= ${input.date_to}::timestamptz`);
    }

    const whereFilters = sql.join(filterConditions, sql` AND `);

    const result = hasQuery
      ? await sql<RawSearchRow>`
          WITH ${inPageCte},
          query_norm AS (
            SELECT
              lower(yesson_unaccent(${trimmed})) AS q_norm,
              websearch_to_tsquery('simple', yesson_unaccent(${trimmed})) AS tsq,
              lower(yesson_unaccent(${likePattern})) AS q_like
          ),
          title_hits AS (
            SELECT
              b.id AS page_id,
              (
                ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(b.title, ''))), q.tsq) * 4.0
                + similarity(lower(yesson_unaccent(coalesce(b.title, ''))), q.q_norm) * 3.0
                + CASE
                    WHEN lower(yesson_unaccent(coalesce(b.title, ''))) LIKE q.q_like ESCAPE '\\' THEN 2.0
                    ELSE 0.0
                  END
              ) AS title_score,
              (
                (q.tsq <> ''::tsquery AND to_tsvector('simple', yesson_unaccent(coalesce(b.title, ''))) @@ q.tsq)
                OR similarity(lower(yesson_unaccent(coalesce(b.title, ''))), q.q_norm) >= 0.25
                OR lower(yesson_unaccent(coalesce(b.title, ''))) LIKE q.q_like ESCAPE '\\'
              ) AS title_matched
            FROM block b
            CROSS JOIN query_norm q
            WHERE ${whereFilters}
          ),
          content_hits AS (
            SELECT DISTINCT ON (bp.page_block_id)
              bp.page_block_id AS page_id,
              bp.block_uuid,
              bp.plain_text,
              (
                ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(bp.plain_text, ''))), q.tsq) * 2.5
                + similarity(lower(yesson_unaccent(coalesce(bp.plain_text, ''))), q.q_norm) * 1.5
                + CASE
                    WHEN lower(yesson_unaccent(coalesce(bp.plain_text, ''))) LIKE q.q_like ESCAPE '\\' THEN 1.0
                    ELSE 0.0
                  END
              ) AS content_score
            FROM block_projection bp
            INNER JOIN block b
              ON b.id = bp.page_block_id
              AND b.workspace_id = bp.workspace_id
            CROSS JOIN query_norm q
            WHERE ${whereFilters}
              AND ${input.title_only ? sql`false` : sql`true`}
              AND bp.position > 0
              AND (
                (q.tsq <> ''::tsquery AND to_tsvector('simple', yesson_unaccent(coalesce(bp.plain_text, ''))) @@ q.tsq)
                OR similarity(lower(yesson_unaccent(coalesce(bp.plain_text, ''))), q.q_norm) >= 0.25
                OR lower(yesson_unaccent(coalesce(bp.plain_text, ''))) LIKE q.q_like ESCAPE '\\'
              )
            ORDER BY bp.page_block_id, content_score DESC, bp.position ASC
          ),
          merged AS (
            SELECT
              b.id AS page_id,
              ch.block_uuid,
              b.title,
              coalesce(left(ch.plain_text, 220), '') AS snippet,
              b.icon_cover,
              b.parent_id,
              b.teamspace_id,
              b.created_by,
              b.created_at,
              b.updated_at,
              (coalesce(CASE WHEN th.title_matched THEN th.title_score ELSE 0 END, 0) + coalesce(ch.content_score, 0)) AS score,
              CASE
                WHEN th.title_matched AND ch.page_id IS NOT NULL THEN 'both'
                WHEN th.title_matched THEN 'title'
                ELSE 'content'
              END AS match_source
            FROM block b
            INNER JOIN title_hits th ON th.page_id = b.id
            LEFT JOIN content_hits ch ON ch.page_id = b.id
            WHERE th.title_matched OR ch.page_id IS NOT NULL
          )
          SELECT
            m.*,
            count(*) OVER () AS total_count
          FROM merged m
          ORDER BY ${orderByClause}
          LIMIT ${input.limit}
          OFFSET ${input.offset}
        `.execute(this.db)
      : await sql<RawSearchRow>`
          WITH ${inPageCte},
          merged AS (
            SELECT
              b.id AS page_id,
              NULL::uuid AS block_uuid,
              b.title,
              coalesce((
                SELECT left(bp.plain_text, 220)
                FROM block_projection bp
                WHERE bp.workspace_id = b.workspace_id
                  AND bp.page_block_id = b.id
                  AND bp.position > 0
                  AND bp.plain_text <> ''
                ORDER BY bp.position ASC
                LIMIT 1
              ), '') AS snippet,
              b.icon_cover,
              b.parent_id,
              b.teamspace_id,
              b.created_by,
              b.created_at,
              b.updated_at,
              1.0::double precision AS score,
              'title'::text AS match_source
            FROM block b
            WHERE ${whereFilters}
          )
          SELECT
            m.*,
            count(*) OVER () AS total_count
          FROM merged m
          ORDER BY ${orderByClause}
          LIMIT ${input.limit}
          OFFSET ${input.offset}
        `.execute(this.db);

    const rows = result.rows;
    const total = rows.length > 0 ? Number(rows[0]!.total_count) : 0;

    // Resolve breadcrumb titles for matched pages in a single workspace query
    const breadcrumbsByPage = await this.buildBreadcrumbMap(
      input.workspace_id,
      rows.map((r) => r.page_id),
    );

    const items: SearchResultItem[] = rows.map((row) => ({
      page_id: row.page_id,
      block_uuid: row.block_uuid,
      title: row.title,
      snippet: row.snippet,
      icon_cover: (row.icon_cover ?? {}) as IconCover,
      parent_id: row.parent_id,
      teamspace_id: row.teamspace_id,
      created_by: row.created_by,
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at),
      score: Number(Number(row.score).toFixed(4)),
      match_source: row.match_source,
      breadcrumb_titles: breadcrumbsByPage.get(row.page_id) ?? [],
    }));

    return {
      items,
      total,
      query: trimmed,
      engine: this.engine,
    };
  }

  private async buildBreadcrumbMap(
    workspaceId: string,
    pageIds: string[],
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (pageIds.length === 0) {
      return map;
    }

    const allBlocks = await this.db
      .selectFrom('block')
      .select(['id', 'parent_id', 'title'])
      .where('workspace_id', '=', workspaceId)
      .where('deleted_at', 'is', null)
      .execute();

    const byId = new Map(allBlocks.map((b) => [b.id, b]));
    for (const pageId of pageIds) {
      const chain: string[] = [];
      let cur = byId.get(pageId)?.parent_id ?? null;
      const seen = new Set<string>([pageId]);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const parent = byId.get(cur);
        if (!parent) break;
        chain.unshift(parent.title || 'Untitled');
        cur = parent.parent_id;
      }
      map.set(pageId, chain);
    }
    return map;
  }
}
