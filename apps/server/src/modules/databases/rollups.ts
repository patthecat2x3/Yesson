import {
  type PropertyType,
  RelationPropertyConfigSchema,
  type RollupFunction,
  type RollupPropertyConfig,
  RollupPropertyConfigSchema,
} from '@yesson/contracts';
import { type Kysely, type RawBuilder, type Transaction, sql } from 'kysely';
import type { Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';

export interface RollupTargetRowSnapshot {
  id: string;
  title: string;
  properties: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
  created_by: string | null;
  updated_by: string | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function extractRowPropertyValue(
  row: RollupTargetRowSnapshot,
  propDef: Pick<PropertyDefRow, 'id' | 'type'>,
): unknown {
  switch (propDef.type as PropertyType) {
    case 'title':
      return row.title;
    case 'created_time':
      return toIso(row.created_at);
    case 'created_by':
      return row.created_by ? { id: row.created_by, kind: 'user' } : null;
    case 'last_edited_time':
      return toIso(row.updated_at);
    case 'last_edited_by': {
      const editorId = row.updated_by ?? row.created_by;
      return editorId ? { id: editorId, kind: 'user' } : null;
    }
    default:
      return (row.properties ?? {})[propDef.id] ?? null;
  }
}

export function isPropertyValueEmpty(type: PropertyType, value: unknown): boolean {
  if (type === 'checkbox') {
    return false;
  }
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'string') {
    return value.trim() === '';
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return false;
}

function extractNumericValue(type: PropertyType, value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (
    type === 'unique_id' &&
    value &&
    typeof value === 'object' &&
    'number' in value &&
    typeof (value as { number: unknown }).number === 'number'
  ) {
    return (value as { number: number }).number;
  }
  return null;
}

function extractDateBounds(
  type: PropertyType,
  value: unknown,
): { startMs: number; startIso: string; endMs: number; endIso: string } | null {
  if (!value) {
    return null;
  }
  if (type === 'date' && typeof value === 'object' && 'start' in value) {
    const startRaw = (value as { start: unknown }).start;
    const endRaw = (value as { end?: unknown }).end;
    if (typeof startRaw !== 'string') {
      return null;
    }
    const startMs = Date.parse(startRaw);
    if (Number.isNaN(startMs)) {
      return null;
    }
    const endStr = typeof endRaw === 'string' && endRaw.trim() !== '' ? endRaw : startRaw;
    const endMs = Date.parse(endStr);
    return {
      startMs,
      startIso: startRaw,
      endMs: Number.isNaN(endMs) ? startMs : endMs,
      endIso: Number.isNaN(endMs) ? startRaw : endStr,
    };
  }
  if ((type === 'created_time' || type === 'last_edited_time') && typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      return null;
    }
    return { startMs: ms, startIso: value, endMs: ms, endIso: value };
  }
  return null;
}

function canonicalItemKey(item: unknown): string {
  if (item === null || item === undefined) return 'null';
  if (typeof item === 'string') return `s:${item}`;
  if (typeof item === 'number') return `n:${item}`;
  if (typeof item === 'boolean') return `b:${item}`;
  if (
    typeof item === 'object' &&
    'id' in item &&
    typeof (item as { id: unknown }).id === 'string'
  ) {
    return `id:${(item as { id: string }).id}`;
  }
  return `j:${JSON.stringify(item)}`;
}

function flattenIndividualValues(type: PropertyType, values: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const val of values) {
    if (isPropertyValueEmpty(type, val)) {
      continue;
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item !== null && item !== undefined) {
          out.push(item);
        }
      }
    } else {
      out.push(val);
    }
  }
  return out;
}

/**
 * Pure evaluator for all 21 Notion rollup functions over a related row set.
 */
export function computeRollupFunction(
  fn: RollupFunction,
  targetPropType: PropertyType,
  rawValues: readonly unknown[],
): unknown {
  const total = rawValues.length;

  switch (fn) {
    case 'count_all':
      return total;

    case 'show_original':
      return flattenIndividualValues(targetPropType, rawValues);

    case 'show_unique': {
      const flat = flattenIndividualValues(targetPropType, rawValues);
      const seen = new Set<string>();
      const unique: unknown[] = [];
      for (const item of flat) {
        const key = canonicalItemKey(item);
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(item);
        }
      }
      return unique;
    }

    case 'count_values':
      return flattenIndividualValues(targetPropType, rawValues).length;

    case 'count_unique': {
      const flat = flattenIndividualValues(targetPropType, rawValues);
      const seen = new Set<string>();
      for (const item of flat) {
        seen.add(canonicalItemKey(item));
      }
      return seen.size;
    }

    case 'count_empty': {
      let emptyCount = 0;
      for (const val of rawValues) {
        if (isPropertyValueEmpty(targetPropType, val)) {
          emptyCount += 1;
        }
      }
      return emptyCount;
    }

    case 'count_not_empty': {
      let nonEmptyCount = 0;
      for (const val of rawValues) {
        if (!isPropertyValueEmpty(targetPropType, val)) {
          nonEmptyCount += 1;
        }
      }
      return nonEmptyCount;
    }

    case 'percent_empty': {
      if (total === 0) return 0;
      let emptyCount = 0;
      for (const val of rawValues) {
        if (isPropertyValueEmpty(targetPropType, val)) {
          emptyCount += 1;
        }
      }
      return emptyCount / total;
    }

    case 'percent_not_empty': {
      if (total === 0) return 0;
      let nonEmptyCount = 0;
      for (const val of rawValues) {
        if (!isPropertyValueEmpty(targetPropType, val)) {
          nonEmptyCount += 1;
        }
      }
      return nonEmptyCount / total;
    }

    case 'sum':
    case 'average':
    case 'median':
    case 'min':
    case 'max':
    case 'range': {
      const nums: number[] = [];
      for (const val of rawValues) {
        const n = extractNumericValue(targetPropType, val);
        if (n !== null) {
          nums.push(n);
        }
      }
      if (nums.length === 0) {
        return fn === 'sum' ? 0 : null;
      }
      if (fn === 'sum') {
        return nums.reduce((acc, n) => acc + n, 0);
      }
      if (fn === 'average') {
        return nums.reduce((acc, n) => acc + n, 0) / nums.length;
      }
      const sorted = [...nums].sort((a, b) => a - b);
      if (fn === 'min') {
        return sorted[0]!;
      }
      if (fn === 'max') {
        return sorted[sorted.length - 1]!;
      }
      if (fn === 'range') {
        return sorted[sorted.length - 1]! - sorted[0]!;
      }
      // median
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    }

    case 'earliest_date':
    case 'latest_date':
    case 'date_range': {
      let earliest: { ms: number; iso: string } | null = null;
      let latest: { ms: number; iso: string } | null = null;
      for (const val of rawValues) {
        const bounds = extractDateBounds(targetPropType, val);
        if (!bounds) continue;
        if (!earliest || bounds.startMs < earliest.ms) {
          earliest = { ms: bounds.startMs, iso: bounds.startIso };
        }
        if (!latest || bounds.endMs > latest.ms) {
          latest = { ms: bounds.endMs, iso: bounds.endIso };
        }
      }
      if (!earliest || !latest) {
        return null;
      }
      if (fn === 'earliest_date') return earliest.iso;
      if (fn === 'latest_date') return latest.iso;
      return { start: earliest.iso, end: latest.iso };
    }

    case 'checked': {
      let checked = 0;
      for (const val of rawValues) {
        if (val === true) checked += 1;
      }
      return checked;
    }

    case 'unchecked': {
      let unchecked = 0;
      for (const val of rawValues) {
        if (val !== true) unchecked += 1;
      }
      return unchecked;
    }

    case 'percent_checked': {
      if (total === 0) return 0;
      let checked = 0;
      for (const val of rawValues) {
        if (val === true) checked += 1;
      }
      return checked / total;
    }
  }
}

/**
 * Validates that a rollup property references a valid `relation` property on the same
 * collection and a valid non-rollup target property on the relation's target collection.
 */
export async function validateRollupConfig(
  trx: Transaction<Database>,
  workspaceId: string,
  collectionId: string,
  config: RollupPropertyConfig,
): Promise<void> {
  const relationProp = await trx
    .selectFrom('property_def')
    .selectAll()
    .where('id', '=', config.relation_property_id)
    .where('collection_id', '=', collectionId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();

  if (!relationProp || relationProp.type !== 'relation') {
    throw new HttpError(
      400,
      'validation_error',
      `Rollup relation_property_id ${config.relation_property_id} must reference a relation property in the same collection`,
    );
  }

  const relCfg = RelationPropertyConfigSchema.safeParse(relationProp.config ?? {});
  if (!relCfg.success) {
    throw new HttpError(
      400,
      'validation_error',
      'Referenced relation property has invalid configuration',
    );
  }

  const targetProp = await trx
    .selectFrom('property_def')
    .select(['id', 'type'])
    .where('id', '=', config.rollup_property_id)
    .where('collection_id', '=', relCfg.data.target_collection_id)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();

  if (!targetProp) {
    throw new HttpError(
      400,
      'validation_error',
      `Rollup target property ${config.rollup_property_id} not found in target collection ${relCfg.data.target_collection_id}`,
    );
  }

  if (targetProp.type === 'rollup') {
    throw new HttpError(
      400,
      'validation_error',
      'Rollup properties cannot roll up another rollup property',
    );
  }
}

/**
 * Zero-N+1 batched rollup evaluator.
 * Executes at most 2 SQL queries regardless of row count or rollup property count:
 *   1. Batch-fetch all referenced target `property_def`s.
 *   2. Batch-fetch all `relation_edge` JOIN target `block` rows for the entire row batch.
 */
export async function evaluateRollupsForRows(
  executor: Kysely<Database> | Transaction<Database>,
  workspaceId: string,
  rowIds: readonly string[],
  propertyDefs: readonly PropertyDefRow[],
  readableBlocksSubquery?: RawBuilder<unknown>,
): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  if (rowIds.length === 0) {
    return result;
  }

  const rollupSpecs: Array<{ propId: string; config: RollupPropertyConfig }> = [];
  const relationPropIds = new Set<string>();
  const targetPropIds = new Set<string>();

  for (const def of propertyDefs) {
    if (def.type !== 'rollup') continue;
    const parsed = RollupPropertyConfigSchema.safeParse(def.config ?? {});
    if (!parsed.success) continue;
    rollupSpecs.push({ propId: def.id, config: parsed.data });
    relationPropIds.add(parsed.data.relation_property_id);
    targetPropIds.add(parsed.data.rollup_property_id);
  }

  if (rollupSpecs.length === 0) {
    return result;
  }

  // Query 1: Batch-fetch all target property definitions
  const targetPropDefs = await executor
    .selectFrom('property_def')
    .select(['id', 'type', 'config'])
    .where('workspace_id', '=', workspaceId)
    .where('id', 'in', [...targetPropIds])
    .execute();

  const targetPropMap = new Map(targetPropDefs.map((p) => [p.id, p]));

  // Query 2: Batch-fetch all related target rows for the entire batch in ONE query
  let edgesQuery = executor
    .selectFrom('relation_edge as re')
    .innerJoin('block as tgt', (join) =>
      join
        .onRef('tgt.id', '=', 're.target_row_id')
        .onRef('tgt.workspace_id', '=', 're.workspace_id'),
    )
    .select([
      're.source_row_id',
      're.property_id as relation_property_id',
      'tgt.id as target_id',
      'tgt.title as target_title',
      'tgt.properties as target_properties',
      'tgt.created_at as target_created_at',
      'tgt.updated_at as target_updated_at',
      'tgt.created_by as target_created_by',
      'tgt.updated_by as target_updated_by',
    ])
    .where('re.workspace_id', '=', workspaceId)
    .where('re.property_id', 'in', [...relationPropIds])
    .where('re.source_row_id', 'in', [...rowIds])
    .where('tgt.deleted_at', 'is', null);

  if (readableBlocksSubquery) {
    edgesQuery = edgesQuery.where(sql<boolean>`tgt.id IN ${readableBlocksSubquery}`);
  }

  const joinedEdges = await edgesQuery
    .orderBy(sql`re.sort_key COLLATE "C"`, 'asc')
    .orderBy('re.target_row_id', 'asc')
    .execute();

  // Group related row snapshots by `${sourceRowId}:${relationPropertyId}`
  const grouped = new Map<string, RollupTargetRowSnapshot[]>();
  for (const edge of joinedEdges) {
    const key = `${edge.source_row_id}:${edge.relation_property_id}`;
    const list = grouped.get(key) ?? [];
    list.push({
      id: edge.target_id,
      title: edge.target_title,
      properties: (edge.target_properties ?? {}) as Record<string, unknown>,
      created_at: edge.target_created_at,
      updated_at: edge.target_updated_at,
      created_by: edge.target_created_by,
      updated_by: edge.target_updated_by,
    });
    grouped.set(key, list);
  }

  for (const rowId of rowIds) {
    const rowRollups: Record<string, unknown> = {};
    for (const spec of rollupSpecs) {
      const targetProp = targetPropMap.get(spec.config.rollup_property_id);
      if (!targetProp) {
        rowRollups[spec.propId] = null;
        continue;
      }
      const relatedRows = grouped.get(`${rowId}:${spec.config.relation_property_id}`) ?? [];
      const extractedValues = relatedRows.map((targetRow) =>
        extractRowPropertyValue(targetRow, targetProp),
      );
      rowRollups[spec.propId] = computeRollupFunction(
        spec.config.function,
        targetProp.type as PropertyType,
        extractedValues,
      );
    }
    result.set(rowId, rowRollups);
  }

  return result;
}
