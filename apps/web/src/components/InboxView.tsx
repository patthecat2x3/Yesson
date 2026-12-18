import {
  Archive,
  ArchiveRestore,
  AtSign,
  Bell,
  CheckCheck,
  ExternalLink,
  FileDiff,
  FileText,
  Inbox,
  Mail,
  MailOpen,
  MessageSquare,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LocalInboxFilter, LocalInboxNotification } from '../types/inbox';

export interface InboxViewProps {
  notifications: readonly LocalInboxNotification[];
  onToggleRead: (notificationId: string, isRead: boolean) => void;
  onToggleArchive: (notificationId: string, isArchived: boolean) => void;
  onMarkAllRead: () => void;
  onJumpToBlock: (pageId: string, blockUuid: string | null) => void;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function InboxView({
  notifications,
  onToggleRead,
  onToggleArchive,
  onMarkAllRead,
  onJumpToBlock,
}: InboxViewProps) {
  const [filter, setFilter] = useState<LocalInboxFilter>('unread');

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isArchived && !n.isRead).length,
    [notifications],
  );

  const visible = useMemo(() => {
    if (filter === 'unread') {
      return notifications.filter((n) => !n.isArchived && !n.isRead);
    }
    if (filter === 'archived') {
      return notifications.filter((n) => n.isArchived);
    }
    return notifications.filter((n) => !n.isArchived);
  }, [notifications, filter]);

  return (
    <main data-testid="view-inbox" className="mx-auto max-w-3xl px-8 py-10 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Inbox size={20} className="opacity-70" />
          <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
          {unreadCount > 0 && (
            <span
              data-testid="inbox-unread-badge"
              className="rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white"
            >
              {unreadCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex items-center rounded-lg border p-0.5 text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {(['unread', 'all', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                data-testid={`inbox-filter-${tab}`}
                aria-pressed={filter === tab}
                className={`rounded-md px-2.5 py-1 capitalize font-medium cursor-pointer ${
                  filter === tab ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400' : 'opacity-70 hover:opacity-100'
                }`}
                onClick={() => setFilter(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              data-testid="inbox-mark-all-read"
              className="flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={onMarkAllRead}
            >
              <CheckCheck size={13} />
              Mark all read
            </button>
          )}
        </div>
      </header>

      {visible.length === 0 ? (
        <div
          data-testid="inbox-empty-state"
          className="rounded-xl border p-10 text-center text-sm opacity-65 space-y-1"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <p className="font-medium">
            {filter === 'unread'
              ? 'All caught up!'
              : filter === 'archived'
                ? 'No archived notifications.'
                : 'Your Inbox is empty.'}
          </p>
          <p className="text-xs opacity-75">
            Due reminders and @mentions will appear here with direct jump-to-block links.
          </p>
        </div>
      ) : (
        <ul data-testid="inbox-list" className="space-y-2">
          {visible.map((notif) => (
            <li
              key={notif.id}
              data-testid={`inbox-item-${notif.id}`}
              data-read={String(notif.isRead)}
              data-archived={String(notif.isArchived)}
              className="flex items-start justify-between gap-3 rounded-xl border p-4 transition-colors"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: notif.isRead ? 'var(--yesson-bg)' : 'var(--yesson-bg-elevated)',
              }}
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="mt-0.5 shrink-0">
                  {notif.kind === 'reminder' ? (
                    <Bell size={16} className="text-amber-500" />
                  ) : notif.kind === 'mention' ? (
                    <AtSign size={16} className="text-blue-500" />
                  ) : notif.kind === 'comment_reply' ? (
                    <MessageSquare size={16} className="text-emerald-500" />
                  ) : notif.kind === 'suggestion' ? (
                    <FileDiff size={16} className="text-purple-500" />
                  ) : (
                    <FileText size={16} className="opacity-65" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    {!notif.isRead && (
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full bg-blue-500"
                        title="Unread"
                      />
                    )}
                    <span className={`truncate text-sm ${notif.isRead ? 'font-normal opacity-80' : 'font-semibold'}`}>
                      {notif.title}
                    </span>
                    <span className="shrink-0 text-[11px] opacity-50">
                      {formatTimestamp(notif.createdAt)}
                    </span>
                  </div>
                  {notif.body && <p className="text-xs opacity-70">{notif.body}</p>}
                  {notif.pageId && (
                    <button
                      type="button"
                      data-testid={`inbox-jump-${notif.id}`}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      onClick={() => {
                        if (!notif.isRead) {
                          onToggleRead(notif.id, true);
                        }
                        onJumpToBlock(notif.pageId!, notif.blockUuid);
                      }}
                    >
                      <ExternalLink size={12} />
                      Jump to {notif.blockUuid ? 'block' : 'page'}
                      {notif.pageTitle ? ` in “${notif.pageTitle}”` : ''}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid={`inbox-toggle-read-${notif.id}`}
                  title={notif.isRead ? 'Mark as unread' : 'Mark as read'}
                  className="rounded-md p-1.5 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                  onClick={() => onToggleRead(notif.id, !notif.isRead)}
                >
                  {notif.isRead ? <Mail size={14} /> : <MailOpen size={14} />}
                </button>
                <button
                  type="button"
                  data-testid={`inbox-toggle-archive-${notif.id}`}
                  title={notif.isArchived ? 'Unarchive' : 'Archive'}
                  className="rounded-md p-1.5 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                  onClick={() => onToggleArchive(notif.id, !notif.isArchived)}
                >
                  {notif.isArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
