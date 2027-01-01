import { pushEscapeHandler } from '@yesson/ui';
import { Bell, BellOff, Edit3, FileDiff, MessageSquare, Shield, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ClientPageActivityCategory, ClientPageActivityItem } from '../types/collaboration';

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
  /** `'docked'` reserves main-canvas width; `'overlay'` floats above editor without flex-squeezing. */
  layoutMode?: 'docked' | 'overlay';
  onClose: () => void;
}

export function UpdatesDrawer({
  pageTitle,
  isFollowing,
  onToggleFollow,
  activities,
  onSwitchToHistory,
  layoutMode = 'overlay',
  onClose,
}: UpdatesDrawerProps) {
  const [filter, setFilter] = useState<'all' | ClientPageActivityCategory>('all');
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    return pushEscapeHandler(`updates-drawer-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId]);

  const visible = filter === 'all' ? activities : activities.filter((a) => a.category === filter);

  const isOverlay = layoutMode === 'overlay';

  return (
    <aside
      data-testid="updates-drawer"
      data-panel-layout={layoutMode}
      aria-label={`Updates for ${pageTitle || 'Untitled'}`}
      className={`yesson-animate-drawer-right-in fixed right-0 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height))] bottom-0 flex w-[min(380px,100vw)] max-w-full flex-col border-l ${
        isOverlay
          ? 'z-[var(--yesson-z-drawer,40)] shadow-2xl'
          : 'z-[var(--yesson-z-sidebar,30)] shadow-lg'
      }`}
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
    >
      {/* Unified Tabbed Header: Updates | Version history */}
      <div
        className="flex items-center justify-between gap-2 border-b px-4 pt-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div
          role="tablist"
          aria-label="Page updates and history"
          className="flex items-center gap-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected="true"
            data-testid="drawer-tab-updates"
            className="border-b-2 pb-2 text-xs font-semibold cursor-pointer"
            style={{ borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }}
          >
            Updates
          </button>
          {onSwitchToHistory && (
            <button
              type="button"
              role="tab"
              aria-selected="false"
              data-testid="updates-switch-to-history"
              onClick={onSwitchToHistory}
              className="border-b-2 border-transparent pb-2 text-xs font-medium opacity-60 hover:opacity-100 cursor-pointer"
            >
              Version history
            </button>
          )}
        </div>

        <div className="mb-1.5 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="page-follow-toggle"
            aria-pressed={isFollowing}
            onClick={onToggleFollow}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              isFollowing ? '' : 'yesson-hover'
            }`}
            style={
              isFollowing
                ? {
                    borderColor: 'var(--yesson-accent)',
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    color: 'var(--yesson-accent)',
                  }
                : { borderColor: 'var(--yesson-border)' }
            }
          >
            {isFollowing ? <Bell size={11} /> : <BellOff size={11} />}
            <span>{isFollowing ? 'Following' : 'Follow'}</span>
          </button>

          <button
            type="button"
            data-testid="updates-drawer-close"
            aria-label="Close Updates"
            onClick={onClose}
            className="rounded p-1 opacity-65 yesson-hover hover:opacity-100 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div
        className="flex flex-wrap items-center gap-1 border-b px-4 py-2 text-[11px]"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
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
              filter === cat ? '' : 'opacity-70 hover:opacity-100'
            }`}
            style={
              filter === cat
                ? {
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    color: 'var(--yesson-accent)',
                  }
                : undefined
            }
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
            className="rounded-lg border border-dashed p-6 text-center text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            No activity recorded for this page yet.
          </div>
        ) : (
          <ul data-testid="updates-activity-list" className="space-y-2.5">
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
                    <MessageSquare size={14} style={{ color: 'var(--yesson-status-warn-fg)' }} />
                  ) : item.category === 'suggestion' ? (
                    <FileDiff size={14} style={{ color: 'var(--yesson-color-purple)' }} />
                  ) : item.category === 'permission' ? (
                    <Shield size={14} style={{ color: 'var(--yesson-status-info-fg)' }} />
                  ) : (
                    <Edit3 size={14} style={{ color: 'var(--yesson-status-ok-fg)' }} />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">
                      {item.actorAvatar} {item.actorName}
                    </span>
                    <span
                      className="shrink-0 text-[10px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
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
