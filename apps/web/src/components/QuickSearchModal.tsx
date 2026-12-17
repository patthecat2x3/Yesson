import type { SearchSort } from '@yesson/contracts';
import type { PeekMode } from '@yesson/ui';
import {
  ArrowDownUp,
  Calendar,
  Clock,
  Filter,
  FolderTree,
  PanelRight,
  Search,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecentVisitEntry, WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord } from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';

export interface QuickSearchModalProps {
  open: boolean;
  onClose: () => void;
  pages: readonly WorkspacePageRecord[];
  teamspaces: readonly TeamspaceRecord[];
  people: readonly WorkspacePerson[];
  recentVisits: readonly RecentVisitEntry[];
  getPagePlainText: (pageId: string) => string;
  onSelectPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
}

type DateRangePreset = 'any' | 'today' | '7d' | '30d' | 'custom';

/**
 * Unicode-safe, diacritic-insensitive normalizer (mirrors Postgres `unaccent` + `lower`).
 */
export function normalizeForSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function collectSubtreeIds(pages: readonly WorkspacePageRecord[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const p of pages) {
      if (p.parentId === cur && !result.has(p.id)) {
        result.add(p.id);
        queue.push(p.id);
      }
    }
  }
  return result;
}

function extractSnippet(text: string, normQuery: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!normQuery) return clean.slice(0, 140);
  const normClean = normalizeForSearch(clean);
  const idx = normClean.indexOf(normQuery);
  if (idx === -1) return clean.slice(0, 140);
  const start = Math.max(0, idx - 36);
  const end = Math.min(clean.length, idx + normQuery.length + 84);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export function QuickSearchModal({
  open,
  onClose,
  pages,
  teamspaces,
  people,
  recentVisits,
  getPagePlainText,
  onSelectPage,
  onOpenPeek,
}: QuickSearchModalProps) {
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [titleOnly, setTitleOnly] = useState(false);
  const [createdBy, setCreatedBy] = useState<string>('');
  const [scopeFilter, setScopeFilter] = useState<string>(''); // '' | 'ts:<id>' | 'page:<id>'
  const [datePreset, setDatePreset] = useState<DateRangePreset>('any');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [sort, setSort] = useState<SearchSort>('relevance');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const activeFilterCount =
    (titleOnly ? 1 : 0) +
    (createdBy ? 1 : 0) +
    (scopeFilter ? 1 : 0) +
    (datePreset !== 'any' ? 1 : 0);

  const pageById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  const getBreadcrumb = (pageId: string): string => {
    const chain: string[] = [];
    let cur = pageById.get(pageId)?.parentId ?? null;
    const seen = new Set<string>([pageId]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const p = pageById.get(cur);
      if (!p) break;
      chain.unshift(p.title || 'Untitled');
      cur = p.parentId;
    }
    return chain.join(' / ');
  };

  const results = useMemo(() => {
    const normQuery = normalizeForSearch(query);
    const tokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];

    // Date bounds
    let fromTs: number | null = null;
    let toTs: number | null = null;
    const now = Date.now();
    if (datePreset === 'today') {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      fromTs = startOfDay.getTime();
    } else if (datePreset === '7d') {
      fromTs = now - 7 * 24 * 60 * 60 * 1000;
    } else if (datePreset === '30d') {
      fromTs = now - 30 * 24 * 60 * 60 * 1000;
    } else if (datePreset === 'custom') {
      if (dateFrom) fromTs = new Date(dateFrom).getTime();
      if (dateTo) toTs = new Date(`${dateTo}T23:59:59.999Z`).getTime();
    }

    // Scope filter (teamspace or in-page subtree)
    let allowedPageIds: Set<string> | null = null;
    let requiredTeamspaceId: string | null = null;
    if (scopeFilter.startsWith('page:')) {
      allowedPageIds = collectSubtreeIds(pages, scopeFilter.slice(5));
    } else if (scopeFilter.startsWith('ts:')) {
      requiredTeamspaceId = scopeFilter.slice(3);
    }

    const recentRank = new Map<string, number>();
    recentVisits.forEach((v, idx) => recentRank.set(v.pageId, idx));

    const scored: Array<{
      page: WorkspacePageRecord;
      score: number;
      snippet: string;
      matchSource: 'title' | 'content' | 'both' | 'recent';
    }> = [];

    for (const page of pages) {
      if (createdBy && page.createdBy !== createdBy) continue;
      if (allowedPageIds && !allowedPageIds.has(page.id)) continue;
      if (requiredTeamspaceId && page.teamspaceId !== requiredTeamspaceId) continue;

      const updatedMs = page.updatedAt ? new Date(page.updatedAt).getTime() : now;
      if (fromTs !== null && updatedMs < fromTs) continue;
      if (toTs !== null && updatedMs > toTs) continue;

      const normTitle = normalizeForSearch(page.title || 'Untitled');
      const bodyText = titleOnly ? '' : getPagePlainText(page.id);
      const normBody = titleOnly ? '' : normalizeForSearch(bodyText);

      if (tokens.length === 0) {
        const recIdx = recentRank.get(page.id);
        const recScore = recIdx !== undefined ? 1000 - recIdx : 0;
        scored.push({
          page,
          score: recScore,
          snippet: bodyText ? bodyText.slice(0, 120) : '',
          matchSource: recIdx !== undefined ? 'recent' : 'title',
        });
        continue;
      }

      const titleMatch = tokens.every((t) => normTitle.includes(t));
      const bodyMatch = !titleOnly && tokens.every((t) => normBody.includes(t));
      const combinedMatch =
        !titleOnly && !titleMatch && !bodyMatch && tokens.every((t) => `${normTitle} ${normBody}`.includes(t));

      if (!titleMatch && !bodyMatch && !combinedMatch) continue;

      let score = 0;
      if (normTitle === normQuery) score += 100;
      else if (normTitle.startsWith(normQuery)) score += 60;
      else if (titleMatch) score += 40;
      if (bodyMatch) score += 20;
      if (combinedMatch) score += 10;

      const matchSource: 'title' | 'content' | 'both' =
        titleMatch && bodyMatch ? 'both' : titleMatch ? 'title' : 'content';

      scored.push({
        page,
        score,
        snippet: bodyText ? extractSnippet(bodyText, normQuery) : '',
        matchSource,
      });
    }

    scored.sort((a, b) => {
      if (sort === 'edited_desc') {
        return (b.page.updatedAt ?? '').localeCompare(a.page.updatedAt ?? '');
      }
      if (sort === 'edited_asc') {
        return (a.page.updatedAt ?? '').localeCompare(b.page.updatedAt ?? '');
      }
      if (sort === 'created_desc') {
        return (b.page.createdAt ?? '').localeCompare(a.page.createdAt ?? '');
      }
      if (sort === 'created_asc') {
        return (a.page.createdAt ?? '').localeCompare(b.page.createdAt ?? '');
      }
      if (b.score !== a.score) return b.score - a.score;
      return (b.page.updatedAt ?? '').localeCompare(a.page.updatedAt ?? '');
    });

    return scored;
  }, [
    pages,
    query,
    titleOnly,
    createdBy,
    scopeFilter,
    datePreset,
    dateFrom,
    dateTo,
    sort,
    recentVisits,
    getPagePlainText,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) => (results.length === 0 ? 0 : Math.min(prev, results.length - 1)));
  }, [results.length]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((i) => (i + 1) % results.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((i) => (i - 1 + results.length) % results.length);
      }
    } else if (e.key === 'Enter') {
      const target = results[selectedIndex];
      if (target) {
        e.preventDefault();
        if (e.shiftKey || e.altKey) {
          onOpenPeek(target.page.id, 'side');
        } else {
          onSelectPage(target.page.id);
        }
        onClose();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const resetFilters = () => {
    setTitleOnly(false);
    setCreatedBy('');
    setScopeFilter('');
    setDatePreset('any');
    setDateFrom('');
    setDateTo('');
    setSort('relevance');
  };

  return (
    <div
      data-testid="quick-search-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-16 p-4"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        role="dialog"
        aria-label="Quick search"
        className="w-full max-w-2xl overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header (Zero AI Q&A — R1) */}
        <div
          className="flex items-center gap-2 border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <Search size={16} className="shrink-0 opacity-60" />
          <input
            ref={inputRef}
            type="text"
            data-testid="quick-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search pages and block content…"
            className="flex-1 bg-transparent text-sm outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear query"
              className="rounded p-1 opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
              onClick={() => setQuery('')}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            data-testid="quick-search-toggle-filters"
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              showFilters || activeFilterCount > 0 ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30' : 'hover:bg-neutral-500/10'
            }`}
            style={
              showFilters || activeFilterCount > 0
                ? undefined
                : { borderColor: 'var(--yesson-border)' }
            }
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={12} />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
          <button
            type="button"
            aria-label="Close search"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        {/* Notion-Style Filter Bar */}
        <div
          data-testid="quick-search-filter-bar"
          className="flex flex-wrap items-center gap-1.5 border-b px-3.5 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <button
            type="button"
            data-testid="search-filter-title-only"
            aria-pressed={titleOnly}
            className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium cursor-pointer ${
              titleOnly
                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/40'
                : 'hover:bg-neutral-500/10'
            }`}
            style={titleOnly ? undefined : { borderColor: 'var(--yesson-border)' }}
            onClick={() => setTitleOnly((v) => !v)}
          >
            <Filter size={11} />
            Title only
          </button>

          <label className="flex items-center gap-1 rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
            <ArrowDownUp size={11} className="opacity-60" />
            <select
              aria-label="Sort results"
              data-testid="search-filter-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as SearchSort)}
              className="bg-transparent text-[11px] outline-none cursor-pointer"
            >
              <option value="relevance">Best match</option>
              <option value="edited_desc">Last edited: Newest</option>
              <option value="edited_asc">Last edited: Oldest</option>
              <option value="created_desc">Created: Newest</option>
              <option value="created_asc">Created: Oldest</option>
            </select>
          </label>

          {showFilters && (
            <>
              <label className="flex items-center gap-1 rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
                <User size={11} className="opacity-60" />
                <select
                  aria-label="Created by"
                  data-testid="search-filter-created-by"
                  value={createdBy}
                  onChange={(e) => setCreatedBy(e.target.value)}
                  className="bg-transparent text-[11px] outline-none cursor-pointer"
                >
                  <option value="">Created by: Anyone</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1 rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
                <FolderTree size={11} className="opacity-60" />
                <select
                  aria-label="In page or teamspace"
                  data-testid="search-filter-scope"
                  value={scopeFilter}
                  onChange={(e) => setScopeFilter(e.target.value)}
                  className="bg-transparent text-[11px] outline-none cursor-pointer max-w-44"
                >
                  <option value="">In: Everywhere</option>
                  {teamspaces.length > 0 && (
                    <optgroup label="Teamspaces">
                      {teamspaces.map((ts) => (
                        <option key={ts.id} value={`ts:${ts.id}`}>
                          {ts.icon} {ts.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Pages">
                    {pages.map((p) => (
                      <option key={p.id} value={`page:${p.id}`}>
                        {p.title || 'Untitled'}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>

              <label className="flex items-center gap-1 rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
                <Calendar size={11} className="opacity-60" />
                <select
                  aria-label="Date range"
                  data-testid="search-filter-date"
                  value={datePreset}
                  onChange={(e) => setDatePreset(e.target.value as DateRangePreset)}
                  className="bg-transparent text-[11px] outline-none cursor-pointer"
                >
                  <option value="any">Date: Any time</option>
                  <option value="today">Today</option>
                  <option value="7d">Past 7 days</option>
                  <option value="30d">Past 30 days</option>
                  <option value="custom">Custom range…</option>
                </select>
              </label>

              {datePreset === 'custom' && (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    aria-label="From date"
                    data-testid="search-filter-date-from"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="rounded border bg-transparent px-1.5 py-0.5 text-[11px]"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <span className="opacity-50">–</span>
                  <input
                    type="date"
                    aria-label="To date"
                    data-testid="search-filter-date-to"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="rounded border bg-transparent px-1.5 py-0.5 text-[11px]"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                </div>
              )}

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  data-testid="search-filter-reset"
                  className="ml-auto text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  onClick={resetFilters}
                >
                  Reset
                </button>
              )}
            </>
          )}
        </div>

        {/* Results List */}
        <div
          data-testid="quick-search-results"
          role="listbox"
          className="max-h-96 overflow-y-auto p-2 space-y-0.5 text-xs"
        >
          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
            <span className="flex items-center gap-1">
              {!query.trim() ? (
                <>
                  <Clock size={11} />
                  Recently visited & workspace pages
                </>
              ) : (
                `Results (${results.length})`
              )}
            </span>
            <span>↑↓ Navigate · ↵ Open · Shift+↵ Peek</span>
          </div>

          {results.length === 0 ? (
            <p data-testid="quick-search-empty" className="py-10 text-center opacity-60">
              No matching pages found.
            </p>
          ) : (
            results.map((item, idx) => {
              const breadcrumb = getBreadcrumb(item.page.id);
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={item.page.id}
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`quick-search-item-${item.page.id}`}
                  className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors ${
                    isSelected ? 'bg-blue-500/15' : 'hover:bg-neutral-500/10'
                  }`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <button
                    type="button"
                    className="flex flex-1 items-start gap-2.5 text-left min-w-0 cursor-pointer"
                    onClick={() => {
                      onSelectPage(item.page.id);
                      onClose();
                    }}
                  >
                    <span className="mt-0.5 shrink-0">
                      <PageIconDisplay icon={item.page.icon} size="sm" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-[13px]">
                          {item.page.title || 'Untitled'}
                        </span>
                        {breadcrumb && (
                          <span className="truncate text-[11px] opacity-50">— {breadcrumb}</span>
                        )}
                      </div>
                      {item.snippet && (
                        <p className="mt-0.5 truncate text-[11px] opacity-65">{item.snippet}</p>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    title="Open in Side Peek"
                    className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                    onClick={() => {
                      onOpenPeek(item.page.id, 'side');
                      onClose();
                    }}
                  >
                    <PanelRight size={12} />
                    Peek
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
