import {
  type RagChunkCitation,
  type RagMatchSource,
  type RagRetrievalMode,
  type RagRetrieveRequest,
  type RagRetrieveResponse,
  RagRetrieveRequestSchema,
  RagRetrieveResponseSchema,
  type RagScoredChunk,
  type RagVectorStoreKind,
  type SearchResultItem,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, RagChunkRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { SearchAdapter } from '../search/adapter.js';
import { computeChunkContentHash, estimateTokens } from './chunker.js';
import { DisabledEmbeddingProvider } from './embedding-provider.js';
import type { RagIndexingService } from './indexing-service.js';
import {
  type RagAdapter,
  type ReadableAclScope,
  type VectorSimilarityHit,
  assertReadableAclScope,
} from './interfaces.js';
import { DisabledRerankProvider } from './rerank-provider.js';

const DEFAULT_CANDIDATE_MULTIPLIER = 3;
const MIN_CANDIDATE_POOL = 20;
const MAX_CANDIDATE_POOL = 100;

export function buildRagChunkDeepLinkUri(pageId: string, blockUuid: string): string {
  return `yesson://page/${encodeURIComponent(pageId)}#block-${encodeURIComponent(blockUuid)}`;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseHeadingPath(raw: string[] | string): string[] {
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

function tokenizeForChunkMatch(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2);
}

type LexicalChunkProjection = Pick<
  RagChunkRow,
  | 'id'
  | 'workspace_id'
  | 'page_id'
  | 'start_block_uuid'
  | 'end_block_uuid'
  | 'heading_path'
  | 'chunk_index'
  | 'content'
  | 'content_hash'
  | 'token_estimate'
  | 'updated_at'
>;

function selectBestChunkForLexicalHit(
  queryTokens: readonly string[],
  item: SearchResultItem,
  pageChunks: readonly LexicalChunkProjection[],
): LexicalChunkProjection | null {
  if (pageChunks.length === 0) {
    return null;
  }

  let bestChunk = pageChunks[0]!;
  let bestScore = -1;

  for (const chunk of pageChunks) {
    let score = 0;
    if (
      item.block_uuid &&
      (chunk.start_block_uuid === item.block_uuid || chunk.end_block_uuid === item.block_uuid)
    ) {
      score += 100;
    }

    const headingPath = parseHeadingPath(chunk.heading_path);
    const haystack = `${headingPath.join(' ')} ${chunk.content}`.toLowerCase();
    for (const token of queryTokens) {
      if (haystack.includes(token)) {
        score += 1;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestChunk = chunk;
    }
  }

  return bestChunk;
}

function formatCitationTextForRerank(citation: RagChunkCitation): string {
  const headingPrefix =
    citation.heading_path.length > 0 ? `${citation.heading_path.join(' > ')}\n` : '';
  return `${citation.page_title}\n${headingPrefix}${citation.content}`.trim();
}

function truncateCitationToMaxTokens(
  citation: RagChunkCitation,
  maxTokens: number,
): RagChunkCitation {
  if (citation.token_estimate <= maxTokens) {
    return citation;
  }
  const maxChars = Math.max(16, maxTokens * 4);
  const clipped = citation.content.slice(0, maxChars).trimEnd();
  return {
    ...citation,
    content: clipped,
    token_estimate: estimateTokens(clipped),
  };
}

interface FusedCandidate {
  citation: RagChunkCitation;
  rrfScore: number;
  lexicalRank: number | null;
  lexicalScore: number | null;
  semanticRank: number | null;
  semanticScore: number | null;
  rerankScore: number | null;
  matchSources: Set<RagMatchSource>;
}

/**
 * Mandatory-ACL hybrid retrieval orchestrator (`ADR-0012` / `P-M19-03`).
 *
 * Fuses deterministic `SearchAdapter` lexical hits + `VectorStore` semantic hits
 * via Reciprocal Rank Fusion (RRF) and optional `RerankProvider`, returning ranked
 * cited chunks (`page_id`, `start_block_uuid`, `end_block_uuid`, `heading_path`,
 * `deep_link_uri`) wrapped in an untrusted-data provenance envelope.
 *
 * Gracefully degrades to lexical-only retrieval when embeddings are disabled or
 * when the embedding provider / vector store is unavailable.
 */
export class HybridRetrievalService implements RagAdapter {
  readonly engine = 'yesson-hybrid-rrf';

  constructor(
    private readonly db: Kysely<Database>,
    private readonly searchAdapter: SearchAdapter,
    private readonly ragIndexingService: RagIndexingService,
  ) {}

  private async runLexicalLeg(
    scope: ReadableAclScope,
    request: RagRetrieveRequest,
    candidateLimit: number,
  ): Promise<Array<{ citation: RagChunkCitation; lexicalScore: number }>> {
    const filters = request.filters;
    const searchRes = await this.searchAdapter.search(
      {
        workspace_id: scope.workspaceId,
        query: request.query,
        title_only: false,
        created_by: filters?.created_by ?? null,
        in_page_id: filters?.in_page_id ?? null,
        teamspace_id: filters?.teamspace_id ?? null,
        date_from: filters?.date_from ?? null,
        date_to: filters?.date_to ?? null,
        ...(filters?.block_types ? { block_types: filters.block_types } : {}),
        sort: 'relevance',
        fuzzy: request.query.trim().length <= 48,
        limit: candidateLimit,
        offset: 0,
      },
      {
        actorId: scope.actorId,
        enforceAcl: true,
      },
    );

    const allowedPageIds =
      filters?.page_ids && filters.page_ids.length > 0 ? new Set(filters.page_ids) : null;

    const filteredItems = allowedPageIds
      ? searchRes.items.filter((item) => allowedPageIds.has(item.page_id))
      : searchRes.items;

    if (filteredItems.length === 0) {
      return [];
    }

    const pageIds = Array.from(new Set(filteredItems.map((item) => item.page_id)));
    const chunkRows = await this.db
      .selectFrom('rag_chunk')
      .select([
        'id',
        'workspace_id',
        'page_id',
        'start_block_uuid',
        'end_block_uuid',
        'heading_path',
        'chunk_index',
        'content',
        'content_hash',
        'token_estimate',
        'updated_at',
      ])
      .where('workspace_id', '=', scope.workspaceId)
      .where('page_id', 'in', pageIds)
      .orderBy('chunk_index', 'asc')
      .execute();

    const chunksByPage = new Map<string, LexicalChunkProjection[]>();
    for (const row of chunkRows) {
      const list = chunksByPage.get(row.page_id) ?? [];
      list.push(row);
      chunksByPage.set(row.page_id, list);
    }

    const queryTokens = tokenizeForChunkMatch(request.query);
    const out: Array<{ citation: RagChunkCitation; lexicalScore: number }> = [];
    const seenChunkIds = new Set<string>();

    for (const item of filteredItems) {
      const pageChunks = chunksByPage.get(item.page_id) ?? [];
      const bestChunk = selectBestChunkForLexicalHit(queryTokens, item, pageChunks);

      if (bestChunk) {
        if (seenChunkIds.has(bestChunk.id)) {
          continue;
        }
        seenChunkIds.add(bestChunk.id);
        const headingPath = parseHeadingPath(bestChunk.heading_path);
        out.push({
          lexicalScore: Number(item.score),
          citation: {
            chunk_id: bestChunk.id,
            workspace_id: bestChunk.workspace_id,
            page_id: bestChunk.page_id,
            page_title: item.title,
            teamspace_id: item.teamspace_id,
            start_block_uuid: bestChunk.start_block_uuid,
            end_block_uuid: bestChunk.end_block_uuid,
            heading_path: headingPath,
            chunk_index: Number(bestChunk.chunk_index),
            content: bestChunk.content,
            content_hash: bestChunk.content_hash,
            token_estimate: Number(bestChunk.token_estimate),
            deep_link_uri: buildRagChunkDeepLinkUri(bestChunk.page_id, bestChunk.start_block_uuid),
            updated_at: toIso(bestChunk.updated_at),
          },
        });
      } else {
        // Fallback citation for readable pages that have not yet been chunked into `rag_chunk`
        if (seenChunkIds.has(item.page_id)) {
          continue;
        }
        seenChunkIds.add(item.page_id);
        const startBlockUuid = item.block_uuid ?? item.page_id;
        const content = (item.snippet?.trim() || item.title || '').trim() || item.title;
        out.push({
          lexicalScore: Number(item.score),
          citation: {
            chunk_id: item.page_id,
            workspace_id: scope.workspaceId,
            page_id: item.page_id,
            page_title: item.title,
            teamspace_id: item.teamspace_id,
            start_block_uuid: startBlockUuid,
            end_block_uuid: startBlockUuid,
            heading_path: [],
            chunk_index: 0,
            content,
            content_hash: computeChunkContentHash([], content),
            token_estimate: estimateTokens(content),
            deep_link_uri: buildRagChunkDeepLinkUri(item.page_id, startBlockUuid),
            updated_at: item.updated_at,
          },
        });
      }
    }

    return out;
  }

  private mapSemanticHitToCitation(hit: VectorSimilarityHit): RagChunkCitation {
    return {
      chunk_id: hit.chunkId,
      workspace_id: hit.workspaceId,
      page_id: hit.pageId,
      page_title: hit.pageTitle,
      teamspace_id: hit.teamspaceId,
      start_block_uuid: hit.startBlockUuid,
      end_block_uuid: hit.endBlockUuid,
      heading_path: [...hit.headingPath],
      chunk_index: hit.chunkIndex,
      content: hit.content,
      content_hash: hit.contentHash,
      token_estimate: hit.tokenEstimate,
      deep_link_uri: buildRagChunkDeepLinkUri(hit.pageId, hit.startBlockUuid),
      updated_at: toIso(hit.updatedAt),
    };
  }

  async retrieve(
    scope: ReadableAclScope,
    rawRequest: RagRetrieveRequest,
  ): Promise<RagRetrieveResponse> {
    assertReadableAclScope(scope);
    const request = RagRetrieveRequestSchema.parse(rawRequest);

    if (request.workspace_id !== scope.workspaceId) {
      throw new HttpError(
        403,
        'forbidden',
        'ReadableAclScope.workspaceId must match request.workspace_id',
      );
    }

    const modeRequested: RagRetrievalMode = request.mode;
    const { config, embeddingProvider, rerankProvider, vectorStore } =
      await this.ragIndexingService.resolveWorkspaceProviders(scope.workspaceId);

    const activeVectorStoreKind: RagVectorStoreKind | 'none' =
      config?.enabled && embeddingProvider.mode !== 'disabled' ? vectorStore.kind : 'none';

    if (request.filters?.page_ids && request.filters.page_ids.length === 0) {
      return RagRetrieveResponseSchema.parse({
        query: request.query,
        mode_requested: modeRequested,
        mode_executed: modeRequested === 'lexical_only' ? 'lexical_only' : modeRequested,
        degraded_to_lexical: false,
        degradation_reason: null,
        vector_store: activeVectorStoreKind,
        reranked: false,
        total_tokens_estimate: 0,
        results: [],
        provenance: {
          untrusted_content: true,
          acl_enforced: true,
          workspace_id: scope.workspaceId,
        },
      });
    }

    const candidateLimit = Math.min(
      MAX_CANDIDATE_POOL,
      Math.max(MIN_CANDIDATE_POOL, request.top_k * DEFAULT_CANDIDATE_MULTIPLIER),
    );

    let modeExecuted: RagRetrievalMode = modeRequested;
    let degradedToLexical = false;
    let degradationReason: string | null = null;
    let reportedVectorStore: RagVectorStoreKind | 'none' = activeVectorStoreKind;
    let semanticHits: VectorSimilarityHit[] = [];

    const wantsSemantic = modeRequested === 'hybrid' || modeRequested === 'semantic_only';
    const runSemanticLeg = async (): Promise<void> => {
      if (!wantsSemantic) {
        reportedVectorStore = 'none';
        return;
      }
      if (
        !config ||
        !config.enabled ||
        embeddingProvider instanceof DisabledEmbeddingProvider ||
        embeddingProvider.mode === 'disabled'
      ) {
        modeExecuted = 'lexical_only';
        degradedToLexical = true;
        degradationReason = 'embeddings_disabled';
        reportedVectorStore = 'none';
        return;
      }
      try {
        const embedRes = await embeddingProvider.embed({
          texts: [request.query],
          inputType: 'query',
        });
        const queryVector = embedRes.vectors[0];
        if (!queryVector || queryVector.length === 0) {
          throw new Error('Embedding provider returned an empty query vector');
        }
        semanticHits = await vectorStore.querySimilar(scope, {
          vector: queryVector,
          embeddingModel: embedRes.model,
          topK: candidateLimit,
          ...(request.filters ? { filters: request.filters } : {}),
        });
        reportedVectorStore = vectorStore.kind;
      } catch (err) {
        modeExecuted = 'lexical_only';
        degradedToLexical = true;
        degradationReason =
          err instanceof HttpError && typeof err.details?.['reason'] === 'string'
            ? err.details['reason']
            : 'semantic_retrieval_unavailable';
        reportedVectorStore = 'none';
        semanticHits = [];
      }
    };

    let lexicalHits: Array<{ citation: RagChunkCitation; lexicalScore: number }> = [];
    if (modeRequested === 'hybrid') {
      const [, lexRes] = await Promise.all([
        runSemanticLeg(),
        this.runLexicalLeg(scope, request, candidateLimit),
      ]);
      lexicalHits = lexRes;
    } else if (modeRequested === 'semantic_only') {
      await runSemanticLeg();
      if (modeExecuted !== 'semantic_only') {
        lexicalHits = await this.runLexicalLeg(scope, request, candidateLimit);
      }
    } else {
      reportedVectorStore = 'none';
      lexicalHits = await this.runLexicalLeg(scope, request, candidateLimit);
    }

    // -------------------------------------------------------------------------
    // Reciprocal Rank Fusion (RRF): score(c) = sum( 1 / (rrf_k + rank_i(c)) )
    // -------------------------------------------------------------------------
    const rrfK = request.rrf_k;
    const candidatesByChunkId = new Map<string, FusedCandidate>();

    lexicalHits.forEach((hit, idx) => {
      const rank = idx + 1;
      const contribution = 1 / (rrfK + rank);
      const id = hit.citation.chunk_id;
      const existing = candidatesByChunkId.get(id);
      if (existing) {
        existing.rrfScore += contribution;
        existing.lexicalRank = rank;
        existing.lexicalScore = hit.lexicalScore;
        existing.matchSources.add('lexical');
      } else {
        candidatesByChunkId.set(id, {
          citation: hit.citation,
          rrfScore: contribution,
          lexicalRank: rank,
          lexicalScore: hit.lexicalScore,
          semanticRank: null,
          semanticScore: null,
          rerankScore: null,
          matchSources: new Set<RagMatchSource>(['lexical']),
        });
      }
    });

    semanticHits.forEach((hit, idx) => {
      const rank = idx + 1;
      const contribution = 1 / (rrfK + rank);
      const citation = this.mapSemanticHitToCitation(hit);
      const id = citation.chunk_id;
      const existing = candidatesByChunkId.get(id);
      if (existing) {
        existing.rrfScore += contribution;
        existing.semanticRank = rank;
        existing.semanticScore = hit.similarity;
        existing.matchSources.add('semantic');
        // Prefer authoritative vector-hydrated citation metadata when both legs hit the same chunk
        existing.citation = citation;
      } else {
        candidatesByChunkId.set(id, {
          citation,
          rrfScore: contribution,
          lexicalRank: null,
          lexicalScore: null,
          semanticRank: rank,
          semanticScore: hit.similarity,
          rerankScore: null,
          matchSources: new Set<RagMatchSource>(['semantic']),
        });
      }
    });

    const fused = Array.from(candidatesByChunkId.values());
    fused.sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
      const semDiff = (b.semanticScore ?? -Infinity) - (a.semanticScore ?? -Infinity);
      if (semDiff !== 0) return semDiff;
      const lexDiff = (b.lexicalScore ?? -Infinity) - (a.lexicalScore ?? -Infinity);
      if (lexDiff !== 0) return lexDiff;
      return a.citation.chunk_id.localeCompare(b.citation.chunk_id);
    });

    // -------------------------------------------------------------------------
    // Optional Post-RRF RerankProvider
    // -------------------------------------------------------------------------
    let reranked = false;
    let orderedCandidates = fused;

    if (
      request.use_rerank !== false &&
      !(rerankProvider instanceof DisabledRerankProvider) &&
      rerankProvider.mode !== 'disabled' &&
      fused.length > 0
    ) {
      const rerankPool = fused.slice(0, Math.min(fused.length, Math.max(request.top_k * 2, 20)));
      try {
        const rerankRes = await rerankProvider.rerank({
          query: request.query,
          documents: rerankPool.map((c) => ({
            id: c.citation.chunk_id,
            text: formatCitationTextForRerank(c.citation),
          })),
          topN: request.top_k,
        });

        if (rerankRes.results.length > 0) {
          const byId = new Map(rerankPool.map((c) => [c.citation.chunk_id, c]));
          const reordered: FusedCandidate[] = [];
          for (const item of rerankRes.results) {
            const found = byId.get(item.id);
            if (!found) continue;
            found.rerankScore = item.relevanceScore;
            found.matchSources.add('rerank');
            reordered.push(found);
          }
          if (reordered.length > 0) {
            orderedCandidates = reordered;
            reranked = true;
          }
        }
      } catch {
        // Gracefully retain RRF ordering if optional reranker is unreachable
        reranked = false;
      }
    }

    // -------------------------------------------------------------------------
    // Apply top_k & max_tokens budget ceiling
    // -------------------------------------------------------------------------
    const finalResults: RagScoredChunk[] = [];
    let totalTokensEstimate = 0;
    let truncated = false;

    for (const candidate of orderedCandidates) {
      if (finalResults.length >= request.top_k) {
        break;
      }

      let citation = candidate.citation;
      if (finalResults.length === 0 && citation.token_estimate > request.max_tokens) {
        citation = truncateCitationToMaxTokens(citation, request.max_tokens);
        truncated = true;
      } else if (
        finalResults.length > 0 &&
        totalTokensEstimate + citation.token_estimate > request.max_tokens
      ) {
        truncated = true;
        break;
      }

      totalTokensEstimate += citation.token_estimate;
      const finalScore =
        reranked && candidate.rerankScore !== null
          ? candidate.rerankScore
          : Number(candidate.rrfScore.toFixed(6));

      finalResults.push({
        citation,
        score: finalScore,
        lexical_rank: candidate.lexicalRank,
        lexical_score: candidate.lexicalScore,
        semantic_rank: candidate.semanticRank,
        semantic_score: candidate.semanticScore,
        rerank_score: candidate.rerankScore,
        match_sources: Array.from(candidate.matchSources),
      });
    }

    return RagRetrieveResponseSchema.parse({
      query: request.query,
      mode_requested: modeRequested,
      mode_executed: modeExecuted,
      degraded_to_lexical: degradedToLexical,
      degradation_reason: degradationReason,
      vector_store: reportedVectorStore,
      reranked,
      total_tokens_estimate: totalTokensEstimate,
      truncated,
      results: finalResults,
      provenance: {
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: scope.workspaceId,
      },
    });
  }
}
