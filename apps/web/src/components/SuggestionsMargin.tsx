import type { SuggestionCardData } from '@yesson/editor';
import { Check, FileDiff, X } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface SuggestionsMarginProps {
  suggestions: readonly SuggestionCardData[];
  canAcceptReject: boolean;
  editorContainerRef?: RefObject<HTMLElement | null>;
  onAccept: (suggestion: SuggestionCardData) => void;
  onReject: (suggestion: SuggestionCardData) => void;
}

/**
 * Right-margin suggestion cards for Track Changes / Suggested Edits.
 * Aligns cards vertically to their `[data-suggestion-id]` marks with collision resolution
 * and click-to-scroll highlighting. 1-click Accept / Reject is strictly for `can_edit`+ users.
 */
export function SuggestionsMargin({
  suggestions,
  canAcceptReject,
  editorContainerRef,
  onAccept,
  onReject,
}: SuggestionsMarginProps) {
  const { formatPrefs, t } = useI18n();
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [minHeight, setMinHeight] = useState<number>(0);

  const recomputePositions = useCallback(() => {
    const container = editorContainerRef?.current;
    if (!container || suggestions.length === 0) {
      setPositions({});
      setMinHeight(0);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const measured: Array<{ id: string; desiredTop: number; height: number }> = [];

    for (const s of suggestions) {
      const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s.id) : s.id;
      const markEl = container.querySelector<HTMLElement>(`[data-suggestion-id="${safeId}"]`);
      const desiredTop = markEl
        ? Math.max(0, Math.round(markEl.getBoundingClientRect().top - containerRect.top))
        : 0;
      const cardEl = cardRefs.current[s.id];
      const height = cardEl ? cardEl.offsetHeight : 112;
      measured.push({ id: s.id, desiredTop, height });
    }

    measured.sort((a, b) => a.desiredTop - b.desiredTop);

    const nextPositions: Record<string, number> = {};
    let prevBottom = 28; // space for header
    for (const item of measured) {
      const top = Math.max(item.desiredTop, prevBottom);
      nextPositions[item.id] = top;
      prevBottom = top + item.height + 10;
    }

    setPositions(nextPositions);
    setMinHeight(prevBottom);
  }, [editorContainerRef, suggestions]);

  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(recomputePositions);
    return () => window.cancelAnimationFrame(raf);
  }, [recomputePositions]);

  useEffect(() => {
    const container = editorContainerRef?.current;
    if (!container || suggestions.length === 0) return;

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => window.requestAnimationFrame(recomputePositions))
        : null;
    ro?.observe(container);

    const onResize = () => window.requestAnimationFrame(recomputePositions);
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [editorContainerRef, suggestions.length, recomputePositions]);

  const handleFocusMark = (suggestionId: string) => {
    const container = editorContainerRef?.current;
    if (!container) return;
    const safeId =
      typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(suggestionId) : suggestionId;
    const markEl = container.querySelector<HTMLElement>(`[data-suggestion-id="${safeId}"]`);
    if (!markEl) return;
    markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    markEl.classList.add('ring-2', 'ring-[#2383e2]', 'rounded-xs');
    window.setTimeout(() => {
      markEl.classList.remove('ring-2', 'ring-[#2383e2]', 'rounded-xs');
    }, 1200);
  };

  if (suggestions.length === 0) return null;

  const hasAlignedCoords =
    Boolean(editorContainerRef?.current) && Object.keys(positions).length > 0;

  return (
    <aside
      data-testid="suggestions-margin"
      aria-label={t('editor.suggestedEdits')}
      className="relative w-64 shrink-0 pl-4"
      style={hasAlignedCoords ? { minHeight } : undefined}
    >
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide opacity-65">
        <FileDiff size={13} />
        <span>{t('editor.suggestionsCount', { count: suggestions.length })}</span>
      </div>

      <div className={hasAlignedCoords ? 'relative' : 'space-y-2.5'}>
        {suggestions.map((s) => {
          const top = positions[s.id];
          return (
            <div
              key={s.id}
              ref={(el) => {
                cardRefs.current[s.id] = el;
              }}
              data-testid={`suggestion-card-${s.id}`}
              data-suggestion-card="true"
              onClick={() => handleFocusMark(s.id)}
              className="rounded-lg border p-2.5 text-xs shadow-sm space-y-2 cursor-pointer transition-[box-shadow,border-color,background-color] hover:shadow-md"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
                ...(hasAlignedCoords && typeof top === 'number'
                  ? { position: 'absolute', top, left: 0, right: 0 }
                  : undefined),
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold truncate">{s.authorName}</span>
                <span className="shrink-0 text-[10px] opacity-55">
                  {s.createdAt ? formatTime(s.createdAt, formatPrefs) : t('time.justNow')}
                </span>
              </div>

              <div className="space-y-1 text-[11px] leading-snug">
                {s.deletedText && (
                  <div
                    className="rounded px-1.5 py-0.5 line-through"
                    style={{
                      backgroundColor: 'var(--yesson-status-critical-bg)',
                      color: 'var(--yesson-status-critical-fg)',
                    }}
                  >
                    − {s.deletedText}
                  </div>
                )}
                {s.insertedText && (
                  <div
                    className="rounded px-1.5 py-0.5"
                    style={{
                      backgroundColor: 'var(--yesson-status-ok-bg)',
                      color: 'var(--yesson-status-ok-fg)',
                    }}
                  >
                    + {s.insertedText}
                  </div>
                )}
              </div>

              {canAcceptReject ? (
                <div
                  className="flex items-center gap-1.5 pt-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    data-testid={`suggestion-accept-${s.id}`}
                    data-action="accept-suggestion"
                    onClick={() => onAccept(s)}
                    className="flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium hover:brightness-95 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--yesson-status-ok-fg)',
                      color: 'var(--yesson-bg)',
                    }}
                  >
                    <Check size={12} />
                    {t('editor.accept')}
                  </button>
                  <button
                    type="button"
                    data-testid={`suggestion-reject-${s.id}`}
                    data-action="reject-suggestion"
                    onClick={() => onReject(s)}
                    className="flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-status-critical-fg)',
                    }}
                  >
                    <X size={12} />
                    {t('editor.reject')}
                  </button>
                </div>
              ) : (
                <p
                  data-testid={`suggestion-readonly-note-${s.id}`}
                  className="text-[10px] opacity-60 italic"
                >
                  {t('editor.requiresEditAccessToAcceptOr')}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
