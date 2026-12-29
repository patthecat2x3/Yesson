import type { RagRetrievalFilter } from '@yesson/contracts';
import { type Kysely, type RawBuilder, type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { ResolvedActorContext } from '../identity/service.js';
import type { PermissionsService } from '../permissions/service.js';
import { buildAclCteBody, buildExplicitAccessSeedCte } from '../permissions/sql-predicates.js';
import {
  type ReadableAclScope,
  type UpsertRagChunkInput,
  type VectorSimilarityHit,
  type VectorSimilarityQuery,
  type VectorStore,
  assertReadableAclScope,
} from './interfaces.js';

export type PgVectorStorageMode = 'pgvector' | 'real_array';

const MAX_TOP_K = 200;
const MAX_SUBTREE_DEPTH = 64;
const NARROW_SCOPE_PAGE_THRESHOLD = 1000;
const DEFAULT_HNSW_EF_SEARCH = 64;
const DEFAULT_HNSW_MAX_SCAN_TUPLES = 100_000;

interface PgVectorHitRow {
  chunk_id: string;
  workspace_id: string;
  page_id: string;
  page_title: string;
  teamspace_id: string | null;
  start_block_uuid: string;
  end_block_uuid: string;
  heading_path: string[] | string;
  chunk_index: number;
  content: string;
  content_hash: string;
  token_estimate: number;
  similarity: number | string;
  updated_at: Date | string;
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

function assertFiniteVector(vector: readonly number[], label = 'vector'): number[] {
  if (!Array.isArray(vector) || vector.length < 1 || vector.length > 8192) {
    throw new HttpError(
      400,
      'validation_error',
      `${label} must contain between 1 and 8192 finite numbers`,
    );
  }
  const out: number[] = [];
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new HttpError(
        400,
        'validation_error',
        `${label} contains a non-finite number at index ${i}`,
      );
    }
    out.push(val);
  }
  return out;
}

export function formatPgVectorLiteral(vector: readonly number[]): string {
  const clean = assertFiniteVector(vector, 'embedding');
  return `[${clean.join(',')}]`;
}

function formatRealArraySql(vector: readonly number[]): RawBuilder<unknown> {
  const clean = assertFiniteVector(vector, 'embedding');
  return sql`ARRAY[${sql.join(clean.map((v) => sql`${v}::real`))}]::real[]`;
}

function needsExplicitAclSeed(actor: ResolvedActorContext): boolean {
  return !actor.isLegacyOpenWorkspace && !actor.isNonGuestMember;
}

function parseHeadingPath(raw: string[] | string): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((x): x is string => typeof x === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export interface BuildPgVectorQueryParams {
  readonly actor: ResolvedActorContext;
  readonly query: VectorSimilarityQuery;
  readonly storageMode: PgVectorStorageMode;
}

/**
 * Builds the transactional pre-filtered similarity query joining `rag_chunk`
 * against `PermissionsService`'s canonical recursive ACL CTE (`acl_effective`)
 * BEFORE distance/similarity ranking and `LIMIT topK`, guaranteeing unauthorized
 * chunks NEVER enter top-k scoring (`ADR-0012`).
 */
export function buildPgVectorPreFilteredSql(params: BuildPgVectorQueryParams): RawBuilder<unknown> {
  const { actor, query, storageMode } = params;
  const wsId = actor.workspaceId;
  const cleanVector = assertFiniteVector(query.vector, 'query.vector');
  const dims = cleanVector.length;
  const topK = Math.max(1, Math.min(Math.trunc(query.topK), MAX_TOP_K));
  const filters: RagRetrievalFilter | undefined = query.filters;

  const prefixCtes: RawBuilder<unknown>[] = [];
  const blockConditions: RawBuilder<unknown>[] = [
    sql`b.workspace_id = ${wsId}::uuid`,
    sql`b.deleted_at IS NULL`,
  ];

  let explicitSeedJoin = sql``;
  if (needsExplicitAclSeed(actor)) {
    prefixCtes.push(buildExplicitAccessSeedCte(actor, 'acl_explicit_seed'));
    explicitSeedJoin = sql`INNER JOIN acl_explicit_seed es ON es.id = b.id`;
  }

  let subtreeJoin = sql``;
  if (filters?.in_page_id) {
    prefixCtes.push(sql`
      rag_filter_subtree AS (
        SELECT
          b.id,
          0 AS depth,
          ARRAY[b.id] AS path
        FROM block b
        WHERE b.workspace_id = ${wsId}::uuid
          AND b.id = ${filters.in_page_id}::uuid
          AND b.deleted_at IS NULL

        UNION ALL

        SELECT
          c.id,
          t.depth + 1 AS depth,
          t.path || c.id
        FROM rag_filter_subtree t
        INNER JOIN block c
          ON c.parent_id = t.id
         AND c.workspace_id = ${wsId}::uuid
         AND c.deleted_at IS NULL
        WHERE t.depth < ${MAX_SUBTREE_DEPTH}
          AND NOT (c.id = ANY(t.path))
      )
    `);
    subtreeJoin = sql`INNER JOIN rag_filter_subtree fs ON fs.id = b.id`;
  }

  if (filters?.page_ids && filters.page_ids.length > 0) {
    blockConditions.push(sql`b.id = ANY(${uuidArraySql(filters.page_ids)})`);
  }
  if (filters?.teamspace_id) {
    blockConditions.push(sql`b.teamspace_id = ${filters.teamspace_id}::uuid`);
  }
  if (filters?.created_by) {
    blockConditions.push(sql`b.created_by = ${filters.created_by}::uuid`);
  }
  if (filters?.date_from) {
    blockConditions.push(sql`b.updated_at >= ${filters.date_from}::timestamptz`);
  }
  if (filters?.date_to) {
    blockConditions.push(sql`b.updated_at <= ${filters.date_to}::timestamptz`);
  }
  if (filters?.block_types && filters.block_types.length > 0) {
    blockConditions.push(sql`b.type = ANY(${textArraySql(filters.block_types)})`);
  }

  const blockWhereSql = sql.join(blockConditions, sql` AND `);

  const dimsLiteral = sql.raw(String(dims));
  const candidatePagesCte = sql`
    rag_candidate_pages AS (
      SELECT DISTINCT rc.page_id
      FROM rag_chunk rc
      INNER JOIN block b
        ON b.id = rc.page_id
       AND b.workspace_id = rc.workspace_id
      ${explicitSeedJoin}
      ${subtreeJoin}
      WHERE rc.workspace_id = ${wsId}::uuid
        AND rc.embedding IS NOT NULL
        AND rc.embedding_model = ${query.embeddingModel}
        AND rc.embedding_dimensions = ${dimsLiteral}
        AND ${blockWhereSql}
    )
  `;

  const aclCteBody = buildAclCteBody(actor, {
    candidateCte: { name: 'rag_candidate_pages', idColumn: 'page_id' },
  });

  const readablePagesCte = sql`
    rag_readable_pages AS (
      SELECT target_id AS page_id
      FROM acl_effective
      WHERE effective_rank >= 1
    )
  `;

  const allCtes = [...prefixCtes, candidatePagesCte, aclCteBody, readablePagesCte];
  const withClause = sql`WITH RECURSIVE ${sql.join(allCtes, sql`, `)}`;

  const minSim = query.minSimilarity;
  const hasMinSim = typeof minSim === 'number' && Number.isFinite(minSim);

  if (storageMode === 'pgvector') {
    const vecLiteral = formatPgVectorLiteral(cleanVector);
    const vecCast = sql.raw(`vector(${dims})`);
    const distanceExpr = sql`((rc.embedding::${vecCast}) <=> (${vecLiteral}::${vecCast}))`;
    const similarityExpr = sql`(1.0 - ${distanceExpr})::double precision`;
    const minSimClause = hasMinSim ? sql`AND (1.0 - ${distanceExpr}) >= ${minSim}` : sql``;

    return sql`
      ${withClause}
      SELECT
        rc.id AS chunk_id,
        rc.workspace_id,
        rc.page_id,
        b.title AS page_title,
        b.teamspace_id,
        rc.start_block_uuid,
        rc.end_block_uuid,
        rc.heading_path,
        rc.chunk_index,
        rc.content,
        rc.content_hash,
        rc.token_estimate,
        ${similarityExpr} AS similarity,
        rc.updated_at
      FROM rag_chunk rc
      INNER JOIN rag_readable_pages rp
        ON rp.page_id = rc.page_id
      INNER JOIN block b
        ON b.id = rc.page_id
       AND b.workspace_id = rc.workspace_id
       AND b.deleted_at IS NULL
      WHERE rc.workspace_id = ${wsId}::uuid
        AND rc.embedding IS NOT NULL
        AND rc.embedding_model = ${query.embeddingModel}
        AND rc.embedding_dimensions = ${dimsLiteral}
        ${minSimClause}
      ORDER BY ${distanceExpr} ASC, rc.id ASC
      LIMIT ${topK}
    `;
  }

  // Fallback exact cosine similarity on `real[]` when host Postgres lacks `pgvector`
  // — executes the exact same pre-filtered PermissionsService readable CTE join.
  const queryArraySql = formatRealArraySql(cleanVector);
  const minSimClause = hasMinSim ? sql`AND sim.similarity >= ${minSim}` : sql``;

  return sql`
    ${withClause}
    SELECT
      rc.id AS chunk_id,
      rc.workspace_id,
      rc.page_id,
      b.title AS page_title,
      b.teamspace_id,
      rc.start_block_uuid,
      rc.end_block_uuid,
      rc.heading_path,
      rc.chunk_index,
      rc.content,
      rc.content_hash,
      rc.token_estimate,
      sim.similarity AS similarity,
      rc.updated_at
    FROM rag_chunk rc
    INNER JOIN rag_readable_pages rp
      ON rp.page_id = rc.page_id
    INNER JOIN block b
      ON b.id = rc.page_id
     AND b.workspace_id = rc.workspace_id
     AND b.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN sqrt(SUM(a * a)) > 0 AND sqrt(SUM(b * b)) > 0
          THEN (SUM(a * b) / (sqrt(SUM(a * a)) * sqrt(SUM(b * b))))::double precision
          ELSE 0::double precision
        END AS similarity
      FROM unnest(rc.embedding, ${queryArraySql}) AS t(a, b)
    ) sim
    WHERE rc.workspace_id = ${wsId}::uuid
      AND rc.embedding IS NOT NULL
      AND rc.embedding_model = ${query.embeddingModel}
      AND rc.embedding_dimensions = ${dims}
      ${minSimClause}
    ORDER BY sim.similarity DESC, rc.id ASC
    LIMIT ${topK}
  `;
}

/**
 * Builds the `pgvector` HNSW iterative-scan pre-filtered similarity query for
 * large corpora (e.g. `1,000,000+` chunks) with broad actor access (workspace
 * members or broadly-shared bots).
 *
 * Uses the exact partial HNSW index predicate (`embedding IS NOT NULL AND
 * embedding_dimensions = D`) and single-key KNN `ORDER BY` so PostgreSQL drives
 * execution from `idx_rag_chunk_embedding_hnsw_<D>` under
 * `hnsw.iterative_scan = 'strict_order'`. Each candidate chunk is verified
 * against `PermissionsService`'s canonical `acl_effective` CTE BEFORE `LIMIT`
 * so unauthorized chunks NEVER enter top-k scoring (`ADR-0012`) while avoiding
 * O(N) full-workspace ACL scans.
 */
export function buildPgVectorHnswIterativeSql(
  params: Omit<BuildPgVectorQueryParams, 'storageMode'>,
): RawBuilder<unknown> {
  const { actor, query } = params;
  const wsId = actor.workspaceId;
  const cleanVector = assertFiniteVector(query.vector, 'query.vector');
  const dims = cleanVector.length;
  const dimsLiteral = sql.raw(String(dims));
  const topK = Math.max(1, Math.min(Math.trunc(query.topK), MAX_TOP_K));
  const filters: RagRetrievalFilter | undefined = query.filters;

  const extraWhereConditions: RawBuilder<unknown>[] = [];
  if (filters?.page_ids && filters.page_ids.length > 0) {
    extraWhereConditions.push(sql`rc.page_id = ANY(${uuidArraySql(filters.page_ids)})`);
  }
  if (filters?.teamspace_id) {
    extraWhereConditions.push(sql`b.teamspace_id = ${filters.teamspace_id}::uuid`);
  }
  if (filters?.created_by) {
    extraWhereConditions.push(sql`b.created_by = ${filters.created_by}::uuid`);
  }
  if (filters?.date_from) {
    extraWhereConditions.push(sql`b.updated_at >= ${filters.date_from}::timestamptz`);
  }
  if (filters?.date_to) {
    extraWhereConditions.push(sql`b.updated_at <= ${filters.date_to}::timestamptz`);
  }
  if (filters?.block_types && filters.block_types.length > 0) {
    extraWhereConditions.push(sql`b.type = ANY(${textArraySql(filters.block_types)})`);
  }
  if (filters?.in_page_id) {
    extraWhereConditions.push(sql`
      EXISTS (
        WITH RECURSIVE rag_anc_check AS (
          SELECT
            ab.id,
            ab.parent_id,
            0 AS depth,
            ARRAY[ab.id] AS path
          FROM block ab
          WHERE ab.workspace_id = ${wsId}::uuid
            AND ab.id = rc.page_id
            AND ab.deleted_at IS NULL

          UNION ALL

          SELECT
            ap.id,
            ap.parent_id,
            ac.depth + 1 AS depth,
            ac.path || ap.id
          FROM rag_anc_check ac
          INNER JOIN block ap
            ON ap.id = ac.parent_id
           AND ap.workspace_id = ${wsId}::uuid
           AND ap.deleted_at IS NULL
          WHERE ac.depth < ${MAX_SUBTREE_DEPTH}
            AND NOT (ap.id = ANY(ac.path))
        )
        SELECT 1
        FROM rag_anc_check
        WHERE id = ${filters.in_page_id}::uuid
      )
    `);
  }

  const vecLiteral = formatPgVectorLiteral(cleanVector);
  const vecCast = sql.raw(`vector(${dims})`);
  const distanceExpr = sql`((rc.embedding::${vecCast}) <=> (${vecLiteral}::${vecCast}))`;
  const similarityExpr = sql`(1.0 - ${distanceExpr})::double precision`;
  const minSim = query.minSimilarity;
  if (typeof minSim === 'number' && Number.isFinite(minSim)) {
    extraWhereConditions.push(sql`(1.0 - ${distanceExpr}) >= ${minSim}`);
  }

  const aclCteBody = buildAclCteBody(actor, {
    candidateCte: { name: 'rag_single_page', idColumn: 'page_id' },
  });

  const extraWhereSql =
    extraWhereConditions.length > 0
      ? sql`AND ${sql.join(extraWhereConditions, sql` AND `)}`
      : sql``;

  return sql`
    SELECT
      rc.id AS chunk_id,
      rc.workspace_id,
      rc.page_id,
      b.title AS page_title,
      b.teamspace_id,
      rc.start_block_uuid,
      rc.end_block_uuid,
      rc.heading_path,
      rc.chunk_index,
      rc.content,
      rc.content_hash,
      rc.token_estimate,
      ${similarityExpr} AS similarity,
      rc.updated_at
    FROM rag_chunk rc
    INNER JOIN block b
      ON b.id = rc.page_id
     AND b.workspace_id = rc.workspace_id
     AND b.deleted_at IS NULL
    WHERE rc.workspace_id = ${wsId}::uuid
      AND rc.embedding IS NOT NULL
      AND rc.embedding_model = ${query.embeddingModel}
      AND rc.embedding_dimensions = ${dimsLiteral}
      ${extraWhereSql}
      AND EXISTS (
        WITH RECURSIVE
          rag_single_page AS (SELECT rc.page_id AS page_id),
          ${aclCteBody}
        SELECT 1
        FROM acl_effective
        WHERE effective_rank >= 1
      )
    ORDER BY ${distanceExpr} ASC
    LIMIT ${topK}
  `;
}

export interface PgVectorStoreOptions {
  /**
   * When true (default), `querySimilar` gracefully executes exact cosine similarity
   * over the `real[]` column when the host PostgreSQL instance does not have
   * `pgvector` installed. `isAvailable()` still strictly reports whether `pgvector`
   * is installed so callers can degrade to lexical-only search (`ADR-0012`).
   */
  readonly allowRealArrayFallback?: boolean;
  /**
   * HNSW iterative scan mode set via `SET LOCAL hnsw.iterative_scan` inside the
   * query transaction when `pgvector` is installed (default `'strict_order'`).
   */
  readonly hnswIterativeScanMode?: 'strict_order' | 'relaxed_order';
}

/**
 * Built-in PostgreSQL `VectorStore` backed by `pgvector` HNSW + iterative scan
 * joined transactionally against `PermissionsService` recursive ACL CTEs so
 * unauthorized chunks NEVER enter top-k scoring (`ADR-0012`).
 */
export class PgVectorStore implements VectorStore {
  readonly kind = 'pgvector' as const;
  readonly supportsNativePreFilter = true;

  private readonly allowRealArrayFallback: boolean;
  private readonly hnswIterativeScanMode: 'strict_order' | 'relaxed_order';
  private cachedStorageMode: PgVectorStorageMode | null = null;
  private readonly hnswIndexDimsCache = new Map<number, boolean>();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    options: PgVectorStoreOptions = {},
  ) {
    this.allowRealArrayFallback = options.allowRealArrayFallback ?? true;
    this.hnswIterativeScanMode = options.hnswIterativeScanMode ?? 'strict_order';
  }

  resetCapabilityCache(): void {
    this.cachedStorageMode = null;
    this.hnswIndexDimsCache.clear();
  }

  async hasHnswIndex(dims: number): Promise<boolean> {
    if (!Number.isInteger(dims) || dims < 1 || dims > 8192) {
      return false;
    }
    const cached = this.hnswIndexDimsCache.get(dims);
    if (cached === true) {
      return true;
    }
    const res = await sql<{ has_hnsw: boolean }>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'rag_chunk'
          AND indexdef ILIKE '%USING hnsw%'
          AND indexdef ILIKE ${`%vector(${dims})%`}
      ) AS has_hnsw
    `.execute(this.db);
    const hasHnsw = Boolean(res.rows[0]?.has_hnsw);
    if (hasHnsw) {
      this.hnswIndexDimsCache.set(dims, true);
    }
    return hasHnsw;
  }

  async getStorageMode(): Promise<PgVectorStorageMode> {
    if (this.cachedStorageMode !== null) {
      return this.cachedStorageMode;
    }
    const res = await sql<{ has_ext: boolean; col_udt: string | null }>`
      SELECT
        EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS has_ext,
        (
          SELECT udt_name
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'rag_chunk'
            AND column_name = 'embedding'
          LIMIT 1
        ) AS col_udt
    `.execute(this.db);

    const row = res.rows[0];
    const mode: PgVectorStorageMode =
      row?.has_ext && row?.col_udt === 'vector' ? 'pgvector' : 'real_array';
    this.cachedStorageMode = mode;
    return mode;
  }

  /**
   * Strictly reports whether native `pgvector` is active on this PostgreSQL host.
   */
  async isAvailable(): Promise<boolean> {
    return (await this.getStorageMode()) === 'pgvector';
  }

  private async applyHnswIterativeScan(trx: Transaction<Database>): Promise<void> {
    const modeLiteral =
      this.hnswIterativeScanMode === 'relaxed_order' ? 'relaxed_order' : 'strict_order';
    const settings = [
      `SET LOCAL hnsw.iterative_scan = '${modeLiteral}'`,
      `SET LOCAL hnsw.ef_search = ${DEFAULT_HNSW_EF_SEARCH}`,
      `SET LOCAL hnsw.max_scan_tuples = ${DEFAULT_HNSW_MAX_SCAN_TUPLES}`,
    ];
    for (let i = 0; i < settings.length; i += 1) {
      const sp = `sp_yesson_hnsw_cfg_${i}`;
      await sql.raw(`SAVEPOINT ${sp}`).execute(trx);
      try {
        await sql.raw(settings[i]!).execute(trx);
        await sql.raw(`RELEASE SAVEPOINT ${sp}`).execute(trx);
      } catch {
        // Older pgvector versions may not expose iterative scan / max_scan_tuples GUCs
        await sql.raw(`ROLLBACK TO SAVEPOINT ${sp}`).execute(trx);
        await sql.raw(`RELEASE SAVEPOINT ${sp}`).execute(trx);
      }
    }
  }

  async upsertChunks(
    workspaceId: string,
    chunks: readonly UpsertRagChunkInput[],
  ): Promise<{ upserted: number }> {
    if (chunks.length === 0) {
      return { upserted: 0 };
    }

    for (const chunk of chunks) {
      if (chunk.workspaceId !== workspaceId) {
        throw new HttpError(
          400,
          'validation_error',
          `Chunk ${chunk.id} workspaceId does not match target workspace ${workspaceId}`,
        );
      }
    }

    const storageMode = await this.getStorageMode();
    const now = new Date();

    await this.db.transaction().execute(async (trx) => {
      for (const chunk of chunks) {
        const headingPathJson = JSON.stringify(chunk.headingPath);
        const embeddedAt = chunk.embedding !== null ? (chunk.embeddedAt ?? now) : null;
        const embeddingSql =
          chunk.embedding === null
            ? sql`NULL`
            : storageMode === 'pgvector'
              ? sql`${formatPgVectorLiteral(chunk.embedding)}::vector`
              : formatRealArraySql(chunk.embedding);

        await sql`
          INSERT INTO rag_chunk (
            id,
            workspace_id,
            page_id,
            start_block_uuid,
            end_block_uuid,
            heading_path,
            chunk_index,
            content,
            content_hash,
            token_estimate,
            embedding_model,
            embedding_dimensions,
            embedding,
            embedded_at,
            created_at,
            updated_at
          )
          VALUES (
            ${chunk.id}::uuid,
            ${workspaceId}::uuid,
            ${chunk.pageId}::uuid,
            ${chunk.startBlockUuid}::uuid,
            ${chunk.endBlockUuid}::uuid,
            ${headingPathJson}::jsonb,
            ${chunk.chunkIndex},
            ${chunk.content},
            ${chunk.contentHash},
            ${chunk.tokenEstimate},
            ${chunk.embeddingModel},
            ${chunk.embeddingDimensions},
            ${embeddingSql},
            ${embeddedAt},
            ${now},
            ${now}
          )
          ON CONFLICT (workspace_id, page_id, chunk_index)
          DO UPDATE SET
            start_block_uuid = EXCLUDED.start_block_uuid,
            end_block_uuid = EXCLUDED.end_block_uuid,
            heading_path = EXCLUDED.heading_path,
            content = EXCLUDED.content,
            content_hash = EXCLUDED.content_hash,
            token_estimate = EXCLUDED.token_estimate,
            embedding_model = EXCLUDED.embedding_model,
            embedding_dimensions = EXCLUDED.embedding_dimensions,
            embedding = EXCLUDED.embedding,
            embedded_at = EXCLUDED.embedded_at,
            updated_at = EXCLUDED.updated_at
        `.execute(trx);
      }
    });

    return { upserted: chunks.length };
  }

  async deletePageChunks(workspaceId: string, pageId: string): Promise<{ deleted: number }> {
    const res = await this.db
      .deleteFrom('rag_chunk')
      .where('workspace_id', '=', workspaceId)
      .where('page_id', '=', pageId)
      .executeTakeFirst();
    return { deleted: Number(res.numDeletedRows ?? 0) };
  }

  async deleteWorkspaceChunks(workspaceId: string): Promise<{ deleted: number }> {
    const res = await this.db
      .deleteFrom('rag_chunk')
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    return { deleted: Number(res.numDeletedRows ?? 0) };
  }

  async querySimilar(
    scope: ReadableAclScope,
    query: VectorSimilarityQuery,
  ): Promise<VectorSimilarityHit[]> {
    assertReadableAclScope(scope);

    if (query.filters?.page_ids && query.filters.page_ids.length === 0) {
      return [];
    }

    const storageMode = await this.getStorageMode();
    if (storageMode === 'real_array' && !this.allowRealArrayFallback) {
      return [];
    }

    const dims = query.vector.length;
    const useHnswIndex = storageMode === 'pgvector' ? await this.hasHnswIndex(dims) : false;
    const actor = await this.permissionsService.resolveActor(scope.workspaceId, scope.actorId);

    return this.db.transaction().execute(async (trx) => {
      // Fast zero-leak short-circuit & scope-width probe for non-members (guests/bots/anonymous)
      let explicitSeedCount: number | null = null;
      if (needsExplicitAclSeed(actor)) {
        const probeLimit = NARROW_SCOPE_PAGE_THRESHOLD + 1;
        const seedCheck = await sql<{ cnt: string }>`
          WITH RECURSIVE ${buildExplicitAccessSeedCte(actor, 'acl_explicit_seed')}
          SELECT COUNT(*)::text AS cnt
          FROM (SELECT 1 FROM acl_explicit_seed LIMIT ${probeLimit}) s
        `.execute(trx);
        explicitSeedCount = Number(seedCheck.rows[0]?.cnt ?? 0);
        if (explicitSeedCount === 0) {
          return [];
        }
      }

      const hasNarrowPageIds =
        Array.isArray(query.filters?.page_ids) &&
        query.filters.page_ids.length > 0 &&
        query.filters.page_ids.length <= NARROW_SCOPE_PAGE_THRESHOLD;
      const isNarrowExplicitActor =
        explicitSeedCount !== null && explicitSeedCount <= NARROW_SCOPE_PAGE_THRESHOLD;
      const shouldUseHnswIterative =
        storageMode === 'pgvector' && useHnswIndex && !hasNarrowPageIds && !isNarrowExplicitActor;

      if (storageMode === 'pgvector') {
        await this.applyHnswIterativeScan(trx);
      }

      const querySql = shouldUseHnswIterative
        ? buildPgVectorHnswIterativeSql({ actor, query })
        : buildPgVectorPreFilteredSql({
            actor,
            query,
            storageMode,
          });

      const res = await querySql.execute(trx);
      const rows = res.rows as PgVectorHitRow[];

      const mapped = rows.map((row) => ({
        chunkId: row.chunk_id,
        workspaceId: row.workspace_id,
        pageId: row.page_id,
        pageTitle: row.page_title,
        teamspaceId: row.teamspace_id,
        startBlockUuid: row.start_block_uuid,
        endBlockUuid: row.end_block_uuid,
        headingPath: parseHeadingPath(row.heading_path),
        chunkIndex: Number(row.chunk_index),
        content: row.content,
        contentHash: row.content_hash,
        tokenEstimate: Number(row.token_estimate),
        similarity: Number(Number(row.similarity).toFixed(6)),
        updatedAt: toDate(row.updated_at),
      }));

      if (shouldUseHnswIterative) {
        mapped.sort((a, b) =>
          b.similarity !== a.similarity
            ? b.similarity - a.similarity
            : a.chunkId.localeCompare(b.chunkId),
        );
      }

      return mapped;
    });
  }
}
