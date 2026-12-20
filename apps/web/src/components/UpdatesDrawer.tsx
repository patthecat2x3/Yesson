import {
  Bell,
  BellOff,
  Clock,
  Edit3,
  FileDiff,
  MessageSquare,
  Shield,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ClientPageActivityCategory,
  ClientPageActivityItem,
} from '../types/collaboration';

function formatActivityTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface UpdatesDrawerProps {
  pageTitle: string;
  isFollowing: boolean;
  onToggleFollow: () => void;
  activities: readonly ClientPageActivityItem[];
  onSwitchToHistory?: (() => void) | undefined;
  onClose: () => void;
}

export function UpdatesDrawer({
  pageTitle,
  isFollowing,
  onToggleFollow,
  activities,
  onSwitchToHistory,
  onClose,
}: UpdatesDrawerProps) {
  const [filter, setFilter] = useState<'all' | ClientPageActivityCategory>('all');

  const visible =
    filter === 'all' ? activities : activities.filter((a) => a.category === filter);

  return (
    <aside
      data-testid="updates-drawer"
      aria-label={`Updates for ${pageTitle || 'Untitled'}`}
      className="fixed inset-y-0 right-0 z-40 flex w-96 max-w-full flex-col border-l shadow-2xl"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={15} className="shrink-0 opacity-75" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold truncate">Updates</h2>
              {onSwitchToHistory && (
                <button
                  type="button"
                  data-testid="updates-switch-to-history"
                  onClick={onSwitchToHistory}
                  className="rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  History
                </button>
              )}
            </div>
            <p className="text-[11px] opacity-60 truncate">{pageTitle || 'New page'}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="page-follow-toggle"
            aria-pressed={isFollowing}
            onClick={onToggleFollow}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
              isFollowing
                ? 'border-blue-500/50 bg-blue-500/15 text-blue-600 dark:text-blue-400'
                : 'hover:bg-neutral-500/10'
            }`}
            style={isFollowing ? undefined : { borderColor: 'var(--yesson-border)' }}
          >
            {isFollowing ? <Bell size={12} /> : <BellOff size={12} />}
            <span>{isFollowing ? 'Following' : 'Follow'}</span>
          </button>

          <button
            type="button"
            data-testid="updates-drawer-close"
            onClick={onClose}
            className="rounded p-1 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div
        className="flex flex-wrap items-center gap-1 border-b px-4 py-2 text-[11px]"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        {(
          [
            ['all', 'All'],
            ['edit', 'Edits'],
            ['comment', 'Comments'],
            ['suggestion', 'Suggestions'],
            ['permission', 'Permissions'],
          ] as const
        ).map(([cat, label]) => (
          <button
            key={cat}
            type="button"
            data-testid={`updates-filter-${cat}`}
            aria-pressed={filter === cat}
            onClick={() => setFilter(cat)}
            className={`rounded-md px-2 py-0.5 font-medium cursor-pointer ${
              filter === cat
                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                : 'opacity-70 hover:opacity-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Chronological Feed */}
      <div className="flex-1 overflow-y-auto p-4">
        {visible.length === 0 ? (
          <div
            data-testid="updates-drawer-empty"
            className="rounded-lg border border-dashed p-6 text-center text-xs opacity-60"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            No activity recorded for this page yet.
          </div>
        ) : (
          <ul data-testid="updates-activity-list" className="space-y-3">
            {visible.map((item) => (
              <li
                key={item.id}
                data-testid={`updates-item-${item.category}`}
                className="flex items-start gap-2.5 rounded-lg border p-2.5 text-xs"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-elevated)',
                }}
              >
                <div className="mt-0.5 shrink-0">
                  {item.category === 'comment' ? (
                    <MessageSquare size={14} className="text-amber-500" />
                  ) : item.category === 'suggestion' ? (
                    <FileDiff size={14} className="text-purple-500" />
                  ) : item.category === 'permission' ? (
                    <Shield size={14} className="text-blue-500" />
                  ) : (
                    <Edit3 size={14} className="text-emerald-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">
                      {item.actorAvatar} {item.actorName}
                    </span>
                    <span className="shrink-0 text-[10px] opacity-55">
                      {formatActivityTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs opacity-85 leading-snug">{item.summary}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
