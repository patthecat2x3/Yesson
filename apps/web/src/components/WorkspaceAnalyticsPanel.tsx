import { isUuidV7, type WorkspaceAnalyticsResponse } from '@yesson/contracts';
import { Tabs } from '@yesson/ui';
import { BadgeCheck, Clock, Eye, FileText, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getWorkspaceAnalytics } from '../lib/governance';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface WorkspaceAnalyticsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  isConnectedToServer?: boolean | undefined;
  localPageCount?: number;
  localVerifiedCount?: number;
}

function buildFallbackWorkspaceAnalytics(
  workspaceId: string,
  days: number,
  localPageCount: number,
  localVerifiedCount: number,
): WorkspaceAnalyticsResponse {
  const today = new Date();
  const dailyTrend = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86_400_000);
    dailyTrend.push({
      date: d.toISOString().slice(0, 10),
      views: i === 0 ? Math.max(1, localPageCount) : 0,
      unique_viewers: i === 0 ? 1 : 0,
      edits: 0,
    });
  }
  return {
    workspace_id: workspaceId,
    days,
    total_views: Math.max(1, localPageCount),
    unique_viewers: 1,
    total_pages: localPageCount,
    verified_pages: localVerifiedCount,
    expired_verifications: 0,
    active_contributors: 1,
    top_pages: [],
    stale_pages: [],
    daily_trend: dailyTrend,
  };
}

export function WorkspaceAnalyticsPanel({
  workspaceId,
  actorId,
  isConnectedToServer,
  localPageCount = 0,
  localVerifiedCount = 0,
}: WorkspaceAnalyticsPanelProps) {
  const { t } = useI18n();
  const isRemoteWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId)
      : isUuidV7(workspaceId);
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<WorkspaceAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const fallback = useMemo(
    () => buildFallbackWorkspaceAnalytics(workspaceId, days, localPageCount, localVerifiedCount),
    [workspaceId, days, localPageCount, localVerifiedCount],
  );

  useEffect(() => {
    if (!isRemoteWorkspace) {
      setData(fallback);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void getWorkspaceAnalytics(workspaceId, days, actorId)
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
  }, [workspaceId, days, actorId, fallback, isRemoteWorkspace]);

  const effective = data ?? fallback;
  const chartData = useMemo(
    () =>
      effective.daily_trend.map((pt) => ({
        date: pt.date.slice(5),
        views: pt.views,
        edits: pt.edits,
      })),
    [effective.daily_trend],
  );

  return (
    <div data-testid="workspace-analytics-panel" className="space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('analytics.contentEngagementWikiVerificationCoverageAnd')}
        </p>

        <Tabs
          variant="segmented"
          ariaLabel={t('analytics.analyticsTimeRange')}
          value={String(days)}
          onValueChange={(val) => setDays(Number(val) as 7 | 30 | 90)}
          options={([7, 30, 90] as const).map((windowDays) => ({
            value: String(windowDays),
            label: `${windowDays}d`,
            'data-testid': `workspace-analytics-range-${windowDays}d`,
          }))}
        />
      </div>

      {/* KPI Grid (2-col spacious layout inside Settings) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          className="rounded-lg border p-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div
            className="flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Eye size={12} />
            <span>{t('analytics.totalViews')}</span>
          </div>
          <div data-testid="ws-analytics-total-views" className="mt-1 text-lg font-semibold">
            {effective.total_views}
          </div>
        </div>

        <div
          className="rounded-lg border p-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div
            className="flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Users size={12} />
            <span>{t('analytics.uniqueViewers')}</span>
          </div>
          <div data-testid="ws-analytics-unique-viewers" className="mt-1 text-lg font-semibold">
            {effective.unique_viewers}
          </div>
        </div>

        <div
          className="rounded-lg border p-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div
            className="flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <BadgeCheck size={12} style={{ color: 'var(--yesson-status-ok-fg)' }} />
            <span>{t('analytics.verifiedPages')}</span>
          </div>
          <div data-testid="ws-analytics-verified-pages" className="mt-1 text-lg font-semibold">
            {effective.verified_pages}
            {effective.expired_verifications > 0 && (
              <span
                className="ml-1 text-[10.5px] font-normal"
                style={{ color: 'var(--yesson-status-warn-fg)' }}
              >
                {t('analytics.expiredVerificationsExpired', {
                  expired_verifications: effective.expired_verifications,
                })}
              </span>
            )}
          </div>
        </div>

        <div
          className="rounded-lg border p-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div
            className="flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <FileText size={12} />
            <span>{t('analytics.activePages')}</span>
          </div>
          <div data-testid="ws-analytics-total-pages" className="mt-1 text-lg font-semibold">
            {effective.total_pages}
          </div>
        </div>
      </div>

      {/* Daily Trend Chart */}
      <div
        className="rounded-lg border p-3 space-y-2"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="font-medium text-[12px]">
          {t('analytics.viewsAndEditsTrendDaysDays', { days })}
        </div>
        <div className="h-[150px] w-full select-none overflow-hidden">
          {loading ? (
            <div
              className="flex h-full items-center justify-center"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('analytics.loadingWorkspaceAnalytics')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: 'var(--yesson-text-muted)' }}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fontSize: 10, fill: 'var(--yesson-text-muted)' }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ stroke: 'var(--yesson-border-strong)', strokeWidth: 1 }}
                  allowEscapeViewBox={{ x: false, y: false }}
                  wrapperStyle={{ pointerEvents: 'none', zIndex: 20 }}
                  contentStyle={{
                    fontSize: 11,
                    borderRadius: 6,
                    border: '1px solid var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-elevated)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="views"
                  name="Views"
                  stroke="#2383e2"
                  fill="#2383e2"
                  fillOpacity={0.18}
                />
                <Area
                  type="monotone"
                  dataKey="edits"
                  name="Edits"
                  stroke="#10b981"
                  fill="#10b981"
                  fillOpacity={0.12}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Top Pages & Stale Pages */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          className="rounded-lg border p-3 space-y-2"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="font-medium text-[12px]">{t('analytics.topViewedPages')}</div>
          {effective.top_pages.length === 0 ? (
            <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('analytics.noPageViewsRecordedInThis')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {effective.top_pages.map((p) => (
                <li
                  key={p.block_id}
                  className="flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <span className="truncate font-medium">
                    {p.icon ? `${p.icon} ` : ''}
                    {p.title}
                  </span>
                  <span className="shrink-0" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('analytics.viewsViewsUniqueViewersUnique', {
                      views: p.views,
                      unique_viewers: p.unique_viewers,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          className="rounded-lg border p-3 space-y-2"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center gap-1.5 font-medium text-[12px]">
            <Clock size={12} />
            <span>{t('analytics.stalePages90DaysUntouched')}</span>
          </div>
          {effective.stale_pages.length === 0 ? (
            <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('analytics.allActivePagesHaveBeenUpdated')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {effective.stale_pages.map((p) => (
                <li
                  key={p.block_id}
                  className="flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <span className="truncate font-medium">
                    {p.icon ? `${p.icon} ` : ''}
                    {p.title}
                  </span>
                  <span className="shrink-0" style={{ color: 'var(--yesson-status-warn-fg)' }}>
                    {t('analytics.daysSinceEditDAgo', { days_since_edit: p.days_since_edit })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
