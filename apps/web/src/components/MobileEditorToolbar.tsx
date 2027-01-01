import type { Editor } from '@yesson/editor';
import { Tooltip } from '@yesson/ui';
import {
  Check,
  CheckSquare,
  Code,
  Heading2,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  Plus,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface MobileEditorToolbarProps {
  editor: Editor;
  /** Height in pixels occupied by the on-screen virtual keyboard (`0` when closed). */
  keyboardInset: number;
  /** Whether the bottom quick-nav bar is visible below the toolbar. */
  bottomNavVisible: boolean;
  onDismiss: () => void;
}

/**
 * Floating touch-friendly formatting bar docked strictly above the virtual keyboard
 * (or directly above the mobile bottom quick-nav bar when focused on touch viewports).
 * Strictly zero AI actions per R1.
 */
export function MobileEditorToolbar({
  editor,
  keyboardInset,
  bottomNavVisible,
  onDismiss,
}: MobileEditorToolbarProps) {
  const { t } = useI18n();
  const [, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    editor.on('selectionUpdate', bump);
    editor.on('transaction', bump);
    return () => {
      editor.off('selectionUpdate', bump);
      editor.off('transaction', bump);
    };
  }, [editor]);

  if (typeof document === 'undefined') return null;

  const bottomOffset =
    keyboardInset > 0
      ? `${keyboardInset}px`
      : bottomNavVisible
        ? 'calc(56px + env(safe-area-inset-bottom, 0px))'
        : 'env(safe-area-inset-bottom, 0px)';

  const btnBase =
    'flex h-9 min-w-[38px] shrink-0 items-center justify-center rounded-[7px] px-2 text-xs font-medium transition-colors yesson-hover active:scale-95 cursor-pointer';
  const activeCls = 'bg-[#2383e2]/15 text-[#2383e2]';

  const resolveActiveBlockId = (): string | null => {
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d >= 1; d -= 1) {
      const id = $from.node(d).attrs['blockId'];
      if (typeof id === 'string' && id.length > 0) return id;
    }
    return null;
  };

  const runUndo = () => {
    const cmds = editor.commands as unknown as Record<string, (() => boolean) | undefined>;
    if (typeof cmds['yjsUndo'] === 'function') {
      cmds['yjsUndo']();
      editor.commands.focus();
    } else if (typeof cmds['undo'] === 'function') {
      cmds['undo']();
      editor.commands.focus();
    }
  };

  const runRedo = () => {
    const cmds = editor.commands as unknown as Record<string, (() => boolean) | undefined>;
    if (typeof cmds['yjsRedo'] === 'function') {
      cmds['yjsRedo']();
      editor.commands.focus();
    } else if (typeof cmds['redo'] === 'function') {
      cmds['redo']();
      editor.commands.focus();
    }
  };

  const cycleHeading = () => {
    if (editor.isActive('heading', { level: 1 })) {
      editor.chain().focus().setHeading({ level: 2 }).run();
    } else if (editor.isActive('heading', { level: 2 })) {
      editor.chain().focus().setHeading({ level: 3 }).run();
    } else if (editor.isActive('heading', { level: 3 })) {
      editor.chain().focus().setParagraph().run();
    } else {
      editor.chain().focus().setHeading({ level: 1 }).run();
    }
  };

  return createPortal(
    <div
      data-testid="mobile-editor-toolbar"
      data-keyboard-inset={String(keyboardInset)}
      role="toolbar"
      aria-label={t('editor.mobileFormattingToolbar')}
      className="fixed inset-x-0 z-40 flex items-center gap-1 border-t px-2 py-1.5"
      style={{
        bottom: bottomOffset,
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border-strong)',
        color: 'var(--yesson-text)',
        boxShadow: '0 -4px 16px rgba(15, 15, 15, 0.08)',
      }}
      onMouseDown={(e) => {
        // Keep ProseMirror focused while tapping formatting controls
        e.preventDefault();
      }}
    >
      <div className="yesson-scrollbar-hidden flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <Tooltip content={t('editor.insertBlock')} side="top">
          <button
            type="button"
            data-testid="mobile-fmt-slash"
            aria-label={t('editor.insertBlock2')}
            className={btnBase}
            onClick={() => editor.chain().focus().openSlashMenu().run()}
          >
            <Plus size={16} />
          </button>
        </Tooltip>

        <span className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--yesson-border)' }} />

        <button
          type="button"
          data-testid="mobile-fmt-bold"
          aria-label={t('editor.bold')}
          aria-pressed={editor.isActive('bold')}
          className={`${btnBase} font-bold ${editor.isActive('bold') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          B
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-italic"
          aria-label={t('editor.italic')}
          aria-pressed={editor.isActive('italic')}
          className={`${btnBase} ${editor.isActive('italic') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-underline"
          aria-label={t('editor.underline')}
          aria-pressed={editor.isActive('underline')}
          className={`${btnBase} ${editor.isActive('underline') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <Underline size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-strike"
          aria-label={t('editor.strikethrough')}
          aria-pressed={editor.isActive('strike')}
          className={`${btnBase} ${editor.isActive('strike') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-code"
          aria-label={t('editor.inlineCode')}
          aria-pressed={editor.isActive('code')}
          className={`${btnBase} ${editor.isActive('code') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleCode().run()}
        >
          <Code size={15} />
        </button>

        <span className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--yesson-border)' }} />

        <button
          type="button"
          data-testid="mobile-fmt-heading"
          aria-label={t('editor.toggleHeading')}
          aria-pressed={editor.isActive('heading')}
          className={`${btnBase} ${editor.isActive('heading') ? activeCls : ''}`}
          onClick={cycleHeading}
        >
          <Heading2 size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-todo"
          aria-label={t('editor.toDoList')}
          aria-pressed={editor.isActive('taskList')}
          className={`${btnBase} ${editor.isActive('taskList') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
        >
          <CheckSquare size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-bullet"
          aria-label={t('editor.bulletedList')}
          aria-pressed={editor.isActive('bulletList')}
          className={`${btnBase} ${editor.isActive('bulletList') ? activeCls : ''}`}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-outdent"
          aria-label={t('editor.outdent')}
          className={btnBase}
          onClick={() => {
            if (editor.can().liftListItem('listItem')) {
              editor.chain().focus().liftListItem('listItem').run();
            } else if (editor.can().liftListItem('taskItem')) {
              editor.chain().focus().liftListItem('taskItem').run();
            } else {
              const blockId = resolveActiveBlockId();
              if (blockId) {
                editor.commands.outdentBlocksByIds([blockId]);
                editor.commands.focus();
              }
            }
          }}
        >
          <IndentDecrease size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-indent"
          aria-label={t('editor.indent')}
          className={btnBase}
          onClick={() => {
            if (editor.can().sinkListItem('listItem')) {
              editor.chain().focus().sinkListItem('listItem').run();
            } else if (editor.can().sinkListItem('taskItem')) {
              editor.chain().focus().sinkListItem('taskItem').run();
            } else {
              const blockId = resolveActiveBlockId();
              if (blockId) {
                editor.commands.indentBlocksByIds([blockId]);
                editor.commands.focus();
              }
            }
          }}
        >
          <IndentIncrease size={15} />
        </button>

        <span className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--yesson-border)' }} />

        <button
          type="button"
          data-testid="mobile-fmt-undo"
          aria-label={t('editor.undo')}
          className={btnBase}
          onClick={runUndo}
        >
          <Undo2 size={15} />
        </button>

        <button
          type="button"
          data-testid="mobile-fmt-redo"
          aria-label={t('editor.redo')}
          className={btnBase}
          onClick={runRedo}
        >
          <Redo2 size={15} />
        </button>
      </div>

      <Tooltip content={t('editor.done')} side="top">
        <button
          type="button"
          data-testid="mobile-fmt-done"
          aria-label={t('editor.doneEditing')}
          className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-[7px] px-2.5 text-xs font-medium cursor-pointer"
          style={{
            backgroundColor: 'var(--yesson-accent-bg)',
            color: 'var(--yesson-accent-fg)',
          }}
          onClick={() => {
            editor.commands.blur();
            onDismiss();
          }}
        >
          <Check size={14} />
          <span>{t('editor.done')}</span>
        </button>
      </Tooltip>
    </div>,
    document.body,
  );
}
