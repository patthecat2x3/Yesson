import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { sql } from 'kysely';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';

const execFileAsync = promisify(execFile);

interface SearchBenchModule {
  BENCH_SEARCH_WORKSPACE_PREFIX: string;
  BENCH_SEARCH_USER_EMAIL_PREFIX: string;
  BENCH_SEARCH_DB_PREFIX: string;
  GOLDEN_QUERY_COUNT: number;
  computeMrrAtK: (
    returnedIds: readonly string[],
    relevanceGrades: ReadonlyMap<string, number>,
    k?: number,
  ) => number;
  computeNdcgAtK: (
    returnedIds: readonly string[],
    relevanceGrades: ReadonlyMap<string, number>,
    k?: number,
  ) => number;
  computeRecallAtK: (
    returnedIds: readonly string[],
    relevanceGrades: ReadonlyMap<string, number>,
    k?: number,
  ) => number;
  deriveSearchBenchSeedHex: (workspaceId: string) => {
    pageMid: string;
    rowMid: string;
    pageProjMid: string;
    rowProjMid: string;
  };
  parseBenchArgs: (argv: readonly string[]) => {
    scale: number;
    warmRuns: number;
    inPlace: boolean;
    jsonOnly: boolean;
    jsonOut: string | null;
  };
  runSearchBenchmark: (options?: {
    databaseUrl?: string;
    scale?: number;
    warmRuns?: number;
    inPlace?: boolean;
    quiet?: boolean;
  }) => Promise<{
    scale: number;
    goldenQueryCount: number;
    passed: boolean;
    cursorPaginationVerified: boolean;
    isolatedDatabase: boolean;
    aclSecurity: { leaksDetected: number; passed: boolean };
    relevance: {
      overall: { queryCount: number; mrrAt10: number; ndcgAt10: number; recallAt20: number };
      byCategory: Record<
        string,
        { queryCount: number; mrrAt10: number; ndcgAt10: number; recallAt20: number }
      >;
    };
    incrementalLag: { maxMs: number; budgetMs: number; passed: boolean };
    staleCleaned: { databasesDropped: number; workspacesRemoved: number; usersRemoved: number };
    assertionFailures: string[];
  }>;
}

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M18-02: 1M-Document Search Benchmark IR Metrics, BUG-012 Recovery & BUG-011 Clean Exit', () => {
  let benchMod: SearchBenchModule;
  const repoRoot = path.resolve(import.meta.dirname, '../../..');

  beforeAll(async () => {
    const benchPath = path.resolve(repoRoot, 'benchmarks/search-1m.ts');
    benchMod = (await import(pathToFileURL(benchPath).href)) as SearchBenchModule;
  });

  it('computes exact MRR@10, graded nDCG@10, and Recall@20 IR metrics', () => {
    const grades = new Map<string, number>([
      ['d1', 3],
      ['d2', 2],
      ['d3', 1],
    ]);

    // Perfect ideal ordering
    expect(benchMod.computeMrrAtK(['d1', 'd2', 'd3', 'd4'], grades, 10)).toBe(1);
    expect(benchMod.computeNdcgAtK(['d1', 'd2', 'd3', 'd4'], grades, 10)).toBeCloseTo(1, 6);
    expect(benchMod.computeRecallAtK(['d1', 'd2', 'd3', 'd4'], grades, 20)).toBe(1);

    // First relevant doc at rank 2, reversed order, missing d3
    expect(benchMod.computeMrrAtK(['noise', 'd2', 'd1'], grades, 10)).toBe(0.5);
    const partialNdcg = benchMod.computeNdcgAtK(['noise', 'd2', 'd1'], grades, 10);
    expect(partialNdcg).toBeGreaterThan(0.5);
    expect(partialNdcg).toBeLessThan(0.85);
    expect(benchMod.computeRecallAtK(['noise', 'd2', 'd1'], grades, 20)).toBeCloseTo(2 / 3, 6);

    // Zero hits
    expect(benchMod.computeMrrAtK(['x', 'y'], grades, 10)).toBe(0);
    expect(benchMod.computeNdcgAtK(['x', 'y'], grades, 10)).toBe(0);
    expect(benchMod.computeRecallAtK(['x', 'y'], grades, 20)).toBe(0);

    // Golden suite exceeds 50-query requirement
    expect(benchMod.GOLDEN_QUERY_COUNT).toBeGreaterThanOrEqual(50);
  });

  it('derives 4 distinct valid RFC-4122 UUIDv7 namespaces per run and validates CLI flags', () => {
    const wsA = createUuidV7();
    const wsB = createUuidV7();
    const hexA = benchMod.deriveSearchBenchSeedHex(wsA);
    const hexB = benchMod.deriveSearchBenchSeedHex(wsB);

    const mids = [hexA.pageMid, hexA.rowMid, hexA.pageProjMid, hexA.rowProjMid];
    expect(new Set(mids).size).toBe(4);
    for (const mid of mids) {
      const raw = `019553e5d501${mid}000000000001`;
      const formatted = `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
      expect(isUuidV7(formatted)).toBe(true);
    }
    expect(hexA.pageMid).not.toBe(hexB.pageMid);

    expect(benchMod.parseBenchArgs([])).toEqual({
      scale: 1,
      warmRuns: 3,
      inPlace: false,
      jsonOnly: false,
      jsonOut: null,
    });
    expect(
      benchMod.parseBenchArgs([
        '--scale',
        'smoke',
        '--warm-runs=2',
        '--in-place',
        '--json',
        '--json-out',
        'out.json',
      ]),
    ).toEqual({
      scale: 0.005,
      warmRuns: 2,
      inPlace: true,
      jsonOnly: true,
      jsonOut: 'out.json',
    });
    expect(() => benchMod.parseBenchArgs(['--scale', '0.0001'])).toThrow(/Invalid --scale/);
    expect(() => benchMod.parseBenchArgs(['--warm-runs', '0'])).toThrow(/Invalid --warm-runs/);
  });

  it('recovers cleanly from a stale aborted bench-search1m-* workspace and passes all 56 golden queries with 0 ACL leaks', async () => {
    await runMigrations(DATABASE_URL);
    const db = createDatabase(DATABASE_URL);
    const staleWsId = createUuidV7();
    const staleUserId = createUuidV7();

    try {
      await db
        .insertInto('workspace')
        .values({
          id: staleWsId,
          slug: `${benchMod.BENCH_SEARCH_WORKSPACE_PREFIX}aborted-${staleWsId.slice(-6)}`,
          name: 'Stale Aborted Search Benchmark',
        })
        .execute();

      await db
        .insertInto('user')
        .values({
          id: staleUserId,
          email: `${benchMod.BENCH_SEARCH_USER_EMAIL_PREFIX}stale-${staleUserId.slice(-6)}@yesson.bench`,
          email_verified: true,
          name: 'Stale Bench User',
        })
        .execute();

      const report = await benchMod.runSearchBenchmark({
        databaseUrl: DATABASE_URL,
        scale: 0.005,
        warmRuns: 1,
        inPlace: true,
        quiet: true,
      });

      expect(report.isolatedDatabase).toBe(false);
      expect(report.staleCleaned.workspacesRemoved).toBeGreaterThanOrEqual(1);
      expect(report.staleCleaned.usersRemoved).toBeGreaterThanOrEqual(1);
      expect(report.assertionFailures).toEqual([]);
      expect(report.passed).toBe(true);
      expect(report.goldenQueryCount).toBeGreaterThanOrEqual(50);
      expect(report.aclSecurity.leaksDetected).toBe(0);
      expect(report.relevance.overall.mrrAt10).toBeGreaterThanOrEqual(0.85);
      expect(report.relevance.overall.ndcgAt10).toBeGreaterThanOrEqual(0.8);
      expect(report.relevance.overall.recallAt20).toBeGreaterThanOrEqual(0.9);
      expect(report.incrementalLag.passed).toBe(true);
      expect(report.incrementalLag.maxMs).toBeLessThan(2000);
      expect(report.cursorPaginationVerified).toBe(true);

      const remainingWs = await db
        .selectFrom('workspace')
        .select(['id'])
        .where('slug', 'like', `${benchMod.BENCH_SEARCH_WORKSPACE_PREFIX}%`)
        .execute();
      expect(remainingWs).toHaveLength(0);

      const remainingUsers = await db
        .selectFrom('user')
        .select(['id'])
        .where('email', 'like', `${benchMod.BENCH_SEARCH_USER_EMAIL_PREFIX}%@yesson.bench`)
        .execute();
      expect(remainingUsers).toHaveLength(0);
    } finally {
      await db
        .deleteFrom('workspace')
        .where('id', '=', staleWsId)
        .execute()
        .catch(() => {});
      await db
        .deleteFrom('user')
        .where('id', '=', staleUserId)
        .execute()
        .catch(() => {});
      await db.destroy();
    }
  }, 60_000);

  it('spawns pnpm bench:search -- --scale smoke and exits 0 cleanly with 0 orphan databases (BUG-011)', async () => {
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'cmd.exe' : 'pnpm';
    const args = isWin
      ? ['/c', 'pnpm', 'bench:search', '--', '--scale', 'smoke', '--warm-runs', '1']
      : ['bench:search', '--', '--scale', 'smoke', '--warm-runs', '1'];

    const { stdout } = await execFileAsync(cmd, args, {
      cwd: repoRoot,
      timeout: 60_000,
      maxBuffer: 10 * 1024 * 1024,
    });

    expect(stdout).toContain('BENCHMARK PASS:');
    expect(stdout).toContain('ACL Security : 0 leaks');

    const db = createDatabase(DATABASE_URL);
    try {
      const staleDbs = await sql<{ datname: string }>`
        SELECT datname FROM pg_database WHERE datname LIKE ${`${benchMod.BENCH_SEARCH_DB_PREFIX}%`}
      `.execute(db);
      expect(staleDbs.rows).toHaveLength(0);
    } finally {
      await db.destroy();
    }
  }, 65_000);
});
