import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { sql } from 'kysely';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { getPropertyExpressionIndexName } from './modules/databases/indexes.js';
import { DatabasesService } from './modules/databases/service.js';

interface BenchQueryModule {
  BENCH_WORKSPACE_SLUG_PREFIX: string;
  deriveRunSeedHex: (workspaceId: string) => { projMid: string; taskMid: string };
  runQueryBenchmark: (options?: {
    databaseUrl?: string;
    rowCount?: number;
    projectCount?: number;
    warmupRuns?: number;
    measuredRuns?: number;
  }) => Promise<{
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
  }>;
}

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('BUG-012: bench:query recovers cleanly after an aborted run without UUID collisions', () => {
  let benchMod: BenchQueryModule;

  beforeAll(async () => {
    const benchPath = path.resolve(import.meta.dirname, '../../../benchmarks/query-engine-100k.ts');
    benchMod = (await import(pathToFileURL(benchPath).href)) as BenchQueryModule;
  });

  it('derives distinct valid RFC-4122 UUIDv7 namespaces per run', () => {
    const wsA = createUuidV7();
    const wsB = createUuidV7();
    const hexA = benchMod.deriveRunSeedHex(wsA);
    const hexB = benchMod.deriveRunSeedHex(wsB);

    const sampleProjA = `${'019553e5d501'}${hexA.projMid}${'000000000001'}`;
    const formattedA = `${sampleProjA.slice(0, 8)}-${sampleProjA.slice(8, 12)}-${sampleProjA.slice(12, 16)}-${sampleProjA.slice(16, 20)}-${sampleProjA.slice(20)}`;
    expect(isUuidV7(formattedA)).toBe(true);
    expect(hexA.projMid).not.toBe(hexA.taskMid);
    expect(hexA.projMid).not.toBe(hexB.projMid);
  });

  it(
    'cleans stale bench-q100k-* workspaces, rows, and expression indexes left by an aborted run and completes cleanly',
    async () => {
      await runMigrations(DATABASE_URL);
      const db = createDatabase(DATABASE_URL);
      const staleWsId = createUuidV7();
      let staleScorePropId = '';

      try {
        // Simulate an aborted prior bench:query run that left a bench-q100k-* workspace,
        // deterministic rows, and expression indexes behind without running finally cleanup.
        await db
          .insertInto('workspace')
          .values({
            id: staleWsId,
            slug: `${benchMod.BENCH_WORKSPACE_SLUG_PREFIX}aborted-${staleWsId.slice(-6)}`,
            name: 'Aborted Benchmark Run',
          })
          .execute();

        const svc = new DatabasesService(db);
        const col = await svc.createCollection({
          workspace_id: staleWsId,
          title: 'Stale Tasks',
          description: '',
          icon_cover: {},
          is_inline: false,
          title_property_name: 'Name',
          properties: [{ name: 'Score', type: 'number' }],
          default_view_name: 'Table',
          default_view_type: 'table',
        });
        staleScorePropId = col.properties.find((p) => p.name === 'Score')!.id;

        // Insert a legacy deterministic row UUID that used to collide on block_pkey
        await sql`
          INSERT INTO block (id, workspace_id, parent_id, type, title, properties, sort_key)
          VALUES (
            '019553e5-d501-7000-8000-000000000001'::uuid,
            ${staleWsId}::uuid,
            ${col.block_id}::uuid,
            'row',
            'Stale Project #1',
            '{}'::jsonb,
            'a000001'
          )
        `.execute(db);

        // Execute the benchmark (scaled row count for fast deterministic unit/integration CI)
        const outcome = await benchMod.runQueryBenchmark({
          databaseUrl: DATABASE_URL,
          projectCount: 50,
          rowCount: 250,
          warmupRuns: 1,
          measuredRuns: 2,
        });

        expect(outcome.staleCleaned.workspacesRemoved).toBeGreaterThanOrEqual(1);
        expect(outcome.staleCleaned.indexesDropped).toBeGreaterThanOrEqual(1);
        expect(outcome.results).toHaveLength(4);
        expect(outcome.results[1]!.rows).toBeGreaterThan(0);

        // Confirm zero leftover bench-q100k-* workspaces and zero stale expression index
        const remainingWs = await db
          .selectFrom('workspace')
          .select(['id'])
          .where('slug', 'like', `${benchMod.BENCH_WORKSPACE_SLUG_PREFIX}%`)
          .execute();
        expect(remainingWs).toHaveLength(0);

        const staleIdxName = getPropertyExpressionIndexName(staleScorePropId)!;
        const staleIdx = await sql<{ indexname: string }>`
          SELECT indexname FROM pg_indexes
          WHERE schemaname = 'public' AND tablename = 'block' AND indexname = ${staleIdxName}
        `.execute(db);
        expect(staleIdx.rows).toHaveLength(0);
      } finally {
        await db.deleteFrom('workspace').where('id', '=', staleWsId).execute().catch(() => {});
        await db.destroy();
      }
    },
    30_000,
  );
});
