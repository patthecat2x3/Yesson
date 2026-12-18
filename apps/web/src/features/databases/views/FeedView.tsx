import type { PropertyOptionColor } from '@yesson/contracts';
import { Clock, FileText, Plus, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { PropertyEditor } from '../PropertyEditor';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientDatabaseRow,
  type ClientPropertyDef,
  DEFAULT_FEED_VIEW_SETTINGS,
  type EvaluatedRow,
  type FeedViewSettings,
} from '../types';

export interface FeedViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initial: { title: string; contentSnippet?: string }) => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string; name: string; color: PropertyOptionColor } | null;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
  onEditFormula: (property: ClientPropertyDef) => void;
}

function formatRelativeOrDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function getRowSnippet(row: ClientDatabaseRow): string {
  if (row.contentSnippet && row.contentSnippet.trim()) {
    return row.contentSnippet.trim();
  }
  if (row.initialBodyBlocks && row.initialBodyBlocks.length > 0) {
    const parts: string[] = [];
    const walk = (node: { text?: string; content?: unknown[] }) => {
      if (typeof node.text === 'string') parts.push(node.text);
      if (Array.isArray(node.content)) {
        for (const child of node.content) {
          if (child && typeof child === 'object') {
            walk(child as { text?: string; content?: unknown[] });
          }
        }
      }
    };
    for (const b of row.initialBodyBlocks) walk(b);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

export function FeedView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  onUpdateRow,
  onAddRow,
  onAddSelectOption,
  onUpdateView,
  onOpenRow,
  onEditFormula,
}: FeedViewProps) {
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');

  const cfg: FeedViewSettings = {
    ...DEFAULT_FEED_VIEW_SETTINGS,
    ...(view.settings.feed ?? {}),
  };

  const updateFeed = (patch: Partial<FeedViewSettings>) => {
    onUpdateView((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        feed: {
          ...DEFAULT_FEED_VIEW_SETTINGS,
          ...(prev.settings.feed ?? {}),
          ...patch,
        },
      },
    }));
  };

  // Default chronological order (newest first) unless explicit view sorts are set
  const orderedRows = useMemo(() => {
    if (view.sorts.length > 0) return rows;
    return [...rows].sort((a, b) => b.row.createdAt.localeCompare(a.row.createdAt));
  }, [rows, view.sorts.length]);

  const secondaryProps = useMemo(
    () => visibleProperties.filter((p) => !p.isPrimary),
    [visibleProperties],
  );

  const handleQuickCreate = () => {
    const title = draftTitle.trim();
    if (!title) return;
    const snippet = draftBody.trim();
    onAddRow(snippet ? { title, contentSnippet: snippet } : { title });
    setDraftTitle('');
    setDraftBody('');
  };

  return (
    <div data-testid="db-feed-view" className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      {/* Inline Quick-Create Composer */}
      <div
        data-testid="feed-quick-create"
        className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-300">
            <Plus className="h-3.5 w-3.5 text-blue-500" />
            <span>New update</span>
          </span>
          <div className="flex items-center gap-3 text-[11px] text-neutral-500">
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={cfg.showAuthor}
                onChange={(e) => updateFeed({ showAuthor: e.target.checked })}
              />
              <span>Author</span>
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={cfg.showTimestamps}
                onChange={(e) => updateFeed({ showTimestamps: e.target.checked })}
              />
              <span>Timestamps</span>
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={cfg.showSnippet}
                onChange={(e) => updateFeed({ showSnippet: e.target.checked })}
              />
              <span>Preview</span>
            </label>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <input
            type="text"
            data-testid="feed-quick-create-title"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleQuickCreate();
              }
            }}
            placeholder="Write a title for a new feed entry..."
            className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm font-medium focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
          />
          <textarea
            rows={2}
            data-testid="feed-quick-create-body"
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder="Add optional rich-text snippet / notes..."
            className="w-full resize-none rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
          />
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="feed-quick-create-submit"
              disabled={!draftTitle.trim()}
              onClick={handleQuickCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Post to feed</span>
            </button>
          </div>
        </div>
      </div>

      {/* Chronological Feed Stream */}
      {orderedRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-200 py-10 text-center text-sm text-neutral-400 dark:border-neutral-800">
          No entries yet. Use the composer above to add one.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {orderedRows.map((er) => {
            const author = people.find((p) => p.id === er.row.createdBy);
            const snippet = getRowSnippet(er.row);
            return (
              <article
                key={er.row.id}
                data-testid={`feed-card-${er.row.id}`}
                className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs transition hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:border-neutral-700"
              >
                {/* Author & Timestamps Header */}
                {(cfg.showAuthor || cfg.showTimestamps) && (
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                    {cfg.showAuthor && (
                      <span
                        data-testid={`feed-author-${er.row.id}`}
                        className="inline-flex items-center gap-1.5 font-medium text-neutral-700 dark:text-neutral-200"
                      >
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-neutral-100 text-[11px] dark:bg-neutral-800">
                          {author?.avatar ?? '👤'}
                        </span>
                        <span>{author?.name ?? er.row.createdBy}</span>
                      </span>
                    )}
                    {cfg.showTimestamps && (
                      <span
                        data-testid={`feed-timestamp-${er.row.id}`}
                        className="inline-flex items-center gap-1 text-[11px] text-neutral-400"
                        title={`Created ${er.row.createdAt} · Updated ${er.row.updatedAt}`}
                      >
                        <Clock className="h-3 w-3" />
                        <span>{formatRelativeOrDate(er.row.createdAt)}</span>
                      </span>
                    )}
                  </div>
                )}

                {/* Row Title */}
                <button
                  type="button"
                  data-testid={`feed-title-${er.row.id}`}
                  onClick={() => onOpenRow(er.row.id)}
                  className="mb-1.5 flex items-center gap-2 text-left text-base font-semibold text-neutral-900 hover:text-blue-600 dark:text-neutral-100 dark:hover:text-blue-400"
                >
                  {er.row.icon ? (
                    <span>{er.row.icon}</span>
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-neutral-400" />
                  )}
                  <span>{er.row.title || 'Untitled'}</span>
                </button>

                {/* Rich-Text Body Snippet Preview */}
                {cfg.showSnippet && snippet && (
                  <p
                    data-testid={`feed-snippet-${er.row.id}`}
                    className="mb-3 line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-neutral-600 dark:text-neutral-300"
                  >
                    {snippet}
                  </p>
                )}

                {/* Selected Properties Row */}
                {secondaryProps.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-neutral-100 pt-2.5 dark:border-neutral-800/80">
                    {secondaryProps.map((prop) => (
                      <div key={prop.id} className="flex items-center gap-1.5 text-xs">
                        <span className="text-[11px] font-medium text-neutral-400">{prop.name}:</span>
                        <div className="min-w-[40px]">
                          <PropertyEditor
                            property={prop}
                            evalRow={er}
                            collection={collection}
                            allCollections={allCollections}
                            people={people}
                            compact
                            onUpdateRow={(patch) => onUpdateRow(er.row.id, patch)}
                            onAddSelectOption={onAddSelectOption}
                            onEditFormula={onEditFormula}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
