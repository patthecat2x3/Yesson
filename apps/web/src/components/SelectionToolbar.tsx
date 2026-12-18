import {
  type Editor,
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  type NotionColorHue,
} from '@yesson/editor';
import { useEffect, useState } from 'react';
import { saveLastUsedColor } from '../lib/shortcuts';

interface SelectionToolbarProps {
  editor: Editor;
  position: { top: number; left: number };
  theme: 'light' | 'dark';
  openLinkTrigger?: number;
  canComment?: boolean | undefined;
  readOnlyCanComment?: boolean | undefined;
  onStartInlineComment?: (() => void) | undefined;
}

type OpenSubmenu = 'none' | 'turnInto' | 'link' | 'color' | 'equation';

const TURN_INTO_OPTIONS: ReadonlyArray<{
  id: string;
  label: string;
  apply: (editor: Editor) => void;
}> = [
  { id: 'paragraph', label: 'Text', apply: (e) => e.chain().focus().setParagraph().run() },
  { id: 'h1', label: 'Heading 1', apply: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', apply: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', apply: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'h4', label: 'Heading 4', apply: (e) => e.chain().focus().setHeading({ level: 4 }).run() },
  {
    id: 'th1',
    label: 'Toggle heading 1',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 1 }).run(),
  },
  {
    id: 'th2',
    label: 'Toggle heading 2',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 2 }).run(),
  },
  {
    id: 'th3',
    label: 'Toggle heading 3',
    apply: (e) => e.chain().focus().insertToggleHeading({ level: 3 }).run(),
  },
  { id: 'todo', label: 'To-do list', apply: (e) => e.chain().focus().toggleTaskList().run() },
  { id: 'bullet', label: 'Bulleted list', apply: (e) => e.chain().focus().toggleBulletList().run() },
  { id: 'ordered', label: 'Numbered list', apply: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: 'toggle', label: 'Toggle list', apply: (e) => e.chain().focus().insertToggle().run() },
  { id: 'quote', label: 'Quote', apply: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'callout', label: 'Callout', apply: (e) => e.chain().focus().insertCallout().run() },
  { id: 'code', label: 'Code', apply: (e) => e.chain().focus().toggleCodeBlock().run() },
];

function currentBlockLabel(editor: Editor): string {
  if (editor.isActive('heading', { level: 1 })) return 'Heading 1';
  if (editor.isActive('heading', { level: 2 })) return 'Heading 2';
  if (editor.isActive('heading', { level: 3 })) return 'Heading 3';
  if (editor.isActive('heading', { level: 4 })) return 'Heading 4';
  if (editor.isActive('taskList')) return 'To-do';
  if (editor.isActive('bulletList')) return 'Bulleted list';
  if (editor.isActive('orderedList')) return 'Numbered list';
  if (editor.isActive('blockquote')) return 'Quote';
  if (editor.isActive('callout')) return 'Callout';
  if (editor.isActive('toggleHeading')) return 'Toggle H';
  if (editor.isActive('toggle')) return 'Toggle';
  if (editor.isActive('codeBlock')) return 'Code';
  return 'Text';
}

/**
 * Floating selection bubble toolbar matching Notion's exact order (SDD-01 §2.2):
 * Turn into | Bold | Italic | Underline | Strike | Code | Inline Equation | Link | Color
 * Strictly zero AI commands/buttons per R1.
 */
export function SelectionToolbar({
  editor,
  position,
  theme,
  openLinkTrigger = 0,
  canComment = true,
  readOnlyCanComment = false,
  onStartInlineComment,
}: SelectionToolbarProps) {
  const [submenu, setSubmenu] = useState<OpenSubmenu>('none');
  const [linkUrl, setLinkUrl] = useState('');
  const [latexInput, setLatexInput] = useState('');

  useEffect(() => {
    if (openLinkTrigger > 0) {
      const existing = (editor.getAttributes('link')['href'] as string | undefined) ?? '';
      setLinkUrl(existing);
      setSubmenu('link');
    }
  }, [editor, openLinkTrigger]);

  const toggleSubmenu = (next: OpenSubmenu) => {
    if (submenu === next) {
      setSubmenu('none');
      return;
    }
    if (next === 'link') {
      const existing = (editor.getAttributes('link')['href'] as string | undefined) ?? '';
      setLinkUrl(existing);
    } else if (next === 'equation') {
      const { from, to } = editor.state.selection;
      setLatexInput(editor.state.doc.textBetween(from, to, ' ') || 'E = mc^2');
    }
    setSubmenu(next);
  };

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (trimmed.length === 0) {
      editor.chain().focus().unsetLink().run();
    } else {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    setSubmenu('none');
  };

  const applyEquation = () => {
    const trimmed = latexInput.trim();
    if (trimmed.length > 0) {
      editor.chain().focus().insertInlineEquation(trimmed).run();
    }
    setSubmenu('none');
  };

  const activeBtnClass = 'bg-blue-500/15 text-blue-600 dark:text-blue-400';
  const baseBtnClass =
    'px-2 py-1 text-xs font-medium rounded hover:bg-neutral-500/10 transition-colors cursor-pointer';

  return (
    <div
      data-testid="selection-toolbar"
      role="toolbar"
      aria-label="Text formatting toolbar"
      className="fixed z-50 flex flex-col gap-1"
      style={{
        top: Math.max(8, position.top - 48),
        left: Math.max(8, position.left),
      }}
      onMouseDown={(e) => {
        // Prevent losing ProseMirror text selection when clicking toolbar buttons
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      <div
        className="flex items-center gap-0.5 rounded-lg border px-1.5 py-1 shadow-lg"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
      >
        {canComment && onStartInlineComment && (
          <button
            type="button"
            data-testid="selection-comment-btn"
            title="Add inline comment"
            className={`${baseBtnClass} flex items-center gap-1 ${readOnlyCanComment ? '' : 'border-r pr-2 mr-0.5'}`}
            style={readOnlyCanComment ? undefined : { borderColor: 'var(--yesson-border)' }}
            onClick={() => onStartInlineComment()}
          >
            <span>💬</span>
            <span>Comment</span>
          </button>
        )}

        {!readOnlyCanComment && (
          <>
        {/* 1. Turn into */}
        <button
          type="button"
          data-testid="toolbar-turn-into"
          className={`${baseBtnClass} flex items-center gap-1 border-r pr-2 mr-0.5`}
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => toggleSubmenu('turnInto')}
        >
          <span>{currentBlockLabel(editor)}</span>
          <span className="text-[10px] opacity-60">▾</span>
        </button>

        {/* 2. Bold */}
        <button
          type="button"
          data-testid="toolbar-bold"
          aria-pressed={editor.isActive('bold')}
          title="Bold (Ctrl+B)"
          className={`${baseBtnClass} font-bold ${editor.isActive('bold') ? activeBtnClass : ''}`}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          B
        </button>

        {/* 3. Italic */}
        <button
          type="button"
          data-testid="toolbar-italic"
          aria-pressed={editor.isActive('italic')}
          title="Italic (Ctrl+I)"
          className={`${baseBtnClass} italic ${editor.isActive('italic') ? activeBtnClass : ''}`}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          I
        </button>

        {/* 4. Underline */}
        <button
          type="button"
          data-testid="toolbar-underline"
          aria-pressed={editor.isActive('underline')}
          title="Underline (Ctrl+U)"
          className={`${baseBtnClass} underline ${editor.isActive('underline') ? activeBtnClass : ''}`}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          U
        </button>

        {/* 5. Strike */}
        <button
          type="button"
          data-testid="toolbar-strike"
          aria-pressed={editor.isActive('strike')}
          title="Strikethrough (Ctrl+Shift+S)"
          className={`${baseBtnClass} line-through ${editor.isActive('strike') ? activeBtnClass : ''}`}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          S
        </button>

        {/* 6. Inline Code */}
        <button
          type="button"
          data-testid="toolbar-code"
          aria-pressed={editor.isActive('code')}
          title="Inline code (Ctrl+E)"
          className={`${baseBtnClass} font-mono ${editor.isActive('code') ? activeBtnClass : ''}`}
          onClick={() => editor.chain().focus().toggleCode().run()}
        >
          {'<>'}
        </button>

        {/* 7. Inline Equation stub */}
        <button
          type="button"
          data-testid="toolbar-equation"
          title="Inline equation"
          className={`${baseBtnClass} font-serif ${submenu === 'equation' ? activeBtnClass : ''}`}
          onClick={() => toggleSubmenu('equation')}
        >
          √x
        </button>

        {/* 8. Link */}
        <button
          type="button"
          data-testid="toolbar-link"
          aria-pressed={editor.isActive('link')}
          title="Link (Ctrl+K)"
          className={`${baseBtnClass} ${editor.isActive('link') ? activeBtnClass : ''}`}
          onClick={() => toggleSubmenu('link')}
        >
          Link
        </button>

        {/* 9. Text & Background Color palette */}
        <button
          type="button"
          data-testid="toolbar-color"
          title="Text & Background Color"
          className={`${baseBtnClass} flex items-center gap-0.5 ${submenu === 'color' ? activeBtnClass : ''}`}
          onClick={() => toggleSubmenu('color')}
        >
          <span className="font-semibold">A</span>
          <span className="text-[10px] opacity-60">▾</span>
        </button>
          </>
        )}
      </div>

      {/* Turn Into Dropdown */}
      {submenu === 'turnInto' && (
        <div
          data-testid="toolbar-turn-into-menu"
          className="w-52 max-h-64 overflow-y-auto rounded-lg border p-1 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-wide opacity-60">
            Turn into
          </div>
          {TURN_INTO_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`turn-into-${opt.id}`}
              className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                opt.apply(editor);
                setSubmenu('none');
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Link Popover */}
      {submenu === 'link' && (
        <div
          data-testid="toolbar-link-popover"
          className="flex items-center gap-1.5 rounded-lg border p-2 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <input
            type="url"
            data-testid="toolbar-link-input"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              }
            }}
            placeholder="https://example.com"
            className="w-52 rounded border px-2 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
            autoFocus
          />
          <button
            type="button"
            data-testid="toolbar-link-apply"
            className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            onClick={applyLink}
          >
            Apply
          </button>
        </div>
      )}

      {/* Inline Equation Stub Popover */}
      {submenu === 'equation' && (
        <div
          data-testid="toolbar-equation-popover"
          className="flex items-center gap-1.5 rounded-lg border p-2 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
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
              }
            }}
            placeholder="E = mc^2"
            className="w-48 rounded border px-2 py-1 font-mono text-xs outline-none"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
            autoFocus
          />
          <button
            type="button"
            data-testid="toolbar-equation-apply"
            className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            onClick={applyEquation}
          >
            Done
          </button>
        </div>
      )}

      {/* 10-Hue Text & Background Color Palette */}
      {submenu === 'color' && (
        <div
          data-testid="toolbar-color-palette"
          className="w-60 rounded-lg border p-2 shadow-xl space-y-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div>
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wide opacity-60">
              Text color
            </div>
            <div className="grid grid-cols-5 gap-1">
              {NOTION_COLOR_PALETTE.map((entry) => (
                <button
                  key={`text-${entry.hue}`}
                  type="button"
                  data-testid={`text-color-${entry.hue}`}
                  title={`${entry.label} text`}
                  className="flex h-7 items-center justify-center rounded border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: theme === 'dark' ? entry.darkText : entry.lightText,
                  }}
                  onClick={() => {
                    const hue = entry.hue as NotionColorHue;
                    editor.chain().focus().setTextColor(hue).run();
                    saveLastUsedColor({ kind: 'text', value: hue });
                    setSubmenu('none');
                  }}
                >
                  A
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wide opacity-60">
              Background color
            </div>
            <div className="grid grid-cols-5 gap-1">
              {NOTION_COLOR_PALETTE.map((entry) => (
                <button
                  key={`bg-${entry.backgroundKey}`}
                  type="button"
                  data-testid={`bg-color-${entry.backgroundKey}`}
                  title={`${entry.label} background`}
                  className="flex h-7 items-center justify-center rounded border text-xs font-semibold hover:scale-105 transition-transform cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: theme === 'dark' ? entry.darkBg : entry.lightBg,
                  }}
                  onClick={() => {
                    const bg = entry.backgroundKey as NotionBackgroundColor;
                    editor.chain().focus().setBackgroundColor(bg).run();
                    saveLastUsedColor({ kind: 'background', value: bg });
                    setSubmenu('none');
                  }}
                >
                  A
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
