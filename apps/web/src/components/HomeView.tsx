import { type StatusGroupKey, StatusPropertyConfigSchema } from '@yesson/contracts';
import { type PeekMode, Popover, Select, Switch, Tooltip } from '@yesson/ui';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutTemplate,
  ListTodo,
  PanelRight,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import { type DatabasePeekPreference, OPTION_COLOR_CLASSES } from '../features/databases/types';
import {
  formatDateTime,
  formatRelativeTime,
  formatShortDate,
  getTodayIso,
  getZonedDateParts,
} from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { Translate } from '../lib/i18n/types';
import type { LocalReminder, RecentVisitEntry } from '../types/inbox';
import type { PageCover, WorkspacePageRecord } from '../types/page';
import type { HomeWidgetsPreferences } from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';

export interface HomeViewProps {
  pages: readonly WorkspacePageRecord[];
  recentVisits: readonly RecentVisitEntry[];
  reminders: readonly LocalReminder[];
  currentUserId: string;
  currentUserName: string;
  homeWidgets?: HomeWidgetsPreferences;
  onUpdateHomeWidgets?: (patch: Partial<HomeWidgetsPreferences>) => void;
  onSelectPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onCreatePage: () => void;
  onOpenSearch: () => void;
  onOpenTemplates: () => void;
  onOpenDatabaseRow: (
    collectionId: string,
    rowId: string,
    rowTitle: string,
    peekPreference: DatabasePeekPreference,
  ) => void;
  onDismissReminder: (reminderId: string) => void;
}

const DEFAULT_HOME_WIDGETS: HomeWidgetsPreferences = {
  recent: true,
  reminders: true,
  myTasks: true,
};

function getTimeOfDayGreeting(userName: string, timezone: string, t: Translate): string {
  const { hour } = getZonedDateParts(new Date(), timezone);
  const base = t(
    hour < 12 ? 'home.goodMorning' : hour < 18 ? 'home.goodAfternoon' : 'home.goodEvening',
  );
  const trimmed = userName.trim();
  return trimmed ? `${base}, ${trimmed}` : base;
}

function getCoverStripStyle(cover: PageCover | null): CSSProperties {
  if (!cover) {
    return { backgroundColor: 'var(--yesson-bg-subtle)' };
  }
  if (cover.type === 'color' || cover.type === 'gradient') {
    return { background: cover.value };
  }
  if (/^(https?:|data:|\/)/i.test(cover.value)) {
    return {
      backgroundImage: `url(${cover.value})`,
      backgroundSize: 'cover',
      backgroundPosition: `center ${cover.position ?? 50}%`,
    };
  }
  return { background: cover.value };
}

type MyTasksScope = 'assigned' | 'all';
type MyTasksStatusFilter = 'active' | 'all' | StatusGroupKey;

export function HomeView({
  pages,
  recentVisits,
  reminders,
  currentUserId,
  currentUserName,
  homeWidgets,
  onUpdateHomeWidgets,
  onSelectPage,
  onOpenPeek,
  onCreatePage,
  onOpenSearch,
  onOpenTemplates,
  onOpenDatabaseRow,
  onDismissReminder,
}: HomeViewProps) {
  const { formatPrefs, timezone, t } = useI18n();
  const dbStore = useDatabaseStore();
  const [taskScope, setTaskScope] = useState<MyTasksScope>('assigned');
  const [statusFilter, setStatusFilter] = useState<MyTasksStatusFilter>('active');
  const [localWidgets, setLocalWidgets] = useState<HomeWidgetsPreferences>(
    homeWidgets ?? DEFAULT_HOME_WIDGETS,
  );
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const customizeBtnRef = useRef<HTMLButtonElement | null>(null);

  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [selectedTaskDbId, setSelectedTaskDbId] = useState<string>('');

  const recentRailRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const effectiveWidgets = homeWidgets ?? localWidgets;

  const toggleWidget = useCallback(
    (key: keyof HomeWidgetsPreferences, next: boolean) => {
      if (onUpdateHomeWidgets) {
        onUpdateHomeWidgets({ [key]: next });
      } else {
        setLocalWidgets((prev) => ({ ...prev, [key]: next }));
      }
    },
    [onUpdateHomeWidgets],
  );

  const recentPages = useMemo(() => {
    const byId = new Map(pages.map((p) => [p.id, p]));
    const ordered: Array<{ page: WorkspacePageRecord; visitedAt: string | null }> = [];
    const seen = new Set<string>();

    for (const visit of recentVisits) {
      const page = byId.get(visit.pageId);
      if (page && !seen.has(page.id)) {
        seen.add(page.id);
        ordered.push({ page, visitedAt: visit.visitedAt });
      }
    }
    for (const page of pages) {
      if (!seen.has(page.id)) {
        seen.add(page.id);
        ordered.push({ page, visitedAt: page.updatedAt ?? null });
      }
    }
    return ordered.slice(0, 12);
  }, [pages, recentVisits]);

  const updateRailArrows = useCallback(() => {
    const el = recentRailRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = recentRailRef.current;
    if (!el) return;
    updateRailArrows();
    const onScroll = () => updateRailArrows();
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateRailArrows) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [recentPages.length, effectiveWidgets.recent, updateRailArrows]);

  const scrollRail = (delta: number) => {
    recentRailRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const upcomingReminders = useMemo(
    () =>
      reminders
        .filter((r) => r.status === 'scheduled' || r.status === 'delivered')
        .sort((a, b) => a.remindAt.localeCompare(b.remindAt)),
    [reminders],
  );

  // Wire Home's My Tasks widget to every database marked with tasksConfig.enabled === true
  const { connectedTaskDbs, rolledUpTasks } = useMemo(() => {
    const connected = dbStore.collectionList.filter((col) => col.tasksConfig?.enabled === true);
    const todayIso = getTodayIso(timezone);
    const matchesCurrentUser = (assignee: string): boolean => {
      const lower = assignee.trim().toLowerCase();
      return (
        lower === currentUserId.toLowerCase() ||
        lower === currentUserName.toLowerCase() ||
        lower === 'you'
      );
    };

    const tasks: Array<{
      rowId: string;
      collectionId: string;
      collectionTitle: string;
      collectionIcon: string;
      title: string;
      statusPropertyId: string;
      statusOptionId: string | null;
      statusName: string;
      statusGroup: StatusGroupKey;
      statusColor: keyof typeof OPTION_COLOR_CLASSES;
      statusOptions: Array<{ id: string; name: string; group: StatusGroupKey }>;
      dueDate: string | null;
      isOverdue: boolean;
      assignees: string[];
      updatedAt: string;
    }> = [];

    for (const col of connected) {
      const cfg = col.tasksConfig!;
      const statusProp = col.properties.find((p) => p.id === cfg.status_property_id);
      const parsedStatus = statusProp
        ? StatusPropertyConfigSchema.safeParse(statusProp.config)
        : null;
      const statusOptions = parsedStatus?.success ? parsedStatus.data.options : [];
      const statusGroups = parsedStatus?.success ? parsedStatus.data.groups : [];
      const resolveStatusGroup = (optId: string | undefined): StatusGroupKey => {
        if (!optId) return 'to_do';
        return statusGroups.find((g) => g.option_ids.includes(optId))?.key ?? 'to_do';
      };

      for (const row of col.rows) {
        const rawAssignees = row.properties[cfg.assignee_property_id];
        const assignees: string[] = Array.isArray(rawAssignees)
          ? rawAssignees
              .map((v) => {
                if (typeof v === 'string' && v.length > 0) return v;
                if (v && typeof v === 'object') {
                  const obj = v as { id?: unknown; name?: unknown };
                  if (typeof obj.name === 'string' && obj.name.length > 0) return obj.name;
                  if (typeof obj.id === 'string' && obj.id.length > 0) return obj.id;
                }
                return null;
              })
              .filter((v): v is string => v !== null)
          : typeof rawAssignees === 'string' && rawAssignees.length > 0
            ? [rawAssignees]
            : [];

        if (taskScope === 'assigned' && !assignees.some(matchesCurrentUser)) {
          continue;
        }

        const rawStatus = row.properties[cfg.status_property_id];
        const statusOptionId = typeof rawStatus === 'string' ? rawStatus : null;
        const matchedOpt = statusOptions.find(
          (o) => o.id === statusOptionId || o.name === statusOptionId,
        );
        const statusGroup: StatusGroupKey = resolveStatusGroup(matchedOpt?.id);

        if (statusFilter === 'active' && statusGroup === 'complete') {
          continue;
        }
        if (statusFilter !== 'all' && statusFilter !== 'active' && statusGroup !== statusFilter) {
          continue;
        }

        let dueDate: string | null = null;
        if (cfg.due_date_property_id) {
          const rawDue = row.properties[cfg.due_date_property_id];
          if (typeof rawDue === 'string' && rawDue.trim()) {
            dueDate = rawDue.trim();
          } else if (rawDue && typeof rawDue === 'object' && 'start' in rawDue) {
            const start = (rawDue as { start?: unknown }).start;
            if (typeof start === 'string' && start.trim()) {
              dueDate = start.trim();
            }
          }
        }

        const isOverdue =
          dueDate !== null && dueDate.slice(0, 10) < todayIso && statusGroup !== 'complete';

        tasks.push({
          rowId: row.id,
          collectionId: col.id,
          collectionTitle: col.title,
          collectionIcon: col.icon,
          title: row.title || t('common.untitled'),
          statusPropertyId: cfg.status_property_id,
          statusOptionId: matchedOpt?.id ?? statusOptionId,
          statusName: matchedOpt?.name ?? t('home.notStarted'),
          statusGroup,
          statusColor: matchedOpt?.color ?? 'default',
          statusOptions: statusOptions.map((o) => ({
            id: o.id,
            name: o.name,
            group: resolveStatusGroup(o.id),
          })),
          dueDate,
          isOverdue,
          assignees,
          updatedAt: row.updatedAt,
        });
      }
    }

    tasks.sort((a, b) => {
      const aDone = a.statusGroup === 'complete' ? 1 : 0;
      const bDone = b.statusGroup === 'complete' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      if (a.dueDate && b.dueDate) {
        const cmp = a.dueDate.localeCompare(b.dueDate);
        if (cmp !== 0) return cmp;
      } else if (a.dueDate !== b.dueDate) {
        return a.dueDate ? -1 : 1;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return { connectedTaskDbs: connected, rolledUpTasks: tasks };
  }, [
    currentUserId,
    currentUserName,
    dbStore.collectionList,
    statusFilter,
    taskScope,
    timezone,
    t,
  ]);

  const effectiveTaskDbId = useMemo(() => {
    if (connectedTaskDbs.some((d) => d.id === selectedTaskDbId)) {
      return selectedTaskDbId;
    }
    return connectedTaskDbs[0]?.id ?? '';
  }, [connectedTaskDbs, selectedTaskDbId]);

  const handleQuickAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTaskTitle.trim();
    const targetDb = connectedTaskDbs.find((d) => d.id === effectiveTaskDbId);
    if (!title || !targetDb || !targetDb.tasksConfig) return;

    const cfg = targetDb.tasksConfig;
    const statusProp = targetDb.properties.find((p) => p.id === cfg.status_property_id);
    const parsedStatus = statusProp
      ? StatusPropertyConfigSchema.safeParse(statusProp.config)
      : null;
    const defaultStatusId = parsedStatus?.success ? parsedStatus.data.options[0]?.id : undefined;

    const props: Record<string, unknown> = {
      [cfg.assignee_property_id]: [currentUserName || currentUserId],
    };
    if (defaultStatusId) {
      props[cfg.status_property_id] = defaultStatusId;
    }

    dbStore.addRow(targetDb.id, {
      title,
      properties: props,
    });
    setQuickTaskTitle('');
  };

  const greeting = getTimeOfDayGreeting(currentUserName, timezone, t);
  const showBottomGrid = effectiveWidgets.reminders || effectiveWidgets.myTasks;

  return (
    <main
      data-testid="view-home"
      className="mx-auto max-w-4xl px-4 sm:px-8 py-6 sm:py-10 space-y-8"
    >
      {/* Greeting Header + Actions + Customize Home */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1
            data-testid="home-greeting-heading"
            className="text-[28px] font-semibold tracking-tight leading-tight"
          >
            {greeting}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="home-quick-search-btn"
            className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onOpenSearch}
          >
            <Search size={13} />
            {t('common.quickSearch')}
          </button>
          <button
            type="button"
            data-testid="home-create-page-btn"
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--yesson-accent-bg)',
              color: 'var(--yesson-accent-fg)',
            }}
            onClick={onCreatePage}
          >
            <Plus size={14} />
            {t('common.newPage')}
          </button>
          <button
            ref={customizeBtnRef}
            type="button"
            data-testid="home-customize-trigger"
            aria-label={t('home.customizeHome')}
            aria-expanded={customizeOpen}
            className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => setCustomizeOpen((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            {t('home.customize')}
          </button>
          <Popover
            open={customizeOpen}
            onOpenChange={setCustomizeOpen}
            anchorRef={customizeBtnRef}
            side="bottom"
            align="end"
            data-testid="home-customize-popover"
            ariaLabel={t('home.customizeHomeWidgets')}
            className="w-60 p-3 space-y-2.5"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
              {t('home.showOnHome')}
            </div>
            <div className="space-y-2 text-xs">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>{t('home.recentlyVisited')}</span>
                <Switch
                  checked={effectiveWidgets.recent}
                  onCheckedChange={(v) => toggleWidget('recent', v)}
                  data-testid="home-widget-toggle-recent"
                  ariaLabel={t('home.toggleRecentlyVisited')}
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>{t('home.upcomingReminders')}</span>
                <Switch
                  checked={effectiveWidgets.reminders}
                  onCheckedChange={(v) => toggleWidget('reminders', v)}
                  data-testid="home-widget-toggle-reminders"
                  ariaLabel={t('home.toggleUpcomingReminders')}
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>{t('home.myTasks')}</span>
                <Switch
                  checked={effectiveWidgets.myTasks}
                  onCheckedChange={(v) => toggleWidget('myTasks', v)}
                  data-testid="home-widget-toggle-my-tasks"
                  ariaLabel={t('home.toggleMyTasks')}
                />
              </label>
            </div>
          </Popover>
        </div>
      </header>

      {/* Recently Visited Horizontal Rail with Cover Strips, Overlapping Icons & Smooth Arrow Nav */}
      {effectiveWidgets.recent && (
        <section data-testid="home-recent-carousel" className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-medium opacity-65">
            <Clock size={13} />
            <h2>{t('home.recentlyVisited')}</h2>
          </div>
          <div className="relative group/rail">
            {canScrollLeft && (
              <button
                type="button"
                aria-label={t('home.scrollRecentlyVisitedLeft')}
                data-testid="home-recent-scroll-left"
                onClick={() => scrollRail(-280)}
                className="absolute left-1.5 top-1/2 z-10 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border shadow-md transition-opacity cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <ChevronLeft size={15} />
              </button>
            )}

            <div
              ref={recentRailRef}
              className="flex gap-3 overflow-x-auto scroll-smooth yesson-scrollbar-hidden py-0.5 snap-x"
            >
              {recentPages.map(({ page, visitedAt }) => (
                <div
                  key={page.id}
                  data-testid={`home-recent-card-${page.id}`}
                  className="group relative flex w-[154px] shrink-0 snap-start flex-col overflow-hidden rounded-xl border transition-shadow hover:shadow-sm"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-elevated)',
                  }}
                >
                  {/* Cover Strip */}
                  <div
                    className="h-11 w-full shrink-0 border-b"
                    style={{
                      ...getCoverStripStyle(page.cover),
                      borderColor: 'var(--yesson-border-subtle)',
                    }}
                  />

                  {/* Card Body + Overlapping Icon */}
                  <div className="flex flex-1 flex-col justify-between px-3 pb-3">
                    <button
                      type="button"
                      className="flex flex-col items-start text-left cursor-pointer"
                      onClick={() => onSelectPage(page.id)}
                    >
                      <span
                        className="-mt-3.5 mb-2 flex h-7 w-7 items-center justify-center rounded-md border shadow-xs"
                        style={{
                          backgroundColor: 'var(--yesson-bg-elevated)',
                          borderColor: 'var(--yesson-border-subtle)',
                        }}
                      >
                        <PageIconDisplay icon={page.icon} size="sm" />
                      </span>
                      <span className="line-clamp-2 text-[13px] font-medium leading-snug">
                        {page.title || t('common.untitled')}
                      </span>
                    </button>

                    <div
                      className="mt-3 flex items-center justify-between text-[11px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <span className="truncate">
                        {visitedAt
                          ? formatRelativeTime(visitedAt, formatPrefs)
                          : t('common.workspace')}
                      </span>
                      <Tooltip content={t('common.openInSidePeek')} side="bottom">
                        <button
                          type="button"
                          aria-label={t('common.openInSidePeek')}
                          className="flex items-center gap-0.5 rounded p-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 yesson-hover transition-opacity cursor-pointer"
                          onClick={() => onOpenPeek(page.id, 'side')}
                        >
                          <PanelRight size={11} />
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {canScrollRight && (
              <button
                type="button"
                aria-label={t('home.scrollRecentlyVisitedRight')}
                data-testid="home-recent-scroll-right"
                onClick={() => scrollRail(280)}
                className="absolute right-1.5 top-1/2 z-10 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border shadow-md transition-opacity cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        </section>
      )}

      {/* Two-Column Widgets: Upcoming Reminders + Clean My Tasks */}
      {showBottomGrid && (
        <div
          className={`grid grid-cols-1 gap-5 ${
            effectiveWidgets.reminders && effectiveWidgets.myTasks ? 'md:grid-cols-2' : ''
          }`}
        >
          {/* Upcoming Reminders Widget */}
          {effectiveWidgets.reminders && (
            <section
              data-testid="home-upcoming-reminders"
              className="rounded-xl border p-4 space-y-3"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-xs font-medium opacity-70">
                  <Bell size={13} />
                  {t('home.upcomingReminders')}
                </h2>
                {upcomingReminders.length > 0 && (
                  <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {upcomingReminders.length}
                  </span>
                )}
              </div>

              {upcomingReminders.length === 0 ? (
                <div
                  className="py-6 text-center text-xs"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('home.noUpcomingRemindersType')}{' '}
                  <code
                    className="rounded px-1 py-0.5"
                    style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                  >
                    @remind
                  </code>{' '}
                  {t('home.inAnyPageToScheduleOne')}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {upcomingReminders.map((rem) => {
                    const isDue =
                      rem.status === 'delivered' || new Date(rem.remindAt).getTime() <= Date.now();
                    return (
                      <li
                        key={rem.id}
                        data-testid={`home-reminder-item-${rem.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                        style={{ borderColor: 'var(--yesson-border-subtle)' }}
                      >
                        <button
                          type="button"
                          className="flex-1 min-w-0 text-left cursor-pointer hover:underline"
                          onClick={() => onSelectPage(rem.pageId, rem.blockUuid)}
                        >
                          <div className="truncate font-medium">{rem.title}</div>
                          <div
                            className="mt-0.5 flex items-center gap-1.5 text-[11px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <span
                              className={isDue ? 'font-medium' : ''}
                              style={isDue ? { color: 'var(--yesson-status-warn-fg)' } : undefined}
                            >
                              {formatDateTime(rem.remindAt, formatPrefs)}
                            </span>
                            <span>·</span>
                            <span className="truncate">{rem.pageTitle}</span>
                          </div>
                        </button>
                        <Tooltip content={t('home.dismissReminder')} side="bottom">
                          <button
                            type="button"
                            aria-label={t('home.dismissReminder')}
                            className="rounded p-1 opacity-50 yesson-hover hover:opacity-100 cursor-pointer"
                            onClick={() => onDismissReminder(rem.id)}
                          >
                            <X size={13} />
                          </button>
                        </Tooltip>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* My Tasks Widget */}
          {effectiveWidgets.myTasks && (
            <section
              data-testid="home-my-tasks-slot"
              className="rounded-xl border p-4 space-y-3"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-xs font-medium opacity-70">
                  <ListTodo size={13} />
                  {t('home.myTasks')}
                </h2>
                {connectedTaskDbs.length > 0 && (
                  <span
                    data-testid="home-my-tasks-connected-count"
                    className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    {t('home.count', {
                      count: connectedTaskDbs.length,
                      count2: rolledUpTasks.length,
                    })}
                  </span>
                )}
              </div>

              {connectedTaskDbs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-6 text-center space-y-2">
                  <CheckCircle2 size={20} className="opacity-35" />
                  <p className="text-xs font-medium opacity-80">
                    {t('home.noTaskDatabasesConnectedYet')}
                  </p>
                  <p className="max-w-xs text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('home.installProjectsAndTasksOrIssue')}{' '}
                    <strong>{t('home.turnIntoTasksDatabase')}</strong>.
                  </p>
                  <button
                    type="button"
                    data-testid="home-my-tasks-browse-templates-btn"
                    onClick={onOpenTemplates}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <LayoutTemplate size={12} />
                    {t('common.browseTemplates')}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Inline Quick Add Task */}
                  <form
                    onSubmit={handleQuickAddTask}
                    data-testid="home-my-tasks-quick-add"
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      data-testid="home-my-tasks-quick-add-input"
                      value={quickTaskTitle}
                      onChange={(e) => setQuickTaskTitle(e.target.value)}
                      placeholder={t('home.addATask')}
                      className="flex-1 min-w-0 rounded-md border bg-transparent px-2.5 py-1 text-xs outline-none focus:border-[#2383e2]"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    />
                    {connectedTaskDbs.length > 1 && (
                      <Select
                        value={effectiveTaskDbId}
                        onValueChange={setSelectedTaskDbId}
                        ariaLabel={t('home.targetTaskDatabase')}
                        data-testid="home-my-tasks-quick-add-db"
                        className="h-7 max-w-[130px] text-[11px]"
                        options={connectedTaskDbs.map((db) => ({
                          value: db.id,
                          label: db.title,
                        }))}
                      />
                    )}
                    <button
                      type="submit"
                      data-testid="home-my-tasks-quick-add-submit"
                      disabled={!quickTaskTitle.trim()}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--yesson-accent-bg)',
                        color: 'var(--yesson-accent-fg)',
                      }}
                    >
                      <Plus size={12} />
                      {t('home.add')}
                    </button>
                  </form>

                  {/* Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="my-tasks-scope-assigned"
                        onClick={() => setTaskScope('assigned')}
                        className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                          taskScope === 'assigned' ? '' : 'yesson-hover opacity-70'
                        }`}
                        style={
                          taskScope === 'assigned'
                            ? {
                                backgroundColor: 'var(--yesson-accent-bg)',
                                color: 'var(--yesson-accent-fg)',
                              }
                            : undefined
                        }
                      >
                        {t('home.assignedToMe')}
                      </button>
                      <button
                        type="button"
                        data-testid="my-tasks-scope-all"
                        onClick={() => setTaskScope('all')}
                        className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                          taskScope === 'all' ? '' : 'yesson-hover opacity-70'
                        }`}
                        style={
                          taskScope === 'all'
                            ? {
                                backgroundColor: 'var(--yesson-accent-bg)',
                                color: 'var(--yesson-accent-fg)',
                              }
                            : undefined
                        }
                      >
                        {t('home.allTasks')}
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['active', t('home.active')],
                          ['to_do', t('common.toDo')],
                          ['in_progress', t('common.inProgress')],
                          ['complete', t('home.done')],
                          ['all', t('common.all')],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          data-testid={`my-tasks-status-${key}`}
                          onClick={() => setStatusFilter(key)}
                          className={`rounded px-1.5 py-0.5 cursor-pointer ${
                            statusFilter === key
                              ? 'yesson-active font-semibold'
                              : 'opacity-65 yesson-hover'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Rolled-up Tasks List */}
                  {rolledUpTasks.length === 0 ? (
                    <div
                      data-testid="home-my-tasks-empty"
                      className="py-5 text-center text-xs"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {t('home.noMatchingTasksIn')}{' '}
                      {connectedTaskDbs.map((d) => d.title).join(', ')}.
                    </div>
                  ) : (
                    <ul
                      data-testid="home-my-tasks-list"
                      className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5"
                    >
                      {rolledUpTasks.map((task) => {
                        const colorClasses =
                          OPTION_COLOR_CLASSES[task.statusColor] ?? OPTION_COLOR_CLASSES.default;
                        return (
                          <li
                            key={task.rowId}
                            data-testid={`my-task-item-${task.rowId}`}
                            className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs"
                            style={{ borderColor: 'var(--yesson-border-subtle)' }}
                          >
                            <button
                              type="button"
                              className="flex-1 min-w-0 text-left cursor-pointer hover:underline"
                              onClick={() =>
                                onOpenDatabaseRow(task.collectionId, task.rowId, task.title, 'side')
                              }
                            >
                              <div
                                className={`truncate font-medium ${
                                  task.statusGroup === 'complete' ? 'line-through opacity-55' : ''
                                }`}
                              >
                                {task.title}
                              </div>
                              <div
                                className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px]"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                <span className="inline-flex items-center gap-0.5">
                                  <span>{task.collectionIcon}</span>
                                  <span className="truncate max-w-[110px]">
                                    {task.collectionTitle}
                                  </span>
                                </span>
                                {task.dueDate && (
                                  <>
                                    <span>·</span>
                                    <span
                                      className={`inline-flex items-center gap-0.5 ${
                                        task.isOverdue ? 'font-semibold' : ''
                                      }`}
                                      style={
                                        task.isOverdue
                                          ? { color: 'var(--yesson-danger)' }
                                          : undefined
                                      }
                                    >
                                      <Calendar size={10} />
                                      {formatShortDate(task.dueDate.slice(0, 10), formatPrefs)}
                                      {task.isOverdue ? t('home.overdue') : ''}
                                    </span>
                                  </>
                                )}
                              </div>
                            </button>
                            {task.statusOptions.length > 0 && (
                              <Select
                                ariaLabel={t('home.statusForTitle', { title: task.title })}
                                data-testid={`my-task-status-select-${task.rowId}`}
                                value={task.statusOptionId ?? ''}
                                onValueChange={(nextVal) => {
                                  dbStore.updateRow(task.collectionId, task.rowId, {
                                    properties: { [task.statusPropertyId]: nextVal },
                                  });
                                }}
                                className={`h-6 shrink-0 border-transparent px-2 text-[10px] font-medium ${colorClasses.bg} ${colorClasses.text}`}
                                options={task.statusOptions.map((opt) => ({
                                  value: opt.id,
                                  label: opt.name,
                                }))}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
