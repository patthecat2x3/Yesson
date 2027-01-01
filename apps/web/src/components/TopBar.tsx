import type { EffectiveSecurityPolicy } from '@yesson/contracts';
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
  ChevronDown,
  Clock,
  CloudDownload,
  FileDiff,
  Globe,
  HardDrive,
  Link2,
  Lock,
  Menu,
  MessageSquare,
  MoreHorizontal,
  RefreshCw,
  Star,
  Users,
  WifiOff,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import {
  type ClientGeneralAccessMode,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  DEFAULT_WORKSPACE_GROUPS,
  type ResolvedPageShareState,
} from '../lib/sharing';
import type { ClientPermissionLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { PageSettingsState } from '../types/page';
import type { ShellPrimaryView } from '../types/workspace';
import { PageAnalyticsPopover } from './PageAnalyticsPopover';
import { PageMenu } from './PageMenu';
import { PresenceAvatarStack } from './PresenceAvatarStack';
import { type ShareInvitePayload, ShareMenu } from './ShareMenu';
import type { LocalPublishedPageRecord } from '../lib/publish';
import type { OfflineSyncBadgeState } from '../lib/realtime';

function formatRelativeEdited(iso?: string): string {
  if (!iso) return 'Edited just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Edited just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return 'Edited just now';
  if (diffSec < 3600) return `Edited ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `Edited ${Math.floor(diffSec / 3600)}h ago`;
  return `Edited ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

export interface TopBarProps {
  isDesktopShell?: boolean;
  isMobile?: boolean;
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
  activePageTitle: string;
  activePageUpdatedAt?: string | undefined;
  workspaceId?: string | undefined;
  activePageId?: string | undefined;
  canManageConnections?: boolean | undefined;
  onOpenConnectionsSettings?: (() => void) | undefined;
  pageSettings: PageSettingsState;
  isLocked: boolean;
  docStats: { words: number; chars: number; blocks: number };
  onChangeSettings: (patch: Partial<PageSettingsState>) => void;
  onToggleLock: () => void;
  onCopyLink: () => void;
  onCopyPageContents?: (() => void) | undefined;
  onDuplicatePage: () => void;
  onOpenMoveModal: () => void;
  onOpenHistory: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportPdf?: (() => void) | undefined;
  pdfExportAvailable?: boolean | undefined;
  pdfExportUnavailableReason?: string | null | undefined;
  onOpenBulkExport?: (() => void) | undefined;
  onOpenImport?: (() => void) | undefined;
  onDeleteToTrash: () => void;
  resolvedTheme: ResolvedTheme;
  onToggleTheme: () => void;
  splitView: boolean;
  onToggleSplitView: () => void;
  localGraphOpen?: boolean;
  onToggleLocalGraph?: () => void;
  collaborators?: readonly CollaboratorPresence[];
  onJumpToCollaborator?: (collaborator: CollaboratorPresence) => void;
  currentUser?: WorkspacePerson;
  people?: readonly WorkspacePerson[];
  permissionLevel?: ClientPermissionLevel;
  suggestingMode?: boolean;
  onToggleSuggestingMode?: () => void;
  commentsOpen?: boolean;
  openCommentCount?: number;
  onToggleComments?: () => void;
  updatesOpen?: boolean;
  onToggleUpdates?: () => void;
  onOpenUnifiedHistoryUpdates?: () => void;
  shareState?: ResolvedPageShareState;
  groups?: readonly ClientWorkspaceGroup[];
  onShareInvite?: (payload: ShareInvitePayload) => void;
  onShareUpdateEntryLevel?: (
    subjectType: ClientShareSubjectType,
    subjectId: string,
    level: ClientPermissionLevel,
  ) => void;
  onShareRemoveEntry?: (subjectType: ClientShareSubjectType, subjectId: string) => void;
  onShareUpdateGeneralAccess?: (
    mode: ClientGeneralAccessMode,
    level: ClientPermissionLevel | null,
  ) => void;
  onShareToggleRestrictAccess?: (restrict: boolean) => void;
  /** Smooth distraction-free fade while actively typing in the editor. */
  isTyping?: boolean;
  onPointerActivity?: () => void;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
  onDuplicatePageToWorkspace?: (() => void) | undefined;
  isPageVerified?: boolean | undefined;
  onOpenVerifyPage?: (() => void) | undefined;
  localPageViews?: number | undefined;
  localPageEdits?: number | undefined;
  analyticsOpen?: boolean | undefined;
  onAnalyticsOpenChange?: ((open: boolean) => void) | undefined;
  publishState?: LocalPublishedPageRecord | null | undefined;
  onPublishUpdate?:
    | ((patch: {
        slug?: string;
        is_published?: boolean;
        include_subpages?: boolean;
        allow_editing?: boolean;
        allow_comments?: boolean;
        allow_duplicate_as_template?: boolean;
        allow_search_indexing?: boolean;
        expires_at?: string | null;
        header_config?: {
          show_icon?: boolean;
          show_breadcrumbs?: boolean;
          show_search?: boolean;
        };
      }) => void)
    | undefined;
  onUnpublish?: (() => void) | undefined;
  onOpenPublicSlug?: ((slug: string) => void) | undefined;
  offlineSyncState?: OfflineSyncBadgeState | undefined;
  pendingOfflineEdits?: number | undefined;
  pinnedOfflineCount?: number | undefined;
  isAvailableOffline?: boolean | undefined;
  includeSubpagesOffline?: boolean | undefined;
  activePageSubpageCount?: number | undefined;
  onToggleAvailableOffline?: (() => void) | undefined;
  onToggleIncludeSubpagesOffline?: (() => void) | undefined;
  /** True when explicitly running in Local-Only (unsynced) mode; renders persistent badge + Connect CTA. */
  isLocalOnlyMode?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
}

export function TopBar({
  isDesktopShell = false,
  isMobile = false,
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
  onOpenUnifiedHistoryUpdates,
  shareState,
  groups = DEFAULT_WORKSPACE_GROUPS,
  onShareInvite,
  onShareUpdateEntryLevel,
  onShareRemoveEntry,
  onShareUpdateGeneralAccess,
  onShareToggleRestrictAccess,
  isTyping = false,
  onPointerActivity,
  securityPolicy,
  onDuplicatePageToWorkspace,
  isPageVerified = false,
  onOpenVerifyPage,
  localPageViews = 1,
  localPageEdits = 0,
  analyticsOpen,
  onAnalyticsOpenChange,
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
  const topBarId = useId();
  const sharePopoverId = `${topBarId}-share-popover`;
  const overflowMenuId = `${topBarId}-breadcrumb-overflow`;
  const offlinePopoverId = `${topBarId}-offline-popover`;
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [offlinePopoverOpen, setOfflinePopoverOpen] = useState(false);

  const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accessPillRef = useRef<HTMLButtonElement | null>(null);
  const shareAnchorRef = useRef<HTMLElement | null>(null);
  const offlineBadgeRef = useRef<HTMLButtonElement | null>(null);

  const { head, overflow, tail } = computeTruncatedBreadcrumbs(breadcrumbs, isMobile ? 2 : 3);

  const viewTitle =
    activeView === 'new_tab'
      ? 'New tab'
      : activeView === 'home'
        ? 'Home'
        : activeView === 'inbox'
          ? 'Inbox'
          : activeView === 'graph'
            ? 'Graph'
            : activePageTitle || 'New page';

  const accessSummary = (() => {
    if (!shareState) return { label: 'Private', icon: Lock };
    if (shareState.generalAccess.mode === 'public_link') {
      return { label: 'Public', icon: Globe };
    }
    if (shareState.generalAccess.mode === 'workspace') {
      return { label: 'Workspace', icon: Users };
    }
    if (shareState.entries.length > 1) {
      return { label: 'Shared', icon: Users };
    }
    return { label: 'Private', icon: Lock };
  })();
  const AccessIcon = accessSummary.icon;

  return (
    <header
      data-testid="workspace-topbar"
      data-typing-fade={isTyping ? 'true' : 'false'}
      className="sticky top-0 z-[var(--yesson-z-sticky,20)] flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 overflow-x-clip px-2 sm:px-3 text-xs select-none"
      style={{
        height: 'var(--yesson-topbar-height)',
        backgroundColor: 'var(--yesson-bg)',
      }}
      onPointerMove={onPointerActivity}
      onMouseEnter={onPointerActivity}
    >
      {/* Left Cluster: Sidebar Reveal + Back/Forward + Truncated Breadcrumbs + Access/Lock Pill */}
      <div
        className={`flex min-w-0 flex-1 items-center gap-1 overflow-hidden transition-opacity duration-300 ${
          isTyping ? 'opacity-15 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
        }`}
      >
        {isMobile ? (
          <Tooltip content="Open menu" side="bottom" asChild>
            <IconButton
              data-testid="mobile-sidebar-open-btn"
              aria-label="Open navigation menu"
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
            <Tooltip content="Open sidebar" shortcut="Ctrl+\" asChild>
              <IconButton
                data-testid="sidebar-open-btn"
                aria-label="Open sidebar"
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
            <Tooltip content="Back" shortcut="Ctrl+[" disabled={!canGoBack} asChild>
              <IconButton
                data-testid="nav-back-btn"
                aria-label="Go back"
                disabled={!canGoBack}
                onClick={onGoBack}
              >
                <ArrowLeft size={14} />
              </IconButton>
            </Tooltip>
            <Tooltip content="Forward" shortcut="Ctrl+]" disabled={!canGoForward} asChild>
              <IconButton
                data-testid="nav-forward-btn"
                aria-label="Go forward"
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
              aria-label="Breadcrumb"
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
                      className={`flex max-w-[104px] sm:max-w-[140px] lg:max-w-[180px] items-center gap-1.5 truncate rounded-[5px] px-1 sm:px-1.5 py-0.5 yesson-hover cursor-pointer ${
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
                      <span className="truncate">{item.title || 'New page'}</span>
                    </button>
                  </div>
                );
              })}

              {overflow.length > 0 && (
                <div className="flex shrink-0 items-center gap-0.5">
                  <span className="px-0.5 opacity-35">/</span>
                  <button
                    ref={overflowTriggerRef}
                    type="button"
                    data-testid="breadcrumb-overflow-trigger"
                    aria-label="Show hidden ancestor pages"
                    aria-haspopup="dialog"
                    aria-expanded={overflowOpen}
                    aria-controls={overflowOpen ? overflowMenuId : undefined}
                    title="Show hidden ancestor pages"
                    className="flex h-6 items-center justify-center rounded-[5px] px-1.5 opacity-75 yesson-hover hover:opacity-100 cursor-pointer"
                    onClick={() => setOverflowOpen((v) => !v)}
                  >
                    <MoreHorizontal size={14} />
                  </button>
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
                      ariaLabel="Parent pages"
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
                          <span className="truncate">{seg.title || 'New page'}</span>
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
                      className={`flex max-w-[104px] sm:max-w-[140px] lg:max-w-[190px] items-center gap-1.5 truncate rounded-[5px] px-1 sm:px-1.5 py-0.5 yesson-hover cursor-pointer ${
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
                      <span className="truncate">{item.title || 'New page'}</span>
                    </button>
                  </div>
                );
              })}
            </nav>

            {/* Compact Access / Locked Pill */}
            {isLocked ? (
              <Tooltip content="Page is locked. Click to unlock" side="bottom">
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
                  <span>Locked</span>
                </button>
              </Tooltip>
            ) : (
              <button
                ref={accessPillRef}
                type="button"
                data-testid="topbar-access-pill"
                aria-haspopup="dialog"
                aria-expanded={shareOpen}
                aria-controls={shareOpen ? sharePopoverId : undefined}
                title="Page access settings"
                onClick={() => {
                  shareAnchorRef.current = accessPillRef.current;
                  setShareOpen((v) => !v);
                }}
                className="ml-0.5 hidden sm:inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[12px] yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <AccessIcon size={11.5} />
                <span>{accessSummary.label}</span>
                <ChevronDown size={11} className="opacity-70" />
              </button>
            )}
          </div>
        ) : (
          <div className="truncate px-1 text-[13.5px] font-medium">{viewTitle}</div>
        )}
      </div>

      {/* Right Cluster: Local-Only badge, Offline/Syncing badge, Edited <relative>, Share, Copy link, Comments, Star, Unified Updates & History, ... */}
      <div
        className={`flex shrink-0 items-center gap-0.5 transition-opacity duration-300 ${
          isTyping ? 'opacity-15 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
        }`}
      >
        {isLocalOnlyMode && (
          <div
            data-testid="topbar-local-only-badge"
            className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px]"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <HardDrive size={12} className="shrink-0 opacity-75" aria-hidden="true" />
            <span className="hidden md:inline">Local-Only (Not Syncing)</span>
            <span className="md:hidden">Local</span>
            {onConnectServer && (
              <button
                type="button"
                data-testid="topbar-local-only-connect-btn"
                onClick={onConnectServer}
                className="ml-0.5 inline-flex h-5 items-center rounded-[5px] px-1.5 text-[11.5px] font-medium yesson-hover cursor-pointer transition-colors"
                style={{ color: 'var(--yesson-accent)' }}
              >
                Connect
              </button>
            )}
          </div>
        )}

        {offlineSyncState !== 'synced' && (
          <>
            <button
              ref={offlineBadgeRef}
              type="button"
              data-testid="topbar-offline-badge"
              data-sync-state={offlineSyncState}
              data-pending-edits={String(pendingOfflineEdits)}
              aria-haspopup="dialog"
              aria-expanded={offlinePopoverOpen}
              aria-controls={offlinePopoverOpen ? offlinePopoverId : undefined}
              title={
                offlineSyncState === 'offline'
                  ? 'Offline — page edits are saved locally and will sync on reconnect'
                  : 'Syncing offline changes…'
              }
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
                  <span>Offline</span>
                </>
              ) : (
                <>
                  <RefreshCw size={12} className="shrink-0 animate-spin" />
                  <span>Syncing…</span>
                </>
              )}
            </button>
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
                ariaLabel="Offline sync status"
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
                    {offlineSyncState === 'offline' ? 'Working offline' : 'Syncing local changes'}
                  </span>
                </div>
                <p
                  className="mt-1.5 text-[11.5px] leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {offlineSyncState === 'offline'
                    ? 'Page edits are saved locally in IndexedDB and merge conflict-free when you reconnect. Database views are read-only while offline.'
                    : 'Reconnecting and merging queued local edits automatically via Yjs CRDT.'}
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
                    {pinnedOfflineCount} pinned offline
                  </span>
                  {pendingOfflineEdits > 0 && (
                    <span className="font-medium" style={{ color: 'var(--yesson-status-warn-fg)' }}>
                      {pendingOfflineEdits} local {pendingOfflineEdits === 1 ? 'edit' : 'edits'}{' '}
                      queued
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
              <Tooltip content="Exit Suggesting mode" side="bottom">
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
                  <span>Suggesting</span>
                </button>
              </Tooltip>
            )}

            <span
              data-testid="topbar-edited-time"
              className="mr-1.5 hidden xl:inline-block whitespace-nowrap text-[12.5px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {formatRelativeEdited(activePageUpdatedAt)}
            </span>

            {/* Share button */}
            <button
              ref={shareTriggerRef}
              type="button"
              data-testid="topbar-share-btn"
              aria-haspopup="dialog"
              aria-expanded={shareOpen}
              aria-controls={shareOpen ? sharePopoverId : undefined}
              className="flex h-7 shrink-0 items-center rounded-[5px] px-1.5 sm:px-2 text-[13px] sm:text-[13.5px] font-normal yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text)' }}
              onClick={() => {
                shareAnchorRef.current = shareTriggerRef.current;
                setShareOpen((v) => !v);
              }}
            >
              Share
            </button>

            {shareOpen && Boolean(shareState) && (
              <Popover
                id={sharePopoverId}
                open={true}
                onOpenChange={setShareOpen}
                anchorRef={shareAnchorRef}
                side="bottom"
                align="end"
                sideOffset={6}
                ariaLabel="Share page"
                ariaModal={true}
                trapFocus={true}
                autoFocus={true}
                returnFocus={true}
                className="p-0"
              >
                {shareState && (
                  <ShareMenu
                    embedded
                    pageTitle={activePageTitle}
                    shareState={shareState}
                    canShare={permissionLevel === 'full_access'}
                    people={people}
                    groups={groups}
                    onInvite={(payload) => onShareInvite?.(payload)}
                    onUpdateEntryLevel={(st, sid, lvl) => onShareUpdateEntryLevel?.(st, sid, lvl)}
                    onRemoveEntry={(st, sid) => onShareRemoveEntry?.(st, sid)}
                    onUpdateGeneralAccess={(mode, lvl) => onShareUpdateGeneralAccess?.(mode, lvl)}
                    onToggleRestrictAccess={(restrict) => onShareToggleRestrictAccess?.(restrict)}
                    onCopyLink={onCopyLink}
                    securityPolicy={securityPolicy}
                    publishState={publishState}
                    onPublishUpdate={onPublishUpdate}
                    onUnpublish={onUnpublish}
                    onOpenPublicSlug={onOpenPublicSlug}
                  />
                )}
              </Popover>
            )}

            {/* Copy link */}
            {!isMobile && (
              <Tooltip content="Copy link" shortcut="Ctrl+L" asChild>
                <IconButton
                  data-testid="topbar-copy-link-btn"
                  aria-label="Copy link"
                  onClick={onCopyLink}
                >
                  <Link2 size={15} className="opacity-75" />
                </IconButton>
              </Tooltip>
            )}

            {/* Comments Sidebar button (clean, unobtrusive) */}
            {onToggleComments && (
              <Tooltip content="Comments" asChild>
                <IconButton
                  data-testid="topbar-comments-btn"
                  active={commentsOpen}
                  aria-label="Toggle comments sidebar"
                  onClick={onToggleComments}
                >
                  <span className="relative inline-flex items-center">
                    <MessageSquare size={15} className="opacity-75" />
                    {openCommentCount > 0 && (
                      <span
                        data-testid="topbar-comments-badge"
                        className="ml-0.5 rounded-full px-1 text-[9px] font-bold leading-tight"
                        style={{
                          backgroundColor: 'var(--yesson-status-warn-fg)',
                          color: 'var(--yesson-bg)',
                        }}
                      >
                        {openCommentCount}
                      </span>
                    )}
                  </span>
                </IconButton>
              </Tooltip>
            )}

            {/* Favorite star */}
            <Tooltip
              content={pageSettings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              asChild
            >
              <IconButton
                data-testid="page-favorite-toggle"
                aria-label={pageSettings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                onClick={() => onChangeSettings({ isFavorite: !pageSettings.isFavorite })}
              >
                <Star
                  size={15}
                  className={pageSettings.isFavorite ? undefined : 'opacity-70'}
                  style={
                    pageSettings.isFavorite
                      ? {
                          fill: 'var(--yesson-status-warn-dot)',
                          color: 'var(--yesson-status-warn-dot)',
                        }
                      : undefined
                  }
                />
              </IconButton>
            </Tooltip>

            {/* Page Analytics Popover (shown inline >= 640px; always reachable via PageMenu) */}
            {workspaceId && activePageId && (
              <div className="hidden sm:inline-flex items-center">
                <PageAnalyticsPopover
                  workspaceId={workspaceId}
                  pageId={activePageId}
                  actorId={currentUser?.id}
                  localViewCount={localPageViews}
                  localEditCount={localPageEdits}
                  lastEditedAt={activePageUpdatedAt}
                  {...(analyticsOpen !== undefined ? { open: analyticsOpen } : {})}
                  {...(onAnalyticsOpenChange ? { onOpenChange: onAnalyticsOpenChange } : {})}
                />
              </div>
            )}

            {/* Unified Updates & History button */}
            <Tooltip content="Updates & version history" asChild>
              <IconButton
                data-testid="topbar-updates-btn"
                active={updatesOpen}
                aria-label="Updates and version history"
                onClick={() => {
                  if (onOpenUnifiedHistoryUpdates) {
                    onOpenUnifiedHistoryUpdates();
                  } else {
                    onOpenHistory();
                  }
                }}
              >
                <Clock size={15} className="opacity-75" />
              </IconButton>
            </Tooltip>

            {/* Borderless Page Menu (...) */}
            <PageMenu
              settings={pageSettings}
              isLocked={isLocked}
              wordCount={docStats.words}
              charCount={docStats.chars}
              blockCount={docStats.blocks}
              lastEditedBy={currentUser?.name}
              lastEditedAt={activePageUpdatedAt}
              onChangeSettings={onChangeSettings}
              onToggleLock={onToggleLock}
              onCopyLink={onCopyLink}
              onCopyContents={onCopyPageContents}
              onDuplicate={onDuplicatePage}
              onMoveTo={onOpenMoveModal}
              onOpenHistory={onOpenHistory}
              onOpenUpdates={onToggleUpdates}
              onExportMarkdown={onExportMarkdown}
              onExportHtml={onExportHtml}
              onExportPdf={onExportPdf}
              pdfExportAvailable={pdfExportAvailable}
              pdfExportUnavailableReason={pdfExportUnavailableReason}
              onOpenBulkExport={onOpenBulkExport}
              onOpenImport={onOpenImport}
              onDeleteToTrash={onDeleteToTrash}
              suggestingMode={suggestingMode}
              onToggleSuggestingMode={onToggleSuggestingMode}
              canSuggest={permissionLevel !== 'can_view'}
              localGraphOpen={localGraphOpen}
              onToggleLocalGraph={onToggleLocalGraph}
              splitView={splitView}
              onToggleSplitView={onToggleSplitView}
              workspaceId={workspaceId}
              activePageId={activePageId}
              actorId={currentUser?.id}
              canManageConnections={canManageConnections}
              onOpenConnectionsSettings={onOpenConnectionsSettings}
              securityPolicy={securityPolicy}
              onDuplicateToWorkspace={onDuplicatePageToWorkspace}
              isVerified={isPageVerified}
              onOpenVerify={onOpenVerifyPage}
              onOpenAnalytics={
                workspaceId && activePageId ? () => onAnalyticsOpenChange?.(true) : undefined
              }
              isAvailableOffline={isAvailableOffline}
              includeSubpagesOffline={includeSubpagesOffline}
              subpageCount={activePageSubpageCount}
              onToggleAvailableOffline={onToggleAvailableOffline}
              onToggleIncludeSubpagesOffline={onToggleIncludeSubpagesOffline}
            />
          </>
        )}
      </div>
    </header>
  );
}
