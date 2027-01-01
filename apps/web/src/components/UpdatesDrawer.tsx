import { pushEscapeHandler, Tooltip } from '@yesson/ui';
import { Bell, BellOff, ChevronRight, Clock, FileText, Type, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { formatMediumDate } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import { computeInlineTokenDiff } from '../lib/inline-diff';
import type { ClientPageActivityItem } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import { PageAnalyticsTab } from './PageAnalyticsTab';

function ActivityAvatar({ name, avatar }: { name: string; avatar?: string | null | undefined }) {
  const trimmed = avatar?.trim() ?? '';
  const isUrl =
    trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:');
  if (isUrl) {
    return <img src={trimmed} alt={name} className="h-6 w-6 shrink-0 rounded-full object-cover" />;
  }
  const initial =
    trimmed && trimmed.length <= 2 ? trimmed : (name.trim().charAt(0) || 'Y').toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
      style={{
        backgroundColor: 'var(--yesson-bg-active)',
        color: 'var(--yesson-text)',
      }}
    >
      {initial}
    </span>
  );
}

function InlineTitleDiffBlock({ before, after }: { before: string; after: string }) {
  const { t } = useI18n();
  const tokens = computeInlineTokenDiff(before, after);
  return (
    <div className="mt-2 space-y-1 text-[12.5px]">
      <div
        className="flex items-center gap-1.5 text-[11.5px]"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        <Type size={12} className="opacity-75" />
        <span>{t('updates.title')}</span>
      </div>
      <div className="leading-snug" style={{ color: 'var(--yesson-text)' }}>
        {tokens.map((tok, i) => {
          if (tok.kind === 'removed') {
            return (
              <span key={i} className="line-through" style={{ color: 'var(--yesson-text-muted)' }}>
                {tok.text}
              </span>
            );
          }
          if (tok.kind === 'added') {
            return (
              <span
                key={i}
                className="rounded-[3px] px-0.5 font-medium"
                style={{
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }}
              >
                {tok.text}
              </span>
            );
          }
          return <span key={i}>{tok.text}</span>;
        })}
      </div>
    </div>
  );
}

const VALID_TAG_COLORS = new Set([
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
]);

function resolveTagColorVars(
  color: string | undefined,
  fallback: 'yellow' | 'green',
): { bg: string; fg: string } {
  const normalized = color && VALID_TAG_COLORS.has(color) ? color : fallback;
  return {
    bg: `var(--yesson-bg-${normalized})`,
    fg: `var(--yesson-color-${normalized})`,
  };
}

function PropertyPillDiffBlock({
  propertyName,
  before,
  after,
  beforeColor,
  afterColor,
}: {
  propertyName: string;
  before: string;
  after: string;
  beforeColor?: string | undefined;
  afterColor?: string | undefined;
}) {
  const beforeVars = resolveTagColorVars(beforeColor, 'yellow');
  const afterVars = resolveTagColorVars(afterColor, 'green');
  return (
    <div data-testid="updates-property-diff" className="mt-2 space-y-1.5 text-[12px]">
      <div className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
        {propertyName}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[11.5px] font-medium"
          style={{
            backgroundColor: beforeVars.bg,
            color: beforeVars.fg,
          }}
        >
          {before}
        </span>
        <ChevronRight size={12} style={{ color: 'var(--yesson-text-muted)' }} />
        <span
          className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[11.5px] font-medium"
          style={{
            backgroundColor: afterVars.bg,
            color: afterVars.fg,
          }}
        >
          {after}
        </span>
      </div>
    </div>
  );
}

export interface UpdatesDrawerProps {
  workspaceId: string;
  pageId: string;
  pageTitle: string;
  pageIcon?: string | undefined;
  breadcrumbPath?: string | undefined;
  activeTab?: 'updates' | 'analytics';
  onTabChange?: ((tab: 'updates' | 'analytics') => void) | undefined;
  isFollowing: boolean;
  onToggleFollow: () => void;
  activities: readonly ClientPageActivityItem[];
  onSwitchToHistory?: ((snapshotId?: string | null) => void) | undefined;
  /** When true, rendered inside DockedRightPanel without its own fixed positioning or duplicate top bar. */
  embedded?: boolean;
  layoutMode?: 'docked' | 'overlay';
  onClose: () => void;
  // Analytics props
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

export function UpdatesDrawer({
  workspaceId,
  pageId,
  pageTitle,
  pageIcon,
  breadcrumbPath,
  activeTab = 'updates',
  onTabChange,
  isFollowing,
  onToggleFollow,
  activities,
  onSwitchToHistory,
  embedded = false,
  layoutMode = 'docked',
  onClose,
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
}: UpdatesDrawerProps) {
  const { formatPrefs, t } = useI18n();
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (embedded) return;
    return pushEscapeHandler(`updates-drawer-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId, embedded]);

  const content = (
    <div
      data-testid="updates-drawer"
      data-panel-layout={layoutMode}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* 1:1 Notion Tab Header: Updates | Analytics */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-4 pt-1 select-none"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div
          role="tablist"
          aria-label={t('updates.pageUpdatesAndAnalytics')}
          className="flex items-center gap-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'updates'}
            data-testid="drawer-tab-updates"
            onClick={() => onTabChange?.('updates')}
            className="border-b-2 pb-2 text-[13px] transition-colors cursor-pointer"
            style={{
              borderColor: activeTab === 'updates' ? 'var(--yesson-text)' : 'transparent',
              color: activeTab === 'updates' ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
              fontWeight: activeTab === 'updates' ? 600 : 500,
            }}
          >
            {t('common.updates')}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            data-testid="drawer-tab-analytics"
            onClick={() => onTabChange?.('analytics')}
            className="border-b-2 pb-2 text-[13px] transition-colors cursor-pointer"
            style={{
              borderColor: activeTab === 'analytics' ? 'var(--yesson-text)' : 'transparent',
              color: activeTab === 'analytics' ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
              fontWeight: activeTab === 'analytics' ? 600 : 500,
            }}
          >
            {t('common.analytics')}
          </button>
        </div>

        <div className="mb-1.5 flex items-center gap-1 shrink-0">
          <Tooltip
            content={
              isFollowing ? t('updates.unfollowPageUpdates') : t('updates.followPageUpdates')
            }
            asChild
          >
            <button
              type="button"
              data-testid="page-follow-toggle"
              aria-pressed={isFollowing}
              aria-label={
                isFollowing ? t('updates.followingPageUpdates') : t('updates.followPageUpdates')
              }
              onClick={onToggleFollow}
              className="flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
              style={{
                color: isFollowing ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
              }}
            >
              {isFollowing ? <Bell size={13.5} /> : <BellOff size={13.5} />}
            </button>
          </Tooltip>

          {!embedded && (
            <Tooltip content={t('updates.closeUpdates')} asChild>
              <button
                type="button"
                data-testid="updates-drawer-close"
                aria-label={t('updates.closeUpdates2')}
                onClick={onClose}
                className="flex h-6 w-6 items-center justify-center rounded-[5px] opacity-65 yesson-hover hover:opacity-100 cursor-pointer"
              >
                <X size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Tab Panel Body */}
      {activeTab === 'analytics' ? (
        <PageAnalyticsTab
          workspaceId={workspaceId}
          pageId={pageId}
          actorId={actorId}
          isConnectedToServer={isConnectedToServer}
          currentUser={currentUser}
          localViewCount={localViewCount}
          localEditCount={localEditCount}
          createdAt={createdAt}
          createdByName={createdByName}
          createdByAvatar={createdByAvatar}
          lastEditedAt={lastEditedAt}
          lastEditedByName={lastEditedByName}
          lastEditedByAvatar={lastEditedByAvatar}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {activities.length === 0 ? (
            <div
              data-testid="updates-drawer-empty"
              className="py-10 text-center text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('updates.noActivityRecordedForThisPage')}
            </div>
          ) : (
            <ul
              data-testid="updates-activity-list"
              className="divide-y divide-[var(--yesson-border-subtle)]"
            >
              {activities.map((item) => {
                const actorDisplay =
                  item.actorId === currentUser.id
                    ? t('common.you')
                    : item.actorName || t('common.you');
                const actionVerb =
                  item.category === 'comment'
                    ? t('updates.commentedOn')
                    : item.category === 'permission'
                      ? t('updates.updatedAccessOn')
                      : item.category === 'suggestion'
                        ? t('updates.suggestedChangesOn')
                        : t('updates.edited');
                const resolvedTitle = item.pageTitle || pageTitle || t('common.untitled');
                const resolvedIcon = item.pageIcon ?? pageIcon;
                const resolvedPath = item.breadcrumbPath ?? breadcrumbPath;

                return (
                  <li
                    key={item.id}
                    data-testid={`updates-item-${item.category}`}
                    className="flex items-start gap-2.5 py-3.5 first:pt-1 text-[13px]"
                    style={{ borderColor: 'var(--yesson-border-subtle)' }}
                  >
                    <div className="mt-0.5 shrink-0">
                      <ActivityAvatar name={item.actorName || 'You'} avatar={item.actorAvatar} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 leading-snug break-words">
                          <span>{actorDisplay} </span>
                          <span>{actionVerb} </span>
                          <span className="font-semibold">
                            {resolvedIcon ? (
                              <span
                                aria-hidden="true"
                                className="mr-1 inline-block align-baseline text-[12.5px]"
                              >
                                {resolvedIcon}
                              </span>
                            ) : (
                              <FileText
                                size={12.5}
                                className="mr-1 inline-block align-[-2px] opacity-65"
                              />
                            )}
                            {resolvedTitle}
                          </span>
                        </div>

                        {onSwitchToHistory && (
                          <Tooltip content={t('updates.viewInVersionHistory')} side="left" asChild>
                            <button
                              type="button"
                              data-testid="update-item-history-btn"
                              aria-label={t('updates.viewVersionHistory')}
                              onClick={() => onSwitchToHistory(item.snapshotId ?? null)}
                              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
                            >
                              <Clock size={13.5} />
                            </button>
                          </Tooltip>
                        )}
                      </div>

                      {/* Muted Date · Workspace / ... / Parent breadcrumb */}
                      <div
                        className="mt-1 truncate text-[11.5px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {formatMediumDate(item.createdAt, formatPrefs)}
                        {resolvedPath ? ` · ${resolvedPath}` : ''}
                      </div>

                      {/* Structured Title Diff (Notion Screenshot 1 parity) */}
                      {item.titleDiff && (
                        <InlineTitleDiffBlock
                          before={item.titleDiff.before}
                          after={item.titleDiff.after}
                        />
                      )}

                      {/* Structured DB Property Pill Diff (Notion Screenshot 4/5 parity) */}
                      {item.propertyDiff && (
                        <PropertyPillDiffBlock
                          propertyName={item.propertyDiff.propertyName}
                          before={item.propertyDiff.before}
                          after={item.propertyDiff.after}
                          beforeColor={item.propertyDiff.beforeColor}
                          afterColor={item.propertyDiff.afterColor}
                        />
                      )}

                      {/* Clean fallback summary when distinct from the header line */}
                      {!item.titleDiff &&
                        !item.propertyDiff &&
                        item.summary &&
                        item.summary.trim() !== `Edited "${resolvedTitle}"` && (
                          <p
                            className="mt-1.5 text-[12px] leading-snug"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {item.summary}
                          </p>
                        )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <aside
      aria-label={t('updates.updatesForPageTitle', {
        pageTitle: pageTitle || t('common.untitled'),
      })}
      className="yesson-animate-drawer-right-in fixed right-0 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height))] bottom-0 z-[var(--yesson-z-drawer,40)] flex w-[min(360px,100vw)] max-w-full flex-col border-l shadow-xl"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
    >
      {content}
    </aside>
  );
}
