/**
 * P-M00-03 Spike 2 — PostgreSQL `100k`-Row Database Query Benchmark (Kysely)
 *
 * Seeds 100,000 synthetic database rows with 12 mixed properties in an isolated
 * schema (`bench_m00_03`) inside local Docker PostgreSQL, then benchmarks Kysely
 * dynamic queries (compound AND/OR filter + multi-column sort + pagination + count):
 *   - Phase A: Baseline (composite scope B-Tree + JSONB `jsonb_path_ops` GIN only)
 *   - Phase B: Optimized (typed partial expression indexes + normalized `relation_edge`
 *              + keyset cursor pagination for deep pages)
 *
 * Asserts Phase B P95 < 300 ms across all queries at 100,000 rows, then drops
 * the temporary benchmark schema cleanly.
 *
 * Run: pnpm bench:postgres
 */
import { performance } from 'node:perf_hooks';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';

interface BenchBlockTable {
  id: string;
  workspace_id: string;
  parent_id: string;
  type: string;
  title: string;
  properties: Record<string, unknown>;
  sort_key: string;
  deleted_at: Date | null;
  created_at: Date;
}

interface BenchRelationEdgeTable {
  workspace_id: string;
  source_row_id: string;
  property_id: string;
  target_row_id: string;
}

interface BenchDatabase {
  'bench_m00_03.block': BenchBlockTable;
  'bench_m00_03.relation_edge': BenchRelationEdgeTable;
}

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const DATABASE_ID = '01950000-0000-7000-8000-000000000010';
const ROW_COUNT = 100_000;
const TARGET_REL_COUNT = 500;
const WARMUP_RUNS = 5;
const MEASURED_RUNS = 30;
const P95_BUDGET_MS = 300;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

interface QueryStats {
  p50: number;
  p95: number;
  p99: number;
  mean: number;
  rowCount: number;
  totalCount: number;
}

async function measureQuery(
  fn: () => Promise<{ rows: number; total: number }>,
): Promise<QueryStats> {
  let last = { rows: 0, total: 0 };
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
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
    rowCount: last.rows,
    totalCount: last.total,
  };
}

async function seedDataset(db: Kysely<BenchDatabase>): Promise<{ targetRelId: string }> {
  console.log(
    `Creating isolated schema bench_m00_03 and seeding ${ROW_COUNT.toLocaleString()} rows...`,
  );
  const t0 = performance.now();

  await sql`DROP SCHEMA IF EXISTS bench_m00_03 CASCADE`.execute(db);
  await sql`CREATE SCHEMA bench_m00_03`.execute(db);

  await sql`
    CREATE TABLE bench_m00_03.block (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      parent_id uuid NOT NULL,
      type text NOT NULL,
      title text NOT NULL,
      properties jsonb NOT NULL,
      sort_key text NOT NULL,
      deleted_at timestamptz NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE bench_m00_03.relation_edge (
      workspace_id uuid NOT NULL,
      source_row_id uuid NOT NULL,
      property_id text NOT NULL,
      target_row_id uuid NOT NULL,
      PRIMARY KEY (workspace_id, property_id, source_row_id, target_row_id)
    )
  `.execute(db);

  // Deterministic 500 target relation UUIDs
  const targetRelId = '01950000-0001-7000-8000-000000000042';

  // Seed 100,000 rows with 12 mixed properties using PostgreSQL generate_series
  await sql`
    INSERT INTO bench_m00_03.block (id, workspace_id, parent_id, type, title, properties, sort_key, deleted_at, created_at)
    SELECT
      (
        lpad(to_hex(1740000000000 + g), 12, '0') ||
        '7000' ||
        '8000' ||
        lpad(to_hex(g), 12, '0')
      )::uuid AS id,
      ${WORKSPACE_ID}::uuid AS workspace_id,
      ${DATABASE_ID}::uuid AS parent_id,
      'row' AS type,
      'Task #' || g AS title,
      jsonb_build_object(
        'p_title', 'Task #' || g,
        'p_desc', 'Synthetic benchmark description payload for row ' || g,
        'p_score', ((g * 37) % 1000)::int,
        'p_budget', (1000 + ((g * 7919) % 99000))::int,
        'p_category', (ARRAY['Core','Editor','Database','Sync','API','Infra','Security','Mobile'])[1 + (g % 8)],
        'p_priority', (ARRAY['P0','P1','P2','P3'])[1 + ((g * 7) % 4)],
        'p_tags', jsonb_build_array(
          (ARRAY['backend','frontend','postgres','yjs','crdt','perf','ux','qa','api','mcp','storage','cli'])[1 + (g % 12)],
          (ARRAY['backend','frontend','postgres','yjs','crdt','perf','ux','qa','api','mcp','storage','cli'])[1 + ((g * 5 + 3) % 12)]
        ),
        'p_status', (ARRAY['Backlog','To Do','In Progress','In Review','Blocked','Done'])[1 + ((g * 11) % 6)],
        'p_due_date', to_char(DATE '2025-01-01' + ((g * 13) % 1095), 'YYYY-MM-DD'),
        'p_created_date', to_char(DATE '2024-01-01' + ((g * 17) % 730), 'YYYY-MM-DD'),
        'p_is_blocked', ((g % 9) = 0),
        'p_owner_rel', jsonb_build_array(
          ('01950000-0001-7000-8000-' || lpad(to_hex(1 + (g % ${TARGET_REL_COUNT})), 12, '0'))
        )
      ) AS properties,
      lpad(g::text, 10, '0') AS sort_key,
      NULL AS deleted_at,
      now() - ((g % 365) || ' days')::interval AS created_at
    FROM generate_series(1, ${ROW_COUNT}) AS g
  `.execute(db);

  // Populate normalized relation_edge from seeded rows
  await sql`
    INSERT INTO bench_m00_03.relation_edge (workspace_id, source_row_id, property_id, target_row_id)
    SELECT
      workspace_id,
      id,
      'p_owner_rel',
      (properties->'p_owner_rel'->>0)::uuid
    FROM bench_m00_03.block
  `.execute(db);

  // Baseline indexes (Phase A)
  await sql`
    CREATE INDEX idx_bench_block_scope
    ON bench_m00_03.block (workspace_id, parent_id, deleted_at)
  `.execute(db);

  await sql`
    CREATE INDEX idx_bench_block_props_gin
    ON bench_m00_03.block USING GIN (properties jsonb_path_ops)
  `.execute(db);

  await sql`ANALYZE bench_m00_03.block`.execute(db);
  await sql`ANALYZE bench_m00_03.relation_edge`.execute(db);

  console.log(
    `Seed + baseline indexes ready in ${((performance.now() - t0) / 1000).toFixed(2)}s.\n`,
  );
  return { targetRelId };
}

async function applyOptimizedIndexes(db: Kysely<BenchDatabase>): Promise<void> {
  console.log(
    'Applying Phase B optimized indexes (typed partial expression B-Trees + relation_edge index)...',
  );
  const t0 = performance.now();

  // Typed partial expression indexes for hot sort/range/filter properties
  await sql`
    CREATE INDEX idx_bench_score_due_id
    ON bench_m00_03.block (
      workspace_id,
      parent_id,
      ((properties->>'p_score')::int) DESC,
      (properties->>'p_due_date') ASC,
      id ASC
    )
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX idx_bench_status_priority_blocked
    ON bench_m00_03.block (
      workspace_id,
      parent_id,
      (properties->>'p_status'),
      (properties->>'p_priority'),
      ((properties->>'p_is_blocked')::boolean)
    )
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX idx_bench_budget_due
    ON bench_m00_03.block (
      workspace_id,
      parent_id,
      ((properties->>'p_budget')::int) DESC,
      (properties->>'p_due_date') ASC,
      id ASC
    )
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX idx_bench_status_score_id
    ON bench_m00_03.block (
      workspace_id,
      parent_id,
      (properties->>'p_status'),
      ((properties->>'p_score')::int) DESC,
      id ASC
    )
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX idx_bench_rel_target_lookup
    ON bench_m00_03.relation_edge (workspace_id, property_id, target_row_id, source_row_id)
  `.execute(db);

  await sql`ANALYZE bench_m00_03.block`.execute(db);
  await sql`ANALYZE bench_m00_03.relation_edge`.execute(db);
  console.log(`Optimized indexes built in ${((performance.now() - t0) / 1000).toFixed(2)}s.\n`);
}

async function runSuite(
  db: Kysely<BenchDatabase>,
  targetRelId: string,
  phase: 'A_BASELINE' | 'B_OPTIMIZED',
) {
  // Q1: Compound AND/OR filter + multi-column sort (score DESC, due_date ASC, id ASC) + pagination + count
  const q1 = await measureQuery(async () => {
    const baseFilter = () =>
      db
        .selectFrom('bench_m00_03.block')
        .where('workspace_id', '=', WORKSPACE_ID)
        .where('parent_id', '=', DATABASE_ID)
        .where('deleted_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb.and([
              eb(sql<string>`properties->>'p_status'`, '=', 'In Progress'),
              eb(sql<string>`properties->>'p_priority'`, 'in', ['P0', 'P1']),
              eb(sql<boolean>`(properties->>'p_is_blocked')::boolean`, '=', false),
            ]),
            eb.and([
              eb(sql<number>`(properties->>'p_budget')::int`, '>=', 85000),
              eb(sql<string>`properties->>'p_due_date'`, '>=', '2026-09-01'),
            ]),
          ]),
        );

    const [rows, countRow] = await Promise.all([
      baseFilter()
        .select(['id', 'title', 'properties'])
        .orderBy(sql`(properties->>'p_score')::int`, 'desc')
        .orderBy(sql`properties->>'p_due_date'`, 'asc')
        .orderBy('id', 'asc')
        .limit(50)
        .offset(0)
        .execute(),
      baseFilter()
        .select(sql<number>`count(*)::int`.as('cnt'))
        .executeTakeFirstOrThrow(),
    ]);

    return { rows: rows.length, total: countRow.cnt };
  });

  // Q2: Multi-select containment + numeric range + sort (budget DESC, id ASC) + pagination + count
  const q2 = await measureQuery(async () => {
    const baseFilter = () =>
      db
        .selectFrom('bench_m00_03.block')
        .where('workspace_id', '=', WORKSPACE_ID)
        .where('parent_id', '=', DATABASE_ID)
        .where('deleted_at', 'is', null)
        .where(sql<boolean>`properties @> '{"p_tags":["backend"]}'::jsonb`)
        .where(sql<number>`(properties->>'p_score')::int`, '>=', 500)
        .where(sql<number>`(properties->>'p_score')::int`, '<=', 900);

    const [rows, countRow] = await Promise.all([
      baseFilter()
        .select(['id', 'title', 'properties'])
        .orderBy(sql`(properties->>'p_budget')::int`, 'desc')
        .orderBy('id', 'asc')
        .limit(50)
        .offset(100)
        .execute(),
      baseFilter()
        .select(sql<number>`count(*)::int`.as('cnt'))
        .executeTakeFirstOrThrow(),
    ]);

    return { rows: rows.length, total: countRow.cnt };
  });

  // Q3: Relation filter + status exclusion + date sort + pagination + count
  const q3 = await measureQuery(async () => {
    const baseFilter = () => {
      const q = db
        .selectFrom('bench_m00_03.block as b')
        .where('b.workspace_id', '=', WORKSPACE_ID)
        .where('b.parent_id', '=', DATABASE_ID)
        .where('b.deleted_at', 'is', null)
        .where(sql<string>`b.properties->>'p_status'`, '<>', 'Done');

      if (phase === 'A_BASELINE') {
        const jsonNeedle = JSON.stringify({ p_owner_rel: [targetRelId] });
        return q.where(sql<boolean>`b.properties @> ${jsonNeedle}::jsonb`);
      }

      return q.where((eb) =>
        eb.exists(
          eb
            .selectFrom('bench_m00_03.relation_edge as re')
            .select(sql.lit(1).as('one'))
            .where('re.workspace_id', '=', WORKSPACE_ID)
            .where('re.property_id', '=', 'p_owner_rel')
            .where('re.target_row_id', '=', targetRelId)
            .whereRef('re.source_row_id', '=', 'b.id'),
        ),
      );
    };

    const [rows, countRow] = await Promise.all([
      baseFilter()
        .select(['b.id', 'b.title', 'b.properties'])
        .orderBy(sql`b.properties->>'p_due_date'`, 'asc')
        .orderBy('b.id', 'asc')
        .limit(50)
        .offset(0)
        .execute(),
      baseFilter()
        .select(sql<number>`count(*)::int`.as('cnt'))
        .executeTakeFirstOrThrow(),
    ]);

    return { rows: rows.length, total: countRow.cnt };
  });

  // Q4: Deep pagination (Phase A = OFFSET 10,000; Phase B = keyset cursor at same depth)
  const q4 = await measureQuery(async () => {
    const base = db
      .selectFrom('bench_m00_03.block')
      .where('workspace_id', '=', WORKSPACE_ID)
      .where('parent_id', '=', DATABASE_ID)
      .where('deleted_at', 'is', null)
      .where(sql<string>`properties->>'p_status'`, '=', 'In Progress');

    if (phase === 'A_BASELINE') {
      const rows = await base
        .select(['id', 'title', 'properties'])
        .orderBy(sql`(properties->>'p_score')::int`, 'desc')
        .orderBy('id', 'asc')
        .limit(50)
        .offset(10_000)
        .execute();
      return { rows: rows.length, total: 16_667 };
    }

    // Keyset cursor pagination equivalent to deep page around score = 400
    const rows = await base
      .select(['id', 'title', 'properties'])
      .where(sql<boolean>`((properties->>'p_score')::int, id) < (400, ${WORKSPACE_ID}::uuid)`)
      .orderBy(sql`(properties->>'p_score')::int`, 'desc')
      .orderBy('id', 'asc')
      .limit(50)
      .execute();
    return { rows: rows.length, total: 16_667 };
  });

  return {
    Q1_compound_and_or_multi_sort_count: q1,
    Q2_multiselect_range_sort_count: q2,
    Q3_relation_status_date_sort_count: q3,
    Q4_deep_pagination: q4,
  };
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: DATABASE_URL, max: 8 });
  const db = new Kysely<BenchDatabase>({
    dialect: new PostgresDialect({ pool }),
  });

  try {
    console.log('=== P-M00-03 Spike 2: PostgreSQL 100k-Row Kysely Benchmark ===\n');
    const { targetRelId } = await seedDataset(db);

    const phaseA = await runSuite(db, targetRelId, 'A_BASELINE');
    await applyOptimizedIndexes(db);
    const phaseB = await runSuite(db, targetRelId, 'B_OPTIMIZED');

    const results = {
      dataset: { rows: ROW_COUNT, propertiesPerRow: 12, targetRelationRows: TARGET_REL_COUNT },
      budgetP95Ms: P95_BUDGET_MS,
      phaseA_baseline_raw_jsonb_gin: phaseA,
      phaseB_optimized_expression_btrees_and_rel_edge: phaseB,
    };

    console.log('--- Spike 2 Results ---');
    console.log(JSON.stringify(results, null, 2));

    const failures: string[] = [];
    for (const [name, stats] of Object.entries(phaseB)) {
      if (stats.p95 >= P95_BUDGET_MS) {
        failures.push(`${name} P95 ${stats.p95} ms >= ${P95_BUDGET_MS} ms budget`);
      }
    }

    if (failures.length > 0) {
      console.error('\nSPIKE 2 FAILED BUDGETS:\n - ' + failures.join('\n - '));
      process.exitCode = 1;
    } else {
      console.log('\nSPIKE 2 PASS: All Phase B queries well under 300 ms P95 at 100,000 rows.');
    }
  } finally {
    await sql`DROP SCHEMA IF EXISTS bench_m00_03 CASCADE`.execute(db);
    await db.destroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
