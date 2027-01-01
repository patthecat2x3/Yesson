import { defineConfig } from 'vitest/config';

/**
 * Test files that need the machine or the shared Postgres database to themselves:
 *  - wall-clock budgets, which other workers inflate by competing for CPU
 *  - database-wide row counts, which change whenever another test writes
 *  - table-wide `ANALYZE`, which deadlocks with the `CREATE INDEX CONCURRENTLY` other tests issue
 * They run one at a time after every other test file has finished.
 */
export const ISOLATED_TEST_FILES = [
  'apps/server/src/bug-012.bench-query-idempotency.test.ts',
  'apps/server/src/p-m18-01.search-overhaul.test.ts',
  'apps/server/src/p-m18-02.search-benchmark.test.ts',
  'apps/server/src/p-m20-03.rag-benchmark.test.ts',
  'apps/server/src/p-m20a-04.dr-and-localonly.test.ts',
  'apps/web/src/lib/p-m20a-07.perf-and-hygiene.test.ts',
  'packages/editor/src/editor.test.ts',
  'packages/editor/src/p-m20a-06.perf-regressions.test.ts',
];

const EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/e2e/**'];

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    passWithNoTests: false,
    testTimeout: 15_000,
    globalSetup: ['./infra/vitest/test-database.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'parallel',
          include: [
            'packages/*/src/**/*.test.ts',
            'apps/*/src/**/*.test.ts',
            'infra/scripts/**/*.test.ts',
            'infra/consumer/**/*.test.ts',
          ],
          exclude: [...EXCLUDE, ...ISOLATED_TEST_FILES],
          maxWorkers: 4,
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'isolated',
          include: ISOLATED_TEST_FILES,
          exclude: EXCLUDE,
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
