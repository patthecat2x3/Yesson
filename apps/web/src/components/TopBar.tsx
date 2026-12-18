import {
  type BreadcrumbItem,
  computeTruncatedBreadcrumbs,
  IconButton,
  type ResolvedTheme,
} from '@yesson/ui';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Columns2,
  FileDiff,
  Menu,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Network,
  Share2,
  Shield,
  Star,
  Sun,
} from 'lucide-react';
import type { CollaboratorPresence } from '@yesson/editor';
import { useState } from 'react';
import {
  type ClientGeneralAccessMode,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  DEFAULT_WORKSPACE_GROUPS,
  type ResolvedPageShareState,
} from '../lib/sharing';
import {
  type ClientPermissionLevel,
  PERMISSION_LEVEL_LABELS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { PageSettingsState } from '../types/page';
import type { ShellPrimaryView } from '../types/workspace';
import { PageMenu } from './PageMenu';
import { PresenceAvatarStack } from './PresenceAvatarStack';
import { type ShareInvitePayload, ShareMenu } from './ShareMenu';

export interface TopBarProps {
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
  activePageTitle: string;
  pageSettings: PageSettingsState;
  isLocked: boolean;
  docStats: { words: number; chars: number; blocks: number };
  onChangeSettings: (patch: Partial<PageSettingsState>) => void;
  onToggleLock: () => void;
  onCopyLink: () => void;
  onDuplicatePage: () => void;
  onOpenMoveModal: () => void;
  onOpenHistory: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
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
  onChangeActorAndPermission?: (user: WorkspacePerson, level: ClientPermissionLevel) => void;
  suggestingMode?: boolean;
  onToggleSuggestingMode?: () => void;
  commentsOpen?: boolean;
  openCommentCount?: number;
  onToggleComments?: () => void;
  updatesOpen?: boolean;
  onToggleUpdates?: () => void;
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
}

export function TopBar({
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
  activePageTitle,
  pageSettings,
  isLocked,
  docStats,
  onChangeSettings,
  onToggleLock,
  onCopyLink,
  onDuplicatePage,
  onOpenMoveModal,
  onOpenHistory,
  onExportMarkdown,
  onExportHtml,
  onDeleteToTrash,
  resolvedTheme,
  onToggleTheme,
  splitView,
  onToggleSplitView,
  localGraphOpen = false,
  onToggleLocalGraph,
  collaborators = [],
  onJumpToCollaborator,
  currentUser,
  people = [],
  permissionLevel = 'full_access',
  onChangeActorAndPermission,
  suggestingMode = false,
  onToggleSuggestingMode,
  commentsOpen = false,
  openCommentCount = 0,
  onToggleComments,
  updatesOpen = false,
  onToggleUpdates,
  shareState,
  groups = DEFAULT_WORKSPACE_GROUPS,
  onShareInvite,
  onShareUpdateEntryLevel,
  onShareRemoveEntry,
  onShareUpdateGeneralAccess,
  onShareToggleRestrictAccess,
}: TopBarProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);

  const { head, overflow, tail } = computeTruncatedBreadcrumbs(breadcrumbs, 3);

  const viewTitle =
    activeView === 'home'
      ? 'Home'
      : activeView === 'inbox'
        ? 'Inbox'
        : activeView === 'graph'
          ? 'Graph View'
          : activePageTitle || 'Untitled';

  return (
    <header
      data-testid="workspace-topbar"
      className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-2 border-b px-3 text-xs select-none"
      style={{
        height: 'var(--yesson-topbar-height)',
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
      onClick={() => {
        setOverflowOpen(false);
        setShareOpen(false);
      }}
    >
      {/* Left: Sidebar Reveal + Back/Forward + Interactive Breadcrumbs */}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {sidebarCollapsed && (
          <IconButton
            data-testid="sidebar-open-btn"
            aria-label="Open sidebar"
            title="Open sidebar (Ctrl+\)"
            onMouseEnter={() => onHoverSidebarTrigger(true)}
            onClick={(e) => {
              e.stopPropagation();
              onExpandSidebar();
            }}
          >
            <Menu size={15} />
          </IconButton>
        )}

        <div className="flex items-center gap-0.5 mr-1">
          <IconButton
            data-testid="nav-back-btn"
            aria-label="Go back"
            title="Back (Ctrl+[)"
            disabled={!canGoBack}
            onClick={onGoBack}
          >
            <ArrowLeft size={14} />
          </IconButton>
          <IconButton
            data-testid="nav-forward-btn"
            aria-label="Go forward"
            title="Forward (Ctrl+])"
            disabled={!canGoForward}
            onClick={onGoForward}
          >
            <ArrowRight size={14} />
          </IconButton>
        </div>

        {activeView === 'page' ? (
          <nav
            aria-label="Breadcrumb"
            data-testid="topbar-breadcrumbs"
            className="flex min-w-0 items-center gap-0.5 text-[13px]"
          >
            {head.map((item, idx) => {
              const isLast = overflow.length === 0 && tail.length === 0 && idx === head.length - 1;
              return (
                <div key={item.id} className="flex min-w-0 items-center gap-0.5">
                  {idx > 0 && <span className="px-0.5 opacity-35">/</span>}
                  <button
                    type="button"
                    data-testid={`breadcrumb-item-${item.id}`}
                    className={`flex max-w-[160px] items-center gap-1 truncate rounded px-1.5 py-0.5 cursor-pointer hover:bg-neutral-500/10 ${
                      isLast ? 'font-medium' : 'opacity-75 hover:opacity-100'
                    }`}
                    onClick={() => onNavigateBreadcrumb(item.id)}
                  >
                    {item.icon && <span className="shrink-0 text-xs">{item.icon}</span>}
                    <span className="truncate">{item.title || 'Untitled'}</span>
                  </button>
                </div>
              );
            })}

            {overflow.length > 0 && (
              <div
                className="relative flex items-center gap-0.5"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="px-0.5 opacity-35">/</span>
                <button
                  type="button"
                  data-testid="breadcrumb-overflow-trigger"
                  title="Show hidden ancestor pages"
                  className="flex h-6 items-center justify-center rounded px-1.5 opacity-75 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
                  onClick={() => setOverflowOpen((v) => !v)}
                >
                  <MoreHorizontal size={14} />
                </button>
                {overflowOpen && (
                  <div
                    data-testid="breadcrumb-overflow-menu"
                    className="absolute left-2 top-7 z-50 w-56 rounded-lg border p-1 text-xs"
                    style={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      borderColor: 'var(--yesson-border)',
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                  >
                    {overflow.map((seg) => (
                      <button
                        key={seg.id}
                        type="button"
                        data-testid={`breadcrumb-overflow-item-${seg.id}`}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                        onClick={() => {
                          onNavigateBreadcrumb(seg.id);
                          setOverflowOpen(false);
                        }}
                      >
                        {seg.icon && <span className="shrink-0">{seg.icon}</span>}
                        <span className="truncate">{seg.title || 'Untitled'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tail.map((item, idx) => {
              const isLast = idx === tail.length - 1;
              return (
                <div key={item.id} className="flex min-w-0 items-center gap-0.5">
                  <span className="px-0.5 opacity-35">/</span>
                  <button
                    type="button"
                    data-testid={`breadcrumb-item-${item.id}`}
                    className={`flex max-w-[180px] items-center gap-1 truncate rounded px-1.5 py-0.5 cursor-pointer hover:bg-neutral-500/10 ${
                      isLast ? 'font-medium' : 'opacity-75 hover:opacity-100'
                    }`}
                    onClick={() => onNavigateBreadcrumb(item.id)}
                  >
                    {item.icon && <span className="shrink-0 text-xs">{item.icon}</span>}
                    <span className="truncate">{item.title || 'Untitled'}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        ) : (
          <div className="text-[13px] font-medium truncate px-1">{viewTitle}</div>
        )}
      </div>

      {/* Right: Viewing now avatars, Share stub, Updates, Favorite, Split View, Theme toggle, Page Menu (...) */}
      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {activeView === 'page' && (
          <>
            {collaborators.length > 0 && onJumpToCollaborator && (
              <PresenceAvatarStack
                collaborators={collaborators}
                onJumpToCollaborator={onJumpToCollaborator}
              />
            )}

            {/* Active User / Permission Level Switcher */}
            {currentUser && onChangeActorAndPermission && (
              <div className="relative">
                <button
                  type="button"
                  data-testid="permission-role-switcher"
                  title="Switch active collaborator & permission level"
                  onClick={() => setRoleMenuOpen((v) => !v)}
                  className="flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium hover:bg-neutral-500/10 cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <Shield size={11} className="opacity-70" />
                  <span>{currentUser.avatar}</span>
                  <span className="max-w-[84px] truncate">{currentUser.name.split(' ')[0]}</span>
                  <span className="opacity-60">· {PERMISSION_LEVEL_LABELS[permissionLevel]}</span>
                </button>
                {roleMenuOpen && (
                  <div
                    data-testid="permission-role-menu"
                    className="absolute right-0 top-8 z-50 w-64 rounded-xl border p-2 text-xs space-y-1 shadow-xl"
                    style={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      borderColor: 'var(--yesson-border)',
                    }}
                  >
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide opacity-60">
                      Active Collaborator &amp; Role
                    </div>
                    {(
                      [
                        {
                          id: 'preset-full',
                          user: people[0] ?? currentUser,
                          level: 'full_access' as ClientPermissionLevel,
                          label: `${(people[0] ?? currentUser).name} (Full access)`,
                        },
                        {
                          id: 'preset-edit',
                          user: people[2] ?? currentUser,
                          level: 'can_edit' as ClientPermissionLevel,
                          label: `${(people[2] ?? currentUser).name} (Can edit)`,
                        },
                        {
                          id: 'preset-comment',
                          user: people[1] ?? currentUser,
                          level: 'can_comment' as ClientPermissionLevel,
                          label: `${(people[1] ?? currentUser).name} (Can comment)`,
                        },
                        {
                          id: 'preset-view',
                          user: {
                            id: 'person-guest',
                            name: 'Guest Viewer',
                            handle: 'guest',
                            avatar: '👀',
                          },
                          level: 'can_view' as ClientPermissionLevel,
                          label: 'Guest Viewer (Can view)',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`role-option-${opt.level}`}
                        onClick={() => {
                          onChangeActorAndPermission(opt.user, opt.level);
                          setRoleMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer ${
                          permissionLevel === opt.level && currentUser.id === opt.user.id
                            ? 'bg-blue-500/15 font-semibold text-blue-600 dark:text-blue-400'
                            : ''
                        }`}
                      >
                        <span className="truncate">
                          {opt.user.avatar} {opt.label}
                        </span>
                        {permissionLevel === opt.level && currentUser.id === opt.user.id && (
                          <Check size={12} />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Suggesting Mode (Track Changes) toggle */}
            {onToggleSuggestingMode && permissionLevel !== 'can_view' && (
              <button
                type="button"
                data-testid="topbar-suggesting-toggle"
                aria-pressed={suggestingMode}
                title={suggestingMode ? 'Exit Suggesting mode' : 'Turn on Suggesting mode'}
                onClick={onToggleSuggestingMode}
                className={`flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium cursor-pointer ${
                  suggestingMode
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'hover:bg-neutral-500/10'
                }`}
              >
                <FileDiff size={13} />
                <span>{suggestingMode ? 'Suggesting' : 'Suggest'}</span>
              </button>
            )}

            {/* Comments Sidebar button */}
            {onToggleComments && (
              <IconButton
                data-testid="topbar-comments-btn"
                active={commentsOpen}
                title="Open / Resolved Comments"
                aria-label="Toggle comments sidebar"
                onClick={onToggleComments}
              >
                <span className="relative inline-flex items-center">
                  <MessageSquare size={15} />
                  {openCommentCount > 0 && (
                    <span
                      data-testid="topbar-comments-badge"
                      className="ml-0.5 rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white leading-tight"
                    >
                      {openCommentCount}
                    </span>
                  )}
                </span>
              </IconButton>
            )}

            {/* Updates Feed & Follow drawer button */}
            {onToggleUpdates && (
              <IconButton
                data-testid="topbar-activity-btn"
                active={updatesOpen}
                title="Page Updates & Follow"
                aria-label="Open page updates drawer"
                onClick={onToggleUpdates}
              >
                <Activity size={15} />
              </IconButton>
            )}

            {/* Share Menu (SDD-04 §2.3) */}
            <div className="relative">
              <button
                type="button"
                data-testid="topbar-share-btn"
                className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium hover:bg-neutral-500/10 cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  setShareOpen((v) => !v);
                }}
              >
                <Share2 size={13} className="opacity-70" />
                Share
              </button>
              {shareOpen && shareState && (
                <ShareMenu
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
                />
              )}
            </div>

            {/* Updates / History button */}
            <IconButton
              data-testid="topbar-updates-btn"
              title="Page updates & history"
              aria-label="Page updates and history"
              onClick={onOpenHistory}
            >
              <Clock size={15} />
            </IconButton>

            {/* Favorite star */}
            <IconButton
              data-testid="page-favorite-toggle"
              title={pageSettings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              aria-label={pageSettings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              onClick={() => onChangeSettings({ isFavorite: !pageSettings.isFavorite })}
            >
              <Star
                size={15}
                className={pageSettings.isFavorite ? 'fill-amber-400 text-amber-400' : 'opacity-70'}
              />
            </IconButton>

            {/* Local Graph drawer toggle [INTENTIONAL EXTRA] */}
            {onToggleLocalGraph && (
              <IconButton
                data-testid="topbar-local-graph-btn"
                active={localGraphOpen}
                title={localGraphOpen ? 'Close Local Graph' : 'Open Local Graph (Extra)'}
                aria-label="Toggle Local Graph"
                onClick={onToggleLocalGraph}
              >
                <Network size={15} />
              </IconButton>
            )}

            {/* Split View toggle (preserves MS-01 synced block E2E) */}
            <IconButton
              data-testid="toggle-split-view"
              active={splitView}
              title={splitView ? 'Exit Split View' : 'Split View'}
              aria-label={splitView ? 'Exit Split View' : 'Split View'}
              onClick={onToggleSplitView}
            >
              <Columns2 size={15} />
            </IconButton>
          </>
        )}

        {/* Quick Theme Toggle (Ctrl+Shift+L) */}
        <IconButton
          data-testid="theme-toggle"
          title="Toggle theme (Ctrl+Shift+L)"
          aria-label="Toggle theme"
          onClick={onToggleTheme}
        >
          {resolvedTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </IconButton>

        {/* Page Menu (...) */}
        {activeView === 'page' && (
          <PageMenu
            settings={pageSettings}
            isLocked={isLocked}
            wordCount={docStats.words}
            charCount={docStats.chars}
            blockCount={docStats.blocks}
            onChangeSettings={onChangeSettings}
            onToggleLock={onToggleLock}
            onCopyLink={onCopyLink}
            onDuplicate={onDuplicatePage}
            onMoveTo={onOpenMoveModal}
            onOpenHistory={onOpenHistory}
            onExportMarkdown={onExportMarkdown}
            onExportHtml={onExportHtml}
            onDeleteToTrash={onDeleteToTrash}
            localGraphOpen={localGraphOpen}
            onToggleLocalGraph={onToggleLocalGraph}
          />
        )}
      </div>
    </header>
  );
}
