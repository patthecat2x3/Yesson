import {
  type DateRangeInput,
  type DependenciesConfig,
  type DependencyGraphRow,
  type DependencyShiftEntry,
  computeDependencyDateShifts,
} from '@yesson/contracts';
import type { Transaction } from 'kysely';
import type { Database } from '../../db/types.js';

export function extractDateRangeFromPropertyValue(value: unknown): DateRangeInput | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return { start: trimmed.slice(0, 10), end: trimmed.slice(0, 10) };
  }
  if (typeof value === 'object' && 'start' in value) {
    const obj = value as { start?: unknown; end?: unknown };
    if (typeof obj.start !== 'string' || !obj.start.trim()) return null;
    const start = obj.start.trim().slice(0, 10);
    const end =
      typeof obj.end === 'string' && obj.end.trim() ? obj.end.trim().slice(0, 10) : start;
    return { start, end };
  }
  return null;
}

export function buildShiftedDatePropertyValue(
  existingValue: unknown,
  nextStart: string,
  nextEnd: string,
): Record<string, unknown> {
  const base =
    existingValue && typeof existingValue === 'object' && !Array.isArray(existingValue)
      ? { ...(existingValue as Record<string, unknown>) }
      : {};
  return {
    ...base,
    start: nextStart,
    end: nextEnd === nextStart && !base['end'] ? null : nextEnd,
  };
}

/**
 * Applies Notion-compatible automatic date shifts to downstream `Blocking -> Blocked by`
 * rows inside the caller's database transaction when a row's tracked date property changes.
 */
export async function applyDependencyAutoShifts(
  trx: Transaction<Database>,
  params: {
    workspaceId: string;
    collectionBlockId: string;
    dependenciesConfig: DependenciesConfig;
    changedRowId: string;
    previousDateValue: unknown;
    nextDateValue: unknown;
    actorId: string | null;
  },
): Promise<DependencyShiftEntry[]> {
  const {
    workspaceId,
    collectionBlockId,
    dependenciesConfig,
    changedRowId,
    previousDateValue,
    nextDateValue,
    actorId,
  } = params;

  if (
    !dependenciesConfig.enabled ||
    !dependenciesConfig.date_property_id ||
    dependenciesConfig.shift_mode === 'do_not_shift'
  ) {
    return [];
  }

  const previousRange = extractDateRangeFromPropertyValue(previousDateValue);
  const nextRange = extractDateRangeFromPropertyValue(nextDateValue);
  if (!nextRange) {
    return [];
  }

  // Load all active rows in the collection
  const rowRecords = await trx
    .selectFrom('block')
    .select(['id', 'properties'])
    .where('workspace_id', '=', workspaceId)
    .where('parent_id', '=', collectionBlockId)
    .where('type', '=', 'row')
    .where('deleted_at', 'is', null)
    .execute();

  if (rowRecords.length <= 1) {
    return [];
  }

  // Load all outgoing Blocking edges for this collection
  const edges = await trx
    .selectFrom('relation_edge')
    .select(['source_row_id', 'target_row_id'])
    .where('workspace_id', '=', workspaceId)
    .where('property_id', '=', dependenciesConfig.blocking_property_id)
    .execute();

  if (edges.length === 0) {
    return [];
  }

  const blockingMap = new Map<string, string[]>();
  for (const edge of edges) {
    const list = blockingMap.get(edge.source_row_id) ?? [];
    list.push(edge.target_row_id);
    blockingMap.set(edge.source_row_id, list);
  }

  const datePropId = dependenciesConfig.date_property_id;
  const rowPropsById = new Map<string, Record<string, unknown>>();
  const graphRows: DependencyGraphRow[] = rowRecords.map((r) => {
    const props = (r.properties ?? {}) as Record<string, unknown>;
    rowPropsById.set(r.id, props);
    return {
      id: r.id,
      dateRange: extractDateRangeFromPropertyValue(props[datePropId]),
      blockingIds: blockingMap.get(r.id) ?? [],
    };
  });

  const shifts = computeDependencyDateShifts({
    changedRowId,
    previousRange,
    nextRange,
    shiftMode: dependenciesConfig.shift_mode,
    rows: graphRows,
  });

  if (shifts.length === 0) {
    return [];
  }

  const now = new Date();
  for (const shift of shifts) {
    const existingProps = { ...(rowPropsById.get(shift.row_id) ?? {}) };
    existingProps[datePropId] = buildShiftedDatePropertyValue(
      existingProps[datePropId],
      shift.next_start,
      shift.next_end,
    );

    await trx
      .updateTable('block')
      .set({
        properties: JSON.stringify(existingProps),
        updated_by: actorId,
        updated_at: now,
      })
      .where('id', '=', shift.row_id)
      .where('workspace_id', '=', workspaceId)
      .execute();
  }

  return shifts;
}
