import {
  type Editor,
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  type NotionColorHue,
  type TurnIntoTarget,
} from '@yesson/editor';
import { useState } from 'react';
import { saveLastUsedColor } from '../lib/shortcuts';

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
  onClose: () => void;
  onTurnIntoPage: (blockId: string) => void;
  onMoveToPage: (blockIds: readonly string[], targetPageId: string) => void;
  onCopyLink: (blockId: string) => void;
}

type SubmenuKind = 'none' | 'turnInto' | 'moveTo' | 'color';

export const BLOCK_TURN_INTO_OPTIONS: ReadonlyArray<{ id: TurnIntoTarget; label: string }> = [
  { id: 'paragraph', label: 'Text' },
  { id: 'heading_1', label: 'Heading 1' },
  { id: 'heading_2', label: 'Heading 2' },
  { id: 'heading_3', label: 'Heading 3' },
  { id: 'heading_4', label: 'Heading 4' },
  { id: 'toggle_heading_1', label: 'Toggle heading 1' },
  { id: 'toggle_heading_2', label: 'Toggle heading 2' },
  { id: 'toggle_heading_3', label: 'Toggle heading 3' },
  { id: 'todo', label: 'To-do list' },
  { id: 'bullet_list', label: 'Bulleted list' },
  { id: 'ordered_list', label: 'Numbered list' },
  { id: 'toggle', label: 'Toggle list' },
  { id: 'quote', label: 'Quote' },
  { id: 'quote_large', label: 'Large quote' },
  { id: 'callout', label: 'Callout' },
  { id: 'code_block', label: 'Code' },
  { id: 'synced_block', label: 'Synced block' },
];

/**
 * Notion-parity Block Action Menu (SDD-01 §3):
 * Delete, Duplicate (Ctrl+D), Turn into (preserving text/children), Turn into page,
 * Copy link to block, Move to, Color. Strictly zero AI commands (R1).
 */
export function BlockActionMenu({
  editor,
  blockIds,
  position,
  theme,
  pages,
  currentPageId,
  onClose,
  onTurnIntoPage,
  onMoveToPage,
  onCopyLink,
}: BlockActionMenuProps) {
  const [submenu, setSubmenu] = useState<SubmenuKind>('none');
  const primaryBlockId = blockIds[0];
  if (!primaryBlockId) return null;

  const isMulti = blockIds.length > 1;
  const otherPages = pages.filter((p) => p.id !== currentPageId);

  const itemCls =
    'flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs hover:bg-neutral-500/10 cursor-pointer';

  return (
    <div
      data-testid="block-action-menu"
      role="menu"
      aria-label="Block actions"
      className="fixed z-50 flex items-start gap-1.5"
      style={{
        top: Math.min(window.innerHeight - 320, Math.max(8, position.top)),
        left: Math.min(window.innerWidth - 260, Math.max(8, position.left)),
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        className="w-52 rounded-lg border p-1 shadow-xl"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
      >
        {isMulti && (
          <div className="px-2.5 py-1 text-[11px] font-semibold opacity-60">
            {blockIds.length} blocks selected
          </div>
        )}

        <button
          type="button"
          data-testid="block-action-delete"
          className={`${itemCls} text-red-600 dark:text-red-400`}
          onClick={() => {
            editor.commands.deleteBlocksByIds(blockIds);
            editor.commands.clearBlockSelection();
            onClose();
          }}
        >
          <span>Delete</span>
          <span className="text-[10px] opacity-60">Del</span>
        </button>

        <button
          type="button"
          data-testid="block-action-duplicate"
          className={itemCls}
          onClick={() => {
            editor.commands.duplicateBlocksByIds(blockIds);
            onClose();
          }}
        >
          <span>Duplicate</span>
          <span className="text-[10px] opacity-60">Ctrl+D</span>
        </button>

        <button
          type="button"
          data-testid="block-action-turn-into"
          className={itemCls}
          onMouseEnter={() => setSubmenu('turnInto')}
          onClick={() => setSubmenu((prev) => (prev === 'turnInto' ? 'none' : 'turnInto'))}
        >
          <span>Turn into</span>
          <span className="opacity-60">▸</span>
        </button>

        {!isMulti && (
          <button
            type="button"
            data-testid="block-action-turn-into-page"
            className={itemCls}
            onClick={() => {
              onTurnIntoPage(primaryBlockId);
              onClose();
            }}
          >
            <span>Turn into page</span>
            <span className="opacity-60">📄</span>
          </button>
        )}

        <button
          type="button"
          data-testid="block-action-copy-link"
          className={itemCls}
          onClick={() => {
            onCopyLink(primaryBlockId);
            onClose();
          }}
        >
          <span>Copy link to block</span>
          <span className="opacity-60">🔗</span>
        </button>

        <button
          type="button"
          data-testid="block-action-move-to"
          className={itemCls}
          onMouseEnter={() => setSubmenu('moveTo')}
          onClick={() => setSubmenu((prev) => (prev === 'moveTo' ? 'none' : 'moveTo'))}
        >
          <span>Move to</span>
          <span className="opacity-60">▸</span>
        </button>

        <button
          type="button"
          data-testid="block-action-color"
          className={itemCls}
          onMouseEnter={() => setSubmenu('color')}
          onClick={() => setSubmenu((prev) => (prev === 'color' ? 'none' : 'color'))}
        >
          <span>Color</span>
          <span className="opacity-60">▸</span>
        </button>
      </div>

      {/* Turn into submenu */}
      {submenu === 'turnInto' && (
        <div
          data-testid="block-action-turn-into-submenu"
          className="w-48 max-h-72 overflow-y-auto rounded-lg border p-1 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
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
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Move to submenu */}
      {submenu === 'moveTo' && (
        <div
          data-testid="block-action-move-to-submenu"
          className="w-52 rounded-lg border p-1 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
          <div className="px-2 py-1 text-[10px] font-semibold uppercase opacity-60">
            Move to page
          </div>
          {otherPages.length === 0 ? (
            <div className="px-2 py-2 text-xs opacity-60">No other pages</div>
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
                <span className="truncate">
                  {p.icon} {p.title}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Color submenu */}
      {submenu === 'color' && (
        <div
          data-testid="block-action-color-submenu"
          className="w-56 rounded-lg border p-2 shadow-xl space-y-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase opacity-60">Text color</div>
            <div className="grid grid-cols-5 gap-1">
              {NOTION_COLOR_PALETTE.map((entry) => (
                <button
                  key={`btxt-${entry.hue}`}
                  type="button"
                  data-testid={`block-text-color-${entry.hue}`}
                  className="flex h-7 items-center justify-center rounded border text-xs font-semibold cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: theme === 'dark' ? entry.darkText : entry.lightText,
                  }}
                  onClick={() => {
                    const hue = entry.hue as NotionColorHue;
                    editor.commands.setBlocksColor(blockIds, {
                      textColor: hue,
                    });
                    saveLastUsedColor({ kind: 'text', value: hue });
                    onClose();
                  }}
                >
                  A
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase opacity-60">Background</div>
            <div className="grid grid-cols-5 gap-1">
              {NOTION_COLOR_PALETTE.map((entry) => (
                <button
                  key={`bbg-${entry.backgroundKey}`}
                  type="button"
                  data-testid={`block-bg-color-${entry.backgroundKey}`}
                  className="flex h-7 items-center justify-center rounded border text-xs font-semibold cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: theme === 'dark' ? entry.darkBg : entry.lightBg,
                  }}
                  onClick={() => {
                    const bg = entry.backgroundKey as NotionBackgroundColor;
                    editor.commands.setBlocksColor(blockIds, {
                      backgroundColor: bg,
                    });
                    saveLastUsedColor({ kind: 'background', value: bg });
                    onClose();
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
