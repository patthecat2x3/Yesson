import { isUuidV7, type PageAnalyticsResponse } from '@yesson/contracts';
import { Select } from '@yesson/ui';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getPageAnalytics, setPageViewerHistoryPreference } from '../lib/governance';
import { formatRelativeTime, formatShortDate } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import { readLocalPageAnalytics, setLocalViewerHistoryPreference } from '../lib/local-analytics';
import type { WorkspacePerson } from '../types/inbox';

type AnalyticsRangeKey = '7' | '28' | '90' | '365';

const RANGE_OPTIONS: ReadonlyArray<{ value: AnalyticsRangeKey; label: MessageKey; days: number }> =
  [
    { value: '7', label: 'analytics.last7Days', days: 7 },
    { value: '28', label: 'analytics.last28Days', days: 28 },
    { value: '90', label: 'analytics.last90Days', days: 90 },
    { value: '365', label: 'analytics.allTime', days: 365 },
  ];

function UserCircleAvatar({ name, avatar }: { name: string; avatar?: string | null | undefined }) {
  const trimmed = avatar?.trim() ?? '';
  const isUrl =
    trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:');
  if (isUrl) {
    return <img src={trimmed} alt={name} className="h-5 w-5 shrink-0 rounded-full object-cover" />;
  }
  const initial =
    trimmed && trimmed.length <= 2 ? trimmed : (name.trim().charAt(0) || 'Y').toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold"
      style={{
        backgroundColor: 'var(--yesson-bg-active)',
        color: 'var(--yesson-text)',
      }}
    >
      {initial}
    </span>
  );
}

interface AnalyticsTooltipEntry {
  name?: string;
  value?: number;
}

function AreaAnalyticsTooltip({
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
  const views = payload.find((p) => p.name === 'Total views')?.value ?? 0;
  const unique = payload.find((p) => p.name === 'Unique viewers')?.value ?? 0;
  return (
    <div
      data-testid="page-analytics-tooltip"
      className="pointer-events-none rounded-[6px] border px-2.5 py-1.5 text-[11px] leading-tight shadow-md"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      <div className="font-semibold">{label}</div>
      <div className="mt-1 space-y-0.5 text-[10.5px]">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: '#2383e2' }} />
            <span style={{ color: 'var(--yesson-text-muted)' }}>{t('analytics.totalViews')}</span>
          </span>
          <span className="font-medium tabular-nums">{views}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: '#d99b26' }} />
            <span style={{ color: 'var(--yesson-text-muted)' }}>
              {t('analytics.uniqueViewers')}
            </span>
          </span>
          <span className="font-medium tabular-nums">{unique}</span>
        </div>
      </div>
    </div>
  );
}

export interface PageAnalyticsTabProps {
  workspaceId: string;
  pageId: string;
  actorId?: string | undefined;
  isConnectedToServer: boolean;
  currentUser: WorkspacePerson;
  localViewCount?: number;
  localEditCount?: number;
  createdAt?: string | undefined;
  createdByName?: string | undefined;
  createdByAvatar?: string | null | undefined;
  lastEditedAt?: string | undefined;
  lastEditedByName?: string | undefined;
  lastEditedByAvatar?: string | null | undefined;
}

export function PageAnalyticsTab({
  workspaceId,
  pageId,
  actorId,
  isConnectedToServer,
  currentUser,
  localViewCount = 1,
  localEditCount = 0,
  createdAt,
  createdByName,
  createdByAvatar,
  lastEditedAt,
  lastEditedByName,
  lastEditedByAvatar,
}: PageAnalyticsTabProps) {
  const { formatPrefs, t } = useI18n();
  const formatActivityTime = (iso?: string | null): string =>
    iso
      ? formatRelativeTime(iso, formatPrefs, { style: 'long', inline: true })
      : t('time.justNowInline');
  const gradId = useId().replace(/:/g, '');
  const [rangeKey, setRangeKey] = useState<AnalyticsRangeKey>('28');
  const days = RANGE_OPTIONS.find((o) => o.value === rangeKey)?.days ?? 28;
  const [localVersion, setLocalVersion] = useState(0);
  const [serverData, setServerData] = useState<PageAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingPref, setSavingPref] = useState(false);

  const canUseServer = isConnectedToServer && isUuidV7(workspaceId) && isUuidV7(pageId);

  const localFallback = useMemo(() => {
    void localVersion;
    return readLocalPageAnalytics({
      workspaceId,
      pageId,
      days,
      fallbackViews: localViewCount,
      localEditCount,
      createdAt,
      createdByName: createdByName || currentUser.name,
      createdByAvatar: createdByAvatar ?? currentUser.avatar,
      lastEditedAt,
      lastEditedByName: lastEditedByName || currentUser.name,
      lastEditedByAvatar: lastEditedByAvatar ?? currentUser.avatar,
    });
  }, [
    workspaceId,
    pageId,
    days,
    localVersion,
    localViewCount,
    localEditCount,
    createdAt,
    createdByName,
    createdByAvatar,
    lastEditedAt,
    lastEditedByName,
    lastEditedByAvatar,
    currentUser.name,
    currentUser.avatar,
  ]);

  useEffect(() => {
    if (!canUseServer) {
      setServerData(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void getPageAnalytics(workspaceId, pageId, days, actorId)
      .then((res) => {
        if (!cancelled) setServerData(res);
      })
      .catch(() => {
        if (!cancelled) setServerData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canUseServer, workspaceId, pageId, days, actorId]);

  const effective = serverData ?? localFallback;
  const viewerHistoryAllowed = Boolean(effective.viewer_history_allowed);
  const viewers = effective.viewers ?? [];

  const chartData = useMemo(
    () =>
      effective.daily.map((pt) => ({
        dateLabel: formatShortDate(pt.date, formatPrefs),
        views: pt.views,
        unique: pt.unique_viewers,
      })),
    [effective.daily, formatPrefs],
  );

  const handleViewerPrefChange = async (value: string) => {
    const allow = value === 'allow';
    if (!canUseServer) {
      setLocalViewerHistoryPreference(workspaceId, pageId, allow, {
        id: currentUser.id,
        name: currentUser.name,
        avatar: currentUser.avatar,
      });
      setLocalVersion((v) => v + 1);
      return;
    }
    setSavingPref(true);
    try {
      await setPageViewerHistoryPreference(workspaceId, pageId, allow, actorId);
      const refreshed = await getPageAnalytics(workspaceId, pageId, days, actorId);
      setServerData(refreshed);
    } catch {
      // keep current state on network failure
    } finally {
      setSavingPref(false);
    }
  };

  return (
    <div
      data-testid="page-analytics-tab"
      className="flex-1 overflow-y-auto px-4 py-4 space-y-5 text-[13px]"
    >
      {/* Views Header + Range Pill */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <span className="font-semibold text-[13.5px]" style={{ color: 'var(--yesson-text)' }}>
              {t('analytics.views')}
            </span>
            <span
              data-testid="page-analytics-views"
              className="text-[12.5px] tabular-nums"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('analytics.totalViewsTotal', { total_views: effective.total_views })}
            </span>
          </div>

          <div
            className="w-[126px] shrink-0 rounded-[6px]"
            style={{
              backgroundColor: 'var(--yesson-accent-subtle)',
              color: 'var(--yesson-accent)',
            }}
          >
            <Select
              aria-label={t('analytics.analyticsTimeRange')}
              data-testid="page-analytics-range-select"
              size="sm"
              value={rangeKey}
              onValueChange={(v) => setRangeKey(v as AnalyticsRangeKey)}
              options={RANGE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
              className="!border-transparent !bg-transparent !text-[var(--yesson-accent)] font-medium"
            />
          </div>
        </div>

        {/* Dual-Series AreaChart: Total Views (blue) + Unique Viewers (amber/gold) */}
        <div
          data-testid="page-analytics-chart"
          className="h-[156px] w-full select-none overflow-hidden"
        >
          {loading ? (
            <div
              className="flex h-full items-center justify-center text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('analytics.loadingAnalytics')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 6, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id={`viewsGrad-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2383e2" stopOpacity={0.38} />
                    <stop offset="95%" stopColor="#2383e2" stopOpacity={0.04} />
                  </linearGradient>
                  <linearGradient id={`uniqueGrad-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#d99b26" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#d99b26" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  stroke="var(--yesson-border-subtle)"
                  strokeDasharray="0"
                />
                <XAxis
                  dataKey="dateLabel"
                  tick={{ fontSize: 10.5, fill: 'var(--yesson-text-muted)' }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--yesson-border-subtle)' }}
                  minTickGap={26}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10.5, fill: 'var(--yesson-text-muted)' }}
                  tickLine={false}
                  axisLine={false}
                  width={36}
                />
                <Tooltip
                  cursor={{ stroke: 'var(--yesson-border-strong)', strokeWidth: 1 }}
                  wrapperStyle={{ pointerEvents: 'none', zIndex: 20 }}
                  allowEscapeViewBox={{ x: false, y: false }}
                  content={<AreaAnalyticsTooltip />}
                />
                <Area
                  type="monotone"
                  dataKey="views"
                  name="Total views"
                  stroke="#2383e2"
                  strokeWidth={1.75}
                  fill={`url(#viewsGrad-${gradId})`}
                  dot={false}
                  activeDot={{
                    r: 3,
                    fill: '#2383e2',
                    stroke: 'var(--yesson-bg)',
                    strokeWidth: 1.5,
                  }}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="unique"
                  name="Unique viewers"
                  stroke="#d99b26"
                  strokeWidth={1.75}
                  fill={`url(#uniqueGrad-${gradId})`}
                  dot={false}
                  activeDot={{
                    r: 3,
                    fill: '#d99b26',
                    stroke: 'var(--yesson-bg)',
                    strokeWidth: 1.5,
                  }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Viewers Section */}
      <section data-testid="page-analytics-viewers-section" className="space-y-2.5">
        <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--yesson-text)' }}>
          {t('analytics.viewers')}
        </h3>

        <div
          className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--yesson-text)' }}>
              {t('analytics.showYourViewHistory')}
            </div>
            <p className="text-[11.5px] leading-snug" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('analytics.pageEditorsCanSeeYourView')}
            </p>
          </div>
          <div className="w-[108px] shrink-0">
            <Select
              aria-label={t('analytics.showYourViewHistory')}
              data-testid="viewer-history-pref-select"
              size="sm"
              disabled={savingPref}
              value={viewerHistoryAllowed ? 'allow' : 'deny'}
              onValueChange={(v) => void handleViewerPrefChange(v)}
              options={[
                { value: 'allow', label: t('analytics.allow') },
                { value: 'deny', label: t('analytics.dontAllow') },
              ]}
            />
          </div>
        </div>

        {viewers.length > 0 ? (
          <ul data-testid="page-analytics-viewers-list" className="space-y-2 pt-1">
            {viewers.map((viewer) => (
              <li
                key={viewer.user_id}
                data-testid="page-analytics-viewer-row"
                className="flex items-center justify-between gap-2 text-[12.5px]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <UserCircleAvatar name={viewer.name} avatar={viewer.avatar_url} />
                  <span className="truncate font-medium" style={{ color: 'var(--yesson-text)' }}>
                    {viewer.name}
                  </span>
                </div>
                <span
                  className="shrink-0 text-[12px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {formatActivityTime(viewer.last_viewed_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pt-0.5 text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {viewerHistoryAllowed
              ? t('analytics.noOtherViewersRecordedYet')
              : t('analytics.chooseAllowAboveToShowYour')}
          </p>
        )}
      </section>

      {/* Editors Section */}
      <section data-testid="page-analytics-editors-section" className="space-y-3">
        <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--yesson-text)' }}>
          {t('analytics.editors')}
        </h3>

        <div className="space-y-1.5">
          <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.propertyType.created_by')}
          </div>
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <UserCircleAvatar
                name={effective.created_by?.name || createdByName || currentUser.name}
                avatar={effective.created_by?.avatar_url ?? createdByAvatar ?? currentUser.avatar}
              />
              <span className="truncate font-medium" style={{ color: 'var(--yesson-text)' }}>
                {effective.created_by?.name || createdByName || currentUser.name}
              </span>
            </div>
            <span className="shrink-0 text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {formatActivityTime(effective.created_by?.at ?? createdAt)}
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('analytics.recentlyEditedBy')}
          </div>
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <UserCircleAvatar
                name={effective.last_edited_by?.name || lastEditedByName || currentUser.name}
                avatar={
                  effective.last_edited_by?.avatar_url ?? lastEditedByAvatar ?? currentUser.avatar
                }
              />
              <span className="truncate font-medium" style={{ color: 'var(--yesson-text)' }}>
                {effective.last_edited_by?.name || lastEditedByName || currentUser.name}
              </span>
            </div>
            <span className="shrink-0 text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {formatActivityTime(effective.last_edited_by?.at ?? lastEditedAt)}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
