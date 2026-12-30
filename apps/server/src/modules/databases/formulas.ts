import {
  type DatabaseFilter,
  type DatabaseSort,
  type FilterCondition,
  FormulaPropertyConfigSchema,
  type FormulaReturnType,
  type PropertyType,
  RelationPropertyConfigSchema,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
} from '@yesson/contracts';
import {
  type CompiledFormula,
  type FormulaPage,
  type FormulaPerson,
  type FormulaPropertyNode,
  type FormulaType,
  type FormulaValue,
  type PropertySchemaEntry,
  type PropertySchemaMap,
  analyzeFormulaDependencies,
  compareFormulaValues,
  compileFormula,
  evaluateCompiled,
  formatFormulaValue,
  isDateValue,
  isFormulaEmpty,
  isRichTextValue,
  richTextToPlainText,
} from '@yesson/formula';
import { type Kysely, type RawBuilder, sql } from 'kysely';
import type { BlockRow, Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function propertyDefToSchemaEntry(propDef: PropertyDefRow): PropertySchemaEntry {
  switch (propDef.type as PropertyType) {
    case 'number':
      return { type: 'number' };
    case 'checkbox':
      return { type: 'boolean' };
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return { type: 'date' };
    case 'relation':
      return { type: 'list', elementType: 'page' };
    case 'multi_select':
    case 'files':
      return { type: 'list', elementType: 'string' };
    case 'person':
      return { type: 'list', elementType: 'person' };
    case 'created_by':
    case 'last_edited_by':
      return { type: 'person' };
    case 'rollup':
      return { type: 'any' };
    case 'formula': {
      const cfg = FormulaPropertyConfigSchema.safeParse(propDef.config ?? {});
      const rt = cfg.success ? cfg.data.return_type : undefined;
      if (rt && rt !== 'unknown') {
        return { type: rt as FormulaType };
      }
      return { type: 'any' };
    }
    case 'unique_id':
    case 'title':
    case 'text':
    case 'select':
    case 'status':
    case 'url':
    case 'email':
    case 'phone':
    case 'place':
    default:
      return { type: 'string' };
  }
}

export function buildPropertySchemaMap(propertyDefs: readonly PropertyDefRow[]): PropertySchemaMap {
  const schema: Record<string, PropertySchemaEntry> = {};
  for (const def of propertyDefs) {
    schema[def.name] = propertyDefToSchemaEntry(def);
  }
  return schema;
}

function resolveOptionLabel(propDef: PropertyDefRow, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const cfg =
    propDef.type === 'status'
      ? StatusPropertyConfigSchema.safeParse(propDef.config ?? {})
      : SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (cfg.success) {
    const match = cfg.data.options.find((o) => o.id === raw || o.name === raw);
    if (match) return match.name;
  }
  return raw;
}

/**
 * Converts a stored database property value into a typed Formula 2.0 runtime value.
 */
export function coerceDbValueToFormulaValue(
  propDef: PropertyDefRow,
  raw: unknown,
  relatedPagesByProp?: ReadonlyMap<string, FormulaPage[]>,
): FormulaValue {
  if (propDef.type === 'relation') {
    return relatedPagesByProp?.get(propDef.id) ?? [];
  }
  if (raw === null || raw === undefined) {
    return propDef.type === 'checkbox' ? false : null;
  }
  switch (propDef.type as PropertyType) {
    case 'title':
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof raw === 'string' ? raw : String(raw);
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    case 'checkbox':
      return Boolean(raw);
    case 'select':
    case 'status':
      return resolveOptionLabel(propDef, raw);
    case 'multi_select':
      if (!Array.isArray(raw)) return [];
      return raw
        .map((id) => resolveOptionLabel(propDef, id))
        .filter((v): v is string => v !== null);
    case 'date': {
      if (typeof raw === 'object' && raw !== null && 'start' in raw) {
        const d = raw as { start?: unknown; end?: unknown; timezone?: unknown };
        if (typeof d.start === 'string' && d.start.trim() !== '') {
          return {
            kind: 'date',
            start: d.start,
            ...(typeof d.end === 'string' && d.end.trim() !== '' ? { end: d.end } : {}),
            ...(typeof d.timezone === 'string' && d.timezone.trim() !== ''
              ? { timezone: d.timezone }
              : {}),
            hasTime: d.start.includes('T'),
          };
        }
      }
      return null;
    }
    case 'created_time':
    case 'last_edited_time':
      if (typeof raw === 'string' && raw.trim() !== '') {
        return { kind: 'date', start: raw, hasTime: true };
      }
      return null;
    case 'created_by':
    case 'last_edited_by': {
      if (typeof raw === 'object' && raw !== null && 'id' in raw) {
        const p = raw as { id: string; name?: string | null; email?: string | null };
        const person: FormulaPerson = {
          kind: 'person',
          id: p.id,
          ...(p.name !== undefined ? { name: p.name } : {}),
          ...(p.email !== undefined ? { email: p.email } : {}),
        };
        return person;
      }
      return null;
    }
    case 'person': {
      if (!Array.isArray(raw)) return [];
      const out: FormulaPerson[] = [];
      for (const item of raw) {
        if (typeof item === 'object' && item !== null && 'id' in item) {
          const p = item as { id: string; name?: string | null; email?: string | null };
          out.push({
            kind: 'person',
            id: p.id,
            ...(p.name !== undefined ? { name: p.name } : {}),
            ...(p.email !== undefined ? { email: p.email } : {}),
          });
        } else if (typeof item === 'string') {
          out.push({ kind: 'person', id: item });
        }
      }
      return out;
    }
    case 'unique_id': {
      if (typeof raw === 'object' && raw !== null && 'number' in raw) {
        const u = raw as { prefix?: string | null; number: number };
        return u.prefix ? `${u.prefix}-${u.number}` : String(u.number);
      }
      return null;
    }
    case 'place': {
      if (typeof raw === 'object' && raw !== null && 'name' in raw) {
        return String((raw as { name: unknown }).name ?? '');
      }
      return null;
    }
    case 'files': {
      if (!Array.isArray(raw)) return [];
      return raw.map((f) =>
        typeof f === 'object' && f !== null && 'name' in f
          ? String((f as { name: unknown }).name ?? '')
          : String(f),
      );
    }
    case 'rollup':
    case 'formula':
    default: {
      if (
        typeof raw === 'string' ||
        typeof raw === 'number' ||
        typeof raw === 'boolean' ||
        raw === null
      ) {
        return raw;
      }
      if (Array.isArray(raw)) {
        return raw.map((v) =>
          typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
            ? v
            : v === null || v === undefined
              ? null
              : String(v),
        );
      }
      return null;
    }
  }
}

/**
 * Validates a formula expression (syntax, types, circular references) against the collection's
 * property definitions. Throws HttpError(400, 'validation_error') on errors or cycles.
 * Returns the inferred `FormulaReturnType`.
 */
export function validateFormulaPropertyConfig(
  allPropertyDefs: readonly PropertyDefRow[],
  candidate: { id: string; name: string; expression: string },
): FormulaReturnType {
  const effectiveDefs: PropertyDefRow[] = [
    ...allPropertyDefs.filter((p) => p.id !== candidate.id),
    {
      id: candidate.id,
      workspace_id: allPropertyDefs[0]?.workspace_id ?? '',
      collection_id: allPropertyDefs[0]?.collection_id ?? '',
      name: candidate.name,
      type: 'formula',
      config: { expression: candidate.expression },
      sort_key: 'a0',
      is_primary: false,
      is_visible: true,
      created_at: new Date(),
      updated_at: new Date(),
    },
  ];

  // 1. Compile & typecheck candidate expression
  const schemaMap = buildPropertySchemaMap(effectiveDefs);
  const compiled = compileFormula(candidate.expression, {
    properties: schemaMap,
    strictProperties: true,
  });

  if (compiled.hasErrors) {
    const firstErr = compiled.diagnostics.find((d) => d.severity === 'error');
    throw new HttpError(
      400,
      'validation_error',
      firstErr?.message ?? 'Invalid formula expression',
      { diagnostics: compiled.diagnostics },
    );
  }

  // 2. Circular dependency check across all formula properties in the collection
  const formulaNodes: FormulaPropertyNode[] = effectiveDefs
    .filter((p) => p.type === 'formula')
    .map((p) => {
      const cfg = FormulaPropertyConfigSchema.safeParse(p.config ?? {});
      return {
        id: p.id,
        name: p.name,
        expression: cfg.success ? cfg.data.expression : '',
      };
    });

  const analysis = analyzeFormulaDependencies(formulaNodes);
  if (!analysis.valid) {
    throw new HttpError(
      400,
      'validation_error',
      analysis.diagnostics[0]?.message ?? 'Circular formula reference detected',
      { cycles: analysis.cycles, diagnostics: analysis.diagnostics },
    );
  }

  return compiled.returnType === 'any' ? 'unknown' : (compiled.returnType as FormulaReturnType);
}

/**
 * Evaluates all formula properties in topological order for a batch of database rows.
 * Batch-hydrates any referenced relation target rows in a single SQL query (zero N+1).
 */
export async function evaluateFormulasForRows(
  db: Kysely<Database>,
  workspaceId: string,
  blocks: readonly BlockRow[],
  propertyDefs: readonly PropertyDefRow[],
  rollupsByRow?: ReadonlyMap<string, Record<string, unknown>>,
  options: {
    now?: Date;
    timezone?: string;
    readableBlocksSubquery?: RawBuilder<unknown>;
    filterReadableTargetIds?: (candidateIds: readonly string[]) => Promise<Set<string>>;
  } = {},
): Promise<Map<string, Record<string, FormulaValue>>> {
  const result = new Map<string, Record<string, FormulaValue>>();
  const formulaDefs = propertyDefs.filter((p) => p.type === 'formula');
  if (formulaDefs.length === 0 || blocks.length === 0) {
    return result;
  }

  const formulaNodes: FormulaPropertyNode[] = formulaDefs.map((p) => {
    const cfg = FormulaPropertyConfigSchema.safeParse(p.config ?? {});
    return {
      id: p.id,
      name: p.name,
      expression: cfg.success ? cfg.data.expression : '',
    };
  });

  const analysis = analyzeFormulaDependencies(formulaNodes);
  const formulaById = new Map(formulaDefs.map((p) => [p.id, p]));
  const schemaMap = buildPropertySchemaMap(propertyDefs);

  // Compile each formula once
  const compiledById = new Map<string, CompiledFormula>();
  for (const node of formulaNodes) {
    compiledById.set(
      node.id,
      compileFormula(node.expression, {
        properties: schemaMap,
        strictProperties: false,
      }),
    );
  }

  // Determine if any formula references a relation property
  const relationDefsByNameLower = new Map<string, PropertyDefRow>();
  for (const def of propertyDefs) {
    if (def.type === 'relation') {
      relationDefsByNameLower.set(def.name.toLowerCase(), def);
    }
  }
  const referencedRelationDefs: PropertyDefRow[] = [];
  const seenRelIds = new Set<string>();
  for (const refNames of analysis.referencedPropertyNames.values()) {
    for (const refName of refNames) {
      const relDef = relationDefsByNameLower.get(refName.toLowerCase());
      if (relDef && !seenRelIds.has(relDef.id)) {
        seenRelIds.add(relDef.id);
        referencedRelationDefs.push(relDef);
      }
    }
  }

  // Batch-load related target rows as FormulaPage objects if any relation is referenced
  const relatedPagesByRowAndProp = new Map<string, Map<string, FormulaPage[]>>();
  if (referencedRelationDefs.length > 0) {
    const rowIds = blocks.map((b) => b.id);
    const relPropIds = referencedRelationDefs.map((d) => d.id);
    const targetCollectionIds = new Set<string>();
    for (const relDef of referencedRelationDefs) {
      const cfg = RelationPropertyConfigSchema.safeParse(relDef.config ?? {});
      if (cfg.success) {
        targetCollectionIds.add(cfg.data.target_collection_id);
      }
    }

    const [edges, targetPropDefs] = await Promise.all([
      db
        .selectFrom('relation_edge')
        .select(['source_row_id', 'property_id', 'target_row_id', 'sort_key'])
        .where('workspace_id', '=', workspaceId)
        .where('source_row_id', 'in', rowIds)
        .where('property_id', 'in', relPropIds)
        .orderBy('sort_key', 'asc')
        .execute(),
      targetCollectionIds.size > 0
        ? db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('collection_id', 'in', [...targetCollectionIds])
            .execute()
        : Promise.resolve([]),
    ]);

    let targetRowIds = [...new Set(edges.map((e) => e.target_row_id))];
    if (targetRowIds.length > 0 && options.filterReadableTargetIds) {
      const readableSet = await options.filterReadableTargetIds(targetRowIds);
      targetRowIds = targetRowIds.filter((id) => readableSet.has(id));
    }

    let targetBlocks: BlockRow[] = [];
    if (targetRowIds.length > 0) {
      let targetQuery = db
        .selectFrom('block')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('id', 'in', targetRowIds)
        .where('deleted_at', 'is', null);
      if (options.readableBlocksSubquery) {
        targetQuery = targetQuery.where(
          sql<boolean>`block.id IN ${options.readableBlocksSubquery}`,
        );
      }
      targetBlocks = await targetQuery.execute();
    }

    const targetBlockById = new Map(targetBlocks.map((b) => [b.id, b]));
    const targetPropsByCollection = new Map<string, PropertyDefRow[]>();
    for (const tp of targetPropDefs) {
      const arr = targetPropsByCollection.get(tp.collection_id) ?? [];
      arr.push(tp);
      targetPropsByCollection.set(tp.collection_id, arr);
    }

    const relPropTargetCol = new Map<string, string>();
    for (const relDef of referencedRelationDefs) {
      const cfg = RelationPropertyConfigSchema.safeParse(relDef.config ?? {});
      if (cfg.success) {
        relPropTargetCol.set(relDef.id, cfg.data.target_collection_id);
      }
    }

    for (const edge of edges) {
      const tb = targetBlockById.get(edge.target_row_id);
      if (!tb) continue;
      const targetColId = relPropTargetCol.get(edge.property_id);
      const tProps = targetColId ? (targetPropsByCollection.get(targetColId) ?? []) : [];
      const pageProps: Record<string, FormulaValue> = {};
      for (const tp of tProps) {
        const rawVal = extractRawBlockProp(tb, tp);
        pageProps[tp.name] = coerceDbValueToFormulaValue(tp, rawVal);
      }
      const page: FormulaPage = {
        kind: 'page',
        id: tb.id,
        title: tb.title,
        properties: pageProps,
      };
      let rowMap = relatedPagesByRowAndProp.get(edge.source_row_id);
      if (!rowMap) {
        rowMap = new Map();
        relatedPagesByRowAndProp.set(edge.source_row_id, rowMap);
      }
      const arr = rowMap.get(edge.property_id) ?? [];
      arr.push(page);
      rowMap.set(edge.property_id, arr);
    }
  }

  const evalOrder = analysis.valid ? analysis.evaluationOrder : formulaDefs.map((f) => f.id);
  const now = options.now ?? new Date();
  const timezone = options.timezone ?? 'UTC';

  for (const block of blocks) {
    const rowRollups = rollupsByRow?.get(block.id);
    const rowRelPages = relatedPagesByRowAndProp.get(block.id);
    const propValuesByName: Record<string, FormulaValue> = {};

    for (const def of propertyDefs) {
      if (def.type === 'formula') continue;
      const rawVal =
        def.type === 'rollup' ? (rowRollups?.[def.id] ?? null) : extractRawBlockProp(block, def);
      propValuesByName[def.name] = coerceDbValueToFormulaValue(def, rawVal, rowRelPages);
    }

    const rowFormulaOutputs: Record<string, FormulaValue> = {};
    for (const formulaId of evalOrder) {
      const def = formulaById.get(formulaId);
      const compiled = compiledById.get(formulaId);
      if (!def || !compiled) continue;
      if (!analysis.valid) {
        rowFormulaOutputs[formulaId] = null;
        propValuesByName[def.name] = null;
        continue;
      }
      const evalRes = evaluateCompiled(compiled, {
        properties: propValuesByName,
        now,
        timezone,
      });
      const val = evalRes.error ? null : evalRes.value;
      rowFormulaOutputs[formulaId] = val;
      propValuesByName[def.name] = val;
    }

    result.set(block.id, rowFormulaOutputs);
  }

  return result;
}

function extractRawBlockProp(block: BlockRow, propDef: PropertyDefRow): unknown {
  switch (propDef.type as PropertyType) {
    case 'title':
      return block.title;
    case 'created_time':
      return toIso(block.created_at);
    case 'created_by':
      return block.created_by ? { id: block.created_by, kind: 'user' } : null;
    case 'last_edited_time':
      return toIso(block.updated_at);
    case 'last_edited_by': {
      const editorId = block.updated_by ?? block.created_by;
      return editorId ? { id: editorId, kind: 'user' } : null;
    }
    default:
      return (block.properties ?? {})[propDef.id] ?? null;
  }
}

// ---------------------------------------------------------------------------
// Formula Filter & Sort Helpers for Query Engine
// ---------------------------------------------------------------------------

export function filterReferencesFormula(
  filter: DatabaseFilter | null,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): boolean {
  if (!filter) return false;
  if ('and' in filter) {
    return filter.and.some((child) => filterReferencesFormula(child, byId, byName));
  }
  if ('or' in filter) {
    return filter.or.some((child) => filterReferencesFormula(child, byId, byName));
  }
  const def = byId.get(filter.property_id) ?? byName.get(filter.property_id.toLowerCase());
  return def?.type === 'formula';
}

export function sortsReferenceFormula(
  sorts: readonly DatabaseSort[],
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): boolean {
  return sorts.some((s) => {
    const def = byId.get(s.property_id) ?? byName.get(s.property_id.toLowerCase());
    return def?.type === 'formula';
  });
}

function toComparableNumber(val: FormulaValue): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toComparableDateMs(val: FormulaValue): number | null {
  if (isDateValue(val)) {
    const ms = Date.parse(val.start);
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export function evaluateFilterTreeInMemory(
  filter: DatabaseFilter,
  rowProps: Readonly<Record<string, unknown>>,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): boolean {
  if ('and' in filter) {
    return filter.and.every((child) => evaluateFilterTreeInMemory(child, rowProps, byId, byName));
  }
  if ('or' in filter) {
    return filter.or.some((child) => evaluateFilterTreeInMemory(child, rowProps, byId, byName));
  }
  const def = byId.get(filter.property_id) ?? byName.get(filter.property_id.toLowerCase());
  if (!def) return false;
  const rawVal = rowProps[def.id] ?? null;
  const val: FormulaValue =
    def.type === 'formula' ? (rawVal as FormulaValue) : coerceDbValueToFormulaValue(def, rawVal);
  return matchesFormulaCondition(val, filter);
}

export function matchesFormulaCondition(val: FormulaValue, cond: FilterCondition): boolean {
  const op = cond.operator;
  const target = cond.value;

  switch (op) {
    case 'is_empty':
      return isFormulaEmpty(val);
    case 'is_not_empty':
      return !isFormulaEmpty(val);
    case 'equals': {
      if (typeof val === 'boolean') return val === Boolean(target);
      if (typeof val === 'number' && typeof target === 'number') return val === target;
      const sv = isRichTextValue(val) ? richTextToPlainText(val) : formatFormulaValue(val);
      return sv.toLowerCase() === String(target ?? '').toLowerCase();
    }
    case 'does_not_equal':
      return !matchesFormulaCondition(val, { ...cond, operator: 'equals' });
    case 'contains': {
      const sv = formatFormulaValue(val).toLowerCase();
      return sv.includes(String(target ?? '').toLowerCase());
    }
    case 'does_not_contain':
      return !matchesFormulaCondition(val, { ...cond, operator: 'contains' });
    case 'starts_with':
      return formatFormulaValue(val)
        .toLowerCase()
        .startsWith(String(target ?? '').toLowerCase());
    case 'ends_with':
      return formatFormulaValue(val)
        .toLowerCase()
        .endsWith(String(target ?? '').toLowerCase());
    case 'greater_than': {
      const a = toComparableNumber(val);
      const b = typeof target === 'number' ? target : Number(target);
      return a !== null && Number.isFinite(b) && a > b;
    }
    case 'greater_than_or_equal_to': {
      const a = toComparableNumber(val);
      const b = typeof target === 'number' ? target : Number(target);
      return a !== null && Number.isFinite(b) && a >= b;
    }
    case 'less_than': {
      const a = toComparableNumber(val);
      const b = typeof target === 'number' ? target : Number(target);
      return a !== null && Number.isFinite(b) && a < b;
    }
    case 'less_than_or_equal_to': {
      const a = toComparableNumber(val);
      const b = typeof target === 'number' ? target : Number(target);
      return a !== null && Number.isFinite(b) && a <= b;
    }
    case 'before': {
      const a = toComparableDateMs(val);
      const b = typeof target === 'string' ? Date.parse(target) : NaN;
      return a !== null && !Number.isNaN(b) && a < b;
    }
    case 'on_or_before': {
      const a = toComparableDateMs(val);
      const b = typeof target === 'string' ? Date.parse(target) : NaN;
      return a !== null && !Number.isNaN(b) && a <= b;
    }
    case 'after': {
      const a = toComparableDateMs(val);
      const b = typeof target === 'string' ? Date.parse(target) : NaN;
      return a !== null && !Number.isNaN(b) && a > b;
    }
    case 'on_or_after': {
      const a = toComparableDateMs(val);
      const b = typeof target === 'string' ? Date.parse(target) : NaN;
      return a !== null && !Number.isNaN(b) && a >= b;
    }
    default:
      return false;
  }
}

export function compareRowValuesForSort(
  aVal: FormulaValue,
  bVal: FormulaValue,
  direction: 'ascending' | 'descending',
  nulls: 'first' | 'last',
): number {
  const aNull = aVal === null || aVal === undefined;
  const bNull = bVal === null || bVal === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return nulls === 'first' ? -1 : 1;
  if (bNull) return nulls === 'first' ? 1 : -1;
  const cmp = compareFormulaValues(aVal, bVal);
  return direction === 'descending' ? -cmp : cmp;
}
