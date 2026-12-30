import type {
  DatabaseFilter,
  DatabaseGroupBy,
  DatabaseSort,
  FilterCondition,
  RollupFunction,
  SummaryCalculation,
} from '@yesson/contracts';
import {
  analyzeFormulaDependencies,
  compileFormula,
  evaluateCompiled,
  type FormulaPage,
  type FormulaType,
  type FormulaValue,
  type PropertySchemaMap,
} from '@yesson/formula';
import {
  type ClientCollection,
  type ClientDatabaseRow,
  type ClientGroupBucket,
  type ClientPropertyDef,
  type EvaluatedRow,
  getSelectOptions,
  getStatusConfig,
  isAndFilter,
  isOrFilter,
} from './types';

// ---------------------------------------------------------------------------
// Property Schema & Formula 2.0 Helpers
// ---------------------------------------------------------------------------

export function mapPropertyTypeToFormulaType(type: ClientPropertyDef['type']): FormulaType {
  switch (type) {
    case 'number':
    case 'unique_id':
      return 'number';
    case 'checkbox':
      return 'boolean';
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return 'date';
    case 'multi_select':
    case 'files':
    case 'relation':
    case 'person':
      return 'list';
    default:
      return 'string';
  }
}

export function buildFormulaSchemaMap(properties: readonly ClientPropertyDef[]): PropertySchemaMap {
  const map: Record<string, FormulaType> = {};
  for (const prop of properties) {
    if (prop.type === 'formula') {
      map[prop.name] = 'any';
    } else {
      map[prop.name] = mapPropertyTypeToFormulaType(prop.type);
    }
  }
  return map;
}

export function getRawPropertyValue(row: ClientDatabaseRow, prop: ClientPropertyDef): unknown {
  if (prop.type === 'title' || prop.isPrimary) return row.title;
  if (prop.type === 'created_time') return row.createdAt;
  if (prop.type === 'last_edited_time') return row.updatedAt;
  if (prop.type === 'created_by') return row.createdBy;
  if (prop.type === 'last_edited_by') return row.updatedBy;
  if (prop.type === 'unique_id') return row.uniqueIdNumber;
  return row.properties[prop.id] ?? null;
}

function toFormulaValue(
  raw: unknown,
  prop: ClientPropertyDef,
  relationContext?: {
    allCollections: Readonly<Record<string, ClientCollection>>;
    rowMapsByCollection: Map<string, Map<string, ClientDatabaseRow>>;
  },
): FormulaValue {
  if (raw === null || raw === undefined) return null;
  if (prop.type === 'number' || prop.type === 'unique_id') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (prop.type === 'checkbox') {
    return Boolean(raw);
  }
  if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
    if (typeof raw === 'string') {
      return { kind: 'date', start: raw, end: null, timezone: null };
    }
    if (typeof raw === 'object' && raw !== null && 'start' in raw) {
      const d = raw as { start: string; end?: string | null; timezone?: string | null };
      return { kind: 'date', start: d.start, end: d.end ?? null, timezone: d.timezone ?? null };
    }
    return null;
  }
  if (prop.type === 'relation') {
    if (!Array.isArray(raw)) return [];
    const targetColId = String(prop.config['target_collection_id'] ?? '');
    const targetCol = targetColId ? relationContext?.allCollections[targetColId] : undefined;
    if (!targetCol || !relationContext) {
      return raw.map((x) => String(x));
    }
    let rowMap = relationContext.rowMapsByCollection.get(targetCol.id);
    if (!rowMap) {
      rowMap = new Map(targetCol.rows.map((r) => [r.id, r]));
      relationContext.rowMapsByCollection.set(targetCol.id, rowMap);
    }
    const pages: FormulaPage[] = [];
    for (const item of raw) {
      const targetRow = rowMap.get(String(item));
      if (!targetRow) continue;
      const pageProps: Record<string, FormulaValue> = {};
      for (const tp of targetCol.properties) {
        if (tp.type === 'formula' || tp.type === 'rollup') continue;
        const targetRaw = getRawPropertyValue(targetRow, tp);
        // Hydrate target properties without recursing further into nested relations (matches server formulas.ts:448-458)
        pageProps[tp.name] = toFormulaValue(targetRaw, tp);
      }
      pages.push({
        kind: 'page',
        id: targetRow.id,
        title: targetRow.title,
        properties: pageProps,
      });
    }
    return pages;
  }
  if (prop.type === 'multi_select' || prop.type === 'person') {
    if (Array.isArray(raw)) return raw.map((x) => String(x));
    return [];
  }
  if (prop.type === 'select' || prop.type === 'status') {
    const opts = getSelectOptions(prop);
    const match = opts.find((o) => o.id === raw || o.name === raw);
    return match ? match.name : String(raw);
  }
  return String(raw);
}

export function formatFormulaDisplayValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (Array.isArray(val)) {
    return val.map((item) => formatFormulaDisplayValue(item)).join(', ');
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj['kind'] === 'rich_text' && Array.isArray(obj['segments'])) {
      return (obj['segments'] as Array<{ text?: string }>).map((s) => s.text ?? '').join('');
    }
    if (obj['kind'] === 'date' && typeof obj['start'] === 'string') {
      return obj['end'] ? `${obj['start']} → ${String(obj['end'])}` : obj['start'];
    }
    if (obj['kind'] === 'page' && typeof obj['title'] === 'string') {
      return obj['title'];
    }
    if (obj['kind'] === 'person' && typeof obj['name'] === 'string') {
      return obj['name'];
    }
  }
  return String(val);
}

export function evaluateCollectionRows(
  collection: ClientCollection,
  allCollections: Readonly<Record<string, ClientCollection>>,
): EvaluatedRow[] {
  const schemaMap = buildFormulaSchemaMap(collection.properties);
  const formulaProps = collection.properties.filter((p) => p.type === 'formula');
  const rollupProps = collection.properties.filter((p) => p.type === 'rollup');

  const compiledFormulas = new Map<string, ReturnType<typeof compileFormula>>();
  for (const fp of formulaProps) {
    const expr = String(fp.config['expression'] ?? '').trim();
    if (expr) {
      compiledFormulas.set(
        fp.id,
        compileFormula(expr, { properties: schemaMap, strictProperties: false }),
      );
    }
  }

  // Evaluate formulas in topological dependency order (dependencies first) while safely
  // isolating any circular formulas to `null` (BUG-016).
  const depAnalysis = analyzeFormulaDependencies(
    formulaProps.map((fp) => ({
      id: fp.id,
      name: fp.name,
      expression: String(fp.config['expression'] ?? '').trim(),
    })),
  );
  const formulaById = new Map(formulaProps.map((fp) => [fp.id, fp]));
  const cyclicNames = new Set(depAnalysis.cycles.flat().map((n) => n.toLowerCase()));
  const orderedFormulaProps: ClientPropertyDef[] =
    depAnalysis.evaluationOrder.length > 0
      ? depAnalysis.evaluationOrder
          .map((id) => formulaById.get(id))
          .filter((fp): fp is ClientPropertyDef => Boolean(fp))
      : formulaProps.filter((fp) => !cyclicNames.has(fp.name.toLowerCase()));
  const cyclicFormulaIds = new Set(
    formulaProps.filter((fp) => cyclicNames.has(fp.name.toLowerCase())).map((fp) => fp.id),
  );

  const relationContext = {
    allCollections,
    rowMapsByCollection: new Map<string, Map<string, ClientDatabaseRow>>(),
  };

  // Pre-index target collections and property definitions ONCE so rollup evaluation is O(R + M)
  // instead of O(R * M * K) per row (PERF-005).
  const propById = new Map(collection.properties.map((p) => [p.id, p]));
  const preparedRollups = rollupProps.map((rp) => {
    const relPropId = String(rp.config['relation_property_id'] ?? '');
    const targetPropId = String(rp.config['target_property_id'] ?? '');
    const fn = (rp.config['function'] as RollupFunction | undefined) ?? 'count_all';
    const relProp = propById.get(relPropId);
    const targetColId = relProp ? String(relProp.config['target_collection_id'] ?? '') : '';
    const targetCol = targetColId ? allCollections[targetColId] : undefined;
    let targetRowMap: Map<string, ClientDatabaseRow> | null = null;
    let targetProp: ClientPropertyDef | undefined;
    if (targetCol) {
      targetProp = targetCol.properties.find((p) => p.id === targetPropId);
      let existingMap = relationContext.rowMapsByCollection.get(targetCol.id);
      if (!existingMap) {
        existingMap = new Map<string, ClientDatabaseRow>();
        for (const tr of targetCol.rows) {
          existingMap.set(tr.id, tr);
        }
        relationContext.rowMapsByCollection.set(targetCol.id, existingMap);
      }
      targetRowMap = existingMap;
    }
    return { rp, relPropId, fn, targetProp, targetRowMap };
  });

  return collection.rows.map((row) => {
    const computed: Record<string, unknown> = {};

    // 1. Rollups — O(1) Map lookup per linked relation ID
    for (const { rp, relPropId, fn, targetProp, targetRowMap } of preparedRollups) {
      if (!targetRowMap) {
        computed[rp.id] = null;
        continue;
      }
      const rawLinked = row.properties[relPropId];
      const linkedIds = Array.isArray(rawLinked) ? (rawLinked as string[]) : [];
      const vals: unknown[] = [];
      if (linkedIds.length > 0) {
        const seenIds = linkedIds.length > 1 ? new Set<string>() : null;
        for (let i = 0; i < linkedIds.length; i += 1) {
          const id = linkedIds[i]!;
          if (seenIds) {
            if (seenIds.has(id)) continue;
            seenIds.add(id);
          }
          const tr = targetRowMap.get(id);
          if (!tr) continue;
          vals.push(targetProp ? getRawPropertyValue(tr, targetProp) : tr.title);
        }
      }
      if (fn === 'show_original') {
        computed[rp.id] = vals.filter((v) => v !== null && v !== undefined && v !== '');
      } else if (fn === 'show_unique') {
        computed[rp.id] = Array.from(new Set(vals.map((v) => String(v ?? '')))).filter(Boolean);
      } else {
        computed[rp.id] = computeSummaryFromValues(vals, fn as SummaryCalculation);
      }
    }

    // 2. Formula 2.0 (evaluated in topological dependency order)
    const propBag: Record<string, FormulaValue> = {};
    for (const prop of collection.properties) {
      if (prop.type === 'formula') continue;
      const raw = prop.type === 'rollup' ? computed[prop.id] : getRawPropertyValue(row, prop);
      propBag[prop.name] = toFormulaValue(raw, prop, relationContext);
    }

    for (const cid of cyclicFormulaIds) {
      computed[cid] = null;
    }

    for (const fp of orderedFormulaProps) {
      const compiled = compiledFormulas.get(fp.id);
      if (!compiled || compiled.diagnostics.some((d) => d.severity === 'error')) {
        computed[fp.id] = null;
        continue;
      }
      const res = evaluateCompiled(compiled, { properties: propBag });
      computed[fp.id] = res.error ? null : res.value;
      propBag[fp.name] = res.error ? null : res.value;
    }

    return { row, computed };
  });
}

export function getEffectivePropertyValue(evalRow: EvaluatedRow, prop: ClientPropertyDef): unknown {
  if (prop.type === 'formula' || prop.type === 'rollup') {
    return evalRow.computed[prop.id] ?? null;
  }
  return getRawPropertyValue(evalRow.row, prop);
}

// ---------------------------------------------------------------------------
// Nested AND/OR Filter Evaluator
// ---------------------------------------------------------------------------

function extractDateString(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val.slice(0, 10);
  if (typeof val === 'object' && val !== null && 'start' in val) {
    const s = (val as { start?: unknown }).start;
    return typeof s === 'string' ? s.slice(0, 10) : null;
  }
  return null;
}

function isEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object' && 'start' in (val as Record<string, unknown>)) {
    return !(val as { start?: string }).start;
  }
  return false;
}

function evaluateCondition(
  evalRow: EvaluatedRow,
  cond: FilterCondition,
  properties: readonly ClientPropertyDef[],
  currentActorId: string,
): boolean {
  const prop = properties.find((p) => p.id === cond.property_id || p.name === cond.property_id);
  if (!prop) return true;

  const rawVal = getEffectivePropertyValue(evalRow, prop);
  const op = cond.operator;

  if (op === 'is_empty') return isEmptyValue(rawVal);
  if (op === 'is_not_empty') return !isEmptyValue(rawVal);

  // Status group operators
  if (op === 'status_group_equals' || op === 'status_group_does_not_equal') {
    const statusCfg = getStatusConfig(prop);
    const group = statusCfg?.groups.find((g) => g.option_ids.includes(String(rawVal ?? '')));
    const matched = group?.key === String(cond.value ?? '');
    return op === 'status_group_equals' ? matched : !matched;
  }

  // Checkbox
  if (prop.type === 'checkbox') {
    const target = cond.value === true || cond.value === 'true';
    const actual = Boolean(rawVal);
    return op === 'equals' ? actual === target : actual !== target;
  }

  // Numeric / Unique ID
  if (prop.type === 'number' || prop.type === 'unique_id') {
    const actual = rawVal === null || rawVal === undefined || rawVal === '' ? NaN : Number(rawVal);
    const target = Number(cond.value);
    if (Number.isNaN(actual) || Number.isNaN(target)) return false;
    switch (op) {
      case 'equals':
        return actual === target;
      case 'does_not_equal':
        return actual !== target;
      case 'greater_than':
        return actual > target;
      case 'less_than':
        return actual < target;
      case 'greater_than_or_equal_to':
        return actual >= target;
      case 'less_than_or_equal_to':
        return actual <= target;
      default:
        return false;
    }
  }

  // Date & relative dates
  if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
    const actualStr = extractDateString(rawVal);
    if (!actualStr) return false;
    const today = new Date().toISOString().slice(0, 10);
    const shiftDays = (days: number) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    if (op === 'today') return actualStr === today;
    if (op === 'tomorrow') return actualStr === shiftDays(1);
    if (op === 'yesterday') return actualStr === shiftDays(-1);
    if (op === 'past_week') return actualStr >= shiftDays(-7) && actualStr <= today;
    if (op === 'next_week') return actualStr >= today && actualStr <= shiftDays(7);
    if (op === 'this_month') return actualStr.slice(0, 7) === today.slice(0, 7);
    if (op === 'this_year') return actualStr.slice(0, 4) === today.slice(0, 4);
    const targetStr = String(cond.value ?? '').slice(0, 10);
    if (!targetStr) return true;
    switch (op) {
      case 'equals':
        return actualStr === targetStr;
      case 'before':
        return actualStr < targetStr;
      case 'after':
        return actualStr > targetStr;
      case 'on_or_before':
        return actualStr <= targetStr;
      case 'on_or_after':
        return actualStr >= targetStr;
      default:
        return true;
    }
  }

  // Select / Status (match by id OR option name for ergonomics)
  if (prop.type === 'select' || prop.type === 'status') {
    const opts = getSelectOptions(prop);
    const opt = opts.find((o) => o.id === rawVal || o.name === rawVal);
    const target = String(cond.value ?? '');
    const matched =
      String(rawVal ?? '') === target ||
      (opt ? opt.name.toLowerCase() === target.toLowerCase() : false);
    return op === 'equals' ? matched : op === 'does_not_equal' ? !matched : matched;
  }

  // Multi-select / Relation / Person (array-valued)
  if (prop.type === 'multi_select' || prop.type === 'relation' || prop.type === 'person') {
    const arr = Array.isArray(rawVal) ? rawVal.map(String) : rawVal ? [String(rawVal)] : [];
    const target = cond.value === 'me' ? currentActorId : String(cond.value ?? '');
    const opts = prop.type === 'multi_select' ? getSelectOptions(prop) : [];
    const matched = arr.some((item) => {
      if (item === target) return true;
      const opt = opts.find((o) => o.id === item);
      return opt ? opt.name.toLowerCase() === target.toLowerCase() : false;
    });
    if (op === 'contains' || op === 'equals') return matched;
    if (op === 'does_not_contain' || op === 'does_not_equal') return !matched;
    return matched;
  }

  // Computed Formula / Rollup numeric & boolean operators (BUG-016)
  if (prop.type === 'formula' || prop.type === 'rollup') {
    const isNumericOp =
      op === 'greater_than' ||
      op === 'less_than' ||
      op === 'greater_than_or_equal_to' ||
      op === 'less_than_or_equal_to';
    if (
      isNumericOp ||
      (typeof rawVal === 'number' && (op === 'equals' || op === 'does_not_equal'))
    ) {
      const actual =
        rawVal === null || rawVal === undefined || rawVal === '' ? NaN : Number(rawVal);
      const target =
        cond.value === null || cond.value === undefined || cond.value === ''
          ? NaN
          : Number(cond.value);
      if (Number.isNaN(actual) || Number.isNaN(target)) return false;
      switch (op) {
        case 'equals':
          return actual === target;
        case 'does_not_equal':
          return actual !== target;
        case 'greater_than':
          return actual > target;
        case 'less_than':
          return actual < target;
        case 'greater_than_or_equal_to':
          return actual >= target;
        case 'less_than_or_equal_to':
          return actual <= target;
      }
    }
    if (typeof rawVal === 'boolean' && (op === 'equals' || op === 'does_not_equal')) {
      const target = cond.value === true || String(cond.value).toLowerCase() === 'true';
      return op === 'equals' ? rawVal === target : rawVal !== target;
    }
  }

  // Text / Title / URL / Email / Phone / Place / Formula string
  const actualText =
    prop.type === 'formula'
      ? formatFormulaDisplayValue(rawVal).toLowerCase()
      : String(rawVal ?? '').toLowerCase();
  const targetText = String(cond.value ?? '').toLowerCase();
  switch (op) {
    case 'equals':
      return actualText === targetText;
    case 'does_not_equal':
      return actualText !== targetText;
    case 'contains':
      return actualText.includes(targetText);
    case 'does_not_contain':
      return !actualText.includes(targetText);
    case 'starts_with':
      return actualText.startsWith(targetText);
    case 'ends_with':
      return actualText.endsWith(targetText);
    default:
      return true;
  }
}

export function evaluateFilterTree(
  evalRow: EvaluatedRow,
  filter: DatabaseFilter | null | undefined,
  properties: readonly ClientPropertyDef[],
  currentActorId = 'person-alex',
): boolean {
  if (!filter) return true;
  if (isAndFilter(filter)) {
    return filter.and.every((child) =>
      evaluateFilterTree(evalRow, child, properties, currentActorId),
    );
  }
  if (isOrFilter(filter)) {
    return filter.or.some((child) =>
      evaluateFilterTree(evalRow, child, properties, currentActorId),
    );
  }
  return evaluateCondition(evalRow, filter, properties, currentActorId);
}

// ---------------------------------------------------------------------------
// Multi-Level Sorter
// ---------------------------------------------------------------------------

export function sortEvaluatedRows(
  rows: readonly EvaluatedRow[],
  sorts: readonly DatabaseSort[],
  properties: readonly ClientPropertyDef[],
): EvaluatedRow[] {
  if (sorts.length === 0) return [...rows];
  const propMap = new Map(properties.map((p) => [p.id, p]));
  return [...rows].sort((a, b) => {
    for (const sort of sorts) {
      const prop = propMap.get(sort.property_id);
      if (!prop) continue;
      const va = getEffectivePropertyValue(a, prop);
      const vb = getEffectivePropertyValue(b, prop);
      const emptyA = isEmptyValue(va);
      const emptyB = isEmptyValue(vb);
      if (emptyA && emptyB) continue;
      if (emptyA) return sort.nulls === 'first' ? -1 : 1;
      if (emptyB) return sort.nulls === 'first' ? 1 : -1;

      let cmp = 0;
      if (prop.type === 'number' || prop.type === 'unique_id') {
        cmp = Number(va) - Number(vb);
      } else if (prop.type === 'checkbox') {
        cmp = Number(Boolean(va)) - Number(Boolean(vb));
      } else if (prop.type === 'select' || prop.type === 'status') {
        const opts = getSelectOptions(prop);
        const idxA = opts.findIndex((o) => o.id === va || o.name === va);
        const idxB = opts.findIndex((o) => o.id === vb || o.name === vb);
        if (idxA !== -1 && idxB !== -1) {
          cmp = idxA - idxB;
        } else {
          const labelA = idxA !== -1 ? opts[idxA]!.name : String(va ?? '');
          const labelB = idxB !== -1 ? opts[idxB]!.name : String(vb ?? '');
          cmp = labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: 'base' });
        }
      } else if (
        prop.type === 'date' ||
        prop.type === 'created_time' ||
        prop.type === 'last_edited_time'
      ) {
        cmp = (extractDateString(va) ?? '').localeCompare(extractDateString(vb) ?? '');
      } else if (
        (prop.type === 'formula' || prop.type === 'rollup') &&
        typeof va === 'number' &&
        typeof vb === 'number' &&
        Number.isFinite(va) &&
        Number.isFinite(vb)
      ) {
        cmp = va - vb;
      } else {
        const sa = prop.type === 'formula' ? formatFormulaDisplayValue(va) : String(va ?? '');
        const sb = prop.type === 'formula' ? formatFormulaDisplayValue(vb) : String(vb ?? '');
        cmp = sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (cmp !== 0) {
        return sort.direction === 'descending' ? -cmp : cmp;
      }
    }
    return 0;
  });
}

// ---------------------------------------------------------------------------
// Grouping & Sub-Grouping
// ---------------------------------------------------------------------------

function buildSingleLevelGroups(
  rows: readonly EvaluatedRow[],
  groupBy: DatabaseGroupBy,
  properties: readonly ClientPropertyDef[],
): ClientGroupBucket[] {
  const prop = properties.find((p) => p.id === groupBy.property_id);
  if (!prop) {
    return [
      {
        key: '__all__',
        label: 'All',
        color: 'default',
        value: null,
        rows: [...rows],
      },
    ];
  }

  const buckets = new Map<string, ClientGroupBucket>();

  // Pre-seed known options for Select / Status so empty columns show up cleanly (unless hide_empty)
  if (prop.type === 'select') {
    for (const opt of getSelectOptions(prop)) {
      buckets.set(opt.id, {
        key: opt.id,
        label: opt.name,
        color: opt.color,
        value: opt.id,
        rows: [],
      });
    }
  } else if (prop.type === 'status') {
    const cfg = getStatusConfig(prop);
    if (cfg) {
      if (groupBy.status_by === 'group') {
        for (const g of cfg.groups) {
          buckets.set(g.key, {
            key: g.key,
            label: g.name,
            color: g.color,
            value: g.option_ids[0] ?? g.key,
            rows: [],
          });
        }
      } else {
        for (const opt of cfg.options) {
          buckets.set(opt.id, {
            key: opt.id,
            label: opt.name,
            color: opt.color,
            value: opt.id,
            rows: [],
          });
        }
      }
    }
  } else if (prop.type === 'checkbox') {
    buckets.set('true', { key: 'true', label: 'Checked', color: 'green', value: true, rows: [] });
    buckets.set('false', {
      key: 'false',
      label: 'Unchecked',
      color: 'gray',
      value: false,
      rows: [],
    });
  }

  const ungrouped: ClientGroupBucket = {
    key: '__empty__',
    label: `No ${prop.name}`,
    color: 'default',
    value: null,
    rows: [],
  };

  for (const evalRow of rows) {
    const raw = getEffectivePropertyValue(evalRow, prop);
    if (prop.type === 'checkbox') {
      const k = raw ? 'true' : 'false';
      buckets.get(k)?.rows.push(evalRow);
      continue;
    }
    if (isEmptyValue(raw)) {
      ungrouped.rows.push(evalRow);
      continue;
    }

    if (prop.type === 'status' && groupBy.status_by === 'group') {
      const cfg = getStatusConfig(prop);
      const grp = cfg?.groups.find((g) => g.option_ids.includes(String(raw)));
      if (grp && buckets.has(grp.key)) {
        buckets.get(grp.key)!.rows.push(evalRow);
      } else {
        ungrouped.rows.push(evalRow);
      }
      continue;
    }

    const key = Array.isArray(raw) ? String(raw[0] ?? '__empty__') : String(raw);
    if (!buckets.has(key)) {
      const label = prop.type === 'formula' ? formatFormulaDisplayValue(raw) : key;
      buckets.set(key, {
        key,
        label,
        color: 'default',
        value: raw,
        rows: [],
      });
    }
    buckets.get(key)!.rows.push(evalRow);
  }

  let list = Array.from(buckets.values());
  if (ungrouped.rows.length > 0 || !groupBy.hide_empty) {
    if (prop.type !== 'checkbox' && (ungrouped.rows.length > 0 || buckets.size === 0)) {
      list.push(ungrouped);
    }
  }
  if (groupBy.hide_empty) {
    list = list.filter((b) => b.rows.length > 0);
  }
  if (groupBy.direction === 'descending') {
    list.reverse();
  }
  return list;
}

export function groupEvaluatedRows(
  rows: readonly EvaluatedRow[],
  groupBy: DatabaseGroupBy | null,
  subGroupBy: DatabaseGroupBy | null,
  properties: readonly ClientPropertyDef[],
): ClientGroupBucket[] {
  if (!groupBy) return [];
  const primary = buildSingleLevelGroups(rows, groupBy, properties);
  if (!subGroupBy) return primary;
  return primary.map((bucket) => ({
    ...bucket,
    subGroups: buildSingleLevelGroups(bucket.rows, subGroupBy, properties),
  }));
}

// ---------------------------------------------------------------------------
// Column Summary Calculations
// ---------------------------------------------------------------------------

export function computeSummaryFromValues(
  values: readonly unknown[],
  calc: SummaryCalculation | 'none',
): string | number | null {
  if (calc === 'none') return null;
  const total = values.length;
  const nonEmpty = values.filter((v) => !isEmptyValue(v));

  switch (calc) {
    case 'count_all':
      return total;
    case 'count_values':
      return nonEmpty.length;
    case 'count_unique':
      return new Set(nonEmpty.map((v) => JSON.stringify(v))).size;
    case 'count_empty':
      return total - nonEmpty.length;
    case 'count_not_empty':
      return nonEmpty.length;
    case 'percent_empty':
      return total === 0 ? '0%' : `${Math.round(((total - nonEmpty.length) / total) * 100)}%`;
    case 'percent_not_empty':
      return total === 0 ? '0%' : `${Math.round((nonEmpty.length / total) * 100)}%`;
    case 'checked':
      return values.filter((v) => v === true).length;
    case 'unchecked':
      return values.filter((v) => v !== true).length;
    case 'percent_checked':
      return total === 0
        ? '0%'
        : `${Math.round((values.filter((v) => v === true).length / total) * 100)}%`;
    case 'sum':
    case 'average':
    case 'median':
    case 'min':
    case 'max':
    case 'range': {
      const nums = nonEmpty.map((v) => Number(v)).filter((n) => Number.isFinite(n));
      if (nums.length === 0) return 0;
      if (calc === 'sum') return Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
      if (calc === 'average')
        return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
      const sorted = [...nums].sort((a, b) => a - b);
      if (calc === 'min') return sorted[0]!;
      if (calc === 'max') return sorted[sorted.length - 1]!;
      if (calc === 'range')
        return Math.round((sorted[sorted.length - 1]! - sorted[0]!) * 100) / 100;
      const mid = Math.floor(sorted.length / 2);
      const med = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
      return Math.round(med * 100) / 100;
    }
    case 'earliest_date':
    case 'latest_date':
    case 'date_range': {
      const dates = nonEmpty
        .map((v) => extractDateString(v))
        .filter((d): d is string => Boolean(d))
        .sort();
      if (dates.length === 0) return '—';
      if (calc === 'earliest_date') return dates[0]!;
      if (calc === 'latest_date') return dates[dates.length - 1]!;
      const ms = new Date(dates[dates.length - 1]!).getTime() - new Date(dates[0]!).getTime();
      const days = Math.round(ms / (1000 * 60 * 60 * 24));
      return `${days}d`;
    }
    default:
      return null;
  }
}

export function computeColumnCalculation(
  rows: readonly EvaluatedRow[],
  prop: ClientPropertyDef,
  calc: SummaryCalculation | 'none',
): string | number | null {
  if (calc === 'none') return null;
  const vals = rows.map((r) => getEffectivePropertyValue(r, prop));
  return computeSummaryFromValues(vals, calc);
}
