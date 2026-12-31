import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor } from '@yesson/contracts';
import type { JSONContent } from '@yesson/editor';
import { DropdownMenu, DropdownMenuItem } from '@yesson/ui';
import { Clock, Copy, FileText, MoreHorizontal, Plus, Send, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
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
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initial: {
    title: string;
    contentSnippet?: string;
    initialBodyBlocks?: JSONContent[];
  }) => void;
  onDuplicateRow?: ((rowId: string) => void) | undefined;
  onDeleteRow?: ((rowId: string) => void) | undefined;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string; name: string; color: PropertyOptionColor } | null;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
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

const FEED_VIRTUAL_THRESHOLD = 30;

function VirtualizedFeedList({
  rows,
  renderCard,
}: {
  rows: readonly EvaluatedRow[];
  renderCard: (er: EvaluatedRow) => React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 180,
    overscan: 5,
    initialRect: { width: 760, height: 680 },
  });

  return (
    <div
      ref={scrollRef}
      data-testid="feed-virtual-scroll-container"
      className="max-h-[680px] overflow-y-auto pr-1"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const er = rows[vItem.index];
          if (!er) return null;
          return (
            <div
              key={er.row.id}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              className="pb-3"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vItem.start}px)`,
              }}
            >
              {renderCard(er)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FeedView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onAddSelectOption,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: FeedViewProps) {
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [menuRowId, setMenuRowId] = useState<string | null>(null);
  const menuRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const cfg: FeedViewSettings = {
    ...DEFAULT_FEED_VIEW_SETTINGS,
    ...(view.settings.feed ?? {}),
  };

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
    const body = draftBody.trim();
    const initialBodyBlocks: JSONContent[] = body
      ? body.split(/\n+/).map((line) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: line }],
        }))
      : [];
    onAddRow({
      title,
      ...(body ? { contentSnippet: body, initialBodyBlocks } : {}),
    });
    setDraftTitle('');
    setDraftBody('');
  };

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const renderFeedCard = (er: EvaluatedRow) => {
    const author = peopleById.get(er.row.createdBy);
    const snippet = getRowSnippet(er.row);
    return (
      <article
        key={er.row.id}
        data-testid={`feed-card-${er.row.id}`}
        className="group/feedcard relative rounded-[10px] border p-4 shadow-2xs transition hover:shadow-xs"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg)',
          color: 'var(--yesson-text)',
        }}
      >
        <button
          ref={(el) => {
            menuRefs.current[er.row.id] = el;
          }}
          type="button"
          aria-label="Entry actions"
          onClick={() => setMenuRowId((prev) => (prev === er.row.id ? null : er.row.id))}
          className="absolute right-3 top-3 rounded p-1 opacity-0 transition-opacity yesson-hover group-hover/feedcard:opacity-100 cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>

        {er.row.cover && (
          <div
            className="mb-3 h-28 w-full rounded-[8px]"
            style={{ background: er.row.cover, backgroundSize: 'cover' }}
          />
        )}

        {(cfg.showAuthor || cfg.showTimestamps) && (
          <div
            className="mb-2 flex flex-wrap items-center gap-2 text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {cfg.showAuthor && (
              <span
                data-testid={`feed-author-${er.row.id}`}
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                <span
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[11px]"
                  style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                >
                  {author?.avatar ?? '👤'}
                </span>
                <span>{author?.name ?? er.row.createdBy}</span>
              </span>
            )}
            {cfg.showTimestamps && (
              <span
                data-testid={`feed-timestamp-${er.row.id}`}
                className="inline-flex items-center gap-1 text-[11px]"
                title={`Created ${er.row.createdAt} · Updated ${er.row.updatedAt}`}
              >
                <Clock className="h-3 w-3" />
                <span>{formatRelativeOrDate(er.row.createdAt)}</span>
              </span>
            )}
          </div>
        )}

        <button
          type="button"
          data-testid={`feed-title-${er.row.id}`}
          onClick={() => onOpenRow(er.row.id)}
          className="mb-1.5 flex items-center gap-2 text-left text-base font-semibold hover:underline cursor-pointer"
          style={{ color: 'var(--yesson-text)' }}
        >
          {er.row.icon ? (
            <span>{er.row.icon}</span>
          ) : (
            <FileText className="h-4 w-4 shrink-0 opacity-60" />
          )}
          <span>{er.row.title || 'Untitled'}</span>
        </button>

        {cfg.showSnippet && snippet && (
          <p
            data-testid={`feed-snippet-${er.row.id}`}
            className="mb-3 line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {snippet}
          </p>
        )}

        {secondaryProps.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-2.5"
            style={{ borderColor: 'var(--yesson-border-subtle)' }}
          >
            {secondaryProps.map((prop) => (
              <div key={prop.id} className="flex items-center gap-1.5 text-xs">
                <span
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {prop.name}:
                </span>
                <div className="min-w-[40px]">
                  <PropertyEditor
                    property={prop}
                    evalRow={er}
                    collection={collection}
                    allCollections={allCollections}
                    people={people}
                    compact
                    startOfWeek={startOfWeek}
                    workspaceId={workspaceId}
                    apiBaseUrl={apiBaseUrl}
                    onUpdateRow={(patch) => onUpdateRow(er.row.id, patch)}
                    onAddSelectOption={onAddSelectOption}
                    onOpenRelatedRow={onOpenRelatedRow}
                    onEditFormula={onEditFormula}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
    );
  };

  return (
    <div data-testid="db-feed-view" className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      {/* Clean Distraction-Free Quick-Create Composer (Display toggles live in View Settings -> Layout) */}
      <div
        data-testid="feed-quick-create"
        className="rounded-[10px] border p-3.5"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div
          className="mb-2 flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <Plus className="h-3.5 w-3.5" style={{ color: 'var(--yesson-accent)' }} />
          <span>New update</span>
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
            placeholder="Write a title for a new feed entry…"
            className="w-full rounded-[6px] border px-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border-strong)',
              color: 'var(--yesson-text)',
            }}
          />
          <textarea
            rows={2}
            data-testid="feed-quick-create-body"
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder="Add body text or notes…"
            className="w-full resize-none rounded-[6px] border px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text)',
            }}
          />
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="feed-quick-create-submit"
              disabled={!draftTitle.trim()}
              onClick={handleQuickCreate}
              className="inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Post to feed</span>
            </button>
          </div>
        </div>
      </div>

      {/* Chronological Feed Stream */}
      {orderedRows.length === 0 ? (
        <div
          className="rounded-[10px] border border-dashed py-10 text-center text-sm"
          style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
        >
          No entries yet. Use the composer above to add one.
        </div>
      ) : orderedRows.length > FEED_VIRTUAL_THRESHOLD ? (
        <VirtualizedFeedList rows={orderedRows} renderCard={renderFeedCard} />
      ) : (
        <div className="flex flex-col gap-3">{orderedRows.map(renderFeedCard)}</div>
      )}

      {menuRowId && (
        <DropdownMenu
          open={true}
          onOpenChange={(next) => {
            if (!next) setMenuRowId(null);
          }}
          anchorRef={{ current: menuRefs.current[menuRowId] ?? null }}
          align="end"
        >
          <DropdownMenuItem
            onClick={() => {
              onOpenRow(menuRowId);
              setMenuRowId(null);
            }}
          >
            Open in peek
          </DropdownMenuItem>
          {onDuplicateRow && (
            <DropdownMenuItem
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => {
                onDuplicateRow(menuRowId);
                setMenuRowId(null);
              }}
            >
              Duplicate
            </DropdownMenuItem>
          )}
          {onDeleteRow && (
            <DropdownMenuItem
              destructive
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => {
                onDeleteRow(menuRowId);
                setMenuRowId(null);
              }}
            >
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
