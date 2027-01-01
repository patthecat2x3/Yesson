import { Popover, Tooltip } from '@yesson/ui';
import { Search, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n/I18nProvider';

export const CALLOUT_EMOJI_CATEGORY = [
  { emoji: '💡', label: 'idea tip lightbulb' },
  { emoji: '⚠️', label: 'warning caution alert' },
  { emoji: '📌', label: 'pin note important' },
  { emoji: '✅', label: 'check done success' },
  { emoji: '❌', label: 'error cross fail' },
  { emoji: '🔥', label: 'fire hot urgent' },
  { emoji: '💬', label: 'comment quote chat' },
  { emoji: '📝', label: 'memo note write' },
  { emoji: '🎯', label: 'target goal focus' },
  { emoji: '🚀', label: 'rocket launch ship' },
  { emoji: '⭐', label: 'star highlight favorite' },
  { emoji: '🔒', label: 'lock security private' },
  { emoji: 'ℹ️', label: 'info information' },
  { emoji: '⚡', label: 'zap lightning fast' },
  { emoji: '🧠', label: 'brain think insight' },
  { emoji: '🛠️', label: 'tools build engineering' },
] as const;

const GENERAL_EMOJI_GROUPS = [
  {
    name: 'editor.objectsAndWork',
    items: [
      { emoji: '📊', label: 'chart metrics' },
      { emoji: '📈', label: 'growth trend' },
      { emoji: '📁', label: 'folder files' },
      { emoji: '📄', label: 'page document' },
      { emoji: '📅', label: 'calendar date' },
      { emoji: '⏰', label: 'clock reminder' },
      { emoji: '🔖', label: 'bookmark tag' },
      { emoji: '🧩', label: 'puzzle module' },
      { emoji: '🧪', label: 'test lab experiment' },
      { emoji: '🔍', label: 'search inspect' },
      { emoji: '📦', label: 'package box' },
      { emoji: '🔗', label: 'link chain' },
      { emoji: '💻', label: 'laptop code' },
      { emoji: '🎨', label: 'design art' },
      { emoji: '📣', label: 'announce megaphone' },
      { emoji: '🏆', label: 'trophy win' },
    ],
  },
  {
    name: 'editor.peopleAndNature',
    items: [
      { emoji: '👋', label: 'wave hello' },
      { emoji: '👍', label: 'thumbs up approve' },
      { emoji: '👏', label: 'clap praise' },
      { emoji: '🙌', label: 'celebrate hands' },
      { emoji: '🌱', label: 'seedling grow' },
      { emoji: '🌿', label: 'leaf nature' },
      { emoji: '☀️', label: 'sun bright' },
      { emoji: '🌙', label: 'moon dark' },
      { emoji: '🌈', label: 'rainbow color' },
      { emoji: '💎', label: 'gem diamond' },
      { emoji: '🎉', label: 'party celebrate' },
      { emoji: '❤️', label: 'heart love' },
      { emoji: '🧭', label: 'compass guide' },
      { emoji: '🗺️', label: 'map roadmap' },
      { emoji: '⚙️', label: 'gear settings' },
      { emoji: '🛡️', label: 'shield protect' },
    ],
  },
] as const;

export interface CalloutIconPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRect: { top: number; left: number; width: number; height: number } | null;
  currentIcon: string;
  allowClear?: boolean;
  onSelect: (icon: string) => void;
}

/**
 * Reusable portal-rendered Icon Picker with dedicated Callout emoji category,
 * live search, and optional clear button — shared by Callout and Tabs blocks.
 */
export function CalloutIconPopover({
  open,
  onOpenChange,
  anchorRect,
  currentIcon,
  allowClear = false,
  onSelect,
}: CalloutIconPopoverProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const virtualAnchorRef = useRef<HTMLDivElement | null>(null);

  const q = query.trim().toLowerCase();

  const filteredCallout = useMemo(
    () =>
      q
        ? CALLOUT_EMOJI_CATEGORY.filter((e) => e.label.includes(q) || e.emoji.includes(q))
        : CALLOUT_EMOJI_CATEGORY,
    [q],
  );

  const filteredGroups = useMemo(
    () =>
      GENERAL_EMOJI_GROUPS.map((g) => ({
        name: g.name,
        items: q ? g.items.filter((e) => e.label.includes(q) || e.emoji.includes(q)) : g.items,
      })).filter((g) => g.items.length > 0),
    [q],
  );

  if (!open || !anchorRect) return null;

  return (
    <>
      <div
        ref={virtualAnchorRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: `${anchorRect.top}px`,
          left: `${anchorRect.left}px`,
          width: `${Math.max(1, anchorRect.width)}px`,
          height: `${Math.max(1, anchorRect.height)}px`,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) setQuery('');
          onOpenChange(next);
        }}
        anchorRef={virtualAnchorRef}
        side="bottom"
        align="start"
        sideOffset={6}
        data-testid="callout-icon-picker-popover"
        ariaLabel={t('page.iconPicker')}
        className="w-[310px] p-2.5"
      >
        <div className="mb-2 flex items-center gap-1.5">
          <div
            className="flex flex-1 items-center gap-1.5 rounded-[6px] border px-2 py-1"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0 opacity-55" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('editor.filterIcons')}
              data-testid="callout-icon-search"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--yesson-text)' }}
            />
          </div>
          {allowClear && (
            <Tooltip content={t('editor.removeIcon')} side="top">
              <button
                type="button"
                onClick={() => {
                  onSelect('');
                  onOpenChange(false);
                }}
                aria-label={t('editor.removeIcon')}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11px] yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Trash2 className="h-3 w-3" />
                {t('common.remove')}
              </button>
            </Tooltip>
          )}
        </div>

        <div className="max-h-[260px] space-y-2.5 overflow-y-auto pr-0.5">
          {filteredCallout.length > 0 && (
            <div data-testid="callout-emoji-category">
              <div
                className="mb-1 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('common.callout')}
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {filteredCallout.map((item) => (
                  <Tooltip key={item.emoji} content={item.label} side="top">
                    <button
                      type="button"
                      data-testid={`icon-picker-emoji-${item.emoji}`}
                      aria-label={item.label}
                      onClick={() => {
                        onSelect(item.emoji);
                        onOpenChange(false);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-[6px] text-base yesson-hover cursor-pointer"
                      style={
                        currentIcon === item.emoji
                          ? { backgroundColor: 'var(--yesson-accent-subtle)' }
                          : undefined
                      }
                    >
                      {item.emoji}
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>
          )}

          {filteredGroups.map((group) => (
            <div key={group.name}>
              <div
                className="mb-1 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {group.name}
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {group.items.map((item) => (
                  <Tooltip key={item.emoji} content={item.label} side="top">
                    <button
                      type="button"
                      data-testid={`icon-picker-emoji-${item.emoji}`}
                      aria-label={item.label}
                      onClick={() => {
                        onSelect(item.emoji);
                        onOpenChange(false);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-[6px] text-base yesson-hover cursor-pointer"
                      style={
                        currentIcon === item.emoji
                          ? { backgroundColor: 'var(--yesson-accent-subtle)' }
                          : undefined
                      }
                    >
                      {item.emoji}
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>
          ))}

          {filteredCallout.length === 0 && filteredGroups.length === 0 && (
            <div className="py-4 text-center text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('editor.noMatchingIcons')}
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}
