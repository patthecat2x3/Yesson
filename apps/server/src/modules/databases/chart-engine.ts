import { performance } from 'node:perf_hooks';
import {
  type ChartAggregateRequest,
  type ChartAggregateResponse,
  type ChartAggregationFn,
  type ChartBucket,
  type ChartDateBucket,
  type ChartSeriesDef,
  type DatabaseRow,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { DatabasesService } from './service.js';

function resolveProp(
  key: string,
  byId: ReadonlyMap<string, PropertyDefRow>,
  byName: ReadonlyMap<string, PropertyDefRow>,
): PropertyDefRow {
  const found = byId.get(key) ?? byName.get(key.toLowerCase());
  if (!found) {
    throw new HttpError(400, 'validation_error', `Unknown property "${key}" in chart query`);
  }
  return found;
}

function getZonedDateParts(
  iso: string,
  timezone: string,
): { year: number; month: number; day: number } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  let tz = timezone;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? date.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? date.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? date.getUTCDate());
  return { year, month, day };
}

function bucketDateString(
  rawDate: string,
  granularity: ChartDateBucket,
  timezone: string,
): { key: string; label: string } {
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate.trim());
  let year: number;
  let month: number;
  let day: number;
  if (dateOnlyMatch) {
    year = Number(dateOnlyMatch[1]);
    month = Number(dateOnlyMatch[2]);
    day = Number(dateOnlyMatch[3]);
  } else {
    const parts = getZonedDateParts(rawDate, timezone);
    if (!parts) return { key: '__empty__', label: 'Empty' };
    ({ year, month, day } = parts);
  }

  const pad2 = (n: number) => String(n).padStart(2, '0');
  switch (granularity) {
    case 'day': {
      const k = `${year}-${pad2(month)}-${pad2(day)}`;
      return { key: k, label: k };
    }
    case 'week': {
      const utc = new Date(Date.UTC(year, month - 1, day));
      const dow = (utc.getUTCDay() + 6) % 7; // Monday = 0
      utc.setUTCDate(utc.getUTCDate() - dow);
      const k = `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
      return { key: k, label: `Week of ${k}` };
    }
    case 'quarter': {
      const q = Math.floor((month - 1) / 3) + 1;
      const k = `${year}-Q${q}`;
      return { key: k, label: k };
    }
    case 'year': {
      const k = String(year);
      return { key: k, label: k };
    }
    case 'month':
    default: {
      const k = `${year}-${pad2(month)}`;
      return { key: k, label: k };
    }
  }
}

function extractOptionLookup(
  prop: PropertyDefRow,
): Map<string, { id: string; name: string; color: string }> {
  const map = new Map<string, { id: string; name: string; color: string }>();
  if (prop.type === 'status') {
    const parsed = StatusPropertyConfigSchema.safeParse(prop.config ?? {});
    if (parsed.success) {
      for (const opt of parsed.data.options) {
        map.set(opt.id, { id: opt.id, name: opt.name, color: opt.color });
      }
    }
  } else if (prop.type === 'select' || prop.type === 'multi_select') {
    const parsed = SelectPropertyConfigSchema.safeParse(prop.config ?? {});
    if (parsed.success) {
      for (const opt of parsed.data.options) {
        map.set(opt.id, { id: opt.id, name: opt.name, color: opt.color });
      }
    }
  }
  return map;
}

function getRowRawValue(row: DatabaseRow, prop: PropertyDefRow): unknown {
  switch (prop.type) {
    case 'title':
      return row.title;
    case 'created_time':
      return row.created_at;
    case 'last_edited_time':
      return row.updated_at;
    case 'created_by':
      return row.created_by;
    case 'last_edited_by':
      return row.updated_by;
    default:
      return row.properties[prop.id];
  }
}

function extractDimensionKeys(
  row: DatabaseRow,
  prop: PropertyDefRow,
  optionLookup: ReadonlyMap<string, { id: string; name: string; color: string }>,
  dateBucket: ChartDateBucket,
  timezone: string,
): Array<{ key: string; label: string; color?: string }> {
  const raw = getRowRawValue(row, prop);
  if (raw === null || raw === undefined || raw === '') {
    return [{ key: '__empty__', label: 'Empty' }];
  }

  switch (prop.type) {
    case 'select':
    case 'status': {
      const id = String(raw);
      const opt = optionLookup.get(id);
      return [
        {
          key: id,
          label: opt?.name ?? id,
          ...(opt?.color ? { color: opt.color } : {}),
        },
      ];
    }
    case 'multi_select': {
      const arr = Array.isArray(raw) ? raw : [raw];
      if (arr.length === 0) return [{ key: '__empty__', label: 'Empty' }];
      return arr.map((item) => {
        const id = String(item);
        const opt = optionLookup.get(id);
        return {
          key: id,
          label: opt?.name ?? id,
          ...(opt?.color ? { color: opt.color } : {}),
        };
      });
    }
    case 'date': {
      const start =
        typeof raw === 'object' && raw !== null && 'start' in raw
          ? String((raw as { start?: unknown }).start ?? '')
          : typeof raw === 'string'
            ? raw
            : '';
      if (!start) return [{ key: '__empty__', label: 'Empty' }];
      return [bucketDateString(start, dateBucket, timezone)];
    }
    case 'created_time':
    case 'last_edited_time': {
      return [bucketDateString(String(raw), dateBucket, timezone)];
    }
    case 'checkbox': {
      const checked = Boolean(raw);
      return [{ key: checked ? 'true' : 'false', label: checked ? 'Checked' : 'Unchecked' }];
    }
    case 'place': {
      if (typeof raw === 'object' && raw !== null && 'name' in raw) {
        const name = String((raw as { name?: unknown }).name ?? '').trim();
        return name ? [{ key: name, label: name }] : [{ key: '__empty__', label: 'Empty' }];
      }
      const s = String(raw).trim();
      return s ? [{ key: s, label: s }] : [{ key: '__empty__', label: 'Empty' }];
    }
    case 'person': {
      const arr = Array.isArray(raw) ? raw : [raw];
      if (arr.length === 0) return [{ key: '__empty__', label: 'Empty' }];
      return arr.map((p) => {
        const label =
          typeof p === 'object' && p !== null && 'name' in p
            ? String((p as { name?: unknown }).name ?? '')
            : String(p);
        return { key: label, label };
      });
    }
    case 'unique_id': {
      if (typeof raw === 'object' && raw !== null && 'number' in raw) {
        const prefix =
          'prefix' in raw && (raw as { prefix?: unknown }).prefix
            ? `${String((raw as { prefix: unknown }).prefix)}-`
            : '';
        const formatted = `${prefix}${String((raw as { number: unknown }).number)}`;
        return [{ key: formatted, label: formatted }];
      }
      return [{ key: String(raw), label: String(raw) }];
    }
    default: {
      if (typeof raw === 'object' && raw !== null && 'value' in raw) {
        const v = (raw as { value?: unknown }).value;
        if (v === null || v === undefined || v === '')
          return [{ key: '__empty__', label: 'Empty' }];
        return [{ key: String(v), label: String(v) }];
      }
      const s = String(raw).trim();
      return s ? [{ key: s, label: s }] : [{ key: '__empty__', label: 'Empty' }];
    }
  }
}

function extractNumericValue(row: DatabaseRow, prop: PropertyDefRow | null): number | null {
  if (!prop) return null;
  const raw = getRowRawValue(row, prop);
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') {
    const n = Number(raw.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  if (typeof raw === 'object') {
    if ('number' in raw && typeof (raw as { number?: unknown }).number === 'number') {
      return (raw as { number: number }).number;
    }
    if ('value' in raw && typeof (raw as { value?: unknown }).value === 'number') {
      return (raw as { value: number }).value;
    }
  }
  return null;
}

interface CellAccumulator {
  count: number;
  sum: number;
  numCount: number;
  min: number;
  max: number;
}

function createAccumulator(): CellAccumulator {
  return {
    count: 0,
    sum: 0,
    numCount: 0,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
  };
}

function pushAccumulator(acc: CellAccumulator, num: number | null): void {
  acc.count += 1;
  if (num !== null && Number.isFinite(num)) {
    acc.sum += num;
    acc.numCount += 1;
    if (num < acc.min) acc.min = num;
    if (num > acc.max) acc.max = num;
  }
}

function finalizeAccumulator(acc: CellAccumulator, fn: ChartAggregationFn): number {
  switch (fn) {
    case 'count':
      return acc.count;
    case 'sum':
      return Number(acc.sum.toFixed(4));
    case 'avg':
      return acc.numCount > 0 ? Number((acc.sum / acc.numCount).toFixed(4)) : 0;
    case 'min':
      return acc.numCount > 0 ? Number(acc.min.toFixed(4)) : 0;
    case 'max':
      return acc.numCount > 0 ? Number(acc.max.toFixed(4)) : 0;
    default:
      return acc.count;
  }
}

export async function aggregateDatabaseChart(
  db: Kysely<Database>,
  databasesService: DatabasesService,
  collectionId: string,
  req: ChartAggregateRequest,
  aclOptions?: { actorId: string | null; enforceAcl: boolean },
): Promise<ChartAggregateResponse> {
  const startedAt = performance.now();

  const collection = await db
    .selectFrom('collection')
    .selectAll()
    .where('id', '=', collectionId)
    .where('workspace_id', '=', req.workspace_id)
    .executeTakeFirst();

  if (!collection) {
    throw new HttpError(404, 'not_found', `Database collection "${collectionId}" not found`);
  }

  const properties = await db
    .selectFrom('property_def')
    .selectAll()
    .where('collection_id', '=', collectionId)
    .where('workspace_id', '=', req.workspace_id)
    .orderBy('sort_key', 'asc')
    .execute();

  const byId = new Map(properties.map((p) => [p.id, p]));
  const byName = new Map(properties.map((p) => [p.name.toLowerCase(), p]));

  const xProp = resolveProp(req.x_property_id, byId, byName);
  const yProp = req.y_property_id ? resolveProp(req.y_property_id, byId, byName) : null;
  const groupProp = req.group_by_property_id
    ? resolveProp(req.group_by_property_id, byId, byName)
    : null;

  if (req.aggregation !== 'count' && !yProp) {
    throw new HttpError(
      400,
      'validation_error',
      `Chart aggregation "${req.aggregation}" requires y_property_id`,
    );
  }

  const xOptions = extractOptionLookup(xProp);
  const groupOptions = groupProp ? extractOptionLookup(groupProp) : new Map();

  const seriesMap = new Map<string, ChartSeriesDef>();
  const defaultSeriesKey = 'default';
  if (!groupProp) {
    seriesMap.set(defaultSeriesKey, {
      key: defaultSeriesKey,
      label:
        req.aggregation === 'count'
          ? 'Count'
          : `${req.aggregation.toUpperCase()}(${yProp?.name ?? ''})`,
    });
  }

  interface BucketState {
    key: string;
    label: string;
    totalAcc: CellAccumulator;
    seriesAcc: Map<string, CellAccumulator>;
  }

  const bucketMap = new Map<string, BucketState>();
  const dateBucket = req.date_bucket ?? 'month';
  const timezone = req.timezone ?? 'UTC';

  // Stream-accumulate bounded pages directly into bucketMap instead of buffering unbounded rows in RAM
  const MAX_CHART_SCAN_ROWS = 25_000;
  const CHART_PAGE_SIZE = 1000;
  const maxPages = Math.ceil(MAX_CHART_SCAN_ROWS / CHART_PAGE_SIZE);
  let totalRowsScanned = 0;
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const remaining = MAX_CHART_SCAN_ROWS - totalRowsScanned;
    if (remaining <= 0) break;
    const queryResult = await databasesService.queryCollection(
      collectionId,
      {
        workspace_id: req.workspace_id,
        ...(req.view_id ? { view_id: req.view_id } : {}),
        ...(req.filter !== undefined ? { filter: req.filter } : {}),
        cursor,
        page_size: Math.min(CHART_PAGE_SIZE, remaining),
        include_total: false,
        timezone,
        ...(req.actor_id !== undefined ? { actor_id: req.actor_id } : {}),
        ...(req.now ? { now: req.now } : {}),
      },
      aclOptions,
    );

    for (const row of queryResult.results) {
      totalRowsScanned += 1;
      const xDims = extractDimensionKeys(row, xProp, xOptions, dateBucket, timezone);
      const seriesDims: Array<{ key: string; label: string; color?: string }> = groupProp
        ? extractDimensionKeys(row, groupProp, groupOptions, dateBucket, timezone)
        : [{ key: defaultSeriesKey, label: seriesMap.get(defaultSeriesKey)!.label }];
      const yNum = extractNumericValue(row, yProp);

      for (const xDim of xDims) {
        let bucket = bucketMap.get(xDim.key);
        if (!bucket) {
          bucket = {
            key: xDim.key,
            label: xDim.label,
            totalAcc: createAccumulator(),
            seriesAcc: new Map(),
          };
          bucketMap.set(xDim.key, bucket);
        }
        pushAccumulator(bucket.totalAcc, yNum);

        for (const sDim of seriesDims) {
          if (!seriesMap.has(sDim.key)) {
            seriesMap.set(sDim.key, {
              key: sDim.key,
              label: sDim.label,
              ...(sDim.color ? { color: sDim.color } : {}),
            });
          }
          let sAcc = bucket.seriesAcc.get(sDim.key);
          if (!sAcc) {
            sAcc = createAccumulator();
            bucket.seriesAcc.set(sDim.key, sAcc);
          }
          pushAccumulator(sAcc, yNum);
        }
      }
    }

    if (!queryResult.has_more || !queryResult.next_cursor) {
      break;
    }
    cursor = queryResult.next_cursor;
  }

  const series = Array.from(seriesMap.values());
  let buckets: ChartBucket[] = Array.from(bucketMap.values()).map((b) => {
    const values: Record<string, number> = {};
    for (const s of series) {
      const sAcc = b.seriesAcc.get(s.key);
      values[s.key] = sAcc ? finalizeAccumulator(sAcc, req.aggregation) : 0;
    }
    const total = finalizeAccumulator(b.totalAcc, req.aggregation);
    return {
      key: b.key,
      label: b.label,
      total,
      count: b.totalAcc.count,
      values,
    };
  });

  if (req.omit_zero_values) {
    buckets = buckets.filter((b) => b.total !== 0);
  }

  const sortBy = req.sort_by ?? 'x_asc';
  buckets.sort((a, b) => {
    switch (sortBy) {
      case 'x_asc':
        return a.key.localeCompare(b.key, undefined, { numeric: true });
      case 'x_desc':
        return b.key.localeCompare(a.key, undefined, { numeric: true });
      case 'y_asc':
        return a.total - b.total || a.key.localeCompare(b.key);
      case 'y_desc':
        return b.total - a.total || a.key.localeCompare(b.key);
    }
  });

  const queryMs = Number((performance.now() - startedAt).toFixed(2));
  return {
    buckets,
    series,
    total_rows: totalRowsScanned,
    aggregation: req.aggregation,
    x_property_id: xProp.id,
    y_property_id: yProp?.id ?? null,
    group_by_property_id: groupProp?.id ?? null,
    query_ms: queryMs,
  };
}
