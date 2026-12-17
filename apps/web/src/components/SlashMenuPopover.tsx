import {
  type Editor,
  type SlashCommandCategory,
  type SlashCommandItem,
  type SlashMenuState,
} from '@yesson/editor';

interface SlashMenuPopoverProps {
  editor: Editor;
  menuState: SlashMenuState;
  position: { top: number; left: number };
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onExecuteCommand?: (commandId: string) => boolean;
}

const CATEGORY_ORDER: readonly SlashCommandCategory[] = [
  'Basic blocks',
  'Databases',
  'Media & Embeds',
  'Layout & Tables',
  'Advanced blocks',
];

/**
 * Categorized fuzzy `/` Slash Menu matching Notion's layout & keyboard navigation
 * (SDD-01 §3; strictly zero AI commands per R1).
 */
export function SlashMenuPopover({
  editor,
  menuState,
  position,
  selectedIndex,
  onSelectIndex,
  onExecuteCommand,
}: SlashMenuPopoverProps) {
  if (!menuState.active) return null;

  const flatItems = menuState.items;
  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    items: flatItems.filter((item) => item.category === category),
  })).filter((g) => g.items.length > 0);

  let runningIndex = 0;

  return (
    <div
      data-testid="slash-menu-popover"
      role="listbox"
      aria-label="Insert block"
      className="fixed z-50 w-72 max-h-80 overflow-y-auto rounded-lg border p-1.5 shadow-xl"
      style={{
        top: Math.min(window.innerHeight - 340, position.top + 24),
        left: Math.min(window.innerWidth - 300, Math.max(8, position.left)),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="flex items-center justify-between px-2 py-1 text-[11px] opacity-60">
        <span>{menuState.query ? `Filter: /${menuState.query}` : 'Turn into or insert block'}</span>
        <span className="font-mono">↑↓ ↵</span>
      </div>

      {flatItems.length === 0 ? (
        <div className="px-2 py-3 text-center text-xs opacity-60">No matching blocks</div>
      ) : (
        grouped.map((group) => (
          <div key={group.category} className="mt-1 first:mt-0">
            <div
              data-testid={`slash-category-${group.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
              className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-55"
            >
              {group.category}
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
                  className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                    isSelected ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400' : 'hover:bg-neutral-500/10'
                  }`}
                  onMouseEnter={() => onSelectIndex(itemIndex)}
                  onClick={() => {
                    if (onExecuteCommand?.(item.id)) return;
                    editor.commands.executeSlashCommand(item.id);
                  }}
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded border text-[11px] font-semibold"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium leading-tight">{item.label}</span>
                    <span className="block truncate text-[10px] opacity-60">
                      {item.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}
