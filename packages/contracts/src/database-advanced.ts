import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// 1. Sub-Items Configuration (Paired Parent / Child Self-Relation)
// ---------------------------------------------------------------------------

export const SubItemsConfigSchema = z
  .object({
    enabled: z.boolean(),
    parent_property_id: uuidV7Schema,
    sub_item_property_id: uuidV7Schema,
  })
  .openapi('SubItemsConfig');
export type SubItemsConfig = z.infer<typeof SubItemsConfigSchema>;

export const EnableSubItemsRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    enabled: z.boolean().default(true),
    parent_property_name: z.string().trim().min(1).max(200).optional().default('Parent item'),
    sub_item_property_name: z.string().trim().min(1).max(200).optional().default('Sub-item'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('EnableSubItemsRequest');
export type EnableSubItemsRequest = z.infer<typeof EnableSubItemsRequestSchema>;

// ---------------------------------------------------------------------------
// 2. Dependencies Configuration (Blocking / Blocked by + 3 Notion Shift Modes)
// ---------------------------------------------------------------------------

export const DEPENDENCY_SHIFT_MODES = [
  'shift_only_when_overlapping',
  'shift_and_maintain_time',
  'do_not_shift',
] as const;

export const DependencyShiftModeSchema = z
  .enum(DEPENDENCY_SHIFT_MODES)
  .openapi('DependencyShiftMode');
export type DependencyShiftMode = z.infer<typeof DependencyShiftModeSchema>;

export const DependenciesConfigSchema = z
  .object({
    enabled: z.boolean(),
    blocking_property_id: uuidV7Schema,
    blocked_by_property_id: uuidV7Schema,
    date_property_id: uuidV7Schema.nullable(),
    shift_mode: DependencyShiftModeSchema.default('shift_only_when_overlapping'),
  })
  .openapi('DependenciesConfig');
export type DependenciesConfig = z.infer<typeof DependenciesConfigSchema>;

export const EnableDependenciesRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    enabled: z.boolean().default(true),
    blocking_property_name: z.string().trim().min(1).max(200).optional().default('Blocking'),
    blocked_by_property_name: z.string().trim().min(1).max(200).optional().default('Blocked by'),
    date_property_id: uuidV7Schema.nullable().optional(),
    shift_mode: DependencyShiftModeSchema.optional().default('shift_only_when_overlapping'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('EnableDependenciesRequest');
export type EnableDependenciesRequest = z.infer<typeof EnableDependenciesRequestSchema>;

export const UpdateDependenciesConfigRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    enabled: z.boolean().optional(),
    date_property_id: uuidV7Schema.nullable().optional(),
    shift_mode: DependencyShiftModeSchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateDependenciesConfigRequest');
export type UpdateDependenciesConfigRequest = z.infer<typeof UpdateDependenciesConfigRequestSchema>;

export const DependencyShiftEntrySchema = z
  .object({
    row_id: z.string().min(1),
    previous_start: z.string(),
    previous_end: z.string(),
    next_start: z.string(),
    next_end: z.string(),
    delta_days: z.number().int(),
  })
  .openapi('DependencyShiftEntry');
export type DependencyShiftEntry = z.infer<typeof DependencyShiftEntrySchema>;

// ---------------------------------------------------------------------------
// 3. Recurring Database Templates (pg-boss Cron + Timezone + @Today/@Now)
// ---------------------------------------------------------------------------

export const RECURRENCE_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const;

export const RecurrenceFrequencySchema = z
  .enum(RECURRENCE_FREQUENCIES)
  .openapi('RecurrenceFrequency');
export type RecurrenceFrequency = z.infer<typeof RecurrenceFrequencySchema>;

export const TemplateRecurrenceSchema = z
  .object({
    enabled: z.boolean().default(true),
    frequency: RecurrenceFrequencySchema,
    interval: z.number().int().min(1).max(365).default(1),
    /** 24-hour local wall-clock time `HH:mm` */
    time_of_day: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_of_day must be HH:mm (24h)')
      .default('09:00'),
    /** IANA timezone identifier, e.g. `UTC`, `America/New_York`, `Asia/Ho_Chi_Minh` */
    timezone: z.string().min(1).max(100).default('UTC'),
    /** 0 = Sunday .. 6 = Saturday (used when frequency === 'weekly') */
    days_of_week: z.array(z.number().int().min(0).max(6)).optional(),
    /** 1 .. 31 (used when frequency === 'monthly' or 'yearly') */
    day_of_month: z.number().int().min(1).max(31).optional(),
    /** 1 .. 12 (used when frequency === 'yearly') */
    month_of_year: z.number().int().min(1).max(12).optional(),
    /** Optional ISO date `YYYY-MM-DD` before which the schedule will not run */
    starts_at: z.string().nullable().optional(),
    /** Computed 5-field cron expression used by pg-boss */
    cron_expression: z.string().optional(),
    /** ISO timestamp of next scheduled execution */
    next_run_at: z.string().datetime().nullable().optional(),
    /** ISO timestamp of last completed execution */
    last_run_at: z.string().datetime().nullable().optional(),
  })
  .openapi('TemplateRecurrence');
export type TemplateRecurrence = z.infer<typeof TemplateRecurrenceSchema>;

export const UpdateTemplateRecurrenceRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    recurrence: TemplateRecurrenceSchema.nullable(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateTemplateRecurrenceRequest');
export type UpdateTemplateRecurrenceRequest = z.infer<typeof UpdateTemplateRecurrenceRequestSchema>;

// ---------------------------------------------------------------------------
// 4. Customizable Row Page Layouts (Max 4 Pinned Props + Sections/Tabs + Side Panel)
// ---------------------------------------------------------------------------

export const PageLayoutSectionSchema = z
  .object({
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(120),
    property_ids: z.array(z.string().min(1)),
    collapsed_by_default: z.boolean().optional().default(false),
  })
  .openapi('PageLayoutSection');
export type PageLayoutSection = z.infer<typeof PageLayoutSectionSchema>;

export const PageLayoutSidePanelModuleSchema = z
  .object({
    id: z.string().min(1).max(100),
    type: z.enum(['backlinks', 'comments', 'related_db_view']),
    title: z.string().trim().min(1).max(120),
    enabled: z.boolean().default(true),
    relation_property_id: z.string().min(1).nullable().optional(),
    target_collection_id: z.string().min(1).nullable().optional(),
  })
  .openapi('PageLayoutSidePanelModule');
export type PageLayoutSidePanelModule = z.infer<typeof PageLayoutSidePanelModuleSchema>;

export const PageLayoutConfigSchema = z
  .object({
    /** Up to 4 properties pinned to the compact top bar of every row page */
    pinned_property_ids: z.array(z.string().min(1)).max(4).default([]),
    /** Collapsible sections or tabs organizing remaining properties */
    sections: z.array(PageLayoutSectionSchema).default([]),
    /** When true, sections render as switchable tabs instead of stacked collapsible sections */
    use_tabs: z.boolean().default(false),
    /** Configurable right side-panel modules (backlinks, comments, related DB views) */
    side_panel_modules: z.array(PageLayoutSidePanelModuleSchema).default([]),
  })
  .openapi('PageLayoutConfig');
export type PageLayoutConfig = z.infer<typeof PageLayoutConfigSchema>;

export const UpdatePageLayoutRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    page_layout: PageLayoutConfigSchema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdatePageLayoutRequest');
export type UpdatePageLayoutRequest = z.infer<typeof UpdatePageLayoutRequestSchema>;

// ---------------------------------------------------------------------------
// 5. Pure Deterministic Timeline Dependency Auto-Shift Engine (Shared SSoT)
// ---------------------------------------------------------------------------

export interface DateRangeInput {
  start: string;
  end?: string | null;
}

export interface DependencyGraphRow {
  id: string;
  dateRange: DateRangeInput | null;
  /** Row IDs that this row is blocking (`Blocking` relation targets) */
  blockingIds: readonly string[];
}

const MS_PER_DAY = 86_400_000;

function parseYmdUtc(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatYmdUtc(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addUtcDays(d: Date, deltaDays: number): Date {
  return new Date(d.getTime() + deltaDays * MS_PER_DAY);
}

function diffUtcDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / MS_PER_DAY);
}

/**
 * Computes Notion-compatible automatic date shifts for downstream `Blocking -> Blocked by`
 * dependency chains when `changedRowId`'s date range moves from `previousRange` to `nextRange`.
 *
 * - `do_not_shift`: returns `[]`
 * - `shift_only_when_overlapping`: shifts blocked row `B` forward only when `B.start <= A.nextEnd`,
 *   setting `B.start = A.nextEnd + 1 day` while preserving `B`'s duration, and cascades transitively.
 * - `shift_and_maintain_time`: shifts every downstream blocked row `B` by `deltaDays = nextEnd - prevEnd`
 *   (preserving the exact buffer gap between items and each row's duration), and cascades transitively.
 *
 * Strictly cycle-safe: tracks visited edges/nodes so circular dependencies terminate cleanly.
 */
export function computeDependencyDateShifts(params: {
  changedRowId: string;
  previousRange: DateRangeInput | null;
  nextRange: DateRangeInput | null;
  shiftMode: DependencyShiftMode;
  rows: readonly DependencyGraphRow[];
}): DependencyShiftEntry[] {
  const { changedRowId, previousRange, nextRange, shiftMode, rows } = params;
  if (shiftMode === 'do_not_shift' || !nextRange?.start) {
    return [];
  }

  const nextStartDate = parseYmdUtc(nextRange.start);
  const nextEndDate = parseYmdUtc(nextRange.end ?? nextRange.start) ?? nextStartDate;
  if (!nextStartDate || !nextEndDate) {
    return [];
  }

  const prevStartDate = previousRange?.start ? parseYmdUtc(previousRange.start) : null;
  const prevEndDate = previousRange?.end
    ? parseYmdUtc(previousRange.end)
    : prevStartDate;

  const rowMap = new Map<string, DependencyGraphRow>(rows.map((r) => [r.id, r]));
  const workingRanges = new Map<string, { start: Date; end: Date }>();
  for (const r of rows) {
    if (r.dateRange?.start) {
      const s = parseYmdUtc(r.dateRange.start);
      const e = parseYmdUtc(r.dateRange.end ?? r.dateRange.start) ?? s;
      if (s && e) {
        workingRanges.set(r.id, { start: s, end: e.getTime() < s.getTime() ? s : e });
      }
    }
  }

  // Record original ranges for diff output
  const originalRanges = new Map<string, { start: Date; end: Date }>();
  for (const [id, range] of workingRanges.entries()) {
    originalRanges.set(id, { start: range.start, end: range.end });
  }
  workingRanges.set(changedRowId, { start: nextStartDate, end: nextEndDate });

  const shiftedOrder: string[] = [];
  const shiftedSet = new Set<string>();

  if (shiftMode === 'shift_and_maintain_time') {
    const baseDeltaDays =
      prevEndDate !== null
        ? diffUtcDays(nextEndDate, prevEndDate)
        : prevStartDate !== null
          ? diffUtcDays(nextStartDate, prevStartDate)
          : 0;
    if (baseDeltaDays === 0) {
      return [];
    }

    const visited = new Set<string>([changedRowId]);
    const queue: string[] = [changedRowId];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const currentRow = rowMap.get(currentId);
      if (!currentRow) continue;

      for (const targetId of currentRow.blockingIds) {
        if (visited.has(targetId)) continue;
        visited.add(targetId);

        const targetRange = workingRanges.get(targetId);
        if (targetRange) {
          const newStart = addUtcDays(targetRange.start, baseDeltaDays);
          const newEnd = addUtcDays(targetRange.end, baseDeltaDays);
          workingRanges.set(targetId, { start: newStart, end: newEnd });
          if (!shiftedSet.has(targetId)) {
            shiftedSet.add(targetId);
            shiftedOrder.push(targetId);
          }
        }
        queue.push(targetId);
      }
    }
  } else if (shiftMode === 'shift_only_when_overlapping') {
    // BFS propagation; prevent infinite loops on cycles by capping visits per node
    const visitCounts = new Map<string, number>();
    const maxVisits = Math.max(2, rows.length + 1);
    const queue: string[] = [changedRowId];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const currentRow = rowMap.get(currentId);
      const currentRange = workingRanges.get(currentId);
      if (!currentRow || !currentRange) continue;

      for (const targetId of currentRow.blockingIds) {
        if (targetId === changedRowId) continue;
        const count = visitCounts.get(targetId) ?? 0;
        if (count >= maxVisits) continue;

        const targetRange = workingRanges.get(targetId);
        if (!targetRange) continue;

        // Overlap exists when blocked row starts on or before blocking row ends
        if (targetRange.start.getTime() <= currentRange.end.getTime()) {
          const durationDays = Math.max(0, diffUtcDays(targetRange.end, targetRange.start));
          const newStart = addUtcDays(currentRange.end, 1);
          const newEnd = addUtcDays(newStart, durationDays);
          if (newStart.getTime() !== targetRange.start.getTime()) {
            workingRanges.set(targetId, { start: newStart, end: newEnd });
            visitCounts.set(targetId, count + 1);
            if (!shiftedSet.has(targetId)) {
              shiftedSet.add(targetId);
              shiftedOrder.push(targetId);
            }
            queue.push(targetId);
          }
        }
      }
    }
  }

  const results: DependencyShiftEntry[] = [];
  for (const rowId of shiftedOrder) {
    const orig = originalRanges.get(rowId);
    const next = workingRanges.get(rowId);
    if (!orig || !next) continue;
    const deltaDays = diffUtcDays(next.start, orig.start);
    if (deltaDays === 0) continue;
    results.push({
      row_id: rowId,
      previous_start: formatYmdUtc(orig.start),
      previous_end: formatYmdUtc(orig.end),
      next_start: formatYmdUtc(next.start),
      next_end: formatYmdUtc(next.end),
      delta_days: deltaDays,
    });
  }

  return results;
}
