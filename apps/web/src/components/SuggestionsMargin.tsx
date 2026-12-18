import type { SuggestionCardData } from '@yesson/editor';
import { Check, FileDiff, X } from 'lucide-react';

function formatShortTime(iso: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Just now';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

export interface SuggestionsMarginProps {
  suggestions: readonly SuggestionCardData[];
  canAcceptReject: boolean;
  onAccept: (suggestion: SuggestionCardData) => void;
  onReject: (suggestion: SuggestionCardData) => void;
}

/**
 * Right-margin suggestion cards for Track Changes / Suggested Edits.
 * 1-click Accept / Reject controls are strictly available to `can_edit`+ users.
 */
export function SuggestionsMargin({
  suggestions,
  canAcceptReject,
  onAccept,
  onReject,
}: SuggestionsMarginProps) {
  if (suggestions.length === 0) return null;

  return (
    <aside
      data-testid="suggestions-margin"
      aria-label="Suggested edits"
      className="w-64 shrink-0 space-y-2.5 pl-4"
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide opacity-65">
        <FileDiff size={13} />
        <span>Suggestions ({suggestions.length})</span>
      </div>

      {suggestions.map((s) => (
        <div
          key={s.id}
          data-testid={`suggestion-card-${s.id}`}
          data-suggestion-card="true"
          className="rounded-lg border p-2.5 text-xs shadow-sm space-y-2"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-elevated)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{s.authorName}</span>
            <span className="shrink-0 text-[10px] opacity-55">{formatShortTime(s.createdAt)}</span>
          </div>

          <div className="space-y-1 text-[11px] leading-snug">
            {s.deletedText && (
              <div className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300 line-through">
                − {s.deletedText}
              </div>
            )}
            {s.insertedText && (
              <div className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                + {s.insertedText}
              </div>
            )}
          </div>

          {canAcceptReject ? (
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                data-testid={`suggestion-accept-${s.id}`}
                data-action="accept-suggestion"
                onClick={() => onAccept(s)}
                className="flex flex-1 items-center justify-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 cursor-pointer"
              >
                <Check size={12} />
                Accept
              </button>
              <button
                type="button"
                data-testid={`suggestion-reject-${s.id}`}
                data-action="reject-suggestion"
                onClick={() => onReject(s)}
                className="flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <X size={12} />
                Reject
              </button>
            </div>
          ) : (
            <p
              data-testid={`suggestion-readonly-note-${s.id}`}
              className="text-[10px] opacity-60 italic"
            >
              Requires edit access to accept or reject
            </p>
          )}
        </div>
      ))}
    </aside>
  );
}
