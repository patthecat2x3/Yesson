import { performance } from 'node:perf_hooks';
import {
  type DatabaseFilter,
  type DatabaseGroupBy,
  type DatabaseQueryRequest,
  type DatabaseQueryResponse,
  type DatabaseRow,
  type DatabaseSort,
  type FilterCondition,
  type PropertyType,
  type QueryGroupBucket,
  RelativeDateValueSchema,
  SelectPropertyConfigSchema,
  StatusGroupKeySchema,
  StatusPropertyConfigSchema,
  type SummaryCalculation,
  isUuidV7,
  uuidV7Schema,
} from '@yesson/contracts';
import { type FormulaValue } from '@yesson/formula';
import { type Kysely, type RawBuilder, sql } from 'kysely';
import type { BlockRow, CollectionRow, Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import {
  coerceDbValueToFormulaValue,
  compareRowValuesForSort,
  evaluateFilterTreeInMemory,
  evaluateFormulasForRows,
  filterReferencesFormula,
  sortsReferenceFormula,
} from './formulas.js';
import { evaluateRollupsForRows } from './rollups.js';
import { serializeDatabaseRow } from './service.js';

const UUID_LITERAL_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILTER_DEPTH = 12;

function assertSafeUuidLiteral(id: string): string {
  if (!UUID_LITERAL_RE.test(id)) {
    throw new HttpError(400, 'validation_error', `Invalid property identifier "${id}"`);
  }
  return id;
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function resolvePropertyDef(
  key: string,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): PropertyDefRow {
  const def = byId.get(key) ?? byName.get(key.toLowerCase());
  if (!def) {
    throw new HttpError(400, 'validation_error', `Unknown property "${key}" in query`);
  }
  return def;
}

function resolveOptionIdFromConfig(propDef: PropertyDefRow, raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new HttpError(
      400,
      'validation_error',
      `Filter on "${propDef.name}" requires a non-empty option id or name`,
    );
  }
  const trimmed = raw.trim();
  const cfg =
    propDef.type === 'status'
      ? StatusPropertyConfigSchema.safeParse(propDef.config ?? {})
      : SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (cfg.success) {
    const byId = cfg.data.options.find((o) => o.id === trimmed);
    if (byId) return byId.id;
    const byName = cfg.data.options.find((o) => o.name.toLowerCase() === trimmed.toLowerCase());
    if (byName) return byName.id;
  }
  return trimmed;
}

// ---------------------------------------------------------------------------
// Typed SQL Expressions (Matches ADR-0007 Partial Expression B-Tree Indexes)
// ---------------------------------------------------------------------------

function numberPropExpr(propId: string): RawBuilder<number | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(
    `(CASE WHEN jsonb_typeof(block.properties->'${safeId}') = 'number' THEN (block.properties->>'${safeId}')::double precision ELSE NULL END)`,
  );
}

function uniqueIdNumberExpr(propId: string): RawBuilder<number | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(
    `(CASE WHEN jsonb_typeof(block.properties->'${safeId}'->'number') = 'number' THEN (block.properties->'${safeId}'->>'number')::double precision ELSE NULL END)`,
  );
}

function dateStartExpr(propId: string): RawBuilder<string | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(`(block.properties->'${safeId}'->>'start')`);
}

function dateEndOrStartExpr(propId: string): RawBuilder<string | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(
    `COALESCE(NULLIF(block.properties->'${safeId}'->>'end', ''), block.properties->'${safeId}'->>'start')`,
  );
}

function textPropExpr(propId: string): RawBuilder<string | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(`(block.properties->>'${safeId}')`);
}

function placeNameExpr(propId: string): RawBuilder<string | null> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(`(block.properties->'${safeId}'->>'name')`);
}

function jsonPropExpr(propId: string): RawBuilder<unknown> {
  const safeId = assertSafeUuidLiteral(propId);
  return sql.raw(`(block.properties->'${safeId}')`);
}

// ---------------------------------------------------------------------------
// Relative Date Range Resolution
// ---------------------------------------------------------------------------

function getZonedDateParts(
  date: Date,
  timezone: string,
): { year: number; month: number; day: number } {
  let tz = timezone;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? date.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? date.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? date.getUTCDate());
  return { year, month, day };
}

function addCalendarUnit(
  baseUtcMidnight: Date,
  unit: 'day' | 'week' | 'month' | 'year',
  delta: number,
): Date {
  const d = new Date(baseUtcMidnight.getTime());
  if (unit === 'day') {
    d.setUTCDate(d.getUTCDate() + delta);
  } else if (unit === 'week') {
    d.setUTCDate(d.getUTCDate() + delta * 7);
  } else if (unit === 'month') {
    d.setUTCMonth(d.getUTCMonth() + delta);
  } else {
    d.setUTCFullYear(d.getUTCFullYear() + delta);
  }
  return d;
}

function resolveRelativeDateBounds(
  operator: FilterCondition['operator'],
  rawValue: unknown,
  nowDate: Date,
  timezone: string,
): { startIso: string; endIso: string } {
  const { year, month, day } = getZonedDateParts(nowDate, timezone);
  const todayStart = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  const tomorrowStart = addCalendarUnit(todayStart, 'day', 1);

  switch (operator) {
    case 'today':
      return { startIso: todayStart.toISOString(), endIso: tomorrowStart.toISOString() };
    case 'tomorrow': {
      const end = addCalendarUnit(tomorrowStart, 'day', 1);
      return { startIso: tomorrowStart.toISOString(), endIso: end.toISOString() };
    }
    case 'yesterday': {
      const start = addCalendarUnit(todayStart, 'day', -1);
      return { startIso: start.toISOString(), endIso: todayStart.toISOString() };
    }
    case 'past_week':
      return {
        startIso: addCalendarUnit(todayStart, 'week', -1).toISOString(),
        endIso: tomorrowStart.toISOString(),
      };
    case 'past_month':
      return {
        startIso: addCalendarUnit(todayStart, 'month', -1).toISOString(),
        endIso: tomorrowStart.toISOString(),
      };
    case 'past_year':
      return {
        startIso: addCalendarUnit(todayStart, 'year', -1).toISOString(),
        endIso: tomorrowStart.toISOString(),
      };
    case 'next_week':
      return {
        startIso: todayStart.toISOString(),
        endIso: addCalendarUnit(tomorrowStart, 'week', 1).toISOString(),
      };
    case 'next_month':
      return {
        startIso: todayStart.toISOString(),
        endIso: addCalendarUnit(tomorrowStart, 'month', 1).toISOString(),
      };
    case 'next_year':
      return {
        startIso: todayStart.toISOString(),
        endIso: addCalendarUnit(tomorrowStart, 'year', 1).toISOString(),
      };
    case 'this_week': {
      const dow = todayStart.getUTCDay(); // 0=Sun..6=Sat
      const weekStart = addCalendarUnit(todayStart, 'day', -dow);
      const weekEnd = addCalendarUnit(weekStart, 'week', 1);
      return { startIso: weekStart.toISOString(), endIso: weekEnd.toISOString() };
    }
    case 'this_month': {
      const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
      const monthEnd = addCalendarUnit(monthStart, 'month', 1);
      return { startIso: monthStart.toISOString(), endIso: monthEnd.toISOString() };
    }
    case 'this_year': {
      const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
      const yearEnd = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0));
      return { startIso: yearStart.toISOString(), endIso: yearEnd.toISOString() };
    }
    case 'relative': {
      const parsed = RelativeDateValueSchema.safeParse(rawValue);
      if (!parsed.success) {
        throw new HttpError(400, 'validation_error', 'Invalid relative date filter value');
      }
      const { direction, unit, value } = parsed.data;
      if (direction === 'past') {
        return {
          startIso: addCalendarUnit(todayStart, unit, -value).toISOString(),
          endIso: tomorrowStart.toISOString(),
        };
      }
      if (direction === 'next') {
        return {
          startIso: todayStart.toISOString(),
          endIso: addCalendarUnit(tomorrowStart, unit, value).toISOString(),
        };
      }
      // direction === 'this'
      if (unit === 'day') {
        return { startIso: todayStart.toISOString(), endIso: tomorrowStart.toISOString() };
      }
      if (unit === 'week') {
        const dow = todayStart.getUTCDay();
        const start = addCalendarUnit(todayStart, 'day', -dow);
        return {
          startIso: start.toISOString(),
          endIso: addCalendarUnit(start, 'week', 1).toISOString(),
        };
      }
      if (unit === 'month') {
        const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
        return {
          startIso: start.toISOString(),
          endIso: addCalendarUnit(start, 'month', 1).toISOString(),
        };
      }
      const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
      return {
        startIso: start.toISOString(),
        endIso: new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0)).toISOString(),
      };
    }
    default:
      throw new HttpError(
        400,
        'validation_error',
        `Unsupported relative date operator "${operator}"`,
      );
  }
}

const RELATIVE_DATE_OPS = new Set<FilterCondition['operator']>([
  'today',
  'tomorrow',
  'yesterday',
  'past_week',
  'past_month',
  'past_year',
  'next_week',
  'next_month',
  'next_year',
  'this_week',
  'this_month',
  'this_year',
  'relative',
]);

// ---------------------------------------------------------------------------
// Filter Compiler (Parameterized Kysely Expressions Only)
// ---------------------------------------------------------------------------

interface FilterCompileContext {
  byId: ReadonlyMap<string, PropertyDefRow>;
  byName: ReadonlyMap<string, PropertyDefRow>;
  actorId: string | null;
  nowDate: Date;
  timezone: string;
}

function compileIsEmptyCondition(propDef: PropertyDefRow): RawBuilder<boolean> {
  const type = propDef.type as PropertyType;
  const id = propDef.id;
  switch (type) {
    case 'title':
      return sql<boolean>`block.title = ''`;
    case 'checkbox':
      return sql<boolean>`FALSE`;
    case 'created_time':
    case 'last_edited_time':
      return sql<boolean>`FALSE`;
    case 'created_by':
      return sql<boolean>`block.created_by IS NULL`;
    case 'last_edited_by':
      return sql<boolean>`COALESCE(block.updated_by, block.created_by) IS NULL`;
    case 'relation':
      return sql<boolean>`NOT EXISTS (
        SELECT 1 FROM relation_edge re
        WHERE re.workspace_id = block.workspace_id
          AND re.property_id = ${id}::uuid
          AND re.source_row_id = block.id
      )`;
    case 'multi_select':
    case 'person':
    case 'files':
      return sql<boolean>`(${jsonPropExpr(id)} IS NULL OR jsonb_typeof(${jsonPropExpr(id)}) != 'array' OR jsonb_array_length(${jsonPropExpr(id)}) = 0)`;
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return sql<boolean>`(${jsonPropExpr(id)} IS NULL OR jsonb_typeof(${jsonPropExpr(id)}) = 'null' OR COALESCE(${textPropExpr(id)}, '') = '')`;
    default:
      return sql<boolean>`(${jsonPropExpr(id)} IS NULL OR jsonb_typeof(${jsonPropExpr(id)}) = 'null')`;
  }
}

function resolvePersonFilterId(raw: unknown, actorId: string | null, propName: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new HttpError(
      400,
      'validation_error',
      `Person filter on "${propName}" requires a user ID or "me"`,
    );
  }
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'me') {
    if (!actorId) {
      throw new HttpError(
        400,
        'validation_error',
        `Person filter "me" on "${propName}" requires actor_id`,
      );
    }
    return actorId;
  }
  const parsed = uuidV7Schema.safeParse(trimmed);
  if (!parsed.success) {
    throw new HttpError(
      400,
      'validation_error',
      `Invalid person UUID "${trimmed}" for filter on "${propName}"`,
    );
  }
  return parsed.data;
}

function compileLeafCondition(
  cond: FilterCondition,
  ctx: FilterCompileContext,
): RawBuilder<boolean> {
  const propDef = resolvePropertyDef(cond.property_id, ctx.byId, ctx.byName);
  const type = propDef.type as PropertyType;
  const op = cond.operator;
  const id = propDef.id;

  if (op === 'is_empty') {
    return compileIsEmptyCondition(propDef);
  }
  if (op === 'is_not_empty') {
    return sql<boolean>`NOT (${compileIsEmptyCondition(propDef)})`;
  }

  switch (type) {
    case 'title':
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
    case 'place': {
      const expr =
        type === 'title'
          ? sql`block.title`
          : type === 'place'
            ? sql`COALESCE(${placeNameExpr(id)}, '')`
            : sql`COALESCE(${textPropExpr(id)}, '')`;
      const strVal = typeof cond.value === 'string' ? cond.value : String(cond.value ?? '');

      switch (op) {
        case 'equals':
          return sql<boolean>`${expr} = ${strVal}`;
        case 'does_not_equal':
          return sql<boolean>`${expr} != ${strVal}`;
        case 'contains':
          return sql<boolean>`${expr} ILIKE ${`%${escapeLikePattern(strVal)}%`} ESCAPE '\\'`;
        case 'does_not_contain':
          return sql<boolean>`NOT (${expr} ILIKE ${`%${escapeLikePattern(strVal)}%`} ESCAPE '\\')`;
        case 'starts_with':
          return sql<boolean>`${expr} ILIKE ${`${escapeLikePattern(strVal)}%`} ESCAPE '\\'`;
        case 'ends_with':
          return sql<boolean>`${expr} ILIKE ${`%${escapeLikePattern(strVal)}`} ESCAPE '\\'`;
        default:
          throw new HttpError(
            400,
            'validation_error',
            `Operator "${op}" is not valid for ${type} property "${propDef.name}"`,
          );
      }
    }

    case 'number':
    case 'unique_id': {
      const numVal = typeof cond.value === 'number' ? cond.value : Number(cond.value);
      if (!Number.isFinite(numVal)) {
        throw new HttpError(
          400,
          'validation_error',
          `Numeric filter on "${propDef.name}" requires a finite number`,
        );
      }
      const expr = type === 'number' ? numberPropExpr(id) : uniqueIdNumberExpr(id);
      switch (op) {
        case 'equals':
          return sql<boolean>`${expr} = ${numVal}`;
        case 'does_not_equal':
          return sql<boolean>`(${expr} IS NULL OR ${expr} != ${numVal})`;
        case 'greater_than':
          return sql<boolean>`${expr} > ${numVal}`;
        case 'less_than':
          return sql<boolean>`${expr} < ${numVal}`;
        case 'greater_than_or_equal_to':
          return sql<boolean>`${expr} >= ${numVal}`;
        case 'less_than_or_equal_to':
          return sql<boolean>`${expr} <= ${numVal}`;
        default:
          throw new HttpError(
            400,
            'validation_error',
            `Operator "${op}" is not valid for ${type} property "${propDef.name}"`,
          );
      }
    }

    case 'checkbox': {
      if (typeof cond.value !== 'boolean') {
        throw new HttpError(
          400,
          'validation_error',
          `Checkbox filter on "${propDef.name}" requires a boolean value`,
        );
      }
      const wantTrue = op === 'equals' ? cond.value : op === 'does_not_equal' ? !cond.value : null;
      if (wantTrue === null) {
        throw new HttpError(
          400,
          'validation_error',
          `Operator "${op}" is not valid for checkbox property "${propDef.name}"`,
        );
      }
      const containment = JSON.stringify({ [id]: true });
      return wantTrue
        ? sql<boolean>`block.properties @> ${containment}::jsonb`
        : sql<boolean>`NOT (block.properties @> ${containment}::jsonb)`;
    }

    case 'select': {
      const optId = resolveOptionIdFromConfig(propDef, cond.value);
      const containment = JSON.stringify({ [id]: optId });
      if (op === 'equals') {
        return sql<boolean>`block.properties @> ${containment}::jsonb`;
      }
      if (op === 'does_not_equal') {
        return sql<boolean>`NOT (block.properties @> ${containment}::jsonb)`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for select property "${propDef.name}"`,
      );
    }

    case 'status': {
      const expr = textPropExpr(id);
      if (op === 'equals') {
        const optId = resolveOptionIdFromConfig(propDef, cond.value);
        return sql<boolean>`${expr} = ${optId}`;
      }
      if (op === 'does_not_equal') {
        const optId = resolveOptionIdFromConfig(propDef, cond.value);
        return sql<boolean>`(${expr} IS NULL OR ${expr} != ${optId})`;
      }
      if (op === 'status_group_equals' || op === 'status_group_does_not_equal') {
        const parsedKey = StatusGroupKeySchema.safeParse(cond.value);
        if (!parsedKey.success) {
          throw new HttpError(
            400,
            'validation_error',
            `Status group filter requires one of: to_do, in_progress, complete`,
          );
        }
        const cfg = StatusPropertyConfigSchema.safeParse(propDef.config ?? {});
        const group = cfg.success
          ? cfg.data.groups.find((g) => g.key === parsedKey.data)
          : undefined;
        const optIds = group?.option_ids ?? [];
        if (optIds.length === 0) {
          return op === 'status_group_equals' ? sql<boolean>`FALSE` : sql<boolean>`TRUE`;
        }
        if (op === 'status_group_equals') {
          return sql<boolean>`${expr} IN (${sql.join(optIds.map((o) => sql`${o}`))})`;
        }
        return sql<boolean>`(${expr} IS NULL OR ${expr} NOT IN (${sql.join(optIds.map((o) => sql`${o}`))}))`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for status property "${propDef.name}"`,
      );
    }

    case 'multi_select': {
      const optId = resolveOptionIdFromConfig(propDef, cond.value);
      const containment = JSON.stringify({ [id]: [optId] });
      if (op === 'contains') {
        return sql<boolean>`block.properties @> ${containment}::jsonb`;
      }
      if (op === 'does_not_contain') {
        return sql<boolean>`NOT (block.properties @> ${containment}::jsonb)`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for multi_select property "${propDef.name}"`,
      );
    }

    case 'person': {
      const personId = resolvePersonFilterId(cond.value, ctx.actorId, propDef.name);
      const containment = JSON.stringify({ [id]: [{ id: personId }] });
      if (op === 'contains' || op === 'equals') {
        return sql<boolean>`block.properties @> ${containment}::jsonb`;
      }
      if (op === 'does_not_contain' || op === 'does_not_equal') {
        return sql<boolean>`NOT (block.properties @> ${containment}::jsonb)`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for person property "${propDef.name}"`,
      );
    }

    case 'created_by':
    case 'last_edited_by': {
      const personId = resolvePersonFilterId(cond.value, ctx.actorId, propDef.name);
      const colExpr =
        type === 'created_by'
          ? sql`block.created_by`
          : sql`COALESCE(block.updated_by, block.created_by)`;
      if (op === 'contains' || op === 'equals') {
        return sql<boolean>`${colExpr} = ${personId}::uuid`;
      }
      if (op === 'does_not_contain' || op === 'does_not_equal') {
        return sql<boolean>`(${colExpr} IS NULL OR ${colExpr} != ${personId}::uuid)`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for ${type} property "${propDef.name}"`,
      );
    }

    case 'relation': {
      const parsedTarget = uuidV7Schema.safeParse(cond.value);
      if (!parsedTarget.success) {
        throw new HttpError(
          400,
          'validation_error',
          `Relation filter on "${propDef.name}" requires a valid UUIDv7 target row id`,
        );
      }
      const existsExpr = sql<boolean>`EXISTS (
        SELECT 1 FROM relation_edge re
        WHERE re.workspace_id = block.workspace_id
          AND re.property_id = ${id}::uuid
          AND re.source_row_id = block.id
          AND re.target_row_id = ${parsedTarget.data}::uuid
      )`;
      if (op === 'contains' || op === 'equals') {
        return existsExpr;
      }
      if (op === 'does_not_contain' || op === 'does_not_equal') {
        return sql<boolean>`NOT (${existsExpr})`;
      }
      throw new HttpError(
        400,
        'validation_error',
        `Operator "${op}" is not valid for relation property "${propDef.name}"`,
      );
    }

    case 'date':
    case 'created_time':
    case 'last_edited_time': {
      const isTimestampCol = type === 'created_time' || type === 'last_edited_time';
      const colExpr =
        type === 'created_time'
          ? sql`block.created_at`
          : type === 'last_edited_time'
            ? sql`block.updated_at`
            : dateStartExpr(id);

      if (RELATIVE_DATE_OPS.has(op)) {
        const { startIso, endIso } = resolveRelativeDateBounds(
          op,
          cond.value,
          ctx.nowDate,
          ctx.timezone,
        );
        if (isTimestampCol) {
          return sql<boolean>`(${colExpr} >= ${startIso}::timestamptz AND ${colExpr} < ${endIso}::timestamptz)`;
        }
        // Date property values may be stored as 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm:ss...';
        // comparing against 'YYYY-MM-DD' day boundaries handles both formats cleanly AND hits the B-Tree index.
        const startDay = startIso.slice(0, 10);
        const endDay = endIso.slice(0, 10);
        return sql<boolean>`(${colExpr} >= ${startDay} AND ${colExpr} < ${endDay})`;
      }

      if (typeof cond.value !== 'string' || Number.isNaN(Date.parse(cond.value))) {
        throw new HttpError(
          400,
          'validation_error',
          `Date filter on "${propDef.name}" requires a valid ISO date string`,
        );
      }
      const rawDateStr = cond.value.trim();
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(rawDateStr);

      if (op === 'equals') {
        if (isDateOnly) {
          const dayStart = `${rawDateStr}T00:00:00.000Z`;
          const nextDay = addCalendarUnit(new Date(dayStart), 'day', 1).toISOString();
          if (isTimestampCol) {
            return sql<boolean>`(${colExpr} >= ${dayStart}::timestamptz AND ${colExpr} < ${nextDay}::timestamptz)`;
          }
          // Matches both 'YYYY-MM-DD' and 'YYYY-MM-DDTHH:MM:SS...'
          return sql<boolean>`(${colExpr} >= ${rawDateStr} AND ${colExpr} < ${nextDay.slice(0, 10)})`;
        }
        if (isTimestampCol) {
          return sql<boolean>`${colExpr} = ${rawDateStr}::timestamptz`;
        }
        return sql<boolean>`${colExpr} = ${rawDateStr}`;
      }

      if (isTimestampCol) {
        switch (op) {
          case 'before':
            return sql<boolean>`${colExpr} < ${rawDateStr}::timestamptz`;
          case 'after':
            return sql<boolean>`${colExpr} > ${rawDateStr}::timestamptz`;
          case 'on_or_before':
            return sql<boolean>`${colExpr} <= ${isDateOnly ? `${rawDateStr}T23:59:59.999Z` : rawDateStr}::timestamptz`;
          case 'on_or_after':
            return sql<boolean>`${colExpr} >= ${rawDateStr}::timestamptz`;
          default:
            throw new HttpError(
              400,
              'validation_error',
              `Operator "${op}" is not valid for ${type} property "${propDef.name}"`,
            );
        }
      } else {
        switch (op) {
          case 'before':
            return sql<boolean>`${colExpr} < ${rawDateStr}`;
          case 'after':
            return sql<boolean>`${colExpr} > ${isDateOnly ? `${rawDateStr}T23:59:59.999Z` : rawDateStr}`;
          case 'on_or_before':
            return sql<boolean>`${colExpr} <= ${isDateOnly ? `${rawDateStr}T23:59:59.999Z` : rawDateStr}`;
          case 'on_or_after':
            return sql<boolean>`${colExpr} >= ${rawDateStr}`;
          default:
            throw new HttpError(
              400,
              'validation_error',
              `Operator "${op}" is not valid for date property "${propDef.name}"`,
            );
        }
      }
    }

    default:
      throw new HttpError(
        400,
        'validation_error',
        `Filtering on property type "${type}" is not supported yet`,
      );
  }
}

export function compileFilterTree(
  filter: DatabaseFilter,
  ctx: FilterCompileContext,
  depth = 0,
): RawBuilder<boolean> {
  if (depth > MAX_FILTER_DEPTH) {
    throw new HttpError(
      400,
      'validation_error',
      `Filter nesting exceeds max depth of ${MAX_FILTER_DEPTH}`,
    );
  }
  if ('and' in filter) {
    const parts = filter.and.map((child) => compileFilterTree(child, ctx, depth + 1));
    return sql<boolean>`(${sql.join(parts, sql` AND `)})`;
  }
  if ('or' in filter) {
    const parts = filter.or.map((child) => compileFilterTree(child, ctx, depth + 1));
    return sql<boolean>`(${sql.join(parts, sql` OR `)})`;
  }
  return compileLeafCondition(filter, ctx);
}

// ---------------------------------------------------------------------------
// Multi-Level Sorts & Keyset Cursor Pagination
// ---------------------------------------------------------------------------

interface CompiledSortKey {
  keyId: string;
  expr: RawBuilder<unknown>;
  direction: 'asc' | 'desc';
  nulls: 'first' | 'last';
  kind: 'number' | 'text' | 'timestamptz' | 'boolean';
  extractFromBlock: (row: BlockRow) => string | number | boolean | null;
}

interface CursorPayload {
  sig: string;
  values: Array<string | number | boolean | null>;
  id: string;
}

function compileSortKeys(
  sorts: readonly DatabaseSort[],
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): CompiledSortKey[] {
  if (sorts.length === 0) {
    return [
      {
        keyId: '__sort_key',
        expr: sql`block.sort_key COLLATE "C"`,
        direction: 'asc',
        nulls: 'last',
        kind: 'text',
        extractFromBlock: (row) => row.sort_key,
      },
    ];
  }

  return sorts.map((s) => {
    const def = resolvePropertyDef(s.property_id, byId, byName);
    const dir: 'asc' | 'desc' = s.direction === 'descending' ? 'desc' : 'asc';
    const nulls: 'first' | 'last' = s.nulls ?? 'last';
    const type = def.type as PropertyType;
    const id = def.id;

    switch (type) {
      case 'title':
        return {
          keyId: id,
          expr: sql`block.title COLLATE "C"`,
          direction: dir,
          nulls,
          kind: 'text',
          extractFromBlock: (row) => row.title,
        };
      case 'number':
        return {
          keyId: id,
          expr: numberPropExpr(id),
          direction: dir,
          nulls,
          kind: 'number',
          extractFromBlock: (row) => {
            const v = (row.properties ?? {})[id];
            return typeof v === 'number' && Number.isFinite(v) ? v : null;
          },
        };
      case 'unique_id':
        return {
          keyId: id,
          expr: uniqueIdNumberExpr(id),
          direction: dir,
          nulls,
          kind: 'number',
          extractFromBlock: (row) => {
            const v = (row.properties ?? {})[id];
            if (
              v &&
              typeof v === 'object' &&
              'number' in v &&
              typeof (v as { number: unknown }).number === 'number'
            ) {
              return (v as { number: number }).number;
            }
            return null;
          },
        };
      case 'date':
        return {
          keyId: id,
          expr: dateStartExpr(id),
          direction: dir,
          nulls,
          kind: 'text',
          extractFromBlock: (row) => {
            const v = (row.properties ?? {})[id];
            if (
              v &&
              typeof v === 'object' &&
              'start' in v &&
              typeof (v as { start: unknown }).start === 'string'
            ) {
              return (v as { start: string }).start;
            }
            return null;
          },
        };
      case 'created_time':
        return {
          keyId: id,
          expr: sql`block.created_at`,
          direction: dir,
          nulls,
          kind: 'timestamptz',
          extractFromBlock: (row) =>
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : new Date(row.created_at).toISOString(),
        };
      case 'last_edited_time':
        return {
          keyId: id,
          expr: sql`block.updated_at`,
          direction: dir,
          nulls,
          kind: 'timestamptz',
          extractFromBlock: (row) =>
            row.updated_at instanceof Date
              ? row.updated_at.toISOString()
              : new Date(row.updated_at).toISOString(),
        };
      case 'checkbox': {
        const containment = JSON.stringify({ [id]: true });
        return {
          keyId: id,
          expr: sql`(block.properties @> ${containment}::jsonb)`,
          direction: dir,
          nulls,
          kind: 'boolean',
          extractFromBlock: (row) => (row.properties ?? {})[id] === true,
        };
      }
      case 'place':
        return {
          keyId: id,
          expr: placeNameExpr(id),
          direction: dir,
          nulls,
          kind: 'text',
          extractFromBlock: (row) => {
            const v = (row.properties ?? {})[id];
            if (
              v &&
              typeof v === 'object' &&
              'name' in v &&
              typeof (v as { name: unknown }).name === 'string'
            ) {
              return (v as { name: string }).name;
            }
            return null;
          },
        };
      default:
        return {
          keyId: id,
          expr: textPropExpr(id),
          direction: dir,
          nulls,
          kind: 'text',
          extractFromBlock: (row) => {
            const v = (row.properties ?? {})[id];
            return typeof v === 'string' ? v : null;
          },
        };
    }
  });
}

function buildSortSignature(keys: readonly CompiledSortKey[]): string {
  return keys.map((k) => `${k.keyId}:${k.direction}:${k.nulls}`).join('|');
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw: string, expectedSig: string): CursorPayload {
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as Partial<CursorPayload>;
    if (
      !parsed ||
      typeof parsed.sig !== 'string' ||
      parsed.sig !== expectedSig ||
      !Array.isArray(parsed.values) ||
      typeof parsed.id !== 'string' ||
      !isUuidV7(parsed.id)
    ) {
      throw new Error('Invalid cursor structure');
    }
    return { sig: parsed.sig, values: parsed.values, id: parsed.id };
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid or mismatched pagination cursor');
  }
}

function bindTypedValue(
  val: string | number | boolean,
  kind: CompiledSortKey['kind'],
): RawBuilder<unknown> {
  if (kind === 'timestamptz') {
    return sql`${String(val)}::timestamptz`;
  }
  if (kind === 'number') {
    return sql`${Number(val)}::double precision`;
  }
  if (kind === 'boolean') {
    return sql`${Boolean(val)}::boolean`;
  }
  return sql`${String(val)}`;
}

/**
 * Compiles a strictly parameterized lexicographic keyset pagination predicate
 * supporting multi-level sorts, mixed ASC/DESC, and NULLS FIRST/LAST.
 */
function compileKeysetPredicate(
  keys: readonly CompiledSortKey[],
  cursor: CursorPayload,
): RawBuilder<boolean> {
  if (cursor.values.length !== keys.length) {
    throw new HttpError(400, 'validation_error', 'Cursor arity does not match sort specification');
  }

  // Fast-path for single non-null sort key + id ASC (enables direct Postgres row-value index seek)
  if (keys.length === 1 && cursor.values[0] !== null && keys[0]!.nulls === 'last') {
    const k = keys[0]!;
    const v = bindTypedValue(cursor.values[0]!, k.kind);
    if (k.direction === 'asc') {
      return sql<boolean>`(${k.expr} > ${v} OR (${k.expr} = ${v} AND block.id > ${cursor.id}::uuid) OR ${k.expr} IS NULL)`;
    }
    return sql<boolean>`(${k.expr} < ${v} OR (${k.expr} = ${v} AND block.id > ${cursor.id}::uuid) OR ${k.expr} IS NULL)`;
  }

  const branches: Array<RawBuilder<boolean>> = [];

  for (let i = 0; i <= keys.length; i += 1) {
    const eqPrefix: Array<RawBuilder<boolean>> = [];
    for (let j = 0; j < i; j += 1) {
      const kj = keys[j]!;
      const vj = cursor.values[j]!;
      if (vj === null) {
        eqPrefix.push(sql<boolean>`${kj.expr} IS NULL`);
      } else {
        eqPrefix.push(sql<boolean>`${kj.expr} = ${bindTypedValue(vj, kj.kind)}`);
      }
    }

    if (i === keys.length) {
      // Final deterministic tie-breaker: block.id > cursor.id
      eqPrefix.push(sql<boolean>`block.id > ${cursor.id}::uuid`);
      branches.push(sql<boolean>`(${sql.join(eqPrefix, sql` AND `)})`);
      continue;
    }

    const ki = keys[i]!;
    const vi = cursor.values[i]!;

    if (vi === null) {
      if (ki.nulls === 'first') {
        // Non-null values come after NULL when NULLS FIRST
        eqPrefix.push(sql<boolean>`${ki.expr} IS NOT NULL`);
        branches.push(sql<boolean>`(${sql.join(eqPrefix, sql` AND `)})`);
      }
      // When NULLS LAST, nothing comes after NULL at position i (only tie-breaker in subsequent branches)
    } else {
      const boundV = bindTypedValue(vi, ki.kind);
      const cmp =
        ki.direction === 'asc'
          ? sql<boolean>`${ki.expr} > ${boundV}`
          : sql<boolean>`${ki.expr} < ${boundV}`;
      const stepCond = ki.nulls === 'last' ? sql<boolean>`(${cmp} OR ${ki.expr} IS NULL)` : cmp;
      eqPrefix.push(stepCond);
      branches.push(sql<boolean>`(${sql.join(eqPrefix, sql` AND `)})`);
    }
  }

  return sql<boolean>`(${sql.join(branches, sql` OR `)})`;
}

// ---------------------------------------------------------------------------
// Group & Sub-Group Bucketing
// ---------------------------------------------------------------------------

function extractGroupBucketsForRow(
  row: DatabaseRow,
  propDef: PropertyDefRow,
  groupBy: DatabaseGroupBy,
): Array<{ key: string; label: string; value: unknown }> {
  const type = propDef.type as PropertyType;
  const val = row.properties[propDef.id];

  if (type === 'checkbox') {
    const checked = val === true;
    return [
      {
        key: checked ? 'checked' : 'unchecked',
        label: checked ? 'Checked' : 'Unchecked',
        value: checked,
      },
    ];
  }

  if (type === 'select') {
    if (typeof val !== 'string' || val === '') {
      return [{ key: '__empty__', label: 'No value', value: null }];
    }
    const cfg = SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
    const opt = cfg.success ? cfg.data.options.find((o) => o.id === val) : undefined;
    return [{ key: val, label: opt?.name ?? val, value: val }];
  }

  if (type === 'status') {
    if (typeof val !== 'string' || val === '') {
      return [{ key: '__empty__', label: 'No status', value: null }];
    }
    const cfg = StatusPropertyConfigSchema.safeParse(propDef.config ?? {});
    if (groupBy.status_by === 'group' && cfg.success) {
      const grp = cfg.data.groups.find((g) => g.option_ids.includes(val));
      if (grp) {
        return [{ key: grp.key, label: grp.name, value: grp.key }];
      }
    }
    const opt = cfg.success ? cfg.data.options.find((o) => o.id === val) : undefined;
    return [{ key: val, label: opt?.name ?? val, value: val }];
  }

  if (type === 'multi_select') {
    if (!Array.isArray(val) || val.length === 0) {
      return [{ key: '__empty__', label: 'No value', value: null }];
    }
    const cfg = SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
    const optMap = new Map(cfg.success ? cfg.data.options.map((o) => [o.id, o.name]) : []);
    return val
      .filter((v): v is string => typeof v === 'string')
      .map((optId) => ({ key: optId, label: optMap.get(optId) ?? optId, value: optId }));
  }

  if (type === 'person') {
    if (!Array.isArray(val) || val.length === 0) {
      return [{ key: '__empty__', label: 'No person', value: null }];
    }
    return val
      .filter((v): v is { id: string; name?: string } =>
        Boolean(v && typeof v === 'object' && 'id' in v),
      )
      .map((p) => ({ key: p.id, label: p.name ?? p.id, value: p.id }));
  }

  if (type === 'relation') {
    if (!Array.isArray(val) || val.length === 0) {
      return [{ key: '__empty__', label: 'No relation', value: null }];
    }
    return val
      .filter((v): v is string => typeof v === 'string')
      .map((targetId) => ({ key: targetId, label: targetId, value: targetId }));
  }

  if (type === 'date' || type === 'created_time' || type === 'last_edited_time') {
    const rawStart =
      type === 'date'
        ? val &&
          typeof val === 'object' &&
          'start' in val &&
          typeof (val as { start: unknown }).start === 'string'
          ? (val as { start: string }).start
          : null
        : typeof val === 'string'
          ? val
          : null;
    if (!rawStart || Number.isNaN(Date.parse(rawStart))) {
      return [{ key: '__empty__', label: 'No date', value: null }];
    }
    const d = new Date(rawStart);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    if (groupBy.date_granularity === 'year') {
      return [{ key: `${y}`, label: `${y}`, value: `${y}` }];
    }
    if (groupBy.date_granularity === 'day') {
      const k = `${y}-${m}-${day}`;
      return [{ key: k, label: k, value: k }];
    }
    if (groupBy.date_granularity === 'week') {
      const weekStart = addCalendarUnit(
        new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate())),
        'day',
        -d.getUTCDay(),
      );
      const k = weekStart.toISOString().slice(0, 10);
      return [{ key: `week:${k}`, label: `Week of ${k}`, value: k }];
    }
    const k = `${y}-${m}`;
    return [{ key: k, label: k, value: k }];
  }

  if (val === null || val === undefined || val === '') {
    return [{ key: '__empty__', label: 'No value', value: null }];
  }
  const str =
    typeof val === 'string' || typeof val === 'number' ? String(val) : JSON.stringify(val);
  return [{ key: str, label: str, value: val }];
}

function buildGroupBuckets(
  rows: readonly DatabaseRow[],
  groupBy: DatabaseGroupBy,
  subGroupBy: DatabaseGroupBy | null | undefined,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): QueryGroupBucket[] {
  const propDef = resolvePropertyDef(groupBy.property_id, byId, byName);
  const bucketMap = new Map<string, { label: string; value: unknown; rows: DatabaseRow[] }>();

  for (const row of rows) {
    const keys = extractGroupBucketsForRow(row, propDef, groupBy);
    for (const k of keys) {
      if (groupBy.hide_empty && k.key === '__empty__') continue;
      let entry = bucketMap.get(k.key);
      if (!entry) {
        entry = { label: k.label, value: k.value, rows: [] };
        bucketMap.set(k.key, entry);
      }
      entry.rows.push(row);
    }
  }

  const entries = [...bucketMap.entries()].sort(([keyA, a], [keyB, b]) => {
    if (keyA === '__empty__') return 1;
    if (keyB === '__empty__') return -1;
    const cmp = a.label.localeCompare(b.label);
    return groupBy.direction === 'descending' ? -cmp : cmp;
  });

  return entries.map(([key, entry]) => {
    const bucket: QueryGroupBucket = {
      key,
      label: entry.label,
      value: entry.value,
      count: entry.rows.length,
      row_ids: entry.rows.map((r) => r.id),
    };
    if (subGroupBy) {
      bucket.sub_groups = buildGroupBuckets(entry.rows, subGroupBy, null, byId, byName);
    }
    return bucket;
  });
}

// ---------------------------------------------------------------------------
// Column Summary Calculations (Single Parameterized SQL Query Over Filtered Set)
// ---------------------------------------------------------------------------

async function computeSqlAggregations(
  db: Kysely<Database>,
  workspaceId: string,
  containerBlockId: string,
  filterClause: RawBuilder<boolean> | null,
  aggregations: Record<string, SummaryCalculation>,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
  acl?: DatabaseQueryAclContext,
): Promise<Record<string, unknown>> {
  const entries = Object.entries(aggregations);
  if (entries.length === 0) {
    return {};
  }

  const selectExprs: Array<RawBuilder<unknown>> = [sql`COUNT(*)::int AS __total_rows`];
  const meta: Array<{
    key: string;
    alias: string;
    calc: SummaryCalculation;
    propDef: PropertyDefRow;
  }> = [];

  entries.forEach(([propKey, calc], idx) => {
    const propDef = resolvePropertyDef(propKey, byId, byName);
    const alias = `agg_${idx}`;
    meta.push({ key: propKey, alias, calc, propDef });
    const id = propDef.id;
    const type = propDef.type as PropertyType;
    const emptyExpr = compileIsEmptyCondition(propDef);

    switch (calc) {
      case 'count_all':
        selectExprs.push(sql`COUNT(*)::int AS ${sql.id(alias)}`);
        break;
      case 'count_empty':
        selectExprs.push(sql`COUNT(*) FILTER (WHERE ${emptyExpr})::int AS ${sql.id(alias)}`);
        break;
      case 'count_not_empty':
        selectExprs.push(sql`COUNT(*) FILTER (WHERE NOT (${emptyExpr}))::int AS ${sql.id(alias)}`);
        break;
      case 'percent_empty':
        selectExprs.push(
          sql`CASE WHEN COUNT(*) = 0 THEN 0::double precision ELSE (COUNT(*) FILTER (WHERE ${emptyExpr})::double precision / COUNT(*)::double precision) END AS ${sql.id(alias)}`,
        );
        break;
      case 'percent_not_empty':
        selectExprs.push(
          sql`CASE WHEN COUNT(*) = 0 THEN 0::double precision ELSE (COUNT(*) FILTER (WHERE NOT (${emptyExpr}))::double precision / COUNT(*)::double precision) END AS ${sql.id(alias)}`,
        );
        break;
      case 'count_values':
        if (type === 'multi_select' || type === 'person' || type === 'files') {
          selectExprs.push(
            sql`COALESCE(SUM(CASE WHEN jsonb_typeof(${jsonPropExpr(id)}) = 'array' THEN jsonb_array_length(${jsonPropExpr(id)}) ELSE 0 END), 0)::int AS ${sql.id(alias)}`,
          );
        } else {
          selectExprs.push(
            sql`COUNT(*) FILTER (WHERE NOT (${emptyExpr}))::int AS ${sql.id(alias)}`,
          );
        }
        break;
      case 'count_unique': {
        const valExpr =
          type === 'title'
            ? sql`NULLIF(block.title, '')`
            : type === 'created_time'
              ? sql`block.created_at::text`
              : type === 'last_edited_time'
                ? sql`block.updated_at::text`
                : sql`CASE WHEN ${emptyExpr} THEN NULL ELSE ${jsonPropExpr(id)}::text END`;
        selectExprs.push(sql`COUNT(DISTINCT ${valExpr})::int AS ${sql.id(alias)}`);
        break;
      }
      case 'sum':
      case 'average':
      case 'median':
      case 'min':
      case 'max':
      case 'range': {
        const numExpr = type === 'unique_id' ? uniqueIdNumberExpr(id) : numberPropExpr(id);
        if (calc === 'sum') {
          selectExprs.push(sql`COALESCE(SUM(${numExpr}), 0)::double precision AS ${sql.id(alias)}`);
        } else if (calc === 'average') {
          selectExprs.push(sql`AVG(${numExpr})::double precision AS ${sql.id(alias)}`);
        } else if (calc === 'median') {
          selectExprs.push(
            sql`percentile_cont(0.5) WITHIN GROUP (ORDER BY ${numExpr})::double precision AS ${sql.id(alias)}`,
          );
        } else if (calc === 'min') {
          selectExprs.push(sql`MIN(${numExpr})::double precision AS ${sql.id(alias)}`);
        } else if (calc === 'max') {
          selectExprs.push(sql`MAX(${numExpr})::double precision AS ${sql.id(alias)}`);
        } else {
          selectExprs.push(
            sql`(MAX(${numExpr}) - MIN(${numExpr}))::double precision AS ${sql.id(alias)}`,
          );
        }
        break;
      }
      case 'earliest_date':
      case 'latest_date':
      case 'date_range': {
        const startExpr =
          type === 'created_time'
            ? sql`block.created_at::text`
            : type === 'last_edited_time'
              ? sql`block.updated_at::text`
              : dateStartExpr(id);
        const endExpr =
          type === 'created_time'
            ? sql`block.created_at::text`
            : type === 'last_edited_time'
              ? sql`block.updated_at::text`
              : dateEndOrStartExpr(id);
        if (calc === 'earliest_date') {
          selectExprs.push(sql`MIN(${startExpr}) AS ${sql.id(alias)}`);
        } else if (calc === 'latest_date') {
          selectExprs.push(sql`MAX(${endExpr}) AS ${sql.id(alias)}`);
        } else {
          selectExprs.push(
            sql`CASE WHEN MIN(${startExpr}) IS NULL THEN NULL ELSE jsonb_build_object('start', MIN(${startExpr}), 'end', MAX(${endExpr})) END AS ${sql.id(alias)}`,
          );
        }
        break;
      }
      case 'checked': {
        const containment = JSON.stringify({ [id]: true });
        selectExprs.push(
          sql`COUNT(*) FILTER (WHERE block.properties @> ${containment}::jsonb)::int AS ${sql.id(alias)}`,
        );
        break;
      }
      case 'unchecked': {
        const containment = JSON.stringify({ [id]: true });
        selectExprs.push(
          sql`COUNT(*) FILTER (WHERE NOT (block.properties @> ${containment}::jsonb))::int AS ${sql.id(alias)}`,
        );
        break;
      }
      case 'percent_checked': {
        const containment = JSON.stringify({ [id]: true });
        selectExprs.push(
          sql`CASE WHEN COUNT(*) = 0 THEN 0::double precision ELSE (COUNT(*) FILTER (WHERE block.properties @> ${containment}::jsonb)::double precision / COUNT(*)::double precision) END AS ${sql.id(alias)}`,
        );
        break;
      }
    }
  });

  const whereParts: Array<RawBuilder<boolean>> = [
    sql<boolean>`block.workspace_id = ${workspaceId}::uuid`,
    sql<boolean>`block.parent_id = ${containerBlockId}::uuid`,
    sql<boolean>`block.type = 'row'`,
    sql<boolean>`block.deleted_at IS NULL`,
  ];
  if (acl) {
    whereParts.push(sql<boolean>`block.id IN ${acl.readableBlocksSubquery}`);
  }
  if (filterClause) {
    whereParts.push(filterClause);
  }

  const query = sql<Record<string, unknown>>`
    SELECT ${sql.join(selectExprs, sql`, `)}
    FROM block
    WHERE ${sql.join(whereParts, sql` AND `)}
  `;
  const res = await query.execute(db);
  const aggRow = res.rows[0] ?? {};

  const output: Record<string, unknown> = {};
  for (const item of meta) {
    const val = aggRow[item.alias];
    output[item.key] = val === undefined ? null : val;
  }
  return output;
}

// ---------------------------------------------------------------------------
// Main Query Execution Entrypoint
// ---------------------------------------------------------------------------

export interface DatabaseQueryAclContext {
  readableBlocksSubquery: RawBuilder<unknown>;
  filterReadableTargetIds: (candidateIds: readonly string[]) => Promise<Set<string>>;
}

async function stripUnauthorizedRelations<T extends { properties: Record<string, unknown> }>(
  rows: T[],
  propertyDefs: readonly PropertyDefRow[],
  acl?: DatabaseQueryAclContext,
): Promise<T[]> {
  if (!acl || rows.length === 0) return rows;
  const relationPropIds = propertyDefs.filter((p) => p.type === 'relation').map((p) => p.id);
  if (relationPropIds.length === 0) return rows;

  const targetIds = new Set<string>();
  for (const row of rows) {
    for (const propId of relationPropIds) {
      const val = row.properties[propId];
      if (Array.isArray(val)) {
        for (const id of val) {
          if (typeof id === 'string') targetIds.add(id);
        }
      }
    }
  }

  if (targetIds.size === 0) return rows;
  const readable = await acl.filterReadableTargetIds(Array.from(targetIds));
  return rows.map((row) => {
    let changed = false;
    const nextProps = { ...row.properties };
    for (const propId of relationPropIds) {
      const val = nextProps[propId];
      if (Array.isArray(val)) {
        const filtered = val.filter((id) => typeof id === 'string' && readable.has(id));
        if (filtered.length !== val.length) {
          nextProps[propId] = filtered;
          changed = true;
        }
      }
    }
    return changed ? { ...row, properties: nextProps } : row;
  });
}

export async function executeDatabaseQuery(
  db: Kysely<Database>,
  collection: CollectionRow,
  propertyDefs: readonly PropertyDefRow[],
  input: DatabaseQueryRequest,
  acl?: DatabaseQueryAclContext,
): Promise<DatabaseQueryResponse> {
  const t0 = performance.now();

  const byId = new Map(propertyDefs.map((p) => [p.id, p]));
  const byName = new Map(propertyDefs.map((p) => [p.name.toLowerCase(), p]));

  // Optional saved view defaults
  let effectiveFilter: DatabaseFilter | null = input.filter ?? null;
  let effectiveSorts: DatabaseSort[] = input.sorts ?? [];
  let effectiveGroupBy: DatabaseGroupBy | null = input.group_by ?? null;
  let effectiveSubGroupBy: DatabaseGroupBy | null = input.sub_group_by ?? null;

  if (input.view_id) {
    const viewRow = await db
      .selectFrom('collection_view')
      .selectAll()
      .where('id', '=', input.view_id)
      .where('collection_id', '=', collection.id)
      .where('workspace_id', '=', input.workspace_id)
      .executeTakeFirst();

    if (!viewRow) {
      throw new HttpError(404, 'not_found', `Collection view ${input.view_id} not found`);
    }
    if (input.filter === undefined && viewRow.filter && Object.keys(viewRow.filter).length > 0) {
      effectiveFilter = viewRow.filter as unknown as DatabaseFilter;
    }
    if (input.sorts === undefined && Array.isArray(viewRow.sorts) && viewRow.sorts.length > 0) {
      effectiveSorts = viewRow.sorts as DatabaseSort[];
    }
    if (input.group_by === undefined && viewRow.group_by) {
      effectiveGroupBy = viewRow.group_by as unknown as DatabaseGroupBy;
    }
    if (input.sub_group_by === undefined && viewRow.sub_group_by) {
      effectiveSubGroupBy = viewRow.sub_group_by as unknown as DatabaseGroupBy;
    }
  }

  const nowDate = input.now ? new Date(input.now) : new Date();
  const timezone = input.timezone ?? 'UTC';
  const pageSize = input.page_size ?? 100;

  // Formula filter/sort path: evaluate formulas in batch and apply in-memory filtering/sorting
  const needsFormulaFilter = filterReferencesFormula(effectiveFilter, byId, byName);
  const needsFormulaSort = sortsReferenceFormula(effectiveSorts, byId, byName);

  if (needsFormulaFilter || needsFormulaSort) {
    const baseWhereParts: Array<RawBuilder<boolean>> = [
      sql<boolean>`block.workspace_id = ${input.workspace_id}::uuid`,
      sql<boolean>`block.parent_id = ${collection.block_id}::uuid`,
      sql<boolean>`block.type = 'row'`,
      sql<boolean>`block.deleted_at IS NULL`,
    ];
    if (acl) {
      baseWhereParts.push(sql<boolean>`block.id IN ${acl.readableBlocksSubquery}`);
    }
    if (effectiveFilter && !needsFormulaFilter) {
      baseWhereParts.push(
        compileFilterTree(effectiveFilter, {
          byId,
          byName,
          actorId: input.actor_id ?? null,
          nowDate,
          timezone,
        }),
      );
    }

    const MAX_FORMULA_QUERY_SCAN_ROWS = 10_000;
    const candidateResult = await sql<BlockRow>`
      SELECT block.*
      FROM block
      WHERE ${sql.join(baseWhereParts, sql` AND `)}
      ORDER BY block.sort_key COLLATE "C" ASC, block.id ASC
      LIMIT ${MAX_FORMULA_QUERY_SCAN_ROWS}
    `.execute(db);

    const candidateBlocks = candidateResult.rows;
    const rollupsByRow = await evaluateRollupsForRows(
      db,
      input.workspace_id,
      candidateBlocks.map((b) => b.id),
      propertyDefs,
      acl?.readableBlocksSubquery,
    );
    const formulasByRow = await evaluateFormulasForRows(
      db,
      input.workspace_id,
      candidateBlocks,
      propertyDefs,
      rollupsByRow,
      {
        now: nowDate,
        timezone,
        ...(acl
          ? {
              readableBlocksSubquery: acl.readableBlocksSubquery,
              filterReadableTargetIds: acl.filterReadableTargetIds,
            }
          : {}),
      },
    );

    let hydratedRows: DatabaseRow[] = await stripUnauthorizedRelations(
      candidateBlocks.map((b) =>
        serializeDatabaseRow(
          b,
          collection.id,
          propertyDefs,
          rollupsByRow.get(b.id),
          formulasByRow.get(b.id),
        ),
      ),
      propertyDefs,
      acl,
    );

    if (effectiveFilter && needsFormulaFilter) {
      hydratedRows = hydratedRows.filter((row) =>
        evaluateFilterTreeInMemory(effectiveFilter, row.properties, byId, byName),
      );
    }

    if (effectiveSorts.length > 0) {
      const resolvedSorts = effectiveSorts.map((s) => ({
        def: resolvePropertyDef(s.property_id, byId, byName),
        direction: s.direction,
        nulls: s.nulls ?? 'last',
      }));
      hydratedRows.sort((a, b) => {
        for (const s of resolvedSorts) {
          const aRaw = a.properties[s.def.id] ?? null;
          const bRaw = b.properties[s.def.id] ?? null;
          const aVal: FormulaValue =
            s.def.type === 'formula'
              ? (aRaw as FormulaValue)
              : coerceDbValueToFormulaValue(s.def, aRaw);
          const bVal: FormulaValue =
            s.def.type === 'formula'
              ? (bRaw as FormulaValue)
              : coerceDbValueToFormulaValue(s.def, bRaw);
          const cmp = compareRowValuesForSort(aVal, bVal, s.direction, s.nulls);
          if (cmp !== 0) return cmp;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    }

    const totalCount = hydratedRows.length;
    let offset = 0;
    if (input.cursor) {
      try {
        const parsed = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as {
          offset?: unknown;
        };
        if (
          typeof parsed.offset === 'number' &&
          Number.isInteger(parsed.offset) &&
          parsed.offset >= 0
        ) {
          offset = parsed.offset;
        }
      } catch {
        throw new HttpError(400, 'validation_error', 'Invalid pagination cursor');
      }
    }

    const pageRows = hydratedRows.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < totalCount;
    const nextCursor = hasMore
      ? Buffer.from(JSON.stringify({ offset: offset + pageSize }), 'utf8').toString('base64url')
      : null;

    const groups = effectiveGroupBy
      ? buildGroupBuckets(pageRows, effectiveGroupBy, effectiveSubGroupBy, byId, byName)
      : undefined;

    const queryMs = Number((performance.now() - t0).toFixed(2));
    return {
      object: 'list',
      results: pageRows,
      next_cursor: nextCursor,
      has_more: hasMore,
      total: input.include_total ? totalCount : null,
      ...(groups !== undefined ? { groups } : {}),
      query_ms: queryMs,
    };
  }

  const filterClause = effectiveFilter
    ? compileFilterTree(effectiveFilter, {
        byId,
        byName,
        actorId: input.actor_id ?? null,
        nowDate,
        timezone,
      })
    : null;

  const sortKeys = compileSortKeys(effectiveSorts, byId, byName);
  const sortSig = buildSortSignature(sortKeys);
  const decodedCursor = input.cursor ? decodeCursor(input.cursor, sortSig) : null;
  const cursorPredicate = decodedCursor ? compileKeysetPredicate(sortKeys, decodedCursor) : null;

  const baseWhereParts: Array<RawBuilder<boolean>> = [
    sql<boolean>`block.workspace_id = ${input.workspace_id}::uuid`,
    sql<boolean>`block.parent_id = ${collection.block_id}::uuid`,
    sql<boolean>`block.type = 'row'`,
    sql<boolean>`block.deleted_at IS NULL`,
  ];
  if (acl) {
    baseWhereParts.push(sql<boolean>`block.id IN ${acl.readableBlocksSubquery}`);
  }
  if (filterClause) {
    baseWhereParts.push(filterClause);
  }

  const pageWhereParts = cursorPredicate ? [...baseWhereParts, cursorPredicate] : baseWhereParts;

  const orderByParts: Array<RawBuilder<unknown>> = sortKeys.map((k) => {
    const dirSql = k.direction === 'desc' ? sql`DESC` : sql`ASC`;
    const nullsSql = k.nulls === 'first' ? sql`NULLS FIRST` : sql`NULLS LAST`;
    return sql`${k.expr} ${dirSql} ${nullsSql}`;
  });
  orderByParts.push(sql`block.id ASC`);

  const fetchLimit = pageSize + 1;

  // Execute page fetch, optional exact total count, and optional SQL aggregations in parallel
  const [pageResult, totalResult, aggregationsResult] = await Promise.all([
    sql<BlockRow>`
      SELECT block.*
      FROM block
      WHERE ${sql.join(pageWhereParts, sql` AND `)}
      ORDER BY ${sql.join(orderByParts, sql`, `)}
      LIMIT ${fetchLimit}
    `.execute(db),
    input.include_total
      ? sql<{ total: string }>`
          SELECT COUNT(*)::text AS total
          FROM block
          WHERE ${sql.join(baseWhereParts, sql` AND `)}
        `.execute(db)
      : Promise.resolve(null),
    input.aggregations && Object.keys(input.aggregations).length > 0
      ? computeSqlAggregations(
          db,
          input.workspace_id,
          collection.block_id,
          filterClause,
          input.aggregations,
          byId,
          byName,
          acl,
        )
      : Promise.resolve(undefined),
  ]);

  const fetchedBlocks = pageResult.rows;
  const hasMore = fetchedBlocks.length > pageSize;
  const pageBlocks = hasMore ? fetchedBlocks.slice(0, pageSize) : fetchedBlocks;

  // Zero-N+1 batched rollup & formula evaluation for all rows in this page
  const rollupsByRow = await evaluateRollupsForRows(
    db,
    input.workspace_id,
    pageBlocks.map((b) => b.id),
    propertyDefs,
    acl?.readableBlocksSubquery,
  );
  const formulasByRow = await evaluateFormulasForRows(
    db,
    input.workspace_id,
    pageBlocks,
    propertyDefs,
    rollupsByRow,
    {
      now: nowDate,
      timezone,
      ...(acl
        ? {
            readableBlocksSubquery: acl.readableBlocksSubquery,
            filterReadableTargetIds: acl.filterReadableTargetIds,
          }
        : {}),
    },
  );

  const results: DatabaseRow[] = await stripUnauthorizedRelations(
    pageBlocks.map((b) =>
      serializeDatabaseRow(
        b,
        collection.id,
        propertyDefs,
        rollupsByRow.get(b.id),
        formulasByRow.get(b.id),
      ),
    ),
    propertyDefs,
    acl,
  );

  let nextCursor: string | null = null;
  if (hasMore && pageBlocks.length > 0) {
    const lastBlock = pageBlocks[pageBlocks.length - 1]!;
    nextCursor = encodeCursor({
      sig: sortSig,
      values: sortKeys.map((k) => k.extractFromBlock(lastBlock)),
      id: lastBlock.id,
    });
  }

  const groups = effectiveGroupBy
    ? buildGroupBuckets(results, effectiveGroupBy, effectiveSubGroupBy, byId, byName)
    : undefined;

  const queryMs = Number((performance.now() - t0).toFixed(2));

  return {
    object: 'list',
    results,
    next_cursor: nextCursor,
    has_more: hasMore,
    total: totalResult ? Number(totalResult.rows[0]?.total ?? 0) : null,
    ...(groups !== undefined ? { groups } : {}),
    ...(aggregationsResult !== undefined ? { aggregations: aggregationsResult } : {}),
    query_ms: queryMs,
  };
}
