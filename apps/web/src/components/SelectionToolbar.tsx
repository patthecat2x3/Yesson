import {
  type Editor,
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  type NotionColorHue,
} from '@yesson/editor';
import { computeAnchoredPosition, pushEscapeHandler, Tooltip } from '@yesson/ui';
import {
  ChevronDown,
  Code,
  FileText,
  Languages,
  Link2,
  MessageSquare,
  MoreHorizontal,
  PenLine,
  RemoveFormatting,
  Sigma,
  SmilePlus,
  Strikethrough,
  Underline,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveLastUsedColor } from '../lib/shortcuts';
import type { WorkspacePageSummary } from './BlockActionMenu';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey, Translate } from '../lib/i18n/types';

export interface RecentColorEntry {
  kind: 'text' | 'background';
  hue: NotionColorHue;
  value: NotionColorHue | NotionBackgroundColor;
}

const RECENT_COLORS_KEY = 'yesson:recent-colors';

export function loadRecentColors(): RecentColorEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_COLORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentColorEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function pushRecentColor(entry: RecentColorEntry): RecentColorEntry[] {
  const existing = loadRecentColors().filter(
    (item) => !(item.kind === entry.kind && item.value === entry.value),
  );
  const next = [entry, ...existing].slice(0, 5);
  try {
    window.localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

interface SelectionToolbarProps {
  editor: Editor;
  position: { top: number; left: number };
  theme: 'light' | 'dark';
  pages?: readonly WorkspacePageSummary[];
  openLinkTrigger?: number;
  canComment?: boolean | undefined;
  readOnlyCanComment?: boolean | undefined;
  suggestingMode?: boolean | undefined;
  onStartInlineComment?: (() => void) | undefined;
  onToggleSuggestingMode?: (() => void) | undefined;
  onTranslate?: (() => void) | undefined;
  onQuickReaction?: ((emoji: string) => void) | undefined;
}

type OpenSubmenu = 'none' | 'turnInto' | 'link' | 'color' | 'equation' | 'reaction' | 'more';

const TURN_INTO_OPTIONS: ReadonlyArray<{
  id: string;
  label: MessageKey;
  apply: (editor: Editor) => void;
}> = [
  {
    id: 'paragraph',
    label: 'databases.propertyType.text',
    apply: (e) => e.chain().focus().setParagraph().run(),
  },
  {
    id: 'h1',
    label: 'editor.heading1',
    apply: (e) => e.chain().focus().setHeading({ level: 1 }).run(),
  },
  {
    id: 'h2',
    label: 'editor.heading2',
    apply: (e) => e.chain().focus().setHeading({ level: 2 }).run(),
  },
  {
    id: 'h3',
    label: 'editor.heading3',
    apply: (e) => e.chain().focus().setHeading({ level: 3 }).run(),
  },
  {
    id: 'h4',
    label: 'editor.heading4',
    apply: (e) => e.chain().focus().setHeading({ level: 4 }).run(),
  },
  {
    id: 'th1',
    label: 'editor.toggleHeading1',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 1 }).run(),
  },
  {
    id: 'th2',
    label: 'editor.toggleHeading2',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 2 }).run(),
  },
  {
    id: 'th3',
    label: 'editor.toggleHeading3',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 3 }).run(),
  },
  { id: 'todo', label: 'editor.toDoList', apply: (e) => e.chain().focus().toggleTaskList().run() },
  {
    id: 'bullet',
    label: 'editor.bulletedList',
    apply: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: 'ordered',
    label: 'editor.numberedList',
    apply: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: 'toggle',
    label: 'editor.toggleList',
    apply: (e) => e.chain().focus().insertToggle().run(),
  },
  { id: 'quote', label: 'editor.quote', apply: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'callout', label: 'common.callout', apply: (e) => e.chain().focus().insertCallout().run() },
  { id: 'code', label: 'editor.code', apply: (e) => e.chain().focus().toggleCodeBlock().run() },
];

const QUICK_REACTIONS = ['👍', '❤️', '🎉', '🔥', '👀', '✅', '💡', '🚀'] as const;

function currentBlockLabel(editor: Editor, t: Translate): string {
  if (editor.isActive('heading', { level: 1 })) return t('editor.heading1');
  if (editor.isActive('heading', { level: 2 })) return t('editor.heading2');
  if (editor.isActive('heading', { level: 3 })) return t('editor.heading3');
  if (editor.isActive('heading', { level: 4 })) return t('editor.heading4');
  if (editor.isActive('taskList')) return t('common.toDo');
  if (editor.isActive('bulletList')) return t('editor.bulletedList');
  if (editor.isActive('orderedList')) return t('editor.numberedList');
  if (editor.isActive('blockquote')) return t('editor.quote');
  if (editor.isActive('callout')) return t('common.callout');
  if (editor.isActive('toggleHeading')) return t('editor.toggleHeading');
  if (editor.isActive('toggle')) return t('editor.toggle');
  if (editor.isActive('codeBlock')) return t('editor.code');
  return t('editor.normalText');
}

/**
 * 2026 Notion Stacked Floating Selection Toolbar (SDD-06 §4; strictly zero AI per R1):
 * - Row 1: Normal text ▾ | A ▾ | B | I | U | Tx (clear formatting)
 * - Row 2: Link (internal pages + URL) | S | <> | √x | ··· | Comment | Reaction | Suggest edits
 */
export function SelectionToolbar({
  editor,
  position,
  theme,
  pages = [],
  openLinkTrigger = 0,
  canComment = true,
  readOnlyCanComment = false,
  suggestingMode = false,
  onStartInlineComment,
  onToggleSuggestingMode,
  onTranslate,
  onQuickReaction,
}: SelectionToolbarProps) {
  const { t, tSource } = useI18n();
  const portalId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [submenu, setSubmenu] = useState<OpenSubmenu>('none');
  const [linkQuery, setLinkQuery] = useState('');
  const [latexInput, setLatexInput] = useState('');
  const [recentColors, setRecentColors] = useState<RecentColorEntry[]>(() => loadRecentColors());

  useEffect(() => {
    if (openLinkTrigger > 0) {
      const existing = (editor.getAttributes('link')['href'] as string | undefined) ?? '';
      setLinkQuery(existing);
      setSubmenu('link');
    }
  }, [editor, openLinkTrigger]);

  // Dismiss open submenus on outside pointerdown or Escape
  useEffect(() => {
    if (submenu === 'none') return;
    const unregisterEscape = pushEscapeHandler(`sel-sub-${portalId}`, () => setSubmenu('none'));
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setSubmenu('none');
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [portalId, submenu]);

  const filteredPages = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    if (!q) return pages.slice(0, 6);
    if (/^https?:\/\//i.test(q) || q.startsWith('?page=')) return [];
    return pages
      .filter((p) => (p.title || t('common.untitled')).toLowerCase().includes(q))
      .slice(0, 6);
  }, [linkQuery, pages, t]);

  const toggleSubmenu = (next: OpenSubmenu) => {
    if (submenu === next) {
      setSubmenu('none');
      return;
    }
    if (next === 'link') {
      const existing = (editor.getAttributes('link')['href'] as string | undefined) ?? '';
      setLinkQuery(existing);
    } else if (next === 'equation') {
      const { from, to } = editor.state.selection;
      setLatexInput(editor.state.doc.textBetween(from, to, ' ') || 'E = mc^2');
    } else if (next === 'color') {
      setRecentColors(loadRecentColors());
    }
    setSubmenu(next);
  };

  const applyExternalLink = () => {
    const trimmed = linkQuery.trim();
    if (trimmed.length === 0) {
      editor.chain().focus().unsetLink().run();
    } else if (trimmed.startsWith('?page=')) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    } else {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    setSubmenu('none');
  };

  const applyInternalPageLink = (page: WorkspacePageSummary) => {
    const href = `?page=${encodeURIComponent(page.id)}`;
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setSubmenu('none');
  };

  const applyEquation = () => {
    const trimmed = latexInput.trim();
    if (trimmed.length > 0) {
      editor.chain().focus().insertInlineEquation(trimmed).run();
    }
    setSubmenu('none');
  };

  const handleClearFormatting = () => {
    editor.chain().focus().unsetAllMarks().run();
    setSubmenu('none');
  };

  const applyTextColor = (hue: NotionColorHue) => {
    editor.chain().focus().setTextColor(hue).run();
    saveLastUsedColor({ kind: 'text', value: hue });
    if (hue !== 'default') {
      setRecentColors(pushRecentColor({ kind: 'text', hue, value: hue }));
    }
    setSubmenu('none');
  };

  const applyBgColor = (hue: NotionColorHue, bg: NotionBackgroundColor) => {
    editor.chain().focus().setBackgroundColor(bg).run();
    saveLastUsedColor({ kind: 'background', value: bg });
    if (bg !== 'default_background') {
      setRecentColors(pushRecentColor({ kind: 'background', hue, value: bg }));
    }
    setSubmenu('none');
  };

  if (typeof document === 'undefined') return null;

  const floatingWidth = (readOnlyCanComment ? 250 : 340) + (onTranslate ? 30 : 0);
  const floatingHeight = readOnlyCanComment ? 38 : 74;
  const pos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 80,
      bottom: position.top + 22,
      width: 80,
      height: 22,
    },
    floating: { width: floatingWidth, height: floatingHeight },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    side: 'top',
    align: 'start',
    sideOffset: 8,
    padding: 8,
  });

  const activeBtnClass = 'bg-[#2383e2]/15 text-[#2383e2]';
  const baseBtnClass =
    'inline-flex h-7 items-center justify-center rounded-[5px] px-2 text-xs font-medium yesson-hover transition-colors cursor-pointer';

  return createPortal(
    <div
      ref={rootRef}
      data-testid="selection-toolbar"
      role="toolbar"
      aria-label={t('editor.textFormattingToolbar')}
      className="yesson-animate-popover-in fixed z-[var(--yesson-z-popover,65)] flex flex-col gap-1.5"
      style={{
        top: pos.top,
        left: pos.left,
      }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      {/* Unified 2026 Notion Stacked Floating Card */}
      <div
        className="flex flex-col rounded-[10px] border p-1"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
          boxShadow: 'var(--yesson-shadow-popover)',
        }}
      >
        {!readOnlyCanComment && (
          <div className="flex items-center gap-0.5">
            {/* Normal text > */}
            <button
              type="button"
              data-testid="toolbar-turn-into"
              className={`${baseBtnClass} gap-1 pr-1.5`}
              onClick={() => toggleSubmenu('turnInto')}
            >
              <span className="max-w-[96px] truncate">{currentBlockLabel(editor, t)}</span>
              <ChevronDown size={12} className="opacity-60" />
            </button>

            <span className="mx-0.5 h-4 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

            {/* Color A */}
            <Tooltip content={t('editor.textAndBackgroundColor')} side="top">
              <button
                type="button"
                data-testid="toolbar-color"
                aria-label={t('editor.textAndBackgroundColor')}
                className={`${baseBtnClass} gap-0.5 px-1.5 ${submenu === 'color' ? activeBtnClass : ''}`}
                onClick={() => toggleSubmenu('color')}
              >
                <span className="font-semibold">A</span>
                <ChevronDown size={11} className="opacity-60" />
              </button>
            </Tooltip>

            {/* Bold */}
            <Tooltip content={t('editor.boldCtrlB')} side="top">
              <button
                type="button"
                data-testid="toolbar-bold"
                aria-label={t('editor.bold')}
                aria-pressed={editor.isActive('bold')}
                className={`${baseBtnClass} w-7 px-0 font-bold ${editor.isActive('bold') ? activeBtnClass : ''}`}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                B
              </button>
            </Tooltip>

            {/* Italic */}
            <Tooltip content={t('editor.italicCtrlI')} side="top">
              <button
                type="button"
                data-testid="toolbar-italic"
                aria-label={t('editor.italic')}
                aria-pressed={editor.isActive('italic')}
                className={`${baseBtnClass} w-7 px-0 italic font-serif ${editor.isActive('italic') ? activeBtnClass : ''}`}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                I
              </button>
            </Tooltip>

            {/* Underline */}
            <Tooltip content={t('editor.underlineCtrlU')} side="top">
              <button
                type="button"
                data-testid="toolbar-underline"
                aria-label={t('editor.underline')}
                aria-pressed={editor.isActive('underline')}
                className={`${baseBtnClass} w-7 px-0 ${editor.isActive('underline') ? activeBtnClass : ''}`}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
              >
                <Underline size={13} />
              </button>
            </Tooltip>

            {/* Clear formatting (Tx) */}
            <Tooltip content={t('editor.clearFormatting')} side="top">
              <button
                type="button"
                data-testid="toolbar-clear-formatting"
                aria-label={t('editor.clearFormatting')}
                className={`${baseBtnClass} w-7 px-0`}
                onClick={handleClearFormatting}
              >
                <RemoveFormatting size={13} />
              </button>
            </Tooltip>
          </div>
        )}

        {/* Row 2: Secondary Marks & Collaboration Actions (Zero AI) */}
        <div
          className={`flex items-center gap-0.5 ${!readOnlyCanComment ? 'mt-0.5 border-t pt-0.5' : ''}`}
          style={!readOnlyCanComment ? { borderColor: 'var(--yesson-border-subtle)' } : undefined}
        >
          {!readOnlyCanComment && (
            <>
              {/* Link */}
              <Tooltip content={t('editor.linkCtrlK')} side="top">
                <button
                  type="button"
                  data-testid="toolbar-link"
                  aria-pressed={editor.isActive('link')}
                  className={`${baseBtnClass} gap-1 px-1.5 ${editor.isActive('link') || submenu === 'link' ? activeBtnClass : ''}`}
                  onClick={() => toggleSubmenu('link')}
                >
                  <Link2 size={13} />
                  <span>{t('common.link')}</span>
                </button>
              </Tooltip>

              {/* Strike */}
              <Tooltip content={t('editor.strikethroughCtrlShiftS')} side="top">
                <button
                  type="button"
                  data-testid="toolbar-strike"
                  aria-label={t('editor.strikethrough')}
                  aria-pressed={editor.isActive('strike')}
                  className={`${baseBtnClass} w-7 px-0 ${editor.isActive('strike') ? activeBtnClass : ''}`}
                  onClick={() => editor.chain().focus().toggleStrike().run()}
                >
                  <Strikethrough size={13} />
                </button>
              </Tooltip>

              {/* Inline Code */}
              <Tooltip content={t('editor.inlineCodeCtrlE')} side="top">
                <button
                  type="button"
                  data-testid="toolbar-code"
                  aria-label={t('editor.inlineCode')}
                  aria-pressed={editor.isActive('code')}
                  className={`${baseBtnClass} w-7 px-0 ${editor.isActive('code') ? activeBtnClass : ''}`}
                  onClick={() => editor.chain().focus().toggleCode().run()}
                >
                  <Code size={13} />
                </button>
              </Tooltip>

              {/* Inline Equation */}
              <Tooltip content={t('editor.inlineEquation')} side="top">
                <button
                  type="button"
                  data-testid="toolbar-equation"
                  aria-label={t('editor.inlineEquation')}
                  className={`${baseBtnClass} w-7 px-0 ${submenu === 'equation' ? activeBtnClass : ''}`}
                  onClick={() => toggleSubmenu('equation')}
                >
                  <Sigma size={13} />
                </button>
              </Tooltip>

              {/* More (...) */}
              <Tooltip content={t('editor.moreActions')} side="top">
                <button
                  type="button"
                  data-testid="toolbar-more"
                  aria-label={t('editor.moreActions')}
                  className={`${baseBtnClass} w-7 px-0 ${submenu === 'more' ? activeBtnClass : ''}`}
                  onClick={() => toggleSubmenu('more')}
                >
                  <MoreHorizontal size={13} />
                </button>
              </Tooltip>

              {(canComment || onToggleSuggestingMode) && (
                <span
                  className="mx-0.5 h-4 w-px"
                  style={{ backgroundColor: 'var(--yesson-border)' }}
                />
              )}
            </>
          )}

          {/* Comment */}
          {canComment && onStartInlineComment && (
            <Tooltip content={t('editor.addInlineCommentCtrlShiftM')} side="top">
              <button
                type="button"
                data-testid="selection-comment-btn"
                className={`${baseBtnClass} gap-1 px-1.5`}
                onClick={() => onStartInlineComment()}
              >
                <MessageSquare size={13} />
                <span>{t('comments.comment')}</span>
              </button>
            </Tooltip>
          )}

          {/* Reaction */}
          {canComment && (
            <Tooltip content={t('comments.addReaction')} side="top">
              <button
                type="button"
                data-testid="selection-reaction-btn"
                aria-label={t('comments.addReaction')}
                className={`${baseBtnClass} w-7 px-0 ${submenu === 'reaction' ? activeBtnClass : ''}`}
                onClick={() => toggleSubmenu('reaction')}
              >
                <SmilePlus size={13} />
              </button>
            </Tooltip>
          )}

          {/* Suggest edits */}
          {canComment && onToggleSuggestingMode && (
            <Tooltip content={t('pageMenu.suggestEdits')} side="top">
              <button
                type="button"
                data-testid="selection-suggest-btn"
                aria-label={t('pageMenu.suggestEdits')}
                aria-pressed={suggestingMode}
                className={`${baseBtnClass} w-7 px-0`}
                style={
                  suggestingMode
                    ? {
                        backgroundColor: 'var(--yesson-status-ok-bg)',
                        color: 'var(--yesson-status-ok-fg)',
                      }
                    : undefined
                }
                onClick={() => onToggleSuggestingMode()}
              >
                <PenLine size={13} />
              </button>
            </Tooltip>
          )}

          {/* Translate: only when the workspace turned on a translation service */}
          {onTranslate && (
            <Tooltip content={t('translation.translateSelection')} side="top">
              <button
                type="button"
                data-testid="selection-translate-btn"
                aria-label={t('translation.translateSelection')}
                className={`${baseBtnClass} w-7 px-0`}
                onClick={onTranslate}
              >
                <Languages size={13} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Turn Into Dropdown */}
      {submenu === 'turnInto' && (
        <div
          data-testid="toolbar-turn-into-menu"
          className="yesson-animate-popover-in w-52 max-h-64 overflow-y-auto rounded-[10px] border p-1"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <div
            className="px-2 py-1 text-[11px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('editor.turnInto')}
          </div>
          {TURN_INTO_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`turn-into-${opt.id}`}
              className="w-full rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
              onClick={() => {
                opt.apply(editor);
                setSubmenu('none');
              }}
            >
              {t(opt.label)}
            </button>
          ))}
        </div>
      )}

      {/* Upgraded Link Popover (Search Internal Workspace Pages + External URLs) */}
      {submenu === 'link' && (
        <div
          data-testid="toolbar-link-popover"
          className="yesson-animate-popover-in w-72 rounded-[10px] border p-2 space-y-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-testid="toolbar-link-input"
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  applyExternalLink();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setSubmenu('none');
                }
              }}
              placeholder={t('editor.pasteLinkOrSearchPages')}
              className="min-w-0 flex-1 rounded-[6px] border px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
              autoFocus
            />
            <button
              type="button"
              data-testid="toolbar-link-apply"
              className="shrink-0 rounded-[6px] px-2.5 py-1 text-xs font-medium hover:brightness-95 cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
              onClick={applyExternalLink}
            >
              {t('security.apply')}
            </button>
          </div>

          {filteredPages.length > 0 && (
            <div className="border-t pt-1.5" style={{ borderColor: 'var(--yesson-border-subtle)' }}>
              <div
                className="px-1.5 pb-1 text-[10px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('editor.linkToPage')}
              </div>
              <div className="max-h-40 overflow-y-auto space-y-0.5">
                {filteredPages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`toolbar-link-page-${p.id}`}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
                    onClick={() => applyInternalPageLink(p)}
                  >
                    {p.icon ? (
                      <span className="text-sm">{p.icon}</span>
                    ) : (
                      <FileText size={13} className="opacity-60 shrink-0" />
                    )}
                    <span className="truncate">{p.title || t('common.untitled')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Inline Equation Popover */}
      {submenu === 'equation' && (
        <div
          data-testid="toolbar-equation-popover"
          className="flex items-center gap-1.5 rounded-[10px] border p-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <input
            type="text"
            data-testid="toolbar-equation-input"
            value={latexInput}
            onChange={(e) => setLatexInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyEquation();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSubmenu('none');
              }
            }}
            placeholder="E = mc^2"
            className="w-48 rounded-[6px] border px-2 py-1 font-mono text-xs outline-none focus:border-[#2383e2]"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
            autoFocus
          />
          <button
            type="button"
            data-testid="toolbar-equation-apply"
            className="rounded-[6px] px-2.5 py-1 text-xs font-medium hover:brightness-95 cursor-pointer"
            style={{
              backgroundColor: 'var(--yesson-accent-bg)',
              color: 'var(--yesson-accent-fg)',
            }}
            onClick={applyEquation}
          >
            {t('editor.done2')}
          </button>
        </div>
      )}

      {/* Quick Reaction Popover */}
      {submenu === 'reaction' && (
        <div
          data-testid="toolbar-reaction-popover"
          className="flex items-center gap-1 rounded-[10px] border px-2 py-1.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded-md text-sm yesson-hover cursor-pointer"
              onClick={() => {
                if (onQuickReaction) {
                  onQuickReaction(emoji);
                } else if (onStartInlineComment) {
                  onStartInlineComment();
                }
                setSubmenu('none');
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* More Menu (...) */}
      {submenu === 'more' && (
        <div
          data-testid="toolbar-more-menu"
          className="w-48 rounded-[10px] border p-1"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <button
            type="button"
            className="w-full rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
            onClick={() => {
              const { from, to } = editor.state.selection;
              const txt = editor.state.doc.textBetween(from, to, ' ');
              void navigator.clipboard?.writeText(txt);
              setSubmenu('none');
            }}
          >
            {t('editor.copySelectedText')}
          </button>
          <button
            type="button"
            className="w-full rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
            onClick={handleClearFormatting}
          >
            {t('editor.clearFormatting')}
          </button>
        </div>
      )}

      {/* Upgraded Color Dropdown: Recently Used + 10 Text + 10 Background Swatches */}
      {submenu === 'color' && (
        <div
          data-testid="toolbar-color-palette"
          className="w-60 rounded-[10px] border p-2.5 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          {recentColors.length > 0 && (
            <div data-testid="toolbar-color-recent">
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
                      key={`recent-${rc.kind}-${rc.value}`}
                      type="button"
                      title={
                        rc.kind === 'text'
                          ? t('editor.labelText', { label: tSource(entry.label) })
                          : t('editor.labelBackground', { label: tSource(entry.label) })
                      }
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
                          applyTextColor(rc.hue);
                        } else {
                          applyBgColor(rc.hue, rc.value as NotionBackgroundColor);
                        }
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
                  key={`text-${entry.hue}`}
                  content={t('editor.labelText', { label: tSource(entry.label) })}
                  side="bottom"
                  className="w-full"
                >
                  <button
                    type="button"
                    data-testid={`text-color-${entry.hue}`}
                    aria-label={t('editor.labelText', { label: tSource(entry.label) })}
                    className="flex h-7 w-full items-center justify-center rounded-[5px] border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: theme === 'dark' ? entry.darkText : entry.lightText,
                    }}
                    onClick={() => applyTextColor(entry.hue as NotionColorHue)}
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
              {t('editor.backgroundColor')}
            </div>
            <div className="grid grid-cols-5 gap-1">
              {NOTION_COLOR_PALETTE.map((entry) => (
                <Tooltip
                  key={`bg-${entry.backgroundKey}`}
                  content={t('editor.labelBackground', { label: tSource(entry.label) })}
                  side="bottom"
                  className="w-full"
                >
                  <button
                    type="button"
                    data-testid={`bg-color-${entry.backgroundKey}`}
                    aria-label={t('editor.labelBackground', { label: tSource(entry.label) })}
                    className="flex h-7 w-full items-center justify-center rounded-[5px] border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: theme === 'dark' ? entry.darkBg : entry.lightBg,
                    }}
                    onClick={() =>
                      applyBgColor(
                        entry.hue as NotionColorHue,
                        entry.backgroundKey as NotionBackgroundColor,
                      )
                    }
                  >
                    A
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
