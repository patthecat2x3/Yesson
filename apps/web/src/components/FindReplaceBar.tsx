import { type Editor, type FindReplaceState } from '@yesson/editor';
import { useEffect, useRef, useState } from 'react';

interface FindReplaceBarProps {
  editor: Editor;
  findState: FindReplaceState;
  onClose: () => void;
}

export function FindReplaceBar({ editor, findState, onClose }: FindReplaceBarProps) {
  const [query, setQuery] = useState(findState.query);
  const [replacement, setReplacement] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(findState.caseSensitive);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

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
      aria-label="Find and Replace"
      className="fixed right-6 top-16 z-50 flex flex-col gap-2 rounded-lg border p-3 shadow-xl w-80"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          editor.commands.clearSearch();
          onClose();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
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
          placeholder="Find in page…"
          className="flex-1 rounded border px-2 py-1 text-xs outline-none"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
        />
        <span data-testid="find-match-count" className="text-[11px] font-mono opacity-70 min-w-10 text-center">
          {matchLabel}
        </span>
        <button
          type="button"
          data-testid="find-case-toggle"
          title="Case sensitive"
          aria-pressed={caseSensitive}
          className={`rounded border px-1.5 py-0.5 text-[11px] font-mono cursor-pointer ${
            caseSensitive ? 'bg-blue-500/20 border-blue-500' : ''
          }`}
          style={{ borderColor: caseSensitive ? undefined : 'var(--yesson-border)' }}
          onClick={handleToggleCase}
        >
          Aa
        </button>
        <button
          type="button"
          data-testid="find-prev"
          title="Previous match"
          className="rounded px-1.5 py-0.5 text-xs hover:bg-neutral-500/10 cursor-pointer"
          onClick={() => editor.commands.prevSearchMatch()}
        >
          ↑
        </button>
        <button
          type="button"
          data-testid="find-next"
          title="Next match"
          className="rounded px-1.5 py-0.5 text-xs hover:bg-neutral-500/10 cursor-pointer"
          onClick={() => editor.commands.nextSearchMatch()}
        >
          ↓
        </button>
        <button
          type="button"
          data-testid="find-close"
          title="Close (Esc)"
          className="rounded px-1.5 py-0.5 text-xs hover:bg-neutral-500/10 cursor-pointer"
          onClick={() => {
            editor.commands.clearSearch();
            onClose();
          }}
        >
          ×
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          data-testid="replace-input"
          value={replacement}
          onChange={(e) => setReplacement(e.target.value)}
          placeholder="Replace with…"
          className="flex-1 rounded border px-2 py-1 text-xs outline-none"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
        />
        <button
          type="button"
          data-testid="replace-one"
          className="rounded border px-2 py-1 text-xs hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor.commands.replaceCurrentMatch(replacement)}
        >
          Replace
        </button>
        <button
          type="button"
          data-testid="replace-all"
          className="rounded border px-2 py-1 text-xs hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor.commands.replaceAllMatches(replacement)}
        >
          All
        </button>
      </div>
    </div>
  );
}
