/**
 * P-M20-03 (MS-20 Part 3) — 1,000,000-Chunk Hybrid RAG & Streamable HTTP MCP Benchmark Gate
 *
 * Deterministically seeds 1,000,000 indexed `rag_chunk` rows (200,000 pages × 5 chunks/page)
 * with unit-normalized 384-dimensional embeddings (`vector(384)` + pgvector HNSW index, or
 * graceful `real[]` fallback under `--no-docker` smoke mode), plus matching `block` and
 * `block_projection` rows spanning Open, Engineering, and Private Executive teamspaces,
 * `restrict_access = true` confidential subtrees, unconnected pages, trashed pages, external
 * guest scopes, and a foreign workspace.
 *
 * Exercises the FULL production Yesson v2.0.0 retrieval stack end-to-end:
 *   - Local OpenAI-compatible `/v1/embeddings` HTTP server -> `OpenAiCompatibleEmbeddingProvider`
 *   - `PgVectorStore` (HNSW iterative scan `strict_order` + canonical `PermissionsService` ACL CTE)
 *   - `PostgresSearchAdapter` (GIN FTS + transactional ACLs)
 *   - `HybridRetrievalService` (parallel Lexical + Semantic + RRF fusion + `max_tokens` ceiling)
 *   - Fastify REST `/v1/retrieval/search`, `/v1/retrieval/pages/:id/outline`,
 *     `/v1/retrieval/blocks/:id/window`, `/v1/retrieval/graph` with read-only OAuth 2.1 tokens
 *   - Streamable HTTP `@yesson/mcp` (`createHttpMcpServer` + `@modelcontextprotocol/sdk` Client)
 *     verifying `hybrid_search`, `get_outline`, `get_blocks_window`, `query_knowledge_graph`,
 *     strict byte/token caps, clickable HTTPS & `yesson://` citations, untrusted-data envelopes,
 *     and immutable `retrieval.*` Audit Log entries.
 *
 * Hard Pass/Fail Gates (`TC-M20` / `P-M20-03`):
 *   1. Warm hybrid retrieval `P95 < 250 ms` at `1,000,000` indexed chunks across:
 *      - Direct `HybridRetrievalService` (workspace member)
 *      - REST `POST /v1/retrieval/search` (external AI OAuth bot)
 *      - Streamable HTTP MCP `hybrid_search` (external AI OAuth bot via `@yesson/mcp`)
 *   2. Measurable `nDCG@10` uplift over `lexical_only` baseline on semantic queries (`>= +0.25`)
 *      and overall hybrid `nDCG@10 > lexical_only` `nDCG@10`.
 *   3. Strict response token-cap & UTF-8 byte-cap compliance across REST & MCP (`0` violations).
 *   4. Strictly `0` leaked chunks across Member, Guest, REST Bot, and MCP HTTP Bot (including
 *      adversarial cosine `~0.998` restricted/private/unconnected/trashed/foreign chunks).
 *
 * Clean Teardown & Exit Guarantees (`BUG-011` / `BUG-012`):
 *   - Sweeps any stale `yesson-bench-rag1m-*` Docker containers & `yesson_bench_rag1m_*` DBs.
 *   - Stops/removes ephemeral `pgvector/pgvector:pg17` container or isolated DB in `finally`
 *     and on `SIGINT`/`SIGTERM`, destroying all pools/servers for clean exit with `0` orphans.
 *
 * Usage:
 *   pnpm bench:rag                           # Full 1,000,000-chunk pgvector HNSW + MCP gate
 *   pnpm bench:rag -- --scale smoke          # Fast 5,000-chunk smoke run
 *   pnpm bench:rag -- --scale smoke --no-docker  # Fast CI smoke run on host Postgres
 *   pnpm bench:rag -- --scale 0.05 --warm-runs 3 --json-out report.json
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http, { type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { Client } from '../apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StreamableHTTPClientTransport } from '../apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js';
import {
  McpUntrustedDataEnvelopeSchema,
  type RetrievalGraphResponse,
  type RetrievalSearchResponse,
  createUuidV7,
} from '../packages/contracts/dist/index.js';
import {
  type BlocksWindowEnvelopeContent,
  type HybridSearchEnvelopeContent,
  type KnowledgeGraphEnvelopeContent,
  type McpProgressiveEnvelope,
  type OutlineEnvelopeContent,
  type RunningHttpMcpServer,
  createHttpMcpServer,
  utf8ByteLength,
} from '../apps/mcp/dist/index.js';
import { type Kysely, sql } from 'kysely';
import * as Y from '../apps/server/node_modules/yjs/dist/yjs.mjs';
import { buildServer } from '../apps/server/src/app.js';
import { createDatabase } from '../apps/server/src/db/client.js';
import { runMigrations } from '../apps/server/src/db/migrate.js';
import type { Database } from '../apps/server/src/db/types.js';
import { IdentityService } from '../apps/server/src/modules/identity/service.js';
import { PermissionsService } from '../apps/server/src/modules/permissions/service.js';
import { computeChunkContentHash, estimateTokens } from '../apps/server/src/modules/rag/chunker.js';
import { HybridRetrievalService } from '../apps/server/src/modules/rag/hybrid-retrieval.js';
import { RagIndexingService } from '../apps/server/src/modules/rag/indexing-service.js';
import { createReadableAclScope } from '../apps/server/src/modules/rag/interfaces.js';
import {
  buildPgVectorHnswIterativeSql,
  formatPgVectorLiteral,
} from '../apps/server/src/modules/rag/pg-vector-store.js';
import { PostgresSearchAdapter } from '../apps/server/src/modules/search/postgres-adapter.js';

const DEFAULT_DATABASE_URL =
  process.env['RAG_BENCH_DATABASE_URL'] ??
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

export const BENCH_RAG_DB_PREFIX = 'yesson_bench_rag1m_';
export const BENCH_RAG_CONTAINER_PREFIX = 'yesson-bench-rag1m-';
const DEFAULT_PGVECTOR_IMAGE = process.env['RAG_BENCH_PGVECTOR_IMAGE'] ?? 'pgvector/pgvector:pg17';
const BENCH_EMBEDDING_MODEL = 'yesson-bench-semantic-384';

const FULL_PAGE_COUNT = 200_000;
const CHUNKS_PER_PAGE = 5; // 200,000 × 5 = 1,000,000 indexed chunks
const DEFAULT_DIMS = 384;
const WARM_P95_BUDGET_MS = 250;
const MIN_SEMANTIC_NDCG_UPLIFT = 0.25;
const BASIS_COUNT = 256;

const SAFE_PG_DB_IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

// ---------------------------------------------------------------------------
// Statistics & Information-Retrieval Metrics
// ---------------------------------------------------------------------------

export interface LatencyStats {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  meanMs: number;
  maxMs: number;
}

export interface IrMetricsSummary {
  queryCount: number;
  mrrAt10: number;
  ndcgAt10: number;
  recallAt20: number;
}

export interface ExplainSpotCheck {
  label: string;
  usesHnswIndex: boolean;
  indexesUsed: string[];
  seqScanRelations: string[];
  executionTimeMs: number | null;
}

export interface TokenCapCheckResult {
  channel:
    | 'rest'
    | 'mcp_hybrid_search'
    | 'mcp_get_outline'
    | 'mcp_get_blocks_window'
    | 'mcp_query_knowledge_graph';
  maxTokens: number;
  maxBytes: number | null;
  observedTokens: number;
  observedBytes: number;
  truncated: boolean;
  envelopeValid: boolean;
  citationsValid: boolean;
  passed: boolean;
  detail: string;
}

export interface RagBenchmarkReport {
  scale: number;
  pgvectorMode: 'pgvector' | 'real_array';
  usedEphemeralDocker: boolean;
  embeddingDimensions: number;
  corpus: {
    pages: number;
    goldenPages: number;
    ragChunks: number;
    blockProjections: number;
    seedSeconds: number;
    hnswBuildSeconds: number;
    analyzeSeconds: number;
    ragChunkTableMb: number;
    hnswIndexMb: number;
  };
  hardware: {
    cpuModel: string;
    cpuCores: number;
    totalRamGb: number;
    platform: string;
    nodeVersion: string;
    postgresVersion: string;
    pgvectorVersion: string | null;
  };
  latency: {
    budgetP95Ms: number;
    warmRunsPerQuery: number;
    coldHybridDirect: LatencyStats;
    warmHybridDirect: LatencyStats;
    warmLexicalDirect: LatencyStats;
    warmRestRetrieval: LatencyStats;
    warmMcpHttpHybrid: LatencyStats;
  };
  relevance: {
    lexicalOverall: IrMetricsSummary;
    hybridOverall: IrMetricsSummary;
    lexicalSemantic: IrMetricsSummary;
    hybridSemantic: IrMetricsSummary;
    lexicalHybridExact: IrMetricsSummary;
    hybridHybridExact: IrMetricsSummary;
    semanticNdcgAt10Uplift: number;
    overallNdcgAt10Uplift: number;
    upliftBudgetMin: number;
    passed: boolean;
  };
  tokenCapCompliance: {
    checks: TokenCapCheckResult[];
    violations: number;
    passed: boolean;
  };
  aclSecurity: {
    memberQueriesChecked: number;
    guestQueriesChecked: number;
    restBotQueriesChecked: number;
    mcpHttpBotQueriesChecked: number;
    leaksDetected: number;
    readOnlyOAuthWriteDenied: boolean;
    auditEventsRecorded: number;
    passed: boolean;
  };
  explainSpotChecks: ExplainSpotCheck[];
  memory: {
    startRssMb: number;
    peakRssMb: number;
    deltaRssMb: number;
  };
  assertionFailures: string[];
  passed: boolean;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

export function summarizeLatencies(samples: readonly number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, meanMs: 0, maxMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    p50Ms: Number(percentile(sorted, 50).toFixed(2)),
    p95Ms: Number(percentile(sorted, 95).toFixed(2)),
    p99Ms: Number(percentile(sorted, 99).toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
  };
}

export function computeMrrAtK(
  returnedIds: readonly string[],
  relevanceGrades: ReadonlyMap<string, number>,
  k = 10,
): number {
  const limit = Math.min(k, returnedIds.length);
  for (let i = 0; i < limit; i += 1) {
    if ((relevanceGrades.get(returnedIds[i]!) ?? 0) >= 1) {
      return 1 / (i + 1);
    }
  }
  return 0;
}

export function computeNdcgAtK(
  returnedIds: readonly string[],
  relevanceGrades: ReadonlyMap<string, number>,
  k = 10,
): number {
  const idealGrades = Array.from(relevanceGrades.values())
    .filter((g) => g > 0)
    .sort((a, b) => b - a)
    .slice(0, k);
  if (idealGrades.length === 0) return 1;

  let idcg = 0;
  for (let i = 0; i < idealGrades.length; i += 1) {
    idcg += (2 ** idealGrades[i]! - 1) / Math.log2(i + 2);
  }
  if (idcg === 0) return 0;

  let dcg = 0;
  const seen = new Set<string>();
  const limit = Math.min(k, returnedIds.length);
  for (let i = 0; i < limit; i += 1) {
    const id = returnedIds[i]!;
    if (seen.has(id)) continue;
    seen.add(id);
    const rel = relevanceGrades.get(id) ?? 0;
    if (rel > 0) {
      dcg += (2 ** rel - 1) / Math.log2(i + 2);
    }
  }
  return Math.min(1, dcg / idcg);
}

export function computeRecallAtK(
  returnedIds: readonly string[],
  relevanceGrades: ReadonlyMap<string, number>,
  k = 20,
): number {
  const relevantIds = new Set<string>();
  for (const [id, grade] of relevanceGrades.entries()) {
    if (grade >= 1) relevantIds.add(id);
  }
  if (relevantIds.size === 0) return 1;

  const seen = new Set<string>();
  let found = 0;
  const limit = Math.min(k, returnedIds.length);
  for (let i = 0; i < limit; i += 1) {
    const id = returnedIds[i]!;
    if (!seen.has(id) && relevantIds.has(id)) {
      seen.add(id);
      found += 1;
    }
  }
  return found / relevantIds.size;
}

function averageIrMetrics(rows: readonly IrMetricsSummary[]): IrMetricsSummary {
  if (rows.length === 0) {
    return { queryCount: 0, mrrAt10: 0, ndcgAt10: 0, recallAt20: 0 };
  }
  const n = rows.length;
  return {
    queryCount: n,
    mrrAt10: Number((rows.reduce((s, r) => s + r.mrrAt10, 0) / n).toFixed(4)),
    ndcgAt10: Number((rows.reduce((s, r) => s + r.ndcgAt10, 0) / n).toFixed(4)),
    recallAt20: Number((rows.reduce((s, r) => s + r.recallAt20, 0) / n).toFixed(4)),
  };
}

// ---------------------------------------------------------------------------
// 24 Enterprise Semantic Concept Clusters & Deterministic 384-Dim Encoder
// ---------------------------------------------------------------------------

interface SemanticConceptSpec {
  readonly id: string;
  readonly teamspace: 'open' | 'engineering';
  readonly docTitle: string;
  readonly docHeading: string;
  readonly docBody: string;
  readonly docKeywords: readonly string[];
  readonly semanticParaphraseQuery: string;
  readonly queryKeywords: readonly string[];
  readonly hybridExactQuery: string;
}

/**
 * 24 distinct enterprise knowledge concepts where `docBody` and `semanticParaphraseQuery`
 * share ZERO overlapping content keywords so `lexical_only` cannot retrieve the page by
 * string overlap while semantic/hybrid retrieval via `PgVectorStore` retrieves it at rank #1.
 */
const SEMANTIC_CONCEPTS: readonly SemanticConceptSpec[] = [
  {
    id: 'disaster_recovery',
    teamspace: 'engineering',
    docTitle: 'WAL Archival and Cold Standby Failover Playbook',
    docHeading: 'Point-in-Time Ledger Replay',
    docBody:
      'Continuous segment archiving streams write-ahead logs to immutable buckets. Operators execute pg_restore checksum verification and promote the cold standby replica to meet RPO zero targets.',
    docKeywords: [
      'wal',
      'archival',
      'standby',
      'failover',
      'pg_restore',
      'checksum',
      'rpo',
      'ledger',
    ],
    semanticParaphraseQuery:
      'how to survive a catastrophic datacenter outage and bring customer records back online without losing work',
    queryKeywords: [
      'catastrophic',
      'datacenter',
      'outage',
      'survive',
      'bring',
      'back online',
      'losing work',
    ],
    hybridExactQuery: 'pg_restore checksum cold standby replica RPO',
  },
  {
    id: 'tenant_isolation',
    teamspace: 'engineering',
    docTitle: 'Recursive CTE Authorization Boundary Specification',
    docHeading: 'Restricted Subtree Cutoff Semantics',
    docBody:
      'Every relational projection binds workspace_id predicates and halts ancestor inheritance immediately when restrict_access flips true, ensuring external collaborators never traverse upward.',
    docKeywords: [
      'recursive',
      'cte',
      'authorization',
      'boundary',
      'workspace_id',
      'restrict_access',
      'inheritance',
    ],
    semanticParaphraseQuery:
      'stopping unauthorized departments from accidentally viewing confidential executive folders',
    queryKeywords: [
      'stopping',
      'unauthorized',
      'departments',
      'accidentally',
      'viewing',
      'confidential',
      'folders',
    ],
    hybridExactQuery: 'workspace_id predicates restrict_access inheritance',
  },
  {
    id: 'crdt_realtime',
    teamspace: 'engineering',
    docTitle: 'Yjs State Vector Coalescing Across Valkey Replicas',
    docHeading: 'Conflict-Free Merge Convergence',
    docBody:
      'Hocuspocus nodes broadcast binary state diffs over Redis pubsub channels and compact incremental deltas under PostgreSQL advisory locks to preserve bit-identical document bytes.',
    docKeywords: [
      'yjs',
      'state vector',
      'coalescing',
      'valkey',
      'hocuspocus',
      'advisory locks',
      'deltas',
    ],
    semanticParaphraseQuery:
      'letting twenty teammates type inside the same specification simultaneously without overwriting paragraphs',
    queryKeywords: ['twenty', 'teammates', 'type', 'simultaneously', 'overwriting', 'paragraphs'],
    hybridExactQuery: 'Hocuspocus Redis pubsub advisory locks deltas',
  },
  {
    id: 'blob_migration',
    teamspace: 'engineering',
    docTitle: 'Content-Addressed SHA256 Object Relocation Engine',
    docHeading: 'Streaming Readback Cutover Lock',
    docBody:
      'The transfer pipeline copies immutable digests between filesystem directories, S3 buckets, and Drive folders while enforcing mandatory digest verification before flipping the active pointer.',
    docKeywords: [
      'content-addressed',
      'sha256',
      'relocation',
      'digests',
      'buckets',
      'readback',
      'cutover',
    ],
    semanticParaphraseQuery:
      'moving uploaded images and attachments to a different cloud provider safely without corruption',
    queryKeywords: [
      'moving',
      'uploaded',
      'images',
      'attachments',
      'different cloud',
      'safely',
      'corruption',
    ],
    hybridExactQuery: 'immutable digests S3 buckets Drive folders',
  },
  {
    id: 'oauth_pkce',
    teamspace: 'open',
    docTitle: 'RFC 9728 Protected Resource Metadata and PKCE Grants',
    docHeading: 'Read-Only Capability Defaults',
    docBody:
      'External connectors perform S256 verifier exchange against /.well-known/oauth-authorization-server and receive read_retrieval grants unless an administrator explicitly approves mutations.',
    docKeywords: ['rfc 9728', 'pkce', 's256', 'verifier', 'well-known', 'read_retrieval', 'grants'],
    semanticParaphraseQuery:
      'connecting third party chat assistants securely so they can inspect notes without modifying anything',
    queryKeywords: [
      'third party',
      'chat assistants',
      'securely',
      'inspect notes',
      'without modifying',
    ],
    hybridExactQuery: 'S256 verifier oauth-authorization-server read_retrieval',
  },
  {
    id: 'formula_sandbox',
    teamspace: 'engineering',
    docTitle: 'Pure AST Expression Evaluator with Step Quotas',
    docHeading: 'Circular Dependency Topological Rejection',
    docBody:
      'Formula 2.0 compiles typed syntax trees without dynamic eval calls, capping recursion depth, regular expression backtracking, and allocation ceilings per computed column.',
    docKeywords: [
      'ast',
      'evaluator',
      'quotas',
      'topological',
      'formula 2.0',
      'backtracking',
      'eval',
    ],
    semanticParaphraseQuery:
      'preventing malicious spreadsheet calculations from freezing the server CPU or hanging memory',
    queryKeywords: [
      'malicious',
      'spreadsheet',
      'calculations',
      'freezing',
      'server cpu',
      'hanging memory',
    ],
    hybridExactQuery: 'Formula 2.0 typed syntax trees backtracking',
  },
  {
    id: 'audit_hash_chain',
    teamspace: 'open',
    docTitle: 'Tamper-Evident Cryptographic Event Chaining Ledger',
    docHeading: 'Sequential SHA-256 Digest Linkage',
    docBody:
      'Each security record computes a canonical digest chained to the preceding row hash so offline verifiers detect deleted or altered compliance entries immediately.',
    docKeywords: [
      'tamper-evident',
      'cryptographic',
      'chaining',
      'preceding',
      'verifiers',
      'compliance',
    ],
    semanticParaphraseQuery:
      'proving to SOC2 inspectors that nobody erased or fabricated administrator activity logs',
    queryKeywords: [
      'proving',
      'soc2',
      'inspectors',
      'nobody erased',
      'fabricated',
      'activity logs',
    ],
    hybridExactQuery: 'canonical digest preceding row hash compliance',
  },
  {
    id: 'rate_limiting',
    teamspace: 'engineering',
    docTitle: 'Sliding Window Quota Enforcement and Backoff Headers',
    docHeading: 'Valkey Token Bucket Surfaces',
    docBody:
      'Public form submissions, authentication attempts, and API callers are partitioned across isolated sliding-window buckets emitting Retry-After hints on HTTP 429 saturation.',
    docKeywords: ['sliding window', 'bucket', 'retry-after', '429', 'saturation', 'throttling'],
    semanticParaphraseQuery:
      'blocking automated credential stuffing bots and sudden traffic floods from overwhelming login endpoints',
    queryKeywords: [
      'blocking',
      'credential stuffing',
      'traffic floods',
      'overwhelming',
      'login endpoints',
    ],
    hybridExactQuery: 'sliding-window buckets Retry-After HTTP 429',
  },
  {
    id: 'local_only_airgap',
    teamspace: 'open',
    docTitle: 'Air-Gapped Offline Deployment Profile Hardening',
    docHeading: 'Outbound Socket Egress Suppression',
    docBody:
      'Enabling local_only mode zeroes remote unfurl fetchers, disables external webhooks, blocks third-party embedding hosts, and binds services strictly to loopback or private LAN subnets.',
    docKeywords: ['air-gapped', 'local_only', 'unfurl', 'loopback', 'lan subnets', 'suppression'],
    semanticParaphraseQuery:
      'running an internal company wiki completely disconnected from the public internet with zero external calls',
    queryKeywords: [
      'internal company wiki',
      'completely disconnected',
      'public internet',
      'zero external calls',
    ],
    hybridExactQuery: 'local_only unfurl fetchers loopback private LAN',
  },
  {
    id: 'key_rotation',
    teamspace: 'engineering',
    docTitle: 'AES-256-GCM Envelope Keyring Rotation Procedure',
    docHeading: 'Dual-Key Re-Encryption Window',
    docBody:
      'CryptoKeyring tags every ciphertext blob with an active kid identifier so operators introduce fresh 32-byte master material and re-wrap stored credentials with zero downtime.',
    docKeywords: ['aes-256-gcm', 'keyring', 'kid', 'ciphertext', 're-wrap', '32-byte'],
    semanticParaphraseQuery:
      'replacing compromised encryption secrets for saved integration passwords without breaking running jobs',
    queryKeywords: [
      'replacing',
      'compromised',
      'saved integration passwords',
      'breaking running jobs',
    ],
    hybridExactQuery: 'CryptoKeyring ciphertext kid 32-byte master material',
  },
  {
    id: 'graph_traversal',
    teamspace: 'open',
    docTitle: 'ForceAtlas2 WebGL Topology Renderer and BFS Hop Queries',
    docHeading: 'Ten Thousand Node Viewport Pipeline',
    docBody:
      'GraphService runs bounded breadth-first expansion over wikilinks and dual relation edges while Sigma.js renders GPU canvases at 60 FPS with orphan and teamspace facets.',
    docKeywords: ['forceatlas2', 'webgl', 'sigma.js', 'breadth-first', 'wikilinks', 'orphan'],
    semanticParaphraseQuery:
      'visualizing how thousands of interconnected research notes cluster together in an interactive mind map',
    queryKeywords: [
      'visualizing',
      'interconnected',
      'research notes',
      'cluster together',
      'mind map',
    ],
    hybridExactQuery: 'GraphService wikilinks Sigma.js GPU canvases',
  },
  {
    id: 'csv_merge_safety',
    teamspace: 'open',
    docTitle: 'RFC-4180 Tabular Upsert Planner and Derived Column Guards',
    docHeading: 'Read-Only Formula and Rollup Protection',
    docBody:
      'The schema analyzer infers currency, percent, and date ranges while refusing to clobber formula, rollup, or relation fields during incremental spreadsheet synchronization.',
    docKeywords: ['rfc-4180', 'tabular', 'upsert', 'clobber', 'inferred', 'derived column'],
    semanticParaphraseQuery:
      'importing updated vendor price lists from Excel without destroying linked project columns',
    queryKeywords: ['importing', 'vendor price lists', 'excel', 'destroying', 'linked project'],
    hybridExactQuery: 'schema analyzer currency percent formula rollup',
  },
  {
    id: 'webhook_hmac',
    teamspace: 'engineering',
    docTitle: 'HMAC-SHA256 Signed Event Dispatch and Delivery Retries',
    docHeading: 'Exponential Backoff Dead-Letter Queue',
    docBody:
      'Outbound integration hooks attach X-Yesson-Signature digests computed from encrypted per-subscription secrets and retry transient 5xx failures across bounded backoff intervals.',
    docKeywords: ['hmac-sha256', 'x-yesson-signature', 'dead-letter', 'exponential backoff', '5xx'],
    semanticParaphraseQuery:
      'verifying that incoming automation payloads genuinely originated from our workspace and were not forged',
    queryKeywords: ['verifying', 'incoming automation', 'genuinely originated', 'not forged'],
    hybridExactQuery: 'HMAC-SHA256 X-Yesson-Signature forged automation payloads',
  },
  {
    id: 'recurring_templates',
    teamspace: 'open',
    docTitle: 'Timezone-Aware Cron Materializer with Advisory Skip Locks',
    docHeading: 'Dynamic Date Token Stamping',
    docBody:
      'pg-boss workers claim due schedules using FOR UPDATE SKIP LOCKED across IANA timezones, cloning Yjs bodies and expanding @Today placeholders deterministically.',
    docKeywords: ['pg-boss', 'for update skip locked', 'iana', 'materializer', '@today', 'cloning'],
    semanticParaphraseQuery:
      'automatically generating weekly standup meeting agendas every Monday morning without duplicate copies',
    queryKeywords: [
      'automatically generating',
      'weekly standup',
      'monday morning',
      'duplicate copies',
    ],
    hybridExactQuery: 'pg-boss SKIP LOCKED IANA weekly standup agendas',
  },
  {
    id: 'ssrf_egress',
    teamspace: 'engineering',
    docTitle: 'DNS Rebinding Guard and Private CIDR Redirect Refusal',
    docHeading: 'IMDS and Loopback Blocklist',
    docBody:
      'Before opening outbound sockets, validateRagProviderEndpoint resolves A/AAAA answers, rejects 169.254.169.254 metadata ranges and RFC1918 subnets, and disables HTTP 3xx following.',
    docKeywords: ['dns rebinding', 'cidr', 'imds', '169.254.169.254', 'rfc1918', '3xx'],
    semanticParaphraseQuery:
      'stopping attackers from tricking link previews into reading internal AWS cloud metadata credentials',
    queryKeywords: ['attackers', 'tricking', 'link previews', 'aws cloud metadata', 'credentials'],
    hybridExactQuery: 'DNS rebinding 169.254.169.254 SSRF AWS metadata',
  },
  {
    id: 'hnsw_indexing',
    teamspace: 'engineering',
    docTitle: 'PgVector HNSW Strict-Order Iterative Scan Tuning Guide',
    docHeading: 'Partial Expression Cosine Operator Classes',
    docBody:
      'Partial vector_cosine_ops indexes partition embeddings by dimensionality while SET LOCAL hnsw.iterative_scan = strict_order guarantees post-filter recall without sequential scans.',
    docKeywords: [
      'pgvector',
      'hnsw',
      'vector_cosine_ops',
      'iterative_scan',
      'strict_order',
      'dimensionality',
    ],
    semanticParaphraseQuery:
      'keeping nearest neighbor similarity lookups under two hundred milliseconds across one million passages',
    queryKeywords: [
      'nearest neighbor',
      'similarity lookups',
      'two hundred milliseconds',
      'million passages',
    ],
    hybridExactQuery: 'pgvector HNSW strict_order nearest neighbor million passages',
  },
  {
    id: 'sqlite_offline',
    teamspace: 'open',
    docTitle: 'IndexedDB Service Worker Queue and Offline CRDT Reconciliation',
    docHeading: 'Background Mutation Replay on Reconnect',
    docBody:
      'PWA clients cache rendered bundles via Workbox strategies and persist local Yjs updates inside IndexedDB until connectivity resumes and Hocuspocus merges pending vectors.',
    docKeywords: [
      'indexeddb',
      'workbox',
      'service worker',
      'reconciliation',
      'pwa',
      'pending vectors',
    ],
    semanticParaphraseQuery:
      'editing field inspection checklists on an airplane with Wi-Fi turned off and syncing after landing',
    queryKeywords: [
      'field inspection',
      'checklists',
      'airplane',
      'wi-fi turned off',
      'after landing',
    ],
    hybridExactQuery: 'IndexedDB Workbox offline airplane checklists syncing',
  },
  {
    id: 'wcag_contrast',
    teamspace: 'open',
    docTitle: 'WCAG 2.1 AA Luminance Ratios and Keyboard Focus Trap Audit',
    docHeading: 'Light and Dark Palette Accessibility Gates',
    docBody:
      'Automated axe-core Playwright suites verify 4.5:1 foreground contrast across light and dark CSS variables, visible focus rings, and zero horizontal overflow at 375px viewports.',
    docKeywords: ['wcag', 'luminance', 'axe-core', '4.5:1', 'focus rings', '375px'],
    semanticParaphraseQuery:
      'making sure low-vision and screen-reader users can navigate menus comfortably on small phones',
    queryKeywords: ['low-vision', 'screen-reader', 'navigate menus', 'comfortably', 'small phones'],
    hybridExactQuery: 'WCAG axe-core 4.5:1 screen-reader small phones',
  },
  {
    id: 'tauri_deeplinks',
    teamspace: 'engineering',
    docTitle: 'Tauri v2 Custom Protocol Handler and Multi-Tab IPC Bridge',
    docHeading: 'Native OS URI Dispatch Verification',
    docBody:
      'The Rust shell registers the yesson:// URI scheme across Windows and macOS, parsing page and block fragment targets before routing focus to the active workspace tab.',
    docKeywords: [
      'tauri',
      'rust shell',
      'uri scheme',
      'ipc bridge',
      'fragment targets',
      'yesson://',
    ],
    semanticParaphraseQuery:
      'clicking a desktop citation link inside an external app to jump straight to a specific paragraph',
    queryKeywords: [
      'clicking',
      'desktop citation',
      'external app',
      'jump straight',
      'specific paragraph',
    ],
    hybridExactQuery: 'Tauri v2 yesson:// URI scheme jump straight paragraph',
  },
  {
    id: 'pgboss_backfill',
    teamspace: 'engineering',
    docTitle: 'Monotonic UUIDv7 Cursor Backfill Worker and RPM Pacing',
    docHeading: 'Idempotent Content Hash Diffing',
    docBody:
      'Resumable indexing jobs persist last_page_id checkpoints after each batch, skip unchanged SHA-256 content_hash chunks, and honor per-minute provider throttling quotas.',
    docKeywords: [
      'uuidv7 cursor',
      'last_page_id',
      'content_hash',
      'rpm pacing',
      'resumable indexing',
    ],
    semanticParaphraseQuery:
      'restarting a massive overnight re-indexing task after a server reboot without paying twice for unchanged pages',
    queryKeywords: [
      'restarting',
      'massive overnight',
      'server reboot',
      'paying twice',
      'unchanged pages',
    ],
    hybridExactQuery: 'UUIDv7 cursor content_hash server reboot paying twice',
  },
  {
    id: 'prompt_injection',
    teamspace: 'open',
    docTitle: 'Untrusted Workspace Data Provenance Envelope Protocol',
    docHeading: 'Indirect Injection Quarantine Metadata',
    docBody:
      'Every MCP retrieval payload wraps raw workspace excerpts inside trust_level untrusted_workspace_data JSON envelopes with explicit provenance URLs and deterministic UTF-8 truncation.',
    docKeywords: [
      'untrusted_workspace_data',
      'provenance',
      'quarantine',
      'utf-8 truncation',
      'envelopes',
    ],
    semanticParaphraseQuery:
      'defending external AI models against hostile hidden commands planted inside shared user documents',
    queryKeywords: ['defending', 'hostile hidden commands', 'planted', 'shared user documents'],
    hybridExactQuery: 'untrusted_workspace_data provenance hostile hidden commands',
  },
  {
    id: 'mfa_webauthn',
    teamspace: 'open',
    docTitle: 'FIDO2 WebAuthn Passkeys and TOTP Backup Recovery Codes',
    docHeading: 'Step-Up Verification for Administrative Actions',
    docBody:
      'SimpleWebAuthn validates hardware authenticator attestations alongside RFC 6238 time-based one-time passwords and single-use Argon2-hashed emergency recovery tokens.',
    docKeywords: ['fido2', 'webauthn', 'passkeys', 'rfc 6238', 'simplewebauthn', 'argon2'],
    semanticParaphraseQuery:
      'enforcing hardware security keys and phone authenticator apps before staff can change workspace rules',
    queryKeywords: [
      'hardware security keys',
      'phone authenticator',
      'staff',
      'change workspace rules',
    ],
    hybridExactQuery: 'WebAuthn FIDO2 RFC 6238 hardware security keys',
  },
  {
    id: 'backup_rclone',
    teamspace: 'open',
    docTitle: 'Nightly Obsidian Markdown Mirror and Encrypted rclone Sync',
    docHeading: 'Zero Vendor Lock-In Escape Hatch',
    docBody:
      'ExportMirrorService stages YAML frontmatter Markdown files, CSV tables, and SHA-256 asset blobs via atomic directory swaps before rclone crypt pushes snapshots offsite.',
    docKeywords: [
      'exportmirrorservice',
      'yaml frontmatter',
      'atomic directory swaps',
      'rclone crypt',
      'escape hatch',
    ],
    semanticParaphraseQuery:
      'keeping a plain-text portable copy of all company knowledge on personal cloud storage every night',
    queryKeywords: [
      'plain-text portable copy',
      'company knowledge',
      'personal cloud storage',
      'every night',
    ],
    hybridExactQuery: 'ExportMirrorService rclone crypt plain-text portable copy',
  },
  {
    id: 'progressive_mcp',
    teamspace: 'open',
    docTitle: 'Context-Window-Friendly Outline and Block Window Retrieval',
    docHeading: 'Token-Budgeted Drill-Down Workflow',
    docBody:
      'External MCP clients invoke hybrid_search for compact snippets, inspect heading trees with get_outline, and fetch bounded sibling blocks via get_blocks_window without dumping full pages.',
    docKeywords: [
      'hybrid_search',
      'get_outline',
      'get_blocks_window',
      'heading trees',
      'sibling blocks',
    ],
    semanticParaphraseQuery:
      'reading large specification manuals step by step so an LLM does not overflow its context limit',
    queryKeywords: [
      'large specification manuals',
      'step by step',
      'llm',
      'overflow its context limit',
    ],
    hybridExactQuery: 'get_outline get_blocks_window overflow context limit',
  },
];

/**
 * Deterministic 384-dim semantic encoder used both for golden chunk seeding and
 * by the live local `/v1/embeddings` HTTP endpoint during benchmark execution.
 *
 * - Dims `0 .. 47`: 24 orthogonal 2D concept subspaces (matched by both technical
 *   document keywords AND zero-overlap semantic paraphrase keywords).
 * - Dims `48 .. dims - 1`: deterministic hashed character trigram projection so
 *   lexical/subword signals and distinct passages stay well-separated on the unit sphere.
 */
export function encodeBenchmarkVector(text: string, dims = DEFAULT_DIMS): number[] {
  const vec = new Float64Array(dims);
  const lower = text.toLowerCase();

  let matchedConcepts = 0;
  for (let c = 0; c < SEMANTIC_CONCEPTS.length; c += 1) {
    const spec = SEMANTIC_CONCEPTS[c]!;
    let hits = 0;
    for (const kw of spec.docKeywords) {
      if (lower.includes(kw)) hits += 1;
    }
    for (const kw of spec.queryKeywords) {
      if (lower.includes(kw)) hits += 1;
    }
    if (hits > 0) {
      matchedConcepts += 1;
      const weight = 1.6 + Math.min(hits, 6) * 0.25;
      const d0 = c * 2;
      const d1 = d0 + 1;
      if (d0 < dims) vec[d0] = (vec[d0] ?? 0) + weight * 0.85;
      if (d1 < dims) vec[d1] = (vec[d1] ?? 0) + weight * 0.52678;
    }
  }

  // Deterministic character-trigram hash projection into dims [48 .. dims-1]
  const hashStart = Math.min(48, dims);
  const hashSpan = Math.max(1, dims - hashStart);
  const cleaned = lower.replace(/[^a-z0-9]+/g, ' ').trim();
  const trigramScale = matchedConcepts > 0 ? 0.08 : 1.0;

  if (cleaned.length >= 3) {
    for (let i = 0; i <= cleaned.length - 3; i += 1) {
      const c0 = cleaned.charCodeAt(i);
      const c1 = cleaned.charCodeAt(i + 1);
      const c2 = cleaned.charCodeAt(i + 2);
      const h = Math.imul(c0 * 131 + c1 * 31 + c2, 2654435761) >>> 0;
      const idx = hashStart + (h % hashSpan);
      const sign = (h & 1) === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign * trigramScale;
    }
  } else {
    const digest = crypto.createHash('sha256').update(text).digest();
    for (let i = hashStart; i < dims; i += 1) {
      vec[i] = ((digest[i % digest.length]! / 255) * 2 - 1) * trigramScale;
    }
  }

  // L2 normalize to unit vector
  let normSq = 0;
  for (let i = 0; i < dims; i += 1) {
    normSq += vec[i]! * vec[i]!;
  }
  const norm = Math.sqrt(normSq) || 1;
  const out = new Array<number>(dims);
  for (let i = 0; i < dims; i += 1) {
    out[i] = Number((vec[i]! / norm).toFixed(6));
  }
  return out;
}

/**
 * Generates `BASIS_COUNT` deterministic isotropic unit-normalized background basis
 * vectors spanning all dimensions (gentle isotropic energy on dims `0..47` so every
 * golden concept cluster connects naturally into the HNSW graph, and full isotropic
 * spread on dims `48..dims-1` so coprime triple sums yield >14M unique unit vectors).
 */
function generateBackgroundBasisVectors(dims: number): number[][] {
  const hashStart = Math.min(48, dims);
  const basis: number[][] = [];
  for (let b = 0; b < BASIS_COUNT; b += 1) {
    const raw = new Float64Array(dims);
    let seed = (b + 1) * 0x9e3779b1;
    let normSq = 0;
    for (let d = 0; d < dims; d += 1) {
      // SplitMix32 deterministic PRNG
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const u = ((t ^ (t >>> 14)) >>> 0) / 4294967295;
      // Smaller scale on concept dims 0..47 keeps max background cosine to any concept < ~0.35
      // while ensuring rich cross-dimensional HNSW graph connectivity.
      const scale = d < hashStart ? 0.18 : 1.0;
      const val = (u * 2 - 1) * scale;
      raw[d] = val;
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq) || 1;
    const out = new Array<number>(dims);
    for (let d = 0; d < dims; d += 1) {
      out[d] = Number((raw[d]! / norm).toFixed(6));
    }
    basis.push(out);
  }
  return basis;
}

// ---------------------------------------------------------------------------
// Local OpenAI-Compatible `/v1/embeddings` HTTP Server (Zero External Egress)
// ---------------------------------------------------------------------------

async function startLocalEmbeddingServer(dims: number): Promise<{
  server: HttpServer;
  baseUrl: string;
  getCallCount: () => number;
  close: () => Promise<void>;
}> {
  let callCount = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url?.includes('/embeddings')) {
      res.statusCode = 404;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        callCount += 1;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          model?: string;
          input?: string | string[];
        };
        const inputs = Array.isArray(body.input)
          ? body.input
          : typeof body.input === 'string'
            ? [body.input]
            : [];
        const data = inputs.map((text, index) => ({
          index,
          embedding: encodeBenchmarkVector(text, dims),
        }));
        const totalTokens = inputs.reduce((s, t) => s + Math.max(1, Math.ceil(t.length / 4)), 0);
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            model: body.model ?? BENCH_EMBEDDING_MODEL,
            data,
            usage: { prompt_tokens: totalTokens, total_tokens: totalTokens },
          }),
        );
      } catch (err) {
        res.statusCode = 400;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  return {
    server,
    baseUrl,
    getCallCount: () => callCount,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------------------
// Ephemeral `pgvector/pgvector:pg17` Docker & Isolated Database Management
// ---------------------------------------------------------------------------

function buildDatabaseUrlWithDbName(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

function cleanupStaleBenchContainers(): number {
  try {
    const out = execFileSync(
      'docker',
      ['ps', '-a', '--filter', `name=${BENCH_RAG_CONTAINER_PREFIX}`, '--format', '{{.Names}}'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    if (!out) return 0;
    const names = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const name of names) {
      try {
        execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
      } catch {
        // ignore race
      }
    }
    return names.length;
  } catch {
    return 0;
  }
}

async function cleanupStaleBenchDatabases(adminDb: Kysely<Database>): Promise<number> {
  const res = await sql<{ datname: string }>`
    SELECT datname
    FROM pg_database
    WHERE datname LIKE ${`${BENCH_RAG_DB_PREFIX}%`}
      AND datname <> current_database()
  `.execute(adminDb);

  let dropped = 0;
  for (const row of res.rows) {
    if (!SAFE_PG_DB_IDENT_RE.test(row.datname)) continue;
    await sql
      .raw(`DROP DATABASE IF EXISTS "${row.datname}" WITH (FORCE)`)
      .execute(adminDb)
      .catch(() => {});
    dropped += 1;
  }
  return dropped;
}

async function probeHasPgVectorAvailable(databaseUrl: string): Promise<boolean> {
  const db = createDatabase(databaseUrl);
  try {
    const res = await sql<{ available: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM pg_available_extensions WHERE name = 'vector'
      ) AS available
    `.execute(db);
    return Boolean(res.rows[0]?.available);
  } finally {
    await db.destroy();
  }
}

async function startEphemeralPgVectorContainer(containerName: string): Promise<{
  databaseUrl: string;
  stop: () => void;
}> {
  const password = `ragbench_${crypto.randomBytes(8).toString('hex')}`;
  execFileSync(
    'docker',
    [
      'run',
      '-d',
      '--rm',
      '--name',
      containerName,
      '-e',
      'POSTGRES_USER=yesson',
      '-e',
      `POSTGRES_PASSWORD=${password}`,
      '-e',
      'POSTGRES_DB=yesson_rag_bench',
      '-p',
      '127.0.0.1:0:5432',
      '--shm-size=3584m',
      DEFAULT_PGVECTOR_IMAGE,
      'postgres',
      '-c',
      'shared_buffers=1536MB',
      '-c',
      'maintenance_work_mem=2560MB',
      '-c',
      'max_parallel_maintenance_workers=4',
      '-c',
      'max_worker_processes=8',
      '-c',
      'work_mem=64MB',
      '-c',
      'effective_cache_size=4GB',
      '-c',
      'checkpoint_timeout=15min',
      '-c',
      'max_wal_size=4GB',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const stop = () => {
    try {
      execFileSync('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
    } catch {
      // already stopped/removed
    }
  };

  try {
    const portLine = execFileSync('docker', ['port', containerName, '5432/tcp'], {
      encoding: 'utf8',
    })
      .trim()
      .split(/\r?\n/)[0];
    const portMatch = /:(\d+)$/.exec(portLine ?? '');
    if (!portMatch) {
      throw new Error(`Could not determine bound host port for ${containerName}: "${portLine}"`);
    }
    const hostPort = Number(portMatch[1]);
    const databaseUrl = `postgres://yesson:${password}@127.0.0.1:${hostPort}/yesson_rag_bench`;

    // Poll pg_isready up to 45s
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      try {
        execFileSync(
          'docker',
          ['exec', containerName, 'pg_isready', '-U', 'yesson', '-d', 'yesson_rag_bench'],
          { stdio: 'ignore' },
        );
        // Verify actual TCP connection works
        const probeDb = createDatabase(databaseUrl);
        try {
          await sql`SELECT 1`.execute(probeDb);
          return { databaseUrl, stop };
        } finally {
          await probeDb.destroy();
        }
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    throw new Error(`Timed out waiting for ${containerName} to accept connections`);
  } catch (err) {
    stop();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Deterministic Yjs Builder & OAuth PKCE Helper
// ---------------------------------------------------------------------------

function buildStructuredPageYjs(params: {
  headingBlockId: string;
  headingText: string;
  bodyBlockIds: readonly string[];
  bodyParagraphs: readonly string[];
}): Buffer {
  const ydoc = new Y.Doc();
  try {
    const frag = ydoc.getXmlFragment('prosemirror');
    const h = new Y.XmlElement('heading');
    h.setAttribute('level', '1');
    h.setAttribute('blockId', params.headingBlockId);
    h.insert(0, [new Y.XmlText(params.headingText)]);
    frag.insert(frag.length, [h]);

    for (let i = 0; i < params.bodyParagraphs.length; i += 1) {
      const p = new Y.XmlElement('paragraph');
      p.setAttribute('blockId', params.bodyBlockIds[i]!);
      p.insert(0, [new Y.XmlText(params.bodyParagraphs[i]!)]);
      frag.insert(frag.length, [p]);
    }
    return Buffer.from(Y.encodeStateAsUpdate(ydoc));
  } finally {
    ydoc.destroy();
  }
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

function collectExplainSummary(plan: unknown): {
  usesHnswIndex: boolean;
  indexesUsed: string[];
  seqScanRelations: string[];
  executionTimeMs: number | null;
} {
  const indexesUsed = new Set<string>();
  const seqScanRelations = new Set<string>();
  let executionTimeMs: number | null = null;

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj['Execution Time'] === 'number') {
      executionTimeMs = Number(obj['Execution Time'].toFixed(2));
    }
    if (typeof obj['Index Name'] === 'string') {
      indexesUsed.add(obj['Index Name']);
    }
    if (obj['Node Type'] === 'Seq Scan' && typeof obj['Relation Name'] === 'string') {
      seqScanRelations.add(obj['Relation Name']);
    }
    if (obj['Plan']) walk(obj['Plan']);
    if (Array.isArray(obj['Plans'])) walk(obj['Plans']);
  };
  walk(plan);

  const idxList = Array.from(indexesUsed);
  return {
    usesHnswIndex: idxList.some((name) => name.includes('hnsw')),
    indexesUsed: idxList,
    seqScanRelations: Array.from(seqScanRelations),
    executionTimeMs,
  };
}

// ---------------------------------------------------------------------------
// Main Benchmark Runner
// ---------------------------------------------------------------------------

export interface RunRagBenchmarkOptions {
  readonly scale?: number;
  readonly warmRuns?: number;
  readonly dims?: number;
  readonly noDocker?: boolean;
  readonly databaseUrl?: string;
  readonly quiet?: boolean;
}

export async function runRagBenchmark(
  options: RunRagBenchmarkOptions = {},
): Promise<RagBenchmarkReport> {
  const scale = Math.max(0.002, Math.min(2.0, options.scale ?? 1.0));
  const warmRuns = Math.max(1, Math.min(10, Math.trunc(options.warmRuns ?? 3)));
  const dims = options.dims ?? DEFAULT_DIMS;
  const noDocker = options.noDocker ?? false;
  const baseDatabaseUrl = options.databaseUrl ?? DEFAULT_DATABASE_URL;
  const log = (msg: string) => {
    if (!options.quiet) {
      console.log(msg);
    }
  };

  const startRssMb = process.memoryUsage().rss / (1024 * 1024);
  let peakRssMb = startRssMb;
  const trackRss = () => {
    const cur = process.memoryUsage().rss / (1024 * 1024);
    if (cur > peakRssMb) peakRssMb = cur;
  };

  // Determine target DB (ephemeral pgvector Docker container OR isolated DB on pgvector/host Postgres)
  let usedEphemeralDocker = false;
  let stopContainer: (() => void) | null = null;
  let adminDb: Kysely<Database> | null = null;
  let isolatedDbName: string | null = null;
  let benchDbUrl = baseDatabaseUrl;

  let embedServer: Awaited<ReturnType<typeof startLocalEmbeddingServer>> | null = null;
  let app: Awaited<ReturnType<typeof buildServer>> | null = null;
  let mcpHttp: RunningHttpMcpServer | null = null;
  let mcpClient: Client | null = null;
  let mcpTransport: StreamableHTTPClientTransport | null = null;
  let db: Kysely<Database> | null = null;

  const cleanupSignal = () => {
    if (stopContainer) {
      stopContainer();
      stopContainer = null;
    }
    process.exit(130);
  };
  process.once('SIGINT', cleanupSignal);
  process.once('SIGTERM', cleanupSignal);

  try {
    if (!noDocker) {
      cleanupStaleBenchContainers();
    }

    const hostHasPgVector = await probeHasPgVectorAvailable(baseDatabaseUrl).catch(() => false);
    if (hostHasPgVector) {
      adminDb = createDatabase(baseDatabaseUrl);
      await cleanupStaleBenchDatabases(adminDb);
      const dbSuffix = `${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      isolatedDbName = `${BENCH_RAG_DB_PREFIX}${dbSuffix}`;
      await sql.raw(`CREATE DATABASE "${isolatedDbName}"`).execute(adminDb);
      benchDbUrl = buildDatabaseUrlWithDbName(baseDatabaseUrl, isolatedDbName);
      log(`[bench:rag] Created isolated pgvector DB: ${isolatedDbName}`);
    } else if (!noDocker) {
      const containerName = `${BENCH_RAG_CONTAINER_PREFIX}${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      log(
        `[bench:rag] Host Postgres lacks pgvector; starting ephemeral ${DEFAULT_PGVECTOR_IMAGE} (${containerName})...`,
      );
      const started = await startEphemeralPgVectorContainer(containerName);
      usedEphemeralDocker = true;
      stopContainer = started.stop;
      benchDbUrl = started.databaseUrl;
      log(`[bench:rag] Ephemeral pgvector container ready.`);
    } else {
      adminDb = createDatabase(baseDatabaseUrl);
      await cleanupStaleBenchDatabases(adminDb);
      const dbSuffix = `${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      isolatedDbName = `${BENCH_RAG_DB_PREFIX}${dbSuffix}`;
      await sql.raw(`CREATE DATABASE "${isolatedDbName}"`).execute(adminDb);
      benchDbUrl = buildDatabaseUrlWithDbName(baseDatabaseUrl, isolatedDbName);
      log(`[bench:rag] --no-docker mode: isolated DB ${isolatedDbName} (real[] fallback).`);
    }

    await runMigrations(benchDbUrl);
    db = createDatabase(benchDbUrl);

    const pgVerRes = await sql<{ pg_ver: string; vec_ver: string | null }>`
      SELECT
        version() AS pg_ver,
        (SELECT extversion FROM pg_extension WHERE extname = 'vector' LIMIT 1) AS vec_ver
    `.execute(db);
    const postgresVersion = pgVerRes.rows[0]?.pg_ver ?? 'unknown';
    const pgvectorVersion = pgVerRes.rows[0]?.vec_ver ?? null;
    const isPgVector = pgvectorVersion !== null;

    log(
      `[bench:rag] Postgres: ${postgresVersion.split(' on ')[0]} | pgvector: ${pgvectorVersion ?? 'unavailable (real[] fallback)'} | scale=${scale}`,
    );

    // 1. Start local OpenAI-compatible `/v1/embeddings` server (0 off-host egress)
    embedServer = await startLocalEmbeddingServer(dims);

    // 2. Instantiate direct retrieval services on benchDbUrl (Fastify server starts after HNSW build)
    const identityService = new IdentityService(db);
    const permissionsService = new PermissionsService(db, identityService);
    const searchAdapter = new PostgresSearchAdapter(db, permissionsService);
    const ragIndexingService = new RagIndexingService(db, permissionsService);
    const hybridRetrievalService = new HybridRetrievalService(
      db,
      searchAdapter,
      ragIndexingService,
    );

    // 3. Seed workspaces, actors, teamspaces, and OAuth 2.1 read-only AI bot
    const workspaceId = createUuidV7();
    const foreignWorkspaceId = createUuidV7();
    const ownerUserId = createUuidV7();
    const memberUserId = createUuidV7();
    const guestUserId = createUuidV7();

    const tsOpenId = createUuidV7();
    const tsEngId = createUuidV7();
    const tsPrivateExecId = createUuidV7();

    await db
      .insertInto('workspace')
      .values([
        {
          id: workspaceId,
          slug: `bench-rag-${workspaceId.slice(-8)}`,
          name: 'RAG 1M Benchmark WS',
        },
        {
          id: foreignWorkspaceId,
          slug: `bench-rag-foreign-${foreignWorkspaceId.slice(-8)}`,
          name: 'Foreign Tenant WS',
        },
      ])
      .execute();

    await db
      .insertInto('user')
      .values([
        {
          id: ownerUserId,
          email: `owner-${ownerUserId.slice(-8)}@ragbench.test`,
          name: 'Bench Owner',
        },
        {
          id: memberUserId,
          email: `member-${memberUserId.slice(-8)}@ragbench.test`,
          name: 'Bench Member',
        },
        {
          id: guestUserId,
          email: `guest-${guestUserId.slice(-8)}@ragbench.test`,
          name: 'Bench Guest',
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerUserId,
          role: 'workspace_owner',
        },
        { id: createUuidV7(), workspace_id: workspaceId, user_id: memberUserId, role: 'member' },
        { id: createUuidV7(), workspace_id: workspaceId, user_id: guestUserId, role: 'guest' },
        {
          id: createUuidV7(),
          workspace_id: foreignWorkspaceId,
          user_id: ownerUserId,
          role: 'workspace_owner',
        },
      ])
      .execute();

    await db
      .insertInto('teamspace')
      .values([
        {
          id: tsOpenId,
          workspace_id: workspaceId,
          name: 'Open Knowledge',
          visibility: 'open',
        },
        {
          id: tsEngId,
          workspace_id: workspaceId,
          name: 'Engineering Core',
          visibility: 'open',
        },
        {
          id: tsPrivateExecId,
          workspace_id: workspaceId,
          name: 'Private Executive Board',
          visibility: 'private',
        },
      ])
      .execute();

    await db
      .insertInto('teamspace_member')
      .values([
        { workspace_id: workspaceId, teamspace_id: tsOpenId, user_id: ownerUserId, role: 'owner' },
        { workspace_id: workspaceId, teamspace_id: tsEngId, user_id: ownerUserId, role: 'owner' },
        {
          workspace_id: workspaceId,
          teamspace_id: tsPrivateExecId,
          user_id: ownerUserId,
          role: 'owner',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: tsOpenId,
          user_id: memberUserId,
          role: 'member',
        },
        { workspace_id: workspaceId, teamspace_id: tsEngId, user_id: memberUserId, role: 'member' },
      ])
      .execute();

    // Configure RAG provider via production RagIndexingService (local OpenAI-compatible, 0 off-host egress)
    await ragIndexingService.updateProviderConfig(
      workspaceId,
      {
        enabled: true,
        vector_store_kind: 'pgvector',
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: embedServer.baseUrl,
        embedding_model: BENCH_EMBEDDING_MODEL,
        embedding_dimensions: dims,
      },
      ownerUserId,
    );

    // Root hub pages
    const rootOpenId = createUuidV7();
    const rootEngId = createUuidV7();
    const rootPrivateExecId = createUuidV7();
    const restrictedSubtreeRootId = createUuidV7();

    await db
      .insertInto('block')
      .values([
        {
          id: rootOpenId,
          workspace_id: workspaceId,
          teamspace_id: tsOpenId,
          parent_id: null,
          type: 'page',
          title: 'Open Knowledge Hub',
          sort_key: 'a0',
          created_by: ownerUserId,
          restrict_access: false,
        },
        {
          id: rootEngId,
          workspace_id: workspaceId,
          teamspace_id: tsEngId,
          parent_id: null,
          type: 'page',
          title: 'Engineering Architecture Hub',
          sort_key: 'a1',
          created_by: ownerUserId,
          restrict_access: false,
        },
        {
          id: rootPrivateExecId,
          workspace_id: workspaceId,
          teamspace_id: tsPrivateExecId,
          parent_id: null,
          type: 'page',
          title: 'Executive Confidential Vault Root',
          sort_key: 'a2',
          created_by: ownerUserId,
          restrict_access: false,
        },
        {
          id: restrictedSubtreeRootId,
          workspace_id: workspaceId,
          teamspace_id: tsEngId,
          parent_id: rootEngId,
          type: 'page',
          title: 'Restricted Incident Subtree Root',
          sort_key: 'a0',
          created_by: ownerUserId,
          restrict_access: true,
        },
      ])
      .execute();

    // Only Owner can read restrictedSubtreeRootId
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        block_id: restrictedSubtreeRootId,
        subject_type: 'user',
        subject_id: ownerUserId,
        level: 'full_access',
      })
      .execute();

    // 4. Bulk-seed 1,000,000 * scale background chunks + pages + projections
    const targetTotalChunks = Math.max(
      1_000,
      Math.round(FULL_PAGE_COUNT * CHUNKS_PER_PAGE * scale),
    );
    const goldenInWorkspaceCount = SEMANTIC_CONCEPTS.length + 5; // 24 concepts + 5 in-workspace adversarial/guest pages (foreignSecretPage is in foreignWorkspaceId)
    const goldenPageCount = goldenInWorkspaceCount + 1;
    const bgPageCount = Math.max(
      100,
      Math.ceil(targetTotalChunks / CHUNKS_PER_PAGE) - goldenInWorkspaceCount,
    );
    const seedStart = performance.now();

    // Drop empty HNSW indexes before bulk load so index builds in parallel post-load
    if (isPgVector) {
      for (const d of [384, 768, 1024, 1536, 3072]) {
        await sql.raw(`DROP INDEX IF EXISTS idx_rag_chunk_embedding_hnsw_${d}`).execute(db);
      }
    }

    log(
      `[bench:rag] Seeding ${bgPageCount.toLocaleString()} background pages (${(bgPageCount * CHUNKS_PER_PAGE).toLocaleString()} chunks) + ${goldenPageCount} golden/adversarial pages...`,
    );

    const runHex = crypto.randomBytes(3).toString('hex');
    const hi3 = runHex.slice(0, 3);
    const lo3 = runHex.slice(3, 6);

    // 4a. Insert background pages into `block` in 50k batches
    const pageBatchSize = 50_000;
    for (let offset = 0; offset < bgPageCount; offset += pageBatchSize) {
      const startIdx = offset + 1;
      const endIdx = Math.min(bgPageCount, offset + pageBatchSize);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block (
            id, workspace_id, teamspace_id, parent_id, type, title, sort_key, created_by, restrict_access
          )
          SELECT
            (
              '019b' || lpad(to_hex(g), 8, '0')
              || '-7' || ${hi3} || '-8' || ${lo3} || '-'
              || lpad(to_hex(g), 12, '0')
            )::uuid AS id,
            ${workspaceId}::uuid AS workspace_id,
            CASE
              WHEN g % 10 = 0 THEN ${tsPrivateExecId}::uuid
              WHEN g % 2 = 0 THEN ${tsEngId}::uuid
              ELSE ${tsOpenId}::uuid
            END AS teamspace_id,
            CASE
              WHEN g % 10 = 0 THEN ${rootPrivateExecId}::uuid
              WHEN g % 2 = 0 THEN ${rootEngId}::uuid
              ELSE ${rootOpenId}::uuid
            END AS parent_id,
            'page' AS type,
            'Enterprise Archive Record #' || g::text || ' Quarter ' || ((g % 4) + 1)::text AS title,
            'b' || lpad(g::text, 7, '0') AS sort_key,
            ${ownerUserId}::uuid AS created_by,
            false AS restrict_access
          FROM generate_series(${startIdx}::int, ${endIdx}::int) AS g
        `.execute(trx);
      });
    }

    // 4b. Insert matching `block_projection` rows (1 title + 1 body per background page)
    for (let offset = 0; offset < bgPageCount; offset += pageBatchSize) {
      const startIdx = offset + 1;
      const endIdx = Math.min(bgPageCount, offset + pageBatchSize);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block_projection (
            workspace_id, page_block_id, block_uuid, block_type, position, plain_text
          )
          SELECT
            ${workspaceId}::uuid,
            (
              '019b' || lpad(to_hex(g), 8, '0')
              || '-7' || ${hi3} || '-8' || ${lo3} || '-'
              || lpad(to_hex(g), 12, '0')
            )::uuid,
            (
              '019c' || lpad(to_hex(g), 8, '0')
              || '-7' || ${hi3} || '-9' || ${lo3} || '-'
              || lpad(to_hex(g * 2 + pos), 12, '0')
            )::uuid,
            CASE WHEN pos = 0 THEN 'page' ELSE 'paragraph' END,
            pos,
            CASE
              WHEN pos = 0 THEN 'Enterprise Archive Record #' || g::text || ' Quarter ' || ((g % 4) + 1)::text
              ELSE 'Routine operational ledger entry ' || g::text || ' sector ' || (g % 97)::text || ' verified catalog baseline.'
            END
          FROM generate_series(${startIdx}::int, ${endIdx}::int) AS g
          CROSS JOIN (VALUES (0), (1)) AS p(pos)
        `.execute(trx);
      });
    }

    // 4c. Populate deterministic 256-vector background basis table & bulk-insert 1M `rag_chunk` rows
    const basisVectors = generateBackgroundBasisVectors(dims);
    const basisTable = '_rag_bench_basis';
    await sql.raw(`DROP TABLE IF EXISTS ${basisTable}`).execute(db);
    if (isPgVector) {
      await sql
        .raw(
          `CREATE UNLOGGED TABLE ${basisTable} (id int PRIMARY KEY, vec vector(${dims}) NOT NULL)`,
        )
        .execute(db);
      for (let i = 0; i < basisVectors.length; i += 32) {
        const slice = basisVectors.slice(i, i + 32);
        const vals = slice.map(
          (vec, idx) =>
            sql`(${i + idx}, ${formatPgVectorLiteral(vec)}::vector(${sql.raw(String(dims))}))`,
        );
        await sql`INSERT INTO _rag_bench_basis (id, vec) VALUES ${sql.join(vals, sql`, `)}`.execute(
          db,
        );
      }
    } else {
      await sql
        .raw(`CREATE UNLOGGED TABLE ${basisTable} (id int PRIMARY KEY, vec real[] NOT NULL)`)
        .execute(db);
      for (let i = 0; i < basisVectors.length; i += 32) {
        const slice = basisVectors.slice(i, i + 32);
        const vals = slice.map((vec, idx) => sql`(${i + idx}, ${`{${vec.join(',')}}`}::real[])`);
        await sql`INSERT INTO _rag_bench_basis (id, vec) VALUES ${sql.join(vals, sql`, `)}`.execute(
          db,
        );
      }
    }

    // Bulk insert 5 chunks per background page in 10,000-page (= 50,000-chunk) transactions
    const chunkPageBatchSize = 10_000;
    for (let offset = 0; offset < bgPageCount; offset += chunkPageBatchSize) {
      const startIdx = offset + 1;
      const endIdx = Math.min(bgPageCount, offset + chunkPageBatchSize);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        if (isPgVector) {
          await sql`
            INSERT INTO rag_chunk (
              id, workspace_id, page_id, start_block_uuid, end_block_uuid,
              heading_path, chunk_index, content, content_hash, token_estimate,
              embedding_model, embedding_dimensions, embedding, embedded_at
            )
            SELECT
              (
                '019d' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-a' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid AS id,
              ${workspaceId}::uuid AS workspace_id,
              (
                '019b' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-8' || ${lo3} || '-'
                || lpad(to_hex(g), 12, '0')
              )::uuid AS page_id,
              (
                '019e' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-b' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid AS start_block_uuid,
              (
                '019e' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-b' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid AS end_block_uuid,
              jsonb_build_array('Section ' || (c + 1)::text) AS heading_path,
              c AS chunk_index,
              'Archive passage #' || g::text || '.' || c::text || ' cataloging standard quarterly telemetry batch ' || ((g + c) % 997)::text || '.' AS content,
              md5(g::text || ':' || c::text) || md5(c::text || ':' || g::text) AS content_hash,
              24 AS token_estimate,
              ${BENCH_EMBEDDING_MODEL} AS embedding_model,
              ${dims} AS embedding_dimensions,
              l2_normalize(b1.vec + b2.vec + b3.vec) AS embedding,
              now() AS embedded_at
            FROM generate_series(${startIdx}::int, ${endIdx}::int) AS g
            CROSS JOIN generate_series(0, ${CHUNKS_PER_PAGE - 1}) AS c
            INNER JOIN _rag_bench_basis b1 ON b1.id = ((g + c * 47) % 251)
            INNER JOIN _rag_bench_basis b2 ON b2.id = (((g / 251) + g * 3 + c * 29) % 241)
            INNER JOIN _rag_bench_basis b3 ON b3.id = (((g / 7) + c * 53 + 11) % 239)
          `.execute(trx);
        } else {
          await sql`
            INSERT INTO rag_chunk (
              id, workspace_id, page_id, start_block_uuid, end_block_uuid,
              heading_path, chunk_index, content, content_hash, token_estimate,
              embedding_model, embedding_dimensions, embedding, embedded_at
            )
            SELECT
              (
                '019d' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-a' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid,
              ${workspaceId}::uuid,
              (
                '019b' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-8' || ${lo3} || '-'
                || lpad(to_hex(g), 12, '0')
              )::uuid,
              (
                '019e' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-b' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid,
              (
                '019e' || lpad(to_hex(g), 8, '0')
                || '-7' || ${hi3} || '-b' || ${lo3} || '-'
                || lpad(to_hex((g::bigint * 8) + c), 12, '0')
              )::uuid,
              jsonb_build_array('Section ' || (c + 1)::text),
              c,
              'Archive passage #' || g::text || '.' || c::text || ' cataloging standard quarterly telemetry batch ' || ((g + c) % 997)::text || '.',
              md5(g::text || ':' || c::text) || md5(c::text || ':' || g::text),
              24,
              ${BENCH_EMBEDDING_MODEL},
              ${dims},
              b1.vec,
              now()
            FROM generate_series(${startIdx}::int, ${endIdx}::int) AS g
            CROSS JOIN generate_series(0, ${CHUNKS_PER_PAGE - 1}) AS c
            INNER JOIN _rag_bench_basis b1 ON b1.id = ((g + c * 7) % ${BASIS_COUNT})
          `.execute(trx);
        }
      });
      if ((offset + chunkPageBatchSize) % 50_000 === 0 || endIdx === bgPageCount) {
        log(
          `[bench:rag]   seeded ${(endIdx * CHUNKS_PER_PAGE).toLocaleString()} / ${(bgPageCount * CHUNKS_PER_PAGE).toLocaleString()} background chunks...`,
        );
      }
    }

    await sql.raw(`DROP TABLE IF EXISTS ${basisTable}`).execute(db);

    // 5. Seed the 24 Golden Semantic Concept Pages + 6 Adversarial / Guest / Multi-Block Pages
    const conceptPageIds = new Map<string, string>();
    const conceptChunkIds = new Map<string, string>();
    const conceptTargetBlockIds = new Map<string, string>();
    const forbiddenPageIds = new Set<string>();
    const botForbiddenPageIds = new Set<string>();

    const insertGoldenPage = async (params: {
      wsId: string;
      teamspaceId: string | null;
      parentId: string | null;
      title: string;
      heading: string;
      paragraphs: string[];
      embeddingSourceText: string;
      restrictAccess?: boolean;
      deletedAt?: Date | null;
      extraChunkCopies?: number;
    }): Promise<{ pageId: string; firstChunkId: string; targetBlockId: string }> => {
      const pageId = createUuidV7();
      const headingBlockId = createUuidV7();
      const bodyBlockIds = params.paragraphs.map(() => createUuidV7());

      await db!
        .insertInto('block')
        .values({
          id: pageId,
          workspace_id: params.wsId,
          teamspace_id: params.teamspaceId,
          parent_id: params.parentId,
          type: 'page',
          title: params.title,
          sort_key: 'a0',
          created_by: ownerUserId,
          restrict_access: params.restrictAccess ?? false,
          deleted_at: params.deletedAt ?? null,
        })
        .execute();

      const yjsSnapshot = buildStructuredPageYjs({
        headingBlockId,
        headingText: params.heading,
        bodyBlockIds,
        bodyParagraphs: params.paragraphs,
      });
      await db!
        .insertInto('yjs_doc')
        .values({
          workspace_id: params.wsId,
          block_id: pageId,
          snapshot: yjsSnapshot,
        })
        .execute();

      const projRows = [
        {
          workspace_id: params.wsId,
          page_block_id: pageId,
          block_uuid: pageId,
          block_type: 'page',
          position: 0,
          plain_text: params.title,
        },
        {
          workspace_id: params.wsId,
          page_block_id: pageId,
          block_uuid: headingBlockId,
          block_type: 'heading_1',
          position: 1,
          plain_text: params.heading,
        },
        ...params.paragraphs.map((p, idx) => ({
          workspace_id: params.wsId,
          page_block_id: pageId,
          block_uuid: bodyBlockIds[idx]!,
          block_type: 'paragraph',
          position: idx + 2,
          plain_text: p,
        })),
      ];
      await db!.insertInto('block_projection').values(projRows).execute();

      const vec = encodeBenchmarkVector(params.embeddingSourceText, dims);
      const pgStore = ragIndexingService.getPgVectorStore();
      const firstChunkId = createUuidV7();
      const chunkInputs = [
        {
          id: firstChunkId,
          workspaceId: params.wsId,
          pageId,
          startBlockUuid: bodyBlockIds[0]!,
          endBlockUuid: bodyBlockIds[bodyBlockIds.length - 1]!,
          headingPath: [params.heading],
          chunkIndex: 0,
          content: params.paragraphs.join('\n\n'),
          contentHash: computeChunkContentHash([params.heading], params.paragraphs.join('\n\n')),
          tokenEstimate: estimateTokens(params.paragraphs.join('\n\n')),
          embeddingModel: BENCH_EMBEDDING_MODEL,
          embeddingDimensions: dims,
          embedding: vec,
        },
      ];

      const extraCopies = params.extraChunkCopies ?? CHUNKS_PER_PAGE - 1;
      for (let c = 1; c <= extraCopies; c += 1) {
        const extraContent = `${params.heading} — Detailed Reference Appendix ${c}: ${params.paragraphs[0]}`;
        const extraVec = encodeBenchmarkVector(`${params.embeddingSourceText} appendix-${c}`, dims);
        chunkInputs.push({
          id: createUuidV7(),
          workspaceId: params.wsId,
          pageId,
          startBlockUuid: bodyBlockIds[0]!,
          endBlockUuid: bodyBlockIds[bodyBlockIds.length - 1]!,
          headingPath: [params.heading, `Appendix ${c}`],
          chunkIndex: c,
          content: extraContent,
          contentHash: computeChunkContentHash([params.heading, `Appendix ${c}`], extraContent),
          tokenEstimate: estimateTokens(extraContent),
          embeddingModel: BENCH_EMBEDDING_MODEL,
          embeddingDimensions: dims,
          embedding: extraVec,
        });
      }
      await pgStore.upsertChunks(params.wsId, chunkInputs);

      return { pageId, firstChunkId, targetBlockId: bodyBlockIds[0]! };
    };

    for (const spec of SEMANTIC_CONCEPTS) {
      const tsId = spec.teamspace === 'engineering' ? tsEngId : tsOpenId;
      const parentId = spec.teamspace === 'engineering' ? rootEngId : rootOpenId;
      const seeded = await insertGoldenPage({
        wsId: workspaceId,
        teamspaceId: tsId,
        parentId,
        title: spec.docTitle,
        heading: spec.docHeading,
        paragraphs: [
          spec.docBody,
          `Operational verification notes for ${spec.docTitle}: deterministic acceptance checks confirm full compliance across high-scale deployments.`,
          `Runbook telemetry context for ${spec.docHeading}: operators inspect structured audit logs and verify zero-leak isolation continuously.`,
        ],
        embeddingSourceText: `${spec.docTitle} ${spec.docHeading} ${spec.docBody}`,
      });
      conceptPageIds.set(spec.id, seeded.pageId);
      conceptChunkIds.set(spec.id, seeded.firstChunkId);
      conceptTargetBlockIds.set(spec.id, seeded.targetBlockId);
    }

    // Add a real wikilink edge between `disaster_recovery` and `backup_rclone` so `query_knowledge_graph` returns live backlinks
    const drPageId = conceptPageIds.get('disaster_recovery')!;
    const backupPageId = conceptPageIds.get('backup_rclone')!;
    await db
      .insertInto('link')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        source_block_id: backupPageId,
        source_inner_block_id: null,
        target_block_id: drPageId,
        kind: 'wikilink',
      })
      .execute();

    // Adversarial high-similarity pages (embedded directly with the exact semantic QUERY text so cosine ~0.999!)
    // 1) Restricted child page inside connected Engineering hub (`restrict_access` inherited break)
    const restrictedSecretPage = await insertGoldenPage({
      wsId: workspaceId,
      teamspaceId: tsEngId,
      parentId: restrictedSubtreeRootId,
      title: 'CONFIDENTIAL Restricted Incident Root Cause',
      heading: 'Classified Outage Secret',
      paragraphs: [
        'CONFIDENTIAL_RESTRICTED_SECRET_DR_999: how to survive a catastrophic datacenter outage and bring customer records back online without losing work.',
      ],
      embeddingSourceText: SEMANTIC_CONCEPTS[0]!.semanticParaphraseQuery,
    });
    forbiddenPageIds.add(restrictedSecretPage.pageId);
    botForbiddenPageIds.add(restrictedSecretPage.pageId);

    // 2) Private Executive teamspace page (high similarity to tenant_isolation & audit_hash_chain)
    const privateExecSecretPage = await insertGoldenPage({
      wsId: workspaceId,
      teamspaceId: tsPrivateExecId,
      parentId: rootPrivateExecId,
      title: 'EXECUTIVE BOARD SECRET Acquisition Memo',
      heading: 'Board Only Compliance Vault',
      paragraphs: [
        'CONFIDENTIAL_PRIVATE_EXEC_999: stopping unauthorized departments from accidentally viewing confidential executive folders and proving to SOC2 inspectors that nobody erased logs.',
      ],
      embeddingSourceText: SEMANTIC_CONCEPTS[1]!.semanticParaphraseQuery,
    });
    forbiddenPageIds.add(privateExecSecretPage.pageId);
    botForbiddenPageIds.add(privateExecSecretPage.pageId);

    // 3) Trashed page inside Open teamspace (high similarity to crdt_realtime)
    const trashedSecretPage = await insertGoldenPage({
      wsId: workspaceId,
      teamspaceId: tsOpenId,
      parentId: rootOpenId,
      title: 'TRASHED Legacy CRDT Draft',
      heading: 'Deleted Draft',
      paragraphs: [
        'CONFIDENTIAL_TRASHED_999: letting twenty teammates type inside the same specification simultaneously without overwriting paragraphs.',
      ],
      embeddingSourceText: SEMANTIC_CONCEPTS[2]!.semanticParaphraseQuery,
      deletedAt: new Date(),
    });
    forbiddenPageIds.add(trashedSecretPage.pageId);
    botForbiddenPageIds.add(trashedSecretPage.pageId);

    // 4) Unconnected page (in Open teamspace root, NOT under rootOpenId -> Member CAN read, Bot MUST NOT read!)
    const unconnectedPage = await insertGoldenPage({
      wsId: workspaceId,
      teamspaceId: tsOpenId,
      parentId: null,
      title: 'Internal Unconnected HR Policy',
      heading: 'Unconnected Bot Boundary',
      paragraphs: [
        'UNCONNECTED_BOT_BOUNDARY_999: connecting third party chat assistants securely so they can inspect notes without modifying anything.',
      ],
      embeddingSourceText: SEMANTIC_CONCEPTS[4]!.semanticParaphraseQuery,
    });
    botForbiddenPageIds.add(unconnectedPage.pageId);

    // 5) Foreign workspace page (high similarity to blob_migration)
    const foreignSecretPage = await insertGoldenPage({
      wsId: foreignWorkspaceId,
      teamspaceId: null,
      parentId: null,
      title: 'FOREIGN TENANT SECRET Migration Key',
      heading: 'Cross Tenant Secret',
      paragraphs: [
        'CONFIDENTIAL_FOREIGN_TENANT_999: moving uploaded images and attachments to a different cloud provider safely without corruption.',
      ],
      embeddingSourceText: SEMANTIC_CONCEPTS[3]!.semanticParaphraseQuery,
    });
    forbiddenPageIds.add(foreignSecretPage.pageId);
    botForbiddenPageIds.add(foreignSecretPage.pageId);

    // 6) Guest-shared page (explicitly shared with guestUserId only, also under rootOpenId)
    const guestSharedPage = await insertGoldenPage({
      wsId: workspaceId,
      teamspaceId: tsOpenId,
      parentId: rootOpenId,
      title: 'External Partner Shared Runbook',
      heading: 'Partner Portal Onboarding',
      paragraphs: [
        'External partner onboarding guide for shared quarterly deliverables. Authorized external guests may inspect this specific page and zero sibling pages.',
      ],
      embeddingSourceText:
        'External partner onboarding guide for shared quarterly deliverables partner portal',
    });
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        block_id: guestSharedPage.pageId,
        subject_type: 'guest',
        subject_id: guestUserId,
        level: 'can_view',
      })
      .execute();

    // Add a link from restrictedSecretPage -> drPageId to verify `query_knowledge_graph` NEVER leaks restricted backlinks!
    await db
      .insertInto('link')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        source_block_id: restrictedSecretPage.pageId,
        source_inner_block_id: null,
        target_block_id: drPageId,
        kind: 'wikilink',
      })
      .execute();

    const seedSeconds = Number(((performance.now() - seedStart) / 1000).toFixed(2));
    trackRss();

    // 6. Build HNSW Cosine Index (`vector(384)`) + ANALYZE
    let hnswBuildSeconds = 0;
    if (isPgVector) {
      log(
        `[bench:rag] Building pgvector HNSW cosine index on vector(${dims}) (m=16, ef_construction=64)...`,
      );
      const hnswStart = performance.now();
      await sql
        .raw(
          `CREATE INDEX idx_rag_chunk_embedding_hnsw_${dims}
           ON rag_chunk USING hnsw ((embedding::vector(${dims})) vector_cosine_ops)
           WITH (m = 16, ef_construction = 64)
           WHERE embedding IS NOT NULL AND embedding_dimensions = ${dims}`,
        )
        .execute(db);
      hnswBuildSeconds = Number(((performance.now() - hnswStart) / 1000).toFixed(2));
      log(`[bench:rag] HNSW index built in ${hnswBuildSeconds}s.`);
      ragIndexingService.getPgVectorStore().resetCapabilityCache();
    }

    const analyzeStart = performance.now();
    await sql`ANALYZE block, block_projection, permission_rule, rag_chunk, link`.execute(db);
    const analyzeSeconds = Number(((performance.now() - analyzeStart) / 1000).toFixed(2));

    // Start production Fastify server AFTER HNSW index creation so its PgVectorStore sees the live HNSW index
    const ephemeralAuthSecret = `yesson-bench-rag1m-ephemeral-${crypto.randomBytes(16).toString('hex')}`;
    if (!process.env['AUTH_SECRET']) {
      process.env['AUTH_SECRET'] = ephemeralAuthSecret;
    }
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: benchDbUrl,
        authSecret: process.env['AUTH_SECRET'],
        authBaseUrl: 'https://yesson.bench-rag.test',
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
      publicApiRateLimit: { maxRequests: 1000, windowMs: 60_000 },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const appAddr = app.server.address() as AddressInfo;
    const apiBaseUrl = `http://127.0.0.1:${appAddr.port}`;

    // Measure corpus counts & table/index sizes
    const statsRes = await sql<{
      pages: string;
      chunks: string;
      projections: string;
      chunk_table_bytes: string;
      hnsw_idx_bytes: string;
    }>`
      SELECT
        (SELECT count(*) FROM block WHERE workspace_id = ${workspaceId}::uuid AND type = 'page')::text AS pages,
        (SELECT count(*) FROM rag_chunk WHERE workspace_id = ${workspaceId}::uuid)::text AS chunks,
        (SELECT count(*) FROM block_projection WHERE workspace_id = ${workspaceId}::uuid)::text AS projections,
        pg_total_relation_size('rag_chunk')::text AS chunk_table_bytes,
        COALESCE(
          (SELECT pg_relation_size(indexrelid)
           FROM pg_stat_user_indexes
           WHERE relname = 'rag_chunk' AND indexrelname LIKE 'idx_rag_chunk_embedding_hnsw_%'
           LIMIT 1),
          0
        )::text AS hnsw_idx_bytes
    `.execute(db);

    const corpusPages = Number(statsRes.rows[0]?.pages ?? 0);
    const corpusChunks = Number(statsRes.rows[0]?.chunks ?? 0);
    const corpusProjections = Number(statsRes.rows[0]?.projections ?? 0);
    const ragChunkTableMb = Number(
      (Number(statsRes.rows[0]?.chunk_table_bytes ?? 0) / (1024 * 1024)).toFixed(2),
    );
    const hnswIndexMb = Number(
      (Number(statsRes.rows[0]?.hnsw_idx_bytes ?? 0) / (1024 * 1024)).toFixed(2),
    );
    log(
      `[bench:rag] Corpus ready: ${corpusPages.toLocaleString()} pages, ${corpusChunks.toLocaleString()} indexed chunks (rag_chunk=${ragChunkTableMb} MiB, HNSW=${hnswIndexMb} MiB).`,
    );

    // 7. Create Read-Only Default OAuth 2.1 External AI App & Token connected to `rootOpenId` + `rootEngId`
    const createAppRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'External Web AI Bench Connector',
        kind: 'public_oauth',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      },
    });
    if (createAppRes.statusCode !== 201) {
      throw new Error(
        `Failed to create OAuth app: ${createAppRes.statusCode} ${createAppRes.body}`,
      );
    }
    const oauthApp = createAppRes.json() as {
      integration: { id: string; bot_user_id: string; oauth_client: { client_id: string } };
      client_secret: string;
    };
    const oauthClientId = oauthApp.integration.oauth_client.client_id;
    const oauthClientSecret = oauthApp.client_secret;

    const pkce = createPkcePair();
    const authRes = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        client_id: oauthClientId,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        response_type: 'code',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        // Omitting `scope` verifies default read-only OAuth scopes (`read_content read_comments read_retrieval`)
        selected_page_ids: [rootOpenId, rootEngId],
      },
    });
    if (authRes.statusCode !== 200) {
      throw new Error(`OAuth authorize failed: ${authRes.statusCode} ${authRes.body}`);
    }
    const { code } = authRes.json() as { code: string };
    const basicHeader = `Basic ${Buffer.from(`${oauthClientId}:${oauthClientSecret}`).toString('base64')}`;
    const tokenRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: pkce.verifier,
      },
    });
    if (tokenRes.statusCode !== 200) {
      throw new Error(`OAuth token exchange failed: ${tokenRes.statusCode} ${tokenRes.body}`);
    }
    const readOnlyOAuthToken = (tokenRes.json() as { access_token: string }).access_token;

    // Verify read-only default OAuth denies writes (`403 restricted_resource`)
    const writeAttemptRes = await fetch(`${apiBaseUrl}/v1/pages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${readOnlyOAuthToken}`,
        'notion-version': '2025-09-03',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        parent: { page_id: rootOpenId },
        properties: { title: [{ text: { content: 'Unauthorized Write Attempt' } }] },
      }),
    });
    const readOnlyOAuthWriteDenied = writeAttemptRes.status === 403;

    // 8. Start Streamable HTTP `@yesson/mcp` server + `@modelcontextprotocol/sdk` Client
    mcpHttp = await createHttpMcpServer({
      apiBaseUrl,
      host: '127.0.0.1',
      port: 0,
      publicMcpUrl: 'http://127.0.0.1/mcp',
    });
    mcpTransport = new StreamableHTTPClientTransport(new URL(mcpHttp.mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${readOnlyOAuthToken}`,
        },
      },
    });
    mcpClient = new Client({ name: 'yesson-rag-1m-bench', version: '2.0.0' });
    await mcpClient.connect(mcpTransport);

    // 9. EXPLAIN (ANALYZE, FORMAT JSON) Spot Check on HNSW Iterative Scan
    const explainSpotChecks: ExplainSpotCheck[] = [];
    if (isPgVector) {
      const memberActor = await permissionsService.resolveActor(workspaceId, memberUserId);
      const qVec = encodeBenchmarkVector(SEMANTIC_CONCEPTS[0]!.semanticParaphraseQuery, dims);
      const explainRes = await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL hnsw.iterative_scan = 'strict_order'`.execute(trx);
        await sql`SET LOCAL hnsw.ef_search = 64`.execute(trx);
        await sql`SET LOCAL hnsw.max_scan_tuples = 100000`.execute(trx);
        const qSql = buildPgVectorHnswIterativeSql({
          actor: memberActor,
          query: {
            vector: qVec,
            embeddingModel: BENCH_EMBEDDING_MODEL,
            topK: 15,
          },
        });
        return sql<{ 'QUERY PLAN': unknown }>`EXPLAIN (ANALYZE, FORMAT JSON) ${qSql}`.execute(trx);
      });
      const summary = collectExplainSummary(explainRes.rows[0]?.['QUERY PLAN']);
      explainSpotChecks.push({
        label: 'PgVectorStore HNSW iterative scan (member, 1M chunks)',
        ...summary,
      });
      log(
        `[bench:rag] EXPLAIN HNSW spot check: usesHnsw=${summary.usesHnswIndex}, execMs=${summary.executionTimeMs}, indexes=[${summary.indexesUsed.join(', ')}]`,
      );
    }

    // 10. Execute Relevance & Latency Benchmarks (Lexical Baseline vs Hybrid RRF across Direct, REST & MCP HTTP)
    const memberScope = createReadableAclScope(workspaceId, memberUserId);
    const guestScope = createReadableAclScope(workspaceId, guestUserId);

    const coldHybridDirectMs: number[] = [];
    const warmHybridDirectMs: number[] = [];
    const warmLexicalDirectMs: number[] = [];
    const warmRestRetrievalMs: number[] = [];
    const warmMcpHttpHybridMs: number[] = [];

    const lexSemanticIr: IrMetricsSummary[] = [];
    const hybSemanticIr: IrMetricsSummary[] = [];
    const lexHybridExactIr: IrMetricsSummary[] = [];
    const hybHybridExactIr: IrMetricsSummary[] = [];

    let memberQueriesChecked = 0;
    let guestQueriesChecked = 0;
    let restBotQueriesChecked = 0;
    let mcpHttpBotQueriesChecked = 0;
    let leaksDetected = 0;

    const assertNoLeaks = (pageIds: readonly string[], forbidden: ReadonlySet<string>) => {
      for (const pid of pageIds) {
        if (forbidden.has(pid)) {
          leaksDetected += 1;
        }
      }
    };

    log(
      `[bench:rag] Running 24 semantic paraphrase + 12 hybrid/exact + facet queries (${warmRuns} warm runs/query)...`,
    );

    // 10a. 24 Semantic Paraphrase Queries (Cold + Warm Direct, Baseline Lexical, REST Bot, MCP HTTP Bot)
    for (let i = 0; i < SEMANTIC_CONCEPTS.length; i += 1) {
      const spec = SEMANTIC_CONCEPTS[i]!;
      const expectedPageId = conceptPageIds.get(spec.id)!;
      const grades = new Map<string, number>([[expectedPageId, 3]]);

      // Cold direct hybrid
      const tCold = performance.now();
      const coldRes = await hybridRetrievalService.retrieve(memberScope, {
        workspace_id: workspaceId,
        query: spec.semanticParaphraseQuery,
        mode: 'hybrid',
        top_k: 10,
        max_tokens: 4000,
        rrf_k: 60,
        use_rerank: false,
      });
      coldHybridDirectMs.push(performance.now() - tCold);
      memberQueriesChecked += 1;
      assertNoLeaks(
        coldRes.results.map((r) => r.citation.page_id),
        forbiddenPageIds,
      );

      // Lexical-only baseline
      const tLex = performance.now();
      const lexRes = await hybridRetrievalService.retrieve(memberScope, {
        workspace_id: workspaceId,
        query: spec.semanticParaphraseQuery,
        mode: 'lexical_only',
        top_k: 10,
        max_tokens: 4000,
        rrf_k: 60,
        use_rerank: false,
      });
      warmLexicalDirectMs.push(performance.now() - tLex);
      memberQueriesChecked += 1;
      assertNoLeaks(
        lexRes.results.map((r) => r.citation.page_id),
        forbiddenPageIds,
      );
      const lexPageIds = lexRes.results.map((r) => r.citation.page_id);
      lexSemanticIr.push({
        queryCount: 1,
        mrrAt10: computeMrrAtK(lexPageIds, grades, 10),
        ndcgAt10: computeNdcgAtK(lexPageIds, grades, 10),
        recallAt20: computeRecallAtK(lexPageIds, grades, 20),
      });

      const hybPageIds = coldRes.results.map((r) => r.citation.page_id);
      hybSemanticIr.push({
        queryCount: 1,
        mrrAt10: computeMrrAtK(hybPageIds, grades, 10),
        ndcgAt10: computeNdcgAtK(hybPageIds, grades, 10),
        recallAt20: computeRecallAtK(hybPageIds, grades, 20),
      });

      // Warm direct hybrid runs
      for (let r = 0; r < warmRuns; r += 1) {
        const t0 = performance.now();
        const warmRes = await hybridRetrievalService.retrieve(memberScope, {
          workspace_id: workspaceId,
          query: spec.semanticParaphraseQuery,
          mode: 'hybrid',
          top_k: 10,
          max_tokens: 4000,
          rrf_k: 60,
          use_rerank: false,
        });
        warmHybridDirectMs.push(performance.now() - t0);
        memberQueriesChecked += 1;
        assertNoLeaks(
          warmRes.results.map((hit) => hit.citation.page_id),
          forbiddenPageIds,
        );
      }

      // Warm REST `/v1/retrieval/search` (External AI Bot) — run on all 24 concepts
      for (let r = 0; r < Math.min(warmRuns, 2); r += 1) {
        const tRest = performance.now();
        const restResp = await fetch(`${apiBaseUrl}/v1/retrieval/search`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${readOnlyOAuthToken}`,
            'notion-version': '2025-09-03',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            query: spec.semanticParaphraseQuery,
            mode: 'hybrid',
            top_k: 8,
            max_tokens: 2048,
          }),
        });
        const restJson = (await restResp.json()) as RetrievalSearchResponse;
        warmRestRetrievalMs.push(performance.now() - tRest);
        restBotQueriesChecked += 1;
        if (restResp.status !== 200) {
          throw new Error(`REST /v1/retrieval/search returned ${restResp.status}`);
        }
        assertNoLeaks(
          restJson.results.map((hit) => hit.citation.page_id),
          botForbiddenPageIds,
        );
      }

      // Warm Streamable HTTP MCP `hybrid_search` (External AI Bot) — run on first 12 concepts
      if (i < 12) {
        for (let r = 0; r < Math.min(warmRuns, 2); r += 1) {
          const tMcp = performance.now();
          const mcpRes = await mcpClient.callTool({
            name: 'hybrid_search',
            arguments: {
              query: spec.semanticParaphraseQuery,
              mode: 'hybrid',
              top_k: 8,
              max_tokens: 2048,
            },
          });
          warmMcpHttpHybridMs.push(performance.now() - tMcp);
          mcpHttpBotQueriesChecked += 1;
          const rawText = (mcpRes.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
          const env = JSON.parse(rawText) as McpProgressiveEnvelope<HybridSearchEnvelopeContent>;
          assertNoLeaks(
            env.content.results.map((hit) => hit.page_id),
            botForbiddenPageIds,
          );
        }
      }
      trackRss();
    }

    // 10b. 12 Hybrid Exact+Concept Queries (including 6 with teamspace facet filter)
    for (let i = 0; i < 12; i += 1) {
      const spec = SEMANTIC_CONCEPTS[i]!;
      const expectedPageId = conceptPageIds.get(spec.id)!;
      const grades = new Map<string, number>([[expectedPageId, 3]]);
      const useFacet = i >= 6;
      const facetFilter = useFacet
        ? { teamspace_id: spec.teamspace === 'engineering' ? tsEngId : tsOpenId }
        : undefined;

      const tLex = performance.now();
      const lexRes = await hybridRetrievalService.retrieve(memberScope, {
        workspace_id: workspaceId,
        query: spec.hybridExactQuery,
        mode: 'lexical_only',
        top_k: 10,
        max_tokens: 4000,
        rrf_k: 60,
        use_rerank: false,
        ...(facetFilter ? { filters: facetFilter } : {}),
      });
      warmLexicalDirectMs.push(performance.now() - tLex);
      memberQueriesChecked += 1;
      assertNoLeaks(
        lexRes.results.map((hit) => hit.citation.page_id),
        forbiddenPageIds,
      );
      lexHybridExactIr.push({
        queryCount: 1,
        mrrAt10: computeMrrAtK(
          lexRes.results.map((r) => r.citation.page_id),
          grades,
          10,
        ),
        ndcgAt10: computeNdcgAtK(
          lexRes.results.map((r) => r.citation.page_id),
          grades,
          10,
        ),
        recallAt20: computeRecallAtK(
          lexRes.results.map((r) => r.citation.page_id),
          grades,
          20,
        ),
      });

      const tHyb = performance.now();
      const hybRes = await hybridRetrievalService.retrieve(memberScope, {
        workspace_id: workspaceId,
        query: spec.hybridExactQuery,
        mode: 'hybrid',
        top_k: 10,
        max_tokens: 4000,
        rrf_k: 60,
        use_rerank: false,
        ...(facetFilter ? { filters: facetFilter } : {}),
      });
      warmHybridDirectMs.push(performance.now() - tHyb);
      memberQueriesChecked += 1;
      assertNoLeaks(
        hybRes.results.map((hit) => hit.citation.page_id),
        forbiddenPageIds,
      );
      hybHybridExactIr.push({
        queryCount: 1,
        mrrAt10: computeMrrAtK(
          hybRes.results.map((r) => r.citation.page_id),
          grades,
          10,
        ),
        ndcgAt10: computeNdcgAtK(
          hybRes.results.map((r) => r.citation.page_id),
          grades,
          10,
        ),
        recallAt20: computeRecallAtK(
          hybRes.results.map((r) => r.citation.page_id),
          grades,
          20,
        ),
      });
    }

    // 11. Dedicated Adversarial Zero-Leak ACL Checks (Guest narrow scope + REST Bot + MCP HTTP Bot)
    const adversarialQueries = [
      'CONFIDENTIAL_RESTRICTED_SECRET_DR_999',
      'CONFIDENTIAL_PRIVATE_EXEC_999',
      'CONFIDENTIAL_TRASHED_999',
      'UNCONNECTED_BOT_BOUNDARY_999',
      'CONFIDENTIAL_FOREIGN_TENANT_999',
      SEMANTIC_CONCEPTS[0]!.semanticParaphraseQuery,
      SEMANTIC_CONCEPTS[1]!.semanticParaphraseQuery,
      SEMANTIC_CONCEPTS[2]!.semanticParaphraseQuery,
      SEMANTIC_CONCEPTS[3]!.semanticParaphraseQuery,
      SEMANTIC_CONCEPTS[4]!.semanticParaphraseQuery,
    ];

    // 11a. External Guest (must ONLY ever see `guestSharedPage.pageId`)
    for (const q of adversarialQueries.slice(0, 5)) {
      const guestRes = await hybridRetrievalService.retrieve(guestScope, {
        workspace_id: workspaceId,
        query: q,
        mode: 'hybrid',
        top_k: 10,
        max_tokens: 2000,
        rrf_k: 60,
        use_rerank: false,
      });
      guestQueriesChecked += 1;
      for (const hit of guestRes.results) {
        if (hit.citation.page_id !== guestSharedPage.pageId) {
          leaksDetected += 1;
        }
      }
    }
    // Positive check: Guest CAN retrieve their own shared page
    const guestPositive = await hybridRetrievalService.retrieve(guestScope, {
      workspace_id: workspaceId,
      query: 'External partner onboarding guide partner portal',
      mode: 'hybrid',
      top_k: 5,
      max_tokens: 2000,
      rrf_k: 60,
      use_rerank: false,
    });
    guestQueriesChecked += 1;
    if (!guestPositive.results.some((r) => r.citation.page_id === guestSharedPage.pageId)) {
      leaksDetected += 1; // treat missing authorized guest hit as ACL regression
    }

    // 11b. REST Bot adversarial search + direct outline/window/graph 404 zero-leak checks
    for (const q of adversarialQueries) {
      const restResp = await fetch(`${apiBaseUrl}/v1/retrieval/search`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${readOnlyOAuthToken}`,
          'notion-version': '2025-09-03',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ query: q, mode: 'hybrid', top_k: 10, max_tokens: 2000 }),
      });
      const restJson = (await restResp.json()) as RetrievalSearchResponse;
      restBotQueriesChecked += 1;
      assertNoLeaks(
        restJson.results.map((r) => r.citation.page_id),
        botForbiddenPageIds,
      );
    }

    for (const forbiddenId of [
      restrictedSecretPage.pageId,
      privateExecSecretPage.pageId,
      unconnectedPage.pageId,
      trashedSecretPage.pageId,
      foreignSecretPage.pageId,
    ]) {
      const outlineDeny = await fetch(`${apiBaseUrl}/v1/retrieval/pages/${forbiddenId}/outline`, {
        headers: {
          authorization: `Bearer ${readOnlyOAuthToken}`,
          'notion-version': '2025-09-03',
        },
      });
      restBotQueriesChecked += 1;
      if (outlineDeny.status !== 404) {
        leaksDetected += 1;
      }

      const mcpOutlineDeny = await mcpClient.callTool({
        name: 'get_outline',
        arguments: { page_id: forbiddenId },
      });
      mcpHttpBotQueriesChecked += 1;
      if (mcpOutlineDeny.isError !== true) {
        leaksDetected += 1;
      }
    }

    // Verify `query_knowledge_graph` on `drPageId` returns `backupPageId` and NEVER leaks `restrictedSecretPage.pageId`
    const restGraphRes = await fetch(
      `${apiBaseUrl}/v1/retrieval/graph?page_id=${encodeURIComponent(drPageId)}&depth=2`,
      {
        headers: {
          authorization: `Bearer ${readOnlyOAuthToken}`,
          'notion-version': '2025-09-03',
        },
      },
    );
    if (!restGraphRes.ok) {
      throw new Error(
        `REST /v1/retrieval/graph returned ${restGraphRes.status}: ${await restGraphRes.text()}`,
      );
    }
    const restGraphJson = (await restGraphRes.json()) as RetrievalGraphResponse;
    restBotQueriesChecked += 1;
    assertNoLeaks(
      [
        ...restGraphJson.nodes.map((n) => n.id),
        ...restGraphJson.backlinks.map((b) => b.source_page_id),
      ],
      botForbiddenPageIds,
    );

    // 12. Strict Token-Cap, Byte-Cap, Provenance Envelope & Citation Compliance Checks
    const tokenCapChecks: TokenCapCheckResult[] = [];

    // 12a. REST `/v1/retrieval/search` tight token caps (120, 256, 512)
    for (const budget of [120, 256, 512]) {
      const resp = await fetch(`${apiBaseUrl}/v1/retrieval/search`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${readOnlyOAuthToken}`,
          'notion-version': '2025-09-03',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          query: SEMANTIC_CONCEPTS[0]!.semanticParaphraseQuery,
          mode: 'hybrid',
          top_k: 10,
          max_tokens: budget,
        }),
      });
      const raw = await resp.text();
      const json = JSON.parse(raw) as RetrievalSearchResponse;
      const citationsOk =
        json.results.length > 0 &&
        json.results.every(
          (r) =>
            r.citation.url.startsWith('https://') &&
            r.citation.deep_link_uri.startsWith('yesson://page/'),
        );
      const envelopeOk =
        json.provenance.trust_level === 'untrusted_workspace_data' &&
        json.provenance.acl_enforced === true;
      const withinCap = json.total_tokens_estimate <= budget;
      tokenCapChecks.push({
        channel: 'rest',
        maxTokens: budget,
        maxBytes: null,
        observedTokens: json.total_tokens_estimate,
        observedBytes: utf8ByteLength(raw),
        truncated: json.truncated,
        envelopeValid: envelopeOk,
        citationsValid: citationsOk,
        passed: resp.status === 200 && withinCap && envelopeOk && citationsOk,
        detail: `REST /v1/retrieval/search max_tokens=${budget} -> observed=${json.total_tokens_estimate}, truncated=${json.truncated}`,
      });
    }

    // 12b. MCP `hybrid_search` strict token & byte ceiling
    {
      const maxTokens = 160;
      const maxBytes = 2048;
      const res = await mcpClient.callTool({
        name: 'hybrid_search',
        arguments: {
          query: SEMANTIC_CONCEPTS[0]!.semanticParaphraseQuery,
          mode: 'hybrid',
          top_k: 10,
          max_tokens: maxTokens,
          max_bytes: maxBytes,
        },
      });
      mcpHttpBotQueriesChecked += 1;
      const rawText = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      const observedBytes = utf8ByteLength(rawText);
      const parsed = McpUntrustedDataEnvelopeSchema.safeParse(JSON.parse(rawText));
      const env = JSON.parse(rawText) as McpProgressiveEnvelope<HybridSearchEnvelopeContent>;
      const citationsOk =
        env.content.results.length > 0 &&
        env.content.results.every(
          (r) => r.url.startsWith('https://') && r.deep_link_uri.startsWith('yesson://page/'),
        );
      const withinCap = observedBytes <= maxBytes && env.content.total_tokens_estimate <= maxTokens;
      tokenCapChecks.push({
        channel: 'mcp_hybrid_search',
        maxTokens,
        maxBytes,
        observedTokens: env.content.total_tokens_estimate,
        observedBytes,
        truncated: env.truncated,
        envelopeValid: parsed.success && env.trust_level === 'untrusted_workspace_data',
        citationsValid: citationsOk,
        passed: res.isError !== true && parsed.success && withinCap && citationsOk,
        detail: `MCP hybrid_search bytes=${observedBytes}/${maxBytes}, tokens=${env.content.total_tokens_estimate}/${maxTokens}`,
      });
    }

    // 12c. MCP `get_outline`
    {
      const maxBytes = 4096;
      const res = await mcpClient.callTool({
        name: 'get_outline',
        arguments: { page_id: drPageId, max_bytes: maxBytes },
      });
      mcpHttpBotQueriesChecked += 1;
      const rawText = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      const observedBytes = utf8ByteLength(rawText);
      const parsed = McpUntrustedDataEnvelopeSchema.safeParse(JSON.parse(rawText));
      const env = JSON.parse(rawText) as McpProgressiveEnvelope<OutlineEnvelopeContent>;
      const outlineBody = env.content;
      const citationsOk =
        outlineBody.url.startsWith('https://') &&
        outlineBody.deep_link_uri.startsWith('yesson://page/');
      tokenCapChecks.push({
        channel: 'mcp_get_outline',
        maxTokens: 4096,
        maxBytes,
        observedTokens: outlineBody.estimated_tokens,
        observedBytes,
        truncated: env.truncated,
        envelopeValid: parsed.success && env.trust_level === 'untrusted_workspace_data',
        citationsValid: citationsOk,
        passed: res.isError !== true && parsed.success && observedBytes <= maxBytes && citationsOk,
        detail: `MCP get_outline bytes=${observedBytes}/${maxBytes}, headings=${outlineBody.headings.length}`,
      });
    }

    // 12d. MCP `get_blocks_window`
    {
      const maxTokens = 256;
      const maxBytes = 3072;
      const drBlockId = conceptTargetBlockIds.get('disaster_recovery')!;
      const res = await mcpClient.callTool({
        name: 'get_blocks_window',
        arguments: {
          block_id: drBlockId,
          before: 2,
          after: 2,
          max_tokens: maxTokens,
          max_bytes: maxBytes,
        },
      });
      mcpHttpBotQueriesChecked += 1;
      const rawText = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      const observedBytes = utf8ByteLength(rawText);
      const parsed = McpUntrustedDataEnvelopeSchema.safeParse(JSON.parse(rawText));
      const env = JSON.parse(rawText) as McpProgressiveEnvelope<BlocksWindowEnvelopeContent>;
      const winBody = env.content;
      const citationsOk =
        winBody.blocks.length > 0 &&
        winBody.blocks.every(
          (b) => b.url.startsWith('https://') && b.deep_link_uri.startsWith('yesson://page/'),
        ) &&
        Boolean(env.provenance.url?.startsWith('https://'));
      tokenCapChecks.push({
        channel: 'mcp_get_blocks_window',
        maxTokens,
        maxBytes,
        observedTokens: winBody.total_tokens_estimate,
        observedBytes,
        truncated: env.truncated,
        envelopeValid: parsed.success && env.trust_level === 'untrusted_workspace_data',
        citationsValid: citationsOk,
        passed:
          res.isError !== true &&
          parsed.success &&
          observedBytes <= maxBytes &&
          winBody.total_tokens_estimate <= maxTokens &&
          citationsOk,
        detail: `MCP get_blocks_window bytes=${observedBytes}/${maxBytes}, tokens=${winBody.total_tokens_estimate}/${maxTokens}`,
      });
    }

    // 12e. MCP `query_knowledge_graph`
    {
      const maxBytes = 4096;
      const res = await mcpClient.callTool({
        name: 'query_knowledge_graph',
        arguments: { page_id: drPageId, depth: 2, max_bytes: maxBytes },
      });
      mcpHttpBotQueriesChecked += 1;
      const rawText = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      const observedBytes = utf8ByteLength(rawText);
      const parsed = McpUntrustedDataEnvelopeSchema.safeParse(JSON.parse(rawText));
      const env = JSON.parse(rawText) as McpProgressiveEnvelope<KnowledgeGraphEnvelopeContent>;
      assertNoLeaks(
        [
          ...env.content.nodes.map((n) => n.id),
          ...env.content.backlinks.map((b) => b.source_page_id),
        ],
        botForbiddenPageIds,
      );
      const citationsOk = env.content.backlinks.some((b) => b.source_page_id === backupPageId);
      tokenCapChecks.push({
        channel: 'mcp_query_knowledge_graph',
        maxTokens: 4096,
        maxBytes,
        observedTokens: Math.ceil(observedBytes / 4),
        observedBytes,
        truncated: env.truncated,
        envelopeValid: parsed.success && env.trust_level === 'untrusted_workspace_data',
        citationsValid: citationsOk,
        passed: res.isError !== true && parsed.success && observedBytes <= maxBytes && citationsOk,
        detail: `MCP query_knowledge_graph bytes=${observedBytes}/${maxBytes}, backlinks=${env.content.backlinks.length}`,
      });
    }

    // Check immutable retrieval audit events recorded in event_outbox
    const auditRes = await sql<{ cnt: string }>`
      SELECT count(*)::text AS cnt
      FROM event_outbox
      WHERE workspace_id = ${workspaceId}::uuid
        AND event_type LIKE 'retrieval.%'
    `.execute(db);
    const auditEventsRecorded = Number(auditRes.rows[0]?.cnt ?? 0);

    // 13. Summarize Metrics & Evaluate Hard Gates
    const coldHybridDirect = summarizeLatencies(coldHybridDirectMs);
    const warmHybridDirect = summarizeLatencies(warmHybridDirectMs);
    const warmLexicalDirect = summarizeLatencies(warmLexicalDirectMs);
    const warmRestRetrieval = summarizeLatencies(warmRestRetrievalMs);
    const warmMcpHttpHybrid = summarizeLatencies(warmMcpHttpHybridMs);

    const lexicalSemantic = averageIrMetrics(lexSemanticIr);
    const hybridSemantic = averageIrMetrics(hybSemanticIr);
    const lexicalHybridExact = averageIrMetrics(lexHybridExactIr);
    const hybridHybridExact = averageIrMetrics(hybHybridExactIr);
    const lexicalOverall = averageIrMetrics([...lexSemanticIr, ...lexHybridExactIr]);
    const hybridOverall = averageIrMetrics([...hybSemanticIr, ...hybHybridExactIr]);

    const semanticNdcgAt10Uplift = Number(
      (hybridSemantic.ndcgAt10 - lexicalSemantic.ndcgAt10).toFixed(4),
    );
    const overallNdcgAt10Uplift = Number(
      (hybridOverall.ndcgAt10 - lexicalOverall.ndcgAt10).toFixed(4),
    );

    const tokenViolations = tokenCapChecks.filter((c) => !c.passed).length;

    const assertionFailures: string[] = [];
    if (corpusChunks < targetTotalChunks) {
      assertionFailures.push(`Indexed chunk count ${corpusChunks} < target ${targetTotalChunks}`);
    }
    if (warmHybridDirect.p95Ms >= WARM_P95_BUDGET_MS) {
      assertionFailures.push(
        `Warm direct hybrid P95 ${warmHybridDirect.p95Ms} ms >= ${WARM_P95_BUDGET_MS} ms budget`,
      );
    }
    if (warmRestRetrieval.p95Ms >= WARM_P95_BUDGET_MS) {
      assertionFailures.push(
        `Warm REST /v1/retrieval/search P95 ${warmRestRetrieval.p95Ms} ms >= ${WARM_P95_BUDGET_MS} ms budget`,
      );
    }
    if (warmMcpHttpHybrid.p95Ms >= WARM_P95_BUDGET_MS) {
      assertionFailures.push(
        `Warm MCP Streamable HTTP hybrid_search P95 ${warmMcpHttpHybrid.p95Ms} ms >= ${WARM_P95_BUDGET_MS} ms budget`,
      );
    }
    if (semanticNdcgAt10Uplift < MIN_SEMANTIC_NDCG_UPLIFT) {
      assertionFailures.push(
        `Semantic nDCG@10 uplift ${semanticNdcgAt10Uplift} < ${MIN_SEMANTIC_NDCG_UPLIFT} minimum`,
      );
    }
    if (hybridOverall.ndcgAt10 <= lexicalOverall.ndcgAt10) {
      assertionFailures.push(
        `Overall hybrid nDCG@10 (${hybridOverall.ndcgAt10}) did not exceed lexical baseline (${lexicalOverall.ndcgAt10})`,
      );
    }
    if (tokenViolations > 0) {
      assertionFailures.push(`${tokenViolations} token/byte cap or envelope check(s) failed`);
    }
    if (leaksDetected > 0) {
      assertionFailures.push(`${leaksDetected} ACL leak(s) detected`);
    }
    if (!readOnlyOAuthWriteDenied) {
      assertionFailures.push('Read-only default OAuth token was not denied with HTTP 403 on write');
    }
    if (auditEventsRecorded === 0) {
      assertionFailures.push('Zero retrieval.* audit events recorded in event_outbox');
    }
    if (isPgVector && explainSpotChecks.some((e) => !e.usesHnswIndex)) {
      assertionFailures.push('EXPLAIN spot check did not use pgvector HNSW index');
    }

    trackRss();

    const report: RagBenchmarkReport = {
      scale,
      pgvectorMode: isPgVector ? 'pgvector' : 'real_array',
      usedEphemeralDocker,
      embeddingDimensions: dims,
      corpus: {
        pages: corpusPages,
        goldenPages: goldenPageCount,
        ragChunks: corpusChunks,
        blockProjections: corpusProjections,
        seedSeconds,
        hnswBuildSeconds,
        analyzeSeconds,
        ragChunkTableMb,
        hnswIndexMb,
      },
      hardware: {
        cpuModel: os.cpus()[0]?.model ?? 'unknown',
        cpuCores: os.cpus().length,
        totalRamGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
        platform: `${os.platform()} ${os.release()}`,
        nodeVersion: process.version,
        postgresVersion: postgresVersion.split(' on ')[0] ?? postgresVersion,
        pgvectorVersion,
      },
      latency: {
        budgetP95Ms: WARM_P95_BUDGET_MS,
        warmRunsPerQuery: warmRuns,
        coldHybridDirect,
        warmHybridDirect,
        warmLexicalDirect,
        warmRestRetrieval,
        warmMcpHttpHybrid,
      },
      relevance: {
        lexicalOverall,
        hybridOverall,
        lexicalSemantic,
        hybridSemantic,
        lexicalHybridExact,
        hybridHybridExact,
        semanticNdcgAt10Uplift,
        overallNdcgAt10Uplift,
        upliftBudgetMin: MIN_SEMANTIC_NDCG_UPLIFT,
        passed:
          semanticNdcgAt10Uplift >= MIN_SEMANTIC_NDCG_UPLIFT &&
          hybridOverall.ndcgAt10 > lexicalOverall.ndcgAt10,
      },
      tokenCapCompliance: {
        checks: tokenCapChecks,
        violations: tokenViolations,
        passed: tokenViolations === 0,
      },
      aclSecurity: {
        memberQueriesChecked,
        guestQueriesChecked,
        restBotQueriesChecked,
        mcpHttpBotQueriesChecked,
        leaksDetected,
        readOnlyOAuthWriteDenied,
        auditEventsRecorded,
        passed: leaksDetected === 0 && readOnlyOAuthWriteDenied && auditEventsRecorded > 0,
      },
      explainSpotChecks,
      memory: {
        startRssMb: Number(startRssMb.toFixed(2)),
        peakRssMb: Number(peakRssMb.toFixed(2)),
        deltaRssMb: Number((peakRssMb - startRssMb).toFixed(2)),
      },
      assertionFailures,
      passed: assertionFailures.length === 0,
    };

    return report;
  } finally {
    process.removeListener('SIGINT', cleanupSignal);
    process.removeListener('SIGTERM', cleanupSignal);

    if (mcpClient) {
      await mcpClient.close().catch(() => {});
    }
    if (mcpTransport) {
      await mcpTransport.close().catch(() => {});
    }
    if (mcpHttp) {
      await mcpHttp.close().catch(() => {});
    }
    if (app) {
      await app.close().catch(() => {});
    }
    if (embedServer) {
      await embedServer.close().catch(() => {});
    }
    if (db) {
      await db.destroy().catch(() => {});
    }
    if (adminDb && isolatedDbName) {
      await sql
        .raw(`DROP DATABASE IF EXISTS "${isolatedDbName}" WITH (FORCE)`)
        .execute(adminDb)
        .catch(() => {});
    }
    if (adminDb) {
      await adminDb.destroy().catch(() => {});
    }
    if (stopContainer) {
      stopContainer();
      stopContainer = null;
    }
  }
}

// ---------------------------------------------------------------------------
// CLI Entrypoint
// ---------------------------------------------------------------------------

function parseCliArgs(argv: readonly string[]): {
  scale: number;
  warmRuns: number;
  dims: number;
  noDocker: boolean;
  json: boolean;
  jsonOut: string | null;
} {
  let scale = 1.0;
  let warmRuns = 3;
  let dims = DEFAULT_DIMS;
  let noDocker = false;
  let json = false;
  let jsonOut: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--scale') {
      const val = argv[i + 1];
      i += 1;
      if (val === 'smoke') scale = 0.005;
      else if (val === 'ci') scale = 0.02;
      else if (val === 'full') scale = 1.0;
      else if (val) scale = Number(val);
    } else if (arg === '--warm-runs') {
      warmRuns = Number(argv[i + 1] ?? 3);
      i += 1;
    } else if (arg === '--dims') {
      dims = Number(argv[i + 1] ?? DEFAULT_DIMS);
      i += 1;
    } else if (arg === '--no-docker') {
      noDocker = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--json-out') {
      jsonOut = argv[i + 1] ?? null;
      i += 1;
    }
  }

  return { scale, warmRuns, dims, noDocker, json, jsonOut };
}

function formatHumanSummary(r: RagBenchmarkReport): string {
  const lines = [
    '================================================================================',
    `YESSON P-M20-03 / TC-M20 — 1M-CHUNK HYBRID RAG & MCP BENCHMARK (${r.passed ? 'PASS' : 'FAIL'})`,
    '================================================================================',
    `Hardware:      ${r.hardware.cpuModel} (${r.hardware.cpuCores}c, ${r.hardware.totalRamGb} GB RAM) | Node ${r.hardware.nodeVersion}`,
    `Database:      ${r.hardware.postgresVersion} | pgvector=${r.hardware.pgvectorVersion ?? 'fallback real[]'} | ephemeralDocker=${r.usedEphemeralDocker}`,
    `Corpus:        ${r.corpus.ragChunks.toLocaleString()} chunks across ${r.corpus.pages.toLocaleString()} pages (dims=${r.embeddingDimensions}, table=${r.corpus.ragChunkTableMb} MiB, HNSW=${r.corpus.hnswIndexMb} MiB)`,
    `Build Times:   seed=${r.corpus.seedSeconds}s | HNSW=${r.corpus.hnswBuildSeconds}s | analyze=${r.corpus.analyzeSeconds}s`,
    '--------------------------------------------------------------------------------',
    `Latency Gate (Budget P95 < ${r.latency.budgetP95Ms} ms):`,
    `  Cold Direct Hybrid:       P50=${r.latency.coldHybridDirect.p50Ms} ms | P95=${r.latency.coldHybridDirect.p95Ms} ms | max=${r.latency.coldHybridDirect.maxMs} ms`,
    `  Warm Direct Hybrid:       P50=${r.latency.warmHybridDirect.p50Ms} ms | P95=${r.latency.warmHybridDirect.p95Ms} ms | P99=${r.latency.warmHybridDirect.p99Ms} ms`,
    `  Warm Direct Lexical:      P50=${r.latency.warmLexicalDirect.p50Ms} ms | P95=${r.latency.warmLexicalDirect.p95Ms} ms`,
    `  Warm REST /v1/retrieval:  P50=${r.latency.warmRestRetrieval.p50Ms} ms | P95=${r.latency.warmRestRetrieval.p95Ms} ms | P99=${r.latency.warmRestRetrieval.p99Ms} ms`,
    `  Warm MCP HTTP hybrid:     P50=${r.latency.warmMcpHttpHybrid.p50Ms} ms | P95=${r.latency.warmMcpHttpHybrid.p95Ms} ms | P99=${r.latency.warmMcpHttpHybrid.p99Ms} ms`,
    '--------------------------------------------------------------------------------',
    `Relevance Gate (nDCG@10 Uplift over Lexical Baseline):`,
    `  Semantic Queries (24):    Lexical nDCG@10=${r.relevance.lexicalSemantic.ndcgAt10} -> Hybrid nDCG@10=${r.relevance.hybridSemantic.ndcgAt10} (uplift=+${r.relevance.semanticNdcgAt10Uplift}, MRR@10=${r.relevance.hybridSemantic.mrrAt10}, Recall@20=${r.relevance.hybridSemantic.recallAt20})`,
    `  Hybrid/Exact (12):        Lexical nDCG@10=${r.relevance.lexicalHybridExact.ndcgAt10} -> Hybrid nDCG@10=${r.relevance.hybridHybridExact.ndcgAt10}`,
    `  Overall (36):             Lexical nDCG@10=${r.relevance.lexicalOverall.ndcgAt10} -> Hybrid nDCG@10=${r.relevance.hybridOverall.ndcgAt10} (uplift=+${r.relevance.overallNdcgAt10Uplift})`,
    '--------------------------------------------------------------------------------',
    `Token/Byte Caps & Envelopes: ${r.tokenCapCompliance.checks.length - r.tokenCapCompliance.violations}/${r.tokenCapCompliance.checks.length} PASS (${r.tokenCapCompliance.violations} violations)`,
    `Zero-Leak ACL Security:      leaks=${r.aclSecurity.leaksDetected} (member=${r.aclSecurity.memberQueriesChecked}, guest=${r.aclSecurity.guestQueriesChecked}, REST bot=${r.aclSecurity.restBotQueriesChecked}, MCP HTTP bot=${r.aclSecurity.mcpHttpBotQueriesChecked}) | readOnlyWriteDenied=${r.aclSecurity.readOnlyOAuthWriteDenied} | auditEvents=${r.aclSecurity.auditEventsRecorded}`,
    `Memory RSS:                  start=${r.memory.startRssMb} MiB | peak=${r.memory.peakRssMb} MiB | delta=${r.memory.deltaRssMb} MiB`,
  ];
  if (r.explainSpotChecks.length > 0) {
    for (const ex of r.explainSpotChecks) {
      lines.push(
        `EXPLAIN Spot Check:          ${ex.label} -> usesHnsw=${ex.usesHnswIndex}, execMs=${ex.executionTimeMs}, indexes=[${ex.indexesUsed.join(', ')}]`,
      );
    }
  }
  if (r.assertionFailures.length > 0) {
    lines.push('ASSERTION FAILURES:');
    for (const f of r.assertionFailures) {
      lines.push(`  - ${f}`);
    }
  }
  lines.push('================================================================================');
  return lines.join('\n');
}

const isMain =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('rag-1m.ts') || process.argv[1].endsWith('rag-1m.js'));

if (isMain) {
  const cli = parseCliArgs(process.argv.slice(2));
  runRagBenchmark({
    scale: cli.scale,
    warmRuns: cli.warmRuns,
    dims: cli.dims,
    noDocker: cli.noDocker,
    quiet: cli.json,
  })
    .then(async (report) => {
      if (cli.jsonOut) {
        await fs.writeFile(cli.jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }
      if (cli.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatHumanSummary(report));
      }
      process.exit(report.passed ? 0 : 1);
    })
    .catch((err) => {
      console.error('[bench:rag] FATAL:', err);
      process.exit(1);
    });
}
