import type { PeekMode } from '@yesson/ui';
import {
  Bell,
  CheckCircle2,
  Clock,
  Home,
  ListTodo,
  PanelRight,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useMemo } from 'react';
import type { LocalReminder, RecentVisitEntry } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export interface HomeViewProps {
  pages: readonly WorkspacePageRecord[];
  recentVisits: readonly RecentVisitEntry[];
  reminders: readonly LocalReminder[];
  onSelectPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onCreatePage: () => void;
  onOpenSearch: () => void;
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

export function HomeView({
  pages,
  recentVisits,
  reminders,
  onSelectPage,
  onOpenPeek,
  onCreatePage,
  onOpenSearch,
  onDismissReminder,
}: HomeViewProps) {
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

      {/* Two-Column Widgets: Upcoming Reminders + My Tasks Slot */}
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

        {/* My Tasks Widget Slot (Populated when MS-03 DBs land) */}
        <section
          data-testid="home-my-tasks-slot"
          className="rounded-xl border p-4 space-y-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-elevated)',
          }}
        >
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-65">
              <ListTodo size={13} />
              My Tasks
            </h2>
            <span
              className="rounded border px-1.5 py-0.5 text-[10px] font-medium opacity-60"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              MS-03 DB Slot
            </span>
          </div>

          <div className="flex flex-col items-center justify-center py-6 text-center space-y-1.5">
            <CheckCircle2 size={20} className="opacity-35" />
            <p className="text-xs font-medium opacity-75">No Task Databases connected yet</p>
            <p className="max-w-xs text-[11px] opacity-55">
              Tasks assigned to you across workspace Task Databases will automatically populate this widget when MS-03 Databases land.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
