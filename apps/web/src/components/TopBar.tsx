import type { CollaboratorPresence } from '@yesson/editor';
import {
  type BreadcrumbItem,
  computeTruncatedBreadcrumbs,
  IconButton,
  Popover,
  type ResolvedTheme,
  Tooltip,
} from '@yesson/ui';
import {
  ArrowLeft,
  ArrowRight,
  CloudDownload,
  FileDiff,
  HardDrive,
  Lock,
  Menu,
  MoreHorizontal,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { formatRelativeTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { OfflineSyncBadgeState } from '../lib/realtime';
import { DEFAULT_WORKSPACE_GROUPS } from '../lib/sharing';
import type { ShellPrimaryView } from '../types/workspace';
import { PageHeaderActions, type PageHeaderActionsProps } from './PageHeaderActions';
import { PresenceAvatarStack } from './PresenceAvatarStack';

export interface TopBarProps extends Omit<PageHeaderActionsProps, 'inRightPanel'> {
  isDesktopShell?: boolean | undefined;
  /** True when the DockedRightPanel is open — hides right-side actions since they transfer into the right panel header (1:1 Notion parity). */
  rightPanelOpen?: boolean | undefined;
  onOpenMobileSidebar?: (() => void) | undefined;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onHoverSidebarTrigger: (open: boolean) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  activeView: ShellPrimaryView;
  breadcrumbs: readonly BreadcrumbItem[];
  onNavigateBreadcrumb: (pageId: string) => void;
  onOpenPageInBackgroundTab?: ((pageId: string) => void) | undefined;
  resolvedTheme: ResolvedTheme;
  onToggleTheme: () => void;
  collaborators?: readonly CollaboratorPresence[] | undefined;
  onJumpToCollaborator?: ((collaborator: CollaboratorPresence) => void) | undefined;
  isTyping?: boolean | undefined;
  onPointerActivity?: (() => void) | undefined;
  offlineSyncState?: OfflineSyncBadgeState | undefined;
  pendingOfflineEdits?: number | undefined;
  pinnedOfflineCount?: number | undefined;
  onConnectServer?: (() => void) | undefined;
}

export function TopBar({
  isDesktopShell = false,
  isMobile = false,
  rightPanelOpen = false,
  onOpenMobileSidebar,
  sidebarCollapsed,
  onExpandSidebar,
  onHoverSidebarTrigger,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  activeView,
  breadcrumbs,
  onNavigateBreadcrumb,
  onOpenPageInBackgroundTab,
  activePageTitle,
  activePageUpdatedAt,
  workspaceId,
  activePageId,
  canManageConnections = true,
  onOpenConnectionsSettings,
  pageSettings,
  isLocked,
  docStats,
  onChangeSettings,
  onToggleLock,
  onCopyLink,
  onCopyPageContents,
  onDuplicatePage,
  onOpenMoveModal,
  onOpenHistory,
  onOpenAnalytics,
  onExportMarkdown,
  onExportHtml,
  onExportPdf,
  pdfExportAvailable = true,
  pdfExportUnavailableReason = null,
  onOpenBulkExport,
  onOpenImport,
  onDeleteToTrash,
  splitView,
  onToggleSplitView,
  localGraphOpen = false,
  onToggleLocalGraph,
  collaborators = [],
  onJumpToCollaborator,
  currentUser,
  people = [],
  permissionLevel = 'full_access',
  suggestingMode = false,
  onToggleSuggestingMode,
  commentsOpen = false,
  openCommentCount = 0,
  onToggleComments,
  updatesOpen = false,
  onToggleUpdates,
  shareState,
  groups = DEFAULT_WORKSPACE_GROUPS,
  onShareOpen,
  onShareInvite,
  onShareUpdateEntryLevel,
  onShareRemoveEntry,
  onShareUpdateGeneralAccess,
  onShareToggleRestrictAccess,
  isTyping = false,
  onPointerActivity,
  securityPolicy,
  onDuplicatePageToWorkspace,
  onTranslatePage,
  isPageVerified = false,
  onOpenVerifyPage,
  publishState = null,
  onPublishUpdate,
  onUnpublish,
  onOpenPublicSlug,
  offlineSyncState = 'synced',
  pendingOfflineEdits = 0,
  pinnedOfflineCount = 0,
  isAvailableOffline = false,
  includeSubpagesOffline = false,
  activePageSubpageCount = 0,
  onToggleAvailableOffline,
  onToggleIncludeSubpagesOffline,
  isLocalOnlyMode = false,
  onConnectServer,
}: TopBarProps) {
  const { formatPrefs, t } = useI18n();
  const topBarId = useId();
  const overflowMenuId = `${topBarId}-breadcrumb-overflow`;
  const offlinePopoverId = `${topBarId}-offline-popover`;
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [offlinePopoverOpen, setOfflinePopoverOpen] = useState(false);

  const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const offlineBadgeRef = useRef<HTMLButtonElement | null>(null);

  const { head, overflow, tail } = computeTruncatedBreadcrumbs(breadcrumbs, isMobile ? 2 : 3);

  const viewTitle =
    activeView === 'new_tab'
      ? t('common.newTab')
      : activeView === 'home'
        ? t('nav.home')
        : activeView === 'inbox'
          ? t('common.inbox')
          : activeView === 'graph'
            ? t('common.graph')
            : activePageTitle || t('common.newPage');

  return (
    <header
      data-testid="workspace-topbar"
      data-typing-fade={isTyping ? 'true' : 'false'}
      data-right-panel-open={rightPanelOpen ? 'true' : 'false'}
      className="sticky top-0 z-[var(--yesson-z-sticky,20)] flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 overflow-x-clip px-2 sm:px-3 text-xs select-none"
      style={{
        height: 'var(--yesson-topbar-height)',
        backgroundColor: 'var(--yesson-bg)',
      }}
      onPointerMove={onPointerActivity}
      onMouseEnter={onPointerActivity}
    >
      {/* Left Cluster: Clean Breadcrumb only (Notion 1:1 — zero Workspace v clutter) */}
      <div
        className={`flex min-w-0 flex-1 items-center gap-1 overflow-hidden transition-opacity duration-300 ${
          isTyping ? 'opacity-15 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
        }`}
      >
        {isMobile ? (
          <Tooltip content={t('topbar.openMenu')} side="bottom" asChild>
            <IconButton
              data-testid="mobile-sidebar-open-btn"
              aria-label={t('topbar.openNavigationMenu')}
              onClick={(e) => {
                e.stopPropagation();
                onOpenMobileSidebar?.();
              }}
            >
              <Menu size={18} />
            </IconButton>
          </Tooltip>
        ) : (
          sidebarCollapsed &&
          !isDesktopShell && (
            <Tooltip content={t('topbar.openSidebar')} shortcut="Ctrl+\" asChild>
              <IconButton
                data-testid="sidebar-open-btn"
                aria-label={t('topbar.openSidebar')}
                onMouseEnter={() => onHoverSidebarTrigger(true)}
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandSidebar();
                }}
              >
                <Menu size={16} />
              </IconButton>
            </Tooltip>
          )
        )}

        {!isDesktopShell && (
          <div className="mr-0.5 hidden sm:flex shrink-0 items-center gap-0.5">
            <Tooltip content={t('topbar.back')} shortcut="Ctrl+[" disabled={!canGoBack} asChild>
              <IconButton
                data-testid="nav-back-btn"
                aria-label={t('topbar.goBack')}
                disabled={!canGoBack}
                onClick={onGoBack}
              >
                <ArrowLeft size={14} />
              </IconButton>
            </Tooltip>
            <Tooltip
              content={t('topbar.forward')}
              shortcut="Ctrl+]"
              disabled={!canGoForward}
              asChild
            >
              <IconButton
                data-testid="nav-forward-btn"
                aria-label={t('topbar.goForward')}
                disabled={!canGoForward}
                onClick={onGoForward}
              >
                <ArrowRight size={14} />
              </IconButton>
            </Tooltip>
          </div>
        )}

        {activeView === 'page' ? (
          <div className="flex min-w-0 items-center gap-1 overflow-hidden">
            <nav
              aria-label={t('topbar.breadcrumb')}
              data-testid="topbar-breadcrumbs"
              className="flex min-w-0 items-center gap-0.5 text-[13.5px] overflow-hidden"
            >
              {head.map((item, idx) => {
                const isLast =
                  overflow.length === 0 && tail.length === 0 && idx === head.length - 1;
                return (
                  <div key={item.id} className="flex min-w-0 items-center gap-0.5">
                    {idx > 0 && <span className="shrink-0 px-0.5 opacity-35">/</span>}
                    <button
                      type="button"
                      data-testid={`breadcrumb-item-${item.id}`}
                      className={`flex max-w-[104px] sm:max-w-[150px] lg:max-w-[200px] items-center gap-1.5 truncate rounded-[5px] px-1 sm:px-1.5 py-0.5 yesson-hover cursor-pointer ${
                        isLast ? 'font-medium' : 'opacity-75 hover:opacity-100'
                      }`}
                      onMouseDown={(e) => {
                        if (e.button === 1 && onOpenPageInBackgroundTab) e.preventDefault();
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1 && onOpenPageInBackgroundTab) {
                          e.preventDefault();
                          onOpenPageInBackgroundTab(item.id);
                        }
                      }}
                      onClick={() => onNavigateBreadcrumb(item.id)}
                    >
                      {item.icon && <span className="shrink-0 text-xs">{item.icon}</span>}
                      <span className="truncate">{item.title || t('common.newPage')}</span>
                    </button>
                  </div>
                );
              })}

              {overflow.length > 0 && (
                <div className="flex shrink-0 items-center gap-0.5">
                  <span className="px-0.5 opacity-35">/</span>
                  <Tooltip content={t('topbar.showHiddenAncestorPages')} side="bottom" asChild>
                    <button
                      ref={overflowTriggerRef}
                      type="button"
                      data-testid="breadcrumb-overflow-trigger"
                      aria-label={t('topbar.showHiddenAncestorPages')}
                      aria-haspopup="dialog"
                      aria-expanded={overflowOpen}
                      aria-controls={overflowOpen ? overflowMenuId : undefined}
                      className="flex h-6 items-center justify-center rounded-[5px] px-1.5 opacity-75 yesson-hover hover:opacity-100 cursor-pointer"
                      onClick={() => setOverflowOpen((v) => !v)}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  </Tooltip>
                  {overflowOpen && (
                    <Popover
                      id={overflowMenuId}
                      open={true}
                      onOpenChange={setOverflowOpen}
                      anchorRef={overflowTriggerRef}
                      side="bottom"
                      align="start"
                      sideOffset={4}
                      autoFocus={true}
                      returnFocus={true}
                      data-testid="breadcrumb-overflow-menu"
                      ariaLabel={t('topbar.parentPages')}
                      className="w-56 p-1"
                    >
                      {overflow.map((seg) => (
                        <button
                          key={seg.id}
                          type="button"
                          data-testid={`breadcrumb-overflow-item-${seg.id}`}
                          className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] yesson-hover cursor-pointer"
                          onClick={() => {
                            onNavigateBreadcrumb(seg.id);
                            setOverflowOpen(false);
                          }}
                        >
                          {seg.icon && <span className="shrink-0 text-xs">{seg.icon}</span>}
                          <span className="truncate">{seg.title || t('common.newPage')}</span>
                        </button>
                      ))}
                    </Popover>
                  )}
                </div>
              )}

              {tail.map((item, idx) => {
                const isLast = idx === tail.length - 1;
                return (
                  <div key={item.id} className="flex min-w-0 items-center gap-0.5">
                    <span className="shrink-0 px-0.5 opacity-35">/</span>
                    <button
                      type="button"
                      data-testid={`breadcrumb-item-${item.id}`}
                      className={`flex max-w-[104px] sm:max-w-[150px] lg:max-w-[200px] items-center gap-1.5 truncate rounded-[5px] px-1 sm:px-1.5 py-0.5 yesson-hover cursor-pointer ${
                        isLast ? 'font-medium' : 'opacity-75 hover:opacity-100'
                      }`}
                      onMouseDown={(e) => {
                        if (e.button === 1 && onOpenPageInBackgroundTab) e.preventDefault();
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1 && onOpenPageInBackgroundTab) {
                          e.preventDefault();
                          onOpenPageInBackgroundTab(item.id);
                        }
                      }}
                      onClick={() => onNavigateBreadcrumb(item.id)}
                    >
                      {item.icon && <span className="shrink-0 text-xs">{item.icon}</span>}
                      <span className="truncate">{item.title || t('common.newPage')}</span>
                    </button>
                  </div>
                );
              })}
            </nav>

            {isLocked && (
              <Tooltip content={t('topbar.pageIsLockedClickToUnlock')} side="bottom" asChild>
                <button
                  type="button"
                  data-testid="page-locked-badge"
                  onClick={onToggleLock}
                  className="ml-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[12px] font-medium hover:brightness-95 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-status-warn-bg)',
                    color: 'var(--yesson-status-warn-fg)',
                  }}
                >
                  <Lock size={11.5} />
                  <span>{t('common.locked')}</span>
                </button>
              </Tooltip>
            )}
          </div>
        ) : (
          <div className="truncate px-1 text-[13.5px] font-medium">{viewTitle}</div>
        )}
      </div>

      {/* Right Cluster: Hidden when DockedRightPanel is open (controls transfer to right panel top 44px header) */}
      {!rightPanelOpen && (
        <div
          className={`flex shrink-0 items-center gap-0.5 transition-opacity duration-300 ${
            isTyping ? 'opacity-15 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
          }`}
        >
          {/* Non-desktop web-only Local badge (Desktop already shows quiet • Local in TabBar) */}
          {isLocalOnlyMode && !isDesktopShell && (
            <div
              data-testid="topbar-local-only-badge"
              className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px]"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <HardDrive size={12} className="shrink-0 opacity-75" aria-hidden="true" />
              <span className="hidden md:inline">{t('topbar.localOnlyNotSyncing')}</span>
              <span className="md:hidden">{t('common.local')}</span>
              {onConnectServer && (
                <button
                  type="button"
                  data-testid="topbar-local-only-connect-btn"
                  onClick={onConnectServer}
                  className="ml-0.5 inline-flex h-5 items-center rounded-[5px] px-1.5 text-[11.5px] font-medium yesson-hover cursor-pointer transition-colors"
                  style={{ color: 'var(--yesson-accent)' }}
                >
                  {t('common.connect')}
                </button>
              )}
            </div>
          )}

          {offlineSyncState !== 'synced' && (
            <>
              <Tooltip
                content={
                  offlineSyncState === 'offline'
                    ? t('topbar.offlinePageEditsAreSavedLocally')
                    : t('topbar.syncingOfflineChanges')
                }
                side="bottom"
                asChild
              >
                <button
                  ref={offlineBadgeRef}
                  type="button"
                  data-testid="topbar-offline-badge"
                  data-sync-state={offlineSyncState}
                  data-pending-edits={String(pendingOfflineEdits)}
                  aria-haspopup="dialog"
                  aria-expanded={offlinePopoverOpen}
                  aria-controls={offlinePopoverOpen ? offlinePopoverId : undefined}
                  onClick={() => setOfflinePopoverOpen((v) => !v)}
                  className="mr-1 inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-medium transition-[filter,opacity] hover:brightness-95 cursor-pointer"
                  style={
                    offlineSyncState === 'offline'
                      ? {
                          backgroundColor: 'var(--yesson-status-warn-bg)',
                          color: 'var(--yesson-status-warn-fg)',
                        }
                      : {
                          backgroundColor: 'var(--yesson-status-info-bg)',
                          color: 'var(--yesson-status-info-fg)',
                        }
                  }
                >
                  {offlineSyncState === 'offline' ? (
                    <>
                      <WifiOff size={12} className="shrink-0" />
                      <span>{t('topbar.offline')}</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw size={12} className="shrink-0 animate-spin" />
                      <span>{t('topbar.syncing')}</span>
                    </>
                  )}
                </button>
              </Tooltip>
              {offlinePopoverOpen && (
                <Popover
                  id={offlinePopoverId}
                  open={true}
                  onOpenChange={setOfflinePopoverOpen}
                  anchorRef={offlineBadgeRef}
                  side="bottom"
                  align="end"
                  sideOffset={6}
                  data-testid="topbar-offline-popover"
                  ariaLabel={t('topbar.offlineSyncStatus')}
                  className="w-[272px] p-3 text-xs"
                >
                  <div className="flex items-center gap-2 font-medium">
                    {offlineSyncState === 'offline' ? (
                      <WifiOff
                        size={14}
                        className="shrink-0"
                        style={{ color: 'var(--yesson-status-warn-fg)' }}
                      />
                    ) : (
                      <RefreshCw
                        size={14}
                        className="shrink-0 animate-spin"
                        style={{ color: 'var(--yesson-status-info-fg)' }}
                      />
                    )}
                    <span>
                      {offlineSyncState === 'offline'
                        ? t('topbar.workingOffline')
                        : t('topbar.syncingLocalChanges')}
                    </span>
                  </div>
                  <p
                    className="mt-1.5 text-[11.5px] leading-relaxed"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {offlineSyncState === 'offline'
                      ? t('topbar.pageEditsAreSavedLocallyIn')
                      : t('topbar.reconnectingAndMergingQueuedLocalEdits')}
                  </p>
                  <div
                    className="mt-2.5 flex items-center justify-between border-t pt-2 text-[11px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    <span className="inline-flex items-center gap-1">
                      <CloudDownload size={12} />
                      {t('topbar.pinnedOfflineCountPinnedOffline', { pinnedOfflineCount })}
                    </span>
                    {pendingOfflineEdits > 0 && (
                      <span
                        className="font-medium"
                        style={{ color: 'var(--yesson-status-warn-fg)' }}
                      >
                        {t('topbar.countLocalCount', { count: pendingOfflineEdits })}
                      </span>
                    )}
                  </div>
                </Popover>
              )}
            </>
          )}

          {activeView === 'page' && (
            <>
              {collaborators.length > 0 && onJumpToCollaborator && (
                <div className="mr-1">
                  <PresenceAvatarStack
                    collaborators={collaborators}
                    onJumpToCollaborator={onJumpToCollaborator}
                  />
                </div>
              )}

              {suggestingMode && onToggleSuggestingMode && (
                <Tooltip content={t('topbar.exitSuggestingMode')} side="bottom" asChild>
                  <button
                    type="button"
                    data-testid="topbar-suggesting-toggle"
                    aria-pressed="true"
                    onClick={onToggleSuggestingMode}
                    className="mr-1 inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[12px] font-medium hover:brightness-95 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--yesson-status-ok-bg)',
                      color: 'var(--yesson-status-ok-fg)',
                    }}
                  >
                    <FileDiff size={12.5} />
                    <span>{t('topbar.suggesting')}</span>
                  </button>
                </Tooltip>
              )}

              <span
                data-testid="topbar-edited-time"
                className="mr-1.5 hidden xl:inline-block whitespace-nowrap text-[12.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('topbar.edited', {
                  time: activePageUpdatedAt
                    ? formatRelativeTime(activePageUpdatedAt, formatPrefs, { inline: true })
                    : t('time.justNowInline'),
                })}
              </span>

              <PageHeaderActions
                inRightPanel={false}
                isMobile={isMobile}
                activePageTitle={activePageTitle}
                activePageUpdatedAt={activePageUpdatedAt}
                workspaceId={workspaceId}
                activePageId={activePageId}
                canManageConnections={canManageConnections}
                isLocalOnlyMode={isLocalOnlyMode}
                onOpenConnectionsSettings={onOpenConnectionsSettings}
                pageSettings={pageSettings}
                isLocked={isLocked}
                docStats={docStats}
                onChangeSettings={onChangeSettings}
                onToggleLock={onToggleLock}
                onCopyLink={onCopyLink}
                onCopyPageContents={onCopyPageContents}
                onDuplicatePage={onDuplicatePage}
                onDuplicatePageToWorkspace={onDuplicatePageToWorkspace}
                onTranslatePage={onTranslatePage}
                onOpenMoveModal={onOpenMoveModal}
                onOpenHistory={onOpenHistory}
                onOpenAnalytics={onOpenAnalytics}
                onExportMarkdown={onExportMarkdown}
                onExportHtml={onExportHtml}
                onExportPdf={onExportPdf}
                pdfExportAvailable={pdfExportAvailable}
                pdfExportUnavailableReason={pdfExportUnavailableReason}
                onOpenBulkExport={onOpenBulkExport}
                onOpenImport={onOpenImport}
                onDeleteToTrash={onDeleteToTrash}
                splitView={splitView}
                onToggleSplitView={onToggleSplitView}
                localGraphOpen={localGraphOpen}
                onToggleLocalGraph={onToggleLocalGraph}
                currentUser={currentUser}
                people={people}
                permissionLevel={permissionLevel}
                suggestingMode={suggestingMode}
                onToggleSuggestingMode={onToggleSuggestingMode}
                commentsOpen={commentsOpen}
                openCommentCount={openCommentCount}
                onToggleComments={onToggleComments}
                updatesOpen={updatesOpen}
                onToggleUpdates={onToggleUpdates}
                shareState={shareState}
                groups={groups}
                onShareOpen={onShareOpen}
                onShareInvite={onShareInvite}
                onShareUpdateEntryLevel={onShareUpdateEntryLevel}
                onShareRemoveEntry={onShareRemoveEntry}
                onShareUpdateGeneralAccess={onShareUpdateGeneralAccess}
                onShareToggleRestrictAccess={onShareToggleRestrictAccess}
                securityPolicy={securityPolicy}
                isPageVerified={isPageVerified}
                onOpenVerifyPage={onOpenVerifyPage}
                publishState={publishState}
                onPublishUpdate={onPublishUpdate}
                onUnpublish={onUnpublish}
                onOpenPublicSlug={onOpenPublicSlug}
                isAvailableOffline={isAvailableOffline}
                includeSubpagesOffline={includeSubpagesOffline}
                activePageSubpageCount={activePageSubpageCount}
                onToggleAvailableOffline={onToggleAvailableOffline}
                onToggleIncludeSubpagesOffline={onToggleIncludeSubpagesOffline}
              />
            </>
          )}
        </div>
      )}
    </header>
  );
}
