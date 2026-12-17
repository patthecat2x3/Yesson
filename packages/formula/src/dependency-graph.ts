import { extractReferencedProperties } from './ast.js';
import { parseFormula } from './parser.js';
import { type FormulaDiagnostic, ZERO_SPAN } from './types.js';

export interface FormulaPropertyNode {
  readonly id: string;
  readonly name: string;
  readonly expression: string;
}

export interface FormulaDependencyAnalysis {
  readonly valid: boolean;
  /** Map of formula property id -> array of dependency property ids (other formulas in the set). */
  readonly dependencies: ReadonlyMap<string, readonly string[]>;
  /** All referenced property names (including non-formula properties) per formula id. */
  readonly referencedPropertyNames: ReadonlyMap<string, readonly string[]>;
  /** Detected circular reference paths using property names, e.g. `["A", "B", "A"]`. */
  readonly cycles: readonly (readonly string[])[];
  /** Topological evaluation order of formula property IDs (dependencies first). Empty if cycles exist. */
  readonly evaluationOrder: readonly string[];
  readonly diagnostics: readonly FormulaDiagnostic[];
}

export function analyzeFormulaDependencies(
  formulas: readonly FormulaPropertyNode[],
): FormulaDependencyAnalysis {
  const byId = new Map<string, FormulaPropertyNode>();
  const byNameLower = new Map<string, FormulaPropertyNode>();

  for (const f of formulas) {
    byId.set(f.id, f);
    byNameLower.set(f.name.toLowerCase(), f);
  }

  const dependencies = new Map<string, string[]>();
  const referencedPropertyNames = new Map<string, string[]>();

  for (const f of formulas) {
    const parsed = parseFormula(f.expression);
    const refNames = extractReferencedProperties(parsed.ast);
    referencedPropertyNames.set(f.id, refNames);

    const depIds: string[] = [];
    const seen = new Set<string>();
    for (const refName of refNames) {
      const target = byId.get(refName) ?? byNameLower.get(refName.toLowerCase());
      if (target && !seen.has(target.id)) {
        seen.add(target.id);
        depIds.push(target.id);
      }
    }
    dependencies.set(f.id, depIds);
  }

  // DFS cycle detection + post-order topological sort
  // State: 0 = unvisited, 1 = visiting (on stack), 2 = visited
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenCycleKeys = new Set<string>();
  const postOrder: string[] = [];

  const dfs = (id: string): void => {
    state.set(id, 1);
    stack.push(id);

    const deps = dependencies.get(id) ?? [];
    for (const depId of deps) {
      const depState = state.get(depId) ?? 0;
      if (depState === 1) {
        const cycleStartIdx = stack.indexOf(depId);
        const cycleIds = [...stack.slice(cycleStartIdx), depId];
        const cycleNames = cycleIds.map((cid) => byId.get(cid)?.name ?? cid);
        const key = cycleNames.join('->');
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          cycles.push(cycleNames);
        }
      } else if (depState === 0) {
        dfs(depId);
      }
    }

    stack.pop();
    state.set(id, 2);
    postOrder.push(id);
  };

  for (const f of formulas) {
    if ((state.get(f.id) ?? 0) === 0) {
      dfs(f.id);
    }
  }

  const diagnostics: FormulaDiagnostic[] = cycles.map((cycle) => ({
    severity: 'error',
    code: 'GRAPH_CIRCULAR_REFERENCE',
    message: `Circular formula reference detected: ${cycle.join(' -> ')}`,
    span: ZERO_SPAN,
    hint: 'Break the cycle by removing one of the self- or mutual-referencing prop() calls.',
  }));

  return {
    valid: cycles.length === 0,
    dependencies,
    referencedPropertyNames,
    cycles,
    evaluationOrder: cycles.length === 0 ? postOrder : [],
    diagnostics,
  };
}
