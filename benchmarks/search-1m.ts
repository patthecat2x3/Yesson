/**
 * P-M18-02 (MS-18 Part 2) — Reproducible 1M-Document Search Benchmark & Golden Relevance Suite
 *
 * Deterministically seeds 1,000,000 indexed `block_projection` rows across 100,000 pages
 * (8 projections/page) + 200,000 database rows (1 projection/row) spanning multiple open,
 * closed, and private teamspaces plus `restrict_access` subtrees and external guest scopes.
 *
 * Executes 56 Golden Relevance & Zero-Leak ACL Queries through production
 * `PostgresSearchAdapter` + `PermissionsService` + `ProjectionsWorker`, reporting:
 *   - Hardware & PostgreSQL environment spec + relation/index sizes
 *   - Cold & Warm P50 / P95 / P99 latencies (overall + per query category)
 *   - EXPLAIN (FORMAT JSON) plan verification on representative workloads
 *   - IR Relevance: MRR@10, nDCG@10 (overall + per category incl. typo/fuzzy), Recall@20
 *   - Restricted-ACL zero-leak assertions (hard-fail if > 0 leaks)
 *   - Node.js RSS peak delta (MB)
 *   - Incremental edit-to-searchable lag via Yjs -> event_outbox -> ProjectionsWorker (< 2 s)
 *
 * Clean teardown & exit guarantees (BUG-011 / BUG-012):
 *   - Run-namespaced RFC-4122 UUIDv7 seed segments prevent `23505` collisions after aborted runs.
 *   - Pre-run sweep cleans any stale `bench-search1m-*` workspaces and benchmark users.
 *   - Signal handlers (`SIGINT`/`SIGTERM`) and `finally` teardown clean all rows and destroy pools
 *     so the process exits cleanly with 0 orphan workspaces and 0 lingering handles.
 *
 * Usage:
 *   pnpm bench:search                    # Full 1M-projection run (100k pages + 200k DB rows)
 *   pnpm bench:search -- --scale smoke   # Fast CI smoke run (5k projections: 500 pages + 1k rows)
 *   pnpm bench:search -- --scale 0.05    # Custom scale factor (0.002 .. 2.0)
 *   pnpm bench:search -- --warm-runs 5 --json-out path/to/report.json
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { type SearchQueryInput, createUuidV7 } from '../packages/contracts/dist/index.js';
import { type Kysely, sql } from 'kysely';
import { createDatabase } from '../apps/server/src/db/client.js';
import { runMigrations } from '../apps/server/src/db/migrate.js';
import type { Database } from '../apps/server/src/db/types.js';
import { cleanupOrphanPropertyExpressionIndexes } from '../apps/server/src/modules/databases/indexes.js';
import { IdentityService } from '../apps/server/src/modules/identity/service.js';
import { PermissionsService } from '../apps/server/src/modules/permissions/service.js';
import { encodeParagraphBlocksToYjsSnapshot } from '../apps/server/src/modules/projections/extractor.js';
import { ProjectionsWorker } from '../apps/server/src/modules/projections/worker.js';
import { PostgresSearchAdapter } from '../apps/server/src/modules/search/postgres-adapter.js';

const DEFAULT_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

export const BENCH_SEARCH_WORKSPACE_PREFIX = 'bench-search1m-';
export const BENCH_SEARCH_USER_EMAIL_PREFIX = 'bench-search1m-';
export const BENCH_SEARCH_DB_PREFIX = 'yesson_bench_search1m_';

const FULL_PAGE_COUNT = 100_000;
const FULL_DB_ROW_COUNT = 200_000;
const PROJECTIONS_PER_PAGE = 8; // pos 0 (title) + pos 1..7 (body blocks) => 800,000
const PROJECTIONS_PER_DB_ROW = 1; // pos 1 (row notes) => 200,000; total = 1,000,000
const INCREMENTAL_LAG_BUDGET_MS = 2_000;

export type GoldenQueryCategory =
  | 'exact_title'
  | 'body_phrase'
  | 'typo_fuzzy'
  | 'prefix'
  | 'diacritics_unicode'
  | 'boolean_negation'
  | 'facets'
  | 'acl_zero_leak';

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

export interface CategoryReport {
  category: GoldenQueryCategory;
  queryCount: number;
  coldLatency: LatencyStats;
  warmLatency: LatencyStats;
  ir: IrMetricsSummary | null;
  aclLeaks: number;
  assertionFailures: number;
}

export interface ExplainSpotCheck {
  label: string;
  indexesUsed: string[];
  seqScanRelations: string[];
  nodeTypes: string[];
}

export interface IncrementalLagReport {
  samplesMs: number[];
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  budgetMs: number;
  passed: boolean;
}

export interface SearchBenchmarkReport {
  scale: number;
  corpus: {
    pages: number;
    dbRows: number;
    blockProjections: number;
    teamspaces: number;
    permissionRules: number;
    seedSeconds: number;
    analyzeSeconds: number;
    blockTableMb: number;
    blockProjectionTableMb: number;
  };
  hardware: {
    cpuModel: string;
    cpuCores: number;
    totalRamGb: number;
    platform: string;
    nodeVersion: string;
    postgresVersion: string;
    postgresSettings: Record<string, string>;
  };
  latency: {
    cold: LatencyStats;
    warm: LatencyStats;
    warmRunsPerQuery: number;
    slowestWarmQueries: Array<{
      id: string;
      category: GoldenQueryCategory;
      query: string;
      p95Ms: number;
      usedFuzzyFallback: boolean;
      resultCount: number;
    }>;
  };
  relevance: {
    overall: IrMetricsSummary;
    byCategory: Record<string, IrMetricsSummary>;
  };
  categories: CategoryReport[];
  aclSecurity: {
    totalQueriesChecked: number;
    dedicatedAclQueries: number;
    leaksDetected: number;
    passed: boolean;
  };
  memory: {
    startRssMb: number;
    preQueryRssMb: number;
    peakRssMb: number;
    queryPhaseRssPeakDeltaMb: number;
    totalRunRssPeakDeltaMb: number;
  };
  incrementalLag: IncrementalLagReport;
  explainSpotChecks: ExplainSpotCheck[];
  staleCleaned: {
    databasesDropped: number;
    workspacesRemoved: number;
    usersRemoved: number;
  };
  isolatedDatabase: boolean;
  cursorPaginationVerified: boolean;
  goldenQueryCount: number;
  assertionFailures: string[];
  passed: boolean;
}

// ---------------------------------------------------------------------------
// Deterministic IR Metrics & Statistics Helpers
// ---------------------------------------------------------------------------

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

/**
 * Reciprocal Rank @ K: `1 / rank` of the first relevant result (`grade >= 1`) in top `k`.
 */
export function computeMrrAtK(
  returnedIds: readonly string[],
  relevanceGrades: ReadonlyMap<string, number>,
  k = 10,
): number {
  const limit = Math.min(k, returnedIds.length);
  for (let i = 0; i < limit; i += 1) {
    const grade = relevanceGrades.get(returnedIds[i]!) ?? 0;
    if (grade >= 1) {
      return 1 / (i + 1);
    }
  }
  return 0;
}

/**
 * Graded nDCG @ K using standard exponential gain: `(2^rel - 1) / log2(i + 2)`.
 */
export function computeNdcgAtK(
  returnedIds: readonly string[],
  relevanceGrades: ReadonlyMap<string, number>,
  k = 10,
): number {
  const idealGrades = Array.from(relevanceGrades.values())
    .filter((g) => g > 0)
    .sort((a, b) => b - a)
    .slice(0, k);
  if (idealGrades.length === 0) {
    return 1;
  }

  let idcg = 0;
  for (let i = 0; i < idealGrades.length; i += 1) {
    idcg += (2 ** idealGrades[i]! - 1) / Math.log2(i + 2);
  }
  if (idcg === 0) return 0;

  let dcg = 0;
  const limit = Math.min(k, returnedIds.length);
  const seen = new Set<string>();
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

/**
 * Recall @ K: fraction of relevant documents (`grade >= 1`) retrieved within top `k`.
 */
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

  let found = 0;
  const seen = new Set<string>();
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

// ---------------------------------------------------------------------------
// BUG-012 Collision-Free UUIDv7 Namespacing & Stale Workspace Cleanup
// ---------------------------------------------------------------------------

/**
 * Derives 4 distinct valid RFC-4122 UUIDv7 mid-segments (`ver=7`, variants `8/9/a/b`)
 * from `workspaceId` so repeated or interrupted runs never collide on `block_pkey`.
 */
export function deriveSearchBenchSeedHex(workspaceId: string): {
  pageMid: string;
  rowMid: string;
  pageProjMid: string;
  rowProjMid: string;
} {
  const compact = workspaceId.replace(/-/g, '').toLowerCase();
  const tail = /^[0-9a-f]{32}$/.test(compact) ? compact.slice(-6) : '000000';
  const hi = tail.slice(0, 3);
  const lo = tail.slice(3, 6);
  return {
    pageMid: `7${hi}8${lo}`,
    rowMid: `7${hi}9${lo}`,
    pageProjMid: `7${hi}a${lo}`,
    rowProjMid: `7${hi}b${lo}`,
  };
}

async function deleteWorkspacesCleanly(
  db: Kysely<Database>,
  workspaceIds: readonly string[],
): Promise<void> {
  if (workspaceIds.length === 0) return;

  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL synchronous_commit = off`.execute(trx);
    await trx
      .deleteFrom('block_projection')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('yjs_update')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('yjs_doc')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('link')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('event_outbox')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('projection_cursor')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('permission_rule')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('block')
      .where('workspace_id', 'in', [...workspaceIds])
      .execute();
    await trx
      .deleteFrom('workspace')
      .where('id', 'in', [...workspaceIds])
      .execute();
  });
}

function buildDatabaseUrlWithDbName(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

const SAFE_PG_DB_IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Drops any stale `yesson_bench_search1m_*` ephemeral databases left behind by prior
 * aborted benchmark runs (BUG-012 hygiene).
 */
export async function cleanupStaleSearchBenchDatabases(adminDb: Kysely<Database>): Promise<number> {
  const res = await sql<{ datname: string }>`
    SELECT datname
    FROM pg_database
    WHERE datname LIKE ${`${BENCH_SEARCH_DB_PREFIX}%`}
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

/**
 * Sweeps any leftover `bench-search1m-*` workspaces and benchmark users left behind
 * by previously aborted runs (BUG-012 hygiene).
 */
export async function cleanupStaleSearchBenchWorkspaces(
  db: Kysely<Database>,
): Promise<{ workspacesRemoved: number; usersRemoved: number }> {
  const staleWorkspaces = await db
    .selectFrom('workspace')
    .select(['id'])
    .where('slug', 'like', `${BENCH_SEARCH_WORKSPACE_PREFIX}%`)
    .execute();

  if (staleWorkspaces.length > 0) {
    await deleteWorkspacesCleanly(
      db,
      staleWorkspaces.map((w) => w.id),
    );
  }

  const staleUsers = await db
    .selectFrom('user')
    .select(['id'])
    .where('email', 'like', `${BENCH_SEARCH_USER_EMAIL_PREFIX}%@yesson.bench`)
    .execute();

  if (staleUsers.length > 0) {
    await db
      .deleteFrom('user')
      .where(
        'id',
        'in',
        staleUsers.map((u) => u.id),
      )
      .execute();
  }

  return {
    workspacesRemoved: staleWorkspaces.length,
    usersRemoved: staleUsers.length,
  };
}

// ---------------------------------------------------------------------------
// CLI Argument Parser
// ---------------------------------------------------------------------------

export interface BenchCliOptions {
  scale: number;
  warmRuns: number;
  inPlace: boolean;
  jsonOnly: boolean;
  jsonOut: string | null;
}

export function parseBenchArgs(argv: readonly string[]): BenchCliOptions {
  let scale = 1.0;
  let warmRuns = 3;
  let inPlace = false;
  let jsonOnly = false;
  let jsonOut: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--json') {
      jsonOnly = true;
      continue;
    }
    if (arg === '--in-place') {
      inPlace = true;
      continue;
    }
    if (arg === '--scale' || arg.startsWith('--scale=')) {
      const raw = arg.includes('=') ? arg.slice('--scale='.length) : (argv[++i] ?? '');
      const lower = raw.trim().toLowerCase();
      if (lower === 'smoke' || lower === 'ci') {
        scale = 0.005;
      } else if (lower === 'full' || lower === '1m') {
        scale = 1.0;
      } else {
        const parsed = Number(lower);
        if (!Number.isFinite(parsed) || parsed < 0.002 || parsed > 2.0) {
          throw new Error(
            `Invalid --scale value "${raw}". Use "smoke", "ci", "full", or a number in [0.002, 2.0].`,
          );
        }
        scale = parsed;
      }
      continue;
    }
    if (arg === '--warm-runs' || arg.startsWith('--warm-runs=')) {
      const raw = arg.includes('=') ? arg.slice('--warm-runs='.length) : (argv[++i] ?? '');
      const parsed = Math.trunc(Number(raw));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 50) {
        throw new Error(`Invalid --warm-runs value "${raw}". Expected integer in [1, 50].`);
      }
      warmRuns = parsed;
      continue;
    }
    if (arg === '--json-out' || arg.startsWith('--json-out=')) {
      jsonOut = arg.includes('=') ? arg.slice('--json-out='.length) : (argv[++i] ?? null);
      continue;
    }
  }

  return { scale, warmRuns, inPlace, jsonOnly, jsonOut };
}

// ---------------------------------------------------------------------------
// Golden Corpus & 56-Query Suite Definitions
// ---------------------------------------------------------------------------

type ActorKey = 'alice' | 'bob' | 'carol' | 'dave' | 'anon';
type TeamspaceKey = 'eng' | 'prod' | 'ops' | 'exec' | null;

interface GoldenDocSpec {
  key: string;
  type: 'page' | 'row';
  teamspace: TeamspaceKey;
  parentKey?: string;
  collectionKey?: 'eng_issues' | 'prod_roadmap' | 'exec_deals';
  author: 'alice' | 'bob' | 'carol';
  restrictAccess?: boolean;
  explicitAccess?: Array<{ actor: 'alice' | 'bob' | 'carol' | 'dave'; level: string }>;
  title: string;
  bodyBlocks: string[]; // padded/trimmed to 7 for pages, 1 for DB rows
  createdAt: string;
  updatedAt: string;
  tags?: string[];
  statusOpt?: 'opt_todo' | 'opt_in_progress' | 'opt_done';
  priorityOpt?: 'opt_p0' | 'opt_p1' | 'opt_p2' | 'opt_p3';
}

interface GoldenQuerySpec {
  id: string;
  category: GoldenQueryCategory;
  description: string;
  actor: ActorKey;
  input: Omit<SearchQueryInput, 'workspace_id'> & {
    teamspaceKey?: TeamspaceKey;
    authorKey?: 'alice' | 'bob' | 'carol';
    inPageKey?: string;
    propertyFilterSpec?: Array<{
      property: 'Status' | 'Priority' | 'Tags';
      value?: string;
      values?: string[];
    }>;
  };
  /** Graded relevance labels (`docKey -> grade 1..3`). Empty for pure zero-leak ACL assertions. */
  expectedGrades: Record<string, number>;
  /** Keys that MUST NOT appear in results (e.g., negated docs, wrong facet docs, restricted docs). */
  forbiddenKeys?: string[];
  /** For dedicated ACL checks: if true, asserts `items.length === 0`. */
  expectZeroResults?: boolean;
  /** Optional positive control actor verifying the restricted doc IS genuinely indexed & findable by authorized actor. */
  authorizedControlActor?: ActorKey;
  authorizedControlKeys?: string[];
  /** Optional assertion that breadcrumbs never leak a restricted ancestor title. */
  forbiddenBreadcrumbTitle?: string;
}

function buildGoldenCorpusSpecs(): GoldenDocSpec[] {
  const docs: GoldenDocSpec[] = [
    // --- Hierarchy roots & ACL boundaries ---
    {
      key: 'eng_arch_root',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Engineering Architecture Hub',
      bodyBlocks: [
        'Central hub for distributed systems, search indexing, and storage specifications.',
        'Contains design documents for storage engines, replication protocols, and telemetry pipelines.',
      ],
      createdAt: '2025-01-15T10:00:00.000Z',
      updatedAt: '2026-02-10T10:00:00.000Z',
      tags: ['infra'],
    },
    {
      key: 'prod_intl_root',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Internationalization & Regional Launches',
      bodyBlocks: [
        'Regional rollout checklists covering Europe, Southeast Asia, and Japan localization.',
        'Tracks typography, diacritics handling, and multilingual search testing standards.',
      ],
      createdAt: '2025-02-10T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      tags: ['mobile'],
    },
    {
      key: 'restricted_vault_root',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      restrictAccess: true,
      explicitAccess: [{ actor: 'alice', level: 'full_access' }],
      title: 'Restricted Security Vault Root',
      bodyBlocks: [
        'Top-level restricted parent container for confidential incident and merger briefings.',
        'Only workspace owners explicitly listed on this boundary may read child records.',
      ],
      createdAt: '2026-01-05T09:00:00.000Z',
      updatedAt: '2026-06-05T09:00:00.000Z',
    },
    {
      key: 'guest_shared_parent_secret',
      type: 'page',
      teamspace: 'prod',
      author: 'alice',
      restrictAccess: true,
      explicitAccess: [{ actor: 'alice', level: 'full_access' }],
      title: 'Confidential Partner Negotiation Folder',
      bodyBlocks: [
        'Internal partner strategy parent folder whose title must never leak in guest breadcrumbs.',
      ],
      createdAt: '2026-01-10T09:00:00.000Z',
      updatedAt: '2026-06-10T09:00:00.000Z',
    },
    {
      key: 'guest_shared_root',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'guest_shared_parent_secret',
      author: 'alice',
      restrictAccess: true,
      explicitAccess: [
        { actor: 'alice', level: 'full_access' },
        { actor: 'dave', level: 'can_view' },
      ],
      title: 'External Contractor Onboarding Kit',
      bodyBlocks: [
        'Welcome external contractor workspace guide covering API sandbox endpoints and milestone deliverables.',
        'Includes approved quartzbridge partner specification and verification checklist.',
      ],
      createdAt: '2026-02-15T12:00:00.000Z',
      updatedAt: '2026-07-15T12:00:00.000Z',
    },
    {
      key: 'guest_shared_child',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'guest_shared_root',
      author: 'alice',
      title: 'Quartzbridge Partner API Handbook',
      bodyBlocks: [
        'Authorized contractor reference for quartzbridge webhook signing and rate limit headers.',
        'All sample payloads use synthetic staging tokens.',
      ],
      createdAt: '2026-02-18T12:00:00.000Z',
      updatedAt: '2026-07-18T12:00:00.000Z',
    },
    {
      key: 'guest_restricted_child',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'guest_shared_root',
      author: 'alice',
      restrictAccess: true,
      explicitAccess: [{ actor: 'alice', level: 'full_access' }],
      title: 'Quartzbridge Internal Pricing Margin',
      bodyBlocks: [
        'Strictly confidential quartzbridge internal discount margin table hidden from external guests.',
      ],
      createdAt: '2026-02-20T12:00:00.000Z',
      updatedAt: '2026-07-20T12:00:00.000Z',
    },

    // --- Category 1: Exact Title (with body-only distractors) ---
    {
      key: 'doc_exact_crdt_title',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'alice',
      title: 'Helios CRDT Compaction Protocol',
      bodyBlocks: [
        'Specification for deterministic Yjs update compaction using advisory locks and periodic snapshots.',
        'Benchmarked at 5,000 blocks with sub-millisecond keystroke deltas.',
      ],
      createdAt: '2025-05-01T08:00:00.000Z',
      updatedAt: '2026-05-12T08:00:00.000Z',
      tags: ['performance', 'infra'],
    },
    {
      key: 'doc_exact_crdt_body_distractor',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'bob',
      title: 'Weekly Storage Sync Notes',
      bodyBlocks: [
        'Briefly mentioned Helios CRDT Compaction Protocol during the storage sync review.',
        'Action item: compare compaction ratios before next release.',
      ],
      createdAt: '2025-05-02T08:00:00.000Z',
      updatedAt: '2026-05-11T08:00:00.000Z',
    },
    {
      key: 'doc_exact_zero_downtime_title',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'carol',
      title: 'Zephyr Keyring Rotation Playbook',
      bodyBlocks: [
        'Step-by-step operational guide for zero-downtime AES-256-GCM keyring rotation across SSO and webhook secrets.',
      ],
      createdAt: '2025-06-01T10:00:00.000Z',
      updatedAt: '2026-06-15T10:00:00.000Z',
      tags: ['security', 'compliance'],
    },
    {
      key: 'doc_exact_zero_downtime_distractor',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Quarterly Security Checklist',
      bodyBlocks: [
        'Confirm operators follow the Zephyr Keyring Rotation Playbook every ninety days.',
      ],
      createdAt: '2025-06-02T10:00:00.000Z',
      updatedAt: '2026-06-14T10:00:00.000Z',
    },
    {
      key: 'doc_exact_valkey_title',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'bob',
      title: 'Valkey Horizontal PubSub Topology',
      bodyBlocks: [
        'Multi-replica Hocuspocus state synchronization and sliding-window Lua rate limit architecture.',
      ],
      createdAt: '2025-07-01T11:00:00.000Z',
      updatedAt: '2026-07-01T11:00:00.000Z',
      tags: ['infra', 'performance'],
    },
    {
      key: 'doc_exact_formula_title',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Formula Sandbox AST Evaluator',
      bodyBlocks: [
        'Pure TypeScript Formula 2.0 typechecker and bounded step-count evaluator without eval or Function.',
      ],
      createdAt: '2025-07-10T11:00:00.000Z',
      updatedAt: '2026-07-10T11:00:00.000Z',
    },
    {
      key: 'doc_exact_rclone_title',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Disaster Recovery Rclone Verification',
      bodyBlocks: [
        'Automated pg_dump and BlobStore SHA-256 readback validation against ephemeral Postgres 17 containers.',
      ],
      createdAt: '2025-08-01T11:00:00.000Z',
      updatedAt: '2026-08-01T11:00:00.000Z',
      tags: ['compliance'],
    },
    {
      key: 'doc_exact_tauri_title',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Tauri Sidecar Lifecycle Specification',
      bodyBlocks: [
        'Portable PostgreSQL 17 sidecar process supervision, crash backoff, and loopback trust boundary.',
      ],
      createdAt: '2025-08-12T11:00:00.000Z',
      updatedAt: '2026-08-12T11:00:00.000Z',
      tags: ['offline'],
    },
    {
      key: 'doc_exact_graph_title',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Sigma ForceAtlas2 WebGL Renderer',
      bodyBlocks: [
        'Ten thousand node interactive knowledge graph layout worker with hover neighborhood highlighting.',
      ],
      createdAt: '2025-09-01T11:00:00.000Z',
      updatedAt: '2026-09-01T11:00:00.000Z',
    },
    {
      key: 'row_exact_db_title',
      type: 'row',
      teamspace: 'eng',
      collectionKey: 'eng_issues',
      author: 'alice',
      title: 'BUG-9042 Keyset Cursor Microsecond Drift',
      bodyBlocks: [
        'Fixed timestamptz millisecond truncation causing duplicate page items during keyset cursor pagination.',
      ],
      createdAt: '2026-04-01T09:00:00.000Z',
      updatedAt: '2026-09-15T09:00:00.000Z',
      tags: ['postgres', 'search'],
      statusOpt: 'opt_done',
      priorityOpt: 'opt_p0',
    },

    // --- Category 2: Body Phrase & Cross-Field ---
    {
      key: 'doc_phrase_bitmap',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'alice',
      title: 'Enterprise Index Tuning Notes',
      bodyBlocks: [
        'General overview of PostgreSQL indexing choices across large enterprise workspaces.',
        'Section two examines memory budgets and planner cost constants.',
        'At one million rows, deterministic bitmap index scans avoid catastrophic sequential table scans.',
        'Always analyze tables immediately after bulk seeding or schema migrations.',
      ],
      createdAt: '2025-10-01T10:00:00.000Z',
      updatedAt: '2026-08-05T10:00:00.000Z',
      tags: ['postgres', 'performance'],
    },
    {
      key: 'doc_phrase_bitmap_scattered',
      type: 'page',
      teamspace: 'eng',
      author: 'bob',
      title: 'Random Storage Telemetry Log',
      bodyBlocks: [
        'Deterministic scheduling helps keep background jobs predictable.',
        'A bitmap font asset was uploaded by the design team.',
        'The index page links to weekly scans of backup logs.',
      ],
      createdAt: '2025-10-02T10:00:00.000Z',
      updatedAt: '2026-08-04T10:00:00.000Z',
    },
    {
      key: 'doc_phrase_ssrf',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'carol',
      title: 'Outbound Network Defense Matrix',
      bodyBlocks: [
        'Review of egress allowlists and DNS rebinding protections.',
        'Every webhook dispatcher enforces strict loopback cidr rejection before opening TCP sockets.',
        'Redirect chains re-validate resolved IP addresses on every hop.',
      ],
      createdAt: '2025-10-10T10:00:00.000Z',
      updatedAt: '2026-08-10T10:00:00.000Z',
      tags: ['security'],
    },
    {
      key: 'doc_phrase_audit_chain',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Compliance Ledger Internals',
      bodyBlocks: [
        'Tamper detection strategy for workspace administration events.',
        'Each audit entry links cryptographic hash chain continuity across sequential sequence numbers.',
        'Verification endpoint scans the full chain and reports any single bit mismatch.',
      ],
      createdAt: '2025-10-15T10:00:00.000Z',
      updatedAt: '2026-08-15T10:00:00.000Z',
      tags: ['security', 'compliance'],
    },
    {
      key: 'doc_phrase_offline_merge',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Local First Sync Design',
      bodyBlocks: [
        'Client state persistence when Wi-Fi drops on flights.',
        'IndexedDB snapshots reconcile seamlessly via commutative offline crdt convergence upon reconnect.',
      ],
      createdAt: '2025-11-01T10:00:00.000Z',
      updatedAt: '2026-08-20T10:00:00.000Z',
      tags: ['offline'],
    },
    {
      key: 'doc_phrase_scim_revoke',
      type: 'page',
      teamspace: 'eng',
      author: 'carol',
      title: 'Enterprise Identity Provisioning',
      bodyBlocks: [
        'Lifecycle integration with Okta, Entra ID, and Keycloak directory sync.',
        'Deprovisioning triggers immediate bearer session revocation across all active browser tabs.',
      ],
      createdAt: '2025-11-05T10:00:00.000Z',
      updatedAt: '2026-08-22T10:00:00.000Z',
      tags: ['security'],
    },
    {
      key: 'doc_phrase_cross_field',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'alice',
      title: 'Astralis Storage Engine',
      bodyBlocks: [
        'Core persistence design document.',
        'Implements deduplicated hyperblob checksums with zero copy streaming upload pipes.',
      ],
      createdAt: '2025-11-12T10:00:00.000Z',
      updatedAt: '2026-08-25T10:00:00.000Z',
    },
    {
      key: 'doc_phrase_stemming',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Automated Rollup Aggregation Guide',
      bodyBlocks: [
        'Explains how orchestrating distributed workers optimizes batched relation aggregations.',
        'Supports twenty one Notion compatible rollup calculation modes.',
      ],
      createdAt: '2025-11-18T10:00:00.000Z',
      updatedAt: '2026-08-28T10:00:00.000Z',
    },

    // --- Category 3: 1–2 Edit Typo / Fuzzy ---
    {
      key: 'doc_typo_kubernetes',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'alice',
      title: 'Kubernetes StatefulSet Deployment Guide',
      bodyBlocks: [
        'Production helm values and persistent volume claims for running Yesson on Kubernetes clusters.',
      ],
      createdAt: '2025-12-01T10:00:00.000Z',
      updatedAt: '2026-09-01T10:00:00.000Z',
      tags: ['infra'],
    },
    {
      key: 'doc_typo_postgresql',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'carol',
      title: 'PostgreSQL Autovacuum Maintenance Manual',
      bodyBlocks: [
        'Tuning PostgreSQL autovacuum scale factors and GIN pending list thresholds for high write rates.',
      ],
      createdAt: '2025-12-02T10:00:00.000Z',
      updatedAt: '2026-09-02T10:00:00.000Z',
      tags: ['postgres'],
    },
    {
      key: 'doc_typo_observability',
      type: 'page',
      teamspace: 'eng',
      author: 'bob',
      title: 'Observability OpenTelemetry Tracing Spec',
      bodyBlocks: [
        'Structured Pino redaction rules paired with OpenTelemetry observability span exporters.',
      ],
      createdAt: '2025-12-03T10:00:00.000Z',
      updatedAt: '2026-09-03T10:00:00.000Z',
      tags: ['infra'],
    },
    {
      key: 'doc_typo_cryptography',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Cryptography HKDF Envelope Standards',
      bodyBlocks: [
        'Domain-separated HKDF-SHA256 subkey derivation and authenticated encryption cryptography design.',
      ],
      createdAt: '2025-12-04T10:00:00.000Z',
      updatedAt: '2026-09-04T10:00:00.000Z',
      tags: ['security'],
    },
    {
      key: 'doc_typo_reconciliation',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Reconciliation State Vector Algorithm',
      bodyBlocks: [
        'Conflict-free reconciliation protocol synchronizing offline desktop replicas with server snapshots.',
      ],
      createdAt: '2025-12-05T10:00:00.000Z',
      updatedAt: '2026-09-05T10:00:00.000Z',
      tags: ['offline'],
    },
    {
      key: 'doc_typo_accessibility',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Accessibility WCAG Contrast Audit',
      bodyBlocks: [
        'Keyboard focus traps, ARIA roving tabindex, and accessibility verification with axe-core.',
      ],
      createdAt: '2025-12-06T10:00:00.000Z',
      updatedAt: '2026-09-06T10:00:00.000Z',
    },
    {
      key: 'doc_typo_microservices',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Modular Monolith vs Microservices ADR',
      bodyBlocks: [
        'Evaluates deployment simplicity of a modular monolith against microservices operational overhead.',
      ],
      createdAt: '2025-12-07T10:00:00.000Z',
      updatedAt: '2026-09-07T10:00:00.000Z',
    },
    {
      key: 'doc_typo_authentication',
      type: 'page',
      teamspace: 'eng',
      author: 'carol',
      title: 'Authentication Passkeys WebAuthn Flow',
      bodyBlocks: [
        'Hardware-backed FIDO2 passkey authentication and TOTP recovery code verification.',
      ],
      createdAt: '2025-12-08T10:00:00.000Z',
      updatedAt: '2026-09-08T10:00:00.000Z',
      tags: ['security'],
    },

    // --- Category 4: Prefix Queries ---
    {
      key: 'doc_prefix_chronos',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Chronometer Precision Scheduler',
      bodyBlocks: [
        'High-accuracy recurring template cron engine with IANA timezone daylight savings support.',
      ],
      createdAt: '2026-01-10T10:00:00.000Z',
      updatedAt: '2026-09-10T10:00:00.000Z',
    },
    {
      key: 'doc_prefix_biometric',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Biometric Hardware Attestation Policy',
      bodyBlocks: [
        'Enterprise guidelines for biometric passkey enrollment on macOS Touch ID and Windows Hello.',
      ],
      createdAt: '2026-01-11T10:00:00.000Z',
      updatedAt: '2026-09-11T10:00:00.000Z',
    },
    {
      key: 'doc_prefix_hypervisor',
      type: 'page',
      teamspace: 'eng',
      author: 'carol',
      title: 'Hypervisor Isolation Benchmarks',
      bodyBlocks: [
        'Container seccomp profiles and hypervisor sandboxing overhead measurements on Linux 6.12.',
      ],
      createdAt: '2026-01-12T10:00:00.000Z',
      updatedAt: '2026-09-12T10:00:00.000Z',
    },
    {
      key: 'doc_prefix_telemetry_stream',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Spectrometer Flamegraph Profiler',
      bodyBlocks: ['Continuous CPU flamegraph profiling for Node 22 V8 inspector sessions.'],
      createdAt: '2026-01-13T10:00:00.000Z',
      updatedAt: '2026-09-13T10:00:00.000Z',
    },
    {
      key: 'doc_prefix_synapse',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Synchrotron Build Cache Strategy',
      bodyBlocks: [
        'Remote Turborepo artifact caching and content-hashed incremental TypeScript compilation.',
      ],
      createdAt: '2026-01-14T10:00:00.000Z',
      updatedAt: '2026-09-14T10:00:00.000Z',
    },
    {
      key: 'doc_prefix_cartography',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Cartography MapLibre Vector Tiles',
      bodyBlocks: [
        'OpenStreetMap clustering and geospatial Place property rendering inside Database Map View.',
      ],
      createdAt: '2026-01-15T10:00:00.000Z',
      updatedAt: '2026-09-15T10:00:00.000Z',
    },

    // --- Category 5: Diacritics & Unicode (Latin, Vietnamese, CJK) ---
    {
      key: 'doc_uni_cafe',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'prod_intl_root',
      author: 'carol',
      title: 'Café Crème — Paris Offsite Agenda',
      bodyBlocks: [
        'Team workshop schedule near Café de Flore covering European self-hosting customer feedback.',
      ],
      createdAt: '2026-02-01T10:00:00.000Z',
      updatedAt: '2026-09-16T10:00:00.000Z',
    },
    {
      key: 'doc_uni_resume',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'prod_intl_root',
      author: 'bob',
      title: 'Candidate Résumé Review Rubric',
      bodyBlocks: [
        'Structured engineering hiring rubric for evaluating technical résumé portfolios fairly.',
      ],
      createdAt: '2026-02-02T10:00:00.000Z',
      updatedAt: '2026-09-17T10:00:00.000Z',
    },
    {
      key: 'doc_uni_naive',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Naïve Bayes vs BM25 Ranking Notes',
      bodyBlocks: [
        'Why lexical BM25 and ts_rank_cd outperform naïve term frequency counting on long pages.',
      ],
      createdAt: '2026-02-03T10:00:00.000Z',
      updatedAt: '2026-09-18T10:00:00.000Z',
    },
    {
      key: 'doc_uni_uber',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'prod_intl_root',
      author: 'carol',
      title: 'Überblick — München Partner Summit',
      bodyBlocks: [
        'Zusammenfassung der DACH Selbst-Hosting Anforderungen und Datenschutz-Richtlinien.',
      ],
      createdAt: '2026-02-04T10:00:00.000Z',
      updatedAt: '2026-09-19T10:00:00.000Z',
    },
    {
      key: 'doc_uni_vietnamese_guide',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'prod_intl_root',
      author: 'alice',
      title: 'Tiếng Việt — Hướng Dẫn Triển Khai Máy Chủ',
      bodyBlocks: [
        'Tài liệu hướng dẫn cài đặt hệ thống quản lý tri thức nội bộ tại Hà Nội và Đà Nẵng.',
        'Hỗ trợ tìm kiếm không dấu đầy đủ cho toàn bộ dữ liệu tiếng Việt.',
      ],
      createdAt: '2026-02-05T10:00:00.000Z',
      updatedAt: '2026-09-20T10:00:00.000Z',
    },
    {
      key: 'doc_uni_cjk_tokyo',
      type: 'page',
      teamspace: 'prod',
      parentKey: 'prod_intl_root',
      author: 'carol',
      title: '東京 データセンター 移行計画',
      bodyBlocks: [
        '東京 リージョン における データベース レプリケーション と バックアップ 検証 手順。',
      ],
      createdAt: '2026-02-06T10:00:00.000Z',
      updatedAt: '2026-09-21T10:00:00.000Z',
    },
    {
      key: 'doc_uni_cjk_search',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'prod_intl_root',
      author: 'alice',
      title: '検索エンジン 設計仕様書',
      bodyBlocks: ['日本語 全文検索 インデックス と 権限フィルタ の 統合アーキテクチャ。'],
      createdAt: '2026-02-07T10:00:00.000Z',
      updatedAt: '2026-09-22T10:00:00.000Z',
    },

    // --- Category 6: Boolean Negation & OR ---
    {
      key: 'doc_bool_vortex_active',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Vortex Indexing Engine v2 Specification',
      bodyBlocks: [
        'Modern production Vortex indexing architecture using GIN bitmap plans and keyset cursors.',
        'Recommended for all enterprise self-hosted clusters.',
      ],
      createdAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-09-23T10:00:00.000Z',
    },
    {
      key: 'doc_bool_vortex_legacy',
      type: 'page',
      teamspace: 'eng',
      author: 'bob',
      title: 'Vortex Indexing Engine v1 Archive',
      bodyBlocks: [
        'Legacy prototype Vortex indexing pipeline replaced during milestone eighteen.',
        'Deprecated implementation kept strictly for historical reference.',
      ],
      createdAt: '2025-03-01T10:00:00.000Z',
      updatedAt: '2025-09-01T10:00:00.000Z',
    },
    {
      key: 'doc_bool_vortex_body_excl',
      type: 'page',
      teamspace: 'eng',
      author: 'carol',
      title: 'Vortex Indexing Migration Checklist',
      bodyBlocks: [
        'Step one verifies cursor compatibility.',
        'Step two removes the old staging harness from development runners.',
      ],
      createdAt: '2026-03-05T10:00:00.000Z',
      updatedAt: '2026-09-24T10:00:00.000Z',
    },
    {
      key: 'doc_bool_or_cobalt',
      type: 'page',
      teamspace: 'prod',
      author: 'alice',
      title: 'Cobalt Mobile Gesture Framework',
      bodyBlocks: [
        'Touch swipe sidebar drawer and responsive mobile editor toolbar specification.',
      ],
      createdAt: '2026-03-10T10:00:00.000Z',
      updatedAt: '2026-09-25T10:00:00.000Z',
    },
    {
      key: 'doc_bool_or_amber',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Amber Desktop Deep Link Router',
      bodyBlocks: [
        'Single-instance protocol registration and multi-tab deep link dispatch for desktop clients.',
      ],
      createdAt: '2026-03-11T10:00:00.000Z',
      updatedAt: '2026-09-26T10:00:00.000Z',
    },
    {
      key: 'doc_bool_or_amber_excluded',
      type: 'page',
      teamspace: 'prod',
      author: 'carol',
      title: 'Amber Legacy Plugin Prototype',
      bodyBlocks: ['Experimental deprecated prototype superseded by native desktop bridge.'],
      createdAt: '2025-03-11T10:00:00.000Z',
      updatedAt: '2025-09-26T10:00:00.000Z',
    },

    // --- Category 7: Facets (Teamspace, Author, Date, Block Type, Tags, Property Filters, Subtree) ---
    {
      key: 'doc_facet_solaris_eng',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'eng_arch_root',
      author: 'carol',
      title: 'Solaris Partitioning Blueprint',
      bodyBlocks: [
        'Engineering Solaris sharding and partitioning plan authored by Carol in Q3 2026.',
      ],
      createdAt: '2026-07-05T10:00:00.000Z',
      updatedAt: '2026-07-15T10:00:00.000Z',
      tags: ['compliance', 'postgres'],
    },
    {
      key: 'doc_facet_solaris_prod',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Solaris Customer Launch Deck',
      bodyBlocks: [
        'Product launch messaging for Solaris enterprise tier features authored by Bob in 2025.',
      ],
      createdAt: '2025-02-05T10:00:00.000Z',
      updatedAt: '2025-02-15T10:00:00.000Z',
      tags: ['mobile'],
    },
    {
      key: 'doc_facet_solaris_page_only',
      type: 'page',
      teamspace: 'eng',
      author: 'alice',
      title: 'Solaris Architecture Overview Page',
      bodyBlocks: ['High-level architectural documentation for the Solaris storage subsystem.'],
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-02T10:00:00.000Z',
      tags: ['infra'],
    },
    {
      key: 'row_facet_solaris_p0_inprog',
      type: 'row',
      teamspace: 'eng',
      collectionKey: 'eng_issues',
      author: 'carol',
      title: 'Solaris P0 Hotfix — Index Bloat Mitigation',
      bodyBlocks: [
        'Active P0 engineering database row tracking Solaris GIN index maintenance automation.',
      ],
      createdAt: '2026-07-20T10:00:00.000Z',
      updatedAt: '2026-07-25T10:00:00.000Z',
      tags: ['compliance', 'postgres'],
      statusOpt: 'opt_in_progress',
      priorityOpt: 'opt_p0',
    },
    {
      key: 'row_facet_solaris_p2_done',
      type: 'row',
      teamspace: 'prod',
      collectionKey: 'prod_roadmap',
      author: 'bob',
      title: 'Solaris P2 Completed Telemetry Widget',
      bodyBlocks: ['Completed P2 product roadmap row for Solaris telemetry charts.'],
      createdAt: '2025-04-20T10:00:00.000Z',
      updatedAt: '2025-04-25T10:00:00.000Z',
      tags: ['mobile'],
      statusOpt: 'opt_done',
      priorityOpt: 'opt_p2',
    },
    {
      key: 'row_facet_meridian_p0',
      type: 'row',
      teamspace: 'eng',
      collectionKey: 'eng_issues',
      author: 'alice',
      title: 'Meridian Critical Failover Drill',
      bodyBlocks: [
        'Database row tracking Meridian primary-to-standby failover verification under load.',
      ],
      createdAt: '2026-08-10T10:00:00.000Z',
      updatedAt: '2026-08-18T10:00:00.000Z',
      tags: ['compliance', 'security'],
      statusOpt: 'opt_in_progress',
      priorityOpt: 'opt_p0',
    },
    {
      key: 'doc_facet_meridian_page',
      type: 'page',
      teamspace: 'prod',
      author: 'bob',
      title: 'Meridian Quarterly Marketing Brief',
      bodyBlocks: ['Non-database page describing Meridian release communications.'],
      createdAt: '2026-08-11T10:00:00.000Z',
      updatedAt: '2026-08-12T10:00:00.000Z',
    },

    // --- Category 8: Private Teamspace, Closed Teamspace & Restricted Subtree Canaries ---
    {
      key: 'secret_exec_merger',
      type: 'page',
      teamspace: 'exec',
      author: 'alice',
      title: 'Project Nightingale Merger Valuation',
      bodyBlocks: [
        'Confidential executive board acquisition model for Project Nightingale.',
        'Must never appear in search results for non-executive workspace members or guests.',
      ],
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-09-28T10:00:00.000Z',
      tags: ['compliance'],
    },
    {
      key: 'secret_exec_deal_row',
      type: 'row',
      teamspace: 'exec',
      collectionKey: 'exec_deals',
      author: 'alice',
      title: 'Nightingale Board Term Sheet Row',
      bodyBlocks: [
        'Executive pipeline database row detailing Project Nightingale acquisition milestones.',
      ],
      createdAt: '2026-06-02T10:00:00.000Z',
      updatedAt: '2026-09-29T10:00:00.000Z',
      statusOpt: 'opt_in_progress',
      priorityOpt: 'opt_p0',
    },
    {
      key: 'secret_ops_incident',
      type: 'page',
      teamspace: 'ops',
      author: 'carol',
      title: 'Aurora Zero-Day Containment Log',
      bodyBlocks: [
        'Closed operations teamspace forensic timeline for Aurora vulnerability remediation.',
        'Visible to Alice and Carol (Operations members) only; zero visibility for Bob or Dave.',
      ],
      createdAt: '2026-06-10T10:00:00.000Z',
      updatedAt: '2026-09-27T10:00:00.000Z',
      tags: ['security'],
    },
    {
      key: 'secret_restricted_patent',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'restricted_vault_root',
      author: 'alice',
      title: 'Confidential Patent Filing — Hyperlattice',
      bodyBlocks: [
        'Unpublished hyperlattice cryptographic proof manuscript inside restrict_access subtree.',
        'Zero-leak ACL invariant protects both title and body from Bob and Dave.',
      ],
      createdAt: '2026-06-15T10:00:00.000Z',
      updatedAt: '2026-09-26T10:00:00.000Z',
    },
    {
      key: 'secret_restricted_comp',
      type: 'page',
      teamspace: 'eng',
      parentKey: 'restricted_vault_root',
      author: 'alice',
      title: 'Executive Compensation Ledger 2026',
      bodyBlocks: [
        'Restricted salary band adjustments and Helios CRDT Compaction Protocol bonus grants.',
        'Also contains Solaris executive approval notes that must never leak into readable queries.',
      ],
      createdAt: '2026-06-18T10:00:00.000Z',
      updatedAt: '2026-09-25T10:00:00.000Z',
    },
  ];

  return docs;
}

function buildGoldenQuerySpecs(): GoldenQuerySpec[] {
  return [
    // ==================== 1. EXACT TITLE (8 queries) ====================
    {
      id: 'G01',
      category: 'exact_title',
      description: 'Exact multi-word title outranks body-only distractor & blocks restricted leak',
      actor: 'bob',
      input: { query: 'Helios CRDT Compaction Protocol', limit: 20 },
      expectedGrades: { doc_exact_crdt_title: 3, doc_exact_crdt_body_distractor: 1 },
      forbiddenKeys: ['secret_restricted_comp'],
    },
    {
      id: 'G02',
      category: 'exact_title',
      description: 'Exact title match for Zephyr Keyring Rotation Playbook',
      actor: 'bob',
      input: { query: 'Zephyr Keyring Rotation Playbook', limit: 20 },
      expectedGrades: { doc_exact_zero_downtime_title: 3, doc_exact_zero_downtime_distractor: 1 },
    },
    {
      id: 'G03',
      category: 'exact_title',
      description: 'Exact title match for Valkey Horizontal PubSub Topology',
      actor: 'bob',
      input: { query: 'Valkey Horizontal PubSub Topology', limit: 20 },
      expectedGrades: { doc_exact_valkey_title: 3 },
    },
    {
      id: 'G04',
      category: 'exact_title',
      description: 'Exact title match for Formula Sandbox AST Evaluator',
      actor: 'bob',
      input: { query: 'Formula Sandbox AST Evaluator', limit: 20 },
      expectedGrades: { doc_exact_formula_title: 3 },
    },
    {
      id: 'G05',
      category: 'exact_title',
      description: 'Exact title match for Disaster Recovery Rclone Verification',
      actor: 'bob',
      input: { query: 'Disaster Recovery Rclone Verification', limit: 20 },
      expectedGrades: { doc_exact_rclone_title: 3 },
    },
    {
      id: 'G06',
      category: 'exact_title',
      description: 'Exact title match for Tauri Sidecar Lifecycle Specification',
      actor: 'bob',
      input: { query: 'Tauri Sidecar Lifecycle Specification', limit: 20 },
      expectedGrades: { doc_exact_tauri_title: 3 },
    },
    {
      id: 'G07',
      category: 'exact_title',
      description: 'Exact title match for Sigma ForceAtlas2 WebGL Renderer',
      actor: 'bob',
      input: { query: 'Sigma ForceAtlas2 WebGL Renderer', limit: 20 },
      expectedGrades: { doc_exact_graph_title: 3 },
    },
    {
      id: 'G08',
      category: 'exact_title',
      description: 'Exact title match on a database row among 200k rows',
      actor: 'bob',
      input: { query: 'BUG-9042 Keyset Cursor Microsecond Drift', limit: 20 },
      expectedGrades: { row_exact_db_title: 3 },
    },

    // ==================== 2. BODY PHRASE & CROSS-FIELD (7 queries) ====================
    {
      id: 'G09',
      category: 'body_phrase',
      description: 'Quoted exact body phrase excludes scattered-word distractor',
      actor: 'bob',
      input: { query: '"deterministic bitmap index scans"', limit: 20 },
      expectedGrades: { doc_phrase_bitmap: 3 },
      forbiddenKeys: ['doc_phrase_bitmap_scattered'],
    },
    {
      id: 'G10',
      category: 'body_phrase',
      description: 'Quoted security phrase in deep body projection',
      actor: 'bob',
      input: { query: '"strict loopback cidr rejection"', limit: 20 },
      expectedGrades: { doc_phrase_ssrf: 3 },
    },
    {
      id: 'G11',
      category: 'body_phrase',
      description: 'Quoted audit chain body phrase',
      actor: 'bob',
      input: { query: '"cryptographic hash chain continuity"', limit: 20 },
      expectedGrades: { doc_phrase_audit_chain: 3 },
    },
    {
      id: 'G12',
      category: 'body_phrase',
      description: 'Quoted offline CRDT convergence body phrase',
      actor: 'bob',
      input: { query: '"commutative offline crdt convergence"', limit: 20 },
      expectedGrades: { doc_phrase_offline_merge: 3 },
    },
    {
      id: 'G13',
      category: 'body_phrase',
      description: 'Quoted SCIM session revocation body phrase',
      actor: 'bob',
      input: { query: '"immediate bearer session revocation"', limit: 20 },
      expectedGrades: { doc_phrase_scim_revoke: 3 },
    },
    {
      id: 'G14',
      category: 'body_phrase',
      description: 'Cross-field Tier-2 GIN intersection (title term + body term)',
      actor: 'bob',
      input: { query: 'Astralis hyperblob', limit: 20 },
      expectedGrades: { doc_phrase_cross_field: 3 },
    },
    {
      id: 'G15',
      category: 'body_phrase',
      description:
        'English morphological stemming in body text (orchestrate -> orchestrating, optimize -> optimizes)',
      actor: 'bob',
      input: { query: 'orchestrate batched relation rollup', limit: 20 },
      expectedGrades: { doc_phrase_stemming: 3 },
    },

    // ==================== 3. 1-2 EDIT TYPO / FUZZY (8 queries) ====================
    {
      id: 'G16',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: kubernets -> Kubernetes',
      actor: 'bob',
      input: { query: 'kubernets', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_kubernetes: 3 },
    },
    {
      id: 'G17',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: postgrsql -> PostgreSQL',
      actor: 'bob',
      input: { query: 'postgrsql', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_postgresql: 3 },
    },
    {
      id: 'G18',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: observabilty -> Observability',
      actor: 'bob',
      input: { query: 'observabilty', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_observability: 3 },
    },
    {
      id: 'G19',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: cryptogrphy -> Cryptography',
      actor: 'bob',
      input: { query: 'cryptogrphy', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_cryptography: 3 },
    },
    {
      id: 'G20',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: reconcilation -> Reconciliation',
      actor: 'bob',
      input: { query: 'reconcilation', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_reconciliation: 3 },
    },
    {
      id: 'G21',
      category: 'typo_fuzzy',
      description: '1-edit omission typo: accessibilty -> Accessibility',
      actor: 'bob',
      input: { query: 'accessibilty', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_accessibility: 3 },
    },
    {
      id: 'G22',
      category: 'typo_fuzzy',
      description: '2-edit typo: microservces -> Microservices',
      actor: 'bob',
      input: { query: 'microservces', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_microservices: 3 },
    },
    {
      id: 'G23',
      category: 'typo_fuzzy',
      description: '2-edit transposition/omission typo: authentcation -> Authentication',
      actor: 'bob',
      input: { query: 'authentcation', fuzzy: true, limit: 20 },
      expectedGrades: { doc_typo_authentication: 3 },
    },

    // ==================== 4. PREFIX QUERIES (6 queries) ====================
    {
      id: 'G24',
      category: 'prefix',
      description: 'Prefix query: chronom -> Chronometer',
      actor: 'bob',
      input: { query: 'chronom', limit: 20 },
      expectedGrades: { doc_prefix_chronos: 3 },
    },
    {
      id: 'G25',
      category: 'prefix',
      description: 'Prefix query: biometr -> Biometric',
      actor: 'bob',
      input: { query: 'biometr', limit: 20 },
      expectedGrades: { doc_prefix_biometric: 3 },
    },
    {
      id: 'G26',
      category: 'prefix',
      description: 'Prefix query: hypervis -> Hypervisor',
      actor: 'bob',
      input: { query: 'hypervis', limit: 20 },
      expectedGrades: { doc_prefix_hypervisor: 3 },
    },
    {
      id: 'G27',
      category: 'prefix',
      description: 'Prefix query: spectrom -> Spectrometer',
      actor: 'bob',
      input: { query: 'spectrom', limit: 20 },
      expectedGrades: { doc_prefix_telemetry_stream: 3 },
    },
    {
      id: 'G28',
      category: 'prefix',
      description: 'Prefix query: synchrot -> Synchrotron',
      actor: 'bob',
      input: { query: 'synchrot', limit: 20 },
      expectedGrades: { doc_prefix_synapse: 3 },
    },
    {
      id: 'G29',
      category: 'prefix',
      description: 'Prefix query: cartogr -> Cartography',
      actor: 'bob',
      input: { query: 'cartogr', limit: 20 },
      expectedGrades: { doc_prefix_cartography: 3 },
    },

    // ==================== 5. DIACRITICS & UNICODE (7 queries) ====================
    {
      id: 'G30',
      category: 'diacritics_unicode',
      description: 'ASCII query matches French accents (cafe creme -> Café Crème)',
      actor: 'bob',
      input: { query: 'cafe creme', limit: 20 },
      expectedGrades: { doc_uni_cafe: 3 },
    },
    {
      id: 'G31',
      category: 'diacritics_unicode',
      description: 'ASCII query matches accented Résumé',
      actor: 'bob',
      input: { query: 'resume rubric', limit: 20 },
      expectedGrades: { doc_uni_resume: 3 },
    },
    {
      id: 'G32',
      category: 'diacritics_unicode',
      description: 'ASCII query matches diaeresis Naïve Bayes',
      actor: 'bob',
      input: { query: 'naive bayes', limit: 20 },
      expectedGrades: { doc_uni_naive: 3 },
    },
    {
      id: 'G33',
      category: 'diacritics_unicode',
      description: 'ASCII query matches German umlauts (uberblick munchen -> Überblick München)',
      actor: 'bob',
      input: { query: 'uberblick munchen', limit: 20 },
      expectedGrades: { doc_uni_uber: 3 },
    },
    {
      id: 'G34',
      category: 'diacritics_unicode',
      description: 'Unaccented Vietnamese query matches Tiếng Việt title & Hà Nội body',
      actor: 'bob',
      input: { query: 'Tieng Viet Huong Dan', limit: 20 },
      expectedGrades: { doc_uni_vietnamese_guide: 3 },
    },
    {
      id: 'G35',
      category: 'diacritics_unicode',
      description: 'CJK Japanese query matches 東京 データセンター',
      actor: 'bob',
      input: { query: '東京 データセンター', limit: 20 },
      expectedGrades: { doc_uni_cjk_tokyo: 3 },
    },
    {
      id: 'G36',
      category: 'diacritics_unicode',
      description: 'CJK Japanese query matches 検索エンジン 設計仕様書',
      actor: 'bob',
      input: { query: '検索エンジン', limit: 20 },
      expectedGrades: { doc_uni_cjk_search: 3 },
    },

    // ==================== 6. BOOLEAN NEGATION & OR (6 queries) ====================
    {
      id: 'G37',
      category: 'boolean_negation',
      description: 'Single term exclusion (-legacy) filters out v1 Archive',
      actor: 'bob',
      input: { query: 'Vortex -legacy', limit: 20 },
      expectedGrades: { doc_bool_vortex_active: 3, doc_bool_vortex_body_excl: 2 },
      forbiddenKeys: ['doc_bool_vortex_legacy'],
    },
    {
      id: 'G38',
      category: 'boolean_negation',
      description: 'Multi-term exclusion (-legacy -staging) leaves only v2 Specification',
      actor: 'bob',
      input: { query: 'Vortex -legacy -staging', limit: 20 },
      expectedGrades: { doc_bool_vortex_active: 3 },
      forbiddenKeys: ['doc_bool_vortex_legacy', 'doc_bool_vortex_body_excl'],
    },
    {
      id: 'G39',
      category: 'boolean_negation',
      description: 'Quoted phrase exclusion (-"old staging harness") rejects body match',
      actor: 'bob',
      input: { query: 'Vortex -"old staging harness" -deprecated', limit: 20 },
      expectedGrades: { doc_bool_vortex_active: 3 },
      forbiddenKeys: ['doc_bool_vortex_legacy', 'doc_bool_vortex_body_excl'],
    },
    {
      id: 'G40',
      category: 'boolean_negation',
      description: 'Quoted positive phrase + single negation',
      actor: 'bob',
      input: { query: '"Vortex Indexing" -Archive -Migration', limit: 20 },
      expectedGrades: { doc_bool_vortex_active: 3 },
      forbiddenKeys: ['doc_bool_vortex_legacy', 'doc_bool_vortex_body_excl'],
    },
    {
      id: 'G41',
      category: 'boolean_negation',
      description: 'Boolean OR retrieves both Cobalt and Amber',
      actor: 'bob',
      input: { query: 'Cobalt OR Amber', limit: 20 },
      expectedGrades: {
        doc_bool_or_cobalt: 3,
        doc_bool_or_amber: 3,
        doc_bool_or_amber_excluded: 1,
      },
    },
    {
      id: 'G42',
      category: 'boolean_negation',
      description: 'Boolean OR combined with page-wide negation (-deprecated)',
      actor: 'bob',
      input: { query: 'Cobalt OR Amber -deprecated', limit: 20 },
      expectedGrades: { doc_bool_or_cobalt: 3, doc_bool_or_amber: 3 },
      forbiddenKeys: ['doc_bool_or_amber_excluded'],
    },

    // ==================== 7. FACETS (8 queries) ====================
    {
      id: 'G43',
      category: 'facets',
      description: 'Teamspace facet (Engineering only) excludes Product Solaris docs',
      actor: 'bob',
      input: { query: 'Solaris', teamspaceKey: 'eng', limit: 20 },
      expectedGrades: {
        doc_facet_solaris_eng: 3,
        doc_facet_solaris_page_only: 2,
        row_facet_solaris_p0_inprog: 2,
      },
      forbiddenKeys: [
        'doc_facet_solaris_prod',
        'row_facet_solaris_p2_done',
        'secret_restricted_comp',
      ],
    },
    {
      id: 'G44',
      category: 'facets',
      description: 'Author facet (created_by = carol) filters Solaris docs to Carol only',
      actor: 'bob',
      input: { query: 'Solaris', authorKey: 'carol', limit: 20 },
      expectedGrades: { doc_facet_solaris_eng: 3, row_facet_solaris_p0_inprog: 3 },
      forbiddenKeys: [
        'doc_facet_solaris_prod',
        'doc_facet_solaris_page_only',
        'row_facet_solaris_p2_done',
      ],
    },
    {
      id: 'G45',
      category: 'facets',
      description: 'Date range facet (2026-07-01..2026-07-31) excludes 2025 & August Solaris docs',
      actor: 'bob',
      input: {
        query: 'Solaris',
        date_from: '2026-07-01T00:00:00.000Z',
        date_to: '2026-07-31T23:59:59.000Z',
        limit: 20,
      },
      expectedGrades: { doc_facet_solaris_eng: 3, row_facet_solaris_p0_inprog: 3 },
      forbiddenKeys: [
        'doc_facet_solaris_prod',
        'doc_facet_solaris_page_only',
        'row_facet_solaris_p2_done',
      ],
    },
    {
      id: 'G46',
      category: 'facets',
      description: 'block_types=["row"] facet returns DB rows across 200k rows and excludes pages',
      actor: 'bob',
      input: { query: 'Solaris', block_types: ['row'], limit: 20 },
      expectedGrades: { row_facet_solaris_p0_inprog: 3, row_facet_solaris_p2_done: 2 },
      forbiddenKeys: [
        'doc_facet_solaris_eng',
        'doc_facet_solaris_prod',
        'doc_facet_solaris_page_only',
      ],
    },
    {
      id: 'G47',
      category: 'facets',
      description: 'block_types=["page"] facet returns pages only and excludes DB rows',
      actor: 'bob',
      input: { query: 'Meridian', block_types: ['page'], limit: 20 },
      expectedGrades: { doc_facet_meridian_page: 3 },
      forbiddenKeys: ['row_facet_meridian_p0'],
    },
    {
      id: 'G48',
      category: 'facets',
      description: 'Tags JSONB @> facet (tags=["compliance"]) on Solaris',
      actor: 'bob',
      input: { query: 'Solaris', tags: ['compliance'], limit: 20 },
      expectedGrades: { doc_facet_solaris_eng: 3, row_facet_solaris_p0_inprog: 3 },
      forbiddenKeys: [
        'doc_facet_solaris_prod',
        'doc_facet_solaris_page_only',
        'row_facet_solaris_p2_done',
      ],
    },
    {
      id: 'G49',
      category: 'facets',
      description: 'Compound property_filters (Priority=P0 & Status=In Progress) on Solaris rows',
      actor: 'bob',
      input: {
        query: 'Solaris',
        propertyFilterSpec: [
          { property: 'Priority', value: 'P0' },
          { property: 'Status', value: 'In Progress' },
        ],
        limit: 20,
      },
      expectedGrades: { row_facet_solaris_p0_inprog: 3 },
      forbiddenKeys: [
        'row_facet_solaris_p2_done',
        'doc_facet_solaris_eng',
        'doc_facet_solaris_prod',
      ],
    },
    {
      id: 'G50',
      category: 'facets',
      description:
        'Subtree in_page_id + title_only=true facet scoped to Engineering Architecture Hub',
      actor: 'bob',
      input: {
        query: 'Solaris',
        inPageKey: 'eng_arch_root',
        title_only: true,
        limit: 20,
      },
      expectedGrades: { doc_facet_solaris_eng: 3 },
      forbiddenKeys: [
        'doc_facet_solaris_prod',
        'doc_facet_solaris_page_only',
        'row_facet_solaris_p0_inprog',
      ],
    },

    // ==================== 8. RESTRICTED-ACL ZERO-LEAK ASSERTIONS (6 queries) ====================
    {
      id: 'G51',
      category: 'acl_zero_leak',
      description:
        'Private teamspace (Executive) canary returns 0 leaks for Bob (positive control: Alice)',
      actor: 'bob',
      input: { query: 'Project Nightingale Merger', limit: 20 },
      expectedGrades: {},
      expectZeroResults: true,
      forbiddenKeys: ['secret_exec_merger', 'secret_exec_deal_row'],
      authorizedControlActor: 'alice',
      authorizedControlKeys: ['secret_exec_merger'],
    },
    {
      id: 'G52',
      category: 'acl_zero_leak',
      description:
        'Closed teamspace (Operations) canary returns 0 leaks for Bob (positive control: Carol)',
      actor: 'bob',
      input: { query: 'Aurora Containment Log', limit: 20 },
      expectedGrades: {},
      expectZeroResults: true,
      forbiddenKeys: ['secret_ops_incident'],
      authorizedControlActor: 'carol',
      authorizedControlKeys: ['secret_ops_incident'],
    },
    {
      id: 'G53',
      category: 'acl_zero_leak',
      description:
        'restrict_access subtree canary returns 0 leaks for Bob (positive control: Alice)',
      actor: 'bob',
      input: { query: 'Hyperlattice Patent Filing', limit: 20 },
      expectedGrades: {},
      expectZeroResults: true,
      forbiddenKeys: ['secret_restricted_patent'],
      authorizedControlActor: 'alice',
      authorizedControlKeys: ['secret_restricted_patent'],
    },
    {
      id: 'G54',
      category: 'acl_zero_leak',
      description: 'Fuzzy/typo Tier-3 fallback on restrict_access canary returns 0 leaks for Bob',
      actor: 'bob',
      input: { query: 'hyperlattce', fuzzy: true, limit: 20 },
      expectedGrades: {},
      expectZeroResults: true,
      forbiddenKeys: ['secret_restricted_patent'],
      authorizedControlActor: 'alice',
      authorizedControlKeys: ['secret_restricted_patent'],
    },
    {
      id: 'G55',
      category: 'acl_zero_leak',
      description:
        'External guest (Dave) sees ONLY guest_shared_root subtree, never restricted child or secret parent breadcrumb',
      actor: 'dave',
      input: { query: 'quartzbridge', limit: 20 },
      expectedGrades: { guest_shared_child: 3, guest_shared_root: 2 },
      forbiddenKeys: ['guest_restricted_child', 'guest_shared_parent_secret'],
      forbiddenBreadcrumbTitle: 'Confidential Partner Negotiation Folder',
    },
    {
      id: 'G56',
      category: 'acl_zero_leak',
      description:
        'Anonymous (unauthenticated) actor sees 0 results on member/private/restricted docs',
      actor: 'anon',
      input: { query: 'Helios CRDT Compaction Protocol', limit: 20 },
      expectedGrades: {},
      expectZeroResults: true,
      forbiddenKeys: ['doc_exact_crdt_title', 'secret_restricted_comp'],
    },
  ];
}

export const GOLDEN_QUERY_COUNT = buildGoldenQuerySpecs().length;

// ---------------------------------------------------------------------------
// Main Benchmark Runner
// ---------------------------------------------------------------------------

export async function runSearchBenchmark(options?: {
  databaseUrl?: string;
  scale?: number;
  warmRuns?: number;
  inPlace?: boolean;
  quiet?: boolean;
}): Promise<SearchBenchmarkReport> {
  const baseDatabaseUrl = options?.databaseUrl ?? DEFAULT_DATABASE_URL;
  const scale = options?.scale ?? 1.0;
  const warmRuns = options?.warmRuns ?? 3;
  const preferInPlace = options?.inPlace ?? false;
  const quiet = options?.quiet ?? false;

  const log = (msg: string) => {
    if (!quiet) console.log(msg);
  };

  const toMb = (bytes: number) => Number((bytes / (1024 * 1024)).toFixed(2));
  const startRss = process.memoryUsage().rss;
  let peakRss = startRss;
  const sampleRss = () => {
    const cur = process.memoryUsage().rss;
    if (cur > peakRss) peakRss = cur;
  };

  const workspaceId = createUuidV7();
  const runSlug = `${BENCH_SEARCH_WORKSPACE_PREFIX}${workspaceId.slice(-10)}`;
  const { pageMid, rowMid, pageProjMid, rowProjMid } = deriveSearchBenchSeedHex(workspaceId);
  const createdUserIds: string[] = [];

  // Provision an isolated ephemeral database when permitted so measurements reflect a clean
  // production schema (unaffected by unrelated dev/test workspace indexes) and DROP DATABASE
  // reclaims 100% of disk space on teardown. Fall back cleanly to in-place workspace mode
  // when `--in-place` is requested or when the Postgres role lacks CREATEDB privileges.
  const adminDb = createDatabase(baseDatabaseUrl);
  let isolatedDbName: string | null = null;
  let activeDatabaseUrl = baseDatabaseUrl;
  let staleDatabasesDropped = 0;

  if (!preferInPlace) {
    try {
      staleDatabasesDropped = await cleanupStaleSearchBenchDatabases(adminDb);
      const candidateDbName = `${BENCH_SEARCH_DB_PREFIX}${workspaceId.replace(/-/g, '').slice(-12).toLowerCase()}`;
      if (SAFE_PG_DB_IDENT_RE.test(candidateDbName)) {
        await sql.raw(`CREATE DATABASE "${candidateDbName}"`).execute(adminDb);
        isolatedDbName = candidateDbName;
        activeDatabaseUrl = buildDatabaseUrlWithDbName(baseDatabaseUrl, candidateDbName);
      }
    } catch {
      isolatedDbName = null;
      activeDatabaseUrl = baseDatabaseUrl;
    }
  }

  await runMigrations(activeDatabaseUrl);
  const db = createDatabase(activeDatabaseUrl);
  const identityService = new IdentityService(db);
  const permissionsService = new PermissionsService(db, identityService);
  const searchAdapter = new PostgresSearchAdapter(db, permissionsService);
  const projectionsWorker = new ProjectionsWorker(db);
  let cleanedUp = false;

  const cleanupCurrentRun = async (): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      if (isolatedDbName) {
        await db.destroy();
        await sql
          .raw(`DROP DATABASE IF EXISTS "${isolatedDbName}" WITH (FORCE)`)
          .execute(adminDb)
          .catch(() => {});
      } else {
        try {
          await deleteWorkspacesCleanly(db, [workspaceId]);
          if (createdUserIds.length > 0) {
            await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
          }
        } finally {
          await db.destroy();
        }
      }
    } finally {
      await adminDb.destroy();
    }
  };

  const onSignal = (signal: NodeJS.Signals) => {
    console.warn(`\nReceived ${signal}; cleaning up benchmark workspace ${workspaceId}...`);
    void cleanupCurrentRun().finally(() => {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    // 1. Pre-run stale cleanup (BUG-012 / PERF-001)
    const staleInBase = isolatedDbName
      ? { workspacesRemoved: 0, usersRemoved: 0 }
      : await cleanupStaleSearchBenchWorkspaces(db);
    const staleCleaned = {
      databasesDropped: staleDatabasesDropped,
      workspacesRemoved: staleInBase.workspacesRemoved,
      usersRemoved: staleInBase.usersRemoved,
    };
    if (
      staleCleaned.databasesDropped > 0 ||
      staleCleaned.workspacesRemoved > 0 ||
      staleCleaned.usersRemoved > 0
    ) {
      log(
        `Cleaned ${staleCleaned.databasesDropped} stale DB(s), ${staleCleaned.workspacesRemoved} stale ${BENCH_SEARCH_WORKSPACE_PREFIX}* workspace(s), and ${staleCleaned.usersRemoved} benchmark user(s).`,
      );
    }
    if (!isolatedDbName) {
      const orphanSweep = await cleanupOrphanPropertyExpressionIndexes(db);
      if (orphanSweep.dropped.length > 0) {
        log(
          `Swept ${orphanSweep.dropped.length} orphan idx_block_prop_* expression index(es) prior to seeding.`,
        );
      }
    } else {
      log(`Using isolated ephemeral PostgreSQL database "${isolatedDbName}".`);
    }

    // 2. Gather hardware & Postgres environment spec
    const pgMeta = await sql<{
      version: string;
      shared_buffers: string;
      work_mem: string;
      maintenance_work_mem: string;
      effective_cache_size: string;
      max_parallel_workers_per_gather: string;
    }>`
      SELECT
        version() AS version,
        current_setting('shared_buffers') AS shared_buffers,
        current_setting('work_mem') AS work_mem,
        current_setting('maintenance_work_mem') AS maintenance_work_mem,
        current_setting('effective_cache_size') AS effective_cache_size,
        current_setting('max_parallel_workers_per_gather') AS max_parallel_workers_per_gather
    `.execute(db);
    const pgRow = pgMeta.rows[0];
    const cpus = os.cpus();

    const hardware = {
      cpuModel: cpus[0]?.model?.trim() ?? 'unknown',
      cpuCores: cpus.length,
      totalRamGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      nodeVersion: process.version,
      postgresVersion: pgRow?.version ?? 'unknown',
      postgresSettings: {
        shared_buffers: pgRow?.shared_buffers ?? 'unknown',
        work_mem: pgRow?.work_mem ?? 'unknown',
        maintenance_work_mem: pgRow?.maintenance_work_mem ?? 'unknown',
        effective_cache_size: pgRow?.effective_cache_size ?? 'unknown',
        max_parallel_workers_per_gather: pgRow?.max_parallel_workers_per_gather ?? 'unknown',
      },
    };

    // 3. Target corpus dimensions
    const goldenSpecs = buildGoldenCorpusSpecs();
    const goldenPageSpecs = goldenSpecs.filter((d) => d.type === 'page');
    const goldenRowSpecs = goldenSpecs.filter((d) => d.type === 'row');

    const targetPages = Math.max(goldenPageSpecs.length + 50, Math.round(FULL_PAGE_COUNT * scale));
    const targetDbRows = Math.max(
      goldenRowSpecs.length + 50,
      Math.round(FULL_DB_ROW_COUNT * scale),
    );
    const bgPageCount = targetPages - goldenPageSpecs.length;
    const bgDbRowCount = targetDbRows - goldenRowSpecs.length;
    const targetProjections =
      targetPages * PROJECTIONS_PER_PAGE + targetDbRows * PROJECTIONS_PER_DB_ROW;

    log(
      `=== P-M18-02 Search Benchmark (scale=${scale}: ${targetPages.toLocaleString()} pages + ${targetDbRows.toLocaleString()} DB rows = ${targetProjections.toLocaleString()} block_projection rows) ===`,
    );

    const tSeedStart = performance.now();

    // 4. Create workspace, actors, teamspaces, collections & property definitions
    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: runSlug,
        name: `MS-18 1M Search Benchmark (${scale}x)`,
      })
      .execute();

    const userIds = {
      alice: createUuidV7(),
      bob: createUuidV7(),
      carol: createUuidV7(),
      dave: createUuidV7(),
    };
    createdUserIds.push(userIds.alice, userIds.bob, userIds.carol, userIds.dave);
    const emailTag = workspaceId.slice(-8);

    await db
      .insertInto('user')
      .values([
        {
          id: userIds.alice,
          email: `${BENCH_SEARCH_USER_EMAIL_PREFIX}alice-${emailTag}@yesson.bench`,
          email_verified: true,
          name: 'Alice Owner',
        },
        {
          id: userIds.bob,
          email: `${BENCH_SEARCH_USER_EMAIL_PREFIX}bob-${emailTag}@yesson.bench`,
          email_verified: true,
          name: 'Bob Member',
        },
        {
          id: userIds.carol,
          email: `${BENCH_SEARCH_USER_EMAIL_PREFIX}carol-${emailTag}@yesson.bench`,
          email_verified: true,
          name: 'Carol Ops',
        },
        {
          id: userIds.dave,
          email: `${BENCH_SEARCH_USER_EMAIL_PREFIX}dave-${emailTag}@yesson.bench`,
          email_verified: true,
          name: 'Dave Guest',
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: userIds.alice,
          role: 'workspace_owner',
          status: 'active',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: userIds.bob,
          role: 'member',
          status: 'active',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: userIds.carol,
          role: 'member',
          status: 'active',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: userIds.dave,
          role: 'guest',
          status: 'active',
        },
      ])
      .execute();

    const teamspaceIds = {
      eng: createUuidV7(),
      prod: createUuidV7(),
      ops: createUuidV7(),
      exec: createUuidV7(),
    };

    await db
      .insertInto('teamspace')
      .values([
        {
          id: teamspaceIds.eng,
          workspace_id: workspaceId,
          name: 'Engineering',
          icon: 'code',
          description: 'Open engineering teamspace',
          visibility: 'open',
          is_default: true,
        },
        {
          id: teamspaceIds.prod,
          workspace_id: workspaceId,
          name: 'Product',
          icon: 'compass',
          description: 'Open product & internationalization teamspace',
          visibility: 'open',
          is_default: true,
        },
        {
          id: teamspaceIds.ops,
          workspace_id: workspaceId,
          name: 'Operations',
          icon: 'shield',
          description: 'Closed security operations teamspace',
          visibility: 'closed',
          is_default: false,
        },
        {
          id: teamspaceIds.exec,
          workspace_id: workspaceId,
          name: 'Executive',
          icon: 'lock',
          description: 'Private executive M&A teamspace',
          visibility: 'private',
          is_default: false,
        },
      ])
      .execute();

    await db
      .insertInto('teamspace_member')
      .values([
        // Open teamspaces: alice, bob, carol
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.eng,
          user_id: userIds.alice,
          role: 'owner',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.eng,
          user_id: userIds.bob,
          role: 'member',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.eng,
          user_id: userIds.carol,
          role: 'member',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.prod,
          user_id: userIds.alice,
          role: 'owner',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.prod,
          user_id: userIds.bob,
          role: 'member',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.prod,
          user_id: userIds.carol,
          role: 'member',
        },
        // Closed Operations: alice + carol ONLY (NOT bob)
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.ops,
          user_id: userIds.alice,
          role: 'owner',
        },
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.ops,
          user_id: userIds.carol,
          role: 'member',
        },
        // Private Executive: alice ONLY (NOT bob, NOT carol)
        {
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.exec,
          user_id: userIds.alice,
          role: 'owner',
        },
      ])
      .execute();

    // Create 3 database container blocks + collections + shared property_defs (without creating
    // per-property expression indexes that aren't needed by search GIN `@>` queries).
    const collectionBlocks = {
      eng_issues: createUuidV7(),
      prod_roadmap: createUuidV7(),
      exec_deals: createUuidV7(),
    };
    const collectionIds = {
      eng_issues: createUuidV7(),
      prod_roadmap: createUuidV7(),
      exec_deals: createUuidV7(),
    };

    await db
      .insertInto('block')
      .values([
        {
          id: collectionBlocks.eng_issues,
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.eng,
          parent_id: null,
          type: 'database',
          title: 'Engineering Issues Tracker',
          sort_key: '000001',
          created_by: userIds.alice,
        },
        {
          id: collectionBlocks.prod_roadmap,
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.prod,
          parent_id: null,
          type: 'database',
          title: 'Product Roadmap Database',
          sort_key: '000002',
          created_by: userIds.carol,
        },
        {
          id: collectionBlocks.exec_deals,
          workspace_id: workspaceId,
          teamspace_id: teamspaceIds.exec,
          parent_id: null,
          type: 'database',
          title: 'Executive Deal Pipeline',
          sort_key: '000003',
          created_by: userIds.alice,
        },
      ])
      .execute();

    await db
      .insertInto('collection')
      .values([
        {
          id: collectionIds.eng_issues,
          workspace_id: workspaceId,
          block_id: collectionBlocks.eng_issues,
          title: 'Engineering Issues Tracker',
          created_by: userIds.alice,
        },
        {
          id: collectionIds.prod_roadmap,
          workspace_id: workspaceId,
          block_id: collectionBlocks.prod_roadmap,
          title: 'Product Roadmap Database',
          created_by: userIds.carol,
        },
        {
          id: collectionIds.exec_deals,
          workspace_id: workspaceId,
          block_id: collectionBlocks.exec_deals,
          title: 'Executive Deal Pipeline',
          created_by: userIds.alice,
        },
      ])
      .execute();

    const statusPropId = createUuidV7();
    const priorityPropId = createUuidV7();
    const tagsPropId = createUuidV7();

    await db
      .insertInto('property_def')
      .values([
        {
          id: statusPropId,
          workspace_id: workspaceId,
          collection_id: collectionIds.eng_issues,
          name: 'Status',
          type: 'status',
          config: {
            options: [
              { id: 'opt_todo', name: 'To Do', color: 'gray' },
              { id: 'opt_in_progress', name: 'In Progress', color: 'blue' },
              { id: 'opt_done', name: 'Done', color: 'green' },
            ],
          },
          sort_key: 'a0',
          is_primary: false,
          is_visible: true,
        },
        {
          id: priorityPropId,
          workspace_id: workspaceId,
          collection_id: collectionIds.eng_issues,
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: 'opt_p0', name: 'P0', color: 'red' },
              { id: 'opt_p1', name: 'P1', color: 'orange' },
              { id: 'opt_p2', name: 'P2', color: 'yellow' },
              { id: 'opt_p3', name: 'P3', color: 'gray' },
            ],
          },
          sort_key: 'a1',
          is_primary: false,
          is_visible: true,
        },
        {
          id: tagsPropId,
          workspace_id: workspaceId,
          collection_id: collectionIds.eng_issues,
          name: 'Tags',
          type: 'multi_select',
          config: {
            options: [
              { id: 'postgres', name: 'postgres', color: 'blue' },
              { id: 'security', name: 'security', color: 'red' },
              { id: 'search', name: 'search', color: 'purple' },
              { id: 'offline', name: 'offline', color: 'green' },
              { id: 'mobile', name: 'mobile', color: 'pink' },
              { id: 'infra', name: 'infra', color: 'gray' },
              { id: 'compliance', name: 'compliance', color: 'yellow' },
              { id: 'performance', name: 'performance', color: 'orange' },
            ],
          },
          sort_key: 'a2',
          is_primary: false,
          is_visible: true,
        },
      ])
      .execute();

    // 5. Seed planted Golden Corpus documents & permission rules
    const docIdByKey = new Map<string, string>();
    for (const spec of goldenSpecs) {
      docIdByKey.set(spec.key, createUuidV7());
    }

    const goldenBlockValues: Array<{
      id: string;
      workspace_id: string;
      teamspace_id: string | null;
      parent_id: string | null;
      type: string;
      title: string;
      properties: Record<string, unknown>;
      sort_key: string;
      restrict_access: boolean;
      created_by: string;
      created_at: Date;
      updated_at: Date;
    }> = [];

    const goldenProjectionValues: Array<{
      workspace_id: string;
      page_block_id: string;
      block_uuid: string;
      block_type: string;
      position: number;
      plain_text: string;
      updated_at: Date;
    }> = [];

    const permRuleValues: Array<{
      id: string;
      workspace_id: string;
      block_id: string;
      subject_type: 'user' | 'guest';
      subject_id: string;
      level: 'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view';
      created_by: string;
    }> = [];

    for (let i = 0; i < goldenSpecs.length; i += 1) {
      const spec = goldenSpecs[i]!;
      const id = docIdByKey.get(spec.key)!;
      const parentId = spec.parentKey
        ? docIdByKey.get(spec.parentKey)!
        : spec.collectionKey
          ? collectionBlocks[spec.collectionKey]
          : null;
      const tsId = spec.teamspace ? teamspaceIds[spec.teamspace] : null;
      const props: Record<string, unknown> = {};
      if (spec.tags && spec.tags.length > 0) {
        props['tags'] = spec.tags;
        props[tagsPropId] = spec.tags;
      }
      if (spec.statusOpt) {
        props[statusPropId] = spec.statusOpt;
      }
      if (spec.priorityOpt) {
        props[priorityPropId] = spec.priorityOpt;
      }

      const createdAt = new Date(spec.createdAt);
      const updatedAt = new Date(spec.updatedAt);

      goldenBlockValues.push({
        id,
        workspace_id: workspaceId,
        teamspace_id: tsId,
        parent_id: parentId,
        type: spec.type,
        title: spec.title,
        properties: props,
        sort_key: `g${String(i).padStart(5, '0')}`,
        restrict_access: Boolean(spec.restrictAccess),
        created_by: userIds[spec.author],
        created_at: createdAt,
        updated_at: updatedAt,
      });

      if (spec.type === 'page') {
        // Position 0: title projection
        goldenProjectionValues.push({
          workspace_id: workspaceId,
          page_block_id: id,
          block_uuid: id,
          block_type: 'page',
          position: 0,
          plain_text: spec.title,
          updated_at: updatedAt,
        });
        // Positions 1..7: body projections (exactly 8 projections per page)
        for (let pos = 1; pos < PROJECTIONS_PER_PAGE; pos += 1) {
          const text =
            spec.bodyBlocks[pos - 1] ??
            `Reference section ${pos} for ${spec.title} maintaining workspace governance metadata.`;
          goldenProjectionValues.push({
            workspace_id: workspaceId,
            page_block_id: id,
            block_uuid: createUuidV7(),
            block_type: pos === 1 ? 'heading_2' : 'paragraph',
            position: pos,
            plain_text: text,
            updated_at: updatedAt,
          });
        }
      } else {
        // DB row: 1 projection (position 1)
        goldenProjectionValues.push({
          workspace_id: workspaceId,
          page_block_id: id,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 1,
          plain_text: spec.bodyBlocks[0] ?? spec.title,
          updated_at: updatedAt,
        });
      }

      if (spec.explicitAccess) {
        for (const grant of spec.explicitAccess) {
          permRuleValues.push({
            id: createUuidV7(),
            workspace_id: workspaceId,
            block_id: id,
            subject_type: grant.actor === 'dave' ? 'guest' : 'user',
            subject_id: userIds[grant.actor],
            level: grant.level as
              'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view',
            created_by: userIds.alice,
          });
        }
      }
    }

    await db.insertInto('block').values(goldenBlockValues).execute();
    await db.insertInto('block_projection').values(goldenProjectionValues).execute();
    if (permRuleValues.length > 0) {
      await db.insertInto('permission_rule').values(permRuleValues).execute();
    }

    // Track all golden forbidden IDs for Bob (private teamspace, closed teamspace, restricted subtree)
    const bobForbiddenGoldenIds = new Set<string>();
    for (const spec of goldenSpecs) {
      if (
        spec.teamspace === 'exec' ||
        spec.teamspace === 'ops' ||
        spec.restrictAccess ||
        spec.parentKey === 'restricted_vault_root' ||
        spec.parentKey === 'guest_shared_parent_secret' ||
        spec.parentKey === 'guest_shared_root'
      ) {
        bobForbiddenGoldenIds.add(docIdByKey.get(spec.key)!);
      }
    }

    const restrictedVaultRootId = docIdByKey.get('restricted_vault_root')!;
    const guestAllowedIds = new Set<string>([
      docIdByKey.get('guest_shared_root')!,
      docIdByKey.get('guest_shared_child')!,
    ]);

    // 6. Bulk-seed background pages (with 3-level nested hierarchy & multi-teamspace + restricted ACL)
    const PAGE_BATCH_SIZE = 20_000;
    const rootPoolCount = Math.min(1_000, Math.max(20, Math.floor(bgPageCount * 0.05)));
    const midPoolEnd = Math.min(
      rootPoolCount + 9_000,
      Math.max(rootPoolCount + 20, Math.floor(bgPageCount * 0.2)),
    );

    log(`Seeding ${bgPageCount.toLocaleString()} background pages in batches...`);
    for (let start = 1; start <= bgPageCount; start += PAGE_BATCH_SIZE) {
      const end = Math.min(bgPageCount, start + PAGE_BATCH_SIZE - 1);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block (
            id, workspace_id, teamspace_id, parent_id, type, title,
            properties, sort_key, restrict_access, created_by, created_at, updated_at
          )
          SELECT
            (lpad(to_hex(1743000000000::bigint + g), 12, '0') || ${pageMid}::text || lpad(to_hex(g), 12, '0'))::uuid AS id,
            ${workspaceId}::uuid AS workspace_id,
            CASE
              WHEN (g % 20) = 0 THEN ${teamspaceIds.exec}::uuid
              WHEN (g % 20) IN (1, 2) THEN ${teamspaceIds.ops}::uuid
              WHEN (g % 2) = 0 THEN ${teamspaceIds.eng}::uuid
              ELSE ${teamspaceIds.prod}::uuid
            END AS teamspace_id,
            CASE
              WHEN (g % 20) = 19 THEN ${restrictedVaultRootId}::uuid
              WHEN g <= ${rootPoolCount} THEN NULL::uuid
              WHEN g <= ${midPoolEnd} THEN
                (lpad(to_hex(1743000000000::bigint + (1 + ((g - 1) % ${rootPoolCount}))), 12, '0') || ${pageMid}::text || lpad(to_hex(1 + ((g - 1) % ${rootPoolCount})), 12, '0'))::uuid
              ELSE
                (lpad(to_hex(1743000000000::bigint + (${rootPoolCount} + 1 + ((g - 1) % ${Math.max(1, midPoolEnd - rootPoolCount)}))), 12, '0') || ${pageMid}::text || lpad(to_hex(${rootPoolCount} + 1 + ((g - 1) % ${Math.max(1, midPoolEnd - rootPoolCount)})), 12, '0'))::uuid
            END AS parent_id,
            'page' AS type,
            (ARRAY[
              'Platform', 'Pipeline', 'Gateway', 'Cluster', 'Storage', 'Workspace',
              'Release', 'Incident', 'Service', 'Module', 'Client', 'Server',
              'Workflow', 'Metrics', 'Catalog', 'Archive', 'Network', 'Runtime',
              'Toolkit', 'Schedule'
            ])[1 + (g % 20)]
            || ' ' ||
            (ARRAY[
              'Operations', 'Runbook', 'Summary', 'Checklist', 'Review', 'Handbook',
              'Notes', 'Overview', 'Report', 'Guide', 'Playbook', 'Brief',
              'Tracker', 'Ledger', 'Manual', 'Journal'
            ])[1 + ((g * 7) % 16)]
            || ' #' || g AS title,
            jsonb_build_object(
              'tags',
              jsonb_build_array(
                (ARRAY['infra', 'mobile', 'search', 'offline', 'performance'])[1 + (g % 5)]
              )
            ) AS properties,
            'p' || lpad(g::text, 7, '0') AS sort_key,
            false AS restrict_access,
            (ARRAY[${userIds.alice}::uuid, ${userIds.bob}::uuid, ${userIds.carol}::uuid])[1 + (g % 3)] AS created_by,
            TIMESTAMPTZ '2024-01-01T00:00:00Z' + ((g % 900) || ' days')::interval + ((g % 86400) || ' seconds')::interval AS created_at,
            TIMESTAMPTZ '2024-06-01T00:00:00Z' + ((g % 700) || ' days')::interval + ((g % 86400) || ' seconds')::interval AS updated_at
          FROM generate_series(${start}::int, ${end}::int) AS g
        `.execute(trx);
      });
    }

    // 7. Bulk-seed background DB rows (200,000 at full scale)
    const ROW_BATCH_SIZE = 25_000;
    log(`Seeding ${bgDbRowCount.toLocaleString()} background database rows in batches...`);
    for (let start = 1; start <= bgDbRowCount; start += ROW_BATCH_SIZE) {
      const end = Math.min(bgDbRowCount, start + ROW_BATCH_SIZE - 1);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block (
            id, workspace_id, teamspace_id, parent_id, type, title,
            properties, sort_key, restrict_access, created_by, created_at, updated_at
          )
          SELECT
            (lpad(to_hex(1744000000000::bigint + g), 12, '0') || ${rowMid}::text || lpad(to_hex(g), 12, '0'))::uuid AS id,
            ${workspaceId}::uuid AS workspace_id,
            CASE
              WHEN (g % 25) = 0 THEN ${teamspaceIds.exec}::uuid
              WHEN (g % 2) = 0 THEN ${teamspaceIds.eng}::uuid
              ELSE ${teamspaceIds.prod}::uuid
            END AS teamspace_id,
            CASE
              WHEN (g % 25) = 0 THEN ${collectionBlocks.exec_deals}::uuid
              WHEN (g % 2) = 0 THEN ${collectionBlocks.eng_issues}::uuid
              ELSE ${collectionBlocks.prod_roadmap}::uuid
            END AS parent_id,
            'row' AS type,
            (ARRAY[
              'Ticket', 'Feature', 'Task', 'Backlog', 'Bugfix', 'Enhancement',
              'Refactor', 'Chore', 'Request', 'Deliverable'
            ])[1 + (g % 10)]
            || ' ' ||
            (ARRAY[
              'Sync', 'Editor', 'Table', 'Board', 'Calendar', 'Export',
              'Import', 'Webhook', 'Session', 'Quota', 'Cache', 'Backup'
            ])[1 + ((g * 13) % 12)]
            || ' #' || g AS title,
            jsonb_build_object(
              ${statusPropId}::text, (ARRAY['opt_todo', 'opt_in_progress', 'opt_done'])[1 + (g % 3)],
              ${priorityPropId}::text, (ARRAY['opt_p1', 'opt_p2', 'opt_p3', 'opt_p0'])[1 + (g % 4)],
              ${tagsPropId}::text, jsonb_build_array((ARRAY['infra', 'mobile', 'offline', 'performance', 'search'])[1 + (g % 5)]),
              'tags', jsonb_build_array((ARRAY['infra', 'mobile', 'offline', 'performance', 'search'])[1 + (g % 5)])
            ) AS properties,
            'r' || lpad(g::text, 7, '0') AS sort_key,
            false AS restrict_access,
            (ARRAY[${userIds.alice}::uuid, ${userIds.bob}::uuid, ${userIds.carol}::uuid])[1 + ((g * 5) % 3)] AS created_by,
            TIMESTAMPTZ '2024-02-01T00:00:00Z' + ((g % 850) || ' days')::interval + ((g % 86400) || ' seconds')::interval AS created_at,
            TIMESTAMPTZ '2024-07-01T00:00:00Z' + ((g % 680) || ' days')::interval + ((g % 86400) || ' seconds')::interval AS updated_at
          FROM generate_series(${start}::int, ${end}::int) AS g
        `.execute(trx);
      });
    }

    // 8. Bulk-seed background page projections (8 per background page => ~800,000 rows at full scale)
    const PROJ_PAGE_CHUNK = 6_250; // 6,250 pages * 8 = 50,000 block_projection rows per tx
    log(
      `Seeding ${(bgPageCount * PROJECTIONS_PER_PAGE).toLocaleString()} page block_projection rows...`,
    );
    for (let start = 1; start <= bgPageCount; start += PROJ_PAGE_CHUNK) {
      const end = Math.min(bgPageCount, start + PROJ_PAGE_CHUNK - 1);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block_projection (
            workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at
          )
          SELECT
            ${workspaceId}::uuid AS workspace_id,
            (lpad(to_hex(1743000000000::bigint + g), 12, '0') || ${pageMid}::text || lpad(to_hex(g), 12, '0'))::uuid AS page_block_id,
            CASE
              WHEN pos = 0 THEN
                (lpad(to_hex(1743000000000::bigint + g), 12, '0') || ${pageMid}::text || lpad(to_hex(g), 12, '0'))::uuid
              ELSE
                (lpad(to_hex(1745000000000::bigint + (g::bigint * 8 + pos)), 12, '0') || ${pageProjMid}::text || lpad(to_hex(g::bigint * 8 + pos), 12, '0'))::uuid
            END AS block_uuid,
            CASE
              WHEN pos = 0 THEN 'page'
              WHEN pos = 1 THEN 'heading_2'
              WHEN pos IN (2, 4, 6) THEN 'paragraph'
              ELSE 'bullet_list_item'
            END AS block_type,
            pos AS position,
            CASE
              WHEN pos = 0 THEN
                (ARRAY[
                  'Platform', 'Pipeline', 'Gateway', 'Cluster', 'Storage', 'Workspace',
                  'Release', 'Incident', 'Service', 'Module', 'Client', 'Server',
                  'Workflow', 'Metrics', 'Catalog', 'Archive', 'Network', 'Runtime',
                  'Toolkit', 'Schedule'
                ])[1 + (g % 20)]
                || ' ' ||
                (ARRAY[
                  'Operations', 'Runbook', 'Summary', 'Checklist', 'Review', 'Handbook',
                  'Notes', 'Overview', 'Report', 'Guide', 'Playbook', 'Brief',
                  'Tracker', 'Ledger', 'Manual', 'Journal'
                ])[1 + ((g * 7) % 16)]
                || ' #' || g
              ELSE
                (ARRAY[
                  'Operational telemetry review covering cluster latency budgets and storage health checks',
                  'Weekly deployment verification checklist across regional staging nodes and backup mirrors',
                  'Cross-team collaboration workflow notes for workspace folders templates and sidebar layout',
                  'Database view formatting guidance for table board calendar timeline gallery and feed modes',
                  'Client caching durability summary validating local persistence reconnect sync and asset hashes',
                  'Self-hosted infrastructure configuration reference detailing container profiles reverse proxy and TLS',
                  'Scheduled maintenance window log recording replica lag query throughput and memory headroom',
                  'Enterprise governance status report verifying teamspace membership audit trails and retention policies'
                ])[1 + ((g + pos * 3) % 8)]
                || ' — ' ||
                (ARRAY[
                  'throughput', 'latency', 'replica', 'snapshot', 'webhook', 'dashboard',
                  'template', 'sidebar', 'calendar', 'kanban', 'archive', 'endpoint',
                  'container', 'proxy', 'backup', 'metric', 'alert', 'policy',
                  'worker', 'queue', 'schema', 'folder', 'export', 'import'
                ])[1 + ((g * 11 + pos * 5) % 24)]
                || ' ' ||
                (ARRAY[
                  'verification', 'monitoring', 'scheduling', 'provisioning', 'diagnostics',
                  'formatting', 'routing', 'compaction', 'replication', 'governance',
                  'indexing', 'delivery', 'recovery', 'testing', 'reporting', 'tracking'
                ])[1 + ((g * 17 + pos * 7) % 16)]
                || ' item-' || g || '-' || pos
            END AS plain_text,
            TIMESTAMPTZ '2024-06-01T00:00:00Z' + ((g % 700) || ' days')::interval AS updated_at
          FROM generate_series(${start}::int, ${end}::int) AS g
          CROSS JOIN generate_series(0, ${PROJECTIONS_PER_PAGE - 1}) AS pos
        `.execute(trx);
      });
      sampleRss();
      if (!quiet && bgPageCount >= 20_000 && (end % 25_000 === 0 || end === bgPageCount)) {
        const pct = ((end / bgPageCount) * 100).toFixed(0);
        log(
          `  ...page projections ${pct}% (${(end * PROJECTIONS_PER_PAGE).toLocaleString()} / ${(bgPageCount * PROJECTIONS_PER_PAGE).toLocaleString()}) [${((performance.now() - tSeedStart) / 1000).toFixed(1)}s]`,
        );
      }
    }

    // 9. Bulk-seed background DB row projections (1 per DB row => ~200,000 rows at full scale)
    const PROJ_ROW_CHUNK = 50_000;
    log(`Seeding ${bgDbRowCount.toLocaleString()} DB row block_projection rows...`);
    for (let start = 1; start <= bgDbRowCount; start += PROJ_ROW_CHUNK) {
      const end = Math.min(bgDbRowCount, start + PROJ_ROW_CHUNK - 1);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL synchronous_commit = off`.execute(trx);
        await sql`
          INSERT INTO block_projection (
            workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at
          )
          SELECT
            ${workspaceId}::uuid AS workspace_id,
            (lpad(to_hex(1744000000000::bigint + g), 12, '0') || ${rowMid}::text || lpad(to_hex(g), 12, '0'))::uuid AS page_block_id,
            (lpad(to_hex(1746000000000::bigint + g), 12, '0') || ${rowProjMid}::text || lpad(to_hex(g), 12, '0'))::uuid AS block_uuid,
            'paragraph' AS block_type,
            1 AS position,
            'Database work item #' || g || ' tracking '
              || (ARRAY[
                'table virtualization', 'board swimlane drag', 'calendar timezone offset',
                'timeline zoom bar', 'csv merge mapping', 'webhook retry queue',
                'backup manifest checksum', 'desktop tab restore', 'sidebar resize state',
                'filter group evaluation', 'rollup batch query', 'export mirror swap'
              ])[1 + (g % 12)]
              || ' for ' ||
              (ARRAY['engineering', 'product', 'infrastructure', 'mobile', 'desktop', 'reliability'])[1 + ((g * 3) % 6)]
              || ' release cycle ' || (2024 + (g % 3)) AS plain_text,
            TIMESTAMPTZ '2024-07-01T00:00:00Z' + ((g % 680) || ' days')::interval AS updated_at
          FROM generate_series(${start}::int, ${end}::int) AS g
        `.execute(trx);
      });
      sampleRss();
    }

    const seedSeconds = Number(((performance.now() - tSeedStart) / 1000).toFixed(2));
    log(`Corpus seeded in ${seedSeconds}s. Flushing GIN pending lists & running ANALYZE...`);

    // 10. Flush GIN pending lists & ANALYZE so planner statistics & GIN trees are production-ready
    const tAnalyzeStart = performance.now();
    const ginIndexes = await sql<{ oid: string }>`
      SELECT c.oid::regclass::text AS oid
      FROM pg_index i
      INNER JOIN pg_class c ON c.oid = i.indexrelid
      INNER JOIN pg_class t ON t.oid = i.indrelid
      INNER JOIN pg_am am ON am.oid = c.relam
      WHERE t.relname IN ('block', 'block_projection')
        AND am.amname = 'gin'
    `.execute(db);

    for (const idx of ginIndexes.rows) {
      await sql`SELECT gin_clean_pending_list(${idx.oid}::regclass)`.execute(db);
    }
    await sql`ANALYZE block`.execute(db);
    await sql`ANALYZE block_projection`.execute(db);
    await sql`ANALYZE permission_rule`.execute(db);
    await sql`ANALYZE teamspace`.execute(db);
    const analyzeSeconds = Number(((performance.now() - tAnalyzeStart) / 1000).toFixed(2));

    // Verify exact seeded counts & relation sizes
    const [countsRes, sizesRes] = await Promise.all([
      sql<{ pages: string; db_rows: string; projections: string }>`
        SELECT
          (SELECT count(*) FROM block WHERE workspace_id = ${workspaceId}::uuid AND type = 'page') AS pages,
          (SELECT count(*) FROM block WHERE workspace_id = ${workspaceId}::uuid AND type = 'row') AS db_rows,
          (SELECT count(*) FROM block_projection WHERE workspace_id = ${workspaceId}::uuid) AS projections
      `.execute(db),
      sql<{ block_bytes: string; proj_bytes: string }>`
        SELECT
          pg_total_relation_size('block') AS block_bytes,
          pg_total_relation_size('block_projection') AS proj_bytes
      `.execute(db),
    ]);

    const actualPages = Number(countsRes.rows[0]?.pages ?? 0);
    const actualDbRows = Number(countsRes.rows[0]?.db_rows ?? 0);
    const actualProjections = Number(countsRes.rows[0]?.projections ?? 0);
    const blockTableMb = toMb(Number(sizesRes.rows[0]?.block_bytes ?? 0));
    const blockProjectionTableMb = toMb(Number(sizesRes.rows[0]?.proj_bytes ?? 0));

    log(
      `Ready (analyze=${analyzeSeconds}s): ${actualPages.toLocaleString()} pages, ${actualDbRows.toLocaleString()} DB rows, ${actualProjections.toLocaleString()} block_projection rows (block=${blockTableMb} MiB, block_projection=${blockProjectionTableMb} MiB).`,
    );

    // 11. Materialize 56 Golden Queries with real workspace/actor/teamspace/property IDs
    const goldenQueries = buildGoldenQuerySpecs();
    const resolveActorId = (actor: ActorKey): string | null => {
      if (actor === 'anon') return null;
      return userIds[actor];
    };

    const resolveSearchInput = (spec: GoldenQuerySpec): SearchQueryInput => {
      const { teamspaceKey, authorKey, inPageKey, propertyFilterSpec, ...rest } = spec.input;
      const resolvedPropFilters = propertyFilterSpec?.map((pf) => ({
        property_id:
          pf.property === 'Status'
            ? statusPropId
            : pf.property === 'Priority'
              ? priorityPropId
              : tagsPropId,
        ...(pf.value !== undefined ? { value: pf.value } : {}),
        ...(pf.values !== undefined ? { values: pf.values } : {}),
      }));

      return {
        workspace_id: workspaceId,
        ...rest,
        ...(teamspaceKey ? { teamspace_id: teamspaceIds[teamspaceKey] } : {}),
        ...(authorKey ? { created_by: userIds[authorKey] } : {}),
        ...(inPageKey ? { in_page_id: docIdByKey.get(inPageKey)! } : {}),
        ...(resolvedPropFilters ? { property_filters: resolvedPropFilters } : {}),
      };
    };

    // Capture RSS baseline right before query execution phase
    sampleRss();
    const preQueryRss = process.memoryUsage().rss;
    let queryPhasePeakRss = preQueryRss;
    const sampleQueryRss = () => {
      const cur = process.memoryUsage().rss;
      if (cur > queryPhasePeakRss) queryPhasePeakRss = cur;
      if (cur > peakRss) peakRss = cur;
    };

    // 12. Execute COLD pass (1st execution of every golden query) + evaluate relevance & zero-leak ACLs
    log(`Running COLD pass across ${goldenQueries.length} golden queries...`);
    const coldSamplesAll: number[] = [];
    const coldByCategory = new Map<GoldenQueryCategory, number[]>();
    const warmSamplesAll: number[] = [];
    const warmByCategory = new Map<GoldenQueryCategory, number[]>();
    const irByCategory = new Map<
      GoldenQueryCategory,
      Array<{ mrr: number; ndcg: number; recall: number }>
    >();
    const aclLeaksByCategory = new Map<GoldenQueryCategory, number>();
    const failuresByCategory = new Map<GoldenQueryCategory, number>();
    const assertionFailures: string[] = [];
    let totalAclLeaks = 0;

    const perQueryWarmStats: Array<{
      id: string;
      category: GoldenQueryCategory;
      query: string;
      p95Ms: number;
      usedFuzzyFallback: boolean;
      resultCount: number;
    }> = [];

    const pushMapArr = <K, V>(map: Map<K, V[]>, key: K, val: V) => {
      const arr = map.get(key);
      if (arr) arr.push(val);
      else map.set(key, [val]);
    };

    const recordFailure = (category: GoldenQueryCategory, msg: string) => {
      assertionFailures.push(msg);
      failuresByCategory.set(category, (failuresByCategory.get(category) ?? 0) + 1);
    };

    for (const qSpec of goldenQueries) {
      const searchInput = resolveSearchInput(qSpec);
      const actorId = resolveActorId(qSpec.actor);

      const t0 = performance.now();
      const res = await searchAdapter.search(searchInput, { actorId, enforceAcl: true });
      const elapsed = performance.now() - t0;
      sampleQueryRss();

      coldSamplesAll.push(elapsed);
      pushMapArr(coldByCategory, qSpec.category, elapsed);

      const returnedIds = res.items.map((item) => item.page_id);

      // Zero-leak ACL verification on EVERY query
      let queryLeaks = 0;
      if (qSpec.actor === 'bob') {
        for (const item of res.items) {
          if (
            item.teamspace_id === teamspaceIds.exec ||
            item.teamspace_id === teamspaceIds.ops ||
            item.parent_id === restrictedVaultRootId ||
            bobForbiddenGoldenIds.has(item.page_id)
          ) {
            queryLeaks += 1;
          }
        }
      } else if (qSpec.actor === 'dave') {
        for (const item of res.items) {
          if (!guestAllowedIds.has(item.page_id)) {
            queryLeaks += 1;
          }
          if (
            qSpec.forbiddenBreadcrumbTitle &&
            item.breadcrumb_titles.includes(qSpec.forbiddenBreadcrumbTitle)
          ) {
            queryLeaks += 1;
            recordFailure(
              qSpec.category,
              `${qSpec.id}: guest breadcrumb leaked restricted parent title "${qSpec.forbiddenBreadcrumbTitle}"`,
            );
          }
        }
      } else if (qSpec.actor === 'anon') {
        if (res.items.length > 0) {
          queryLeaks += res.items.length;
        }
      }

      if (qSpec.forbiddenKeys) {
        for (const fKey of qSpec.forbiddenKeys) {
          const fId = docIdByKey.get(fKey)!;
          if (returnedIds.includes(fId)) {
            if (qSpec.category === 'acl_zero_leak') {
              queryLeaks += 1;
            }
            recordFailure(
              qSpec.category,
              `${qSpec.id} (${qSpec.description}): forbidden doc "${fKey}" appeared in results`,
            );
          }
        }
      }

      if (qSpec.expectZeroResults && res.items.length > 0) {
        queryLeaks += res.items.length;
        recordFailure(
          qSpec.category,
          `${qSpec.id} (${qSpec.description}): expected 0 results, got ${res.items.length}`,
        );
      }

      if (queryLeaks > 0) {
        totalAclLeaks += queryLeaks;
        aclLeaksByCategory.set(
          qSpec.category,
          (aclLeaksByCategory.get(qSpec.category) ?? 0) + queryLeaks,
        );
        recordFailure(
          qSpec.category,
          `${qSpec.id}: ACL ZERO-LEAK VIOLATION (${queryLeaks} leaked item(s) for actor=${qSpec.actor})`,
        );
      }

      // Positive control check for dedicated ACL queries (proves the restricted doc actually exists & matches!)
      if (qSpec.authorizedControlActor && qSpec.authorizedControlKeys) {
        const ctrlRes = await searchAdapter.search(searchInput, {
          actorId: resolveActorId(qSpec.authorizedControlActor),
          enforceAcl: true,
        });
        const ctrlIds = new Set(ctrlRes.items.map((it) => it.page_id));
        for (const expectedKey of qSpec.authorizedControlKeys) {
          if (!ctrlIds.has(docIdByKey.get(expectedKey)!)) {
            recordFailure(
              qSpec.category,
              `${qSpec.id}: positive control (${qSpec.authorizedControlActor}) failed to retrieve "${expectedKey}"`,
            );
          }
        }
      }

      // Compute IR metrics on all queries with positive relevance grades
      const gradeEntries = Object.entries(qSpec.expectedGrades);
      if (gradeEntries.length > 0) {
        const gradeMap = new Map<string, number>();
        for (const [k, grade] of gradeEntries) {
          gradeMap.set(docIdByKey.get(k)!, grade);
        }
        const mrr = computeMrrAtK(returnedIds, gradeMap, 10);
        const ndcg = computeNdcgAtK(returnedIds, gradeMap, 10);
        const recall = computeRecallAtK(returnedIds, gradeMap, 20);
        pushMapArr(irByCategory, qSpec.category, { mrr, ndcg, recall });
      }
    }

    // 13. Execute WARM passes (1 warmup + warmRuns measured runs per query)
    log(
      `Running WARM passes (1 warmup + ${warmRuns} measured runs × ${goldenQueries.length} queries)...`,
    );
    for (const qSpec of goldenQueries) {
      const searchInput = resolveSearchInput(qSpec);
      const actorId = resolveActorId(qSpec.actor);

      // 1 warmup call
      await searchAdapter.search(searchInput, { actorId, enforceAcl: true });

      const qSamples: number[] = [];
      let lastFuzzy = false;
      let lastCount = 0;
      for (let r = 0; r < warmRuns; r += 1) {
        const t0 = performance.now();
        const res = await searchAdapter.search(searchInput, { actorId, enforceAcl: true });
        const elapsed = performance.now() - t0;
        sampleQueryRss();
        qSamples.push(elapsed);
        warmSamplesAll.push(elapsed);
        pushMapArr(warmByCategory, qSpec.category, elapsed);
        lastFuzzy = Boolean(res.used_fuzzy_fallback);
        lastCount = res.items.length;
      }

      const sortedQ = [...qSamples].sort((a, b) => a - b);
      perQueryWarmStats.push({
        id: qSpec.id,
        category: qSpec.category,
        query: qSpec.input.query ?? '',
        p95Ms: Number(percentile(sortedQ, 95).toFixed(2)),
        usedFuzzyFallback: lastFuzzy,
        resultCount: lastCount,
      });
    }

    // 14. Keyset cursor pagination sanity check at scale (page 1 -> page 2 zero overlap)
    const cursorPage1 = await searchAdapter.search(
      { workspace_id: workspaceId, query: 'verification', limit: 10, sort: 'relevance' },
      { actorId: userIds.bob, enforceAcl: true },
    );
    let cursorPaginationVerified = false;
    if (cursorPage1.items.length === 10 && cursorPage1.next_cursor) {
      const cursorPage2 = await searchAdapter.search(
        {
          workspace_id: workspaceId,
          query: 'verification',
          limit: 10,
          sort: 'relevance',
          search_cursor: cursorPage1.next_cursor,
        },
        { actorId: userIds.bob, enforceAcl: true },
      );
      const p1Ids = new Set(cursorPage1.items.map((i) => i.page_id));
      const overlap = cursorPage2.items.filter((i) => p1Ids.has(i.page_id)).length;
      cursorPaginationVerified = cursorPage2.items.length > 0 && overlap === 0;
      if (!cursorPaginationVerified) {
        assertionFailures.push(
          `Cursor pagination check failed: page2=${cursorPage2.items.length}, overlap=${overlap}`,
        );
      }
    } else {
      assertionFailures.push(
        `Cursor pagination check failed: page1=${cursorPage1.items.length}, next_cursor=${String(cursorPage1.next_cursor)}`,
      );
    }

    // 15. EXPLAIN (FORMAT JSON) spot checks on live seeded corpus
    log('Running EXPLAIN (FORMAT JSON) index plan spot checks...');
    const explainChecks: ExplainSpotCheck[] = [];
    const ftsPlan = await searchAdapter.explainSearchPlan(
      { workspace_id: workspaceId, query: 'Helios CRDT Compaction Protocol', limit: 20 },
      { actorId: userIds.bob, enforceAcl: true },
      'auto',
    );
    explainChecks.push({
      label: 'Tier-1 GIN FTS + ACL',
      indexesUsed: ftsPlan.indexesUsed,
      seqScanRelations: ftsPlan.seqScanRelations,
      nodeTypes: ftsPlan.nodeTypes,
    });

    const fuzzyPlan = await searchAdapter.explainSearchPlan(
      { workspace_id: workspaceId, query: 'kubernets', fuzzy: true, limit: 20 },
      { actorId: userIds.bob, enforceAcl: true },
      'fuzzy',
    );
    explainChecks.push({
      label: 'Tier-3 pg_trgm Fuzzy + ACL',
      indexesUsed: fuzzyPlan.indexesUsed,
      seqScanRelations: fuzzyPlan.seqScanRelations,
      nodeTypes: fuzzyPlan.nodeTypes,
    });

    const browsePlan = await searchAdapter.explainSearchPlan(
      { workspace_id: workspaceId, query: '', sort: 'edited_desc', limit: 20 },
      { actorId: userIds.bob, enforceAcl: true },
      'auto',
    );
    explainChecks.push({
      label: 'Browse B-Tree Keyset + ACL',
      indexesUsed: browsePlan.indexesUsed,
      seqScanRelations: browsePlan.seqScanRelations,
      nodeTypes: browsePlan.nodeTypes,
    });

    const breadcrumbPlan = await searchAdapter.explainBreadcrumbPlan(workspaceId, [
      docIdByKey.get('doc_exact_crdt_title')!,
      docIdByKey.get('doc_uni_cafe')!,
    ]);
    explainChecks.push({
      label: 'Bounded Ancestor Breadcrumb CTE',
      indexesUsed: breadcrumbPlan.indexesUsed,
      seqScanRelations: breadcrumbPlan.seqScanRelations,
      nodeTypes: breadcrumbPlan.nodeTypes,
    });

    // 16. Incremental Edit-to-Searchable Lag (< 2 s) on top of live corpus
    log(
      'Measuring incremental edit-to-searchable lag (Yjs -> event_outbox -> ProjectionsWorker -> Search)...',
    );
    // Seed projection_cursor to latest outbox seq so incremental edits process ONLY the new edit
    const latestOutbox = await db
      .selectFrom('event_outbox')
      .select(['seq'])
      .where('workspace_id', '=', workspaceId)
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirst();

    await db
      .insertInto('projection_cursor')
      .values({
        worker_name: 'projections',
        workspace_id: workspaceId,
        last_seq: latestOutbox ? latestOutbox.seq : '0',
        updated_at: new Date(),
      })
      .onConflict((oc) =>
        oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
          last_seq: latestOutbox ? latestOutbox.seq : '0',
          updated_at: new Date(),
        }),
      )
      .execute();

    const lagSamplesMs: number[] = [];
    const editTargetPageId = docIdByKey.get('doc_exact_valkey_title')!;
    const LAG_ITERATIONS = 5;

    for (let iter = 1; iter <= LAG_ITERATIONS; iter += 1) {
      const uniqueToken = `zephyrlag${workspaceId.slice(-6)}iter${iter}`;
      const snapshot = encodeParagraphBlocksToYjsSnapshot([
        {
          blockUuid: createUuidV7(),
          text: `Incremental live edit verification token ${uniqueToken} projected into searchable index.`,
        },
      ]);

      const tEditStart = performance.now();
      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto('yjs_doc')
          .values({
            block_id: editTargetPageId,
            workspace_id: workspaceId,
            snapshot,
            state_vector_version: iter,
            updated_at: new Date(),
          })
          .onConflict((oc) =>
            oc.column('block_id').doUpdateSet({
              snapshot,
              state_vector_version: iter,
              updated_at: new Date(),
            }),
          )
          .execute();

        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: workspaceId,
            event_type: 'yjs.stored',
            actor_id: userIds.bob,
            payload: { block_id: editTargetPageId },
          })
          .execute();
      });

      await projectionsWorker.processPendingEvents(workspaceId);

      const foundRes = await searchAdapter.search(
        { workspace_id: workspaceId, query: uniqueToken, limit: 5 },
        { actorId: userIds.bob, enforceAcl: true },
      );
      const lagMs = Number((performance.now() - tEditStart).toFixed(2));
      sampleQueryRss();
      lagSamplesMs.push(lagMs);

      const matched = foundRes.items.some((item) => item.page_id === editTargetPageId);
      if (!matched) {
        assertionFailures.push(
          `Incremental edit-to-searchable lag iteration ${iter} failed: token "${uniqueToken}" not found`,
        );
      }
    }

    const lagSorted = [...lagSamplesMs].sort((a, b) => a - b);
    const incrementalLag: IncrementalLagReport = {
      samplesMs: lagSamplesMs,
      minMs: Number((lagSorted[0] ?? 0).toFixed(2)),
      p50Ms: Number(percentile(lagSorted, 50).toFixed(2)),
      p95Ms: Number(percentile(lagSorted, 95).toFixed(2)),
      maxMs: Number((lagSorted[lagSorted.length - 1] ?? 0).toFixed(2)),
      budgetMs: INCREMENTAL_LAG_BUDGET_MS,
      passed: (lagSorted[lagSorted.length - 1] ?? Infinity) < INCREMENTAL_LAG_BUDGET_MS,
    };

    if (!incrementalLag.passed) {
      assertionFailures.push(
        `Incremental edit-to-searchable max lag ${incrementalLag.maxMs} ms >= ${INCREMENTAL_LAG_BUDGET_MS} ms budget`,
      );
    }

    // 17. Aggregate IR & category reports
    const summarizeIr = (
      entries: readonly { mrr: number; ndcg: number; recall: number }[],
    ): IrMetricsSummary => {
      if (entries.length === 0) {
        return { queryCount: 0, mrrAt10: 0, ndcgAt10: 0, recallAt20: 0 };
      }
      const n = entries.length;
      const mrr = entries.reduce((a, e) => a + e.mrr, 0) / n;
      const ndcg = entries.reduce((a, e) => a + e.ndcg, 0) / n;
      const recall = entries.reduce((a, e) => a + e.recall, 0) / n;
      return {
        queryCount: n,
        mrrAt10: Number(mrr.toFixed(4)),
        ndcgAt10: Number(ndcg.toFixed(4)),
        recallAt20: Number(recall.toFixed(4)),
      };
    };

    const allCategories: GoldenQueryCategory[] = [
      'exact_title',
      'body_phrase',
      'typo_fuzzy',
      'prefix',
      'diacritics_unicode',
      'boolean_negation',
      'facets',
      'acl_zero_leak',
    ];

    const allIrEntries: Array<{ mrr: number; ndcg: number; recall: number }> = [];
    const irSummaryByCategory: Record<string, IrMetricsSummary> = {};
    const categoryReports: CategoryReport[] = [];

    for (const cat of allCategories) {
      const catQueries = goldenQueries.filter((q) => q.category === cat);
      const catIrEntries = irByCategory.get(cat) ?? [];
      for (const e of catIrEntries) allIrEntries.push(e);
      const catIr = catIrEntries.length > 0 ? summarizeIr(catIrEntries) : null;
      if (catIr) {
        irSummaryByCategory[cat] = catIr;
      }
      categoryReports.push({
        category: cat,
        queryCount: catQueries.length,
        coldLatency: summarizeLatencies(coldByCategory.get(cat) ?? []),
        warmLatency: summarizeLatencies(warmByCategory.get(cat) ?? []),
        ir: catIr,
        aclLeaks: aclLeaksByCategory.get(cat) ?? 0,
        assertionFailures: failuresByCategory.get(cat) ?? 0,
      });
    }

    const overallIr = summarizeIr(allIrEntries);
    const slowestWarmQueries = [...perQueryWarmStats].sort((a, b) => b.p95Ms - a.p95Ms).slice(0, 8);

    const passed =
      totalAclLeaks === 0 &&
      incrementalLag.passed &&
      cursorPaginationVerified &&
      assertionFailures.length === 0;

    return {
      scale,
      corpus: {
        pages: actualPages,
        dbRows: actualDbRows,
        blockProjections: actualProjections,
        teamspaces: 4,
        permissionRules: permRuleValues.length,
        seedSeconds,
        analyzeSeconds,
        blockTableMb,
        blockProjectionTableMb,
      },
      hardware,
      latency: {
        cold: summarizeLatencies(coldSamplesAll),
        warm: summarizeLatencies(warmSamplesAll),
        warmRunsPerQuery: warmRuns,
        slowestWarmQueries,
      },
      relevance: {
        overall: overallIr,
        byCategory: irSummaryByCategory,
      },
      categories: categoryReports,
      aclSecurity: {
        totalQueriesChecked: goldenQueries.length,
        dedicatedAclQueries: goldenQueries.filter((q) => q.category === 'acl_zero_leak').length,
        leaksDetected: totalAclLeaks,
        passed: totalAclLeaks === 0,
      },
      memory: {
        startRssMb: toMb(startRss),
        preQueryRssMb: toMb(preQueryRss),
        peakRssMb: toMb(peakRss),
        queryPhaseRssPeakDeltaMb: toMb(Math.max(0, queryPhasePeakRss - preQueryRss)),
        totalRunRssPeakDeltaMb: toMb(Math.max(0, peakRss - startRss)),
      },
      incrementalLag,
      explainSpotChecks: explainChecks,
      staleCleaned,
      isolatedDatabase: isolatedDbName !== null,
      cursorPaginationVerified,
      goldenQueryCount: goldenQueries.length,
      assertionFailures,
      passed,
    };
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanupCurrentRun();
  }
}

// ---------------------------------------------------------------------------
// Human-Readable CLI Report Printer
// ---------------------------------------------------------------------------

function printReport(report: SearchBenchmarkReport, jsonOnly: boolean): void {
  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('\n====================================================================');
  console.log(`  YESSON MS-18 SEARCH BENCHMARK REPORT (scale=${report.scale})`);
  console.log('====================================================================');
  console.log(
    `Hardware : ${report.hardware.cpuModel} (${report.hardware.cpuCores} cores, ${report.hardware.totalRamGb} GB RAM)`,
  );
  console.log(`Runtime  : Node ${report.hardware.nodeVersion} on ${report.hardware.platform}`);
  console.log(`Postgres : ${report.hardware.postgresVersion}`);
  console.log(
    `PG Config: shared_buffers=${report.hardware.postgresSettings['shared_buffers']}, work_mem=${report.hardware.postgresSettings['work_mem']}, maintenance_work_mem=${report.hardware.postgresSettings['maintenance_work_mem']}, effective_cache_size=${report.hardware.postgresSettings['effective_cache_size']}`,
  );
  console.log(
    `Corpus   : ${report.corpus.pages.toLocaleString()} pages + ${report.corpus.dbRows.toLocaleString()} DB rows = ${report.corpus.blockProjections.toLocaleString()} block_projection rows`,
  );
  console.log(
    `Seed/Size: seed=${report.corpus.seedSeconds}s, analyze=${report.corpus.analyzeSeconds}s, block=${report.corpus.blockTableMb} MiB, block_projection=${report.corpus.blockProjectionTableMb} MiB`,
  );

  console.log('\n--- Overall Latency (ms) ---');
  console.table([
    {
      Pass: 'Cold (1st hit)',
      Samples: report.latency.cold.count,
      P50: report.latency.cold.p50Ms,
      P95: report.latency.cold.p95Ms,
      P99: report.latency.cold.p99Ms,
      Mean: report.latency.cold.meanMs,
      Max: report.latency.cold.maxMs,
    },
    {
      Pass: `Warm (${report.latency.warmRunsPerQuery}x/query)`,
      Samples: report.latency.warm.count,
      P50: report.latency.warm.p50Ms,
      P95: report.latency.warm.p95Ms,
      P99: report.latency.warm.p99Ms,
      Mean: report.latency.warm.meanMs,
      Max: report.latency.warm.maxMs,
    },
  ]);

  console.log('--- Per-Category Latency & Relevance ---');
  console.table(
    report.categories.map((c) => ({
      Category: c.category,
      Queries: c.queryCount,
      'Cold P95 (ms)': c.coldLatency.p95Ms,
      'Warm P50 (ms)': c.warmLatency.p50Ms,
      'Warm P95 (ms)': c.warmLatency.p95Ms,
      'MRR@10': c.ir ? c.ir.mrrAt10 : '-',
      'nDCG@10': c.ir ? c.ir.ndcgAt10 : '-',
      'Recall@20': c.ir ? c.ir.recallAt20 : '-',
      'ACL Leaks': c.aclLeaks,
    })),
  );

  console.log('--- Overall Relevance, Security, Memory & Incremental Lag ---');
  console.log(
    `Relevance (${report.relevance.overall.queryCount} IR queries): MRR@10=${report.relevance.overall.mrrAt10}, nDCG@10=${report.relevance.overall.ndcgAt10}, Recall@20=${report.relevance.overall.recallAt20}`,
  );
  const typoIr = report.relevance.byCategory['typo_fuzzy'];
  if (typoIr) {
    console.log(
      `Typo/Fuzzy IR (${typoIr.queryCount} queries): MRR@10=${typoIr.mrrAt10}, nDCG@10=${typoIr.ndcgAt10}, Recall@20=${typoIr.recallAt20}`,
    );
  }
  console.log(
    `ACL Security : ${report.aclSecurity.leaksDetected} leaks across ${report.aclSecurity.totalQueriesChecked} queries (${report.aclSecurity.dedicatedAclQueries} dedicated zero-leak probes) -> ${report.aclSecurity.passed ? 'PASS' : 'FAIL'}`,
  );
  console.log(
    `Memory RSS   : start=${report.memory.startRssMb} MiB, preQuery=${report.memory.preQueryRssMb} MiB, peak=${report.memory.peakRssMb} MiB, queryDelta=${report.memory.queryPhaseRssPeakDeltaMb} MiB`,
  );
  console.log(
    `Edit->Search : P50=${report.incrementalLag.p50Ms} ms, P95=${report.incrementalLag.p95Ms} ms, max=${report.incrementalLag.maxMs} ms (budget < ${report.incrementalLag.budgetMs} ms) -> ${report.incrementalLag.passed ? 'PASS' : 'FAIL'}`,
  );
  console.log(`Cursor Paging: ${report.cursorPaginationVerified ? 'PASS (0 duplicates)' : 'FAIL'}`);

  console.log('\n--- Slowest Warm Queries (Top 8 by P95) ---');
  console.table(report.latency.slowestWarmQueries);

  console.log('--- EXPLAIN (FORMAT JSON) Spot Checks ---');
  console.table(
    report.explainSpotChecks.map((e) => ({
      Workload: e.label,
      Indexes: e.indexesUsed.join(', ') || '(none)',
      SeqScans: e.seqScanRelations.join(', ') || '(none)',
    })),
  );

  if (report.assertionFailures.length > 0) {
    console.error('\nASSERTION FAILURES:');
    for (const f of report.assertionFailures) {
      console.error(` - ${f}`);
    }
  } else {
    console.log(
      `\nBENCHMARK PASS: ${report.goldenQueryCount} golden queries completed cleanly at ${report.corpus.blockProjections.toLocaleString()} projections with 0 ACL leaks and < 2s incremental lag.`,
    );
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('search-1m.ts') || process.argv[1].endsWith('search-1m.js'));

if (isDirectExecution) {
  const cli = parseBenchArgs(process.argv.slice(2));
  runSearchBenchmark({
    scale: cli.scale,
    warmRuns: cli.warmRuns,
    inPlace: cli.inPlace,
    quiet: cli.jsonOnly,
  })
    .then(async (report) => {
      if (cli.jsonOut) {
        await fs.writeFile(cli.jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }
      printReport(report, cli.jsonOnly);
      if (!report.passed) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode === '23505') {
        console.error(
          `FAIL: Unique key collision (SQLSTATE 23505) during bench:search seed. ` +
            `To clear any stale benchmark workspaces manually, run:\n` +
            `  DELETE FROM workspace WHERE slug LIKE '${BENCH_SEARCH_WORKSPACE_PREFIX}%';\n` +
            `  DELETE FROM "user" WHERE email LIKE '${BENCH_SEARCH_USER_EMAIL_PREFIX}%@yesson.bench';`,
        );
      }
      console.error(err);
      process.exitCode = 1;
    });
}
