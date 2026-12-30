import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

interface RagBenchModule {
  encodeBenchmarkVector: (text: string, dims?: number) => number[];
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
  runRagBenchmark: (options?: {
    scale?: number;
    warmRuns?: number;
    dims?: number;
    noDocker?: boolean;
    databaseUrl?: string;
    quiet?: boolean;
  }) => Promise<{
    passed: boolean;
    assertionFailures: string[];
    corpus: { ragChunks: number; pages: number };
    latency: {
      warmHybridDirect: { p95Ms: number };
      warmRestRetrieval: { p95Ms: number };
      warmMcpHttpHybrid: { p95Ms: number };
    };
    relevance: {
      semanticNdcgAt10Uplift: number;
      lexicalOverall: { ndcgAt10: number };
      hybridOverall: { ndcgAt10: number };
    };
    tokenCapCompliance: { violations: number; passed: boolean };
    aclSecurity: {
      leaksDetected: number;
      readOnlyOAuthWriteDenied: boolean;
      auditEventsRecorded: number;
      passed: boolean;
    };
  }>;
}

describe('P-M20-03 — 1M-Doc Hybrid RAG & Streamable HTTP MCP Benchmark Suite', () => {
  let benchMod: RagBenchModule;
  const repoRoot = path.resolve(import.meta.dirname, '../../..');

  beforeAll(async () => {
    const benchPath = path.resolve(repoRoot, 'benchmarks/rag-1m.ts');
    benchMod = (await import(pathToFileURL(benchPath).href)) as RagBenchModule;
  }, 60_000);

  it('computes deterministic unit-normalized semantic vectors with strong paraphrase alignment and accurate IR metrics', () => {
    const docVec = benchMod.encodeBenchmarkVector(
      'WAL Archival and Cold Standby Failover Playbook pg_restore checksum RPO zero',
    );
    const queryVec = benchMod.encodeBenchmarkVector(
      'how to survive a catastrophic datacenter outage and bring customer records back online without losing work',
    );
    const unrelatedVec = benchMod.encodeBenchmarkVector(
      'clicking a desktop citation link inside an external app to jump straight to a specific paragraph',
    );

    expect(docVec).toHaveLength(384);
    const dot = (a: readonly number[], b: readonly number[]) =>
      a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);

    const alignedSim = dot(docVec, queryVec);
    const unrelatedSim = dot(docVec, unrelatedVec);
    expect(alignedSim).toBeGreaterThan(0.8);
    expect(unrelatedSim).toBeLessThan(0.2);

    const grades = new Map<string, number>([['p1', 3]]);
    expect(benchMod.computeMrrAtK(['p1', 'p2'], grades, 10)).toBe(1);
    expect(benchMod.computeNdcgAtK(['p1', 'p2'], grades, 10)).toBe(1);
    expect(benchMod.computeRecallAtK(['p2', 'p1'], grades, 20)).toBe(1);
    expect(benchMod.computeNdcgAtK(['p2', 'p3'], grades, 10)).toBe(0);
  });

  it('passes smoke-scale hybrid retrieval P95, semantic nDCG@10 uplift, token caps, and zero-leak ACLs across REST and MCP HTTP', async () => {
    const report = await benchMod.runRagBenchmark({
      scale: 0.002, // 2,000 indexed chunks for fast Vitest CI gate
      warmRuns: 1,
      dims: 64,
      noDocker: true,
      quiet: true,
    });

    expect(report.assertionFailures).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.corpus.ragChunks).toBeGreaterThanOrEqual(2000);
    expect(report.latency.warmHybridDirect.p95Ms).toBeLessThan(250);
    expect(report.latency.warmRestRetrieval.p95Ms).toBeLessThan(250);
    expect(report.latency.warmMcpHttpHybrid.p95Ms).toBeLessThan(250);
    expect(report.relevance.semanticNdcgAt10Uplift).toBeGreaterThanOrEqual(0.25);
    expect(report.relevance.hybridOverall.ndcgAt10).toBeGreaterThan(
      report.relevance.lexicalOverall.ndcgAt10,
    );
    expect(report.tokenCapCompliance.violations).toBe(0);
    expect(report.aclSecurity.leaksDetected).toBe(0);
    expect(report.aclSecurity.readOnlyOAuthWriteDenied).toBe(true);
    expect(report.aclSecurity.auditEventsRecorded).toBeGreaterThan(0);
  }, 120_000);
});
