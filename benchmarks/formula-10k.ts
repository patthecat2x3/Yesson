import { performance } from 'node:perf_hooks';
import {
  type FormulaDate,
  type FormulaPage,
  type FormulaValue,
  compileFormula,
  evaluateBatch,
} from '../packages/formula/src/index.js';

const ROW_COUNT = 10_000;
const ITERATIONS = 15;
const P95_BUDGET_MS = 150;

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

const FIXED_NOW = new Date('2026-06-15T12:00:00.000Z');

// Build 10,000 realistic database rows
const rows: Array<Record<string, FormulaValue>> = new Array(ROW_COUNT);
for (let i = 0; i < ROW_COUNT; i++) {
  const due: FormulaDate = {
    kind: 'date',
    start: `2026-06-${String((i % 28) + 1).padStart(2, '0')}`,
    hasTime: false,
  };
  const tasks: FormulaPage[] = [
    {
      kind: 'page',
      id: `t-${i}-1`,
      title: 'Design',
      properties: { Done: true, Hours: (i % 5) + 1 },
    },
    {
      kind: 'page',
      id: `t-${i}-2`,
      title: 'Implement',
      properties: { Done: i % 2 === 0, Hours: (i % 7) + 2 },
    },
  ];
  rows[i] = {
    Price: 10 + (i % 500) * 1.25,
    Qty: (i % 20) + 1,
    Discount: i % 4 === 0 ? 0.15 : 0,
    Status: i % 3 === 0 ? 'Done' : i % 3 === 1 ? 'In Progress' : 'Not started',
    Due: due,
    Tasks: tasks,
  };
}

const scenarios = [
  {
    name: 'F1: Arithmetic + let() pricing',
    expr: 'lets(sub, prop("Price") * prop("Qty"), disc, sub * prop("Discount"), round(sub - disc))',
  },
  {
    name: 'F2: Conditional badge + style()',
    expr: 'ifs(prop("Status") == "Done", "Done".style("b", "green"), prop("Qty") > 10, "High".style("b", "red"), "Normal")',
  },
  {
    name: 'F3: Date math (dateBetween)',
    expr: 'dateBetween(prop("Due"), today(), "days")',
  },
  {
    name: 'F4: Relation traversal filter/map/sum',
    expr: 'prop("Tasks").filter(current.prop("Done") == true).map(current.prop("Hours")).sum()',
  },
];

console.log(
  `=== Yesson Formula 2.0 10k-Row Batch Benchmark (${ROW_COUNT} rows × ${ITERATIONS} runs) ===`,
);

let allPassed = true;

for (const scenario of scenarios) {
  const compiled = compileFormula(scenario.expr);
  if (compiled.hasErrors) {
    console.error(`Compile error in ${scenario.name}:`, compiled.diagnostics);
    process.exit(1);
  }

  // Warmup
  evaluateBatch(compiled, rows, { now: FIXED_NOW, timezone: 'UTC' });

  const timings: number[] = [];
  let sampleValue: FormulaValue = null;

  for (let run = 0; run < ITERATIONS; run++) {
    const t0 = performance.now();
    const results = evaluateBatch(compiled, rows, { now: FIXED_NOW, timezone: 'UTC' });
    const dt = performance.now() - t0;
    timings.push(dt);
    sampleValue = results[0]?.value ?? null;
  }

  const p50 = percentile(timings, 50);
  const p95 = percentile(timings, 95);
  const pass = p95 < P95_BUDGET_MS;
  if (!pass) allPassed = false;

  console.log(
    `[${pass ? 'PASS' : 'FAIL'}] ${scenario.name} | P50=${p50.toFixed(2)}ms | P95=${p95.toFixed(2)}ms (budget < ${P95_BUDGET_MS}ms) | sample=${JSON.stringify(sampleValue)}`,
  );
}

if (!allPassed) {
  console.error('Benchmark FAILED: one or more scenarios exceeded the 150ms P95 budget.');
  process.exit(1);
}

console.log('ALL FORMULA BENCHMARKS PASSED (< 150ms P95).');
