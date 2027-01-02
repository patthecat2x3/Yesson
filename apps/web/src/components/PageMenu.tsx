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
  Languages,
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
import { formatRelativeTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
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
  onTranslate?: (() => void) | undefined;
  isVerified?: boolean | undefined;
  onOpenVerify?: (() => void) | undefined;
  onOpenAnalytics?: (() => void) | undefined;
  isAvailableOffline?: boolean | undefined;
  includeSubpagesOffline?: boolean | undefined;
  subpageCount?: number | undefined;
  onToggleAvailableOffline?: (() => void) | undefined;
  onToggleIncludeSubpagesOffline?: (() => void) | undefined;
}

const BACKLINKS_MODE_OPTIONS: ReadonlyArray<{ id: BacklinksDisplayMode; label: MessageKey }> = [
  { id: 'expanded', label: 'pageMenu.expanded' },
  { id: 'popover', label: 'pageMenu.popover' },
  { id: 'off', label: 'common.off' },
];

const INLINE_COMMENTS_OPTIONS: ReadonlyArray<{ id: InlineCommentsDisplayMode; label: MessageKey }> =
  [
    { id: 'expanded', label: 'pageMenu.expanded' },
    { id: 'minimal', label: 'pageMenu.minimal' },
    { id: 'off', label: 'common.off' },
  ];

const FONT_OPTIONS: ReadonlyArray<{ id: PageFont; label: MessageKey; sampleClass: string }> = [
  { id: 'default', label: 'common.default', sampleClass: 'font-sans' },
  { id: 'serif', label: 'pageMenu.serif', sampleClass: 'font-serif' },
  { id: 'mono', label: 'pageMenu.mono', sampleClass: 'font-mono' },
];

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
  onTranslate,
  isVerified = false,
  onOpenVerify,
  onOpenAnalytics,
  isAvailableOffline = false,
  includeSubpagesOffline = false,
  subpageCount = 0,
  onToggleAvailableOffline,
  onToggleIncludeSubpagesOffline,
}: PageMenuProps) {
  const { formatPrefs, t, tSource } = useI18n();
  const exportDisabled = Boolean(securityPolicy?.disable_export);
  const pdfDegraded = !exportDisabled && !pdfExportAvailable;
  const pdfDisabled = exportDisabled || !pdfExportAvailable;
  const pdfTooltip = exportDisabled
    ? t('common.exportIsDisabledBySecurityPolicy')
    : !pdfExportAvailable
      ? tSource(formatPdfDegradedTooltip(pdfExportUnavailableReason))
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
      <Tooltip content={t('common.pageActions')} disabled={open} asChild>
        <IconButton
          ref={triggerRef}
          data-testid="page-menu-trigger"
          aria-label={t('common.pageActions')}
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
          ariaLabel={t('pageMenu.pageMenu')}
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
                aria-label={t('pageMenu.searchPageActions')}
                data-testid="page-menu-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('pageMenu.searchActions')}
                className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:opacity-55"
              />
            </div>
          </div>

          {/* Core Actions */}
          <div className="space-y-0.5">
            {matches(t('common.copyLink'), 'url share') && (
              <DropdownMenuItem
                data-testid="page-action-copy-link"
                icon={<Link2 size={14} />}
                onClick={() => {
                  onCopyLink();
                  closeMenu();
                }}
              >
                {t('common.copyLink')}
              </DropdownMenuItem>
            )}
            {onCopyContents && matches(t('pageMenu.copyPageContents'), 'markdown clipboard') && (
              <DropdownMenuItem
                data-testid="page-action-copy-contents"
                icon={<ClipboardCopy size={14} />}
                onClick={() => {
                  onCopyContents();
                  closeMenu();
                }}
              >
                {t('pageMenu.copyPageContents')}
              </DropdownMenuItem>
            )}
            {matches(t('common.duplicate'), 'clone copy') && (
              <DropdownMenuItem
                data-testid="page-action-duplicate"
                icon={<Copy size={14} />}
                shortcut="Ctrl+D"
                onClick={() => {
                  onDuplicate();
                  closeMenu();
                }}
              >
                {t('common.duplicate')}
              </DropdownMenuItem>
            )}
            {onDuplicateToWorkspace &&
              matches(t('pageMenu.duplicateToAnotherWorkspace'), 'copy cross workspace') && (
                <DropdownMenuItem
                  data-testid="page-action-duplicate-other-workspace"
                  icon={<Copy size={14} />}
                  disabled={crossWorkspaceDuplicateDisabled}
                  title={
                    crossWorkspaceDuplicateDisabled
                      ? t('pageMenu.duplicatingToOtherWorkspacesIsDisabled')
                      : undefined
                  }
                  onClick={() => {
                    if (crossWorkspaceDuplicateDisabled) return;
                    onDuplicateToWorkspace();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.duplicateToAnotherWorkspace')}
                </DropdownMenuItem>
              )}
            {onTranslate && matches(t('translation.translatePage'), 'language') && (
              <DropdownMenuItem
                data-testid="page-action-translate"
                icon={<Languages size={14} />}
                onClick={() => {
                  onTranslate();
                  closeMenu();
                }}
              >
                {t('translation.translatePage')}
              </DropdownMenuItem>
            )}
            {matches(t('common.moveTo'), 'parent folder teamspace') && (
              <DropdownMenuItem
                data-testid="page-action-move"
                icon={<FolderInput size={14} />}
                shortcut="Ctrl+Shift+P"
                onClick={() => {
                  onMoveTo();
                  closeMenu();
                }}
              >
                {t('common.moveTo')}
              </DropdownMenuItem>
            )}
          </div>

          <DropdownMenuSeparator />

          {/* History & Updates */}
          <div className="space-y-0.5">
            {matches(t('common.versionHistory'), 'snapshots restore diff') && (
              <DropdownMenuItem
                data-testid="page-action-history"
                icon={<History size={14} />}
                onClick={() => {
                  onOpenHistory();
                  closeMenu();
                }}
              >
                {t('common.versionHistory')}
              </DropdownMenuItem>
            )}
            {onOpenUpdates &&
              matches(t('pageMenu.updatesAndAnalytics'), 'activity feed follow') && (
                <DropdownMenuItem
                  data-testid="page-action-updates"
                  icon={<Activity size={14} />}
                  onClick={() => {
                    onOpenUpdates();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.updatesAndAnalytics')}
                </DropdownMenuItem>
              )}
          </div>

          <DropdownMenuSeparator />

          {/* Appearance & layout > flyout + Suggest edits + Lock page */}
          <div className="space-y-0.5">
            {!normalizedQuery ? (
              <DropdownMenuSub
                label={t('pageMenu.appearanceAndLayout')}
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
                    {t('pageMenu.font')}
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
                          <span className="mt-0.5 text-[11px]">{t(opt.label)}</span>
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
                    <span>{t('pageMenu.smallText')}</span>
                    <Switch
                      data-testid="page-toggle-small-text"
                      checked={settings.smallText}
                      disabled={isLocked}
                      ariaLabel={t('pageMenu.smallText')}
                      onCheckedChange={(checked) => onChangeSettings({ smallText: checked })}
                    />
                  </div>

                  <div
                    className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-[13px] yesson-hover cursor-pointer"
                    onClick={() =>
                      !isLocked && onChangeSettings({ fullWidth: !settings.fullWidth })
                    }
                  >
                    <span>{t('pageMenu.fullWidth')}</span>
                    <Switch
                      data-testid="page-toggle-full-width"
                      checked={settings.fullWidth}
                      disabled={isLocked}
                      ariaLabel={t('pageMenu.fullWidth')}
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
                    <span>{t('pageMenu.tableOfContents')}</span>
                    <Switch
                      data-testid="page-toggle-toc"
                      checked={Boolean(settings.showTableOfContents)}
                      disabled={isLocked}
                      ariaLabel={t('pageMenu.tableOfContents')}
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
                    <span>{t('pageMenu.pageDiscussions')}</span>
                    <Switch
                      data-testid="page-toggle-discussions"
                      checked={Boolean(settings.showPageDiscussions)}
                      disabled={isLocked}
                      ariaLabel={t('pageMenu.pageDiscussions')}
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
                    {t('pageMenu.inlineComments')}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {INLINE_COMMENTS_OPTIONS.map((opt) => {
                      const active = inlineMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`page-inline-comments-${opt.id}`}
                          aria-pressed={active}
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
                          {t(opt.label)}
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
                    {t('pageMenu.backlinks')}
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
                          {t(opt.label)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </DropdownMenuSub>
            ) : (
              <>
                {FONT_OPTIONS.filter((opt) =>
                  matches(t('pageMenu.fontLabel', { label: t(opt.label) }), 'style typeface'),
                ).map((opt) => (
                  <DropdownMenuItem
                    key={opt.id}
                    data-testid={`page-font-${opt.id}`}
                    active={settings.font === opt.id}
                    disabled={isLocked}
                    onClick={() => onChangeSettings({ font: opt.id })}
                  >
                    {t('pageMenu.fontLabel2', { label: t(opt.label) })}
                  </DropdownMenuItem>
                ))}
                {matches(t('pageMenu.smallText'), 'font size') && (
                  <DropdownMenuItem
                    data-testid="page-toggle-small-text"
                    active={settings.smallText}
                    disabled={isLocked}
                    onClick={() => onChangeSettings({ smallText: !settings.smallText })}
                  >
                    {t('pageMenu.smallTextValue', {
                      value: settings.smallText ? t('common.on') : t('common.off'),
                    })}
                  </DropdownMenuItem>
                )}
                {matches(t('pageMenu.fullWidth'), 'wide layout') && (
                  <DropdownMenuItem
                    data-testid="page-toggle-full-width"
                    active={settings.fullWidth}
                    disabled={isLocked}
                    onClick={() => onChangeSettings({ fullWidth: !settings.fullWidth })}
                  >
                    {t('pageMenu.fullWidthValue', {
                      value: settings.fullWidth ? t('common.on') : t('common.off'),
                    })}
                  </DropdownMenuItem>
                )}
                {BACKLINKS_MODE_OPTIONS.filter((opt) =>
                  matches(t('pageMenu.backlinksLabel', { label: t(opt.label) }), 'customize'),
                ).map((opt) => (
                  <DropdownMenuItem
                    key={opt.id}
                    data-testid={`page-backlinks-mode-${opt.id}`}
                    active={(settings.backlinksMode ?? 'popover') === opt.id}
                    onClick={() => onChangeSettings({ backlinksMode: opt.id })}
                  >
                    {t('pageMenu.backlinksLabel2', { label: t(opt.label) })}
                  </DropdownMenuItem>
                ))}
              </>
            )}

            {onToggleSuggestingMode &&
              canSuggest &&
              matches(t('pageMenu.suggestEdits'), 'track changes review') && (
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
                  <span className="min-w-0 flex-1 truncate">{t('pageMenu.suggestEdits')}</span>
                  <Switch
                    checked={suggestingMode}
                    ariaLabel={t('pageMenu.suggestEdits')}
                    onCheckedChange={() => {
                      onToggleSuggestingMode();
                      closeMenu();
                    }}
                  />
                </div>
              )}

            {matches(t('pageMenu.lockPage'), 'readonly protect') && (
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
                <span className="min-w-0 flex-1 truncate">{t('pageMenu.lockPage')}</span>
                <Switch
                  checked={isLocked}
                  ariaLabel={t('pageMenu.lockPage')}
                  onCheckedChange={() => {
                    onToggleLock();
                    closeMenu();
                  }}
                />
              </div>
            )}

            {onToggleAvailableOffline &&
              matches(t('common.availableOffline'), 'offline download sync pin subpages cache') && (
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
                    <span className="min-w-0 flex-1 truncate">{t('common.availableOffline')}</span>
                    <span onClick={(e) => e.stopPropagation()}>
                      <Switch
                        checked={isAvailableOffline}
                        ariaLabel={t('common.availableOffline')}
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
                        {t('pageMenu.includeSubPagesValue', {
                          value: subpageCount > 0 ? ` (${subpageCount})` : '',
                        })}
                      </span>
                      <span onClick={(e) => e.stopPropagation()}>
                        <Switch
                          checked={includeSubpagesOffline}
                          ariaLabel={t('pageMenu.includeSubPagesOffline')}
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
                label={t('common.connections')}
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
              matches(t('pageMenu.addConnections'), 'integrations api bot oauth') && (
                <DropdownMenuItem
                  data-testid="page-action-connections"
                  icon={<Plug size={14} />}
                  onClick={() => {
                    onOpenConnectionsSettings?.();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.addConnections')}
                </DropdownMenuItem>
              )}
            {onOpenVerify &&
              matches(
                isVerified ? t('pageMenu.manageVerification') : t('common.verifyPage'),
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
                  {isVerified ? t('pageMenu.manageVerification') : t('common.verifyPage')}
                </DropdownMenuItem>
              )}
            {onOpenAnalytics &&
              matches(t('pageMenu.pageAnalytics'), 'views stats unique viewers edits') && (
                <DropdownMenuItem
                  data-testid="page-action-analytics"
                  icon={<BarChart2 size={14} />}
                  onClick={() => {
                    onOpenAnalytics();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.pageAnalytics')}
                </DropdownMenuItem>
              )}
            {matches(t('common.moveToTrash'), 'delete remove') && (
              <DropdownMenuItem
                data-testid="page-action-delete"
                icon={<Trash2 size={14} />}
                destructive
                onClick={() => {
                  onDeleteToTrash();
                  closeMenu();
                }}
              >
                {t('common.moveToTrash')}
              </DropdownMenuItem>
            )}

            {!normalizedQuery ? (
              <DropdownMenuSub
                label={t('pageMenu.more')}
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
                  title={exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined}
                  onClick={() => {
                    if (exportDisabled) return;
                    onExportMarkdown();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.exportMarkdown')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="page-action-export-html"
                  icon={<FileCode2 size={14} />}
                  disabled={exportDisabled}
                  title={exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined}
                  onClick={() => {
                    if (exportDisabled) return;
                    onExportHtml();
                    closeMenu();
                  }}
                >
                  {t('pageMenu.exportHtml')}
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
                        {t('pageMenu.exportPdf')}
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
                    title={
                      exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                    }
                    onClick={() => {
                      if (exportDisabled) return;
                      onOpenBulkExport();
                      closeMenu();
                    }}
                  >
                    {t('pageMenu.exportSubtreeZip')}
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
                    {t('common.import')}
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
                    {localGraphOpen ? t('common.closeLocalGraph') : t('common.localGraph')}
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
                    {splitView ? t('pageMenu.closeSplitView') : t('pageMenu.openSplitView')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuSub>
            ) : (
              <>
                {matches(t('pageMenu.exportMarkdown'), 'download md') && (
                  <DropdownMenuItem
                    data-testid="page-action-export-md"
                    icon={<Download size={14} />}
                    disabled={exportDisabled}
                    title={
                      exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                    }
                    onClick={() => {
                      if (exportDisabled) return;
                      onExportMarkdown();
                      closeMenu();
                    }}
                  >
                    {t('pageMenu.exportMarkdown')}
                  </DropdownMenuItem>
                )}
                {matches(t('pageMenu.exportHtml'), 'download web') && (
                  <DropdownMenuItem
                    data-testid="page-action-export-html"
                    icon={<FileCode2 size={14} />}
                    disabled={exportDisabled}
                    title={
                      exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                    }
                    onClick={() => {
                      if (exportDisabled) return;
                      onExportHtml();
                      closeMenu();
                    }}
                  >
                    {t('pageMenu.exportHtml')}
                  </DropdownMenuItem>
                )}
                {onExportPdf &&
                  matches(t('pageMenu.exportPdf'), 'download print pdf') &&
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
                        {t('pageMenu.exportPdf')}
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
                  matches(t('pageMenu.exportSubtreeZip'), 'bulk export zip archive') && (
                    <DropdownMenuItem
                      data-testid="page-action-export-bulk"
                      icon={<FileArchive size={14} />}
                      disabled={exportDisabled}
                      title={
                        exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                      }
                      onClick={() => {
                        if (exportDisabled) return;
                        onOpenBulkExport();
                        closeMenu();
                      }}
                    >
                      {t('pageMenu.exportSubtreeZip')}
                    </DropdownMenuItem>
                  )}
                {onOpenImport && matches(t('common.import'), 'notion obsidian markdown') && (
                  <DropdownMenuItem
                    data-testid="page-action-import"
                    icon={<Upload size={14} />}
                    onClick={() => {
                      onOpenImport();
                      closeMenu();
                    }}
                  >
                    {t('common.import')}
                  </DropdownMenuItem>
                )}
                {onToggleLocalGraph && matches(t('common.localGraph'), 'links connections') && (
                  <DropdownMenuItem
                    data-testid="page-action-local-graph"
                    icon={<Network size={14} />}
                    active={localGraphOpen}
                    onClick={() => {
                      onToggleLocalGraph();
                      closeMenu();
                    }}
                  >
                    {localGraphOpen ? t('common.closeLocalGraph') : t('common.localGraph')}
                  </DropdownMenuItem>
                )}
                {onToggleSplitView && matches(t('pageMenu.splitView'), 'side by side pane') && (
                  <DropdownMenuItem
                    data-testid="page-action-split-view"
                    icon={<Columns2 size={14} />}
                    active={splitView}
                    onClick={() => {
                      onToggleSplitView();
                      closeMenu();
                    }}
                  >
                    {splitView ? t('pageMenu.closeSplitView') : t('pageMenu.openSplitView')}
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
              {t('pageMenu.wordCount')} <span className="font-medium">{wordCount}</span>{' '}
              {t('pageMenu.wordsCharCountChars', { charCount })}
            </div>
            <div>
              {t('pageMenu.lastEditedValueValue2', {
                value: lastEditedBy ? t('pageMenu.byLastEditedBy', { lastEditedBy }) : '',
                value2: lastEditedAt
                  ? formatRelativeTime(lastEditedAt, formatPrefs, { inline: true })
                  : t('time.justNow'),
              })}
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
