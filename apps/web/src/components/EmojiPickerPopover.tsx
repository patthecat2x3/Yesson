import type { Editor, EmojiPickerState } from '@yesson/editor';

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
  if (!pickerState.active || pickerState.items.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="emoji-picker-popover"
      role="listbox"
      aria-label="Emoji picker"
      className="fixed z-50 w-56 max-h-60 overflow-y-auto rounded-lg border p-1 shadow-xl"
      style={{
        top: position.top + 24,
        left: position.left,
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="px-2 py-1 text-[11px] font-medium opacity-60">
        Emoji matching “:{pickerState.query}”
      </div>
      {pickerState.items.slice(0, 10).map((item, idx) => (
        <button
          key={item.shortcode}
          type="button"
          role="option"
          aria-selected={idx === selectedIndex}
          data-testid={`emoji-option-${item.shortcode}`}
          className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs cursor-pointer ${
            idx === selectedIndex ? 'bg-blue-500/15' : 'hover:bg-neutral-500/10'
          }`}
          onMouseEnter={() => onSelectIndex(idx)}
          onClick={() => editor.chain().focus().insertEmoji(item.emoji).run()}
        >
          <span className="text-base">{item.emoji}</span>
          <span className="font-mono">:{item.shortcode}:</span>
        </button>
      ))}
    </div>
  );
}
