import type {
  ChartAggregationFn,
  ChartColorPalette,
  ChartDateBucket,
  ChartSortBy,
  ChartType,
} from '@yesson/contracts';
import { Select, Switch } from '@yesson/ui';
import {
  BarChart3,
  LineChart as LineChartIcon,
  PieChart as PieChartIcon,
  SlidersHorizontal,
  X,
} from 'lucide-react';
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
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { Translate } from '../../../lib/i18n/types';

export interface ChartViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow?: ((rowId: string) => void) | undefined;
  /** Compact mode hides outer padding/extra chrome when embedded in a DashboardView widget */
  compact?: boolean;
}

const CHART_PALETTES: Record<ChartColorPalette, readonly string[]> = {
  // Notion 10-hue palette mapped onto 'colorful' (default)
  colorful: [
    '#337EA9',
    '#448361',
    '#D9730D',
    '#9065B0',
    '#C14C8A',
    '#D44C47',
    '#CB912F',
    '#9F6B53',
    '#787774',
    '#2383E2',
  ],
  default: ['#2383E2', '#337EA9', '#5E87C9', '#9065B0', '#448361', '#787774'],
  ocean: ['#0284c7', '#0369a1', '#0ea5e9', '#06b6d4', '#14b8a6', '#38bdf8'],
  sunset: ['#f97316', '#ef4444', '#ec4899', '#f59e0b', '#eab308', '#fb7185'],
  forest: ['#15803d', '#16a34a', '#22c55e', '#10b981', '#059669', '#84cc16'],
  monochrome: ['#37352F', '#5A5854', '#787774', '#9B9A97', '#BDBCB8', '#D9D8D4'],
};

function bucketDateClient(
  rawDate: string,
  granularity: ChartDateBucket,
  t: Translate,
): { key: string; label: string } {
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
    if (Number.isNaN(d.getTime())) return { key: '__empty__', label: t('databases.emptyBucket') };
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
      return { key: k, label: t('databases.weekOfK', { k }) };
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
  t: Translate,
): Array<{ key: string; label: string }> {
  const raw = getRowValue(er, prop);
  if (raw === null || raw === undefined || raw === '') {
    return [{ key: '__empty__', label: t('databases.emptyBucket') }];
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
    if (arr.length === 0) return [{ key: '__empty__', label: t('databases.emptyBucket') }];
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
    if (!start) return [{ key: '__empty__', label: t('databases.emptyBucket') }];
    return [bucketDateClient(start, dateBucket, t)];
  }
  if (prop.type === 'checkbox') {
    return [
      {
        key: raw ? 'true' : 'false',
        label: raw ? t('databases.checked') : t('databases.unchecked'),
      },
    ];
  }
  if (prop.type === 'place') {
    if (typeof raw === 'object' && raw !== null && 'name' in raw) {
      const name = String((raw as { name?: unknown }).name ?? '').trim();
      return name
        ? [{ key: name, label: name }]
        : [{ key: '__empty__', label: t('databases.emptyBucket') }];
    }
  }
  if (typeof raw === 'object' && raw !== null && 'value' in raw) {
    const v = (raw as { value?: unknown }).value;
    if (v === null || v === undefined || v === '')
      return [{ key: '__empty__', label: t('databases.emptyBucket') }];
    return [{ key: String(v), label: String(v) }];
  }
  const s = String(raw).trim();
  return s ? [{ key: s, label: s }] : [{ key: '__empty__', label: t('databases.emptyBucket') }];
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
  if (
    typeof raw === 'object' &&
    'value' in raw &&
    typeof (raw as { value?: unknown }).value === 'number'
  ) {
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

export function ChartView({
  collection,
  view,
  rows,
  onUpdateView,
  onOpenRow,
  compact = false,
}: ChartViewProps) {
  const { t } = useI18n();
  const [showConfig, setShowConfig] = useState(false);
  const [drillBucketKey, setDrillBucketKey] = useState<string | null>(null);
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

  const { chartData, seriesList, rowsByBucketKey, grandTotal } = useMemo(() => {
    if (!xProp) {
      return {
        chartData: [],
        seriesList: [],
        rowsByBucketKey: new Map<string, EvaluatedRow[]>(),
        grandTotal: 0,
      };
    }

    const seriesMap = new Map<string, { key: string; label: string }>();
    const defaultSeriesKey = 'value';
    if (!groupProp) {
      seriesMap.set(defaultSeriesKey, {
        key: defaultSeriesKey,
        label:
          cfg.aggregation === 'count'
            ? t('databases.count')
            : `${cfg.aggregation.toUpperCase()}(${yProp?.name ?? ''})`,
      });
    }

    const bucketMap = new Map<
      string,
      {
        key: string;
        label: string;
        totalAcc: Acc;
        seriesAcc: Map<string, Acc>;
        items: EvaluatedRow[];
      }
    >();

    for (const er of rows) {
      const xDims = extractClientDimKeys(er, xProp, cfg.dateBucket, t);
      const sDims = groupProp
        ? extractClientDimKeys(er, groupProp, cfg.dateBucket, t)
        : [{ key: defaultSeriesKey, label: seriesMap.get(defaultSeriesKey)!.label }];
      const num = extractClientNumber(er, yProp);

      for (const xd of xDims) {
        let bucket = bucketMap.get(xd.key);
        if (!bucket) {
          bucket = {
            key: xd.key,
            label: xd.label,
            totalAcc: newAcc(),
            seriesAcc: new Map(),
            items: [],
          };
          bucketMap.set(xd.key, bucket);
        }
        bucket.items.push(er);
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
    const rowsByBucket = new Map<string, EvaluatedRow[]>();
    let data = Array.from(bucketMap.values()).map((b) => {
      rowsByBucket.set(b.key, b.items);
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

    const total = Number(data.reduce((s, d) => s + Number(d['total'] ?? 0), 0).toFixed(2));
    return { chartData: data, seriesList: sList, rowsByBucketKey: rowsByBucket, grandTotal: total };
  }, [
    cfg.aggregation,
    cfg.dateBucket,
    cfg.omitZeroValues,
    cfg.sortBy,
    groupProp,
    rows,
    xProp,
    yProp,
    t,
  ]);

  const drillRows = drillBucketKey ? (rowsByBucketKey.get(drillBucketKey) ?? []) : [];
  const drillLabel = drillBucketKey
    ? String(chartData.find((d) => d['key'] === drillBucketKey)?.['name'] ?? drillBucketKey)
    : '';

  const colors = CHART_PALETTES[cfg.palette] ?? CHART_PALETTES.colorful;
  const resolvedXAxisLabel = cfg.xAxisLabel.trim() || xProp?.name || t('databases.category');
  const resolvedYAxisLabel =
    cfg.yAxisLabel.trim() ||
    (cfg.aggregation === 'count'
      ? t('databases.count')
      : `${cfg.aggregation.toUpperCase()} (${yProp?.name ?? ''})`);

  return (
    <div
      data-testid={compact ? 'dashboard-chart-engine' : 'db-chart-view'}
      className={compact ? 'flex flex-col gap-2' : 'flex flex-col gap-3 p-4'}
    >
      {/* Chart Header & Quick Type Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-1 rounded-lg border p-0.5"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          {(
            [
              { type: 'vertical_bar', label: t('databases.verticalBar'), icon: BarChart3 },
              { type: 'horizontal_bar', label: t('databases.horizontalBar'), icon: BarChart3 },
              { type: 'line', label: t('databases.line'), icon: LineChartIcon },
              { type: 'donut', label: t('databases.donut'), icon: PieChartIcon },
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
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer yesson-hover"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--yesson-bg-elevated)',
                        color: 'var(--yesson-accent)',
                        boxShadow: 'var(--yesson-shadow-popover)',
                      }
                    : { color: 'var(--yesson-text-muted)' }
                }
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="chart-customize-btn"
          onClick={() => setShowConfig((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
          style={{
            borderColor: showConfig ? 'var(--yesson-accent)' : 'var(--yesson-border)',
            backgroundColor: showConfig ? 'var(--yesson-accent-subtle)' : undefined,
            color: showConfig ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
          }}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{showConfig ? t('editor.done') : t('databases.editChart')}</span>
        </button>
      </div>

      {/* Main Chart Canvas + Collapsible Right Edit Chart Drawer */}
      <div className="flex flex-col gap-3 lg:flex-row">
        <div
          data-testid={compact ? 'dashboard-chart-canvas' : 'chart-canvas'}
          data-chart-type={cfg.chartType}
          data-chart-palette={cfg.palette}
          className={`relative min-w-0 flex-1 select-none rounded-[10px] ${compact ? 'h-[240px] p-2' : 'h-[360px] border p-4'}`}
          style={
            compact
              ? { backgroundColor: 'var(--yesson-bg)' }
              : {
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }
          }
        >
          {chartData.length === 0 ? (
            <div
              className="flex h-full items-center justify-center text-sm"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.noMatchingRowsToPlot')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {cfg.chartType === 'vertical_bar' ? (
                <BarChart data={chartData} margin={{ top: 18, right: 20, left: 12, bottom: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.22} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                  <Tooltip
                    cursor={{ fill: 'var(--yesson-bg-hover)', stroke: 'none' }}
                    contentStyle={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      border: '1px solid var(--yesson-border)',
                      borderRadius: 8,
                      color: 'var(--yesson-text)',
                      fontSize: 12,
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                    labelStyle={{ color: 'var(--yesson-text)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--yesson-text)' }}
                  />
                  {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                  {seriesList.map((s, idx) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      {...(groupProp ? { stackId: 'stack' } : {})}
                      fill={colors[idx % colors.length] ?? '#337EA9'}
                      radius={groupProp ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                      isAnimationActive={false}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const k = (entry as { key?: string })?.key;
                        if (k) setDrillBucketKey((prev) => (prev === k ? null : k));
                      }}
                    >
                      {cfg.showDataLabels && (
                        <LabelList dataKey={s.key} position="top" fontSize={11} />
                      )}
                    </Bar>
                  ))}
                </BarChart>
              ) : cfg.chartType === 'horizontal_bar' ? (
                <BarChart
                  data={chartData}
                  layout="vertical"
                  margin={{ top: 16, right: 28, left: 24, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.22} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                  <Tooltip
                    cursor={{ fill: 'var(--yesson-bg-hover)', stroke: 'none' }}
                    contentStyle={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      border: '1px solid var(--yesson-border)',
                      borderRadius: 8,
                      color: 'var(--yesson-text)',
                      fontSize: 12,
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                    labelStyle={{ color: 'var(--yesson-text)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--yesson-text)' }}
                  />
                  {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                  {seriesList.map((s, idx) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      {...(groupProp ? { stackId: 'stack' } : {})}
                      fill={colors[idx % colors.length] ?? '#337EA9'}
                      radius={groupProp ? [0, 0, 0, 0] : [0, 4, 4, 0]}
                      isAnimationActive={false}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const k = (entry as { key?: string })?.key;
                        if (k) setDrillBucketKey((prev) => (prev === k ? null : k));
                      }}
                    >
                      {cfg.showDataLabels && (
                        <LabelList dataKey={s.key} position="right" fontSize={11} />
                      )}
                    </Bar>
                  ))}
                </BarChart>
              ) : cfg.chartType === 'line' ? (
                <LineChart data={chartData} margin={{ top: 18, right: 20, left: 12, bottom: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.22} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                    tick={{ fontSize: 11, fill: 'var(--yesson-text-muted)' }}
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
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      border: '1px solid var(--yesson-border)',
                      borderRadius: 8,
                      color: 'var(--yesson-text)',
                      fontSize: 12,
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                    labelStyle={{ color: 'var(--yesson-text)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--yesson-text)' }}
                  />
                  {cfg.showLegend && <Legend verticalAlign="top" height={26} />}
                  {seriesList.map((s, idx) => (
                    <Line
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      name={s.label}
                      stroke={colors[idx % colors.length] ?? '#337EA9'}
                      strokeWidth={2.25}
                      dot={{ r: 4 }}
                      activeDot={{ r: 6 }}
                      isAnimationActive={false}
                    >
                      {cfg.showDataLabels && (
                        <LabelList dataKey={s.key} position="top" fontSize={11} />
                      )}
                    </Line>
                  ))}
                </LineChart>
              ) : (
                <PieChart>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      border: '1px solid var(--yesson-border)',
                      borderRadius: 8,
                      color: 'var(--yesson-text)',
                      fontSize: 12,
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                    labelStyle={{ color: 'var(--yesson-text)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--yesson-text)' }}
                  />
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
                    className="cursor-pointer"
                    onClick={(entry) => {
                      const k = (entry as { key?: string })?.key;
                      if (k) setDrillBucketKey((prev) => (prev === k ? null : k));
                    }}
                  >
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={String(entry['key'])}
                        fill={colors[idx % colors.length] ?? '#337EA9'}
                      />
                    ))}
                  </Pie>
                </PieChart>
              )}
            </ResponsiveContainer>
          )}

          {/* Donut Center Total KPI */}
          {cfg.chartType === 'donut' && chartData.length > 0 && (
            <div
              data-testid="chart-donut-total"
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
            >
              <span
                className="text-2xl font-bold tabular-nums"
                style={{ color: 'var(--yesson-text)' }}
              >
                {grandTotal}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.total')}
              </span>
            </div>
          )}
        </div>

        {/* Collapsible Right Edit Chart Drawer */}
        {showConfig && (
          <div
            data-testid="chart-config-panel"
            className="flex w-full shrink-0 flex-col gap-2.5 rounded-[10px] border p-3 text-xs lg:w-[270px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div
              className="flex items-center justify-between border-b pb-1.5"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <span className="font-semibold">{t('databases.editChart')}</span>
              <button
                type="button"
                aria-label={t('databases.closeChartOptions')}
                onClick={() => setShowConfig(false)}
                className="rounded p-0.5 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.xAxisGroup')}
              </div>
              <Select
                data-testid="chart-x-property-select"
                ariaLabel={t('databases.xAxisProperty')}
                value={xProp?.id ?? ''}
                onValueChange={(val) => updateChart({ xPropertyId: val || null })}
                options={collection.properties.map((p) => ({ value: p.id, label: p.name }))}
                className="w-full"
              />
            </div>

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.aggregation')}
              </div>
              <Select
                data-testid="chart-aggregation-select"
                ariaLabel={t('databases.aggregation')}
                value={cfg.aggregation}
                onValueChange={(val) => updateChart({ aggregation: val as ChartAggregationFn })}
                options={[
                  { value: 'count', label: t('databases.count') },
                  { value: 'sum', label: t('databases.calculation.sum') },
                  { value: 'avg', label: t('databases.calculation.average') },
                  { value: 'min', label: t('databases.calculation.min') },
                  { value: 'max', label: t('databases.calculation.max') },
                ]}
                className="w-full"
              />
            </div>

            {cfg.aggregation !== 'count' && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.yAxisProperty')}
                </div>
                <Select
                  data-testid="chart-y-property-select"
                  ariaLabel={t('databases.yAxisProperty2')}
                  value={yProp?.id ?? ''}
                  onValueChange={(val) => updateChart({ yPropertyId: val || null })}
                  options={numericProps.map((p) => ({ value: p.id, label: p.name }))}
                  className="w-full"
                />
              </div>
            )}

            {cfg.chartType !== 'donut' && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.stackedSeriesBy')}
                </div>
                <Select
                  data-testid="chart-stack-select"
                  ariaLabel={t('databases.stackedSeries')}
                  value={cfg.groupByPropertyId ?? '__none__'}
                  onValueChange={(val) =>
                    updateChart({ groupByPropertyId: val === '__none__' ? null : val })
                  }
                  options={[
                    { value: '__none__', label: t('databases.noneSingleSeries') },
                    ...collection.properties
                      .filter((p) => p.id !== xProp?.id)
                      .map((p) => ({ value: p.id, label: p.name })),
                  ]}
                  className="w-full"
                />
              </div>
            )}

            {isDateX && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.dateBucket')}
                </div>
                <Select
                  data-testid="chart-date-bucket-select"
                  ariaLabel={t('databases.dateBucket2')}
                  value={cfg.dateBucket}
                  onValueChange={(val) => updateChart({ dateBucket: val as ChartDateBucket })}
                  options={[
                    { value: 'day', label: t('databases.day') },
                    { value: 'week', label: t('databases.week') },
                    { value: 'month', label: t('databases.month') },
                    { value: 'quarter', label: t('databases.quarter') },
                    { value: 'year', label: t('databases.year') },
                  ]}
                  className="w-full"
                />
              </div>
            )}

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.sort')}
              </div>
              <Select
                data-testid="chart-sort-select"
                ariaLabel={t('databases.sort')}
                value={cfg.sortBy}
                onValueChange={(val) => updateChart({ sortBy: val as ChartSortBy })}
                options={[
                  { value: 'x_asc', label: t('databases.xAscending') },
                  { value: 'x_desc', label: t('databases.xDescending') },
                  { value: 'y_desc', label: t('databases.yHighLow') },
                  { value: 'y_asc', label: t('databases.yLowHigh') },
                ]}
                className="w-full"
              />
            </div>

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.colorPalette')}
              </div>
              <Select
                data-testid="chart-palette-select"
                ariaLabel={t('databases.colorPalette2')}
                value={cfg.palette}
                onValueChange={(val) => updateChart({ palette: val as ChartColorPalette })}
                options={[
                  { value: 'colorful', label: t('databases.notion10Hue') },
                  { value: 'default', label: t('databases.defaultBlue') },
                  { value: 'ocean', label: t('page.ocean') },
                  { value: 'sunset', label: t('databases.sunset') },
                  { value: 'forest', label: t('page.forest') },
                  { value: 'monochrome', label: t('databases.monochrome') },
                ]}
                className="w-full"
              />
            </div>

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.xAxisLabel')}
              </div>
              <input
                type="text"
                data-testid="chart-x-label-input"
                value={cfg.xAxisLabel}
                placeholder={xProp?.name ?? t('databases.category')}
                onChange={(e) => updateChart({ xAxisLabel: e.target.value })}
                className="h-7 w-full rounded-[6px] border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.yAxisLabel')}
              </div>
              <input
                type="text"
                data-testid="chart-y-label-input"
                value={cfg.yAxisLabel}
                placeholder={resolvedYAxisLabel}
                onChange={(e) => updateChart({ yAxisLabel: e.target.value })}
                className="h-7 w-full rounded-[6px] border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div
              className="space-y-1.5 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="flex items-center justify-between">
                <span>{t('databases.dataLabels')}</span>
                <Switch
                  data-testid="chart-show-data-labels"
                  ariaLabel={t('databases.dataLabels')}
                  checked={cfg.showDataLabels}
                  onCheckedChange={(checked) => updateChart({ showDataLabels: checked })}
                />
              </div>
              <div className="flex items-center justify-between">
                <span>{t('databases.axisLabels')}</span>
                <Switch
                  data-testid="chart-show-axis-labels"
                  ariaLabel={t('databases.axisLabels')}
                  checked={cfg.showAxisLabels}
                  onCheckedChange={(checked) => updateChart({ showAxisLabels: checked })}
                />
              </div>
              <div className="flex items-center justify-between">
                <span>{t('databases.legend')}</span>
                <Switch
                  data-testid="chart-show-legend"
                  ariaLabel={t('databases.legend')}
                  checked={cfg.showLegend}
                  onCheckedChange={(checked) => updateChart({ showLegend: checked })}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Click-to-Filter Drill-Down Drawer */}
      {drillBucketKey && (
        <div
          data-testid="chart-drilldown-panel"
          className="rounded-[10px] border p-3 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">
              {xProp?.name}: {drillLabel} ({drillRows.length})
            </span>
            <button
              type="button"
              onClick={() => setDrillBucketKey(null)}
              className="rounded p-1 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {drillRows.map((er) => (
              <button
                key={er.row.id}
                type="button"
                onClick={() => onOpenRow?.(er.row.id)}
                className="rounded-[6px] border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              >
                {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                {er.row.title || t('common.untitled')}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
