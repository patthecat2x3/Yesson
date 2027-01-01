import { type PeekMode, Tooltip } from '@yesson/ui';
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
  PanelRight,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatDateTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import type { LocalInboxFilter, LocalInboxNotification } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export interface InboxViewProps {
  notifications: readonly LocalInboxNotification[];
  pages?: readonly WorkspacePageRecord[];
  getPagePlainText?: (pageId: string) => string;
  onToggleRead: (notificationId: string, isRead: boolean) => void;
  onToggleArchive: (notificationId: string, isArchived: boolean) => void;
  onMarkAllRead: () => void;
  onArchiveAll?: () => void;
  onJumpToBlock: (pageId: string, blockUuid: string | null) => void;
  onOpenPeek?: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
}

const INBOX_TABS: ReadonlyArray<{ id: LocalInboxFilter; label: MessageKey }> = [
  { id: 'unread', label: 'inbox.unread' },
  { id: 'all', label: 'common.all' },
  { id: 'mentions', label: 'inbox.mentions' },
  { id: 'comments', label: 'common.comments' },
  { id: 'archived', label: 'inbox.archived' },
];

export function InboxView({
  notifications,
  pages = [],
  getPagePlainText,
  onToggleRead,
  onToggleArchive,
  onMarkAllRead,
  onArchiveAll,
  onJumpToBlock,
  onOpenPeek,
}: InboxViewProps) {
  const { formatPrefs, t } = useI18n();
  const [filter, setFilter] = useState<LocalInboxFilter>('unread');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const pageById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isArchived && !n.isRead).length,
    [notifications],
  );

  const activeNonArchivedCount = useMemo(
    () => notifications.filter((n) => !n.isArchived).length,
    [notifications],
  );

  const visible = useMemo(() => {
    if (filter === 'unread') {
      return notifications.filter((n) => !n.isArchived && !n.isRead);
    }
    if (filter === 'mentions') {
      return notifications.filter((n) => !n.isArchived && n.kind === 'mention');
    }
    if (filter === 'comments') {
      return notifications.filter(
        (n) => !n.isArchived && (n.kind === 'comment_reply' || n.kind === 'suggestion'),
      );
    }
    if (filter === 'archived') {
      return notifications.filter((n) => n.isArchived);
    }
    return notifications.filter((n) => !n.isArchived);
  }, [notifications, filter]);

  useEffect(() => {
    if (visible.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !visible.some((n) => n.id === selectedId)) {
      setSelectedId(visible[0]!.id);
    }
  }, [visible, selectedId]);

  const selectedNotification = useMemo(
    () => visible.find((n) => n.id === selectedId) ?? visible[0] ?? null,
    [visible, selectedId],
  );

  const previewPage = selectedNotification?.pageId
    ? (pageById.get(selectedNotification.pageId) ?? null)
    : null;

  const previewText = useMemo(() => {
    if (!selectedNotification?.pageId || !getPagePlainText) return '';
    return getPagePlainText(selectedNotification.pageId).trim();
  }, [selectedNotification?.pageId, getPagePlainText]);

  const handleArchiveAll = () => {
    if (onArchiveAll) {
      onArchiveAll();
      return;
    }
    for (const item of notifications) {
      if (!item.isArchived) {
        onToggleArchive(item.id, true);
      }
    }
  };

  return (
    <main
      data-testid="view-inbox"
      className="flex h-[calc(100vh-var(--yesson-tabbar-height)-var(--yesson-topbar-height))] min-h-0 overflow-hidden"
    >
      {/* Left Pane: Master Notification List */}
      <section
        aria-label={t('inbox.inboxNotifications')}
        className="flex w-full md:w-[360px] md:max-w-[44vw] shrink-0 flex-col md:border-r"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <header
          className="shrink-0 space-y-2.5 border-b px-4 py-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Inbox size={17} className="shrink-0 opacity-75" />
              <h1 className="text-[15px] font-semibold tracking-tight">{t('common.inbox')}</h1>
              {unreadCount > 0 && (
                <span
                  data-testid="inbox-unread-badge"
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {unreadCount}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <Tooltip content={t('inbox.markAllAsRead')} side="bottom">
                  <button
                    type="button"
                    data-testid="inbox-mark-all-read"
                    className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                    onClick={onMarkAllRead}
                  >
                    <CheckCheck size={12} />
                    <span>{t('inbox.readAll')}</span>
                  </button>
                </Tooltip>
              )}
              {activeNonArchivedCount > 0 && filter !== 'archived' && (
                <Tooltip content={t('inbox.archiveAllNotifications')} side="bottom">
                  <button
                    type="button"
                    data-testid="inbox-archive-all"
                    className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                    onClick={handleArchiveAll}
                  >
                    <Archive size={12} />
                    <span>{t('inbox.archiveAll')}</span>
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          {/* Clean Borderless Filter Strip (eliminates boxed dead-space container) */}
          <div className="flex items-center gap-1 overflow-x-auto yesson-scrollbar-hidden text-[12px]">
            {INBOX_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`inbox-filter-${tab.id}`}
                aria-pressed={filter === tab.id}
                className={`shrink-0 rounded-[6px] px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  filter === tab.id ? 'font-semibold' : 'yesson-hover'
                }`}
                style={
                  filter === tab.id
                    ? {
                        color: 'var(--yesson-text)',
                        backgroundColor: 'var(--yesson-bg-active)',
                      }
                    : { color: 'var(--yesson-text-muted)' }
                }
                onClick={() => setFilter(tab.id)}
              >
                {t(tab.label)}
              </button>
            ))}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-2">
          {visible.length === 0 ? (
            <div
              data-testid="inbox-empty-state"
              className="mt-8 rounded-xl border border-dashed p-6 text-center text-xs space-y-1.5"
              style={{
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <p className="font-medium" style={{ color: 'var(--yesson-text)' }}>
                {filter === 'unread'
                  ? t('inbox.allCaughtUp')
                  : filter === 'archived'
                    ? t('inbox.noArchivedNotifications')
                    : filter === 'mentions'
                      ? t('inbox.noMentionsYet')
                      : filter === 'comments'
                        ? t('inbox.noCommentUpdatesYet')
                        : t('inbox.yourInboxIsEmpty')}
              </p>
              <p>{t('inbox.mentionsCommentRepliesSuggestionsAndDue')}</p>
            </div>
          ) : (
            <ul data-testid="inbox-list" className="space-y-1">
              {visible.map((notif) => {
                const isSelected = selectedNotification?.id === notif.id;
                return (
                  <li
                    key={notif.id}
                    data-testid={`inbox-item-${notif.id}`}
                    data-read={String(notif.isRead)}
                    data-archived={String(notif.isArchived)}
                    data-selected={String(isSelected)}
                    onClick={() => setSelectedId(notif.id)}
                    className={`group flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors cursor-pointer ${
                      isSelected ? '' : 'border-transparent yesson-hover'
                    }`}
                    style={
                      isSelected
                        ? {
                            borderColor: 'var(--yesson-border-strong)',
                            backgroundColor: 'var(--yesson-bg-elevated)',
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="mt-0.5 shrink-0">
                        {notif.kind === 'reminder' ? (
                          <Bell size={14} style={{ color: 'var(--yesson-status-warn-fg)' }} />
                        ) : notif.kind === 'mention' ? (
                          <AtSign size={14} style={{ color: 'var(--yesson-accent)' }} />
                        ) : notif.kind === 'comment_reply' ? (
                          <MessageSquare
                            size={14}
                            style={{ color: 'var(--yesson-status-ok-fg)' }}
                          />
                        ) : notif.kind === 'suggestion' ? (
                          <FileDiff size={14} style={{ color: 'var(--yesson-color-purple)' }} />
                        ) : notif.kind === 'verification_expired' ? (
                          <ShieldAlert
                            size={14}
                            style={{ color: 'var(--yesson-status-warn-fg)' }}
                          />
                        ) : (
                          <FileText size={14} className="opacity-65" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {!notif.isRead && (
                            <span
                              className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: 'var(--yesson-accent)' }}
                              title={t('inbox.unread')}
                            />
                          )}
                          <span
                            className={`truncate text-xs ${
                              notif.isRead ? 'font-normal opacity-80' : 'font-semibold'
                            }`}
                          >
                            {notif.title}
                          </span>
                        </div>
                        {notif.body && (
                          <p
                            className="line-clamp-2 text-[11px] leading-snug"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {notif.body}
                          </p>
                        )}
                        <div
                          className="flex items-center gap-1.5 text-[10px]"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <span>{formatDateTime(notif.createdAt, formatPrefs)}</span>
                          {notif.pageTitle && (
                            <>
                              <span>·</span>
                              <span className="truncate">{notif.pageTitle}</span>
                            </>
                          )}
                        </div>
                        {notif.pageId && (
                          <button
                            type="button"
                            data-testid={`inbox-jump-${notif.id}`}
                            className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium hover:underline cursor-pointer"
                            style={{ color: 'var(--yesson-accent)' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!notif.isRead) {
                                onToggleRead(notif.id, true);
                              }
                              onJumpToBlock(notif.pageId!, notif.blockUuid);
                            }}
                          >
                            <ExternalLink size={11} />
                            {t(notif.blockUuid ? 'inbox.openBlock' : 'inbox.openPage')}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                      <Tooltip
                        content={notif.isRead ? t('inbox.markAsUnread') : t('inbox.markAsRead')}
                        side="bottom"
                      >
                        <button
                          type="button"
                          data-testid={`inbox-toggle-read-${notif.id}`}
                          aria-label={
                            notif.isRead ? t('inbox.markAsUnread') : t('inbox.markAsRead')
                          }
                          className="rounded p-1 yesson-hover cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleRead(notif.id, !notif.isRead);
                          }}
                        >
                          {notif.isRead ? <Mail size={13} /> : <MailOpen size={13} />}
                        </button>
                      </Tooltip>
                      <Tooltip
                        content={notif.isArchived ? t('inbox.unarchive') : t('inbox.archive')}
                        side="bottom"
                      >
                        <button
                          type="button"
                          data-testid={`inbox-toggle-archive-${notif.id}`}
                          aria-label={
                            notif.isArchived
                              ? t('inbox.unarchiveNotification')
                              : t('inbox.archiveNotification')
                          }
                          className="rounded p-1 yesson-hover cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleArchive(notif.id, !notif.isArchived);
                          }}
                        >
                          {notif.isArchived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
                        </button>
                      </Tooltip>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Right Pane: Live Page & Notification Detail Preview */}
      <section
        data-testid="inbox-detail-pane"
        aria-label={t('inbox.notificationPagePreview')}
        className="flex flex-1 min-w-0 flex-col"
        style={{ backgroundColor: 'var(--yesson-bg)' }}
      >
        {!selectedNotification ? (
          <div
            className="flex flex-1 flex-col items-center justify-center p-10 text-center space-y-2"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Inbox size={28} className="opacity-35" />
            <p className="text-sm font-medium" style={{ color: 'var(--yesson-text)' }}>
              {t('inbox.selectANotificationToPreview')}
            </p>
            <p className="max-w-xs text-xs">{t('inbox.clickAnyItemInYourInbox')}</p>
          </div>
        ) : (
          <>
            {/* Preview Top Bar */}
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-2.5 text-xs"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                {previewPage ? (
                  <PageIconDisplay icon={previewPage.icon} size="sm" />
                ) : (
                  <FileText size={14} className="opacity-60 shrink-0" />
                )}
                <span className="truncate font-medium">
                  {previewPage?.title ||
                    selectedNotification.pageTitle ||
                    selectedNotification.title}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {selectedNotification.pageId && (
                  <>
                    <button
                      type="button"
                      data-testid="inbox-preview-open-full"
                      className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                      onClick={() => {
                        if (!selectedNotification.isRead) {
                          onToggleRead(selectedNotification.id, true);
                        }
                        onJumpToBlock(selectedNotification.pageId!, selectedNotification.blockUuid);
                      }}
                    >
                      <ExternalLink size={12} />
                      {t('inbox.openFullPage')}
                    </button>
                    {onOpenPeek && (
                      <button
                        type="button"
                        data-testid="inbox-preview-open-peek"
                        className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                        style={{ borderColor: 'var(--yesson-border)' }}
                        onClick={() => onOpenPeek(selectedNotification.pageId!, 'side')}
                      >
                        <PanelRight size={12} />
                        {t('inbox.sidePeek')}
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="rounded-md border px-2 py-1 text-xs yesson-hover cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={() =>
                    onToggleRead(selectedNotification.id, !selectedNotification.isRead)
                  }
                >
                  {selectedNotification.isRead ? t('inbox.markUnread') : t('inbox.markRead')}
                </button>
                <button
                  type="button"
                  className="rounded-md border px-2 py-1 text-xs yesson-hover cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={() =>
                    onToggleArchive(selectedNotification.id, !selectedNotification.isArchived)
                  }
                >
                  {selectedNotification.isArchived ? t('inbox.unarchive') : t('inbox.archive')}
                </button>
              </div>
            </div>

            {/* Preview Content Body */}
            <div className="flex-1 overflow-y-auto px-8 py-6">
              <div className="mx-auto max-w-2xl space-y-6">
                {/* Highlighted Notification Context Card */}
                <div
                  data-testid="inbox-detail-context"
                  className="rounded-xl border p-4 space-y-1.5"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{selectedNotification.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {formatDateTime(selectedNotification.createdAt, formatPrefs)}
                    </span>
                  </div>
                  {selectedNotification.body && (
                    <p className="text-xs leading-relaxed opacity-85">
                      {selectedNotification.body}
                    </p>
                  )}
                  {selectedNotification.actorName && (
                    <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('inbox.fromActorName', { actorName: selectedNotification.actorName })}
                    </p>
                  )}
                </div>

                {/* Live Page Preview */}
                {previewPage ? (
                  <article data-testid="inbox-live-page-preview" className="space-y-4">
                    <div className="flex items-center gap-3">
                      <PageIconDisplay icon={previewPage.icon} size="lg" />
                      <h2 className="text-2xl font-bold tracking-tight">
                        {previewPage.title || t('common.untitled')}
                      </h2>
                    </div>

                    {previewText ? (
                      <div className="space-y-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                        {previewText
                          .split(/\n+/)
                          .filter(Boolean)
                          .slice(0, 24)
                          .map((para, idx) => (
                            <p key={idx}>{para}</p>
                          ))}
                      </div>
                    ) : (
                      <p className="text-xs italic" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('inbox.thisPageHasNoTextContent')}
                      </p>
                    )}
                  </article>
                ) : (
                  <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('inbox.noLinkedWorkspacePageIsAttached')}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
