import {
  type IconCover,
  type SearchMatchSource,
  type SearchPropertyFilter,
  type SearchQueryInput,
  type SearchResponse,
  type SearchResultItem,
  type SearchSort,
} from '@yesson/contracts';
import { type Kysely, type RawBuilder, type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import type { ResolvedActorContext } from '../identity/service.js';
import type { PermissionsService } from '../permissions/service.js';
import { buildAclCteBody, buildExplicitAccessSeedCte } from '../permissions/sql-predicates.js';
import type { SearchAclOptions, SearchAdapter } from './adapter.js';
import {
  type DecodedSearchCursor,
  HEADLINE_END_SENTINEL,
  HEADLINE_START_SENTINEL,
  type ParsedSearchQuery,
  decodeSearchCursor,
  encodeSearchCursor,
  escapeLikePattern,
  formatHeadlineSnippet,
  parseSearchQuery,
} from './query-parser.js';

const TOTAL_COUNT_CAP = 1000;
const MAX_BREADCRUMB_DEPTH = 32;
const MAX_SUBTREE_DEPTH = 64;
const MAX_BATCH_ITERATIONS = 5;
const FAST_PATH_PROBE_LIMIT = 200;
const FAST_PATH_CONTENT_PROBE_LIMIT = 800;

interface FtsProbeRow {
  page_id: string;
  block_uuid: string | null;
  plain_text: string | null;
  hit_score: string | number;
  hit_source: 'title' | 'content';
}

const HEADLINE_OPTIONS = `StartSel=${HEADLINE_START_SENTINEL}, StopSel=${HEADLINE_END_SENTINEL}, MaxWords=28, MinWords=10, ShortWord=2, HighlightAll=false, MaxFragments=2, FragmentDelimiter= … `;

interface RawCandidateRow {
  page_id: string;
  block_uuid: string | null;
  block_type: string;
  title: string;
  matched_plain_text: string | null;
  icon_cover: Record<string, unknown> | null;
  parent_id: string | null;
  teamspace_id: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  score: string | number;
  cursor_ts: string;
  match_source: SearchMatchSource;
}

interface RawBatchEnvelopeRow extends RawCandidateRow {
  raw_batch_size?: string | number;
  is_meta?: boolean;
}

interface PagedCandidatesResult {
  rows: RawCandidateRow[];
  hadRawMatches: boolean;
}

interface BreadcrumbRow {
  start_page_id: string;
  ancestor_id: string;
  ancestor_title: string;
  depth: number;
}

interface PropertyDefLookupRow {
  id: string;
  name: string;
  type: string;
  config: Record<string, unknown> | null;
}

interface NormalizedSearchInput {
  workspace_id: string;
  query: string;
  title_only: boolean;
  created_by: string | null;
  in_page_id: string | null;
  teamspace_id: string | null;
  date_from: string | null;
  date_to: string | null;
  block_types: string[];
  tags: string[];
  property_filters: SearchPropertyFilter[];
  fuzzy: boolean;
  sort: SearchSort;
  limit: number;
  offset: number;
  search_cursor: string | null;
}

export interface SearchExplainSummary {
  plan: unknown;
  nodeTypes: string[];
  indexesUsed: string[];
  seqScanRelations: string[];
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function uuidArraySql(ids: readonly string[]): RawBuilder<unknown> {
  if (ids.length === 0) {
    return sql`ARRAY[]::uuid[]`;
  }
  return sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`))}]::uuid[]`;
}

function textArraySql(values: readonly string[]): RawBuilder<unknown> {
  if (values.length === 0) {
    return sql`ARRAY[]::text[]`;
  }
  return sql`ARRAY[${sql.join(values.map((v) => sql`${v}`))}]::text[]`;
}

function normalizeInput(input: SearchQueryInput): NormalizedSearchInput {
  return {
    workspace_id: input.workspace_id,
    query: input.query ?? '',
    title_only: input.title_only ?? false,
    created_by: input.created_by ?? null,
    in_page_id: input.in_page_id ?? null,
    teamspace_id: input.teamspace_id ?? null,
    date_from: input.date_from ?? null,
    date_to: input.date_to ?? null,
    block_types: Array.from(new Set(input.block_types ?? [])),
    tags: Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))),
    property_filters: input.property_filters ?? [],
    fuzzy: input.fuzzy ?? true,
    sort: input.sort ?? 'relevance',
    limit: Math.max(1, Math.min(Math.trunc(input.limit ?? 20), 500)),
    offset: Math.max(0, Math.min(Math.trunc(input.offset ?? 0), 10000)),
    search_cursor: input.search_cursor ?? null,
  };
}

function collectPlanMetadata(planNode: unknown): {
  nodeTypes: Set<string>;
  indexesUsed: Set<string>;
  seqScanRelations: Set<string>;
} {
  const nodeTypes = new Set<string>();
  const indexesUsed = new Set<string>();
  const seqScanRelations = new Set<string>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (typeof rec['Node Type'] === 'string') {
      nodeTypes.add(rec['Node Type']);
      if (rec['Node Type'] === 'Seq Scan' && typeof rec['Relation Name'] === 'string') {
        seqScanRelations.add(rec['Relation Name']);
      }
    }
    if (typeof rec['Index Name'] === 'string') {
      indexesUsed.add(rec['Index Name']);
    }
    if (rec['Plan']) walk(rec['Plan']);
    if (Array.isArray(rec['Plans'])) walk(rec['Plans']);
  };

  walk(planNode);
  return { nodeTypes, indexesUsed, seqScanRelations };
}

function extractOptionEntries(
  config: Record<string, unknown> | null,
): Array<{ id: string; name: string }> {
  if (!config || !Array.isArray(config['options'])) {
    return [];
  }
  const out: Array<{ id: string; name: string }> = [];
  for (const opt of config['options']) {
    if (
      opt &&
      typeof opt === 'object' &&
      typeof (opt as Record<string, unknown>)['id'] === 'string' &&
      typeof (opt as Record<string, unknown>)['name'] === 'string'
    ) {
      out.push({
        id: (opt as Record<string, unknown>)['id'] as string,
        name: (opt as Record<string, unknown>)['name'] as string,
      });
    }
  }
  return out;
}

function buildOrderBySql(
  sort: SearchSort,
  alias: string,
  hasRelevance: boolean,
): RawBuilder<unknown> {
  const a = sql.raw(alias);
  switch (sort) {
    case 'edited_desc':
      return sql`${a}.updated_at DESC, ${a}.page_id DESC`;
    case 'edited_asc':
      return sql`${a}.updated_at ASC, ${a}.page_id ASC`;
    case 'created_desc':
      return sql`${a}.created_at DESC, ${a}.page_id DESC`;
    case 'created_asc':
      return sql`${a}.created_at ASC, ${a}.page_id ASC`;
    case 'relevance':
    default:
      return hasRelevance
        ? sql`${a}.score DESC, ${a}.updated_at DESC, ${a}.page_id DESC`
        : sql`${a}.updated_at DESC, ${a}.page_id DESC`;
  }
}

function buildBlockOrderBySql(sort: SearchSort, alias = 'b'): RawBuilder<unknown> {
  const a = sql.raw(alias);
  switch (sort) {
    case 'edited_asc':
      return sql`${a}.updated_at ASC, ${a}.id ASC`;
    case 'created_desc':
      return sql`${a}.created_at DESC, ${a}.id DESC`;
    case 'created_asc':
      return sql`${a}.created_at ASC, ${a}.id ASC`;
    case 'edited_desc':
    case 'relevance':
    default:
      return sql`${a}.updated_at DESC, ${a}.id DESC`;
  }
}

function buildCursorTsExpr(sort: SearchSort, alias: string): RawBuilder<unknown> {
  const a = sql.raw(alias);
  const col =
    sort === 'created_desc' || sort === 'created_asc' ? sql`${a}.created_at` : sql`${a}.updated_at`;
  return sql`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function buildKeysetPredicate(
  cursor: DecodedSearchCursor | null,
  sort: SearchSort,
  alias: string,
  hasRelevance: boolean,
  idColumn: 'page_id' | 'id' = 'page_id',
): RawBuilder<unknown> {
  if (!cursor) {
    return sql`true`;
  }
  const a = sql.raw(alias);
  const idCol = sql.raw(idColumn);
  switch (sort) {
    case 'edited_desc':
      return sql`(${a}.updated_at, ${a}.${idCol}) < (${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
    case 'edited_asc':
      return sql`(${a}.updated_at, ${a}.${idCol}) > (${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
    case 'created_desc':
      return sql`(${a}.created_at, ${a}.${idCol}) < (${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
    case 'created_asc':
      return sql`(${a}.created_at, ${a}.${idCol}) > (${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
    case 'relevance':
    default:
      if (!hasRelevance) {
        return sql`(${a}.updated_at, ${a}.${idCol}) < (${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
      }
      return sql`(${a}.score, ${a}.updated_at, ${a}.${idCol}) < (${cursor.score}::numeric, ${cursor.ts}::timestamptz, ${cursor.page_id}::uuid)`;
  }
}

function needsExplicitAclSeed(actor: ResolvedActorContext | null): boolean {
  return Boolean(actor && !actor.isLegacyOpenWorkspace && !actor.isNonGuestMember);
}

/**
 * High-scale PostgreSQL FTS + selective `pg_trgm` + `unaccent` SearchAdapter (`P-M18-01`).
 *
 * Key architectural guarantees (`ADR-0011`, `R1–R4`):
 * - Zero `O(N_workspace)` loads: breadcrumbs resolved via bounded recursive ancestor CTE over
 *   ONLY the returned page IDs (`<= limit`), with unreadable ancestors redacted under ACL.
 * - Index-optimal separated query plans: primary GIN FTS (`websearch_to_tsquery` `'simple'`
 *   unaccented + `'english'` stemmed + safe prefix tsquery) separated from selective `pg_trgm`
 *   fuzzy/typo fallback (`%` / `<%` on `gin_trgm_ops`).
 * - Keyset `search_cursor` pagination with microsecond timestamps and exact `numeric(18, 6)`
 *   scores (backward-compatible `offset` support) plus capped totals (`total_is_estimate`).
 * - Quoted phrases, page-wide boolean negation (`-exclude`), property/tag/type/teamspace
 *   facets, and XSS-safe `ts_headline()` `<mark>` snippets under transactional `PermissionsService`
 *   SQL CTE ACL isolation.
 * - Zero AI Q&A (`R1`).
 */
export class PostgresSearchAdapter implements SearchAdapter {
  readonly engine = 'postgres';

  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService?: PermissionsService,
  ) {}

  async search(rawInput: SearchQueryInput, acl?: SearchAclOptions): Promise<SearchResponse> {
    const input = normalizeInput(rawInput);
    const cursor = input.search_cursor ? decodeSearchCursor(input.search_cursor, input.sort) : null;
    const parsed = parseSearchQuery(input.query);
    const enforceAcl = Boolean(
      this.permissionsService && (acl?.enforceAcl || acl?.actorId !== undefined),
    );
    const actor = enforceAcl
      ? await this.permissionsService!.resolveActor(input.workspace_id, acl?.actorId ?? null)
      : null;

    return this.db.transaction().execute(async (trx) => {
      // Fast-path zero-leak short-circuit & scope-width probe for anonymous, guests,
      // and bots: avoid scanning >1,000-page explicit subtrees in every query while
      // still applying full canonical `acl_effective` filtering to every candidate.
      let useExplicitAclSeed = false;
      if (needsExplicitAclSeed(actor)) {
        const seedCheck = await sql<{ cnt: string }>`
          WITH RECURSIVE ${buildExplicitAccessSeedCte(actor!, 'acl_explicit_seed')}
          SELECT COUNT(*)::text AS cnt
          FROM (SELECT 1 FROM acl_explicit_seed LIMIT 1001) s
        `.execute(trx);
        const seedCount = Number(seedCheck.rows[0]?.cnt ?? 0);
        if (seedCount === 0) {
          return {
            items: [],
            total: 0,
            total_is_estimate: false,
            next_cursor: null,
            has_more: false,
            used_fuzzy_fallback: false,
            query: parsed.trimmed,
            engine: this.engine,
          };
        }
        useExplicitAclSeed = seedCount <= 1000;
      }

      const facetSql = await this.buildFacetFilterSql(trx, input, actor, useExplicitAclSeed);
      const effectiveOffset = cursor ? 0 : input.offset;
      const targetRows = effectiveOffset + input.limit + 1;

      let collected: RawCandidateRow[] = [];
      let hadRawFtsMatches = false;
      let usedFuzzyFallback = false;

      if (parsed.hasPositiveQuery) {
        // Tier 1: Fast GIN FTS (simple unaccented + english stemmed + safe prefix)
        const tier1 = await this.executePagedCandidates(
          trx,
          input,
          parsed,
          actor,
          facetSql,
          cursor,
          targetRows,
          'fts',
        );
        collected = tier1.rows;
        hadRawFtsMatches = tier1.hadRawMatches;

        // Tier 2: Cross-field GIN intersection (title + body) for unquoted multi-term queries
        // ONLY when Tier 1 found 0 raw workspace matches and no cursor/offset is active.
        if (
          !cursor &&
          effectiveOffset === 0 &&
          !input.title_only &&
          parsed.crossFieldSimpleTokens.length >= 2 &&
          collected.length === 0 &&
          !hadRawFtsMatches
        ) {
          const existingIds = new Set(collected.map((r) => r.page_id));
          const crossField = await this.executeCrossFieldFts(
            trx,
            input,
            parsed,
            actor,
            facetSql,
            Array.from(existingIds),
            input.limit - collected.length,
          );
          for (const row of crossField) {
            if (!existingIds.has(row.page_id)) {
              existingIds.add(row.page_id);
              collected.push(row);
            }
          }
        }

        // Tier 3: Selective two-stage title-first pg_trgm fuzzy / typo fallback ONLY when
        // Tier 1 + Tier 2 returned 0 matches (and Tier 1 did not already match ACL-hidden
        // workspace docs), fuzzy is enabled, no quotes, and on the first page.
        const shouldRunFuzzyFallback = collected.length === 0 && !hadRawFtsMatches;
        if (
          input.fuzzy &&
          !cursor &&
          effectiveOffset === 0 &&
          !parsed.hasQuotes &&
          !parsed.hasOr &&
          parsed.normalizedPositiveText.length >= 2 &&
          shouldRunFuzzyFallback
        ) {
          const existingIds = new Set(collected.map((r) => r.page_id));
          const fuzzyRows = await this.executeFuzzyFallback(
            trx,
            input,
            parsed,
            actor,
            facetSql,
            Array.from(existingIds),
            input.limit - collected.length,
          );
          if (fuzzyRows.length > 0) {
            usedFuzzyFallback = true;
            for (const row of fuzzyRows) {
              if (!existingIds.has(row.page_id)) {
                existingIds.add(row.page_id);
                collected.push(row);
              }
            }
          }
        }
      } else {
        // Browse mode (empty query or negation-only query) — pure B-Tree index scan on `block`
        const browse = await this.executePagedCandidates(
          trx,
          input,
          parsed,
          actor,
          facetSql,
          cursor,
          targetRows,
          'browse',
        );
        collected = browse.rows;
      }

      const sliced = effectiveOffset > 0 ? collected.slice(effectiveOffset) : collected;
      const hasMore = sliced.length > input.limit;
      const pageRows = hasMore ? sliced.slice(0, input.limit) : sliced;

      // Fast capped total count:
      // - Exact O(1) with zero extra SQL when on page 1 with no more rows
      // - Otherwise strictly capped at TOTAL_COUNT_CAP + 1 so Postgres stops early
      let total: number;
      let totalIsEstimate = false;
      if (!hasMore && !cursor && effectiveOffset === 0) {
        total = pageRows.length;
        totalIsEstimate = false;
      } else {
        const capped = await this.executeCappedCount(trx, input, parsed, actor, facetSql);
        total = Math.min(capped, TOTAL_COUNT_CAP);
        totalIsEstimate = capped > TOTAL_COUNT_CAP;
      }

      const nextCursor =
        hasMore && pageRows.length > 0
          ? encodeSearchCursor({
              v: 1,
              sort: input.sort,
              score: Number(pageRows[pageRows.length - 1]!.score).toFixed(6),
              ts: pageRows[pageRows.length - 1]!.cursor_ts,
              page_id: pageRows[pageRows.length - 1]!.page_id,
            })
          : null;

      // Final-row enrichment ONLY for the <= limit winning rows:
      // 1) Bounded recursive ancestor CTE for breadcrumbs (with ACL ancestor redaction)
      // 2) ts_headline() matched-term snippets (XSS-safe <mark> highlights)
      const winningPageIds = pageRows.map((r) => r.page_id);
      const [breadcrumbsByPage, snippetsByPage] = await Promise.all([
        this.buildBoundedBreadcrumbMap(trx, input.workspace_id, winningPageIds, actor),
        this.buildWinningSnippets(trx, input, parsed, pageRows),
      ]);

      const items: SearchResultItem[] = pageRows.map((row) => {
        const snip = snippetsByPage.get(row.page_id) ?? { plain: '', html: '' };
        return {
          page_id: row.page_id,
          block_uuid: row.block_uuid,
          block_type: row.block_type,
          title: row.title,
          snippet: snip.plain,
          snippet_html: snip.html,
          icon_cover: (row.icon_cover ?? {}) as IconCover,
          parent_id: row.parent_id,
          teamspace_id: row.teamspace_id,
          created_by: row.created_by,
          created_at: toIso(row.created_at),
          updated_at: toIso(row.updated_at),
          score: Number(Number(row.score).toFixed(4)),
          match_source: row.match_source,
          breadcrumb_titles: breadcrumbsByPage.get(row.page_id) ?? [],
        };
      });

      return {
        items,
        total,
        total_is_estimate: totalIsEstimate,
        next_cursor: nextCursor,
        has_more: hasMore,
        used_fuzzy_fallback: usedFuzzyFallback,
        query: parsed.trimmed,
        engine: this.engine,
      };
    });
  }

  /**
   * Diagnostic helper returning PostgreSQL `EXPLAIN (FORMAT JSON)` for the exact
   * production search SQL generated for `rawInput`. Used by automated plan tests.
   */
  async explainSearchPlan(
    rawInput: SearchQueryInput,
    acl?: SearchAclOptions,
    mode: 'auto' | 'fuzzy' = 'auto',
  ): Promise<SearchExplainSummary> {
    const input = normalizeInput(rawInput);
    const cursor = input.search_cursor ? decodeSearchCursor(input.search_cursor, input.sort) : null;
    const parsed = parseSearchQuery(input.query);
    const enforceAcl = Boolean(
      this.permissionsService && (acl?.enforceAcl || acl?.actorId !== undefined),
    );
    const actor = enforceAcl
      ? await this.permissionsService!.resolveActor(input.workspace_id, acl?.actorId ?? null)
      : null;

    return this.db.transaction().execute(async (trx) => {
      const facetSql = await this.buildFacetFilterSql(trx, input, actor);
      let querySql: RawBuilder<unknown>;
      if (mode === 'fuzzy') {
        await sql`SET LOCAL pg_trgm.word_similarity_threshold = 0.55`.execute(trx);
        querySql = this.buildFuzzyFallbackQuery(
          input,
          parsed,
          null,
          facetSql,
          [],
          Math.max(input.limit * 4, 100),
          'title',
        );
      } else if (parsed.hasPositiveQuery) {
        querySql = this.buildFtsProbeQuery(input, parsed, facetSql, FAST_PATH_PROBE_LIMIT + 1);
      } else {
        querySql = this.buildBrowseBatchQuery(
          input,
          parsed,
          actor,
          facetSql,
          cursor,
          Math.max(input.limit * 4, 200),
          input.limit + 1,
        );
      }

      const res = await sql<{ 'QUERY PLAN': unknown }>`EXPLAIN (FORMAT JSON) ${querySql}`.execute(
        trx,
      );
      const plan = res.rows[0]?.['QUERY PLAN'] ?? [];
      const meta = collectPlanMetadata(plan);
      return {
        plan,
        nodeTypes: Array.from(meta.nodeTypes),
        indexesUsed: Array.from(meta.indexesUsed),
        seqScanRelations: Array.from(meta.seqScanRelations),
      };
    });
  }

  /**
   * Diagnostic helper returning PostgreSQL `EXPLAIN (FORMAT JSON)` for the bounded
   * recursive ancestor breadcrumb CTE over `pageIds`.
   */
  async explainBreadcrumbPlan(
    workspaceId: string,
    pageIds: string[],
  ): Promise<SearchExplainSummary> {
    const querySql = this.buildBoundedBreadcrumbQuery(workspaceId, pageIds);
    const res = await sql<{ 'QUERY PLAN': unknown }>`EXPLAIN (FORMAT JSON) ${querySql}`.execute(
      this.db,
    );
    const plan = res.rows[0]?.['QUERY PLAN'] ?? [];
    const meta = collectPlanMetadata(plan);
    return {
      plan,
      nodeTypes: Array.from(meta.nodeTypes),
      indexesUsed: Array.from(meta.indexesUsed),
      seqScanRelations: Array.from(meta.seqScanRelations),
    };
  }

  // ---------------------------------------------------------------------------
  // Facet & Exclusion SQL Construction
  // ---------------------------------------------------------------------------

  private async buildFacetFilterSql(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    actor: ResolvedActorContext | null,
    useExplicitAclSeed = needsExplicitAclSeed(actor),
  ): Promise<{
    prefixCtes: RawBuilder<unknown>[];
    blockWhere: RawBuilder<unknown>;
    hasRecursivePrefix: boolean;
    hasExplicitAclSeed: boolean;
  }> {
    const prefixCtes: RawBuilder<unknown>[] = [];
    const conditions: RawBuilder<unknown>[] = [
      sql`b.workspace_id = ${input.workspace_id}::uuid`,
      sql`b.deleted_at IS NULL`,
    ];
    let hasRecursivePrefix = false;
    let hasExplicitAclSeed = false;

    if (input.in_page_id) {
      hasRecursivePrefix = true;
      prefixCtes.push(sql`
        scoped_pages AS (
          SELECT
            id,
            0 AS depth,
            ARRAY[id] AS path
          FROM block
          WHERE workspace_id = ${input.workspace_id}::uuid
            AND id = ${input.in_page_id}::uuid
            AND deleted_at IS NULL

          UNION ALL

          SELECT
            child.id,
            sp.depth + 1 AS depth,
            sp.path || child.id
          FROM block child
          INNER JOIN scoped_pages sp ON child.parent_id = sp.id
          WHERE child.workspace_id = ${input.workspace_id}::uuid
            AND child.deleted_at IS NULL
            AND sp.depth < ${MAX_SUBTREE_DEPTH}
            AND NOT (child.id = ANY(sp.path))
        )
      `);
      conditions.push(sql`b.id IN (SELECT id FROM scoped_pages)`);
    }

    if (useExplicitAclSeed && needsExplicitAclSeed(actor)) {
      hasRecursivePrefix = true;
      hasExplicitAclSeed = true;
      prefixCtes.push(buildExplicitAccessSeedCte(actor!, 'acl_explicit_seed'));
      conditions.push(sql`b.id IN (SELECT id FROM acl_explicit_seed)`);
    }

    if (input.created_by) {
      conditions.push(sql`b.created_by = ${input.created_by}::uuid`);
    }
    if (input.teamspace_id) {
      conditions.push(sql`b.teamspace_id = ${input.teamspace_id}::uuid`);
    }
    if (input.date_from) {
      conditions.push(sql`b.updated_at >= ${input.date_from}::timestamptz`);
    }
    if (input.date_to) {
      conditions.push(sql`b.updated_at <= ${input.date_to}::timestamptz`);
    }
    if (input.block_types.length > 0) {
      conditions.push(sql`b.type = ANY(${textArraySql(input.block_types)})`);
    }

    // Resolve property_def metadata only when tag or property facets are requested
    let propDefs: PropertyDefLookupRow[] = [];
    if (input.tags.length > 0 || input.property_filters.length > 0) {
      const rows = await trx
        .selectFrom('property_def')
        .select(['id', 'name', 'type', 'config'])
        .where('workspace_id', '=', input.workspace_id)
        .execute();
      propDefs = rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        config: (r.config ?? null) as Record<string, unknown> | null,
      }));
    }

    // Tag facet: supports both direct `block.properties->'tags'` and database
    // select / multi_select / status options using GIN-indexable `@>` JSONB containment.
    if (input.tags.length > 0) {
      const optionPropDefs = propDefs.filter(
        (p) => p.type === 'multi_select' || p.type === 'select' || p.type === 'status',
      );
      for (const rawTag of input.tags) {
        const tagLower = rawTag.toLowerCase();
        const tagBranches: RawBuilder<unknown>[] = [
          sql`b.properties @> ${JSON.stringify({ tags: [rawTag] })}::jsonb`,
          sql`b.properties @> ${JSON.stringify({ tags: rawTag })}::jsonb`,
        ];
        if (tagLower !== rawTag) {
          tagBranches.push(
            sql`b.properties @> ${JSON.stringify({ tags: [tagLower] })}::jsonb`,
            sql`b.properties @> ${JSON.stringify({ tags: tagLower })}::jsonb`,
          );
        }
        for (const def of optionPropDefs) {
          const opts = extractOptionEntries(def.config);
          for (const opt of opts) {
            if (opt.id === rawTag || opt.name.toLowerCase() === tagLower) {
              tagBranches.push(
                sql`b.properties @> ${JSON.stringify({ [def.id]: [opt.id] })}::jsonb`,
                sql`b.properties @> ${JSON.stringify({ [def.id]: opt.id })}::jsonb`,
              );
            }
          }
        }
        conditions.push(sql`(${sql.join(tagBranches, sql` OR `)})`);
      }
    }

    // Property facets: supports property UUID, property name, or direct JSONB key
    // using GIN-indexable `@>` JSONB containment.
    if (input.property_filters.length > 0) {
      const byId = new Map(propDefs.map((p) => [p.id, p]));
      const byName = new Map(propDefs.map((p) => [p.name.toLowerCase(), p]));

      for (const pf of input.property_filters) {
        const matchedDef = byId.get(pf.property_id) ?? byName.get(pf.property_id.toLowerCase());
        const targetKeys = Array.from(
          new Set(matchedDef ? [matchedDef.id, pf.property_id] : [pf.property_id]),
        );
        const rawValues =
          pf.values && pf.values.length > 0 ? pf.values : pf.value !== undefined ? [pf.value] : [];
        if (rawValues.length === 0) continue;

        const opts = matchedDef ? extractOptionEntries(matchedDef.config) : [];
        const branches: RawBuilder<unknown>[] = [];

        for (const rawVal of rawValues) {
          const candidateVals: Array<string | number | boolean> = [rawVal];
          if (typeof rawVal === 'string' && opts.length > 0) {
            const lowerVal = rawVal.toLowerCase();
            for (const opt of opts) {
              if (opt.id === rawVal || opt.name.toLowerCase() === lowerVal) {
                if (!candidateVals.includes(opt.id)) {
                  candidateVals.push(opt.id);
                }
              }
            }
          }
          for (const key of targetKeys) {
            for (const v of candidateVals) {
              branches.push(
                sql`b.properties @> ${JSON.stringify({ [key]: v })}::jsonb`,
                sql`b.properties @> ${JSON.stringify({ [key]: [v] })}::jsonb`,
              );
            }
          }
        }

        if (branches.length > 0) {
          conditions.push(sql`(${sql.join(branches, sql` OR `)})`);
        }
      }
    }

    return {
      prefixCtes,
      blockWhere: sql.join(conditions, sql` AND `),
      hasRecursivePrefix,
      hasExplicitAclSeed,
    };
  }

  private buildPageExclusionPredicate(
    parsed: ParsedSearchQuery,
    blockAlias = 'b',
  ): RawBuilder<unknown> {
    if (!parsed.hasExclusions) {
      return sql`true`;
    }
    const b = sql.raw(blockAlias);
    const excl = parsed.excludeWebsearch;
    return sql`(
      NOT (
        to_tsvector('simple', yesson_unaccent(coalesce(${b}.title, ''))) @@ websearch_to_tsquery('simple', yesson_unaccent(${excl}))
        OR to_tsvector('english', yesson_unaccent(coalesce(${b}.title, ''))) @@ websearch_to_tsquery('english', yesson_unaccent(${excl}))
      )
      AND NOT EXISTS (
        SELECT 1
        FROM block_projection ep
        WHERE ep.workspace_id = ${b}.workspace_id
          AND ep.page_block_id = ${b}.id
          AND (
            to_tsvector('simple', yesson_unaccent(coalesce(ep.plain_text, ''))) @@ websearch_to_tsquery('simple', yesson_unaccent(${excl}))
            OR ep.fts_vector @@ websearch_to_tsquery('english', ${excl})
          )
      )
    )`;
  }

  private buildTitleFtsPredicate(parsed: ParsedSearchQuery, alias = 'b'): RawBuilder<unknown> {
    const b = sql.raw(alias);
    const q = parsed.positiveWebsearch;
    const branches: RawBuilder<unknown>[] = [];
    if (parsed.prefixSimpleTsQuery) {
      // Prefix simple tsquery (`foo:* & bar:*`) is a strict superset of exact simple tsquery
      branches.push(
        sql`to_tsvector('simple', yesson_unaccent(coalesce(${b}.title, ''))) @@ to_tsquery('simple', ${parsed.prefixSimpleTsQuery})`,
      );
    } else {
      branches.push(
        sql`to_tsvector('simple', yesson_unaccent(coalesce(${b}.title, ''))) @@ websearch_to_tsquery('simple', yesson_unaccent(${q}))`,
      );
    }
    branches.push(
      sql`to_tsvector('english', yesson_unaccent(coalesce(${b}.title, ''))) @@ websearch_to_tsquery('english', yesson_unaccent(${q}))`,
    );
    return sql`(${sql.join(branches, sql` OR `)})`;
  }

  private buildBodyFtsPredicate(parsed: ParsedSearchQuery, alias = 'bp'): RawBuilder<unknown> {
    const bp = sql.raw(alias);
    const q = parsed.positiveWebsearch;
    const branches: RawBuilder<unknown>[] = [];
    if (parsed.prefixSimpleTsQuery) {
      branches.push(
        sql`to_tsvector('simple', yesson_unaccent(coalesce(${bp}.plain_text, ''))) @@ to_tsquery('simple', ${parsed.prefixSimpleTsQuery})`,
      );
    } else {
      branches.push(
        sql`to_tsvector('simple', yesson_unaccent(coalesce(${bp}.plain_text, ''))) @@ websearch_to_tsquery('simple', yesson_unaccent(${q}))`,
      );
    }
    branches.push(sql`${bp}.fts_vector @@ websearch_to_tsquery('english', ${q})`);
    return sql`(${sql.join(branches, sql` OR `)})`;
  }

  private buildTitleScoreExpr(parsed: ParsedSearchQuery, alias = 'b'): RawBuilder<unknown> {
    const b = sql.raw(alias);
    const q = parsed.positiveWebsearch;
    const qNorm = parsed.normalizedPositiveText;
    const qPrefixLike = `${escapeLikePattern(qNorm)}%`;

    const prefixRank = parsed.prefixSimpleTsQuery
      ? sql`+ ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(${b}.title, ''))), to_tsquery('simple', ${parsed.prefixSimpleTsQuery}), 32) * 2.0`
      : sql``;

    const exactBoost =
      qNorm.length > 0
        ? sql`+ CASE
            WHEN lower(yesson_unaccent(coalesce(${b}.title, ''))) = ${qNorm} THEN 12.0
            WHEN lower(yesson_unaccent(coalesce(${b}.title, ''))) LIKE ${qPrefixLike} ESCAPE '\\' THEN 6.0
            ELSE 0.0
          END`
        : sql``;

    return sql`(
      ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(${b}.title, ''))), websearch_to_tsquery('simple', yesson_unaccent(${q})), 32) * 5.0
      + ts_rank_cd(to_tsvector('english', yesson_unaccent(coalesce(${b}.title, ''))), websearch_to_tsquery('english', yesson_unaccent(${q})), 32) * 4.0
      ${prefixRank}
      ${exactBoost}
      + 1.0
    )`;
  }

  private buildBodyScoreExpr(parsed: ParsedSearchQuery, alias = 'bp'): RawBuilder<unknown> {
    const bp = sql.raw(alias);
    const q = parsed.positiveWebsearch;
    const prefixRank = parsed.prefixSimpleTsQuery
      ? sql`+ ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(${bp}.plain_text, ''))), to_tsquery('simple', ${parsed.prefixSimpleTsQuery}), 32) * 1.2`
      : sql``;

    return sql`(
      ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(${bp}.plain_text, ''))), websearch_to_tsquery('simple', yesson_unaccent(${q})), 32) * 3.0
      + ts_rank_cd(${bp}.fts_vector, websearch_to_tsquery('english', ${q}), 32) * 2.5
      ${prefixRank}
      + 0.25
    )`;
  }

  // ---------------------------------------------------------------------------
  // Tier 1 (GIN FTS) & Browse Paged Execution with Transactional Candidate-Scoped ACL
  // ---------------------------------------------------------------------------

  private buildFtsMergedCtes(
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasExplicitAclSeed?: boolean;
    },
  ): RawBuilder<unknown>[] {
    const ctes: RawBuilder<unknown>[] = [...facetSql.prefixCtes];
    const titlePred = this.buildTitleFtsPredicate(parsed, 'b');
    const titleScore = this.buildTitleScoreExpr(parsed, 'b');
    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');

    ctes.push(sql`
      title_hits AS (
        SELECT
          b.id AS page_id,
          ${titleScore} AS title_score
        FROM block b
        WHERE ${facetSql.blockWhere}
          AND ${titlePred}
      )
    `);

    if (!input.title_only) {
      const bodyPred = this.buildBodyFtsPredicate(parsed, 'bp');
      const bodyScore = this.buildBodyScoreExpr(parsed, 'bp');
      const bpScopePreds: RawBuilder<unknown>[] = [
        sql`bp.workspace_id = ${input.workspace_id}::uuid`,
        sql`bp.position > 0`,
      ];
      if (input.in_page_id) {
        bpScopePreds.push(sql`bp.page_block_id IN (SELECT id FROM scoped_pages)`);
      }
      if (facetSql.hasExplicitAclSeed) {
        bpScopePreds.push(sql`bp.page_block_id IN (SELECT id FROM acl_explicit_seed)`);
      }

      ctes.push(sql`
        content_hits AS MATERIALIZED (
          SELECT DISTINCT ON (bp.page_block_id)
            bp.page_block_id AS page_id,
            bp.block_uuid,
            bp.plain_text,
            ${bodyScore} AS content_score
          FROM block_projection bp
          WHERE ${sql.join(bpScopePreds, sql` AND `)}
            AND ${bodyPred}
          ORDER BY bp.page_block_id, content_score DESC, bp.position ASC
        ),
        candidate_ids AS (
          SELECT page_id FROM title_hits
          UNION
          SELECT page_id FROM content_hits
        ),
        merged_raw AS (
          SELECT
            b.id AS page_id,
            ch.block_uuid,
            b.type AS block_type,
            b.title,
            ch.plain_text AS matched_plain_text,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            round((coalesce(th.title_score, 0.0) + coalesce(ch.content_score, 0.0))::numeric, 6) AS score,
            CASE
              WHEN th.page_id IS NOT NULL AND ch.page_id IS NOT NULL THEN 'both'
              WHEN th.page_id IS NOT NULL THEN 'title'
              ELSE 'content'
            END AS match_source
          FROM candidate_ids ci
          INNER JOIN block b
            ON b.id = ci.page_id
           AND ${facetSql.blockWhere}
          LEFT JOIN title_hits th ON th.page_id = ci.page_id
          LEFT JOIN content_hits ch ON ch.page_id = ci.page_id
          WHERE ${exclPred}
        )
      `);
    } else {
      ctes.push(sql`
        merged_raw AS (
          SELECT
            b.id AS page_id,
            NULL::uuid AS block_uuid,
            b.type AS block_type,
            b.title,
            NULL::text AS matched_plain_text,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            round(th.title_score::numeric, 6) AS score,
            'title'::text AS match_source
          FROM title_hits th
          INNER JOIN block b
            ON b.id = th.page_id
           AND b.workspace_id = ${input.workspace_id}::uuid
           AND b.deleted_at IS NULL
          WHERE ${exclPred}
        )
      `);
    }

    return ctes;
  }

  private buildFtsBatchQuery(
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    cursor: DecodedSearchCursor | null,
    batchLimit: number,
    outerLimit: number,
  ): RawBuilder<unknown> {
    const ctes = this.buildFtsMergedCtes(input, parsed, facetSql);
    const keysetPred = buildKeysetPredicate(cursor, input.sort, 'm', true, 'page_id');
    const orderByM = buildOrderBySql(input.sort, 'm', true);
    const cursorTsM = buildCursorTsExpr(input.sort, 'm');

    if (!actor) {
      const withKw = facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`;
      return sql`
        ${withKw} ${sql.join(ctes, sql`, `)}
        SELECT
          m.*,
          ${cursorTsM} AS cursor_ts
        FROM merged_raw m
        WHERE ${keysetPred}
        ORDER BY ${orderByM}
        LIMIT ${outerLimit}
      `;
    }

    ctes.push(sql`
      raw_batch AS (
        SELECT
          m.*,
          ${cursorTsM} AS cursor_ts,
          row_number() OVER () AS _rn
        FROM (
          SELECT m.*
          FROM merged_raw m
          WHERE ${keysetPred}
          ORDER BY ${orderByM}
          LIMIT ${batchLimit}
        ) m
      )
    `);
    ctes.push(
      buildAclCteBody(actor, {
        candidateCte: { name: 'raw_batch', idColumn: 'page_id' },
      }),
    );

    return sql`
      WITH RECURSIVE ${sql.join(ctes, sql`, `)},
      raw_meta AS (
        SELECT count(*)::int AS raw_batch_size FROM raw_batch
      ),
      visible_hits AS (
        SELECT
          rb.page_id,
          rb.block_uuid,
          rb.block_type,
          rb.title,
          rb.matched_plain_text,
          rb.icon_cover,
          rb.parent_id,
          rb.teamspace_id,
          rb.created_by,
          rb.created_at,
          rb.updated_at,
          rb.score,
          rb.cursor_ts,
          rb.match_source,
          rb._rn
        FROM raw_batch rb
        INNER JOIN acl_effective ae
          ON ae.target_id = rb.page_id
         AND ae.effective_rank >= 1
        ORDER BY rb._rn ASC
        LIMIT ${outerLimit}
      )
      SELECT
        vh.page_id,
        vh.block_uuid,
        vh.block_type,
        vh.title,
        vh.matched_plain_text,
        vh.icon_cover,
        vh.parent_id,
        vh.teamspace_id,
        vh.created_by,
        vh.created_at,
        vh.updated_at,
        vh.score,
        vh.cursor_ts,
        vh.match_source,
        rm.raw_batch_size,
        false AS is_meta
      FROM visible_hits vh
      CROSS JOIN raw_meta rm
      UNION ALL
      SELECT
        tail.page_id,
        NULL::uuid AS block_uuid,
        ''::text AS block_type,
        ''::text AS title,
        NULL::text AS matched_plain_text,
        NULL::jsonb AS icon_cover,
        NULL::uuid AS parent_id,
        NULL::uuid AS teamspace_id,
        NULL::uuid AS created_by,
        tail.created_at,
        tail.updated_at,
        tail.score,
        tail.cursor_ts,
        'title'::text AS match_source,
        rm.raw_batch_size,
        true AS is_meta
      FROM (
        SELECT page_id, created_at, updated_at, score, cursor_ts
        FROM raw_batch
        ORDER BY _rn DESC
        LIMIT 1
      ) tail
      CROSS JOIN raw_meta rm
    `;
  }

  private buildBrowseBatchQuery(
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    cursor: DecodedSearchCursor | null,
    batchLimit: number,
    outerLimit: number,
  ): RawBuilder<unknown> {
    const keysetPred = buildKeysetPredicate(cursor, input.sort, 'b', false, 'id');
    const orderByB = buildBlockOrderBySql(input.sort, 'b');
    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');
    const cursorTsB = buildCursorTsExpr(input.sort, 'b');

    if (!actor) {
      const prefix =
        facetSql.prefixCtes.length > 0
          ? sql`${facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`} ${sql.join(facetSql.prefixCtes, sql`, `)}`
          : sql``;
      return sql`
        ${prefix}
        SELECT
          b.id AS page_id,
          NULL::uuid AS block_uuid,
          b.type AS block_type,
          b.title,
          NULL::text AS matched_plain_text,
          b.icon_cover,
          b.parent_id,
          b.teamspace_id,
          b.created_by,
          b.created_at,
          b.updated_at,
          1.000000::numeric AS score,
          ${cursorTsB} AS cursor_ts,
          'title'::text AS match_source
        FROM block b
        WHERE ${facetSql.blockWhere}
          AND ${exclPred}
          AND ${keysetPred}
        ORDER BY ${orderByB}
        LIMIT ${outerLimit}
      `;
    }

    const ctes: RawBuilder<unknown>[] = [
      ...facetSql.prefixCtes,
      sql`
        raw_batch AS (
          SELECT
            b.id AS page_id,
            NULL::uuid AS block_uuid,
            b.type AS block_type,
            b.title,
            NULL::text AS matched_plain_text,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            1.000000::numeric AS score,
            ${cursorTsB} AS cursor_ts,
            'title'::text AS match_source,
            row_number() OVER () AS _rn
          FROM (
            SELECT
              b.id,
              b.type,
              b.title,
              b.icon_cover,
              b.parent_id,
              b.teamspace_id,
              b.created_by,
              b.created_at,
              b.updated_at
            FROM block b
            WHERE ${facetSql.blockWhere}
              AND ${exclPred}
              AND ${keysetPred}
            ORDER BY ${orderByB}
            LIMIT ${batchLimit}
          ) b
        )
      `,
      buildAclCteBody(actor, {
        candidateCte: { name: 'raw_batch', idColumn: 'page_id' },
      }),
    ];

    return sql`
      WITH RECURSIVE ${sql.join(ctes, sql`, `)},
      raw_meta AS (
        SELECT count(*)::int AS raw_batch_size FROM raw_batch
      ),
      visible_hits AS (
        SELECT
          rb.page_id,
          rb.block_uuid,
          rb.block_type,
          rb.title,
          rb.matched_plain_text,
          rb.icon_cover,
          rb.parent_id,
          rb.teamspace_id,
          rb.created_by,
          rb.created_at,
          rb.updated_at,
          rb.score,
          rb.cursor_ts,
          rb.match_source,
          rb._rn
        FROM raw_batch rb
        INNER JOIN acl_effective ae
          ON ae.target_id = rb.page_id
         AND ae.effective_rank >= 1
        ORDER BY rb._rn ASC
        LIMIT ${outerLimit}
      )
      SELECT
        vh.page_id,
        vh.block_uuid,
        vh.block_type,
        vh.title,
        vh.matched_plain_text,
        vh.icon_cover,
        vh.parent_id,
        vh.teamspace_id,
        vh.created_by,
        vh.created_at,
        vh.updated_at,
        vh.score,
        vh.cursor_ts,
        vh.match_source,
        rm.raw_batch_size,
        false AS is_meta
      FROM visible_hits vh
      CROSS JOIN raw_meta rm
      UNION ALL
      SELECT
        tail.page_id,
        NULL::uuid AS block_uuid,
        ''::text AS block_type,
        ''::text AS title,
        NULL::text AS matched_plain_text,
        NULL::jsonb AS icon_cover,
        NULL::uuid AS parent_id,
        NULL::uuid AS teamspace_id,
        NULL::uuid AS created_by,
        tail.created_at,
        tail.updated_at,
        tail.score,
        tail.cursor_ts,
        'title'::text AS match_source,
        rm.raw_batch_size,
        true AS is_meta
      FROM (
        SELECT page_id, created_at, updated_at, score, cursor_ts
        FROM raw_batch
        ORDER BY _rn DESC
        LIMIT 1
      ) tail
      CROSS JOIN raw_meta rm
    `;
  }

  private buildFtsProbeQuery(
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    probeCap: number,
  ): RawBuilder<unknown> {
    const titlePred = this.buildTitleFtsPredicate(parsed, 'b');
    const titleScore = this.buildTitleScoreExpr(parsed, 'b');
    const prefix =
      facetSql.prefixCtes.length > 0
        ? sql`${facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`} ${sql.join(facetSql.prefixCtes, sql`, `)}`
        : sql``;

    if (input.title_only) {
      return sql`
        ${prefix}
        SELECT
          b.id AS page_id,
          NULL::uuid AS block_uuid,
          NULL::text AS plain_text,
          ${titleScore} AS hit_score,
          'title'::text AS hit_source
        FROM block b
        WHERE ${facetSql.blockWhere}
          AND ${titlePred}
        LIMIT ${probeCap}
      `;
    }

    const bodyPred = this.buildBodyFtsPredicate(parsed, 'bp');
    const bodyScore = this.buildBodyScoreExpr(parsed, 'bp');
    const bpScopePreds: RawBuilder<unknown>[] = [
      sql`bp.workspace_id = ${input.workspace_id}::uuid`,
      sql`bp.position > 0`,
    ];
    if (input.in_page_id) {
      bpScopePreds.push(sql`bp.page_block_id IN (SELECT id FROM scoped_pages)`);
    }
    if (facetSql.hasExplicitAclSeed) {
      bpScopePreds.push(sql`bp.page_block_id IN (SELECT id FROM acl_explicit_seed)`);
    }

    return sql`
      ${prefix}
      (
        SELECT
          b.id AS page_id,
          NULL::uuid AS block_uuid,
          NULL::text AS plain_text,
          ${titleScore} AS hit_score,
          'title'::text AS hit_source
        FROM block b
        WHERE ${facetSql.blockWhere}
          AND ${titlePred}
        LIMIT ${probeCap}
      )
      UNION ALL
      (
        SELECT
          bp.page_block_id AS page_id,
          bp.block_uuid,
          bp.plain_text,
          ${bodyScore} AS hit_score,
          'content'::text AS hit_source
        FROM block_projection bp
        WHERE ${sql.join(bpScopePreds, sql` AND `)}
          AND ${bodyPred}
        LIMIT ${FAST_PATH_CONTENT_PROBE_LIMIT + 1}
      )
    `;
  }

  private async hydrateExactFtsCandidates(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    probeRows: readonly FtsProbeRow[],
    cursor: DecodedSearchCursor | null,
    targetRows: number,
  ): Promise<PagedCandidatesResult> {
    const mergedById = new Map<
      string,
      {
        pageId: string;
        blockUuid: string | null;
        plainText: string | null;
        titleScore: number;
        contentScore: number;
        hasTitle: boolean;
        hasContent: boolean;
      }
    >();

    for (const row of probeRows) {
      const scoreNum = Number(row.hit_score);
      const existing = mergedById.get(row.page_id);
      if (!existing) {
        mergedById.set(row.page_id, {
          pageId: row.page_id,
          blockUuid: row.hit_source === 'content' ? row.block_uuid : null,
          plainText: row.hit_source === 'content' ? row.plain_text : null,
          titleScore: row.hit_source === 'title' ? scoreNum : 0,
          contentScore: row.hit_source === 'content' ? scoreNum : 0,
          hasTitle: row.hit_source === 'title',
          hasContent: row.hit_source === 'content',
        });
      } else if (row.hit_source === 'title') {
        existing.hasTitle = true;
        if (scoreNum > existing.titleScore) existing.titleScore = scoreNum;
      } else {
        existing.hasContent = true;
        if (scoreNum > existing.contentScore) {
          existing.contentScore = scoreNum;
          existing.blockUuid = row.block_uuid;
          existing.plainText = row.plain_text;
        }
      }
    }

    const entries = Array.from(mergedById.values());
    if (entries.length === 0) {
      return { rows: [], hadRawMatches: false };
    }

    const pageIds = entries.map((e) => e.pageId);
    const scoreStrs = entries.map((e) => (e.titleScore + e.contentScore).toFixed(6));
    const matchSources = entries.map((e) =>
      e.hasTitle && e.hasContent ? 'both' : e.hasTitle ? 'title' : 'content',
    );
    const metaByPageId = new Map(entries.map((e) => [e.pageId, e]));

    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');
    const keysetPred = buildKeysetPredicate(cursor, input.sort, 'm', true, 'page_id');
    const orderByM = buildOrderBySql(input.sort, 'm', true);
    const cursorTsB = buildCursorTsExpr(input.sort, 'b');

    const ctes: RawBuilder<unknown>[] = [
      ...facetSql.prefixCtes,
      sql`
        probe_scores AS (
          SELECT
            u.page_id,
            u.score::numeric(18, 6) AS score,
            u.match_source
          FROM unnest(
            ${uuidArraySql(pageIds)},
            ${textArraySql(scoreStrs)},
            ${textArraySql(matchSources)}
          ) AS u(page_id, score, match_source)
        ),
        hydrated AS (
          SELECT
            b.id AS page_id,
            b.type AS block_type,
            b.title,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            ps.score,
            ${cursorTsB} AS cursor_ts,
            ps.match_source
          FROM probe_scores ps
          INNER JOIN block b
            ON b.id = ps.page_id
           AND ${facetSql.blockWhere}
          WHERE ${exclPred}
        )
      `,
    ];

    if (!actor) {
      const withKw = facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`;
      const res = await sql<RawCandidateRow>`
        ${withKw} ${sql.join(ctes, sql`, `)}
        SELECT m.*
        FROM hydrated m
        WHERE ${keysetPred}
        ORDER BY ${orderByM}
        LIMIT ${targetRows}
      `.execute(trx);
      return {
        rows: res.rows.map((r) => {
          const meta = metaByPageId.get(r.page_id);
          return {
            ...r,
            block_uuid: meta?.blockUuid ?? null,
            matched_plain_text: meta?.plainText ?? null,
          };
        }),
        hadRawMatches: res.rows.length > 0,
      };
    }

    ctes.push(
      buildAclCteBody(actor, {
        candidateBlockIds: pageIds,
      }),
    );

    const res = await sql<RawBatchEnvelopeRow>`
      WITH RECURSIVE ${sql.join(ctes, sql`, `)},
      raw_meta AS (
        SELECT count(*)::int AS raw_batch_size FROM hydrated
      ),
      visible_hits AS (
        SELECT m.*
        FROM hydrated m
        INNER JOIN acl_effective ae
          ON ae.target_id = m.page_id
         AND ae.effective_rank >= 1
        WHERE ${keysetPred}
        ORDER BY ${orderByM}
        LIMIT ${targetRows}
      )
      SELECT
        vh.page_id,
        NULL::uuid AS block_uuid,
        vh.block_type,
        vh.title,
        NULL::text AS matched_plain_text,
        vh.icon_cover,
        vh.parent_id,
        vh.teamspace_id,
        vh.created_by,
        vh.created_at,
        vh.updated_at,
        vh.score,
        vh.cursor_ts,
        vh.match_source,
        rm.raw_batch_size,
        false AS is_meta
      FROM visible_hits vh
      CROSS JOIN raw_meta rm
      UNION ALL
      SELECT
        NULL::uuid AS page_id,
        NULL::uuid AS block_uuid,
        ''::text AS block_type,
        ''::text AS title,
        NULL::text AS matched_plain_text,
        NULL::jsonb AS icon_cover,
        NULL::uuid AS parent_id,
        NULL::uuid AS teamspace_id,
        NULL::uuid AS created_by,
        now() AS created_at,
        now() AS updated_at,
        0::numeric AS score,
        ''::text AS cursor_ts,
        'title'::text AS match_source,
        rm.raw_batch_size,
        true AS is_meta
      FROM raw_meta rm
    `.execute(trx);

    let rawCount = 0;
    const rows: RawCandidateRow[] = [];
    for (const row of res.rows) {
      if (row.is_meta) {
        rawCount = Number(row.raw_batch_size ?? 0);
        continue;
      }
      const meta = metaByPageId.get(row.page_id);
      rows.push({
        ...row,
        block_uuid: meta?.blockUuid ?? null,
        matched_plain_text: meta?.plainText ?? null,
      });
    }
    return { rows, hadRawMatches: rawCount > 0 };
  }

  private async executePagedCandidates(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    initialCursor: DecodedSearchCursor | null,
    targetRows: number,
    mode: 'fts' | 'browse',
  ): Promise<PagedCandidatesResult> {
    // Fast-path for selective FTS queries (<= FAST_PATH_PROBE_LIMIT hits per index):
    // Probes GIN FTS indexes directly without joining `block` or `acl_ancestors` to an
    // un-bounded CTE, then hydrates + ACL-verifies ONLY the exact matching UUIDs via
    // `block_pkey` index lookups (eliminating Postgres planner 300k-row `Seq Scan on block`
    // caused by prefix-query cardinality overestimation). Broad queries (> 200 hits) fall
    // through transparently to the full sorted `buildFtsBatchQuery` loop.
    if (mode === 'fts') {
      const probeCap = FAST_PATH_PROBE_LIMIT + 1;
      const probeSql = this.buildFtsProbeQuery(input, parsed, facetSql, probeCap);
      const probeRes = await sql<FtsProbeRow>`${probeSql}`.execute(trx);

      let titleHits = 0;
      let contentHits = 0;
      for (const r of probeRes.rows) {
        if (r.hit_source === 'title') titleHits += 1;
        else contentHits += 1;
      }

      if (titleHits === 0 && contentHits === 0) {
        return { rows: [], hadRawMatches: false };
      }

      if (titleHits <= FAST_PATH_PROBE_LIMIT && contentHits <= FAST_PATH_CONTENT_PROBE_LIMIT) {
        return this.hydrateExactFtsCandidates(
          trx,
          input,
          parsed,
          actor,
          facetSql,
          probeRes.rows,
          initialCursor,
          targetRows,
        );
      }
    }

    // Without ACL, one single SQL query returns the exact `targetRows` slice directly
    if (!actor) {
      const q =
        mode === 'fts'
          ? this.buildFtsBatchQuery(
              input,
              parsed,
              null,
              facetSql,
              initialCursor,
              targetRows,
              targetRows,
            )
          : this.buildBrowseBatchQuery(
              input,
              parsed,
              null,
              facetSql,
              initialCursor,
              targetRows,
              targetRows,
            );
      const res = await sql<RawCandidateRow>`${q}`.execute(trx);
      return { rows: res.rows, hadRawMatches: res.rows.length > 0 };
    }

    // With ACL: evaluate canonical PermissionsService SQL CTE strictly on bounded
    // candidate batches inside the same transaction. The single-query `is_meta` tail row
    // returns both `raw_batch_size` and the internal keyset tail in ONE query even when
    // ACL filters every row out, eliminating duplicate FTS re-execution.
    const collected: RawCandidateRow[] = [];
    const seen = new Set<string>();
    let hadRawMatches = false;
    let batchCursor = initialCursor;
    let batchSize = Math.max(targetRows * 4, mode === 'fts' ? 400 : 200);

    for (let iter = 0; iter < MAX_BATCH_ITERATIONS && collected.length < targetRows; iter += 1) {
      const remaining = targetRows - collected.length;
      const q =
        mode === 'fts'
          ? this.buildFtsBatchQuery(
              input,
              parsed,
              actor,
              facetSql,
              batchCursor,
              batchSize,
              remaining,
            )
          : this.buildBrowseBatchQuery(
              input,
              parsed,
              actor,
              facetSql,
              batchCursor,
              batchSize,
              remaining,
            );

      const res = await sql<RawBatchEnvelopeRow>`${q}`.execute(trx);
      let metaRow: RawBatchEnvelopeRow | null = null;
      for (const row of res.rows) {
        if (row.is_meta) {
          metaRow = row;
          continue;
        }
        if (!seen.has(row.page_id)) {
          seen.add(row.page_id);
          collected.push(row);
        }
      }

      const rawCount = metaRow ? Number(metaRow.raw_batch_size ?? 0) : 0;
      if (rawCount > 0) {
        hadRawMatches = true;
      }

      if (collected.length >= targetRows) {
        break;
      }

      if (!metaRow || rawCount < batchSize) {
        break;
      }

      batchCursor = {
        v: 1,
        sort: input.sort,
        score: Number(metaRow.score).toFixed(6),
        ts: metaRow.cursor_ts,
        page_id: metaRow.page_id,
      };
      batchSize = Math.min(batchSize * 4, 8000);
    }

    return { rows: collected, hadRawMatches };
  }

  // ---------------------------------------------------------------------------
  // Tier 2: Cross-Field GIN Intersection (Title + Body Split Terms)
  // ---------------------------------------------------------------------------

  private async executeCrossFieldFts(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    excludePageIds: string[],
    needed: number,
  ): Promise<RawCandidateRow[]> {
    if (needed <= 0 || parsed.crossFieldSimpleTokens.length < 2) {
      return [];
    }

    const tokenCtes: RawBuilder<unknown>[] = [...facetSql.prefixCtes];
    const tokenNames: string[] = [];

    parsed.crossFieldSimpleTokens.forEach((tok, idx) => {
      const cteName = `cf_tok_${idx}`;
      tokenNames.push(cteName);
      const tsq = tok.length >= 3 ? `${tok}:*` : tok;
      tokenCtes.push(sql`
        ${sql.raw(cteName)} AS (
          SELECT b.id AS page_id
          FROM block b
          WHERE ${facetSql.blockWhere}
            AND (
              to_tsvector('simple', yesson_unaccent(coalesce(b.title, ''))) @@ to_tsquery('simple', ${tsq})
              OR to_tsvector('english', yesson_unaccent(coalesce(b.title, ''))) @@ websearch_to_tsquery('english', ${tok})
            )
          UNION
          SELECT bp.page_block_id AS page_id
          FROM block_projection bp
          INNER JOIN block b
            ON b.id = bp.page_block_id
           AND b.workspace_id = bp.workspace_id
          WHERE bp.workspace_id = ${input.workspace_id}::uuid
            AND bp.position > 0
            AND ${facetSql.blockWhere}
            AND (
              to_tsvector('simple', yesson_unaccent(coalesce(bp.plain_text, ''))) @@ to_tsquery('simple', ${tsq})
              OR bp.fts_vector @@ websearch_to_tsquery('english', ${tok})
            )
        )
      `);
    });

    const first = tokenNames[0]!;
    const intersects = tokenNames
      .slice(1)
      .map(
        (n) => sql`INNER JOIN ${sql.raw(n)} ON ${sql.raw(n)}.page_id = ${sql.raw(first)}.page_id`,
      );
    const exclAlready =
      excludePageIds.length > 0
        ? sql`AND NOT (b.id = ANY(${uuidArraySql(excludePageIds)}))`
        : sql``;
    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');
    const cursorTsB = buildCursorTsExpr(input.sort, 'b');
    const orWebsearch = parsed.crossFieldSimpleTokens.join(' OR ');

    tokenCtes.push(sql`
      cf_matched AS (
        SELECT ${sql.raw(first)}.page_id
        FROM ${sql.raw(first)}
        ${sql.join(intersects, sql` `)}
        LIMIT ${Math.max(needed * 4, 100)}
      ),
      raw_batch AS (
        SELECT
          b.id AS page_id,
          bp_best.block_uuid,
          b.type AS block_type,
          b.title,
          bp_best.plain_text AS matched_plain_text,
          b.icon_cover,
          b.parent_id,
          b.teamspace_id,
          b.created_by,
          b.created_at,
          b.updated_at,
          round((
            ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(b.title, ''))), websearch_to_tsquery('simple', yesson_unaccent(${orWebsearch})), 32) * 2.5
            + coalesce(bp_best.body_rank, 0.0) * 1.5
            + 0.6
          )::numeric, 6) AS score,
          ${cursorTsB} AS cursor_ts,
          CASE
            WHEN bp_best.block_uuid IS NOT NULL THEN 'both'
            ELSE 'title'
          END AS match_source
        FROM cf_matched cm
        INNER JOIN block b
          ON b.id = cm.page_id
         AND b.workspace_id = ${input.workspace_id}::uuid
         AND b.deleted_at IS NULL
        LEFT JOIN LATERAL (
          SELECT
            bp.block_uuid,
            bp.plain_text,
            ts_rank_cd(to_tsvector('simple', yesson_unaccent(coalesce(bp.plain_text, ''))), websearch_to_tsquery('simple', yesson_unaccent(${orWebsearch})), 32) AS body_rank
          FROM block_projection bp
          WHERE bp.workspace_id = b.workspace_id
            AND bp.page_block_id = b.id
            AND bp.position > 0
            AND (
              to_tsvector('simple', yesson_unaccent(coalesce(bp.plain_text, ''))) @@ websearch_to_tsquery('simple', yesson_unaccent(${orWebsearch}))
              OR bp.fts_vector @@ websearch_to_tsquery('english', ${orWebsearch})
            )
          ORDER BY body_rank DESC, bp.position ASC
          LIMIT 1
        ) bp_best ON true
        WHERE ${exclPred}
          ${exclAlready}
      )
    `);

    const orderByRb = buildOrderBySql(input.sort, 'rb', true);

    if (!actor) {
      const withKw = facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`;
      const res = await sql<RawCandidateRow>`
        ${withKw} ${sql.join(tokenCtes, sql`, `)}
        SELECT rb.*
        FROM raw_batch rb
        ORDER BY ${orderByRb}
        LIMIT ${needed}
      `.execute(trx);
      return res.rows;
    }

    tokenCtes.push(
      buildAclCteBody(actor, {
        candidateCte: { name: 'raw_batch', idColumn: 'page_id' },
      }),
    );
    const res = await sql<RawCandidateRow>`
      WITH RECURSIVE ${sql.join(tokenCtes, sql`, `)}
      SELECT rb.*
      FROM raw_batch rb
      INNER JOIN acl_effective ae
        ON ae.target_id = rb.page_id
       AND ae.effective_rank >= 1
      ORDER BY ${orderByRb}
      LIMIT ${needed}
    `.execute(trx);
    return res.rows;
  }

  // ---------------------------------------------------------------------------
  // Tier 3: Selective Two-Stage Title-First pg_trgm Fuzzy / Typo Fallback (`<%` GIN)
  // ---------------------------------------------------------------------------

  private buildFuzzyFallbackQuery(
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    excludePageIds: string[],
    needed: number,
    stage: 'title' | 'body' = 'title',
  ): RawBuilder<unknown> {
    const qNorm = parsed.normalizedPositiveText;
    const likePattern = `%${escapeLikePattern(qNorm)}%`;
    const useTrgm = qNorm.length >= 3;
    const useLike = parsed.hasCjkOrShortToken || !useTrgm;

    const exclAlready =
      excludePageIds.length > 0
        ? sql`AND NOT (b.id = ANY(${uuidArraySql(excludePageIds)}))`
        : sql``;
    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');

    const ctes: RawBuilder<unknown>[] = [...facetSql.prefixCtes];

    if (stage === 'title') {
      const titlePredBranches: RawBuilder<unknown>[] = [];
      if (useTrgm) {
        titlePredBranches.push(sql`${qNorm} <% lower(yesson_unaccent(coalesce(b.title, '')))`);
      }
      if (useLike) {
        titlePredBranches.push(
          sql`lower(yesson_unaccent(coalesce(b.title, ''))) LIKE ${likePattern} ESCAPE '\\'`,
        );
      }
      const titleFuzzyPred = sql`(${sql.join(titlePredBranches, sql` OR `)})`;

      ctes.push(sql`
        raw_batch AS (
          SELECT
            b.id AS page_id,
            NULL::uuid AS block_uuid,
            b.type AS block_type,
            b.title,
            NULL::text AS matched_plain_text,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            round((
              word_similarity(${qNorm}, lower(yesson_unaccent(coalesce(b.title, '')))) * 1.4
              + similarity(lower(yesson_unaccent(coalesce(b.title, ''))), ${qNorm}) * 0.6
            )::numeric, 6) AS score,
            ${buildCursorTsExpr(input.sort, 'b')} AS cursor_ts,
            'title'::text AS match_source
          FROM block b
          WHERE ${facetSql.blockWhere}
            ${exclAlready}
            AND ${titleFuzzyPred}
            AND ${exclPred}
          ORDER BY score DESC, b.updated_at DESC, b.id DESC
          LIMIT ${Math.max(needed * 4, 100)}
        )
      `);
    } else {
      const bodyPredBranches: RawBuilder<unknown>[] = [];
      if (useTrgm) {
        bodyPredBranches.push(sql`${qNorm} <% lower(yesson_unaccent(coalesce(bp.plain_text, '')))`);
      }
      if (useLike) {
        bodyPredBranches.push(
          sql`lower(yesson_unaccent(coalesce(bp.plain_text, ''))) LIKE ${likePattern} ESCAPE '\\'`,
        );
      }
      const bodyFuzzyPred = sql`(${sql.join(bodyPredBranches, sql` OR `)})`;

      const bpFuzzyScope: RawBuilder<unknown>[] = [
        sql`bp.workspace_id = ${input.workspace_id}::uuid`,
        sql`bp.position > 0`,
      ];
      if (input.in_page_id) {
        bpFuzzyScope.push(sql`bp.page_block_id IN (SELECT id FROM scoped_pages)`);
      }
      if (facetSql.hasExplicitAclSeed) {
        bpFuzzyScope.push(sql`bp.page_block_id IN (SELECT id FROM acl_explicit_seed)`);
      }

      ctes.push(sql`
        fuzzy_content_hits AS MATERIALIZED (
          SELECT DISTINCT ON (bp.page_block_id)
            bp.page_block_id AS page_id,
            bp.block_uuid,
            bp.plain_text,
            (word_similarity(${qNorm}, lower(yesson_unaccent(coalesce(bp.plain_text, '')))) * 0.75) AS content_score
          FROM block_projection bp
          WHERE ${sql.join(bpFuzzyScope, sql` AND `)}
            AND ${bodyFuzzyPred}
          ORDER BY bp.page_block_id, content_score DESC, bp.position ASC
        ),
        raw_batch AS (
          SELECT
            b.id AS page_id,
            ch.block_uuid,
            b.type AS block_type,
            b.title,
            ch.plain_text AS matched_plain_text,
            b.icon_cover,
            b.parent_id,
            b.teamspace_id,
            b.created_by,
            b.created_at,
            b.updated_at,
            round(ch.content_score::numeric, 6) AS score,
            ${buildCursorTsExpr(input.sort, 'b')} AS cursor_ts,
            'content'::text AS match_source
          FROM fuzzy_content_hits ch
          INNER JOIN block b
            ON b.id = ch.page_id
           AND ${facetSql.blockWhere}
          WHERE ${exclPred}
            ${exclAlready}
          ORDER BY score DESC, b.updated_at DESC, b.id DESC
          LIMIT ${Math.max(needed * 4, 100)}
        )
      `);
    }

    const orderByRb = buildOrderBySql(input.sort, 'rb', true);

    if (!actor) {
      const withKw = facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`;
      return sql`
        ${withKw} ${sql.join(ctes, sql`, `)}
        SELECT rb.*
        FROM raw_batch rb
        ORDER BY ${orderByRb}
        LIMIT ${needed}
      `;
    }

    ctes.push(
      buildAclCteBody(actor, {
        candidateCte: { name: 'raw_batch', idColumn: 'page_id' },
      }),
    );

    return sql`
      WITH RECURSIVE ${sql.join(ctes, sql`, `)},
      raw_meta AS (
        SELECT count(*)::int AS raw_batch_size FROM raw_batch
      ),
      visible_hits AS (
        SELECT rb.*
        FROM raw_batch rb
        INNER JOIN acl_effective ae
          ON ae.target_id = rb.page_id
         AND ae.effective_rank >= 1
        ORDER BY ${orderByRb}
        LIMIT ${needed}
      )
      SELECT
        vh.*,
        rm.raw_batch_size,
        false AS is_meta
      FROM visible_hits vh
      CROSS JOIN raw_meta rm
      UNION ALL
      SELECT
        tail.page_id,
        NULL::uuid AS block_uuid,
        ''::text AS block_type,
        ''::text AS title,
        NULL::text AS matched_plain_text,
        NULL::jsonb AS icon_cover,
        NULL::uuid AS parent_id,
        NULL::uuid AS teamspace_id,
        NULL::uuid AS created_by,
        tail.created_at,
        tail.updated_at,
        tail.score,
        tail.cursor_ts,
        'title'::text AS match_source,
        rm.raw_batch_size,
        true AS is_meta
      FROM (
        SELECT page_id, created_at, updated_at, score, cursor_ts
        FROM raw_batch
        LIMIT 1
      ) tail
      CROSS JOIN raw_meta rm
    `;
  }

  private async filterCandidateRowsByAcl(
    trx: Transaction<Database>,
    actor: ResolvedActorContext | null,
    rows: readonly RawCandidateRow[],
    needed: number,
  ): Promise<RawCandidateRow[]> {
    if (rows.length === 0) return [];
    if (!actor) return rows.slice(0, needed);

    const candidateIds = Array.from(new Set(rows.map((r) => r.page_id)));
    const aclCte = buildAclCteBody(actor, { candidateBlockIds: candidateIds });
    const aclRes = await sql<{ target_id: string }>`
      WITH RECURSIVE ${aclCte}
      SELECT target_id
      FROM acl_effective
      WHERE effective_rank >= 1
    `.execute(trx);
    const readable = new Set(aclRes.rows.map((r) => r.target_id));
    const filtered: RawCandidateRow[] = [];
    for (const row of rows) {
      if (readable.has(row.page_id)) {
        filtered.push(row);
        if (filtered.length >= needed) break;
      }
    }
    return filtered;
  }

  private async executeFuzzyFallback(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
    excludePageIds: string[],
    needed: number,
  ): Promise<RawCandidateRow[]> {
    if (needed <= 0) return [];
    await sql`SET LOCAL pg_trgm.word_similarity_threshold = 0.55`.execute(trx);

    const rawCap = Math.max(needed * 4, 100);

    // Stage 3a: Fast title-first pg_trgm lookup on `block.title`, followed by exact-ID
    // `block_pkey` transactional ACL evaluation (avoids planner Seq Scans & 1M-row body scans).
    const titleQuerySql = this.buildFuzzyFallbackQuery(
      input,
      parsed,
      null,
      facetSql,
      excludePageIds,
      rawCap,
      'title',
    );
    const titleRes = await sql<RawCandidateRow>`${titleQuerySql}`.execute(trx);
    if (titleRes.rows.length > 0 || input.title_only) {
      return this.filterCandidateRowsByAcl(trx, actor, titleRes.rows, needed);
    }

    // Stage 3b: Body pg_trgm fallback on `block_projection` ONLY when Stage 3a matched 0 titles
    const bodyQuerySql = this.buildFuzzyFallbackQuery(
      input,
      parsed,
      null,
      facetSql,
      excludePageIds,
      rawCap,
      'body',
    );
    const bodyRes = await sql<RawCandidateRow>`${bodyQuerySql}`.execute(trx);
    return this.filterCandidateRowsByAcl(trx, actor, bodyRes.rows, needed);
  }

  // ---------------------------------------------------------------------------
  // Capped Total Count (Replaces count(*) OVER () Full-Match Materialization)
  // ---------------------------------------------------------------------------

  private async executeCappedCount(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    actor: ResolvedActorContext | null,
    facetSql: {
      prefixCtes: RawBuilder<unknown>[];
      blockWhere: RawBuilder<unknown>;
      hasRecursivePrefix: boolean;
      hasExplicitAclSeed?: boolean;
    },
  ): Promise<number> {
    const capLimit = TOTAL_COUNT_CAP + 1;
    const exclPred = this.buildPageExclusionPredicate(parsed, 'b');

    if (!parsed.hasPositiveQuery) {
      if (!actor) {
        const prefix =
          facetSql.prefixCtes.length > 0
            ? sql`${facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`} ${sql.join(facetSql.prefixCtes, sql`, `)}`
            : sql``;
        const res = await sql<{ cnt: string | number }>`
          ${prefix}
          SELECT count(*) AS cnt
          FROM (
            SELECT b.id
            FROM block b
            WHERE ${facetSql.blockWhere}
              AND ${exclPred}
            LIMIT ${capLimit}
          ) capped
        `.execute(trx);
        return Number(res.rows[0]?.cnt ?? 0);
      }

      const ctes: RawBuilder<unknown>[] = [
        ...facetSql.prefixCtes,
        sql`
          capped_candidates AS (
            SELECT b.id AS page_id
            FROM block b
            WHERE ${facetSql.blockWhere}
              AND ${exclPred}
            LIMIT ${capLimit * 2}
          )
        `,
        buildAclCteBody(actor, {
          candidateCte: { name: 'capped_candidates', idColumn: 'page_id' },
        }),
      ];
      const res = await sql<{ cnt: string | number }>`
        WITH RECURSIVE ${sql.join(ctes, sql`, `)}
        SELECT count(*) AS cnt
        FROM (
          SELECT ae.target_id
          FROM acl_effective ae
          WHERE ae.effective_rank >= 1
          LIMIT ${capLimit}
        ) capped
      `.execute(trx);
      return Number(res.rows[0]?.cnt ?? 0);
    }

    // FTS capped count: union page IDs matching title/body GIN FTS, cap at capLimit
    const titlePred = this.buildTitleFtsPredicate(parsed, 'b');
    const ctes: RawBuilder<unknown>[] = [...facetSql.prefixCtes];

    if (!input.title_only) {
      const bodyPred = this.buildBodyFtsPredicate(parsed, 'bp');
      ctes.push(sql`
        count_ids AS (
          SELECT b.id AS page_id
          FROM block b
          WHERE ${facetSql.blockWhere}
            AND ${titlePred}
            AND ${exclPred}
          UNION
          SELECT bp.page_block_id AS page_id
          FROM block_projection bp
          INNER JOIN block b
            ON b.id = bp.page_block_id
           AND b.workspace_id = bp.workspace_id
          WHERE bp.workspace_id = ${input.workspace_id}::uuid
            AND bp.position > 0
            AND ${facetSql.blockWhere}
            AND ${bodyPred}
            AND ${exclPred}
        )
      `);
    } else {
      ctes.push(sql`
        count_ids AS (
          SELECT b.id AS page_id
          FROM block b
          WHERE ${facetSql.blockWhere}
            AND ${titlePred}
            AND ${exclPred}
        )
      `);
    }

    if (!actor) {
      const withKw = facetSql.hasRecursivePrefix ? sql`WITH RECURSIVE` : sql`WITH`;
      const res = await sql<{ cnt: string | number }>`
        ${withKw} ${sql.join(ctes, sql`, `)}
        SELECT count(*) AS cnt
        FROM (
          SELECT page_id FROM count_ids LIMIT ${capLimit}
        ) capped
      `.execute(trx);
      return Number(res.rows[0]?.cnt ?? 0);
    }

    ctes.push(sql`
      capped_candidates AS (
        SELECT page_id FROM count_ids LIMIT ${capLimit * 2}
      )
    `);
    ctes.push(
      buildAclCteBody(actor, {
        candidateCte: { name: 'capped_candidates', idColumn: 'page_id' },
      }),
    );

    const res = await sql<{ cnt: string | number }>`
      WITH RECURSIVE ${sql.join(ctes, sql`, `)}
      SELECT count(*) AS cnt
      FROM (
        SELECT ae.target_id
        FROM acl_effective ae
        WHERE ae.effective_rank >= 1
        LIMIT ${capLimit}
      ) capped
    `.execute(trx);
    return Number(res.rows[0]?.cnt ?? 0);
  }

  // ---------------------------------------------------------------------------
  // Final-Row Enrichment: ts_headline() Matched-Term Snippets
  // ---------------------------------------------------------------------------

  private async buildWinningSnippets(
    trx: Transaction<Database>,
    input: NormalizedSearchInput,
    parsed: ParsedSearchQuery,
    pageRows: RawCandidateRow[],
  ): Promise<Map<string, { plain: string; html: string }>> {
    const map = new Map<string, { plain: string; html: string }>();
    if (pageRows.length === 0) {
      return map;
    }

    // 1) For rows with no matched body text, fetch first non-empty body paragraph (only <= limit IDs)
    const missingBodyIds = pageRows
      .filter((r) => r.matched_plain_text === null)
      .map((r) => r.page_id);

    const fallbackBodyByPage = new Map<string, string>();
    if (missingBodyIds.length > 0 && !input.title_only) {
      const bodyRes = await sql<{ page_block_id: string; snippet_text: string }>`
        SELECT DISTINCT ON (bp.page_block_id)
          bp.page_block_id,
          left(bp.plain_text, 400) AS snippet_text
        FROM block_projection bp
        WHERE bp.workspace_id = ${input.workspace_id}::uuid
          AND bp.page_block_id = ANY(${uuidArraySql(missingBodyIds)})
          AND bp.position > 0
          AND bp.plain_text <> ''
        ORDER BY bp.page_block_id, bp.position ASC
      `.execute(trx);
      for (const row of bodyRes.rows) {
        fallbackBodyByPage.set(row.page_block_id, row.snippet_text);
      }
    }

    // Browse mode (no positive query): return clean escaped body previews
    if (!parsed.hasPositiveQuery) {
      for (const row of pageRows) {
        const rawText = (fallbackBodyByPage.get(row.page_id) ?? '').slice(0, 220);
        map.set(row.page_id, formatHeadlineSnippet(rawText));
      }
      return map;
    }

    // Positive query: compute ts_headline() ONLY on the <= limit winning rows in ONE batch SQL call
    const pageIds: string[] = [];
    const sourceTexts: string[] = [];
    for (const row of pageRows) {
      const sourceText =
        row.matched_plain_text !== null
          ? row.matched_plain_text
          : (fallbackBodyByPage.get(row.page_id) ?? '');
      if (sourceText.length > 0) {
        pageIds.push(row.page_id);
        sourceTexts.push(sourceText);
      } else {
        map.set(row.page_id, { plain: '', html: '' });
      }
    }

    if (pageIds.length > 0) {
      const q = parsed.positiveWebsearch;
      const prefixBranch = parsed.prefixSimpleTsQuery
        ? sql`
          WHEN position(${HEADLINE_START_SENTINEL} IN hl_prefix) > 0 THEN hl_prefix
        `
        : sql``;
      const prefixSelect = parsed.prefixSimpleTsQuery
        ? sql`, ts_headline(
            'public.yesson_simple_unaccent'::regconfig,
            src.body_text,
            to_tsquery('public.yesson_simple_unaccent'::regconfig, ${parsed.prefixSimpleTsQuery}),
            ${HEADLINE_OPTIONS}
          ) AS hl_prefix`
        : sql``;

      const hlRes = await sql<{ page_id: string; headline_raw: string }>`
        WITH src AS (
          SELECT
            u.page_id,
            u.body_text
          FROM unnest(${uuidArraySql(pageIds)}, ${textArraySql(sourceTexts)}) AS u(page_id, body_text)
        ),
        computed AS (
          SELECT
            src.page_id,
            src.body_text,
            ts_headline(
              'public.yesson_simple_unaccent'::regconfig,
              src.body_text,
              websearch_to_tsquery('public.yesson_simple_unaccent'::regconfig, ${q}),
              ${HEADLINE_OPTIONS}
            ) AS hl_simple,
            ts_headline(
              'public.yesson_english_unaccent'::regconfig,
              src.body_text,
              websearch_to_tsquery('public.yesson_english_unaccent'::regconfig, ${q}),
              ${HEADLINE_OPTIONS}
            ) AS hl_english
            ${prefixSelect}
          FROM src
        )
        SELECT
          page_id,
          CASE
            WHEN position(${HEADLINE_START_SENTINEL} IN hl_simple) > 0 THEN hl_simple
            WHEN position(${HEADLINE_START_SENTINEL} IN hl_english) > 0 THEN hl_english
            ${prefixBranch}
            ELSE left(body_text, 220)
          END AS headline_raw
        FROM computed
      `.execute(trx);

      for (const row of hlRes.rows) {
        map.set(row.page_id, formatHeadlineSnippet(row.headline_raw));
      }
    }

    return map;
  }

  // ---------------------------------------------------------------------------
  // Bounded Recursive Ancestor CTE for Breadcrumbs (Zero Full-Table Workspace Scan)
  // ---------------------------------------------------------------------------

  private buildBoundedBreadcrumbQuery(workspaceId: string, pageIds: string[]): RawBuilder<unknown> {
    return sql`
      WITH RECURSIVE ancestor_chain AS (
        SELECT
          b.id AS start_page_id,
          b.parent_id AS ancestor_id,
          1 AS depth,
          ARRAY[b.id] AS visited
        FROM block b
        WHERE b.workspace_id = ${workspaceId}::uuid
          AND b.id = ANY(${uuidArraySql(pageIds)})
          AND b.deleted_at IS NULL
          AND b.parent_id IS NOT NULL

        UNION ALL

        SELECT
          ac.start_page_id,
          p.parent_id AS ancestor_id,
          ac.depth + 1 AS depth,
          ac.visited || p.id
        FROM ancestor_chain ac
        INNER JOIN block p
          ON p.id = ac.ancestor_id
         AND p.workspace_id = ${workspaceId}::uuid
         AND p.deleted_at IS NULL
        WHERE p.parent_id IS NOT NULL
          AND ac.depth < ${MAX_BREADCRUMB_DEPTH}
          AND NOT (p.parent_id = ANY(ac.visited))
      )
      SELECT
        ac.start_page_id,
        p.id AS ancestor_id,
        p.title AS ancestor_title,
        ac.depth
      FROM ancestor_chain ac
      INNER JOIN block p
        ON p.id = ac.ancestor_id
       AND p.workspace_id = ${workspaceId}::uuid
       AND p.deleted_at IS NULL
      ORDER BY ac.start_page_id, ac.depth DESC
    `;
  }

  private async buildBoundedBreadcrumbMap(
    trx: Transaction<Database>,
    workspaceId: string,
    pageIds: string[],
    actor: ResolvedActorContext | null,
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (pageIds.length === 0) {
      return map;
    }

    const querySql = this.buildBoundedBreadcrumbQuery(workspaceId, pageIds);
    const res = await sql<BreadcrumbRow>`${querySql}`.execute(trx);
    if (res.rows.length === 0) {
      return map;
    }

    // Zero-leak ACL redaction: when ACL is active, verify readability of ONLY the
    // unique ancestor IDs (typically <= 50 rows) inside the same transaction so
    // unreadable parent titles (e.g. a guest's restricted parent) are never leaked.
    let readableAncestors: Set<string> | null = null;
    if (actor) {
      const uniqueAncestorIds = Array.from(new Set(res.rows.map((r) => r.ancestor_id)));
      const aclCte = buildAclCteBody(actor, { candidateBlockIds: uniqueAncestorIds });
      const aclRes = await sql<{ target_id: string }>`
        WITH RECURSIVE ${aclCte}
        SELECT target_id
        FROM acl_effective
        WHERE effective_rank >= 1
      `.execute(trx);
      readableAncestors = new Set(aclRes.rows.map((r) => r.target_id));
    }

    for (const row of res.rows) {
      if (readableAncestors && !readableAncestors.has(row.ancestor_id)) {
        continue;
      }
      const list = map.get(row.start_page_id) ?? [];
      list.push(row.ancestor_title || 'Untitled');
      map.set(row.start_page_id, list);
    }

    return map;
  }
}
