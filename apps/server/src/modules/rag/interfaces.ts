import type {
  RagEmbeddingProviderMode,
  RagRerankProviderMode,
  RagRetrievalFilter,
  RagRetrieveRequest,
  RagRetrieveResponse,
  RagVectorStoreKind,
} from '@yesson/contracts';

// ---------------------------------------------------------------------------
// Compile-Time Mandatory ACL Scope Boundary (ADR-0012 / P-M19-01)
// ---------------------------------------------------------------------------

/**
 * Mandatory ACL boundary required on every vector similarity query and RAG
 * retrieval call.
 *
 * `enforceAcl` is strictly typed as literal `true` (not `boolean`) and the
 * `scope` parameter on `VectorStore.querySimilar` and `RagAdapter.retrieve`
 * is non-optional, making un-scoped or ACL-bypassed vector queries a
 * TypeScript compile-time error.
 */
export interface ReadableAclScope {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly enforceAcl: true;
}

/**
 * Constructs a frozen `ReadableAclScope` enforcing `enforceAcl: true`.
 */
export function createReadableAclScope(
  workspaceId: string,
  actorId: string | null,
): ReadableAclScope {
  const normalizedWorkspaceId = workspaceId.trim();
  if (!normalizedWorkspaceId) {
    throw new Error('ReadableAclScope requires a non-empty workspaceId');
  }
  const normalizedActorId = actorId === null ? null : actorId.trim();
  if (normalizedActorId !== null && normalizedActorId.length === 0) {
    throw new Error('ReadableAclScope actorId must be a non-empty string or null');
  }
  return Object.freeze({
    workspaceId: normalizedWorkspaceId,
    actorId: normalizedActorId,
    enforceAcl: true as const,
  });
}

/**
 * Runtime defense-in-depth assertion verifying that a `ReadableAclScope` was
 * not forged or bypassed via unsafe casts.
 */
export function assertReadableAclScope(scope: ReadableAclScope): asserts scope is ReadableAclScope {
  if (!scope || typeof scope !== 'object') {
    throw new Error('Mandatory ReadableAclScope is required for vector/RAG queries');
  }
  if (scope.enforceAcl !== true) {
    throw new Error('ReadableAclScope.enforceAcl must strictly equal true');
  }
  if (typeof scope.workspaceId !== 'string' || scope.workspaceId.trim().length === 0) {
    throw new Error('ReadableAclScope.workspaceId must be a non-empty UUID');
  }
  if (
    scope.actorId !== null &&
    (typeof scope.actorId !== 'string' || scope.actorId.trim().length === 0)
  ) {
    throw new Error('ReadableAclScope.actorId must be a non-empty UUID or null');
  }
}

// ---------------------------------------------------------------------------
// Pluggable VectorStore Interface (Built-In PgVectorStore + External Adapters)
// ---------------------------------------------------------------------------

export interface UpsertRagChunkInput {
  readonly id: string;
  readonly workspaceId: string;
  readonly pageId: string;
  readonly startBlockUuid: string;
  readonly endBlockUuid: string;
  readonly headingPath: readonly string[];
  readonly chunkIndex: number;
  readonly content: string;
  readonly contentHash: string;
  readonly tokenEstimate: number;
  readonly embeddingModel: string | null;
  readonly embeddingDimensions: number | null;
  readonly embedding: readonly number[] | null;
  readonly embeddedAt?: Date | null;
}

export interface VectorSimilarityQuery {
  readonly vector: readonly number[];
  readonly embeddingModel: string;
  readonly topK: number;
  readonly minSimilarity?: number;
  readonly filters?: RagRetrievalFilter;
}

export interface VectorSimilarityHit {
  readonly chunkId: string;
  readonly workspaceId: string;
  readonly pageId: string;
  readonly pageTitle: string;
  readonly teamspaceId: string | null;
  readonly startBlockUuid: string;
  readonly endBlockUuid: string;
  readonly headingPath: readonly string[];
  readonly chunkIndex: number;
  readonly content: string;
  readonly contentHash: string;
  readonly tokenEstimate: number;
  readonly similarity: number;
  readonly updatedAt: Date;
}

/**
 * Pluggable vector storage & similarity search engine (built-in `PgVectorStore`
 * or optional external adapters such as Apache-2.0 Qdrant).
 *
 * SECURITY INVARIANT (`ADR-0012`):
 * `querySimilar` requires a non-optional `ReadableAclScope`. Implementations
 * MUST enforce workspace and per-actor read permissions before or alongside
 * top-k scoring (and external stores MUST additionally verify every returned
 * page via Postgres `PermissionsService` before returning hits).
 */
export interface VectorStore {
  readonly kind: RagVectorStoreKind;
  readonly supportsNativePreFilter: boolean;
  isAvailable(): Promise<boolean>;
  upsertChunks(
    workspaceId: string,
    chunks: readonly UpsertRagChunkInput[],
  ): Promise<{ upserted: number }>;
  deletePageChunks(workspaceId: string, pageId: string): Promise<{ deleted: number }>;
  deleteWorkspaceChunks(workspaceId: string): Promise<{ deleted: number }>;
  querySimilar(
    scope: ReadableAclScope,
    query: VectorSimilarityQuery,
  ): Promise<VectorSimilarityHit[]>;
}

// ---------------------------------------------------------------------------
// Pluggable EmbeddingProvider Interface (Default-OFF, Local or Allowlisted BYO)
// ---------------------------------------------------------------------------

export interface EmbedBatchRequest {
  readonly texts: readonly string[];
  readonly inputType?: 'document' | 'query';
  readonly signal?: AbortSignal;
}

export interface EmbedBatchResponse {
  readonly vectors: readonly (readonly number[])[];
  readonly model: string;
  readonly dimensions: number;
  readonly tokenUsage: number;
}

export interface ProviderHealthStatus {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly error?: string;
}

/**
 * Pluggable text embedding provider.
 * Fresh deployments MUST default to `mode = 'disabled'` (0 outbound network calls).
 */
export interface EmbeddingProvider {
  readonly mode: RagEmbeddingProviderMode;
  readonly model: string;
  readonly dimensions: number;
  readonly isExternalEgress: boolean;
  embed(request: EmbedBatchRequest): Promise<EmbedBatchResponse>;
  healthCheck?(): Promise<ProviderHealthStatus>;
}

// ---------------------------------------------------------------------------
// Pluggable RerankProvider Interface (Optional Post-RRF Reranking)
// ---------------------------------------------------------------------------

export interface RerankDocumentInput {
  readonly id: string;
  readonly text: string;
}

export interface RerankRequest {
  readonly query: string;
  readonly documents: readonly RerankDocumentInput[];
  readonly topN?: number;
  readonly signal?: AbortSignal;
}

export interface RerankResultItem {
  readonly id: string;
  readonly index: number;
  readonly relevanceScore: number;
}

export interface RerankResponse {
  readonly results: readonly RerankResultItem[];
  readonly model: string;
}

/**
 * Optional pluggable reranking provider (local OpenAI-compatible/TEI or
 * allowlisted BYO API). Default-OFF on fresh installations.
 */
export interface RerankProvider {
  readonly mode: RagRerankProviderMode;
  readonly model: string;
  readonly isExternalEgress: boolean;
  rerank(request: RerankRequest): Promise<RerankResponse>;
  healthCheck?(): Promise<ProviderHealthStatus>;
}

// ---------------------------------------------------------------------------
// Top-Level Mandatory-ACL RagAdapter Interface (Hybrid RRF + Lexical Fallback)
// ---------------------------------------------------------------------------

/**
 * High-level RAG retrieval orchestrator fusing lexical (`SearchAdapter`) and
 * semantic (`VectorStore`) hits via Reciprocal Rank Fusion + optional reranking,
 * with graceful lexical-only degradation when embeddings or `pgvector` are unavailable.
 *
 * SECURITY INVARIANT (`ADR-0012`):
 * `retrieve` requires a non-optional `ReadableAclScope` so no un-scoped
 * retrieval call can compile.
 */
export interface RagAdapter {
  readonly engine: string;
  retrieve(scope: ReadableAclScope, request: RagRetrieveRequest): Promise<RagRetrieveResponse>;
}
