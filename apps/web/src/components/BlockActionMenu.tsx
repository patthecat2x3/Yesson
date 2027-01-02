import {
  type Editor,
  findBlockById,
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  type NotionColorHue,
  type TurnIntoTarget,
} from '@yesson/editor';
import {
  computeAnchoredPosition,
  Popover,
  PortalParentContext,
  registerPortalLineage,
  Tooltip,
} from '@yesson/ui';
import {
  ArrowRight,
  ChevronRight,
  Copy,
  FilePlus,
  FileText,
  Languages,
  Link2,
  MessageSquare,
  Palette,
  PenLine,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveLastUsedColor } from '../lib/shortcuts';
import { loadRecentColors, pushRecentColor } from './SelectionToolbar';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey, Translate } from '../lib/i18n/types';

export interface WorkspacePageSummary {
  id: string;
  title: string;
  icon: string;
}

interface BlockActionMenuProps {
  editor: Editor;
  blockIds: readonly string[];
  position: { top: number; left: number };
  theme: 'light' | 'dark';
  pages: readonly WorkspacePageSummary[];
  currentPageId: string;
  lastEditedLabel?: string;
  canComment?: boolean;
  suggestingMode?: boolean;
  onClose: () => void;
  onTurnIntoPage: (blockId: string) => void;
  onMoveToPage: (blockIds: readonly string[], targetPageId: string) => void;
  onCopyLink: (blockId: string) => void;
  onCommentBlock?: ((blockId: string) => void) | undefined;
  onToggleSuggestingMode?: (() => void) | undefined;
  onTranslateBlocks?: ((blockIds: readonly string[]) => void) | undefined;
}

type SubmenuKind = 'none' | 'turnInto' | 'moveTo' | 'color';

export const BLOCK_TURN_INTO_OPTIONS: ReadonlyArray<{ id: TurnIntoTarget; label: MessageKey }> = [
  { id: 'paragraph', label: 'databases.propertyType.text' },
  { id: 'heading_1', label: 'editor.heading1' },
  { id: 'heading_2', label: 'editor.heading2' },
  { id: 'heading_3', label: 'editor.heading3' },
  { id: 'heading_4', label: 'editor.heading4' },
  { id: 'toggle_heading_1', label: 'editor.toggleHeading1' },
  { id: 'toggle_heading_2', label: 'editor.toggleHeading2' },
  { id: 'toggle_heading_3', label: 'editor.toggleHeading3' },
  { id: 'todo', label: 'editor.toDoList' },
  { id: 'bullet_list', label: 'editor.bulletedList' },
  { id: 'ordered_list', label: 'editor.numberedList' },
  { id: 'toggle', label: 'editor.toggleList' },
  { id: 'quote', label: 'editor.quote' },
  { id: 'quote_large', label: 'editor.largeQuote' },
  { id: 'callout', label: 'common.callout' },
  { id: 'code_block', label: 'editor.code' },
  { id: 'synced_block', label: 'editor.syncedBlock' },
];

function getBlockTypeLabel(editor: Editor, blockIds: readonly string[], t: Translate): string {
  if (blockIds.length > 1) return t('editor.countBlocksSelected', { count: blockIds.length });
  const firstId = blockIds[0];
  if (!firstId) return t('comments.block');
  const loc = findBlockById(editor.state, firstId);
  if (!loc) return t('comments.block');
  switch (loc.node.type.name) {
    case 'paragraph':
      return t('databases.propertyType.text');
    case 'heading':
      return t('editor.headingValue', { value: String(loc.node.attrs['level'] ?? 1) });
    case 'toggleHeading':
      return t('editor.toggleHeadingValue', { value: String(loc.node.attrs['level'] ?? 1) });
    case 'taskList':
    case 'taskItem':
      return t('editor.toDoList');
    case 'bulletList':
      return t('editor.bulletedList');
    case 'orderedList':
      return t('editor.numberedList');
    case 'toggle':
      return t('editor.toggleList');
    case 'blockquote':
      return t('editor.quote');
    case 'callout':
      return t('common.callout');
    case 'codeBlock':
      return t('editor.code');
    case 'horizontalRule':
      return t('editor.divider');
    case 'childPage':
      return t('comments.page');
    case 'linkToPage':
      return t('editor.linkToPage');
    case 'simpleTable':
      return t('databases.table');
    case 'columnList':
      return t('editor.columns');
    case 'syncedBlock':
      return t('editor.syncedBlock');
    case 'inlineDatabase':
      return t('common.database');
    case 'buttonBlock':
      return t('databases.propertyType.button');
    default:
      return t('comments.block');
  }
}

function computeSelectedBlockCounts(
  editor: Editor,
  blockIds: readonly string[],
): { words: number; chars: number } {
  const texts: string[] = [];
  for (const id of blockIds) {
    const loc = findBlockById(editor.state, id);
    if (loc) {
      const t = loc.node.textContent;
      if (t.length > 0) texts.push(t);
    }
  }
  const combined = texts.join(' ').trim();
  const words = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
  return { words, chars: combined.length };
}

function BlockActionFlyoutPortal({
  testId,
  top,
  left,
  width,
  maxHeight,
  children,
}: {
  testId: string;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  children: ReactNode;
}) {
  const flyoutId = useId();
  const parentPortalId = useContext(PortalParentContext);

  useEffect(() => {
    return registerPortalLineage(flyoutId, parentPortalId);
  }, [flyoutId, parentPortalId]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <PortalParentContext.Provider value={flyoutId}>
      <div
        data-yesson-portal-id={flyoutId}
        data-testid={testId}
        className="fixed z-[var(--yesson-z-popover,65)] rounded-[10px] border p-1.5 text-xs"
        style={{
          top,
          left,
          width,
          maxHeight,
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
          boxShadow: 'var(--yesson-shadow-popover)',
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).tagName !== 'INPUT') {
            e.preventDefault();
          }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </PortalParentContext.Provider>,
    document.body,
  );
}

/**
 * 2026 Notion Searchable Block Action Menu (SDD-06 §4; strictly zero AI per R1):
 * - Portal `Popover` with auto-focused `Search actions...` input, outside-click & LIFO Escape dismiss
 * - Block type header, `Turn into ▸` & `Color ▸` flyouts with smart viewport left/right flip
 * - Hovering any non-flyout item closes stale flyouts immediately
 * - Searchable scrollable `Move to`, `Comment` (`Ctrl+Shift+M`), `Suggest edits`, `Copy link`, `Duplicate`, `Delete`
 * - Footer with `Last edited` + live block `N words, M characters`
 */
export function BlockActionMenu({
  editor,
  blockIds,
  position,
  theme,
  pages,
  currentPageId,
  lastEditedLabel,
  canComment = true,
  suggestingMode = false,
  onClose,
  onTurnIntoPage,
  onMoveToPage,
  onCopyLink,
  onCommentBlock,
  onToggleSuggestingMode,
  onTranslateBlocks,
}: BlockActionMenuProps) {
  const { t, tSource } = useI18n();
  const [submenu, setSubmenu] = useState<SubmenuKind>('none');
  const [searchQuery, setSearchQuery] = useState('');
  const [moveSearch, setMoveSearch] = useState('');
  const [flyoutAnchorRect, setFlyoutAnchorRect] = useState<DOMRect | null>(null);
  const [recentColors, setRecentColors] = useState(() => loadRecentColors());

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const virtualAnchorRef = useRef<HTMLDivElement | null>(null);

  const primaryBlockId = blockIds[0];
  const isMulti = blockIds.length > 1;

  // Auto-focus top search input on open
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [primaryBlockId]);

  const blockTypeLabel = useMemo(
    () => getBlockTypeLabel(editor, blockIds, t),
    [editor, blockIds, t],
  );
  const counts = useMemo(() => computeSelectedBlockCounts(editor, blockIds), [editor, blockIds]);

  const otherPages = useMemo(() => {
    const base = pages.filter((p) => p.id !== currentPageId);
    const q = moveSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) => (p.title || t('common.untitled')).toLowerCase().includes(q));
  }, [currentPageId, moveSearch, pages, t]);

  const normSearch = searchQuery.trim().toLowerCase();
  const matchesAction = (label: string, extra = '') =>
    !normSearch || `${label} ${extra}`.toLowerCase().includes(normSearch);

  const filteredTurnInto = useMemo(
    () =>
      BLOCK_TURN_INTO_OPTIONS.filter(
        (opt) => !normSearch || t(opt.label).toLowerCase().includes(normSearch),
      ),
    [normSearch, t],
  );

  if (!primaryBlockId) return null;

  const openFlyout = (kind: SubmenuKind, el: HTMLElement) => {
    if (kind === 'color') {
      setRecentColors(loadRecentColors());
    }
    setFlyoutAnchorRect(el.getBoundingClientRect());
    setSubmenu(kind);
  };

  const closeFlyout = () => {
    if (submenu !== 'none') setSubmenu('none');
  };

  const itemCls =
    'flex h-7 w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] yesson-hover transition-colors cursor-pointer';

  const flyoutWidth = submenu === 'color' ? 236 : submenu === 'moveTo' ? 232 : 204;
  const flyoutHeight = submenu === 'color' ? 260 : 280;
  const flyoutPos = flyoutAnchorRect
    ? computeAnchoredPosition({
        anchor: flyoutAnchorRect,
        floating: { width: flyoutWidth, height: flyoutHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        side: 'right',
        align: 'start',
        sideOffset: 6,
        padding: 8,
      })
    : null;

  return (
    <>
      {/* Zero-size fixed virtual anchor at cursor / handle coordinates */}
      <div
        ref={virtualAnchorRef}
        aria-hidden="true"
        className="pointer-events-none fixed h-1 w-1"
        style={{ top: position.top, left: position.left }}
      />

      <Popover
        open={true}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        anchorRef={virtualAnchorRef}
        side="bottom"
        align="start"
        sideOffset={4}
        data-testid="block-action-menu"
        role="menu"
        ariaLabel={t('editor.blockActions')}
        className="w-[260px] p-0 overflow-hidden"
      >
        <div
          className="flex flex-col"
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).tagName !== 'INPUT') {
              e.preventDefault();
            }
          }}
        >
          {/* Top Search Actions Input */}
          <div className="border-b p-2" style={{ borderColor: 'var(--yesson-border-subtle)' }}>
            <div
              className="yesson-input-shell flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <Search size={13} className="shrink-0 opacity-50" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="block-action-search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (e.target.value.trim()) setSubmenu('none');
                }}
                placeholder={t('pageMenu.searchActions')}
                className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                style={{ color: 'var(--yesson-text)' }}
              />
            </div>
          </div>

          {/* Block Type Header */}
          <div
            data-testid="block-action-type-header"
            className="px-3 pt-2 pb-1 text-[11px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {blockTypeLabel}
          </div>

          {/* Actions List */}
          <div className="max-h-72 overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
            {matchesAction(
              t('editor.turnInto'),
              'convert transform heading list toggle callout quote',
            ) && (
              <button
                type="button"
                data-testid="block-action-turn-into"
                className={itemCls}
                style={{
                  backgroundColor: submenu === 'turnInto' ? 'var(--yesson-bg-hover)' : undefined,
                }}
                onMouseEnter={(e) => openFlyout('turnInto', e.currentTarget)}
                onClick={(e) =>
                  submenu === 'turnInto'
                    ? setSubmenu('none')
                    : openFlyout('turnInto', e.currentTarget)
                }
              >
                <span className="flex items-center gap-2">
                  <RefreshCw size={14} className="opacity-70" />
                  <span>{t('editor.turnInto')}</span>
                </span>
                <ChevronRight size={13} className="opacity-55" />
              </button>
            )}

            {!isMulti && matchesAction(t('editor.turnIntoPage'), 'subpage convert') && (
              <button
                type="button"
                data-testid="block-action-turn-into-page"
                className={itemCls}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  onTurnIntoPage(primaryBlockId);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <FilePlus size={14} className="opacity-70" />
                  <span>{t('editor.turnIntoPage')}</span>
                </span>
              </button>
            )}

            {matchesAction(t('editor.color'), 'text background highlight tint') && (
              <button
                type="button"
                data-testid="block-action-color"
                className={itemCls}
                style={{
                  backgroundColor: submenu === 'color' ? 'var(--yesson-bg-hover)' : undefined,
                }}
                onMouseEnter={(e) => openFlyout('color', e.currentTarget)}
                onClick={(e) =>
                  submenu === 'color' ? setSubmenu('none') : openFlyout('color', e.currentTarget)
                }
              >
                <span className="flex items-center gap-2">
                  <Palette size={14} className="opacity-70" />
                  <span>{t('editor.color')}</span>
                </span>
                <ChevronRight size={13} className="opacity-55" />
              </button>
            )}

            {matchesAction(t('common.moveTo'), 'transfer page') && (
              <button
                type="button"
                data-testid="block-action-move-to"
                className={itemCls}
                style={{
                  backgroundColor: submenu === 'moveTo' ? 'var(--yesson-bg-hover)' : undefined,
                }}
                onMouseEnter={(e) => openFlyout('moveTo', e.currentTarget)}
                onClick={(e) =>
                  submenu === 'moveTo' ? setSubmenu('none') : openFlyout('moveTo', e.currentTarget)
                }
              >
                <span className="flex items-center gap-2">
                  <ArrowRight size={14} className="opacity-70" />
                  <span>{t('common.moveTo')}</span>
                </span>
                <ChevronRight size={13} className="opacity-55" />
              </button>
            )}

            <div className="my-1 border-t" style={{ borderColor: 'var(--yesson-border-subtle)' }} />

            {canComment && onCommentBlock && matchesAction(t('comments.comment'), 'discuss') && (
              <button
                type="button"
                data-testid="block-action-comment"
                className={itemCls}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  onCommentBlock(primaryBlockId);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <MessageSquare size={14} className="opacity-70" />
                  <span>{t('comments.comment')}</span>
                </span>
                <span
                  className="font-mono text-[10px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Ctrl+Shift+M
                </span>
              </button>
            )}

            {canComment &&
              onToggleSuggestingMode &&
              matchesAction(t('pageMenu.suggestEdits'), 'track changes') && (
                <button
                  type="button"
                  data-testid="block-action-suggest"
                  className={itemCls}
                  onMouseEnter={closeFlyout}
                  onClick={() => {
                    onToggleSuggestingMode();
                    onClose();
                  }}
                >
                  <span className="flex items-center gap-2">
                    <PenLine size={14} className="opacity-70" />
                    <span>
                      {suggestingMode ? t('editor.stopSuggesting') : t('pageMenu.suggestEdits')}
                    </span>
                  </span>
                </button>
              )}

            {onTranslateBlocks && matchesAction(t('translation.translateBlock'), 'language') && (
              <button
                type="button"
                data-testid="block-action-translate"
                className={itemCls}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  onTranslateBlocks(blockIds);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Languages size={14} className="opacity-70" />
                  <span>{t('translation.translateBlock')}</span>
                </span>
              </button>
            )}

            {matchesAction(t('editor.copyLinkToBlock'), 'url anchor') && (
              <button
                type="button"
                data-testid="block-action-copy-link"
                className={itemCls}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  onCopyLink(primaryBlockId);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Link2 size={14} className="opacity-70" />
                  <span>{t('common.copyLink')}</span>
                </span>
              </button>
            )}

            {matchesAction(t('common.duplicate'), 'clone copy') && (
              <button
                type="button"
                data-testid="block-action-duplicate"
                className={itemCls}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  editor.commands.duplicateBlocksByIds(blockIds);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Copy size={14} className="opacity-70" />
                  <span>{t('common.duplicate')}</span>
                </span>
                <span
                  className="font-mono text-[10px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Ctrl+D
                </span>
              </button>
            )}

            {matchesAction('Delete', 'remove trash') && (
              <button
                type="button"
                data-testid="block-action-delete"
                className={`${itemCls} text-[#eb5757]`}
                onMouseEnter={closeFlyout}
                onClick={() => {
                  editor.commands.deleteBlocksByIds(blockIds);
                  editor.commands.clearBlockSelection();
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Trash2 size={14} />
                  <span>{t('databases.delete')}</span>
                </span>
                <span className="font-mono text-[10px] opacity-70">Del</span>
              </button>
            )}

            {/* Inline filtered Turn Into shortcuts when searching */}
            {normSearch && filteredTurnInto.length > 0 && (
              <div
                className="mt-1 border-t pt-1"
                style={{ borderColor: 'var(--yesson-border-subtle)' }}
              >
                <div
                  className="px-2 py-1 text-[10px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('editor.turnInto')}
                </div>
                {filteredTurnInto.slice(0, 6).map((opt) => (
                  <button
                    key={`quick-ti-${opt.id}`}
                    type="button"
                    data-testid={`block-turn-into-${opt.id}`}
                    className={itemCls}
                    onClick={() => {
                      editor.commands.turnBlocksInto(blockIds, opt.id);
                      onClose();
                    }}
                  >
                    <span>{t(opt.label)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bottom Footer: Last edited + live block word & character count */}
          <div
            data-testid="block-action-footer"
            className="border-t px-3 py-2 text-[11px] leading-snug space-y-0.5"
            style={{
              borderColor: 'var(--yesson-border-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <div>{lastEditedLabel ?? t('editor.editedJustNow')}</div>
            <div data-testid="block-action-word-count">
              {t('editor.count', { count: counts.words, chars: counts.chars })}
            </div>
          </div>
        </div>

        {/* Smart Viewport-Flipping Portal Flyouts (registered in Popover's PortalParentContext lineage) */}
        {submenu !== 'none' && flyoutPos && (
          <BlockActionFlyoutPortal
            testId={
              submenu === 'turnInto'
                ? 'block-action-turn-into-submenu'
                : submenu === 'moveTo'
                  ? 'block-action-move-to-submenu'
                  : 'block-action-color-submenu'
            }
            top={flyoutPos.top}
            left={flyoutPos.left}
            width={flyoutWidth}
            maxHeight={Math.min(320, flyoutPos.maxHeight)}
          >
            {submenu === 'turnInto' && (
              <div className="max-h-72 overflow-y-auto space-y-0.5">
                {BLOCK_TURN_INTO_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`block-turn-into-${opt.id}`}
                    className={itemCls}
                    onClick={() => {
                      editor.commands.turnBlocksInto(blockIds, opt.id);
                      onClose();
                    }}
                  >
                    <span>{t(opt.label)}</span>
                  </button>
                ))}
              </div>
            )}

            {submenu === 'moveTo' && (
              <div className="flex flex-col gap-1.5">
                <div
                  className="yesson-input-shell flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                  }}
                >
                  <Search size={12} className="shrink-0 opacity-50" />
                  <input
                    type="text"
                    data-testid="block-action-move-to-search"
                    value={moveSearch}
                    onChange={(e) => setMoveSearch(e.target.value)}
                    placeholder={t('editor.moveToPage')}
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                    autoFocus
                  />
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {otherPages.length === 0 ? (
                    <div
                      className="px-2 py-3 text-center text-xs"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {t('editor.noMatchingPages')}
                    </div>
                  ) : (
                    otherPages.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`move-to-page-${p.id}`}
                        className={itemCls}
                        onClick={() => {
                          onMoveToPage(blockIds, p.id);
                          onClose();
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-2 truncate">
                          {p.icon ? (
                            <span className="text-sm">{p.icon}</span>
                          ) : (
                            <FileText size={13} className="shrink-0 opacity-60" />
                          )}
                          <span className="truncate">{p.title || t('common.untitled')}</span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {submenu === 'color' && (
              <div className="p-1 space-y-2.5">
                {recentColors.length > 0 && (
                  <div>
                    <div
                      className="mb-1 text-[11px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {t('editor.recentlyUsed')}
                    </div>
                    <div className="flex items-center gap-1">
                      {recentColors.map((rc) => {
                        const entry = NOTION_COLOR_PALETTE.find((c) => c.hue === rc.hue);
                        if (!entry) return null;
                        return (
                          <button
                            key={`brc-${rc.kind}-${rc.value}`}
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded-[5px] border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                            style={{
                              borderColor: 'var(--yesson-border)',
                              color:
                                rc.kind === 'text'
                                  ? theme === 'dark'
                                    ? entry.darkText
                                    : entry.lightText
                                  : 'var(--yesson-text)',
                              backgroundColor:
                                rc.kind === 'background'
                                  ? theme === 'dark'
                                    ? entry.darkBg
                                    : entry.lightBg
                                  : 'transparent',
                            }}
                            onClick={() => {
                              if (rc.kind === 'text') {
                                editor.commands.setBlocksColor(blockIds, { textColor: rc.hue });
                                saveLastUsedColor({ kind: 'text', value: rc.hue });
                              } else {
                                editor.commands.setBlocksColor(blockIds, {
                                  backgroundColor: rc.value as NotionBackgroundColor,
                                });
                                saveLastUsedColor({
                                  kind: 'background',
                                  value: rc.value as NotionBackgroundColor,
                                });
                              }
                              onClose();
                            }}
                          >
                            A
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <div
                    className="mb-1 text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('editor.textColor')}
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {NOTION_COLOR_PALETTE.map((entry) => (
                      <Tooltip
                        key={`btxt-${entry.hue}`}
                        content={t('editor.labelText', { label: tSource(entry.label) })}
                        side="bottom"
                        className="w-full"
                      >
                        <button
                          type="button"
                          data-testid={`block-text-color-${entry.hue}`}
                          aria-label={t('editor.labelText', { label: tSource(entry.label) })}
                          className="flex h-7 w-full items-center justify-center rounded-[5px] border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            color: theme === 'dark' ? entry.darkText : entry.lightText,
                          }}
                          onClick={() => {
                            const hue = entry.hue as NotionColorHue;
                            editor.commands.setBlocksColor(blockIds, { textColor: hue });
                            saveLastUsedColor({ kind: 'text', value: hue });
                            if (hue !== 'default') {
                              pushRecentColor({ kind: 'text', hue, value: hue });
                            }
                            onClose();
                          }}
                        >
                          A
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                </div>

                <div>
                  <div
                    className="mb-1 text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('editor.background')}
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {NOTION_COLOR_PALETTE.map((entry) => (
                      <Tooltip
                        key={`bbg-${entry.backgroundKey}`}
                        content={t('editor.labelBackground', { label: tSource(entry.label) })}
                        side="bottom"
                        className="w-full"
                      >
                        <button
                          type="button"
                          data-testid={`block-bg-color-${entry.backgroundKey}`}
                          aria-label={t('editor.labelBackground', { label: tSource(entry.label) })}
                          className="flex h-7 w-full items-center justify-center rounded-[5px] border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            backgroundColor: theme === 'dark' ? entry.darkBg : entry.lightBg,
                          }}
                          onClick={() => {
                            const bg = entry.backgroundKey as NotionBackgroundColor;
                            editor.commands.setBlocksColor(blockIds, { backgroundColor: bg });
                            saveLastUsedColor({ kind: 'background', value: bg });
                            if (bg !== 'default_background') {
                              pushRecentColor({
                                kind: 'background',
                                hue: entry.hue as NotionColorHue,
                                value: bg,
                              });
                            }
                            onClose();
                          }}
                        >
                          A
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </BlockActionFlyoutPortal>
        )}
      </Popover>
    </>
  );
}
