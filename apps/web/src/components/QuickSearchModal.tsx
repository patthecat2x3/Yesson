import type { SearchSort } from '@yesson/contracts';
import { type PeekMode, pushEscapeHandler, Select, useFocusTrap } from '@yesson/ui';
import {
  ArrowDownUp,
  Calendar,
  Clock,
  Database,
  Filter,
  FolderTree,
  Moon,
  PanelRight,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';
import type { RecentVisitEntry, WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord } from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';

export interface QuickSearchModalProps {
  open: boolean;
  initialQuery?: string | undefined;
  onClose: () => void;
  pages: readonly WorkspacePageRecord[];
  teamspaces: readonly TeamspaceRecord[];
  people: readonly WorkspacePerson[];
  recentVisits: readonly RecentVisitEntry[];
  getPagePlainText: (pageId: string) => string;
  onSelectPage: (pageId: string, blockUuid?: string | null) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onOpenDatabaseRow?: (
    collectionId: string,
    rowId: string,
    rowTitle: string,
    peekPreference: DatabasePeekPreference,
  ) => void;
  onCreatePage?: () => void;
  onToggleTheme?: () => void;
  onOpenSettings?: () => void;
  onOpenTrash?: () => void;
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

function highlightMatch(text: string, rawQuery: string): ReactNode {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0 || !text) return text;

  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="rounded-xs px-0.5 text-inherit"
        style={{ backgroundColor: 'var(--yesson-accent-subtle)' }}
      >
        {part}
      </mark>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

function isLocalToday(iso: string | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

type SearchResultEntry =
  | {
      kind: 'page';
      key: string;
      page: WorkspacePageRecord;
      score: number;
      snippet: string;
      updatedAt: string;
      group: 'today' | 'older';
    }
  | {
      kind: 'database_row';
      key: string;
      collectionId: string;
      collectionTitle: string;
      collectionIcon: string;
      rowId: string;
      rowTitle: string;
      score: number;
      snippet: string;
      updatedAt: string;
      group: 'today' | 'older';
    }
  | {
      kind: 'action';
      key: string;
      actionId: 'new-page' | 'toggle-theme' | 'open-settings' | 'open-trash';
      label: string;
      subtitle: string;
      icon: ReactNode;
      run: () => void;
    };

export function QuickSearchModal({
  open,
  initialQuery,
  onClose,
  pages,
  teamspaces,
  people,
  recentVisits,
  getPagePlainText,
  onSelectPage,
  onOpenPeek,
  onOpenDatabaseRow,
  onCreatePage,
  onToggleTheme,
  onOpenSettings,
  onOpenTrash,
}: QuickSearchModalProps) {
  const dbStore = useDatabaseStore();
  const escapeId = useId();
  const titleId = `quick-search-title-${escapeId}`;
  const resultsId = `quick-search-results-${escapeId}`;
  const filterBarId = `quick-search-filters-${escapeId}`;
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

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useFocusTrap({
    active: open,
    containerRef: dialogRef,
    initialFocusRef: inputRef,
    trapTab: true,
    autoFocus: true,
    returnFocus: true,
  });

  useEffect(() => {
    if (!open) return;
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
    }
    setSelectedIndex(0);
    return pushEscapeHandler(`quick-search-${escapeId}`, () => onCloseRef.current());
  }, [open, escapeId, initialQuery]);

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

  const { todayItems, olderItems, actionItems, flatItems } = useMemo(() => {
    if (!open) {
      return {
        todayItems: [] as Array<Extract<SearchResultEntry, { kind: 'page' | 'database_row' }>>,
        olderItems: [] as Array<Extract<SearchResultEntry, { kind: 'page' | 'database_row' }>>,
        actionItems: [] as Array<Extract<SearchResultEntry, { kind: 'action' }>>,
        flatItems: [] as SearchResultEntry[],
      };
    }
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
    const recentVisitedAt = new Map<string, string>();
    recentVisits.forEach((v, idx) => {
      recentRank.set(v.pageId, idx);
      recentVisitedAt.set(v.pageId, v.visitedAt);
    });

    const matchedContent: Array<Extract<SearchResultEntry, { kind: 'page' | 'database_row' }>> = [];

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

      const effectiveTs = recentVisitedAt.get(page.id) ?? page.updatedAt ?? '';
      const group: 'today' | 'older' = isLocalToday(effectiveTs) ? 'today' : 'older';

      if (tokens.length === 0) {
        const recIdx = recentRank.get(page.id);
        const recScore = recIdx !== undefined ? 1000 - recIdx : 0;
        matchedContent.push({
          kind: 'page',
          key: `page:${page.id}`,
          page,
          score: recScore,
          snippet: bodyText ? bodyText.slice(0, 120) : '',
          updatedAt: page.updatedAt ?? '',
          group,
        });
        continue;
      }

      const titleMatch = tokens.every((t) => normTitle.includes(t));
      const bodyMatch = !titleOnly && tokens.every((t) => normBody.includes(t));
      const combinedMatch =
        !titleOnly &&
        !titleMatch &&
        !bodyMatch &&
        tokens.every((t) => `${normTitle} ${normBody}`.includes(t));

      if (!titleMatch && !bodyMatch && !combinedMatch) continue;

      let score = 0;
      if (normTitle === normQuery) score += 100;
      else if (normTitle.startsWith(normQuery)) score += 60;
      else if (titleMatch) score += 40;
      if (bodyMatch) score += 20;
      if (combinedMatch) score += 10;

      matchedContent.push({
        kind: 'page',
        key: `page:${page.id}`,
        page,
        score,
        snippet: bodyText ? extractSnippet(bodyText, normQuery) : '',
        updatedAt: page.updatedAt ?? '',
        group,
      });
    }

    // Include Database Rows when not filtered to a mismatched page/teamspace or user
    if (!createdBy && !allowedPageIds && !requiredTeamspaceId) {
      for (const col of dbStore.collectionList) {
        const normColTitle = normalizeForSearch(col.title);
        for (const row of col.rows) {
          const updatedMs = row.updatedAt ? new Date(row.updatedAt).getTime() : now;
          if (fromTs !== null && updatedMs < fromTs) continue;
          if (toTs !== null && updatedMs > toTs) continue;

          const rowTitle = row.title || 'Untitled';
          const normRowTitle = normalizeForSearch(rowTitle);
          const snippetSource = titleOnly ? '' : row.contentSnippet || '';
          const normSnippet = titleOnly ? '' : normalizeForSearch(snippetSource);

          if (tokens.length === 0) continue; // Keep empty-query view focused on recent pages + actions

          const titleMatch = tokens.every((t) => normRowTitle.includes(t));
          const bodyMatch = !titleOnly && tokens.every((t) => normSnippet.includes(t));
          const combinedMatch =
            !titleMatch &&
            !bodyMatch &&
            tokens.every((t) => `${normRowTitle} ${normColTitle} ${normSnippet}`.includes(t));

          if (!titleMatch && !bodyMatch && !combinedMatch) continue;

          let score = 0;
          if (normRowTitle === normQuery) score += 95;
          else if (normRowTitle.startsWith(normQuery)) score += 55;
          else if (titleMatch) score += 35;
          if (bodyMatch) score += 18;
          if (combinedMatch) score += 8;

          matchedContent.push({
            kind: 'database_row',
            key: `row:${col.id}:${row.id}`,
            collectionId: col.id,
            collectionTitle: col.title,
            collectionIcon: col.icon,
            rowId: row.id,
            rowTitle,
            score,
            snippet: snippetSource ? extractSnippet(snippetSource, normQuery) : '',
            updatedAt: row.updatedAt,
            group: isLocalToday(row.updatedAt) ? 'today' : 'older',
          });
        }
      }
    }

    matchedContent.sort((a, b) => {
      if (sort === 'edited_desc') return b.updatedAt.localeCompare(a.updatedAt);
      if (sort === 'edited_asc') return a.updatedAt.localeCompare(b.updatedAt);
      if (sort === 'created_desc') {
        const aC = a.kind === 'page' ? (a.page.createdAt ?? a.updatedAt) : a.updatedAt;
        const bC = b.kind === 'page' ? (b.page.createdAt ?? b.updatedAt) : b.updatedAt;
        return bC.localeCompare(aC);
      }
      if (sort === 'created_asc') {
        const aC = a.kind === 'page' ? (a.page.createdAt ?? a.updatedAt) : a.updatedAt;
        const bC = b.kind === 'page' ? (b.page.createdAt ?? b.updatedAt) : b.updatedAt;
        return aC.localeCompare(bC);
      }
      if (b.score !== a.score) return b.score - a.score;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    const today = matchedContent.filter((item) => item.group === 'today');
    const older = matchedContent.filter((item) => item.group === 'older');

    const baseActions: Array<Extract<SearchResultEntry, { kind: 'action' }>> = [];
    if (onCreatePage) {
      baseActions.push({
        kind: 'action',
        key: 'action:new-page',
        actionId: 'new-page',
        label: 'New page',
        subtitle: 'Create a blank page in workspace',
        icon: <Plus size={13} />,
        run: onCreatePage,
      });
    }
    if (onToggleTheme) {
      baseActions.push({
        kind: 'action',
        key: 'action:toggle-theme',
        actionId: 'toggle-theme',
        label: 'Toggle dark mode',
        subtitle: 'Switch between Light and Dark appearance',
        icon: <Moon size={13} />,
        run: onToggleTheme,
      });
    }
    if (onOpenSettings) {
      baseActions.push({
        kind: 'action',
        key: 'action:open-settings',
        actionId: 'open-settings',
        label: 'Open Settings',
        subtitle: 'Workspace preferences, members & diagnostics',
        icon: <Settings size={13} />,
        run: onOpenSettings,
      });
    }
    if (onOpenTrash) {
      baseActions.push({
        kind: 'action',
        key: 'action:open-trash',
        actionId: 'open-trash',
        label: 'Open Trash',
        subtitle: 'Search and restore deleted pages',
        icon: <Trash2 size={13} />,
        run: onOpenTrash,
      });
    }

    const actions =
      tokens.length === 0
        ? baseActions
        : baseActions.filter((a) => {
            const hay = normalizeForSearch(`${a.label} ${a.subtitle}`);
            return tokens.every((t) => hay.includes(t));
          });

    return {
      todayItems: today,
      olderItems: older,
      actionItems: actions,
      flatItems: [...today, ...older, ...actions] as SearchResultEntry[],
    };
  }, [
    open,
    pages,
    dbStore.collectionList,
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
    onCreatePage,
    onToggleTheme,
    onOpenSettings,
    onOpenTrash,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) => (flatItems.length === 0 ? 0 : Math.min(prev, flatItems.length - 1)));
  }, [flatItems.length]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, open]);

  if (!open) return null;

  const executeItem = (target: SearchResultEntry, peek: boolean) => {
    if (target.kind === 'page') {
      if (peek) {
        onOpenPeek(target.page.id, 'side');
      } else {
        onSelectPage(target.page.id);
      }
      onClose();
      return;
    }
    if (target.kind === 'database_row') {
      if (onOpenDatabaseRow) {
        onOpenDatabaseRow(target.collectionId, target.rowId, target.rowTitle, 'side');
      }
      onClose();
      return;
    }
    target.run();
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((i) => (i + 1) % flatItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === 'Enter') {
      const target = flatItems[selectedIndex];
      if (target) {
        e.preventDefault();
        executeItem(target, e.shiftKey || e.altKey);
      }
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

  const activeOptionId =
    flatItems.length > 0 && flatItems[selectedIndex]
      ? `${resultsId}-opt-${selectedIndex}`
      : undefined;

  const renderResultRow = (item: SearchResultEntry, globalIdx: number) => {
    const isSelected = globalIdx === selectedIndex;
    const optionId = `${resultsId}-opt-${globalIdx}`;

    if (item.kind === 'action') {
      return (
        <div
          key={item.key}
          id={optionId}
          ref={(el) => {
            itemRefs.current[globalIdx] = el;
          }}
          role="option"
          aria-selected={isSelected}
          data-testid={`quick-search-action-${item.actionId}`}
          className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors cursor-pointer ${
            isSelected ? 'yesson-active' : 'yesson-hover'
          }`}
          style={isSelected ? { backgroundColor: 'var(--yesson-accent-subtle)' } : undefined}
          onMouseEnter={() => setSelectedIndex(globalIdx)}
          onClick={() => executeItem(item, false)}
        >
          <div className="flex flex-1 items-center gap-2.5 text-left min-w-0">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              {item.icon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[13px]">
                {highlightMatch(item.label, query)}
              </div>
              <div className="truncate text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {item.subtitle}
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (item.kind === 'database_row') {
      return (
        <div
          key={item.key}
          id={optionId}
          ref={(el) => {
            itemRefs.current[globalIdx] = el;
          }}
          role="option"
          aria-selected={isSelected}
          data-testid={`quick-search-row-${item.rowId}`}
          className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors cursor-pointer ${
            isSelected ? 'yesson-active' : 'yesson-hover'
          }`}
          style={isSelected ? { backgroundColor: 'var(--yesson-accent-subtle)' } : undefined}
          onMouseEnter={() => setSelectedIndex(globalIdx)}
          onClick={() => executeItem(item, false)}
        >
          <div className="flex flex-1 items-start gap-2.5 text-left min-w-0">
            <span className="mt-0.5 shrink-0 opacity-75">
              <Database size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-[13px]">
                  {highlightMatch(item.rowTitle, query)}
                </span>
                <span
                  className="truncate text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  in {item.collectionIcon} {item.collectionTitle}
                </span>
              </div>
              {item.snippet && (
                <p
                  className="mt-0.5 truncate text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {highlightMatch(item.snippet, query)}
                </p>
              )}
            </div>
          </div>
          <span
            title="Open in Side Peek (Shift+Enter)"
            className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-0 group-hover:opacity-100 yesson-hover transition-opacity cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              executeItem(item, true);
            }}
          >
            <PanelRight size={12} />
            Peek
          </span>
        </div>
      );
    }

    const breadcrumb = getBreadcrumb(item.page.id);
    return (
      <div
        key={item.key}
        id={optionId}
        ref={(el) => {
          itemRefs.current[globalIdx] = el;
        }}
        role="option"
        aria-selected={isSelected}
        data-testid={`quick-search-item-${item.page.id}`}
        className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors cursor-pointer ${
          isSelected ? 'yesson-active' : 'yesson-hover'
        }`}
        style={isSelected ? { backgroundColor: 'var(--yesson-accent-subtle)' } : undefined}
        onMouseEnter={() => setSelectedIndex(globalIdx)}
        onClick={() => executeItem(item, false)}
      >
        <div className="flex flex-1 items-start gap-2.5 text-left min-w-0">
          <span className="mt-0.5 shrink-0">
            <PageIconDisplay icon={item.page.icon} size="sm" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium text-[13px]">
                {highlightMatch(item.page.title || 'Untitled', query)}
              </span>
              {breadcrumb && (
                <span
                  className="truncate text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  — {breadcrumb}
                </span>
              )}
            </div>
            {item.snippet && (
              <p
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {highlightMatch(item.snippet, query)}
              </p>
            )}
          </div>
        </div>
        <span
          title="Open in Side Peek (Shift+Enter)"
          className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-0 group-hover:opacity-100 yesson-hover transition-opacity cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            executeItem(item, true);
          }}
        >
          <PanelRight size={12} />
          Peek
        </span>
      </div>
    );
  };

  let runningIdx = 0;

  return (
    <div
      data-testid="quick-search-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-16 p-4"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-2xl overflow-hidden rounded-xl border outline-none"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="sr-only">
          Quick search
        </h2>
        {/* Search Input Header (Zero AI Q&A — R1) */}
        <div
          className="flex items-center gap-2 border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <Search size={16} className="shrink-0 opacity-60" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search pages, database rows, or actions"
            aria-expanded={true}
            aria-autocomplete="list"
            aria-controls={resultsId}
            aria-activedescendant={activeOptionId}
            data-testid="quick-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search pages, database rows, or actions…"
            className="flex-1 bg-transparent text-sm outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear query"
              className="rounded p-1 opacity-60 yesson-hover hover:opacity-100 cursor-pointer"
              onClick={() => setQuery('')}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            data-testid="quick-search-toggle-filters"
            aria-expanded={showFilters}
            aria-controls={showFilters ? filterBarId : undefined}
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              showFilters || activeFilterCount > 0 ? '' : 'yesson-hover'
            }`}
            style={
              showFilters || activeFilterCount > 0
                ? {
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    color: 'var(--yesson-accent)',
                    borderColor: 'var(--yesson-accent)',
                  }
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
            className="rounded p-1 yesson-hover cursor-pointer"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        {/* Collapsible Notion-Style Filter Bar (hidden until Filters toggle is clicked) */}
        {showFilters && (
          <div
            id={filterBarId}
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
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium cursor-pointer ${
                titleOnly ? '' : 'yesson-hover'
              }`}
              style={
                titleOnly
                  ? {
                      backgroundColor: 'var(--yesson-accent-subtle)',
                      color: 'var(--yesson-accent)',
                      borderColor: 'var(--yesson-accent)',
                    }
                  : { borderColor: 'var(--yesson-border)' }
              }
              onClick={() => setTitleOnly((v) => !v)}
            >
              <Filter size={11} />
              Title only
            </button>

            <Select
              ariaLabel="Sort results"
              data-testid="search-filter-sort"
              value={sort}
              onValueChange={(v) => setSort(v as SearchSort)}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: 'relevance', label: 'Best match', icon: <ArrowDownUp size={11} /> },
                { value: 'edited_desc', label: 'Last edited: Newest' },
                { value: 'edited_asc', label: 'Last edited: Oldest' },
                { value: 'created_desc', label: 'Created: Newest' },
                { value: 'created_asc', label: 'Created: Oldest' },
              ]}
            />

            <Select
              ariaLabel="Created by"
              data-testid="search-filter-created-by"
              value={createdBy}
              onValueChange={setCreatedBy}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: '', label: 'Created by: Anyone', icon: <User size={11} /> },
                ...people.map((person) => ({
                  value: person.id,
                  label: person.name,
                })),
              ]}
            />

            <Select
              ariaLabel="In page or teamspace"
              data-testid="search-filter-scope"
              value={scopeFilter}
              onValueChange={setScopeFilter}
              className="h-6 max-w-44 rounded-full px-2 text-[11px]"
              options={[
                { value: '', label: 'In: Everywhere', icon: <FolderTree size={11} /> },
                ...teamspaces.map((ts) => ({
                  value: `ts:${ts.id}`,
                  label: `${ts.icon} ${ts.name}`,
                  description: 'Teamspace',
                })),
                ...pages.map((p) => ({
                  value: `page:${p.id}`,
                  label: p.title || 'Untitled',
                  description: 'Page subtree',
                })),
              ]}
            />

            <Select
              ariaLabel="Date range"
              data-testid="search-filter-date"
              value={datePreset}
              onValueChange={(v) => setDatePreset(v as DateRangePreset)}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: 'any', label: 'Date: Any time', icon: <Calendar size={11} /> },
                { value: 'today', label: 'Today' },
                { value: '7d', label: 'Past 7 days' },
                { value: '30d', label: 'Past 30 days' },
                { value: 'custom', label: 'Custom range…' },
              ]}
            />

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
                className="ml-auto text-[11px] hover:underline cursor-pointer"
                style={{ color: 'var(--yesson-accent)' }}
                onClick={resetFilters}
              >
                Reset
              </button>
            )}
          </div>
        )}

        {/* Grouped Results List: Today / Older / Actions */}
        <div
          id={resultsId}
          data-testid="quick-search-results"
          role="listbox"
          aria-label="Search results"
          className="max-h-96 overflow-y-auto p-2 space-y-2 text-xs"
        >
          {flatItems.length === 0 ? (
            <div
              role="option"
              aria-disabled="true"
              aria-selected={false}
              data-testid="quick-search-empty"
              className="py-10 text-center"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              No matching pages or database rows found.
            </div>
          ) : (
            <>
              {todayItems.length > 0 && (
                <div
                  role="group"
                  aria-labelledby={`${resultsId}-group-today`}
                  className="space-y-0.5"
                >
                  <div
                    id={`${resultsId}-group-today`}
                    role="presentation"
                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    <Clock size={11} aria-hidden="true" />
                    Today
                  </div>
                  {todayItems.map((item) => {
                    const idx = runningIdx++;
                    return renderResultRow(item, idx);
                  })}
                </div>
              )}

              {olderItems.length > 0 && (
                <div
                  role="group"
                  aria-labelledby={`${resultsId}-group-older`}
                  className="space-y-0.5"
                >
                  <div
                    id={`${resultsId}-group-older`}
                    role="presentation"
                    className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    Older
                  </div>
                  {olderItems.map((item) => {
                    const idx = runningIdx++;
                    return renderResultRow(item, idx);
                  })}
                </div>
              )}

              {actionItems.length > 0 && (
                <div
                  role="group"
                  aria-labelledby={`${resultsId}-group-actions`}
                  className="space-y-0.5"
                >
                  <div
                    id={`${resultsId}-group-actions`}
                    role="presentation"
                    className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    Actions
                  </div>
                  {actionItems.map((item) => {
                    const idx = runningIdx++;
                    return renderResultRow(item, idx);
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Clean Bottom Shortcut Hints Footer */}
        <footer
          data-testid="quick-search-footer"
          className="flex items-center justify-between border-t px-3.5 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <span>↑↓ Navigate · ↵ Open · ⇧↵ Side Peek · Esc Close</span>
          <span>
            {todayItems.length + olderItems.length} result
            {todayItems.length + olderItems.length === 1 ? '' : 's'}
          </span>
        </footer>
      </div>
    </div>
  );
}
