import type { BacklinksDisplayMode, LinkKind } from '@yesson/contracts';
import { ArrowUpRight, ChevronDown, ChevronRight, Link2, PanelRightOpen } from 'lucide-react';
import { useState } from 'react';
import type { ClientBacklinkItem } from '../lib/link-graph';

export interface BacklinksBarProps {
  mode: BacklinksDisplayMode;
  backlinks: readonly ClientBacklinkItem[];
  onOpenPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPagePeek: (pageId: string) => void;
}

const KIND_LABELS: Record<LinkKind, string> = {
  wikilink: '[[link]]',
  mention: '@mention',
  relation: 'relation',
  synced_block: 'synced',
  embed: 'embed',
};

export function BacklinksBar({
  mode,
  backlinks,
  onOpenPage,
  onOpenPagePeek,
}: BacklinksBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);

  if (mode === 'off') {
    return null;
  }

  if (backlinks.length === 0) {
    return null;
  }

  const countLabel = `${backlinks.length} backlink${backlinks.length === 1 ? '' : 's'}`;

  const renderBacklinkRow = (item: ClientBacklinkItem) => (
    <div
      key={item.id}
      data-testid={`backlink-item-${item.sourcePageId}`}
      className="group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors hover:bg-neutral-500/10"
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
          <span className="truncate font-medium" data-testid={`backlink-title-${item.sourcePageId}`}>
            {item.sourceTitle || 'Untitled'}
          </span>
          <span
            className="shrink-0 rounded border px-1 py-0.5 text-[10px] font-mono opacity-65"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {KIND_LABELS[item.kind]}
          </span>
        </div>
        {item.snippet && (
          <p className="line-clamp-2 pl-5 text-[11px] opacity-65 leading-snug">{item.snippet}</p>
        )}
      </button>

      <button
        type="button"
        data-testid={`backlink-peek-${item.sourcePageId}`}
        title="Open in Side Peek (Ctrl+Click)"
        aria-label={`Open ${item.sourceTitle || 'Untitled'} in Side Peek`}
        className="mt-0.5 shrink-0 rounded p-1 opacity-0 transition-opacity group-hover:opacity-80 hover:bg-neutral-500/15 hover:!opacity-100 cursor-pointer"
        onClick={(e) => {
          e.stopPropagation();
          onOpenPagePeek(item.sourcePageId);
          setPopoverOpen(false);
        }}
      >
        <PanelRightOpen size={13} />
      </button>
    </div>
  );

  if (mode === 'expanded') {
    return (
      <section
        data-testid="backlinks-bar"
        data-backlinks-mode="expanded"
        aria-label="Backlinks"
        className="mb-4 rounded-xl border px-3 py-2"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle, rgba(128,128,128,0.04))',
        }}
      >
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium opacity-70">
          <ArrowUpRight size={13} />
          <span data-testid="backlinks-count">{countLabel}</span>
        </div>
        <div className="divide-y" style={{ borderColor: 'var(--yesson-border)' }}>
          {backlinks.map(renderBacklinkRow)}
        </div>
      </section>
    );
  }

  // Popover mode (Notion default)
  return (
    <div
      data-testid="backlinks-bar"
      data-backlinks-mode="popover"
      className="relative mb-4 inline-block"
    >
      <button
        type="button"
        data-testid="backlinks-popover-trigger"
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs opacity-70 transition-colors hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
        onClick={() => setPopoverOpen((v) => !v)}
      >
        <Link2 size={13} />
        <span data-testid="backlinks-count">{countLabel}</span>
        {popoverOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {popoverOpen && (
        <div
          data-testid="backlinks-popover-panel"
          className="absolute left-0 top-8 z-40 w-80 max-w-[90vw] rounded-xl border p-1.5 shadow-xl"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <div className="mb-1 px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
            Backlinks ({backlinks.length})
          </div>
          <div className="max-h-72 overflow-y-auto space-y-0.5">
            {backlinks.map(renderBacklinkRow)}
          </div>
        </div>
      )}
    </div>
  );
}
