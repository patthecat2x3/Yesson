import { type StatusGroupKey, StatusPropertyConfigSchema } from '@yesson/contracts';
import type { PeekMode } from '@yesson/ui';
import {
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Home,
  LayoutTemplate,
  ListTodo,
  PanelRight,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import { type DatabasePeekPreference, OPTION_COLOR_CLASSES } from '../features/databases/types';
import type { LocalReminder, RecentVisitEntry } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export interface HomeViewProps {
  pages: readonly WorkspacePageRecord[];
  recentVisits: readonly RecentVisitEntry[];
  reminders: readonly LocalReminder[];
  currentUserId: string;
  currentUserName: string;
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

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMin = Math.round((Date.now() - date.getTime()) / 60_000);
  if (Math.abs(diffMin) < 1) return 'Just now';
  if (diffMin > 0 && diffMin < 60) return `${diffMin}m ago`;
  if (diffMin >= 60 && diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDueDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(isoDate: string): string {
  const d = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

type MyTasksScope = 'assigned' | 'all';
type MyTasksStatusFilter = 'active' | 'all' | StatusGroupKey;

export function HomeView({
  pages,
  recentVisits,
  reminders,
  currentUserId,
  currentUserName,
  onSelectPage,
  onOpenPeek,
  onCreatePage,
  onOpenSearch,
  onOpenTemplates,
  onOpenDatabaseRow,
  onDismissReminder,
}: HomeViewProps) {
  const dbStore = useDatabaseStore();
  const [taskScope, setTaskScope] = useState<MyTasksScope>('assigned');
  const [statusFilter, setStatusFilter] = useState<MyTasksStatusFilter>('active');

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
    const todayIso = new Date().toISOString().slice(0, 10);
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
        if (
          statusFilter !== 'all' &&
          statusFilter !== 'active' &&
          statusGroup !== statusFilter
        ) {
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
          dueDate !== null &&
          dueDate.slice(0, 10) < todayIso &&
          statusGroup !== 'complete';

        tasks.push({
          rowId: row.id,
          collectionId: col.id,
          collectionTitle: col.title,
          collectionIcon: col.icon,
          title: row.title || 'Untitled',
          statusPropertyId: cfg.status_property_id,
          statusOptionId: matchedOpt?.id ?? statusOptionId,
          statusName: matchedOpt?.name ?? 'Not started',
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
  }, [currentUserId, currentUserName, dbStore.collectionList, statusFilter, taskScope]);

  return (
    <main data-testid="view-home" className="mx-auto max-w-4xl px-8 py-10 space-y-8">
      {/* Header + Quick Page Create */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Home size={20} className="opacity-70" />
          <h1 className="text-2xl font-semibold tracking-tight">Home</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="home-quick-search-btn"
            className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onOpenSearch}
          >
            <Search size={13} />
            Quick Search
          </button>
          <button
            type="button"
            data-testid="home-create-page-btn"
            className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            onClick={onCreatePage}
          >
            <Plus size={14} />
            New page
          </button>
        </div>
      </header>

      {/* Recently Visited Carousel */}
      <section data-testid="home-recent-carousel" className="space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-60">
          <Clock size={12} />
          <h2>Recently visited</h2>
        </div>
        <div className="flex gap-3 overflow-x-auto pb-2 snap-x">
          {recentPages.map(({ page, visitedAt }) => (
            <div
              key={page.id}
              data-testid={`home-recent-card-${page.id}`}
              className="group relative flex w-44 shrink-0 snap-start flex-col justify-between rounded-xl border p-3.5 transition-colors hover:bg-neutral-500/5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <button
                type="button"
                className="flex flex-col items-start gap-2 text-left cursor-pointer"
                onClick={() => onSelectPage(page.id)}
              >
                <PageIconDisplay icon={page.icon} size="md" />
                <span className="line-clamp-2 text-sm font-medium leading-snug">
                  {page.title || 'Untitled'}
                </span>
              </button>
              <div className="mt-4 flex items-center justify-between text-[11px] opacity-55">
                <span>{visitedAt ? formatRelativeTime(visitedAt) : 'Workspace'}</span>
                <button
                  type="button"
                  title="Open in Side Peek"
                  className="flex items-center gap-0.5 rounded px-1.5 py-0.5 opacity-0 group-hover:opacity-100 hover:bg-neutral-500/15 cursor-pointer"
                  onClick={() => onOpenPeek(page.id, 'side')}
                >
                  <PanelRight size={11} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Two-Column Widgets: Upcoming Reminders + Live My Tasks Rollup */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Upcoming Reminders Widget */}
        <section
          data-testid="home-upcoming-reminders"
          className="rounded-xl border p-4 space-y-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-elevated)',
          }}
        >
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-65">
              <Bell size={13} />
              Upcoming reminders
            </h2>
            <span className="text-[11px] opacity-55">{upcomingReminders.length}</span>
          </div>

          {upcomingReminders.length === 0 ? (
            <div className="py-6 text-center text-xs opacity-60">
              No upcoming reminders. Type <code className="rounded bg-neutral-500/15 px-1 py-0.5">@remind</code> in any page to schedule one.
            </div>
          ) : (
            <ul className="space-y-1.5">
              {upcomingReminders.map((rem) => {
                const isDue = rem.status === 'delivered' || new Date(rem.remindAt).getTime() <= Date.now();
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
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] opacity-60">
                        <span className={isDue ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
                          {formatDueDateTime(rem.remindAt)}
                        </span>
                        <span>·</span>
                        <span className="truncate">{rem.pageTitle}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      title="Dismiss reminder"
                      className="rounded p-1 opacity-50 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                      onClick={() => onDismissReminder(rem.id)}
                    >
                      <X size={13} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* My Tasks Widget (Wired to all databases marked as Tasks databases) */}
        <section
          data-testid="home-my-tasks-slot"
          className="rounded-xl border p-4 space-y-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-elevated)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-65">
              <ListTodo size={13} />
              My Tasks
            </h2>
            <span
              data-testid="home-my-tasks-connected-count"
              className="rounded border px-1.5 py-0.5 text-[10px] font-medium opacity-70"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {connectedTaskDbs.length === 0
                ? '0 Task DBs'
                : `${connectedTaskDbs.length} Task DB${connectedTaskDbs.length === 1 ? '' : 's'} · ${rolledUpTasks.length}`}
            </span>
          </div>

          {connectedTaskDbs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-6 text-center space-y-2">
              <CheckCircle2 size={20} className="opacity-35" />
              <p className="text-xs font-medium opacity-75">No Task Databases connected yet</p>
              <p className="max-w-xs text-[11px] opacity-55">
                Install Projects &amp; Tasks, Sprints, or Issue Tracker — or mark any database via{' '}
                <strong>··· → Turn into Tasks database</strong>.
              </p>
              <button
                type="button"
                data-testid="home-my-tasks-browse-templates-btn"
                onClick={onOpenTemplates}
                className="mt-1 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-neutral-500/10 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <LayoutTemplate size={12} />
                Browse Starter Templates
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="my-tasks-scope-assigned"
                    onClick={() => setTaskScope('assigned')}
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      taskScope === 'assigned'
                        ? 'bg-blue-600 text-white'
                        : 'hover:bg-neutral-500/10 opacity-70'
                    }`}
                  >
                    Assigned to me
                  </button>
                  <button
                    type="button"
                    data-testid="my-tasks-scope-all"
                    onClick={() => setTaskScope('all')}
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      taskScope === 'all'
                        ? 'bg-blue-600 text-white'
                        : 'hover:bg-neutral-500/10 opacity-70'
                    }`}
                  >
                    All tasks
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['active', 'Active'],
                      ['to_do', 'To-do'],
                      ['in_progress', 'In progress'],
                      ['complete', 'Done'],
                      ['all', 'All'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      data-testid={`my-tasks-status-${key}`}
                      onClick={() => setStatusFilter(key)}
                      className={`rounded px-1.5 py-0.5 cursor-pointer ${
                        statusFilter === key
                          ? 'bg-neutral-500/20 font-semibold'
                          : 'opacity-65 hover:bg-neutral-500/10'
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
                  className="py-5 text-center text-xs opacity-60"
                >
                  No matching tasks in {connectedTaskDbs.map((d) => d.title).join(', ')}.
                </div>
              ) : (
                <ul data-testid="home-my-tasks-list" className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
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
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] opacity-65">
                            <span className="inline-flex items-center gap-0.5">
                              <span>{task.collectionIcon}</span>
                              <span className="truncate max-w-[110px]">{task.collectionTitle}</span>
                            </span>
                            {task.dueDate && (
                              <>
                                <span>·</span>
                                <span
                                  className={`inline-flex items-center gap-0.5 ${
                                    task.isOverdue
                                      ? 'font-semibold text-red-600 dark:text-red-400'
                                      : ''
                                  }`}
                                >
                                  <Calendar size={10} />
                                  {formatShortDate(task.dueDate)}
                                  {task.isOverdue ? ' (Overdue)' : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </button>
                        {task.statusOptions.length > 0 && (
                          <select
                            aria-label={`Status for ${task.title}`}
                            data-testid={`my-task-status-select-${task.rowId}`}
                            value={task.statusOptionId ?? ''}
                            onChange={(e) => {
                              dbStore.updateRow(task.collectionId, task.rowId, {
                                properties: { [task.statusPropertyId]: e.target.value },
                              });
                            }}
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer focus:outline-none ${colorClasses.bg} ${colorClasses.text}`}
                          >
                            {task.statusOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
