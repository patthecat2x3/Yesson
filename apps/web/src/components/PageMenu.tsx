import type { BacklinksDisplayMode, EffectiveSecurityPolicy } from '@yesson/contracts';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  IconButton,
  Popover,
  Switch,
  Tooltip,
} from '@yesson/ui';
import {
  Activity,
  BadgeCheck,
  BarChart2,
  ClipboardCopy,
  CloudDownload,
  Columns2,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  FileDiff,
  FileText,
  FolderInput,
  History,
  Link2,
  Lock,
  MoreHorizontal,
  Network,
  Palette,
  Plug,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { InlineCommentsDisplayMode, PageFont, PageSettingsState } from '../types/page';
import { formatPdfDegradedTooltip } from '../lib/hosting';
import { PageConnectionsMenu } from './PageConnectionsMenu';

export interface PageMenuProps {
  settings: PageSettingsState;
  isLocked: boolean;
  wordCount: number;
  charCount: number;
  blockCount: number;
  lastEditedBy?: string | undefined;
  lastEditedAt?: string | undefined;
  onChangeSettings: (patch: Partial<PageSettingsState>) => void;
  onToggleLock: () => void;
  onCopyLink: () => void;
  onCopyContents?: (() => void) | undefined;
  onDuplicate: () => void;
  onMoveTo: () => void;
  onOpenHistory: () => void;
  onOpenUpdates?: (() => void) | undefined;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportPdf?: (() => void) | undefined;
  pdfExportAvailable?: boolean | undefined;
  pdfExportUnavailableReason?: string | null | undefined;
  onOpenBulkExport?: (() => void) | undefined;
  onOpenImport?: (() => void) | undefined;
  onDeleteToTrash: () => void;
  suggestingMode?: boolean | undefined;
  onToggleSuggestingMode?: (() => void) | undefined;
  canSuggest?: boolean | undefined;
  localGraphOpen?: boolean | undefined;
  onToggleLocalGraph?: (() => void) | undefined;
  splitView?: boolean | undefined;
  onToggleSplitView?: (() => void) | undefined;
  workspaceId?: string | undefined;
  activePageId?: string | undefined;
  actorId?: string | undefined;
  canManageConnections?: boolean | undefined;
  isLocalOnlyMode?: boolean | undefined;
  onOpenConnectionsSettings?: (() => void) | undefined;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
  onDuplicateToWorkspace?: (() => void) | undefined;
  isVerified?: boolean | undefined;
  onOpenVerify?: (() => void) | undefined;
  onOpenAnalytics?: (() => void) | undefined;
  isAvailableOffline?: boolean | undefined;
  includeSubpagesOffline?: boolean | undefined;
  subpageCount?: number | undefined;
  onToggleAvailableOffline?: (() => void) | undefined;
  onToggleIncludeSubpagesOffline?: (() => void) | undefined;
}

const BACKLINKS_MODE_OPTIONS: ReadonlyArray<{ id: BacklinksDisplayMode; label: string }> = [
  { id: 'expanded', label: 'Expanded' },
  { id: 'popover', label: 'Popover' },
  { id: 'off', label: 'Off' },
];

const INLINE_COMMENTS_OPTIONS: ReadonlyArray<{ id: InlineCommentsDisplayMode; label: string }> = [
  { id: 'expanded', label: 'Expanded' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'off', label: 'Off' },
];

const FONT_OPTIONS: ReadonlyArray<{ id: PageFont; label: string; sampleClass: string }> = [
  { id: 'default', label: 'Default', sampleClass: 'font-sans' },
  { id: 'serif', label: 'Serif', sampleClass: 'font-serif' },
  { id: 'mono', label: 'Mono', sampleClass: 'font-mono' },
];

function formatEditedFooter(iso?: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function PageMenu({
  settings,
  isLocked,
  wordCount,
  charCount,
  lastEditedBy,
  lastEditedAt,
  onChangeSettings,
  onToggleLock,
  onCopyLink,
  onCopyContents,
  onDuplicate,
  onMoveTo,
  onOpenHistory,
  onOpenUpdates,
  onExportMarkdown,
  onExportHtml,
  onExportPdf,
  pdfExportAvailable = true,
  pdfExportUnavailableReason = null,
  onOpenBulkExport,
  onOpenImport,
  onDeleteToTrash,
  suggestingMode = false,
  onToggleSuggestingMode,
  canSuggest = true,
  localGraphOpen = false,
  onToggleLocalGraph,
  splitView = false,
  onToggleSplitView,
  workspaceId,
  activePageId,
  actorId,
  canManageConnections = true,
  isLocalOnlyMode = false,
  onOpenConnectionsSettings,
  securityPolicy,
  onDuplicateToWorkspace,
  isVerified = false,
  onOpenVerify,
  onOpenAnalytics,
  isAvailableOffline = false,
  includeSubpagesOffline = false,
  subpageCount = 0,
  onToggleAvailableOffline,
  onToggleIncludeSubpagesOffline,
}: PageMenuProps) {
  const exportDisabled = Boolean(securityPolicy?.disable_export);
  const pdfDegraded = !exportDisabled && !pdfExportAvailable;
  const pdfDisabled = exportDisabled || !pdfExportAvailable;
  const pdfTooltip = exportDisabled
    ? 'Export is disabled by security policy'
    : !pdfExportAvailable
      ? formatPdfDegradedTooltip(pdfExportUnavailableReason)
      : undefined;
  const crossWorkspaceDuplicateDisabled = Boolean(
    securityPolicy?.disable_duplicate_to_other_workspaces,
  );
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const closeMenu = () => {
    setOpen(false);
    setAppearanceOpen(false);
    setMoreOpen(false);
    setConnectionsOpen(false);
    setQuery('');
  };

  const normalizedQuery = query.trim().toLowerCase();

  const matches = useMemo(() => {
    return (label: string, keywords = '') => {
      if (!normalizedQuery) return true;
      return `${label} ${keywords}`.toLowerCase().includes(normalizedQuery);
    };
  }, [normalizedQuery]);

  const inlineMode: InlineCommentsDisplayMode = settings.inlineCommentsMode ?? 'expanded';

  return (
    <>
      <Tooltip content="Page actions" disabled={open} asChild>
        <IconButton
          ref={triggerRef}
          data-testid="page-menu-trigger"
          aria-label="Page actions"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          active={open}
          onClick={() => {
            setOpen((v) => {
              if (v) {
                setAppearanceOpen(false);
                setMoreOpen(false);
                setConnectionsOpen(false);
                setQuery('');
              }
              return !v;
            });
          }}
        >
          <MoreHorizontal size={16} />
        </IconButton>
      </Tooltip>

      {open && (
        <Popover
          id={menuId}
          open={true}
          onOpenChange={(next) => {
            if (!next) closeMenu();
            else setOpen(true);
          }}
          anchorRef={triggerRef}
          side="bottom"
          align="end"
          sideOffset={6}
          autoFocus={true}
          returnFocus={true}
          data-testid="page-menu-popover"
          ariaLabel="Page menu"
          className="w-[264px] overflow-y-auto p-1.5"
        >
          {/* Top Search Actions Input */}
          <div className="px-1 pb-1.5 pt-0.5">
            <div
              className="yesson-input-shell flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
              style={{
                borderColor: 'var(--yesson-border-strong, var(--yesson-border))',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <Search size={12.5} className="shrink-0 opacity-60" aria-hidden="true" />
              <input
                type="text"
                aria-label="Search page actions"
                data-testid="page-menu-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search actions..."
                className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:opacity-55"
              />
            </div>
          </div>

          {/* Core Actions */}
          <div className="space-y-0.5">
            {matches('Copy link', 'url share') && (
              <DropdownMenuItem
                data-testid="page-action-copy-link"
                icon={<Link2 size={14} />}
                onClick={() => {
                  onCopyLink();
                  closeMenu();
                }}
              >
                Copy link
              </DropdownMenuItem>
            )}
            {onCopyContents && matches('Copy page contents', 'markdown clipboard') && (
              <DropdownMenuItem
                data-testid="page-action-copy-contents"
                icon={<ClipboardCopy size={14} />}
                onClick={() => {
                  onCopyContents();
                  closeMenu();
                }}
              >
                Copy page contents
              </DropdownMenuItem>
            )}
            {matches('Duplicate', 'clone copy') && (
              <DropdownMenuItem
                data-testid="page-action-duplicate"
                icon={<Copy size={14} />}
                shortcut="Ctrl+D"
                onClick={() => {
                  onDuplicate();
                  closeMenu();
                }}
              >
                Duplicate
              </DropdownMenuItem>
            )}
            {onDuplicateToWorkspace &&
              matches('Duplicate to another workspace', 'copy cross workspace') && (
                <DropdownMenuItem
                  data-testid="page-action-duplicate-other-workspace"
                  icon={<Copy size={14} />}
                  disabled={crossWorkspaceDuplicateDisabled}
                  title={
                    crossWorkspaceDuplicateDisabled
                      ? 'Duplicating to other workspaces is disabled by security policy'
                      : undefined
                  }
                  onClick={() => {
                    if (crossWorkspaceDuplicateDisabled) return;
                    onDuplicateToWorkspace();
                    closeMenu();
                  }}
                >
                  Duplicate to another workspace
                </DropdownMenuItem>
              )}
            {matches('Move to', 'parent folder teamspace') && (
              <DropdownMenuItem
                data-testid="page-action-move"
                icon={<FolderInput size={14} />}
                shortcut="Ctrl+Shift+P"
                onClick={() => {
                  onMoveTo();
                  closeMenu();
                }}
              >
                Move to
              </DropdownMenuItem>
            )}
          </div>

          <DropdownMenuSeparator />

          {/* History & Updates */}
          <div className="space-y-0.5">
            {matches('Version history', 'snapshots restore diff') && (
              <DropdownMenuItem
                data-testid="page-action-history"
                icon={<History size={14} />}
                onClick={() => {
                  onOpenHistory();
                  closeMenu();
                }}
              >
                Version history
              </DropdownMenuItem>
            )}
            {onOpenUpdates && matches('Updates & analytics', 'activity feed follow') && (
              <DropdownMenuItem
                data-testid="page-action-updates"
                icon={<Activity size={14} />}
                onClick={() => {
                  onOpenUpdates();
                  closeMenu();
                }}
              >
                Updates &amp; analytics
              </DropdownMenuItem>
            )}
          </div>

          <DropdownMenuSeparator />

          {/* Appearance & layout > flyout + Suggest edits + Lock page */}
          <div className="space-y-0.5">
            {!normalizedQuery ? (
              <DropdownMenuSub
                label="Appearance & layout"
                icon={<Palette size={14} />}
                data-testid="page-menu-appearance-trigger"
                contentTestId="page-menu-appearance-submenu"
                contentClassName="w-[260px] p-2 space-y-2.5"
                open={appearanceOpen}
                onOpenChange={(next) => {
                  setAppearanceOpen(next);
                  if (next) setMoreOpen(false);
                }}
              >
                {/* 3-Card Ag Font Selector */}
                <div>
                  <div
                    className="mb-1.5 px-1 text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    Font
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {FONT_OPTIONS.map((opt) => {
                      const active = settings.font === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`page-font-${opt.id}`}
                          disabled={isLocked}
                          className={`flex flex-col items-center rounded-[7px] border py-2 transition-colors cursor-pointer disabled:opacity-45 ${
                            active ? '' : 'yesson-hover'
                          }`}
                          style={{
                            borderColor: active ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                            backgroundColor: active
                              ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
                              : undefined,
                            color: active ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                          }}
                          onClick={() => onChangeSettings({ font: opt.id })}
                        >
                          <span
                            className={`text-[18px] leading-tight font-semibold ${opt.sampleClass}`}
                          >
                            Ag
                          </span>
                          <span className="mt-0.5 text-[11px]">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <DropdownMenuSeparator />

                {/* Switches */}
                <div className="space-y-1">
                  <div
                    className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-[13px] yesson-hover cursor-pointer"
                    onClick={() =>
                      !isLocked && onChangeSettings({ smallText: !settings.smallText })
                    }
                  >
                    <span>Small text</span>
                    <Switch
                      data-testid="page-toggle-small-text"
                      checked={settings.smallText}
                      disabled={isLocked}
                      ariaLabel="Small text"
                      onCheckedChange={(checked) => onChangeSettings({ smallText: checked })}
                    />
                  </div>

                  <div
                    className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-[13px] yesson-hover cursor-pointer"
                    onClick={() =>
                      !isLocked && onChangeSettings({ fullWidth: !settings.fullWidth })
                    }
                  >
                    <span>Full width</span>
                    <Switch
                      data-testid="page-toggle-full-width"
                      checked={settings.fullWidth}
                      disabled={isLocked}
                      ariaLabel="Full width"
                      onCheckedChange={(checked) => onChangeSettings({ fullWidth: checked })}
                    />
                  </div>

                  <div
                    className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-[13px] yesson-hover cursor-pointer"
                    onClick={() =>
                      !isLocked &&
                      onChangeSettings({ showTableOfContents: !settings.showTableOfContents })
                    }
                  >
                    <span>Table of contents</span>
                    <Switch
                      data-testid="page-toggle-toc"
                      checked={Boolean(settings.showTableOfContents)}
                      disabled={isLocked}
                      ariaLabel="Table of contents"
                      onCheckedChange={(checked) =>
                        onChangeSettings({ showTableOfContents: checked })
                      }
                    />
                  </div>

                  <div
                    className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-[13px] yesson-hover cursor-pointer"
                    onClick={() =>
                      !isLocked &&
                      onChangeSettings({ showPageDiscussions: !settings.showPageDiscussions })
                    }
                  >
                    <span>Page discussions</span>
                    <Switch
                      data-testid="page-toggle-discussions"
                      checked={Boolean(settings.showPageDiscussions)}
                      disabled={isLocked}
                      ariaLabel="Page discussions"
                      onCheckedChange={(checked) =>
                        onChangeSettings({ showPageDiscussions: checked })
                      }
                    />
                  </div>
                </div>

                <DropdownMenuSeparator />

                {/* Inline comments mode */}
                <div className="space-y-1 px-1">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    Inline comments
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {INLINE_COMMENTS_OPTIONS.map((opt) => {
                      const active = inlineMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`page-inline-comments-${opt.id}`}
                          className="rounded-[5px] border py-1 text-[11px] font-medium cursor-pointer yesson-hover"
                          style={{
                            borderColor: active ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                            backgroundColor: active
                              ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
                              : undefined,
                            color: active ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                          }}
                          onClick={() => onChangeSettings({ inlineCommentsMode: opt.id })}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Backlinks mode */}
                <div className="space-y-1 px-1">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    Backlinks
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {BACKLINKS_MODE_OPTIONS.map((opt) => {
                      const active = (settings.backlinksMode ?? 'popover') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`page-backlinks-mode-${opt.id}`}
                          className="rounded-[5px] border py-1 text-[11px] font-medium cursor-pointer yesson-hover"
                          style={{
                            borderColor: active ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                            backgroundColor: active
                              ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
                              : undefined,
                            color: active ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                          }}
                          onClick={() => onChangeSettings({ backlinksMode: opt.id })}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </DropdownMenuSub>
            ) : (
              <>
                {FONT_OPTIONS.filter((opt) => matches(`Font ${opt.label}`, 'style typeface')).map(
                  (opt) => (
                    <DropdownMenuItem
                      key={opt.id}
                      data-testid={`page-font-${opt.id}`}
                      active={settings.font === opt.id}
                      disabled={isLocked}
                      onClick={() => onChangeSettings({ font: opt.id })}
                    >
                      Font: {opt.label}
                    </DropdownMenuItem>
                  ),
                )}
                {matches('Small text', 'font size') && (
                  <DropdownMenuItem
                    data-testid="page-toggle-small-text"
                    active={settings.smallText}
                    disabled={isLocked}
                    onClick={() => onChangeSettings({ smallText: !settings.smallText })}
                  >
                    Small text ({settings.smallText ? 'On' : 'Off'})
                  </DropdownMenuItem>
                )}
                {matches('Full width', 'wide layout') && (
                  <DropdownMenuItem
                    data-testid="page-toggle-full-width"
                    active={settings.fullWidth}
                    disabled={isLocked}
                    onClick={() => onChangeSettings({ fullWidth: !settings.fullWidth })}
                  >
                    Full width ({settings.fullWidth ? 'On' : 'Off'})
                  </DropdownMenuItem>
                )}
                {BACKLINKS_MODE_OPTIONS.filter((opt) =>
                  matches(`Backlinks ${opt.label}`, 'customize'),
                ).map((opt) => (
                  <DropdownMenuItem
                    key={opt.id}
                    data-testid={`page-backlinks-mode-${opt.id}`}
                    active={(settings.backlinksMode ?? 'popover') === opt.id}
                    onClick={() => onChangeSettings({ backlinksMode: opt.id })}
                  >
                    Backlinks: {opt.label}
                  </DropdownMenuItem>
                ))}
              </>
            )}

            {onToggleSuggestingMode &&
              canSuggest &&
              matches('Suggest edits', 'track changes review') && (
                <div
                  role="menuitem"
                  tabIndex={0}
                  data-testid="page-action-suggest-edits"
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer select-none"
                  style={{
                    color: suggestingMode ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                    backgroundColor: suggestingMode
                      ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
                      : undefined,
                  }}
                  onClick={() => {
                    onToggleSuggestingMode();
                    closeMenu();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onToggleSuggestingMode();
                      closeMenu();
                    }
                  }}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">
                    <FileDiff size={14} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">Suggest edits</span>
                  <Switch
                    checked={suggestingMode}
                    ariaLabel="Suggest edits"
                    onCheckedChange={() => {
                      onToggleSuggestingMode();
                      closeMenu();
                    }}
                  />
                </div>
              )}

            {matches('Lock page', 'readonly protect') && (
              <div
                role="menuitem"
                tabIndex={0}
                data-testid="page-toggle-lock"
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer select-none"
                style={{ color: 'var(--yesson-text)' }}
                onClick={() => {
                  onToggleLock();
                  closeMenu();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleLock();
                    closeMenu();
                  }
                }}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">
                  {isLocked ? <Lock size={14} /> : <Unlock size={14} />}
                </span>
                <span className="min-w-0 flex-1 truncate">Lock page</span>
                <Switch
                  checked={isLocked}
                  ariaLabel="Lock page"
                  onCheckedChange={() => {
                    onToggleLock();
                    closeMenu();
                  }}
                />
              </div>
            )}

            {onToggleAvailableOffline &&
              matches('Available offline', 'offline download sync pin subpages cache') && (
                <>
                  <div
                    role="menuitem"
                    tabIndex={0}
                    data-testid="page-toggle-available-offline"
                    data-offline-pinned={isAvailableOffline ? 'true' : 'false'}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer select-none"
                    style={{
                      color: isAvailableOffline ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                    }}
                    onClick={() => onToggleAvailableOffline()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggleAvailableOffline();
                      }
                    }}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">
                      <CloudDownload size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">Available offline</span>
                    <span onClick={(e) => e.stopPropagation()}>
                      <Switch
                        checked={isAvailableOffline}
                        ariaLabel="Available offline"
                        onCheckedChange={() => onToggleAvailableOffline()}
                      />
                    </span>
                  </div>

                  {isAvailableOffline && onToggleIncludeSubpagesOffline && (
                    <div
                      role="menuitem"
                      tabIndex={0}
                      data-testid="page-toggle-offline-subpages"
                      data-include-subpages={includeSubpagesOffline ? 'true' : 'false'}
                      className="ml-4 flex items-center gap-2 rounded-[6px] px-2.5 py-1 text-left text-[12px] transition-colors yesson-hover cursor-pointer select-none"
                      style={{ color: 'var(--yesson-text-muted)' }}
                      onClick={() => onToggleIncludeSubpagesOffline()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleIncludeSubpagesOffline();
                        }
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        Include sub-pages{subpageCount > 0 ? ` (${subpageCount})` : ''}
                      </span>
                      <span onClick={(e) => e.stopPropagation()}>
                        <Switch
                          checked={includeSubpagesOffline}
                          ariaLabel="Include sub-pages offline"
                          onCheckedChange={() => onToggleIncludeSubpagesOffline()}
                        />
                      </span>
                    </div>
                  )}
                </>
              )}
          </div>

          <DropdownMenuSeparator />

          {/* Connections + Move to Trash + More > */}
          <div className="space-y-0.5">
            {workspaceId && activePageId && !normalizedQuery && (
              <DropdownMenuSub
                label="Connections"
                icon={<Plug size={14} />}
                data-testid="page-menu-connections-trigger"
                contentTestId="page-menu-connections-submenu"
                contentClassName="w-[256px] p-1"
                open={connectionsOpen}
                onOpenChange={(next) => {
                  setConnectionsOpen(next);
                  if (next) {
                    setAppearanceOpen(false);
                    setMoreOpen(false);
                  }
                }}
              >
                <PageConnectionsMenu
                  workspaceId={workspaceId}
                  pageId={activePageId}
                  actorId={actorId}
                  canManage={canManageConnections}
                  isLocalOnlyMode={isLocalOnlyMode}
                  onOpenManageSettings={onOpenConnectionsSettings}
                  onCloseMenu={closeMenu}
                />
              </DropdownMenuSub>
            )}
            {workspaceId &&
              activePageId &&
              normalizedQuery &&
              matches('Add connections', 'integrations api bot oauth') && (
                <DropdownMenuItem
                  data-testid="page-action-connections"
                  icon={<Plug size={14} />}
                  onClick={() => {
                    onOpenConnectionsSettings?.();
                    closeMenu();
                  }}
                >
                  Add connections
                </DropdownMenuItem>
              )}
            {onOpenVerify &&
              matches(
                isVerified ? 'Manage verification' : 'Verify page',
                'wiki verified badge',
              ) && (
                <DropdownMenuItem
                  data-testid="page-action-verify"
                  icon={
                    <BadgeCheck
                      size={14}
                      style={isVerified ? { color: 'var(--yesson-status-ok-fg)' } : undefined}
                    />
                  }
                  onClick={() => {
                    onOpenVerify();
                    closeMenu();
                  }}
                >
                  {isVerified ? 'Manage verification' : 'Verify page'}
                </DropdownMenuItem>
              )}
            {onOpenAnalytics && matches('Page analytics', 'views stats unique viewers edits') && (
              <DropdownMenuItem
                data-testid="page-action-analytics"
                icon={<BarChart2 size={14} />}
                onClick={() => {
                  onOpenAnalytics();
                  closeMenu();
                }}
              >
                Page analytics
              </DropdownMenuItem>
            )}
            {matches('Move to Trash', 'delete remove') && (
              <DropdownMenuItem
                data-testid="page-action-delete"
                icon={<Trash2 size={14} />}
                destructive
                onClick={() => {
                  onDeleteToTrash();
                  closeMenu();
                }}
              >
                Move to Trash
              </DropdownMenuItem>
            )}

            {!normalizedQuery ? (
              <DropdownMenuSub
                label="More"
                icon={<MoreHorizontal size={14} />}
                data-testid="page-menu-more-trigger"
                contentTestId="page-menu-more-submenu"
                contentClassName="w-[224px] p-1"
                open={moreOpen}
                onOpenChange={(next) => {
                  setMoreOpen(next);
                  if (next) {
                    setAppearanceOpen(false);
                    setConnectionsOpen(false);
                  }
                }}
              >
                <DropdownMenuItem
                  data-testid="page-action-export-md"
                  icon={<Download size={14} />}
                  disabled={exportDisabled}
                  title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                  onClick={() => {
                    if (exportDisabled) return;
                    onExportMarkdown();
                    closeMenu();
                  }}
                >
                  Export Markdown
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="page-action-export-html"
                  icon={<FileCode2 size={14} />}
                  disabled={exportDisabled}
                  title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                  onClick={() => {
                    if (exportDisabled) return;
                    onExportHtml();
                    closeMenu();
                  }}
                >
                  Export HTML
                </DropdownMenuItem>
                {onExportPdf &&
                  (() => {
                    const pdfItem = (
                      <DropdownMenuItem
                        data-testid="page-action-export-pdf"
                        data-pdf-degraded={pdfDegraded ? 'true' : 'false'}
                        icon={<FileText size={14} />}
                        disabled={pdfDisabled}
                        title={pdfTooltip}
                        shortcut={pdfDegraded ? 'Unavailable' : undefined}
                        onClick={() => {
                          if (pdfDisabled) return;
                          onExportPdf();
                          closeMenu();
                        }}
                      >
                        Export PDF
                      </DropdownMenuItem>
                    );
                    return pdfDegraded && pdfTooltip ? (
                      <Tooltip content={pdfTooltip} side="left" delayMs={150}>
                        <div className="w-full">{pdfItem}</div>
                      </Tooltip>
                    ) : (
                      pdfItem
                    );
                  })()}
                {onOpenBulkExport && (
                  <DropdownMenuItem
                    data-testid="page-action-export-bulk"
                    icon={<FileArchive size={14} />}
                    disabled={exportDisabled}
                    title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                    onClick={() => {
                      if (exportDisabled) return;
                      onOpenBulkExport();
                      closeMenu();
                    }}
                  >
                    Export… (Subtree / ZIP)
                  </DropdownMenuItem>
                )}
                {onOpenImport && (
                  <DropdownMenuItem
                    data-testid="page-action-import"
                    icon={<Upload size={14} />}
                    onClick={() => {
                      onOpenImport();
                      closeMenu();
                    }}
                  >
                    Import
                  </DropdownMenuItem>
                )}
                {(onToggleLocalGraph || onToggleSplitView) && <DropdownMenuSeparator />}
                {onToggleLocalGraph && (
                  <DropdownMenuItem
                    data-testid="page-action-local-graph"
                    icon={<Network size={14} />}
                    active={localGraphOpen}
                    onClick={() => {
                      onToggleLocalGraph();
                      closeMenu();
                    }}
                  >
                    {localGraphOpen ? 'Close Local Graph' : 'Local Graph'}
                  </DropdownMenuItem>
                )}
                {onToggleSplitView && (
                  <DropdownMenuItem
                    data-testid="page-action-split-view"
                    icon={<Columns2 size={14} />}
                    active={splitView}
                    onClick={() => {
                      onToggleSplitView();
                      closeMenu();
                    }}
                  >
                    {splitView ? 'Close Split View' : 'Open Split View'}
                  </DropdownMenuItem>
                )}
              </DropdownMenuSub>
            ) : (
              <>
                {matches('Export Markdown', 'download md') && (
                  <DropdownMenuItem
                    data-testid="page-action-export-md"
                    icon={<Download size={14} />}
                    disabled={exportDisabled}
                    title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                    onClick={() => {
                      if (exportDisabled) return;
                      onExportMarkdown();
                      closeMenu();
                    }}
                  >
                    Export Markdown
                  </DropdownMenuItem>
                )}
                {matches('Export HTML', 'download web') && (
                  <DropdownMenuItem
                    data-testid="page-action-export-html"
                    icon={<FileCode2 size={14} />}
                    disabled={exportDisabled}
                    title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                    onClick={() => {
                      if (exportDisabled) return;
                      onExportHtml();
                      closeMenu();
                    }}
                  >
                    Export HTML
                  </DropdownMenuItem>
                )}
                {onExportPdf &&
                  matches('Export PDF', 'download print pdf') &&
                  (() => {
                    const pdfItem = (
                      <DropdownMenuItem
                        data-testid="page-action-export-pdf"
                        data-pdf-degraded={pdfDegraded ? 'true' : 'false'}
                        icon={<FileText size={14} />}
                        disabled={pdfDisabled}
                        title={pdfTooltip}
                        shortcut={pdfDegraded ? 'Unavailable' : undefined}
                        onClick={() => {
                          if (pdfDisabled) return;
                          onExportPdf();
                          closeMenu();
                        }}
                      >
                        Export PDF
                      </DropdownMenuItem>
                    );
                    return pdfDegraded && pdfTooltip ? (
                      <Tooltip content={pdfTooltip} side="left" delayMs={150}>
                        <div className="w-full">{pdfItem}</div>
                      </Tooltip>
                    ) : (
                      pdfItem
                    );
                  })()}
                {onOpenBulkExport &&
                  matches('Export… (Subtree / ZIP)', 'bulk export zip archive') && (
                    <DropdownMenuItem
                      data-testid="page-action-export-bulk"
                      icon={<FileArchive size={14} />}
                      disabled={exportDisabled}
                      title={exportDisabled ? 'Export is disabled by security policy' : undefined}
                      onClick={() => {
                        if (exportDisabled) return;
                        onOpenBulkExport();
                        closeMenu();
                      }}
                    >
                      Export… (Subtree / ZIP)
                    </DropdownMenuItem>
                  )}
                {onOpenImport && matches('Import', 'notion obsidian markdown') && (
                  <DropdownMenuItem
                    data-testid="page-action-import"
                    icon={<Upload size={14} />}
                    onClick={() => {
                      onOpenImport();
                      closeMenu();
                    }}
                  >
                    Import
                  </DropdownMenuItem>
                )}
                {onToggleLocalGraph && matches('Local Graph', 'links connections') && (
                  <DropdownMenuItem
                    data-testid="page-action-local-graph"
                    icon={<Network size={14} />}
                    active={localGraphOpen}
                    onClick={() => {
                      onToggleLocalGraph();
                      closeMenu();
                    }}
                  >
                    {localGraphOpen ? 'Close Local Graph' : 'Local Graph'}
                  </DropdownMenuItem>
                )}
                {onToggleSplitView && matches('Split View', 'side by side pane') && (
                  <DropdownMenuItem
                    data-testid="page-action-split-view"
                    icon={<Columns2 size={14} />}
                    active={splitView}
                    onClick={() => {
                      onToggleSplitView();
                      closeMenu();
                    }}
                  >
                    {splitView ? 'Close Split View' : 'Open Split View'}
                  </DropdownMenuItem>
                )}
              </>
            )}
          </div>

          {/* Footer: Last edited + Word count */}
          <div
            data-testid="page-word-count"
            className="mt-1.5 border-t px-2.5 pb-1 pt-2 text-[11px] leading-relaxed"
            style={{
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <div>
              Word count: <span className="font-medium">{wordCount}</span> words · {charCount} chars
            </div>
            <div>
              Last edited {lastEditedBy ? `by ${lastEditedBy} ` : ''}
              {formatEditedFooter(lastEditedAt)}
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
