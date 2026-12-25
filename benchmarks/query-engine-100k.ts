/**
 * P-M03-02 — Production Dynamic Query Engine 100k-Row Benchmark
 *
 * Seeds 100,000 real database rows (+ 500 related project rows & 50,000 relation edges)
 * in an isolated workspace using `DatabasesService`, runs `DatabasesService.queryCollection`
 * across 4 production workloads, and asserts P95 < 300 ms on every workload before
 * cleaning up the temporary workspace & expression indexes.
 *
 * Run: pnpm bench:query
 */
import { performance } from 'node:perf_hooks';
import { createDefaultStatusConfig, createUuidV7 } from '../packages/contracts/dist/index.js';
import { type Kysely, sql } from 'kysely';
import { createDatabase } from '../apps/server/src/db/client.js';
import { runMigrations } from '../apps/server/src/db/migrate.js';
import type { Database } from '../apps/server/src/db/types.js';
import {
  cleanupOrphanPropertyExpressionIndexes,
  dropPropertyExpressionIndexes,
} from '../apps/server/src/modules/databases/indexes.js';
import { DatabasesService } from '../apps/server/src/modules/databases/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const ROW_COUNT = 100_000;
const PROJECT_COUNT = 500;
const WARMUP_RUNS = 3;
const MEASURED_RUNS = 20;
const P95_BUDGET_MS = 300;
export const BENCH_WORKSPACE_SLUG_PREFIX = 'bench-q100k-';

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

/**
 * Derives per-run collision-free UUIDv7 hex segments (`ver=7`, RFC-4122 variants `8`/`9`)
 * from the run's `workspaceId` so repeated or interrupted runs never collide on `block_pkey` (BUG-012).
 */
export function deriveRunSeedHex(workspaceId: string): { projMid: string; taskMid: string } {
  const compact = workspaceId.replace(/-/g, '').toLowerCase();
  const tail = /^[0-9a-f]{32}$/.test(compact) ? compact.slice(-6) : '000000';
  const hi = tail.slice(0, 3);
  const lo = tail.slice(3, 6);
  return {
    projMid: `7${hi}8${lo}`,
    taskMid: `7${hi}9${lo}`,
  };
}

/**
 * Sweeps any leftover `bench-q100k-*` workspaces, rows, relation edges, and per-property
 * expression indexes left behind by previously aborted benchmark runs (BUG-012 / PERF-001).
 */
export async function cleanupStaleBenchWorkspaces(
  db: Kysely<Database>,
): Promise<{ workspacesRemoved: number; indexesDropped: number }> {
  const staleWorkspaces = await db
    .selectFrom('workspace')
    .select(['id'])
    .where('slug', 'like', `${BENCH_WORKSPACE_SLUG_PREFIX}%`)
    .execute();

  if (staleWorkspaces.length === 0) {
    return { workspacesRemoved: 0, indexesDropped: 0 };
  }

  const wsIds = staleWorkspaces.map((w) => w.id);
  const staleProps = await db
    .selectFrom('property_def')
    .select(['id'])
    .where('workspace_id', 'in', wsIds)
    .where('type', 'in', ['number', 'date', 'status'])
    .execute();

  const propIds = staleProps.map((p) => p.id);
  await dropPropertyExpressionIndexes(db, propIds);
  await db.deleteFrom('relation_edge').where('workspace_id', 'in', wsIds).execute();
  await db.deleteFrom('block').where('workspace_id', 'in', wsIds).execute();
  await db.deleteFrom('workspace').where('id', 'in', wsIds).execute();

  return { workspacesRemoved: wsIds.length, indexesDropped: propIds.length };
}

async function measure(
  name: string,
  fn: () => Promise<{ rows: number; total: number | null }>,
): Promise<{
  name: string;
  p50: number;
  p95: number;
  p99: number;
  rows: number;
  total: number | null;
}> {
  let last: { rows: number; total: number | null } = { rows: 0, total: null };
  for (let i = 0; i < WARMUP_RUNS; i += 1) {
    last = await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < MEASURED_RUNS; i += 1) {
    const t0 = performance.now();
    last = await fn();
    samples.push(performance.now() - t0);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    name,
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    rows: last.rows,
    total: last.total,
  };
}

export async function runQueryBenchmark(options?: {
  databaseUrl?: string;
  rowCount?: number;
  projectCount?: number;
  warmupRuns?: number;
  measuredRuns?: number;
}): Promise<{
  seedSeconds: number;
  staleCleaned: { workspacesRemoved: number; indexesDropped: number };
  results: Array<{
    name: string;
    p50: number;
    p95: number;
    p99: number;
    rows: number;
    total: number | null;
  }>;
}> {
  const databaseUrl = options?.databaseUrl ?? DATABASE_URL;
  const rowCount = options?.rowCount ?? ROW_COUNT;
  const projectCount = options?.projectCount ?? PROJECT_COUNT;

  await runMigrations(databaseUrl);
  const db = createDatabase(databaseUrl);
  const service = new DatabasesService(db);
  const workspaceId = createUuidV7();
  const { projMid, taskMid } = deriveRunSeedHex(workspaceId);
  const createdPropIdsToDropIndex: string[] = [];
  let cleanedUp = false;

  const cleanupCurrentWorkspace = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      await dropPropertyExpressionIndexes(db, createdPropIdsToDropIndex);
      await db.deleteFrom('relation_edge').where('workspace_id', '=', workspaceId).execute();
      await db
        .deleteFrom('block')
        .where('workspace_id', '=', workspaceId)
        .where('type', '=', 'row')
        .execute();
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    } finally {
      await db.destroy();
    }
  };

  const onSignal = (signal: NodeJS.Signals) => {
    console.warn(`\nReceived ${signal}; cleaning up benchmark workspace ${workspaceId}...`);
    void cleanupCurrentWorkspace().finally(() => {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    // Pre-clean any stale workspaces/indexes left behind by previously aborted runs (BUG-012)
    const staleCleaned = await cleanupStaleBenchWorkspaces(db);
    if (staleCleaned.workspacesRemoved > 0) {
      console.log(
        `Cleaned ${staleCleaned.workspacesRemoved} stale bench-q100k-* workspace(s) and ${staleCleaned.indexesDropped} expression index(es) from prior aborted run(s).`,
      );
    }
    const orphanSweep = await cleanupOrphanPropertyExpressionIndexes(db);
    if (orphanSweep.dropped.length > 0) {
      console.log(
        `Swept ${orphanSweep.dropped.length} orphan idx_block_prop_* expression index(es) prior to seeding.`,
      );
    }

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `${BENCH_WORKSPACE_SLUG_PREFIX}${workspaceId.slice(-8)}`,
        name: '100k Query Engine Benchmark',
      })
      .execute();

    const statusCfg = createDefaultStatusConfig();
    const statusNotStarted = statusCfg.options[0]!.id;
    const statusInProgress = statusCfg.options[1]!.id;
    const statusDone = statusCfg.options[2]!.id;

    // 1. Create Projects collection
    const projectsCol = await service.createCollection({
      workspace_id: workspaceId,
      title: 'Bench Projects',
      description: '',
      icon_cover: {},
      is_inline: false,
      title_property_name: 'Name',
      properties: [{ name: 'Budget', type: 'number' }],
      default_view_name: 'Table',
      default_view_type: 'table',
    });
    const projectBudgetPropId = projectsCol.properties.find((p) => p.name === 'Budget')!.id;
    createdPropIdsToDropIndex.push(projectBudgetPropId);

    // 2. Create Tasks collection
    const tasksCol = await service.createCollection({
      workspace_id: workspaceId,
      title: 'Bench Tasks 100k',
      description: '',
      icon_cover: {},
      is_inline: false,
      title_property_name: 'Name',
      properties: [
        { name: 'Score', type: 'number' },
        { name: 'Status', type: 'status', config: statusCfg },
        { name: 'Due', type: 'date' },
        {
          name: 'Tags',
          type: 'multi_select',
          config: {
            options: [
              { id: 't_core', name: 'Core', color: 'blue' },
              { id: 't_db', name: 'Database', color: 'green' },
              { id: 't_api', name: 'API', color: 'purple' },
              { id: 't_ui', name: 'UI', color: 'orange' },
            ],
          },
        },
        { name: 'Urgent', type: 'checkbox' },
        {
          name: 'Project',
          type: 'relation',
          config: {
            target_collection_id: projectsCol.id,
            relation_type: 'single_property',
            limit: 1,
          },
        },
      ],
      default_view_name: 'Table',
      default_view_type: 'table',
    });

    const pid = (name: string) => tasksCol.properties.find((p) => p.name === name)!.id;
    const scoreId = pid('Score');
    const statusId = pid('Status');
    const dueId = pid('Due');
    const tagsId = pid('Tags');
    const urgentId = pid('Urgent');
    const projectRelId = pid('Project');
    createdPropIdsToDropIndex.push(scoreId, statusId, dueId);

    // Add a Rollup on Tasks -> Project.Budget (sum)
    await service.addProperty(tasksCol.id, {
      workspace_id: workspaceId,
      name: 'Project Budget',
      type: 'rollup',
      config: {
        relation_property_id: projectRelId,
        rollup_property_id: projectBudgetPropId,
        function: 'sum',
      },
      is_visible: true,
    });

    console.log(`Seeding ${projectCount} projects + ${rowCount.toLocaleString()} task rows...`);
    const tSeed = performance.now();

    // Seed project rows with run-namespaced collision-free UUIDv7 IDs
    await sql`
      INSERT INTO block (id, workspace_id, parent_id, type, title, properties, sort_key)
      SELECT
        (lpad(to_hex(1741000000000 + g), 12, '0') || ${projMid}::text || lpad(to_hex(g), 12, '0'))::uuid,
        ${workspaceId}::uuid,
        ${projectsCol.block_id}::uuid,
        'row',
        'Project #' || g,
        jsonb_build_object(${projectBudgetPropId}::text, (g * 1000)::int),
        'a' || lpad(g::text, 6, '0')
      FROM generate_series(1, ${projectCount}) AS g
    `.execute(db);

    // Seed task rows with run-namespaced collision-free UUIDv7 IDs
    await sql`
      INSERT INTO block (id, workspace_id, parent_id, type, title, properties, sort_key)
      SELECT
        (lpad(to_hex(1742000000000 + g), 12, '0') || ${taskMid}::text || lpad(to_hex(g), 12, '0'))::uuid,
        ${workspaceId}::uuid,
        ${tasksCol.block_id}::uuid,
        'row',
        'Task #' || g,
        jsonb_build_object(
          ${scoreId}::text, ((g * 37) % 1000)::int,
          ${statusId}::text, (ARRAY[${statusNotStarted}::text, ${statusInProgress}::text, ${statusDone}::text])[1 + (g % 3)],
          ${dueId}::text, jsonb_build_object('start', to_char(DATE '2026-01-01' + ((g % 365) || ' days')::interval, 'YYYY-MM-DD')),
          ${tagsId}::text, to_jsonb(ARRAY[(ARRAY['t_core','t_db','t_api','t_ui'])[1 + (g % 4)]]),
          ${urgentId}::text, (g % 5 = 0)
        ),
        'a' || lpad(g::text, 7, '0')
      FROM generate_series(1, ${rowCount}) AS g
    `.execute(db);

    // Seed relation edges (every even task linked to a project)
    await sql`
      INSERT INTO relation_edge (workspace_id, property_id, source_row_id, target_row_id, sort_key)
      SELECT
        ${workspaceId}::uuid,
        ${projectRelId}::uuid,
        (lpad(to_hex(1742000000000 + g), 12, '0') || ${taskMid}::text || lpad(to_hex(g), 12, '0'))::uuid,
        (lpad(to_hex(1741000000000 + (1 + (g % ${projectCount}))), 12, '0') || ${projMid}::text || lpad(to_hex(1 + (g % ${projectCount})), 12, '0'))::uuid,
        'a0'
      FROM generate_series(2, ${rowCount}, 2) AS g
    `.execute(db);

    await sql`ANALYZE block`.execute(db);
    await sql`ANALYZE relation_edge`.execute(db);

    const targetProjectTitle = `Project #${Math.min(43, projectCount)}`;
    const projTarget = await db
      .selectFrom('block')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('parent_id', '=', projectsCol.block_id)
      .where('title', '=', targetProjectTitle)
      .executeTakeFirstOrThrow();
    const relTargetId = projTarget.id;

    const seedSeconds = Number(((performance.now() - tSeed) / 1000).toFixed(2));
    console.log(`Seeded & analyzed in ${seedSeconds.toFixed(2)}s.\n`);

    const runMeasure = async (
      name: string,
      fn: () => Promise<{ rows: number; total: number | null }>,
    ) => {
      if (options?.warmupRuns !== undefined || options?.measuredRuns !== undefined) {
        const warmups = options.warmupRuns ?? WARMUP_RUNS;
        const runs = options.measuredRuns ?? MEASURED_RUNS;
        let last: { rows: number; total: number | null } = { rows: 0, total: null };
        for (let i = 0; i < warmups; i += 1) last = await fn();
        const samples: number[] = [];
        for (let i = 0; i < runs; i += 1) {
          const t0 = performance.now();
          last = await fn();
          samples.push(performance.now() - t0);
        }
        const sorted = [...samples].sort((a, b) => a - b);
        return {
          name,
          p50: Number(percentile(sorted, 50).toFixed(2)),
          p95: Number(percentile(sorted, 95).toFixed(2)),
          p99: Number(percentile(sorted, 99).toFixed(2)),
          rows: last.rows,
          total: last.total,
        };
      }
      return measure(name, fn);
    };

    // Q1: Compound nested AND/OR + multi-sort + count + batched rollups
    const q1 = await runMeasure('Q1: Nested AND/OR + multi-sort + rollups + count', async () => {
      const res = await service.queryCollection(tasksCol.id, {
        workspace_id: workspaceId,
        filter: {
          and: [
            { property_id: statusId, operator: 'equals', value: statusInProgress },
            {
              or: [
                { property_id: scoreId, operator: 'greater_than_or_equal_to', value: 850 },
                {
                  and: [
                    { property_id: tagsId, operator: 'contains', value: 't_db' },
                    { property_id: urgentId, operator: 'equals', value: true },
                  ],
                },
              ],
            },
          ],
        },
        sorts: [
          { property_id: scoreId, direction: 'descending' },
          { property_id: dueId, direction: 'ascending' },
        ],
        page_size: 50,
        include_total: true,
        timezone: 'UTC',
      });
      return { rows: res.results.length, total: res.total };
    });

    // Q2: Relation filter + status exclusion + date sort + batched rollups
    const q2 = await runMeasure(
      'Q2: Relation filter + status != Done + date sort + rollups',
      async () => {
        const res = await service.queryCollection(tasksCol.id, {
          workspace_id: workspaceId,
          filter: {
            and: [
              { property_id: projectRelId, operator: 'contains', value: relTargetId },
              { property_id: statusId, operator: 'status_group_does_not_equal', value: 'complete' },
            ],
          },
          sorts: [{ property_id: dueId, direction: 'ascending' }],
          page_size: 50,
          include_total: true,
          timezone: 'UTC',
        });
        return { rows: res.results.length, total: res.total };
      },
    );

    // Q3: Deep keyset cursor seek on indexed numeric sort (Score DESC)
    let deepCursor: string | null = null;
    const seekSteps = Math.min(20, Math.max(1, Math.floor(rowCount / 200)));
    for (let step = 0; step < seekSteps; step += 1) {
      const page = await service.queryCollection(tasksCol.id, {
        workspace_id: workspaceId,
        sorts: [{ property_id: scoreId, direction: 'descending' }],
        page_size: 100,
        cursor: deepCursor,
        include_total: false,
        timezone: 'UTC',
      });
      deepCursor = page.next_cursor;
      if (!deepCursor) break;
    }

    const q3 = await runMeasure(
      'Q3: Deep keyset cursor pagination (depth 2,000, Score DESC)',
      async () => {
        const res = await service.queryCollection(tasksCol.id, {
          workspace_id: workspaceId,
          sorts: [{ property_id: scoreId, direction: 'descending' }],
          page_size: 50,
          cursor: deepCursor,
          include_total: false,
          timezone: 'UTC',
        });
        return { rows: res.results.length, total: res.total };
      },
    );

    // Q4: Filtered column summary aggregations (sum, avg, median, min, max, percent_checked)
    const q4 = await runMeasure(
      'Q4: Filtered summary aggregations (sum/avg/median/date_range)',
      async () => {
        const res = await service.queryCollection(tasksCol.id, {
          workspace_id: workspaceId,
          filter: {
            and: [
              { property_id: statusId, operator: 'equals', value: statusInProgress },
              { property_id: tagsId, operator: 'contains', value: 't_core' },
            ],
          },
          sorts: [{ property_id: scoreId, direction: 'descending' }],
          aggregations: {
            [scoreId]: 'median',
            [urgentId]: 'percent_checked',
            [dueId]: 'date_range',
          },
          page_size: 50,
          include_total: true,
          timezone: 'UTC',
        });
        return { rows: res.results.length, total: res.total };
      },
    );

    const results = [q1, q2, q3, q4];
    console.table(results);

    const failed = results.filter((r) => r.p95 >= P95_BUDGET_MS);
    if (q2.rows === 0) {
      console.error('FAIL: Q2 relation filter returned 0 rows (expected > 0).');
      process.exitCode = 1;
    } else if (failed.length > 0) {
      console.error(`FAIL: ${failed.length} workloads exceeded ${P95_BUDGET_MS} ms P95 budget.`);
      process.exitCode = 1;
    } else {
      console.log(
        `PASS: All 4 workloads at ${rowCount.toLocaleString()} rows are well under ${P95_BUDGET_MS} ms P95!`,
      );
    }

    return { seedSeconds, staleCleaned, results };
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanupCurrentWorkspace();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('query-engine-100k.ts') ||
    process.argv[1].endsWith('query-engine-100k.js'));

if (isDirectExecution) {
  runQueryBenchmark().catch((err) => {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === '23505') {
      console.error(
        `FAIL: Unique key collision (SQLSTATE 23505) during bench:query seed. ` +
          `To clear any stale benchmark workspaces manually, run:\n` +
          `  DELETE FROM workspace WHERE slug LIKE '${BENCH_WORKSPACE_SLUG_PREFIX}%';`,
      );
    }
    console.error(err);
    process.exit(1);
  });
}
