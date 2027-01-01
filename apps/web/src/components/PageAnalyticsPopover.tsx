import { isUuidV7, type PageAnalyticsResponse } from '@yesson/contracts';
import { HelpTip, IconButton, Popover, Tooltip as UiTooltip } from '@yesson/ui';
import { BarChart2, Edit3, Eye, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { getPageAnalytics } from '../lib/governance';
import { useI18n } from '../lib/i18n/I18nProvider';

interface AnalyticsTooltipEntry {
  name?: string;
  value?: number;
  color?: string;
}

function PageAnalyticsTooltip({
  active,
  label,
  payload,
}: {
  active?: boolean;
  label?: string;
  payload?: readonly AnalyticsTooltipEntry[];
}) {
  const { t } = useI18n();
  if (!active || !payload || payload.length === 0) return null;
  const views = payload.find((p) => p.name === 'Views')?.value ?? 0;
  const edits = payload.find((p) => p.name === 'Edits')?.value ?? 0;
  return (
    <div
      data-testid="page-analytics-tooltip"
      className="pointer-events-none rounded-[6px] border px-2 py-1 text-[11px] leading-tight shadow-md"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      <div className="font-semibold" style={{ color: 'var(--yesson-text)' }}>
        {label}
      </div>
      <div className="mt-0.5 flex items-center gap-2.5 text-[10.5px]">
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: '#2383e2' }} />
          <span style={{ color: 'var(--yesson-text-muted)' }}>{t('analytics.views')}</span>
          <span className="font-medium tabular-nums">{views}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: '#10b981' }} />
          <span style={{ color: 'var(--yesson-text-muted)' }}>{t('analytics.edits')}</span>
          <span className="font-medium tabular-nums">{edits}</span>
        </span>
      </div>
    </div>
  );
}

export interface PageAnalyticsPopoverProps {
  workspaceId: string;
  pageId: string;
  actorId?: string | undefined;
  isConnectedToServer?: boolean | undefined;
  localViewCount?: number;
  localEditCount?: number;
  lastEditedAt?: string | undefined;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

function buildLocalFallbackAnalytics(
  workspaceId: string,
  pageId: string,
  days: number,
  localViewCount: number,
  localEditCount: number,
  lastEditedAt?: string,
): PageAnalyticsResponse {
  const today = new Date();
  const daily = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    const isToday = i === 0;
    daily.push({
      date,
      views: isToday ? Math.max(1, localViewCount) : 0,
      unique_viewers: isToday ? 1 : 0,
      edits: isToday ? localEditCount : 0,
    });
  }
  return {
    workspace_id: workspaceId,
    block_id: pageId,
    days,
    total_views: Math.max(1, localViewCount),
    unique_viewers: 1,
    total_edits: localEditCount,
    last_edited_at: lastEditedAt ?? today.toISOString(),
    daily,
  };
}

export function PageAnalyticsPopover({
  workspaceId,
  pageId,
  actorId,
  isConnectedToServer,
  localViewCount = 1,
  localEditCount = 0,
  lastEditedAt,
  open: controlledOpen,
  onOpenChange,
}: PageAnalyticsPopoverProps) {
  const { t } = useI18n();
  const isRemoteWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId) && isUuidV7(pageId)
      : isUuidV7(workspaceId) && isUuidV7(pageId);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<PageAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const fallback = useMemo(
    () =>
      buildLocalFallbackAnalytics(
        workspaceId,
        pageId,
        days,
        localViewCount,
        localEditCount,
        lastEditedAt,
      ),
    [workspaceId, pageId, days, localViewCount, localEditCount, lastEditedAt],
  );

  useEffect(() => {
    if (!open) return;
    if (!isRemoteWorkspace) {
      setData(fallback);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void getPageAnalytics(workspaceId, pageId, days, actorId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(fallback);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId, pageId, days, actorId, fallback, isRemoteWorkspace]);

  const effective = data ?? fallback;
  const chartData = useMemo(
    () =>
      effective.daily.map((pt) => ({
        label: pt.date.slice(5),
        views: pt.views,
        edits: pt.edits,
      })),
    [effective.daily],
  );

  return (
    <>
      <UiTooltip content={t('pageMenu.pageAnalytics')} disabled={open} asChild>
        <IconButton
          ref={anchorRef}
          data-testid="topbar-analytics-btn"
          active={open}
          aria-label={t('pageMenu.pageAnalytics')}
          onClick={() => setOpen(!open)}
        >
          <BarChart2 size={15} className="opacity-75" />
        </IconButton>
      </UiTooltip>

      {open && (
        <Popover
          open={true}
          onOpenChange={setOpen}
          anchorRef={anchorRef}
          side="bottom"
          align="end"
          sideOffset={6}
          data-testid="page-analytics-popover"
          ariaLabel={t('pageMenu.pageAnalytics')}
          className="w-[340px] p-3.5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold">{t('pageMenu.pageAnalytics')}</div>
              <div
                className="flex items-center gap-1 text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <span>{t('analytics.dailyViewsAndEdits')}</span>
                <HelpTip
                  content={t('analytics.aggregateCountsOnlyNoIndividualVisitor')}
                  side="bottom"
                  ariaLabel={t('analytics.aboutPageAnalyticsPrivacy')}
                />
              </div>
            </div>
            <div
              className="inline-flex rounded-[6px] border p-0.5 text-[10.5px]"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {([7, 30, 90] as const).map((windowDays) => (
                <button
                  key={windowDays}
                  type="button"
                  data-testid={`page-analytics-range-${windowDays}d`}
                  onClick={() => setDays(windowDays)}
                  className={`rounded px-1.5 py-0.5 cursor-pointer ${
                    days === windowDays ? 'font-semibold' : 'opacity-75 hover:opacity-100'
                  }`}
                  style={
                    days === windowDays
                      ? {
                          backgroundColor: 'var(--yesson-accent-bg)',
                          color: 'var(--yesson-accent-fg)',
                        }
                      : undefined
                  }
                >
                  {windowDays}d
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div
              className="rounded-lg border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div
                className="flex items-center gap-1 text-[10.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Eye size={11} />
                <span>{t('analytics.views')}</span>
              </div>
              <div data-testid="page-analytics-views" className="mt-1 text-base font-semibold">
                {effective.total_views}
              </div>
            </div>

            <div
              className="rounded-lg border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div
                className="flex items-center gap-1 text-[10.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Users size={11} />
                <span>{t('analytics.unique')}</span>
              </div>
              <div data-testid="page-analytics-unique" className="mt-1 text-base font-semibold">
                {effective.unique_viewers}
              </div>
            </div>

            <div
              className="rounded-lg border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div
                className="flex items-center gap-1 text-[10.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Edit3 size={11} />
                <span>{t('analytics.edits')}</span>
              </div>
              <div data-testid="page-analytics-edits" className="mt-1 text-base font-semibold">
                {effective.total_edits}
              </div>
            </div>
          </div>

          <div
            data-testid="page-analytics-chart"
            className="h-[136px] w-full select-none overflow-hidden rounded-lg border px-2.5 pt-2.5 pb-1"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {loading ? (
              <div
                className="flex h-full items-center justify-center text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('analytics.loadingTrend')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 6, left: 6, bottom: 2 }}
                  barCategoryGap={days === 7 ? '28%' : days === 30 ? '14%' : '6%'}
                >
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--yesson-text-muted)' }}
                    tickLine={false}
                    axisLine={false}
                    interval="preserveStartEnd"
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--yesson-bg-hover)', stroke: 'none' }}
                    wrapperStyle={{ pointerEvents: 'none', zIndex: 20 }}
                    allowEscapeViewBox={{ x: false, y: false }}
                    content={<PageAnalyticsTooltip />}
                  />
                  <Bar
                    dataKey="views"
                    name="Views"
                    stackId="activity"
                    fill="#2383e2"
                    stroke="none"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                  />
                  <Bar
                    dataKey="edits"
                    name="Edits"
                    stackId="activity"
                    fill="#10b981"
                    stroke="none"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
