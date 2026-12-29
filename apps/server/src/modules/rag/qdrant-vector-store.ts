import {
  DEFAULT_RAG_EGRESS_POLICY,
  type RagEgressPolicy,
  type RagRetrievalFilter,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from '../media/ssrf.js';
import type { PermissionsService } from '../permissions/service.js';
import {
  type RagEndpointValidationOptions,
  validateByoExternalProviderUrl,
  validateLocalProviderUrl,
} from './egress-guard.js';
import {
  type ReadableAclScope,
  type UpsertRagChunkInput,
  type VectorSimilarityHit,
  type VectorSimilarityQuery,
  type VectorStore,
  assertReadableAclScope,
} from './interfaces.js';

const DEFAULT_QDRANT_COLLECTION = 'yesson_rag_chunks';
const DEFAULT_QDRANT_TIMEOUT_MS = 15_000;
const DEFAULT_OVERFETCH_MULTIPLIER = 4;
const DEFAULT_MAX_OVERFETCH_LIMIT = 200;
const MAX_SUBTREE_DEPTH = 64;

export interface QdrantVectorStoreOptions {
  readonly db: Kysely<Database>;
  readonly permissionsService: PermissionsService;
  readonly baseUrl: string;
  readonly collectionName?: string;
  readonly apiKey?: string | null;
  /**
   * Controls SSRF/egress validation of the Qdrant REST endpoint:
   * - `'local'` (default): allows self-hosted loopback/LAN targets (`127.0.0.1`, RFC1918, ULA),
   *   blocking public IPs and cloud IMDS.
   * - `'byo_external'`: requires explicit admin consent + `egressPolicy.allowed_domains` + HTTPS.
   */
  readonly endpointMode?: 'local' | 'byo_external';
  readonly egressPolicy?: RagEgressPolicy;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly overfetchMultiplier?: number;
  readonly maxOverfetchLimit?: number;
}

interface QdrantFilterCondition {
  key: string;
  match: { value: string } | { any: string[] };
}

interface QdrantSearchHit {
  id: string | number;
  score: number;
  payload?: Record<string, unknown>;
}

interface QdrantSearchResponse {
  result?: QdrantSearchHit[];
}

function normalizeCollectionName(name: string | undefined): string {
  const cleaned = (name ?? DEFAULT_QDRANT_COLLECTION).trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleaned)) {
    throw new HttpError(
      400,
      'validation_error',
      `Invalid Qdrant collection name "${cleaned}" (allowed: alphanumeric, _, -)`,
    );
  }
  return cleaned;
}

function normalizeBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed.toString().replace(/\/+$/, '');
}

function parseHeadingPath(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Pluggable Apache-2.0 Qdrant REST v1 `VectorStore` adapter (`ADR-0012`).
 *
 * Security guarantees:
 * 1. Always attaches Qdrant `filter.must` metadata constraints (`workspace_id`,
 *    `embedding_model`, optional `page_id` / `teamspace_id`).
 * 2. ALWAYS executes a mandatory PostgreSQL `PermissionsService` post-verification
 *    guard + live `block` (`deleted_at IS NULL`, `workspace_id`) hydration BEFORE
 *    returning any hit — guaranteeing zero cross-tenant, trashed, or unauthorized
 *    chunk leakage even if the external store ignores or lags behind filters.
 */
export class QdrantVectorStore implements VectorStore {
  readonly kind = 'qdrant' as const;
  readonly supportsNativePreFilter = false;

  private readonly db: Kysely<Database>;
  private readonly permissionsService: PermissionsService;
  private readonly baseUrl: string;
  private readonly collectionName: string;
  private readonly apiKey: string | null;
  private readonly endpointMode: 'local' | 'byo_external';
  private readonly egressPolicy: RagEgressPolicy;
  private readonly validationOptions: RagEndpointValidationOptions;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly overfetchMultiplier: number;
  private readonly maxOverfetchLimit: number;
  private ensuredDimensions: number | null = null;

  constructor(options: QdrantVectorStoreOptions) {
    this.db = options.db;
    this.permissionsService = options.permissionsService;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.collectionName = normalizeCollectionName(options.collectionName);
    this.apiKey = options.apiKey?.trim() ? options.apiKey.trim() : null;
    this.endpointMode = options.endpointMode ?? 'local';
    this.egressPolicy = options.egressPolicy ?? DEFAULT_RAG_EGRESS_POLICY;
    this.validationOptions = options.validationOptions ?? {};
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_QDRANT_TIMEOUT_MS;
    this.overfetchMultiplier = Math.max(
      1,
      Math.trunc(options.overfetchMultiplier ?? DEFAULT_OVERFETCH_MULTIPLIER),
    );
    this.maxOverfetchLimit = Math.max(
      10,
      Math.trunc(options.maxOverfetchLimit ?? DEFAULT_MAX_OVERFETCH_LIMIT),
    );
  }

  private async validateBaseEndpoint(): Promise<void> {
    if (this.endpointMode === 'local') {
      await validateLocalProviderUrl(this.baseUrl, {
        ...(this.validationOptions.resolveDns
          ? { resolveDns: this.validationOptions.resolveDns }
          : {}),
        ...(this.validationOptions.extraLocalAllowedCidrs
          ? { extraAllowedCidrs: this.validationOptions.extraLocalAllowedCidrs }
          : {}),
      });
      return;
    }
    await validateByoExternalProviderUrl(this.baseUrl, this.egressPolicy, {
      ...(this.validationOptions.resolveDns
        ? { resolveDns: this.validationOptions.resolveDns }
        : {}),
      ...(this.validationOptions.hostEgressPolicy
        ? { hostEgressPolicy: this.validationOptions.hostEgressPolicy }
        : {}),
      ...(this.validationOptions.skipDnsLookup !== undefined
        ? { skipDnsLookup: this.validationOptions.skipDnsLookup }
        : {}),
      ...(this.validationOptions.allowInsecureHttpExternal !== undefined
        ? { allowInsecureHttp: this.validationOptions.allowInsecureHttpExternal }
        : {}),
      purpose: 'vector_store',
    });
  }

  private async request(
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<Response> {
    await this.validateBaseEndpoint();

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.apiKey) {
      headers['api-key'] = this.apiKey;
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      redirect: 'manual',
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant returned unexpected redirect (${response.status}); redirects are blocked`,
        { reason: 'qdrant_redirect_blocked' },
      );
    }

    return response;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await this.request('GET', '/collections');
      return res.ok;
    } catch {
      return false;
    }
  }

  async ensureCollection(dimensions: number): Promise<void> {
    if (this.ensuredDimensions === dimensions) {
      return;
    }

    const colPath = `/collections/${encodeURIComponent(this.collectionName)}`;
    const existing = await this.request('GET', colPath);
    if (existing.ok) {
      this.ensuredDimensions = dimensions;
      return;
    }

    if (existing.status !== 404) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant collection check failed with HTTP ${existing.status}`,
      );
    }

    const createRes = await this.request('PUT', colPath, {
      vectors: {
        size: dimensions,
        distance: 'Cosine',
      },
    });
    if (!createRes.ok) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant collection creation failed with HTTP ${createRes.status}`,
      );
    }

    // Create payload keyword indexes for fast workspace/page/teamspace/model pre-filtering
    for (const fieldName of ['workspace_id', 'page_id', 'teamspace_id', 'embedding_model']) {
      await this.request('PUT', `${colPath}/index?wait=true`, {
        field_name: fieldName,
        field_schema: 'keyword',
      }).catch(() => {});
    }

    this.ensuredDimensions = dimensions;
  }

  async upsertChunks(
    workspaceId: string,
    chunks: readonly UpsertRagChunkInput[],
  ): Promise<{ upserted: number }> {
    const embeddable = chunks.filter(
      (c): c is UpsertRagChunkInput & { embedding: readonly number[] } =>
        c.embedding !== null && c.embedding.length > 0,
    );
    if (embeddable.length === 0) {
      return { upserted: 0 };
    }

    for (const chunk of embeddable) {
      if (chunk.workspaceId !== workspaceId) {
        throw new HttpError(
          400,
          'validation_error',
          `Chunk ${chunk.id} workspaceId does not match target workspace ${workspaceId}`,
        );
      }
    }

    // Look up live teamspace_id for each page so Qdrant payload supports teamspace pre-filters
    const pageIds = Array.from(new Set(embeddable.map((c) => c.pageId)));
    const pageMetaRows = await this.db
      .selectFrom('block')
      .select(['id', 'teamspace_id'])
      .where('workspace_id', '=', workspaceId)
      .where('id', 'in', pageIds)
      .execute();
    const teamspaceByPage = new Map<string, string | null>(
      pageMetaRows.map((row) => [row.id, row.teamspace_id]),
    );

    const dims = embeddable[0]!.embedding.length;
    await this.ensureCollection(dims);

    const points = embeddable.map((chunk) => ({
      id: chunk.id,
      vector: [...chunk.embedding],
      payload: {
        workspace_id: workspaceId,
        page_id: chunk.pageId,
        teamspace_id: teamspaceByPage.get(chunk.pageId) ?? null,
        start_block_uuid: chunk.startBlockUuid,
        end_block_uuid: chunk.endBlockUuid,
        heading_path: [...chunk.headingPath],
        chunk_index: chunk.chunkIndex,
        content_hash: chunk.contentHash,
        token_estimate: chunk.tokenEstimate,
        embedding_model: chunk.embeddingModel,
        embedding_dimensions: chunk.embeddingDimensions ?? chunk.embedding.length,
      },
    }));

    const res = await this.request(
      'PUT',
      `/collections/${encodeURIComponent(this.collectionName)}/points?wait=true`,
      { points },
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant upsert failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}`,
      );
    }

    return { upserted: points.length };
  }

  async deletePageChunks(workspaceId: string, pageId: string): Promise<{ deleted: number }> {
    const res = await this.request(
      'POST',
      `/collections/${encodeURIComponent(this.collectionName)}/points/delete?wait=true`,
      {
        filter: {
          must: [
            { key: 'workspace_id', match: { value: workspaceId } },
            { key: 'page_id', match: { value: pageId } },
          ],
        },
      },
    );
    if (res.status === 404) {
      return { deleted: 0 };
    }
    if (!res.ok) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant deletePageChunks failed (${res.status})`,
      );
    }
    return { deleted: 1 };
  }

  async deleteWorkspaceChunks(workspaceId: string): Promise<{ deleted: number }> {
    const res = await this.request(
      'POST',
      `/collections/${encodeURIComponent(this.collectionName)}/points/delete?wait=true`,
      {
        filter: {
          must: [{ key: 'workspace_id', match: { value: workspaceId } }],
        },
      },
    );
    if (res.status === 404) {
      return { deleted: 0 };
    }
    if (!res.ok) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant deleteWorkspaceChunks failed (${res.status})`,
      );
    }
    return { deleted: 1 };
  }

  private async resolveSubtreePageIds(
    workspaceId: string,
    rootPageId: string,
  ): Promise<Set<string>> {
    const res = await sql<{ id: string }>`
      WITH RECURSIVE subtree AS (
        SELECT id, 0 AS depth, ARRAY[id] AS path
        FROM block
        WHERE workspace_id = ${workspaceId}::uuid
          AND id = ${rootPageId}::uuid
          AND deleted_at IS NULL

        UNION ALL

        SELECT c.id, t.depth + 1 AS depth, t.path || c.id
        FROM subtree t
        INNER JOIN block c
          ON c.parent_id = t.id
         AND c.workspace_id = ${workspaceId}::uuid
         AND c.deleted_at IS NULL
        WHERE t.depth < ${MAX_SUBTREE_DEPTH}
          AND NOT (c.id = ANY(t.path))
      )
      SELECT id FROM subtree
    `.execute(this.db);
    return new Set(res.rows.map((r) => r.id));
  }

  async querySimilar(
    scope: ReadableAclScope,
    query: VectorSimilarityQuery,
  ): Promise<VectorSimilarityHit[]> {
    assertReadableAclScope(scope);

    const filters: RagRetrievalFilter | undefined = query.filters;
    if (filters?.page_ids && filters.page_ids.length === 0) {
      return [];
    }

    const mustConditions: QdrantFilterCondition[] = [
      { key: 'workspace_id', match: { value: scope.workspaceId } },
      { key: 'embedding_model', match: { value: query.embeddingModel } },
    ];

    if (filters?.teamspace_id) {
      mustConditions.push({ key: 'teamspace_id', match: { value: filters.teamspace_id } });
    }

    // Intersect explicit page_ids / in_page_id subtree for tight Qdrant pre-filtering
    let allowedPageIdsFilter: Set<string> | null = null;
    if (filters?.page_ids && filters.page_ids.length > 0) {
      allowedPageIdsFilter = new Set(filters.page_ids);
    }
    if (filters?.in_page_id) {
      const subtreeIds = await this.resolveSubtreePageIds(scope.workspaceId, filters.in_page_id);
      if (subtreeIds.size === 0) {
        return [];
      }
      allowedPageIdsFilter = allowedPageIdsFilter
        ? new Set(Array.from(allowedPageIdsFilter).filter((id) => subtreeIds.has(id)))
        : subtreeIds;
      if (allowedPageIdsFilter.size === 0) {
        return [];
      }
    }

    // For non-members (guests/bots/anonymous), push explicit readable page IDs into Qdrant filter
    const actor = await this.permissionsService.resolveActor(scope.workspaceId, scope.actorId);
    if (!actor.isLegacyOpenWorkspace && !actor.isNonGuestMember) {
      const explicitReadable = await this.permissionsService.getReadableBlockIds(
        scope.workspaceId,
        scope.actorId,
        allowedPageIdsFilter ? Array.from(allowedPageIdsFilter) : undefined,
        1,
      );
      if (explicitReadable.size === 0) {
        return [];
      }
      allowedPageIdsFilter = explicitReadable;
    }

    if (allowedPageIdsFilter !== null && allowedPageIdsFilter.size <= 1000) {
      mustConditions.push({
        key: 'page_id',
        match: { any: Array.from(allowedPageIdsFilter) },
      });
    }

    const topK = Math.max(1, Math.min(Math.trunc(query.topK), 200));
    const overfetchLimit = Math.min(
      this.maxOverfetchLimit,
      Math.max(topK * this.overfetchMultiplier, topK),
    );

    const searchPayload: Record<string, unknown> = {
      vector: [...query.vector],
      limit: overfetchLimit,
      with_payload: true,
      filter: {
        must: mustConditions,
      },
    };
    if (typeof query.minSimilarity === 'number' && Number.isFinite(query.minSimilarity)) {
      searchPayload['score_threshold'] = query.minSimilarity;
    }

    const res = await this.request(
      'POST',
      `/collections/${encodeURIComponent(this.collectionName)}/points/search`,
      searchPayload,
    );
    if (res.status === 404) {
      return [];
    }
    if (!res.ok) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Qdrant search failed with HTTP ${res.status}`,
      );
    }

    const parsed = (await res.json()) as QdrantSearchResponse;
    const rawHits = Array.isArray(parsed?.result) ? parsed.result : [];
    if (rawHits.length === 0) {
      return [];
    }

    // -------------------------------------------------------------------------
    // MANDATORY Postgres PermissionsService Post-Verification Guard (ADR-0012)
    // Never trust external vector store filtering alone: verify every candidate
    // page against Postgres `PermissionsService` + live non-deleted `block` rows
    // and hydrate authoritative chunk content from Postgres.
    // -------------------------------------------------------------------------
    const tenantFilteredHits = rawHits.filter((hit) => {
      const p = hit.payload;
      if (!p || typeof p['page_id'] !== 'string') return false;
      if (p['workspace_id'] !== scope.workspaceId) return false;
      if (allowedPageIdsFilter && !allowedPageIdsFilter.has(p['page_id'])) return false;
      return true;
    });

    if (tenantFilteredHits.length === 0) {
      return [];
    }

    const candidatePageIds = Array.from(
      new Set(tenantFilteredHits.map((h) => String(h.payload!['page_id']))),
    );
    const candidateChunkIds = Array.from(new Set(tenantFilteredHits.map((h) => String(h.id))));

    // 1. Canonical Postgres PermissionsService read verification
    const readablePageIds = await this.permissionsService.getReadableBlockIds(
      scope.workspaceId,
      scope.actorId,
      candidatePageIds,
      1,
    );
    if (readablePageIds.size === 0) {
      return [];
    }

    const verifiedPageIds = Array.from(readablePageIds);

    // 2. Verify live (non-deleted) block rows & remaining metadata filters in Postgres
    let blockQuery = this.db
      .selectFrom('block')
      .select(['id', 'title', 'teamspace_id', 'type', 'created_by', 'updated_at'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('deleted_at', 'is', null)
      .where('id', 'in', verifiedPageIds);

    if (filters?.teamspace_id) {
      blockQuery = blockQuery.where('teamspace_id', '=', filters.teamspace_id);
    }
    if (filters?.created_by) {
      blockQuery = blockQuery.where('created_by', '=', filters.created_by);
    }
    if (filters?.date_from) {
      blockQuery = blockQuery.where('updated_at', '>=', new Date(filters.date_from));
    }
    if (filters?.date_to) {
      blockQuery = blockQuery.where('updated_at', '<=', new Date(filters.date_to));
    }
    if (filters?.block_types && filters.block_types.length > 0) {
      blockQuery = blockQuery.where('type', 'in', filters.block_types as never);
    }

    const liveBlocks = await blockQuery.execute();
    const liveBlockMap = new Map(liveBlocks.map((b) => [b.id, b]));
    if (liveBlockMap.size === 0) {
      return [];
    }

    // 3. Hydrate authoritative chunk rows from Postgres `rag_chunk`
    const chunkRows = await this.db
      .selectFrom('rag_chunk')
      .selectAll()
      .where('workspace_id', '=', scope.workspaceId)
      .where('id', 'in', candidateChunkIds)
      .where('page_id', 'in', Array.from(liveBlockMap.keys()))
      .execute();
    const chunkRowMap = new Map(chunkRows.map((c) => [c.id, c]));

    const verifiedHits: VectorSimilarityHit[] = [];
    for (const hit of tenantFilteredHits) {
      if (verifiedHits.length >= topK) break;
      const chunkId = String(hit.id);
      const pageId = String(hit.payload!['page_id']);
      const liveBlock = liveBlockMap.get(pageId);
      if (!liveBlock) {
        continue;
      }

      const pgChunk = chunkRowMap.get(chunkId);
      if (!pgChunk) {
        // Stale external point no longer present in authoritative Postgres `rag_chunk`
        continue;
      }

      verifiedHits.push({
        chunkId: pgChunk.id,
        workspaceId: pgChunk.workspace_id,
        pageId: pgChunk.page_id,
        pageTitle: liveBlock.title,
        teamspaceId: liveBlock.teamspace_id,
        startBlockUuid: pgChunk.start_block_uuid,
        endBlockUuid: pgChunk.end_block_uuid,
        headingPath: parseHeadingPath(pgChunk.heading_path),
        chunkIndex: pgChunk.chunk_index,
        content: pgChunk.content,
        contentHash: pgChunk.content_hash,
        tokenEstimate: pgChunk.token_estimate,
        similarity: Number(Number(hit.score).toFixed(6)),
        updatedAt:
          pgChunk.updated_at instanceof Date ? pgChunk.updated_at : new Date(pgChunk.updated_at),
      });
    }

    return verifiedHits;
  }
}
