import type {
  ChartAggregationFn,
  ChartColorPalette,
  ChartDateBucket,
  ChartSortBy,
  ChartType,
} from '@yesson/contracts';
import { BarChart3, LineChart as LineChartIcon, PieChart as PieChartIcon, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ChartViewSettings,
  ClientCollection,
  ClientCollectionView,
  ClientPropertyDef,
  EvaluatedRow,
} from '../types';
import { DEFAULT_CHART_VIEW_SETTINGS, getSelectOptions } from '../types';

export interface ChartViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
}

const CHART_PALETTES: Record<ChartColorPalette, readonly string[]> = {
  default: ['#2563eb', '#0ea5e9', '#6366f1', '#14b8a6', '#8b5cf6', '#3b82f6'],
  colorful: ['#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4'],
  ocean: ['#0284c7', '#0369a1', '#0ea5e9', '#06b6d4', '#14b8a6', '#38bdf8'],
  sunset: ['#f97316', '#ef4444', '#ec4899', '#f59e0b', '#eab308', '#fb7185'],
  forest: ['#15803d', '#16a34a', '#22c55e', '#10b981', '#059669', '#84cc16'],
  monochrome: ['#171717', '#404040', '#525252', '#737373', '#a3a3a3', '#d4d4d4'],
};

function bucketDateClient(rawDate: string, granularity: ChartDateBucket): { key: string; label: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate.trim());
  let year: number;
  let month: number;
  let day: number;
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) return { key: '__empty__', label: 'Empty' };
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
  }
  const pad2 = (n: number) => String(n).padStart(2, '0');
  switch (granularity) {
    case 'day': {
      const k = `${year}-${pad2(month)}-${pad2(day)}`;
      return { key: k, label: k };
    }
    case 'week': {
      const utc = new Date(Date.UTC(year, month - 1, day));
      const dow = (utc.getUTCDay() + 6) % 7;
      utc.setUTCDate(utc.getUTCDate() - dow);
      const k = `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
      return { key: k, label: `Week of ${k}` };
    }
    case 'quarter': {
      const q = Math.floor((month - 1) / 3) + 1;
      return { key: `${year}-Q${q}`, label: `${year}-Q${q}` };
    }
    case 'year':
      return { key: String(year), label: String(year) };
    case 'month':
    default:
      return { key: `${year}-${pad2(month)}`, label: `${year}-${pad2(month)}` };
  }
}

function getRowValue(er: EvaluatedRow, prop: ClientPropertyDef): unknown {
  if (prop.type === 'title') return er.row.title;
  if (prop.type === 'created_time') return er.row.createdAt;
  if (prop.type === 'last_edited_time') return er.row.updatedAt;
  if (prop.type === 'created_by') return er.row.createdBy;
  if (prop.type === 'last_edited_by') return er.row.updatedBy;
  if (prop.type === 'formula' || prop.type === 'rollup') return er.computed[prop.id];
  return er.row.properties[prop.id];
}

function extractClientDimKeys(
  er: EvaluatedRow,
  prop: ClientPropertyDef,
  dateBucket: ChartDateBucket,
): Array<{ key: string; label: string }> {
  const raw = getRowValue(er, prop);
  if (raw === null || raw === undefined || raw === '') {
    return [{ key: '__empty__', label: 'Empty' }];
  }
  if (prop.type === 'select' || prop.type === 'status') {
    const opts = getSelectOptions(prop);
    const id = String(raw);
    const found = opts.find((o) => o.id === id);
    return [{ key: id, label: found?.name ?? id }];
  }
  if (prop.type === 'multi_select') {
    const opts = getSelectOptions(prop);
    const arr = Array.isArray(raw) ? raw : [raw];
    if (arr.length === 0) return [{ key: '__empty__', label: 'Empty' }];
    return arr.map((item) => {
      const id = String(item);
      const found = opts.find((o) => o.id === id);
      return { key: id, label: found?.name ?? id };
    });
  }
  if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
    const start =
      typeof raw === 'object' && raw !== null && 'start' in raw
        ? String((raw as { start?: unknown }).start ?? '')
        : String(raw);
    if (!start) return [{ key: '__empty__', label: 'Empty' }];
    return [bucketDateClient(start, dateBucket)];
  }
  if (prop.type === 'checkbox') {
    return [{ key: raw ? 'true' : 'false', label: raw ? 'Checked' : 'Unchecked' }];
  }
  if (prop.type === 'place') {
    if (typeof raw === 'object' && raw !== null && 'name' in raw) {
      const name = String((raw as { name?: unknown }).name ?? '').trim();
      return name ? [{ key: name, label: name }] : [{ key: '__empty__', label: 'Empty' }];
    }
  }
  if (typeof raw === 'object' && raw !== null && 'value' in raw) {
    const v = (raw as { value?: unknown }).value;
    if (v === null || v === undefined || v === '') return [{ key: '__empty__', label: 'Empty' }];
    return [{ key: String(v), label: String(v) }];
  }
  const s = String(raw).trim();
  return s ? [{ key: s, label: s }] : [{ key: '__empty__', label: 'Empty' }];
}

function extractClientNumber(er: EvaluatedRow, prop: ClientPropertyDef | null): number | null {
  if (!prop) return null;
  const raw = getRowValue(er, prop);
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') {
    const n = Number(raw.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  if (typeof raw === 'object' && 'value' in raw && typeof (raw as { value?: unknown }).value === 'number') {
    return (raw as { value: number }).value;
  }
  return null;
}

interface Acc {
  count: number;
  sum: number;
  numCount: number;
  min: number;
  max: number;
}

function newAcc(): Acc {
  return { count: 0, sum: 0, numCount: 0, min: Infinity, max: -Infinity };
}

function addAcc(a: Acc, num: number | null) {
  a.count += 1;
  if (num !== null && Number.isFinite(num)) {
    a.sum += num;
    a.numCount += 1;
    if (num < a.min) a.min = num;
    if (num > a.max) a.max = num;
  }
}

function finishAcc(a: Acc, fn: ChartAggregationFn): number {
  switch (fn) {
    case 'count':
      return a.count;
    case 'sum':
      return Number(a.sum.toFixed(2));
    case 'avg':
      return a.numCount > 0 ? Number((a.sum / a.numCount).toFixed(2)) : 0;
    case 'min':
      return a.numCount > 0 ? Number(a.min.toFixed(2)) : 0;
    case 'max':
      return a.numCount > 0 ? Number(a.max.toFixed(2)) : 0;
  }
}

export function ChartView({ collection, view, rows, onUpdateView }: ChartViewProps) {
  const [showConfig, setShowConfig] = useState(true);
  const cfg: ChartViewSettings = {
    ...DEFAULT_CHART_VIEW_SETTINGS,
    ...(view.settings.chart ?? {}),
  };

  const updateChart = (patch: Partial<ChartViewSettings>) => {
    onUpdateView((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        chart: {
          ...DEFAULT_CHART_VIEW_SETTINGS,
          ...(prev.settings.chart ?? {}),
          ...patch,
        },
      },
    }));
  };

  const xProp =
    collection.properties.find((p) => p.id === cfg.xPropertyId) ??
    collection.properties.find((p) => p.type === 'status' || p.type === 'select') ??
    collection.properties[0] ??
    null;

  const numericProps = useMemo(
    () =>
      collection.properties.filter(
        (p) =>
          p.type === 'number' ||
          p.type === 'formula' ||
          p.type === 'rollup' ||
          p.type === 'checkbox',
      ),
    [collection.properties],
  );

  const yProp =
    cfg.aggregation === 'count'
      ? null
      : (collection.properties.find((p) => p.id === cfg.yPropertyId) ?? numericProps[0] ?? null);

  const groupProp = cfg.groupByPropertyId
    ? (collection.properties.find((p) => p.id === cfg.groupByPropertyId) ?? null)
    : null;

  const isDateX =
    xProp?.type === 'date' || xProp?.type === 'created_time' || xProp?.type === 'last_edited_time';

  const { chartData, seriesList } = useMemo(() => {
    if (!xProp) return { chartData: [], seriesList: [] };

    const seriesMap = new Map<string, { key: string; label: string }>();
    const defaultSeriesKey = 'value';
    if (!groupProp) {
      seriesMap.set(defaultSeriesKey, {
        key: defaultSeriesKey,
        label: cfg.aggregation === 'count' ? 'Count' : `${cfg.aggregation.toUpperCase()}(${yProp?.name ?? ''})`,
      });
    }

    const bucketMap = new Map<
      string,
      { key: string; label: string; totalAcc: Acc; seriesAcc: Map<string, Acc> }
    >();

    for (const er of rows) {
      const xDims = extractClientDimKeys(er, xProp, cfg.dateBucket);
      const sDims = groupProp
        ? extractClientDimKeys(er, groupProp, cfg.dateBucket)
        : [{ key: defaultSeriesKey, label: seriesMap.get(defaultSeriesKey)!.label }];
      const num = extractClientNumber(er, yProp);

      for (const xd of xDims) {
        let bucket = bucketMap.get(xd.key);
        if (!bucket) {
          bucket = { key: xd.key, label: xd.label, totalAcc: newAcc(), seriesAcc: new Map() };
          bucketMap.set(xd.key, bucket);
        }
        addAcc(bucket.totalAcc, num);
        for (const sd of sDims) {
          if (!seriesMap.has(sd.key)) {
            seriesMap.set(sd.key, { key: sd.key, label: sd.label });
          }
          let sAcc = bucket.seriesAcc.get(sd.key);
          if (!sAcc) {
            sAcc = newAcc();
            bucket.seriesAcc.set(sd.key, sAcc);
          }
          addAcc(sAcc, num);
        }
      }
    }

    const sList = Array.from(seriesMap.values());
    let data = Array.from(bucketMap.values()).map((b) => {
      const rowObj: Record<string, string | number> = {
        key: b.key,
        name: b.label,
        total: finishAcc(b.totalAcc, cfg.aggregation),
      };
      for (const s of sList) {
        const sAcc = b.seriesAcc.get(s.key);
        rowObj[s.key] = sAcc ? finishAcc(sAcc, cfg.aggregation) : 0;
      }
      return rowObj;
    });

    if (cfg.omitZeroValues) {
      data = data.filter((d) => Number(d['total']) !== 0);
    }

    data.sort((a, b) => {
      const ak = String(a['key']);
      const bk = String(b['key']);
      const at = Number(a['total']);
      const bt = Number(b['total']);
      switch (cfg.sortBy) {
        case 'x_asc':
          return ak.localeCompare(bk, undefined, { numeric: true });
        case 'x_desc':
          return bk.localeCompare(ak, undefined, { numeric: true });
        case 'y_asc':
          return at - bt || ak.localeCompare(bk);
        case 'y_desc':
          return bt - at || ak.localeCompare(bk);
      }
    });

    return { chartData: data, seriesList: sList };
  }, [cfg.aggregation, cfg.dateBucket, cfg.omitZeroValues, cfg.sortBy, groupProp, rows, xProp, yProp]);

  const colors = CHART_PALETTES[cfg.palette] ?? CHART_PALETTES.colorful;
  const resolvedXAxisLabel = cfg.xAxisLabel.trim() || xProp?.name || 'Category';
  const resolvedYAxisLabel =
    cfg.yAxisLabel.trim() ||
    (cfg.aggregation === 'count' ? 'Count' : `${cfg.aggregation.toUpperCase()} (${yProp?.name ?? ''})`);

  return (
    <div data-testid="db-chart-view" className="flex flex-col gap-3 p-4">
      {/* Chart Header & Quick Type Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 dark:border-neutral-800 dark:bg-neutral-900">
          {(
            [
              { type: 'vertical_bar', label: 'Vertical Bar', icon: BarChart3 },
              { type: 'horizontal_bar', label: 'Horizontal Bar', icon: BarChart3 },
              { type: 'line', label: 'Line', icon: LineChartIcon },
              { type: 'donut', label: 'Donut', icon: PieChartIcon },
            ] as { type: ChartType; label: string; icon: typeof BarChart3 }[]
          ).map((item) => {
            const Icon = item.icon;
            const active = cfg.chartType === item.type;
            return (
              <button
                key={item.type}
                type="button"
                data-testid={`chart-type-${item.type}`}
                onClick={() => updateChart({ chartType: item.type })}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-neutral-800 dark:text-blue-400'
                    : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="chart-toggle-config"
          onClick={() => setShowConfig((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-2.5 py-1 text-xs text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{showConfig ? 'Hide options' : 'Chart options'}</span>
        </button>
      </div>

      {/* Chart Configuration Panel */}
      {showConfig && (
        <div
          data-testid="chart-config-panel"
          className="grid gap-2.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-neutral-800 dark:bg-neutral-900/50"
        >
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">X-Axis / Group</span>
            <select
              data-testid="chart-x-property-select"
              value={xProp?.id ?? ''}
              onChange={(e) => updateChart({ xPropertyId: e.target.value || null })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              {collection.properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">Aggregation</span>
            <select
              data-testid="chart-aggregation-select"
              value={cfg.aggregation}
              onChange={(e) => updateChart({ aggregation: e.target.value as ChartAggregationFn })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              <option value="count">Count</option>
              <option value="sum">Sum</option>
              <option value="avg">Average</option>
              <option value="min">Min</option>
              <option value="max">Max</option>
            </select>
          </label>

          {cfg.aggregation !== 'count' && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-neutral-500">Y-Axis Property</span>
              <select
                data-testid="chart-y-property-select"
                value={yProp?.id ?? ''}
                onChange={(e) => updateChart({ yPropertyId: e.target.value || null })}
                className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
              >
                {numericProps.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {cfg.chartType !== 'donut' && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-neutral-500">Stacked / Series By</span>
              <select
                data-testid="chart-stack-select"
                value={cfg.groupByPropertyId ?? ''}
                onChange={(e) => updateChart({ groupByPropertyId: e.target.value || null })}
                className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
              >
                <option value="">None (single series)</option>
                {collection.properties
                  .filter((p) => p.id !== xProp?.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
          )}

          {isDateX && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-neutral-500">Date Bucket</span>
              <select
                data-testid="chart-date-bucket-select"
                value={cfg.dateBucket}
                onChange={(e) => updateChart({ dateBucket: e.target.value as ChartDateBucket })}
                className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
              >
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
                <option value="quarter">Quarter</option>
                <option value="year">Year</option>
              </select>
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">Sort</span>
            <select
              data-testid="chart-sort-select"
              value={cfg.sortBy}
              onChange={(e) => updateChart({ sortBy: e.target.value as ChartSortBy })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              <option value="x_asc">X Ascending</option>
              <option value="x_desc">X Descending</option>
              <option value="y_desc">Y High → Low</option>
              <option value="y_asc">Y Low → High</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">Color Palette</span>
            <select
              data-testid="chart-palette-select"
              value={cfg.palette}
              onChange={(e) => updateChart({ palette: e.target.value as ChartColorPalette })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              <option value="colorful">Colorful</option>
              <option value="default">Default Blue</option>
              <option value="ocean">Ocean</option>
              <option value="sunset">Sunset</option>
              <option value="forest">Forest</option>
              <option value="monochrome">Monochrome</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">X-Axis Label</span>
            <input
              type="text"
              data-testid="chart-x-label-input"
              value={cfg.xAxisLabel}
              placeholder={xProp?.name ?? 'Category'}
              onChange={(e) => updateChart({ xAxisLabel: e.target.value })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-neutral-500">Y-Axis Label</span>
            <input
              type="text"
              data-testid="chart-y-label-input"
              value={cfg.yAxisLabel}
              placeholder={resolvedYAxisLabel}
              onChange={(e) => updateChart({ yAxisLabel: e.target.value })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
            <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
              <input
                type="checkbox"
                data-testid="chart-show-data-labels"
                checked={cfg.showDataLabels}
                onChange={(e) => updateChart({ showDataLabels: e.target.checked })}
              />
              <span>Data labels</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
              <input
                type="checkbox"
                data-testid="chart-show-axis-labels"
                checked={cfg.showAxisLabels}
                onChange={(e) => updateChart({ showAxisLabels: e.target.checked })}
              />
              <span>Axis labels</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
              <input
                type="checkbox"
                data-testid="chart-show-legend"
                checked={cfg.showLegend}
                onChange={(e) => updateChart({ showLegend: e.target.checked })}
              />
              <span>Legend</span>
            </label>
          </div>
        </div>
      )}

      {/* Interactive Chart Canvas */}
      <div
        data-testid="chart-canvas"
        data-chart-type={cfg.chartType}
        data-chart-palette={cfg.palette}
        className="h-[340px] w-full rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950"
      >
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-neutral-400">
            No matching rows to plot.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {cfg.chartType === 'vertical_bar' ? (
              <BarChart data={chartData} margin={{ top: 18, right: 20, left: 12, bottom: 24 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedXAxisLabel,
                          position: 'insideBottom' as const,
                          offset: -12,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedYAxisLabel,
                          angle: -90,
                          position: 'insideLeft' as const,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <Tooltip />
                {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                {seriesList.map((s, idx) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    {...(groupProp ? { stackId: 'stack' } : {})}
                    fill={colors[idx % colors.length] ?? '#2563eb'}
                    radius={groupProp ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                    isAnimationActive={false}
                  >
                    {cfg.showDataLabels && <LabelList dataKey={s.key} position="top" fontSize={11} />}
                  </Bar>
                ))}
              </BarChart>
            ) : cfg.chartType === 'horizontal_bar' ? (
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 16, right: 28, left: 24, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedYAxisLabel,
                          position: 'insideBottom' as const,
                          offset: -10,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={90}
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedXAxisLabel,
                          angle: -90,
                          position: 'insideLeft' as const,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <Tooltip />
                {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                {seriesList.map((s, idx) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    {...(groupProp ? { stackId: 'stack' } : {})}
                    fill={colors[idx % colors.length] ?? '#2563eb'}
                    radius={groupProp ? [0, 0, 0, 0] : [0, 4, 4, 0]}
                    isAnimationActive={false}
                  >
                    {cfg.showDataLabels && <LabelList dataKey={s.key} position="right" fontSize={11} />}
                  </Bar>
                ))}
              </BarChart>
            ) : cfg.chartType === 'line' ? (
              <LineChart data={chartData} margin={{ top: 18, right: 20, left: 12, bottom: 24 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedXAxisLabel,
                          position: 'insideBottom' as const,
                          offset: -12,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  {...(cfg.showAxisLabels
                    ? {
                        label: {
                          value: resolvedYAxisLabel,
                          angle: -90,
                          position: 'insideLeft' as const,
                          fontSize: 11,
                        },
                      }
                    : {})}
                />
                <Tooltip />
                {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                {seriesList.map((s, idx) => (
                  <Line
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={colors[idx % colors.length] ?? '#2563eb'}
                    strokeWidth={2.25}
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                    isAnimationActive={false}
                  >
                    {cfg.showDataLabels && <LabelList dataKey={s.key} position="top" fontSize={11} />}
                  </Line>
                ))}
              </LineChart>
            ) : (
              <PieChart>
                <Tooltip />
                {cfg.showLegend && <Legend />}
                <Pie
                  data={chartData}
                  dataKey="total"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={64}
                  outerRadius={112}
                  paddingAngle={2}
                  label={cfg.showDataLabels ? ({ name, value }) => `${name}: ${value}` : false}
                  isAnimationActive={false}
                >
                  {chartData.map((entry, idx) => (
                    <Cell key={String(entry['key'])} fill={colors[idx % colors.length] ?? '#2563eb'} />
                  ))}
                </Pie>
              </PieChart>
            )}
          </ResponsiveContainer>
        )}
      </div>

      {/* Accessible Bucket Summary Strip */}
      <div
        data-testid="chart-summary-strip"
        className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500"
      >
        <span>
          {rows.length} rows · {chartData.length} buckets
        </span>
        {chartData.slice(0, 6).map((b) => (
          <span
            key={String(b['key'])}
            data-testid={`chart-bucket-${String(b['name'])}`}
            className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
          >
            {String(b['name'])}: <strong>{String(b['total'])}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}
