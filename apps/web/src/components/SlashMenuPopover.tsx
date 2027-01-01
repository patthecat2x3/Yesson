import {
  type Editor,
  NOTION_COLOR_PALETTE,
  type SlashCommandCategory,
  type SlashCommandItem,
  type SlashMenuState,
} from '@yesson/editor';
import { computeAnchoredPosition, pushEscapeHandler } from '@yesson/ui';
import {
  AudioLines,
  BarChart3,
  Bell,
  Bookmark,
  Calendar,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  Code2,
  Columns2,
  Columns3,
  Columns4,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  FormInput,
  GanttChart,
  GitBranch,
  Globe,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image,
  Kanban,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  List,
  ListOrdered,
  ListTree,
  MapPin,
  MessageSquareQuote,
  Minus,
  MousePointerClick,
  Newspaper,
  PanelTop,
  Paperclip,
  Quote,
  RefreshCw,
  Sigma,
  Smile,
  Sparkles,
  SquareCode,
  Table2,
  Type,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { Translate } from '../lib/i18n/types';

interface SlashMenuPopoverProps {
  editor: Editor;
  menuState: SlashMenuState;
  position: { top: number; left: number };
  selectedIndex: number;
  theme?: 'light' | 'dark';
  onSelectIndex: (idx: number) => void;
  onExecuteCommand?: (commandId: string) => boolean;
}

const CATEGORY_ORDER: readonly SlashCommandCategory[] = [
  'Basic blocks',
  'Databases',
  'Media & Embeds',
  'Layout & Tables',
  'Inline',
  'Advanced blocks',
  'Colors',
];

function findSlashColor(item: SlashCommandItem) {
  return NOTION_COLOR_PALETTE.find(
    (c) => c.hue === item.colorHue || c.backgroundKey === item.backgroundColor,
  );
}

/** Localized label and description for a command defined in the editor package. */
export function getSlashItemText(
  item: SlashCommandItem,
  t: Translate,
  tSource: (source: string) => string,
): { label: string; description: string } {
  const color = item.category === 'Colors' ? findSlashColor(item) : undefined;
  if (!color) return { label: tSource(item.label), description: tSource(item.description) };
  const name = tSource(color.label);
  const lowerName = name.toLowerCase();
  return item.backgroundColor
    ? {
        label: t('editor.labelBackground', { label: name }),
        description: t('editor.highlightBlockWithLabelBackground', { label: lowerName }),
      }
    : {
        label: t('editor.labelText', { label: name }),
        description: t('editor.setBlockTextColorToLabel', { label: lowerName }),
      };
}

export function getSlashCategoryGroups(
  items: readonly SlashCommandItem[],
  query: string,
): Array<{ category: SlashCommandCategory; items: SlashCommandItem[] }> {
  const hasQuery = query.trim().length > 0;
  if (!hasQuery) {
    return CATEGORY_ORDER.map((category) => ({
      category,
      items: items.filter((item) => item.category === category),
    })).filter((g) => g.items.length > 0);
  }

  // When filtering, order categories by first appearance so the #1 relevance match is always index 0
  const groups: Array<{ category: SlashCommandCategory; items: SlashCommandItem[] }> = [];
  const byCategory = new Map<SlashCommandCategory, SlashCommandItem[]>();
  for (const item of items) {
    let bucket = byCategory.get(item.category);
    if (!bucket) {
      bucket = [];
      byCategory.set(item.category, bucket);
      groups.push({ category: item.category, items: bucket });
    }
    bucket.push(item);
  }
  return groups;
}

export function orderSlashItemsByCategory(
  items: readonly SlashCommandItem[],
  query = '',
): SlashCommandItem[] {
  return getSlashCategoryGroups(items, query).flatMap((g) => g.items);
}

const MENU_WIDTH = 324;
const MENU_MAX_HEIGHT = 368;
const PREVIEW_WIDTH = 204;

function renderCommandIcon(item: SlashCommandItem, theme: 'light' | 'dark') {
  if (item.category === 'Colors') {
    const entry = NOTION_COLOR_PALETTE.find(
      (c) => c.hue === item.colorHue || c.backgroundKey === item.backgroundColor,
    );
    const isBg = Boolean(item.backgroundColor);
    return (
      <span
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-semibold"
        style={{
          borderColor: 'var(--yesson-border-strong)',
          color:
            !isBg && entry
              ? theme === 'dark'
                ? entry.darkText
                : entry.lightText
              : 'var(--yesson-text)',
          backgroundColor:
            isBg && entry ? (theme === 'dark' ? entry.darkBg : entry.lightBg) : 'transparent',
        }}
      >
        A
      </span>
    );
  }

  const iconProps = { size: 15, strokeWidth: 1.75, className: 'shrink-0 opacity-75' };
  switch (item.id) {
    case 'paragraph':
      return <Type {...iconProps} />;
    case 'heading_1':
    case 'toggle_heading_1':
      return <Heading1 {...iconProps} />;
    case 'heading_2':
    case 'toggle_heading_2':
      return <Heading2 {...iconProps} />;
    case 'heading_3':
    case 'toggle_heading_3':
      return <Heading3 {...iconProps} />;
    case 'heading_4':
      return <Heading4 {...iconProps} />;
    case 'todo':
      return <CheckSquare {...iconProps} />;
    case 'bullet_list':
      return <List {...iconProps} />;
    case 'ordered_list':
      return <ListOrdered {...iconProps} />;
    case 'toggle':
      return <ChevronRight {...iconProps} />;
    case 'quote':
      return <Quote {...iconProps} />;
    case 'callout':
      return <MessageSquareQuote {...iconProps} />;
    case 'divider':
      return <Minus {...iconProps} />;
    case 'child_page':
      return <FileText {...iconProps} />;
    case 'link_to_page':
      return <ExternalLink {...iconProps} />;
    case 'database_inline':
    case 'database_full_page':
    case 'db_view_table':
      return <Table2 {...iconProps} />;
    case 'linked_database':
      return <Link2 {...iconProps} />;
    case 'db_view_board':
      return <Kanban {...iconProps} />;
    case 'db_view_gallery':
      return <LayoutGrid {...iconProps} />;
    case 'db_view_list':
      return <List {...iconProps} />;
    case 'db_view_calendar':
      return <Calendar {...iconProps} />;
    case 'db_view_timeline':
      return <GanttChart {...iconProps} />;
    case 'db_view_chart':
      return <BarChart3 {...iconProps} />;
    case 'db_view_feed':
      return <Newspaper {...iconProps} />;
    case 'db_view_map':
      return <MapPin {...iconProps} />;
    case 'db_view_form':
      return <FormInput {...iconProps} />;
    case 'db_view_dashboard':
      return <LayoutDashboard {...iconProps} />;
    case 'db_view_custom':
      return <SquareCode {...iconProps} />;
    case 'image':
      return <Image {...iconProps} />;
    case 'video':
      return <Film {...iconProps} />;
    case 'audio':
      return <AudioLines {...iconProps} />;
    case 'file':
      return <Paperclip {...iconProps} />;
    case 'pdf':
      return <FileSpreadsheet {...iconProps} />;
    case 'bookmark':
      return <Bookmark {...iconProps} />;
    case 'embed':
      return <Globe {...iconProps} />;
    case 'html':
      return <FileCode2 {...iconProps} />;
    case 'simple_table':
      return <Table2 {...iconProps} />;
    case 'columns_2':
      return <Columns2 {...iconProps} />;
    case 'columns_3':
      return <Columns3 {...iconProps} />;
    case 'columns_4':
    case 'columns_5':
      return <Columns4 {...iconProps} />;
    case 'tabs':
      return <PanelTop {...iconProps} />;
    case 'today':
      return <CalendarDays {...iconProps} />;
    case 'remind':
      return <Bell {...iconProps} />;
    case 'emoji':
      return <Smile {...iconProps} />;
    case 'inline_equation':
    case 'block_equation':
      return <Sigma {...iconProps} />;
    case 'button':
      return <MousePointerClick {...iconProps} />;
    case 'code_block':
      return <Code2 {...iconProps} />;
    case 'mermaid':
      return <GitBranch {...iconProps} />;
    case 'synced_block':
      return <RefreshCw {...iconProps} />;
    case 'table_of_contents':
      return <ListTree {...iconProps} />;
    case 'breadcrumb':
      return <ChevronRight {...iconProps} />;
    default:
      return <Sparkles {...iconProps} />;
  }
}

function renderPreviewSchematic(
  item: SlashCommandItem,
  theme: 'light' | 'dark',
  t: Translate,
  tSource: (source: string) => string,
) {
  if (item.category === 'Colors') {
    const entry = NOTION_COLOR_PALETTE.find(
      (c) => c.hue === item.colorHue || c.backgroundKey === item.backgroundColor,
    );
    const isBg = Boolean(item.backgroundColor);
    return (
      <div
        className="flex h-20 items-center justify-center rounded-md border text-base font-semibold"
        style={{
          borderColor: 'var(--yesson-border)',
          color:
            !isBg && entry
              ? theme === 'dark'
                ? entry.darkText
                : entry.lightText
              : 'var(--yesson-text)',
          backgroundColor:
            isBg && entry
              ? theme === 'dark'
                ? entry.darkBg
                : entry.lightBg
              : 'var(--yesson-bg-subtle)',
        }}
      >
        Aa Bb Cc
      </div>
    );
  }

  if (item.id.startsWith('columns_')) {
    const cols = Number(item.id.split('_')[1] ?? 2);
    return (
      <div
        className="grid h-20 gap-1.5 rounded-md border p-2"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        {Array.from({ length: cols }).map((_, idx) => (
          <div
            key={idx}
            className="flex flex-col gap-1 rounded p-1"
            style={{ backgroundColor: 'var(--yesson-bg)' }}
          >
            <div className="h-1.5 w-3/4 rounded bg-current opacity-20" />
            <div className="h-1.5 w-full rounded bg-current opacity-15" />
            <div className="h-1.5 w-2/3 rounded bg-current opacity-10" />
          </div>
        ))}
      </div>
    );
  }

  if (item.id.startsWith('heading_') || item.id.startsWith('toggle_heading_')) {
    const level = Number(item.id.slice(-1)) || 1;
    const sizeCls =
      level === 1
        ? 'text-lg font-bold'
        : level === 2
          ? 'text-base font-semibold'
          : 'text-sm font-semibold';
    return (
      <div
        className="flex h-20 flex-col justify-center gap-1 rounded-md border px-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className={sizeCls}>
          {t('editor.valueHeadingLevel', {
            value: item.id.startsWith('toggle_') ? '▸ ' : '',
            level,
          })}
        </div>
        <div className="h-1.5 w-4/5 rounded bg-current opacity-15" />
      </div>
    );
  }

  return (
    <div
      className="flex h-20 flex-col items-center justify-center gap-1.5 rounded-md border px-3 text-center"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-subtle)',
      }}
    >
      <div
        className="flex h-8 w-8 items-center justify-center rounded-md border"
        style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
      >
        {renderCommandIcon(item, theme)}
      </div>
      <div className="text-[11px] font-medium opacity-80">
        {getSlashItemText(item, t, tSource).label}
      </div>
    </div>
  );
}

/**
 * 2026 Notion `/` Slash Menu Popover (SDD-06 §4; strictly zero AI commands per R1):
 * - 324px wide, 32px compact single-line rows with monochrome Lucide icons + right-aligned Markdown hints
 * - Portal-rendered with viewport collision clamping/flipping, outside-click & Escape dismissal
 * - Floating right-side hover/selection preview card + sticky `Close menu   esc` footer
 */
export function SlashMenuPopover({
  editor,
  menuState,
  position,
  selectedIndex,
  theme = 'light',
  onSelectIndex,
  onExecuteCommand,
}: SlashMenuPopoverProps) {
  const { t, tSource } = useI18n();
  const portalId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);

  // Dismiss immediately on outside pointerdown or Escape (never stuck behind modals/pickers)
  useEffect(() => {
    if (!menuState.active) return;

    const unregisterEscape = pushEscapeHandler(`slash-${portalId}`, () => {
      editor.commands.dismissSlashMenu();
    });

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (listRef.current && listRef.current.contains(target)) return;
      if (previewRef.current && previewRef.current.contains(target)) return;
      editor.commands.dismissSlashMenu();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [editor, menuState.active, portalId]);

  // Keep keyboard-selected row visible strictly inside the menu container (above sticky footer)
  useEffect(() => {
    if (!menuState.active) return;
    const container = listRef.current;
    if (!container) return;
    const selectedEl = container.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selectedEl) return;
    const containerRect = container.getBoundingClientRect();
    const itemRect = selectedEl.getBoundingClientRect();
    const footerHeight = 34;
    const padding = 4;
    if (itemRect.bottom + padding > containerRect.bottom - footerHeight) {
      container.scrollTop += itemRect.bottom + padding - (containerRect.bottom - footerHeight);
    } else if (itemRect.top - padding < containerRect.top) {
      container.scrollTop -= containerRect.top - (itemRect.top - padding);
    }
  }, [menuState.active, selectedIndex, menuState.items]);

  const grouped = useMemo(() => {
    if (!menuState.active) return [];
    return getSlashCategoryGroups(menuState.items, menuState.query);
  }, [menuState.active, menuState.items, menuState.query]);

  // Flatten items in exact rendered category order so keyboard index matches DOM row 1:1
  const orderedItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

  if (!menuState.active || typeof document === 'undefined') return null;

  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const menuPos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 2,
      bottom: position.top + 22,
      width: 2,
      height: 22,
    },
    floating: { width: MENU_WIDTH, height: MENU_MAX_HEIGHT },
    viewport: { width: viewportW, height: viewportH },
    side: 'bottom',
    align: 'start',
    sideOffset: 4,
    padding: 8,
  });

  const activeItem = orderedItems[selectedIndex] ?? orderedItems[0] ?? null;

  // Place preview card to the right of the menu, flipping left if insufficient horizontal space
  const fitsRight = menuPos.left + MENU_WIDTH + 8 + PREVIEW_WIDTH + 8 <= viewportW;
  const previewLeft = fitsRight
    ? menuPos.left + MENU_WIDTH + 8
    : Math.max(8, menuPos.left - PREVIEW_WIDTH - 8);
  const showPreview = Boolean(activeItem) && viewportW >= MENU_WIDTH + PREVIEW_WIDTH + 32;

  let runningIndex = 0;

  return createPortal(
    <>
      <div
        ref={listRef}
        data-testid="slash-menu-popover"
        role="listbox"
        aria-label={t('editor.insertBlock2')}
        className="yesson-animate-popover-in fixed z-[var(--yesson-z-popover,65)] flex flex-col overflow-y-auto rounded-[10px] border text-xs outline-none"
        style={{
          top: menuPos.top,
          left: menuPos.left,
          width: MENU_WIDTH,
          maxHeight: Math.min(MENU_MAX_HEIGHT, menuPos.maxHeight),
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
          boxShadow: 'var(--yesson-shadow-popover)',
        }}
        onMouseDown={(e) => e.preventDefault()}
      >
        <div className="flex-1 p-1.5 pb-2">
          {orderedItems.length === 0 ? (
            <div
              className="px-3 py-6 text-center text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('editor.noResults')}
            </div>
          ) : (
            grouped.map((group, groupIdx) => (
              <div
                key={group.category}
                className={groupIdx > 0 ? 'mt-1.5 border-t pt-1.5' : ''}
                style={groupIdx > 0 ? { borderColor: 'var(--yesson-border-subtle)' } : undefined}
              >
                <div
                  data-testid={`slash-category-${group.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  className="px-2 py-1 text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {tSource(group.category)}
                </div>
                {group.items.map((item: SlashCommandItem) => {
                  const itemIndex = runningIndex;
                  runningIndex += 1;
                  const isSelected = itemIndex === selectedIndex;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-testid={`slash-option-${item.id}`}
                      className="flex h-8 w-full items-center gap-2.5 rounded-[6px] px-2 text-left text-[13px] transition-colors cursor-pointer"
                      style={{
                        backgroundColor: isSelected ? 'var(--yesson-bg-hover)' : 'transparent',
                        color: 'var(--yesson-text)',
                      }}
                      onMouseEnter={() => onSelectIndex(itemIndex)}
                      onClick={() => {
                        if (onExecuteCommand?.(item.id)) return;
                        editor.commands.executeSlashCommand(item.id);
                      }}
                    >
                      {renderCommandIcon(item, theme)}
                      <span className="min-w-0 flex-1 truncate font-normal">
                        {getSlashItemText(item, t, tSource).label}
                      </span>
                      {item.shortcutHint && (
                        <span
                          className="shrink-0 font-mono text-[11px]"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          {item.shortcutHint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Sticky 2026 Notion footer */}
        <div
          data-testid="slash-menu-footer"
          className="sticky bottom-0 z-10 flex items-center justify-between border-t px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <button
            type="button"
            className="hover:underline cursor-pointer"
            onClick={() => editor.commands.dismissSlashMenu()}
          >
            {t('editor.closeMenu')}
          </button>
          <kbd
            className="rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
          >
            esc
          </kbd>
        </div>
      </div>

      {/* Floating Right-Side Hover/Selection Preview Card */}
      {showPreview && activeItem && (
        <div
          ref={previewRef}
          data-testid="slash-preview-card"
          className="yesson-animate-fade-in fixed z-[var(--yesson-z-popover,65)] rounded-[10px] border p-2.5 text-xs pointer-events-none select-none"
          style={{
            top: menuPos.top,
            left: previewLeft,
            width: PREVIEW_WIDTH,
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          {renderPreviewSchematic(activeItem, theme, t, tSource)}
          <div className="mt-2 font-medium text-[12px] leading-snug">
            {getSlashItemText(activeItem, t, tSource).label}
          </div>
          <div
            className="mt-0.5 text-[11px] leading-relaxed"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {getSlashItemText(activeItem, t, tSource).description}
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
