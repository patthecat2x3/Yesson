import type { Editor, EmojiPickerState } from '@yesson/editor';
import { computeAnchoredPosition, pushEscapeHandler } from '@yesson/ui';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

interface EmojiPickerPopoverProps {
  editor: Editor;
  pickerState: EmojiPickerState;
  position: { top: number; left: number };
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
}

export function EmojiPickerPopover({
  editor,
  pickerState,
  position,
  selectedIndex,
  onSelectIndex,
}: EmojiPickerPopoverProps) {
  const portalId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pickerState.active || pickerState.items.length === 0) return;

    const unregisterEscape = pushEscapeHandler(`emoji-${portalId}`, () => {
      editor.commands.dismissEmojiPicker();
    });

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      editor.commands.dismissEmojiPicker();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [editor, pickerState.active, pickerState.items.length, portalId]);

  useEffect(() => {
    if (!pickerState.active) return;
    const selectedEl = rootRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selectedEl?.scrollIntoView?.({ block: 'nearest' });
  }, [pickerState.active, selectedIndex]);

  if (!pickerState.active || pickerState.items.length === 0 || typeof document === 'undefined') {
    return null;
  }

  const pos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 2,
      bottom: position.top + 22,
      width: 2,
      height: 22,
    },
    floating: { width: 232, height: 260 },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    side: 'bottom',
    align: 'start',
    sideOffset: 4,
    padding: 8,
  });

  return createPortal(
    <div
      ref={rootRef}
      data-testid="emoji-picker-popover"
      role="listbox"
      aria-label="Emoji picker"
      className="yesson-animate-popover-in fixed z-[var(--yesson-z-popover,65)] w-[232px] overflow-y-auto rounded-[10px] border p-1"
      style={{
        top: pos.top,
        left: pos.left,
        maxHeight: Math.min(260, pos.maxHeight),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        className="px-2 py-1 text-[11px] font-medium"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        Emoji matching “:{pickerState.query}”
      </div>
      {pickerState.items.slice(0, 10).map((item, idx) => (
        <button
          key={item.shortcode}
          type="button"
          role="option"
          aria-selected={idx === selectedIndex}
          data-testid={`emoji-option-${item.shortcode}`}
          className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-xs cursor-pointer transition-colors"
          style={{
            backgroundColor: idx === selectedIndex ? 'var(--yesson-bg-hover)' : 'transparent',
          }}
          onMouseEnter={() => onSelectIndex(idx)}
          onClick={() => editor.chain().focus().insertEmoji(item.emoji).run()}
        >
          <span className="text-base">{item.emoji}</span>
          <span className="font-mono text-[12px]">:{item.shortcode}:</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
