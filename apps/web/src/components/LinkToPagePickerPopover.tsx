import { computeAnchoredPosition, pushEscapeHandler } from '@yesson/ui';
import { FileText, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WorkspacePageSummary } from './BlockActionMenu';
import { useI18n } from '../lib/i18n/I18nProvider';

interface LinkToPagePickerPopoverProps {
  position: { top: number; left: number };
  pages: readonly WorkspacePageSummary[];
  currentPageId: string;
  onSelectPage: (page: WorkspacePageSummary) => void;
  onClose: () => void;
}

/**
 * Real internal page-picker popover triggered by `/link_to_page` in the Slash Menu
 * (replacing the fake `"Linked Page"` stub).
 */
export function LinkToPagePickerPopover({
  position,
  pages,
  currentPageId,
  onSelectPage,
  onClose,
}: LinkToPagePickerPopoverProps) {
  const { t } = useI18n();
  const portalId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const unregisterEscape = pushEscapeHandler(`link-to-page-${portalId}`, onClose);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose, portalId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Put other pages first, keep current page as fallback if workspace only has 1 page
    const others = pages.filter((p) => p.id !== currentPageId);
    const pool = others.length > 0 ? others : [...pages];
    if (!q) return pool;
    return pool.filter((p) => (p.title || t('common.untitled')).toLowerCase().includes(q));
  }, [currentPageId, pages, query, t]);

  useEffect(() => {
    setSelectedIdx((prev) => Math.min(prev, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  if (typeof document === 'undefined') return null;

  const pos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 2,
      bottom: position.top + 22,
      width: 2,
      height: 22,
    },
    floating: { width: 288, height: 280 },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    side: 'bottom',
    align: 'start',
    sideOffset: 4,
    padding: 8,
  });

  return createPortal(
    <div
      ref={rootRef}
      data-testid="link-to-page-picker"
      role="dialog"
      aria-label={t('editor.linkToPage')}
      className="fixed z-[var(--yesson-z-popover,65)] w-[288px] rounded-[10px] border p-2 text-xs space-y-2"
      style={{
        top: pos.top,
        left: pos.left,
        maxHeight: Math.min(300, pos.maxHeight),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <Search size={13} className="shrink-0 opacity-50" />
        <input
          ref={inputRef}
          type="text"
          data-testid="link-to-page-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && filtered.length > 0) {
              e.preventDefault();
              setSelectedIdx((i) => (i + 1) % filtered.length);
            } else if (e.key === 'ArrowUp' && filtered.length > 0) {
              e.preventDefault();
              setSelectedIdx((i) => (i - 1 + filtered.length) % filtered.length);
            } else if (e.key === 'Enter' && filtered.length > 0) {
              e.preventDefault();
              const chosen = filtered[selectedIdx] ?? filtered[0];
              if (chosen) onSelectPage(chosen);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder={t('editor.searchPagesToLink')}
          className="min-w-0 flex-1 bg-transparent text-xs outline-none"
        />
      </div>

      <div className="max-h-52 overflow-y-auto space-y-0.5">
        {filtered.length === 0 ? (
          <div className="px-2 py-4 text-center" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('editor.noMatchingPages')}
          </div>
        ) : (
          filtered.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              data-testid={`link-to-page-option-${p.id}`}
              aria-selected={idx === selectedIdx}
              className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] cursor-pointer transition-colors"
              style={{
                backgroundColor: idx === selectedIdx ? 'var(--yesson-bg-hover)' : 'transparent',
              }}
              onMouseEnter={() => setSelectedIdx(idx)}
              onClick={() => onSelectPage(p)}
            >
              {p.icon ? (
                <span className="text-sm">{p.icon}</span>
              ) : (
                <FileText size={14} className="shrink-0 opacity-60" />
              )}
              <span className="min-w-0 flex-1 truncate">{p.title || t('common.untitled')}</span>
            </button>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}
