import type { BacklinksDisplayMode } from '@yesson/contracts';
import { Popover, Tooltip } from '@yesson/ui';
import { ArrowUpRight, ChevronDown, ChevronRight, Link2, PanelRightOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ClientBacklinkItem } from '../lib/link-graph';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface BacklinksBarProps {
  mode: BacklinksDisplayMode;
  backlinks: readonly ClientBacklinkItem[];
  onOpenPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPagePeek: (pageId: string) => void;
}

export function BacklinksBar({ mode, backlinks, onOpenPage, onOpenPagePeek }: BacklinksBarProps) {
  const { t } = useI18n();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  if (mode === 'off') {
    return null;
  }

  if (backlinks.length === 0) {
    return null;
  }

  const countLabel = t('editor.count5', { count: backlinks.length });

  const renderBacklinkRow = (item: ClientBacklinkItem) => (
    <div
      key={item.id}
      data-testid={`backlink-item-${item.sourcePageId}`}
      className="group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors yesson-hover"
    >
      <button
        type="button"
        data-testid={`backlink-open-${item.sourcePageId}`}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left cursor-pointer"
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey) {
            onOpenPagePeek(item.sourcePageId);
          } else {
            onOpenPage(item.sourcePageId, item.sourceInnerBlockId);
          }
          setPopoverOpen(false);
        }}
      >
        <div className="flex w-full items-center gap-1.5">
          <span className="shrink-0 text-sm leading-none">{item.sourceIcon}</span>
          <span
            className="truncate font-medium"
            data-testid={`backlink-title-${item.sourcePageId}`}
          >
            {item.sourceTitle || t('common.untitled')}
          </span>
        </div>
        {item.snippet && (
          <p
            className="line-clamp-2 pl-5 text-[11px] leading-snug"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {item.snippet}
          </p>
        )}
      </button>

      <Tooltip content={t('editor.openInSidePeekCtrlClick')} side="bottom">
        <button
          type="button"
          data-testid={`backlink-peek-${item.sourcePageId}`}
          aria-label={t('editor.openSourceTitleInSidePeek', {
            sourceTitle: item.sourceTitle || t('common.untitled'),
          })}
          className="mt-0.5 shrink-0 rounded p-1 opacity-0 transition-opacity group-hover:opacity-80 yesson-hover hover:!opacity-100 cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            onOpenPagePeek(item.sourcePageId);
            setPopoverOpen(false);
          }}
        >
          <PanelRightOpen size={13} />
        </button>
      </Tooltip>
    </div>
  );

  if (mode === 'expanded') {
    return (
      <section
        data-testid="backlinks-bar"
        data-backlinks-mode="expanded"
        aria-label={t('pageMenu.backlinks')}
        className="mb-4 rounded-xl border px-3 py-2"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium opacity-70">
          <ArrowUpRight size={13} />
          <span data-testid="backlinks-count">{countLabel}</span>
        </div>
        <div
          className="divide-y divide-[var(--yesson-border)]"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {backlinks.map(renderBacklinkRow)}
        </div>
      </section>
    );
  }

  // Popover mode (Notion default) using portal Popover with outside-click + Escape dismiss
  return (
    <div
      data-testid="backlinks-bar"
      data-backlinks-mode="popover"
      className="relative mb-4 inline-block"
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid="backlinks-popover-trigger"
        aria-expanded={popoverOpen}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs opacity-70 transition-colors yesson-hover hover:opacity-100 cursor-pointer"
        onClick={() => setPopoverOpen((v) => !v)}
      >
        <Link2 size={13} />
        <span data-testid="backlinks-count">{countLabel}</span>
        {popoverOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      <Popover
        open={popoverOpen}
        onOpenChange={setPopoverOpen}
        anchorRef={triggerRef}
        side="bottom"
        align="start"
        data-testid="backlinks-popover-panel"
        ariaLabel={t('pageMenu.backlinks')}
        className="w-80 max-w-[90vw] p-1.5"
      >
        <div
          className="mb-1 px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {t('editor.backlinksCount', { count: backlinks.length })}
        </div>
        <div className="max-h-72 overflow-y-auto space-y-0.5">
          {backlinks.map(renderBacklinkRow)}
        </div>
      </Popover>
    </div>
  );
}
