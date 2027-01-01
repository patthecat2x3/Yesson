import { type Editor, type FindReplaceState } from '@yesson/editor';
import { pushEscapeHandler, Tooltip } from '@yesson/ui';
import { ChevronDown, ChevronRight, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/I18nProvider';

interface FindReplaceBarProps {
  editor: Editor;
  findState: FindReplaceState;
  onClose: () => void;
}

/**
 * Compact 2026 Notion single-row `Ctrl+F` Find bar with collapsible Replace row,
 * `Enter` submit, Lucide icons, and LIFO Escape stack integration.
 */
export function FindReplaceBar({ editor, findState, onClose }: FindReplaceBarProps) {
  const { t } = useI18n();
  const barId = useId();
  const [query, setQuery] = useState(findState.query);
  const [replacement, setReplacement] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(findState.caseSensitive);
  const [replaceExpanded, setReplaceExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    return pushEscapeHandler(`find-bar-${barId}`, () => {
      editor.commands.clearSearch();
      onClose();
    });
  }, [barId, editor, onClose]);

  const handleQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    editor.commands.setSearchQuery(nextQuery, { caseSensitive });
  };

  const handleToggleCase = () => {
    const next = !caseSensitive;
    setCaseSensitive(next);
    editor.commands.setSearchQuery(query, { caseSensitive: next });
  };

  const matchLabel =
    findState.matches.length > 0
      ? `${findState.activeIndex + 1} / ${findState.matches.length}`
      : '0 / 0';

  return (
    <div
      data-testid="find-replace-bar"
      role="dialog"
      aria-label={t('editor.findAndReplace')}
      className="yesson-animate-popover-in fixed right-2 sm:right-5 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height)+6px)] z-[var(--yesson-z-popover,65)] flex flex-col gap-1.5 rounded-[10px] border p-2 w-[min(348px,calc(100vw-16px))] max-w-[calc(100vw-16px)]"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          editor.commands.clearSearch();
          onClose();
        }
      }}
    >
      {/* Compact single-row Find bar */}
      <div className="flex items-center gap-1">
        <Tooltip
          content={replaceExpanded ? t('editor.hideReplace') : t('editor.showReplace')}
          side="bottom"
        >
          <button
            type="button"
            data-testid="find-replace-toggle"
            aria-label={replaceExpanded ? t('editor.hideReplace') : t('editor.showReplace')}
            aria-expanded={replaceExpanded}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
            onClick={() => {
              setReplaceExpanded((v) => {
                const next = !v;
                if (next) {
                  window.requestAnimationFrame(() => replaceInputRef.current?.focus());
                }
                return next;
              });
            }}
          >
            {replaceExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        </Tooltip>

        <div
          className="yesson-input-shell flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] border px-2 py-1"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <Search size={12} className="shrink-0 opacity-50" />
          <input
            ref={inputRef}
            type="text"
            data-testid="find-input"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) {
                  editor.commands.prevSearchMatch();
                } else {
                  editor.commands.nextSearchMatch();
                }
              }
            }}
            placeholder={t('editor.findInPage')}
            className="min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
          <span
            data-testid="find-match-count"
            className="shrink-0 font-mono text-[10px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {matchLabel}
          </span>
        </div>

        <Tooltip content={t('editor.caseSensitive')} side="bottom">
          <button
            type="button"
            data-testid="find-case-toggle"
            aria-label={t('editor.caseSensitive')}
            aria-pressed={caseSensitive}
            className={`flex h-6 items-center justify-center rounded-[5px] border px-1.5 text-[11px] font-mono cursor-pointer ${
              caseSensitive ? '' : 'yesson-hover'
            }`}
            style={
              caseSensitive
                ? {
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    borderColor: 'var(--yesson-accent)',
                    color: 'var(--yesson-accent)',
                  }
                : { borderColor: 'transparent' }
            }
            onClick={handleToggleCase}
          >
            Aa
          </button>
        </Tooltip>

        <Tooltip content={t('editor.previousMatchShiftEnter')} side="bottom">
          <button
            type="button"
            data-testid="find-prev"
            aria-label={t('editor.previousMatch')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
            onClick={() => editor.commands.prevSearchMatch()}
          >
            <ChevronUp size={14} />
          </button>
        </Tooltip>

        <Tooltip content={t('editor.nextMatchEnter')} side="bottom">
          <button
            type="button"
            data-testid="find-next"
            aria-label={t('editor.nextMatch')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
            onClick={() => editor.commands.nextSearchMatch()}
          >
            <ChevronDown size={14} />
          </button>
        </Tooltip>

        <Tooltip content={t('common.closeEsc')} side="bottom">
          <button
            type="button"
            data-testid="find-close"
            aria-label={t('editor.closeFindBar')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
            onClick={() => {
              editor.commands.clearSearch();
              onClose();
            }}
          >
            <X size={14} />
          </button>
        </Tooltip>
      </div>

      {/* Collapsible Replace Row */}
      {replaceExpanded && (
        <div
          data-testid="find-replace-row"
          className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 pl-0 sm:pl-7"
        >
          <input
            ref={replaceInputRef}
            type="text"
            data-testid="replace-input"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                editor.commands.replaceCurrentMatch(replacement);
              }
            }}
            placeholder={t('editor.replaceWith')}
            className="min-w-[120px] flex-1 rounded-[6px] border px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
          />
          <button
            type="button"
            data-testid="replace-one"
            className="rounded-[6px] border px-2 py-1 text-xs yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor.commands.replaceCurrentMatch(replacement)}
          >
            {t('editor.replace')}
          </button>
          <button
            type="button"
            data-testid="replace-all"
            className="rounded-[6px] border px-2 py-1 text-xs yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor.commands.replaceAllMatches(replacement)}
          >
            {t('common.all')}
          </button>
        </div>
      )}
    </div>
  );
}
