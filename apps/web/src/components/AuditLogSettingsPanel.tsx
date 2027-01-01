import { isUuidV7, type AuditEvent, type AuditEventCategory } from '@yesson/contracts';
import { AdvancedDisclosure, Button, HelpTip, Select } from '@yesson/ui';
import { Download, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { buildAuditLogExportUrl, queryAuditLog } from '../lib/governance';
import { formatDateTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

export interface AuditLogSettingsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  isConnectedToServer?: boolean | undefined;
}

const AUDIT_CATEGORIES: ReadonlyArray<{ id: '' | AuditEventCategory; label: MessageKey }> = [
  { id: '', label: 'audit.allCategories' },
  { id: 'auth', label: 'audit.loginsAndAuth' },
  { id: 'sso_scim', label: 'audit.ssoAndScim' },
  { id: 'permissions', label: 'audit.permissionsAndSharing' },
  { id: 'teamspace', label: 'common.teamspaces' },
  { id: 'wiki', label: 'common.wikiVerification' },
  { id: 'export', label: 'audit.exports' },
  { id: 'publish', label: 'audit.publicPublishing' },
  { id: 'api_token', label: 'audit.apiTokens' },
  { id: 'content', label: 'audit.contentAndDeletes' },
  { id: 'retention', label: 'audit.dataRetention' },
  { id: 'security', label: 'audit.securityPolicy' },
];

export function AuditLogSettingsPanel({
  workspaceId,
  actorId,
  isConnectedToServer,
}: AuditLogSettingsPanelProps) {
  const { formatPrefs, t } = useI18n();
  const isRemoteWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId)
      : isUuidV7(workspaceId);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<'' | AuditEventCategory>('');
  const [eventType, setEventType] = useState('');
  const [actorFilter, setActorFilter] = useState('');
  const [targetFilter, setTargetFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');

  const buildQueryParams = useCallback(
    (cursor?: string) => ({
      ...(category ? { category } : {}),
      ...(eventType.trim() ? { event_type: eventType.trim() } : {}),
      ...(actorFilter.trim() && isUuidV7(actorFilter.trim())
        ? { actor_id: actorFilter.trim() }
        : {}),
      ...(targetFilter.trim() ? { target_id: targetFilter.trim() } : {}),
      ...(dateFrom ? { date_from: new Date(`${dateFrom}T00:00:00.000Z`).toISOString() } : {}),
      ...(dateTo ? { date_to: new Date(`${dateTo}T23:59:59.999Z`).toISOString() } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(cursor ? { cursor } : {}),
      limit: 50,
    }),
    [category, eventType, actorFilter, targetFilter, dateFrom, dateTo, search],
  );

  const loadEvents = useCallback(
    async (cursor?: string) => {
      if (!isRemoteWorkspace) {
        setEvents([]);
        setTotalCount(0);
        setNextCursor(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await queryAuditLog(workspaceId, buildQueryParams(cursor), actorId);
        setEvents((prev) => (cursor ? [...prev, ...res.results] : res.results));
        setTotalCount(res.total_count);
        setNextCursor(res.next_cursor);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('audit.failedToLoadAuditLog'));
      } finally {
        setLoading(false);
      }
    },
    [workspaceId, actorId, buildQueryParams, isRemoteWorkspace, t],
  );

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const handleExport = (format: 'csv' | 'json') => {
    if (!isRemoteWorkspace) {
      const content =
        format === 'csv'
          ? 'id,occurred_at,category,event_type,actor_email,target_id,summary\r\n'
          : JSON.stringify({ workspace_id: workspaceId, count: 0, events: [] }, null, 2);
      const blob = new Blob([content], {
        type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yesson-audit-log.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const url = buildAuditLogExportUrl(workspaceId, format, buildQueryParams());
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div data-testid="audit-log-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-sm">
            <ShieldCheck size={15} style={{ color: 'var(--yesson-status-ok-fg)' }} />
            <span>{t('audit.auditLog')}</span>
            <HelpTip
              content={t('audit.appendOnlyRecordOfSignIns')}
              ariaLabel={t('audit.aboutAuditLog')}
            />
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('audit.trackWorkspaceActivitySignInsSharing')}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            data-testid="audit-refresh-btn"
            onClick={() => void loadEvents()}
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            data-testid="audit-export-csv"
            onClick={() => handleExport('csv')}
          >
            <Download size={12} className="mr-1" />
            {t('audit.exportCsv')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            data-testid="audit-export-json"
            onClick={() => handleExport('json')}
          >
            <Download size={12} className="mr-1" />
            {t('audit.exportJson')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div
        className="space-y-2.5 rounded-lg border p-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          <div className="relative">
            <Search
              size={12}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 opacity-60"
            />
            <input
              type="text"
              data-testid="audit-filter-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('audit.searchSummaryEmailEvent')}
              className="w-full rounded-[6px] border bg-transparent pl-7 pr-2 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>

          <Select
            data-testid="audit-filter-category"
            ariaLabel={t('audit.auditEventCategory')}
            value={category}
            onValueChange={(val) => setCategory(val as '' | AuditEventCategory)}
            className="h-8 min-w-[160px] text-xs"
            options={AUDIT_CATEGORIES.map((c) => ({
              value: c.id,
              label: t(c.label),
            }))}
          />

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              data-testid="audit-filter-date-from"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label={t('audit.dateFrom')}
              className="w-1/2 rounded-[6px] border bg-transparent px-1.5 py-1.5 text-[11px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
            <input
              type="date"
              data-testid="audit-filter-date-to"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label={t('audit.dateTo')}
              className="w-1/2 rounded-[6px] border bg-transparent px-1.5 py-1.5 text-[11px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>
        </div>

        <AdvancedDisclosure
          label={t('audit.advancedFilters')}
          description={t('audit.filterByEventTypeUserId')}
          data-testid="audit-advanced-filters"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              data-testid="audit-filter-event-type"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder={t('audit.eventTypeEGAuthLogin')}
              className="rounded-[6px] border bg-transparent px-2 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />

            <input
              type="text"
              data-testid="audit-filter-actor"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              placeholder={t('audit.actorId')}
              className="rounded-[6px] border bg-transparent px-2 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />

            <input
              type="text"
              data-testid="audit-filter-target"
              value={targetFilter}
              onChange={(e) => setTargetFilter(e.target.value)}
              placeholder={t('audit.targetIdPageTokenTeamspace')}
              className="rounded-[6px] border bg-transparent px-2 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>
        </AdvancedDisclosure>
      </div>

      {error && (
        <div
          className="rounded-md border px-3 py-2"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {error}
        </div>
      )}

      <div
        className="flex items-center justify-between text-[11px]"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        <span data-testid="audit-total-count">
          {t('audit.showingCountOfTotalCountEvents', { count: events.length, totalCount })}
        </span>
      </div>

      <div
        className="overflow-x-auto rounded-lg border"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <table className="w-full text-left border-collapse text-[11.5px]">
          <thead>
            <tr
              className="border-b"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <th className="px-3 py-2 font-medium">{t('audit.timestamp')}</th>
              <th className="px-3 py-2 font-medium">{t('audit.event')}</th>
              <th className="px-3 py-2 font-medium">{t('audit.actor')}</th>
              <th className="px-3 py-2 font-medium">{t('audit.target')}</th>
              <th className="px-3 py-2 font-medium">{t('audit.summary')}</th>
            </tr>
          </thead>
          <tbody
            className="divide-y divide-[var(--yesson-border)]"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {events.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  data-testid="audit-empty-state"
                  className="px-3 py-6 text-center"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {loading ? t('audit.loadingAuditEvents') : t('audit.noAuditEventsMatchTheActive')}
                </td>
              </tr>
            ) : (
              events.map((ev) => (
                <tr key={ev.id} data-testid={`audit-row-${ev.id}`} className="yesson-hover">
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[10.5px]">
                    {formatDateTime(ev.occurred_at, formatPrefs, 'full')}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        color: 'var(--yesson-text)',
                      }}
                    >
                      {ev.event_type}
                    </span>
                  </td>
                  <td className="px-3 py-2 max-w-[140px] truncate">
                    {ev.actor_email ?? ev.actor_id ?? t('common.system')}
                  </td>
                  <td className="px-3 py-2 max-w-[120px] truncate font-mono text-[10.5px]">
                    {ev.target_id ?? '—'}
                  </td>
                  <td className="px-3 py-2 max-w-[220px] truncate">{ev.summary}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={loading}
            onClick={() => void loadEvents(nextCursor)}
          >
            {t('common.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
