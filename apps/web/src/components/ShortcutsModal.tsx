import { Kbd, pushEscapeHandler } from '@yesson/ui';
import { Keyboard, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { SHORTCUT_REGISTRY, type ShortcutCategory } from '../lib/shortcuts';
import { useI18n } from '../lib/i18n/I18nProvider';

function detectIsMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  const platform = uaPlatform ?? navigator.platform ?? navigator.userAgent;
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES: readonly ShortcutCategory[] = ['Navigation', 'Inline Marks', 'Blocks', 'Help'];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { t, tSource } = useI18n();
  const [query, setQuery] = useState('');
  const isMac = useMemo(() => detectIsMac(), []);
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    return pushEscapeHandler(`shortcuts-modal-${escapeId}`, () => onCloseRef.current());
  }, [open, escapeId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_REGISTRY;
    return SHORTCUT_REGISTRY.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.winKeys.toLowerCase().includes(q) ||
        s.macKeys.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        tSource(s.label).toLowerCase().includes(q) ||
        tSource(s.description).toLowerCase().includes(q) ||
        tSource(s.category).toLowerCase().includes(q),
    );
  }, [query, tSource]);

  if (!open) return null;

  return (
    <div
      data-testid="shortcuts-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('shortcuts.keyboardShortcutsReference')}
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.45))' }}
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center gap-2">
            <Keyboard size={16} className="opacity-75" />
            <h2 className="text-sm font-semibold">{t('shortcuts.keyboardShortcuts')}</h2>
          </div>
          <button
            type="button"
            data-testid="close-shortcuts-modal"
            className="rounded p-1 yesson-hover cursor-pointer"
            onClick={onClose}
            aria-label={t('shortcuts.closeKeyboardShortcuts')}
          >
            <X size={15} />
          </button>
        </div>

        <div className="border-b px-4 py-2.5" style={{ borderColor: 'var(--yesson-border)' }}>
          <div
            className="yesson-input-shell relative rounded-md border"
            style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
          >
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2 opacity-50" />
            <input
              type="text"
              data-testid="shortcuts-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('shortcuts.filterShortcutsEGHeadingDuplicate')}
              autoFocus
              className="w-full bg-transparent py-1.5 pl-8 pr-3 text-xs outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {CATEGORIES.map((category) => {
            const items = filtered.filter((item) => item.category === category);
            if (items.length === 0) return null;
            return (
              <section
                key={category}
                data-testid={`shortcuts-category-${category.toLowerCase().replace(/\s+/g, '-')}`}
              >
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider opacity-55">
                  {tSource(category)}
                </h3>
                <div
                  className="divide-y divide-[var(--yesson-border)] rounded-lg border"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  {items.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`shortcut-row-${item.id}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-medium">{tSource(item.label)}</div>
                        <div className="text-[11px] opacity-60 truncate">
                          {tSource(item.description)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Kbd>{isMac ? item.macKeys : item.winKeys}</Kbd>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
          {filtered.length === 0 && (
            <p className="py-8 text-center text-xs opacity-60">
              {t('shortcuts.noShortcutsMatchQuery', { query })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
