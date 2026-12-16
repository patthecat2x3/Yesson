import {
  createYessonExtensions,
  Editor,
  type EmojiPickerState,
  type FindReplaceState,
  getEmojiPickerState,
  getFindReplaceState,
  Y,
} from '@yesson/editor';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { FindReplaceBar } from './FindReplaceBar';
import { SelectionToolbar } from './SelectionToolbar';

interface PageEditorProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const CALLOUT_ICONS = ['💡', '⚡', '📌', '⚠️', '✅', '🔥', '📝', '🚀'] as const;

export function PageEditor({ theme, onToggleTheme }: PageEditorProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [, setTick] = useState(0);
  const [pageTitle, setPageTitle] = useState('Untitled Page');
  const [findOpen, setFindOpen] = useState(false);
  const [selectionPos, setSelectionPos] = useState<{ top: number; left: number } | null>(null);
  const [emojiState, setEmojiState] = useState<EmojiPickerState>({
    active: false,
    query: '',
    from: 0,
    to: 0,
    items: [],
  });
  const [emojiPos, setEmojiPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [emojiIdx, setEmojiIdx] = useState(0);
  const [findState, setFindState] = useState<FindReplaceState>({
    query: '',
    caseSensitive: false,
    matches: [],
    activeIndex: -1,
  });

  const syncUiFromEditor = useCallback((ed: Editor) => {
    setTick((n) => n + 1);

    // Selection bubble toolbar position
    const { from, to, empty } = ed.state.selection;
    if (!empty) {
      try {
        const startCoords = ed.view.coordsAtPos(from);
        const endCoords = ed.view.coordsAtPos(to);
        setSelectionPos({
          top: Math.min(startCoords.top, endCoords.top),
          left: Math.min(startCoords.left, endCoords.left),
        });
      } catch {
        setSelectionPos(null);
      }
    } else {
      setSelectionPos(null);
    }

    // Inline :emoji: picker state
    const nextEmoji = getEmojiPickerState(ed.state);
    setEmojiState(nextEmoji);
    if (nextEmoji.active) {
      setEmojiIdx((prev) => Math.min(prev, Math.max(0, nextEmoji.items.length - 1)));
      try {
        const coords = ed.view.coordsAtPos(nextEmoji.to);
        setEmojiPos({ top: coords.top, left: coords.left });
      } catch {
        // ignore layout race
      }
    } else {
      setEmojiIdx(0);
    }

    // Find & Replace state
    setFindState(getFindReplaceState(ed.state));
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const ydoc = new Y.Doc();
    const instance = new Editor({
      element: el,
      extensions: createYessonExtensions({
        ydoc,
        undoCaptureTimeout: 150,
      }),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [],
          },
        ],
      },
      onTransaction: ({ editor: ed }) => {
        syncUiFromEditor(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        syncUiFromEditor(ed);
      },
    });

    setEditor(instance);
    syncUiFromEditor(instance);

    return () => {
      instance.destroy();
      ydoc.destroy();
      setEditor(null);
    };
  }, [syncUiFromEditor]);

  // Global Ctrl+F / Cmd+F handler for in-page Find & Replace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keyboard navigation when :emoji: picker is active
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!editor || !emojiState.active || emojiState.items.length === 0) {
      return;
    }
    const maxItems = Math.min(10, emojiState.items.length);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setEmojiIdx((prev) => (prev + 1) % maxItems);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setEmojiIdx((prev) => (prev - 1 + maxItems) % maxItems);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = emojiState.items[emojiIdx];
      if (chosen) {
        editor.chain().focus().insertEmoji(chosen.emoji).run();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEmojiState((prev) => ({ ...prev, active: false }));
    }
  };

  // Interactive block click delegation (checkbox, toggle caret, callout icon)
  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // To-do checkbox click
    const taskLi = target.closest('li[data-type="task-item"]') as HTMLElement | null;
    if (taskLi) {
      const rect = taskLi.getBoundingClientRect();
      if (e.clientX - rect.left <= 28) {
        const pos = editor.view.posAtDOM(taskLi, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          if (resolved.node(d).type.name === 'taskItem') {
            editor.commands.toggleTaskItemChecked(resolved.before(d));
            return;
          }
        }
      }
    }

    // Toggle / Toggle Heading caret click
    const detailsEl = target.closest(
      'details[data-type="toggle"], details[data-type="toggle-heading"]',
    ) as HTMLElement | null;
    if (detailsEl) {
      const rect = detailsEl.getBoundingClientRect();
      if (e.clientY - rect.top <= 36) {
        e.preventDefault();
        const pos = editor.view.posAtDOM(detailsEl, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          const name = resolved.node(d).type.name;
          if (name === 'toggle') {
            editor.commands.toggleBlockOpen(resolved.before(d));
            return;
          }
          if (name === 'toggleHeading') {
            editor.commands.toggleHeadingOpen(resolved.before(d));
            return;
          }
        }
      }
    }

    // Callout icon click cycles icon
    const calloutEl = target.closest('div[data-type="callout"]') as HTMLElement | null;
    if (calloutEl) {
      const rect = calloutEl.getBoundingClientRect();
      if (e.clientX - rect.left <= 40 && e.clientY - rect.top <= 42) {
        const pos = editor.view.posAtDOM(calloutEl, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          const node = resolved.node(d);
          if (node.type.name === 'callout') {
            const currentIcon = String(node.attrs['icon'] ?? '💡');
            const nextIdx = (CALLOUT_ICONS.indexOf(currentIcon as (typeof CALLOUT_ICONS)[number]) + 1) % CALLOUT_ICONS.length;
            const nextIcon = CALLOUT_ICONS[nextIdx] ?? '💡';
            editor.commands.setCalloutIcon(nextIcon, resolved.before(d));
            return;
          }
        }
      }
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      {/* Top minimal page bar */}
      <div
        className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="editor-undo"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor?.commands.yjsUndo()}
            title="Undo (Ctrl+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            data-testid="editor-redo"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor?.commands.yjsRedo()}
            title="Redo (Ctrl+Shift+Z)"
          >
            Redo
          </button>
          <button
            type="button"
            data-testid="editor-find-btn"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => setFindOpen((v) => !v)}
            title="Find & Replace (Ctrl+F)"
          >
            Find (Ctrl+F)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="opacity-60 font-mono" data-testid="editor-block-count">
            {editor ? `${editor.state.doc.childCount} blocks` : '0 blocks'}
          </span>
          <button
            type="button"
            data-testid="theme-toggle"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
          </button>
        </div>
      </div>

      {/* Quick Basic Block insert strip (zero AI) */}
      <div
        data-testid="quick-insert-bar"
        className="mb-6 flex flex-wrap items-center gap-1 text-[11px]"
      >
        <span className="mr-1 opacity-60">Insert:</span>
        <button
          type="button"
          data-testid="insert-todo"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
        >
          To-do
        </button>
        <button
          type="button"
          data-testid="insert-toggle"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertToggle({ summary: 'Toggle details' }).run()}
        >
          Toggle
        </button>
        <button
          type="button"
          data-testid="insert-toggle-h1"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor?.chain().focus().insertToggleHeading({ level: 1, summary: 'Toggle Heading 1' }).run()
          }
        >
          Toggle H1
        </button>
        <button
          type="button"
          data-testid="insert-quote-large"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => {
            editor?.chain().focus().setBlockquote().setQuoteSize('large').run();
          }}
        >
          Large Quote
        </button>
        <button
          type="button"
          data-testid="insert-callout"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertCallout({ icon: '💡', color: 'blue' }).run()}
        >
          Callout
        </button>
        <button
          type="button"
          data-testid="insert-divider"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
        >
          Divider
        </button>
        <button
          type="button"
          data-testid="insert-child-page"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertChildPage({ title: 'Sub-page' }).run()}
        >
          Child Page
        </button>
        <button
          type="button"
          data-testid="insert-link-to-page"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertLinkToPage({ title: 'Architecture Spec' }).run()}
        >
          Link to Page
        </button>
      </div>

      {/* Editable Page Title */}
      <input
        type="text"
        data-testid="page-title-input"
        value={pageTitle}
        onChange={(e) => setPageTitle(e.target.value)}
        placeholder="Untitled"
        className="mb-4 w-full bg-transparent text-4xl font-bold tracking-tight outline-none"
      />

      {/* ProseMirror / Tiptap Editor Canvas */}
      <div
        ref={mountRef}
        data-testid="yesson-editor"
        className="yesson-editor"
        onKeyDownCapture={handleEditorKeyDown}
        onClick={handleEditorClick}
      />

      {/* Floating Selection Bubble Toolbar */}
      {editor && selectionPos && (
        <SelectionToolbar editor={editor} position={selectionPos} theme={theme} />
      )}

      {/* Inline :emoji: Picker Popover */}
      {editor && emojiState.active && (
        <EmojiPickerPopover
          editor={editor}
          pickerState={emojiState}
          position={emojiPos}
          selectedIndex={emojiIdx}
          onSelectIndex={setEmojiIdx}
        />
      )}

      {/* In-page Ctrl+F Find & Replace Bar */}
      {editor && findOpen && (
        <FindReplaceBar
          editor={editor}
          findState={findState}
          onClose={() => setFindOpen(false)}
        />
      )}
    </div>
  );
}
