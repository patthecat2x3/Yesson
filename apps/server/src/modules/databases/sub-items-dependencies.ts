import {
  type DateRangeInput,
  type DependenciesConfig,
  type DependencyGraphRow,
  type DependencyShiftEntry,
  computeDependencyDateShifts,
} from '@yesson/contracts';
import { type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import type { PermissionsService } from '../permissions/service.js';

const MAX_DEPENDENCY_TRAVERSAL_ROWS = 500;
const MAX_DEPENDENCY_TRAVERSAL_DEPTH = 50;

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
    const end = typeof obj.end === 'string' && obj.end.trim() ? obj.end.trim().slice(0, 10) : start;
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
 *
 * Security & scalability guarantees (BUG-035):
 * - Bounded traversal (max 500 downstream rows / depth 50) instead of scanning all collection rows.
 * - Strictly skips and never mutates locked rows (`is_locked = true`) or rows the actor lacks
 *   `edit_content` permission on (including `restrict_access = true` restricted rows).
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
    permissionsService?: PermissionsService;
    enforceAcl?: boolean;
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
    permissionsService,
    enforceAcl,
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

  // Bounded traversal of reachable downstream `Blocking` edges from `changedRowId`
  const reachableEdgesResult = await sql<{ source_row_id: string; target_row_id: string }>`
    WITH RECURSIVE dep_walk(source_row_id, target_row_id, depth, path) AS (
      SELECT
        e.source_row_id,
        e.target_row_id,
        1 AS depth,
        ARRAY[e.source_row_id, e.target_row_id] AS path
      FROM relation_edge e
      WHERE e.workspace_id = ${workspaceId}::uuid
        AND e.property_id = ${dependenciesConfig.blocking_property_id}::uuid
        AND e.source_row_id = ${changedRowId}::uuid
      UNION ALL
      SELECT
        e.source_row_id,
        e.target_row_id,
        w.depth + 1,
        w.path || e.target_row_id
      FROM relation_edge e
      INNER JOIN dep_walk w ON e.source_row_id = w.target_row_id
      WHERE e.workspace_id = ${workspaceId}::uuid
        AND e.property_id = ${dependenciesConfig.blocking_property_id}::uuid
        AND w.depth < ${MAX_DEPENDENCY_TRAVERSAL_DEPTH}
        AND NOT (e.target_row_id = ANY(w.path))
    )
    SELECT DISTINCT source_row_id, target_row_id
    FROM dep_walk
    LIMIT ${MAX_DEPENDENCY_TRAVERSAL_ROWS}
  `.execute(trx);

  const edges = reachableEdgesResult.rows;
  if (edges.length === 0) {
    return [];
  }

  const candidateRowIds = new Set<string>([changedRowId]);
  for (const edge of edges) {
    candidateRowIds.add(edge.source_row_id);
    candidateRowIds.add(edge.target_row_id);
  }

  // Load ONLY the bounded set of reachable rows in this collection
  const rowRecords = await trx
    .selectFrom('block')
    .select(['id', 'properties', 'is_locked', 'restrict_access'])
    .where('workspace_id', '=', workspaceId)
    .where('parent_id', '=', collectionBlockId)
    .where('type', '=', 'row')
    .where('deleted_at', 'is', null)
    .where('id', 'in', Array.from(candidateRowIds))
    .execute();

  if (rowRecords.length <= 1) {
    return [];
  }

  // Determine which downstream rows are unlocked and editable by the caller
  const allowedDownstreamIds = new Set<string>([changedRowId]);
  for (const r of rowRecords) {
    if (r.id === changedRowId) continue;
    if (r.is_locked) continue;

    if (permissionsService && enforceAcl !== false) {
      const canEdit = await permissionsService.can(workspaceId, r.id, actorId, 'edit_content');
      if (!canEdit) continue;
    } else if (r.restrict_access) {
      continue;
    }
    allowedDownstreamIds.add(r.id);
  }

  if (allowedDownstreamIds.size <= 1) {
    return [];
  }

  // Filter edges so locked or restricted downstream rows are neither mutated nor cascaded through
  const blockingMap = new Map<string, string[]>();
  for (const edge of edges) {
    if (
      !allowedDownstreamIds.has(edge.source_row_id) ||
      !allowedDownstreamIds.has(edge.target_row_id)
    ) {
      continue;
    }
    const list = blockingMap.get(edge.source_row_id) ?? [];
    list.push(edge.target_row_id);
    blockingMap.set(edge.source_row_id, list);
  }

  const datePropId = dependenciesConfig.date_property_id;
  const rowPropsById = new Map<string, Record<string, unknown>>();
  const graphRows: DependencyGraphRow[] = [];
  for (const r of rowRecords) {
    if (!allowedDownstreamIds.has(r.id)) continue;
    const props = (r.properties ?? {}) as Record<string, unknown>;
    rowPropsById.set(r.id, props);
    graphRows.push({
      id: r.id,
      dateRange: extractDateRangeFromPropertyValue(props[datePropId]),
      blockingIds: blockingMap.get(r.id) ?? [],
    });
  }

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
  const appliedShifts: DependencyShiftEntry[] = [];
  for (const shift of shifts) {
    if (!allowedDownstreamIds.has(shift.row_id) || shift.row_id === changedRowId) {
      continue;
    }
    const existingProps = { ...(rowPropsById.get(shift.row_id) ?? {}) };
    existingProps[datePropId] = buildShiftedDatePropertyValue(
      existingProps[datePropId],
      shift.next_start,
      shift.next_end,
    );

    const updated = await trx
      .updateTable('block')
      .set({
        properties: JSON.stringify(existingProps),
        updated_by: actorId,
        updated_at: now,
      })
      .where('id', '=', shift.row_id)
      .where('workspace_id', '=', workspaceId)
      .where('is_locked', '=', false)
      .returning('id')
      .executeTakeFirst();

    if (updated) {
      appliedShifts.push(shift);
    }
  }

  return appliedShifts;
}
