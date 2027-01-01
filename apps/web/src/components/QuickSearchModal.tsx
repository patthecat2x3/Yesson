import type {
  IconCover,
  SearchQueryInput,
  SearchResponse,
  SearchResultItem,
  SearchSort,
} from '@yesson/contracts';
import { type PeekMode, pushEscapeHandler, Select, Tooltip, useFocusTrap } from '@yesson/ui';
import {
  ArrowDownUp,
  Calendar,
  Clock,
  Database,
  Filter,
  FolderTree,
  Layers,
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
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';
import { formatNumber } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { RecentVisitEntry, WorkspacePerson } from '../types/inbox';
import type { PageIcon, WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord } from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';
import {
  type BlockTypeFilter,
  type DateRangePreset,
  buildServerSearchRequest,
  mergeCursorSearchItems,
  parseMarkedSnippetHtml,
} from './quick-search-utils';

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
  onServerSearch?: (
    query: Omit<SearchQueryInput, 'workspace_id'>,
  ) => Promise<SearchResponse | null>;
  pageSize?: number;
  onCreatePage?: () => void;
  onToggleTheme?: () => void;
  onOpenSettings?: () => void;
  onOpenTrash?: () => void;
}

const DEFAULT_PAGE_SIZE = 20;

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
        className="rounded-xs px-0.5 font-medium"
        style={{ backgroundColor: 'var(--yesson-accent-subtle)', color: 'var(--yesson-text)' }}
      >
        {part}
      </mark>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

/**
 * Renders server `ts_headline()` `<mark>` snippets strictly as React nodes
 * without `dangerouslySetInnerHTML` (zero XSS risk).
 */
function renderMarkedSnippetHtml(snippetHtml: string): ReactNode {
  const segments = parseMarkedSnippetHtml(snippetHtml);
  if (segments.length === 0) return null;
  return segments.map((seg, idx) =>
    seg.marked ? (
      <mark
        key={idx}
        data-testid="quick-search-mark"
        className="rounded-xs px-0.5 font-medium"
        style={{ backgroundColor: 'var(--yesson-accent-subtle)', color: 'var(--yesson-text)' }}
      >
        {seg.text}
      </mark>
    ) : (
      <Fragment key={idx}>{seg.text}</Fragment>
    ),
  );
}

function iconCoverToPageIcon(iconCover: IconCover | undefined): PageIcon | null {
  const raw = iconCover?.icon;
  if (!raw || typeof raw !== 'object') return null;
  if (raw.type === 'emoji' && raw.value) return { type: 'emoji', value: raw.value };
  if (raw.type === 'lucide' && raw.value) return { type: 'lucide', value: raw.value };
  if (raw.type === 'url' && raw.value) return { type: 'url', value: raw.value };
  return null;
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
      kind: 'server_item';
      key: string;
      item: SearchResultItem;
      updatedAt: string;
      group: 'today' | 'older';
    }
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
  onServerSearch,
  pageSize = DEFAULT_PAGE_SIZE,
  onCreatePage,
  onToggleTheme,
  onOpenSettings,
  onOpenTrash,
}: QuickSearchModalProps) {
  const { formatPrefs, t } = useI18n();
  const dbStore = useDatabaseStore();
  const escapeId = useId();
  const titleId = `quick-search-title-${escapeId}`;
  const resultsId = `quick-search-results-${escapeId}`;
  const filterBarId = `quick-search-filters-${escapeId}`;
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [titleOnly, setTitleOnly] = useState(false);
  const [blockTypeFilter, setBlockTypeFilter] = useState<BlockTypeFilter>('all');
  const [createdBy, setCreatedBy] = useState<string>('');
  const [scopeFilter, setScopeFilter] = useState<string>(''); // '' | 'ts:<id>' | 'page:<id>'
  const [datePreset, setDatePreset] = useState<DateRangePreset>('any');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [sort, setSort] = useState<SearchSort>('relevance');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [localVisibleLimit, setLocalVisibleLimit] = useState(pageSize);

  // Server-backed search state (activated when `onServerSearch` is provided)
  const [serverItems, setServerItems] = useState<SearchResultItem[] | null>(null);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalIsEstimate, setServerTotalIsEstimate] = useState(false);
  const [serverNextCursor, setServerNextCursor] = useState<string | null>(null);
  const [serverHasMore, setServerHasMore] = useState(false);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverLoadingMore, setServerLoadingMore] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onServerSearchRef = useRef(onServerSearch);
  onServerSearchRef.current = onServerSearch;
  const serverReqSeqRef = useRef(0);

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
    setLocalVisibleLimit(pageSize);
    return pushEscapeHandler(`quick-search-${escapeId}`, () => onCloseRef.current());
  }, [open, escapeId, initialQuery, pageSize]);

  // Reset local pagination window whenever query or filters change
  useEffect(() => {
    setLocalVisibleLimit(pageSize);
  }, [
    query,
    titleOnly,
    blockTypeFilter,
    createdBy,
    scopeFilter,
    datePreset,
    dateFrom,
    dateTo,
    sort,
    pageSize,
  ]);

  // Server-backed search effect (debounced when typing, instant on open/filter change)
  useEffect(() => {
    if (!open || !onServerSearchRef.current) {
      setServerItems(null);
      setServerNextCursor(null);
      setServerHasMore(false);
      setServerTotal(0);
      setServerTotalIsEstimate(false);
      setServerLoading(false);
      setServerLoadingMore(false);
      return;
    }

    const reqId = ++serverReqSeqRef.current;
    const delayMs = query.trim().length > 0 ? 120 : 0;

    setServerLoading(true);
    const timer = globalThis.setTimeout(() => {
      const fn = onServerSearchRef.current;
      if (!fn) return;
      const payload = buildServerSearchRequest({
        query,
        titleOnly,
        createdBy,
        scopeFilter,
        datePreset,
        dateFrom,
        dateTo,
        blockTypeFilter,
        sort,
        limit: pageSize,
      });

      void fn(payload)
        .then((res) => {
          if (serverReqSeqRef.current !== reqId) return;
          if (!res) {
            setServerItems(null);
            setServerNextCursor(null);
            setServerHasMore(false);
            setServerTotal(0);
            setServerTotalIsEstimate(false);
          } else {
            setServerItems(res.items);
            setServerNextCursor(res.next_cursor ?? null);
            setServerHasMore(Boolean(res.has_more && res.next_cursor));
            setServerTotal(res.total);
            setServerTotalIsEstimate(Boolean(res.total_is_estimate));
          }
          setServerLoading(false);
        })
        .catch(() => {
          if (serverReqSeqRef.current !== reqId) return;
          // Graceful fallback to instant local search on transient network errors
          setServerItems(null);
          setServerNextCursor(null);
          setServerHasMore(false);
          setServerLoading(false);
        });
    }, delayMs);

    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [
    open,
    onServerSearch,
    query,
    titleOnly,
    blockTypeFilter,
    createdBy,
    scopeFilter,
    datePreset,
    dateFrom,
    dateTo,
    sort,
    pageSize,
  ]);

  const handleLoadMore = useCallback(() => {
    if (serverItems !== null && onServerSearchRef.current) {
      if (!serverNextCursor || serverLoadingMore) return;
      const reqId = ++serverReqSeqRef.current;
      setServerLoadingMore(true);
      const payload = buildServerSearchRequest({
        query,
        titleOnly,
        createdBy,
        scopeFilter,
        datePreset,
        dateFrom,
        dateTo,
        blockTypeFilter,
        sort,
        limit: pageSize,
        cursor: serverNextCursor,
      });
      void onServerSearchRef
        .current(payload)
        .then((res) => {
          if (serverReqSeqRef.current !== reqId) return;
          if (res) {
            setServerItems((prev) => mergeCursorSearchItems(prev ?? [], res.items));
            setServerNextCursor(res.next_cursor ?? null);
            setServerHasMore(Boolean(res.has_more && res.next_cursor));
            setServerTotal(res.total);
            setServerTotalIsEstimate(Boolean(res.total_is_estimate));
          }
          setServerLoadingMore(false);
        })
        .catch(() => {
          if (serverReqSeqRef.current !== reqId) return;
          setServerLoadingMore(false);
        });
      return;
    }

    setLocalVisibleLimit((prev) => prev + pageSize);
  }, [
    serverItems,
    serverNextCursor,
    serverLoadingMore,
    query,
    titleOnly,
    createdBy,
    scopeFilter,
    datePreset,
    dateFrom,
    dateTo,
    blockTypeFilter,
    sort,
    pageSize,
  ]);

  const activeFilterCount =
    (titleOnly ? 1 : 0) +
    (blockTypeFilter !== 'all' ? 1 : 0) +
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
      chain.unshift(p.title || t('common.untitled'));
      cur = p.parentId;
    }
    return chain.join(' / ');
  };

  const {
    todayItems,
    olderItems,
    actionItems,
    flatItems,
    hasMoreResults,
    shownContentCount,
    totalContentCount,
    totalIsEstimate,
  } = useMemo(() => {
    if (!open) {
      return {
        todayItems: [] as Array<
          Extract<SearchResultEntry, { kind: 'page' | 'database_row' | 'server_item' }>
        >,
        olderItems: [] as Array<
          Extract<SearchResultEntry, { kind: 'page' | 'database_row' | 'server_item' }>
        >,
        actionItems: [] as Array<Extract<SearchResultEntry, { kind: 'action' }>>,
        flatItems: [] as SearchResultEntry[],
        hasMoreResults: false,
        shownContentCount: 0,
        totalContentCount: 0,
        totalIsEstimate: false,
      };
    }

    const normQuery = normalizeForSearch(query);
    const tokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];

    const baseActions: Array<Extract<SearchResultEntry, { kind: 'action' }>> = [];
    if (onCreatePage) {
      baseActions.push({
        kind: 'action',
        key: 'action:new-page',
        actionId: 'new-page',
        label: t('common.newPage'),
        subtitle: t('search.createABlankPageInWorkspace'),
        icon: <Plus size={13} />,
        run: onCreatePage,
      });
    }
    if (onToggleTheme) {
      baseActions.push({
        kind: 'action',
        key: 'action:toggle-theme',
        actionId: 'toggle-theme',
        label: t('search.toggleDarkMode'),
        subtitle: t('search.switchBetweenLightAndDarkAppearance'),
        icon: <Moon size={13} />,
        run: onToggleTheme,
      });
    }
    if (onOpenSettings) {
      baseActions.push({
        kind: 'action',
        key: 'action:open-settings',
        actionId: 'open-settings',
        label: t('search.openSettings'),
        subtitle: t('search.workspacePreferencesMembersAndDiagnostics'),
        icon: <Settings size={13} />,
        run: onOpenSettings,
      });
    }
    if (onOpenTrash) {
      baseActions.push({
        kind: 'action',
        key: 'action:open-trash',
        actionId: 'open-trash',
        label: t('search.openTrash'),
        subtitle: t('search.searchAndRestoreDeletedPages'),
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

    // Server-backed mode: preserve exact server ranking, ts_headline snippets & cursor paging
    if (serverItems !== null) {
      const entries: Array<Extract<SearchResultEntry, { kind: 'server_item' }>> = serverItems.map(
        (item) => ({
          kind: 'server_item',
          key: `server:${item.page_id}`,
          item,
          updatedAt: item.updated_at,
          group: isLocalToday(item.updated_at) ? 'today' : 'older',
        }),
      );
      const today = entries.filter((e) => e.group === 'today');
      const older = entries.filter((e) => e.group === 'older');
      return {
        todayItems: today,
        olderItems: older,
        actionItems: actions,
        flatItems: [...today, ...older, ...actions] as SearchResultEntry[],
        hasMoreResults: serverHasMore && Boolean(serverNextCursor),
        shownContentCount: entries.length,
        totalContentCount: Math.max(serverTotal, entries.length),
        totalIsEstimate: serverTotalIsEstimate,
      };
    }

    // Local-offline / fallback mode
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

    const dbBlockIds = new Set(dbStore.collectionList.map((c) => c.id));

    const matchedContent: Array<Extract<SearchResultEntry, { kind: 'page' | 'database_row' }>> = [];

    if (blockTypeFilter === 'all' || blockTypeFilter === 'page' || blockTypeFilter === 'database') {
      for (const page of pages) {
        const isDbContainer = dbBlockIds.has(page.id);
        if (blockTypeFilter === 'page' && isDbContainer) continue;
        if (blockTypeFilter === 'database' && !isDbContainer) continue;
        if (createdBy && page.createdBy !== createdBy) continue;
        if (allowedPageIds && !allowedPageIds.has(page.id)) continue;
        if (requiredTeamspaceId && page.teamspaceId !== requiredTeamspaceId) continue;

        const updatedMs = page.updatedAt ? new Date(page.updatedAt).getTime() : now;
        if (fromTs !== null && updatedMs < fromTs) continue;
        if (toTs !== null && updatedMs > toTs) continue;

        const normTitle = normalizeForSearch(page.title || t('common.untitled'));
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
    }

    // Include Database Rows when not filtered to a mismatched page/teamspace, user, or non-row type
    if (
      (blockTypeFilter === 'all' || blockTypeFilter === 'row') &&
      !createdBy &&
      !allowedPageIds &&
      !requiredTeamspaceId
    ) {
      for (const col of dbStore.collectionList) {
        const normColTitle = normalizeForSearch(col.title);
        for (const row of col.rows) {
          const updatedMs = row.updatedAt ? new Date(row.updatedAt).getTime() : now;
          if (fromTs !== null && updatedMs < fromTs) continue;
          if (toTs !== null && updatedMs > toTs) continue;

          const rowTitle = row.title || t('common.untitled');
          const normRowTitle = normalizeForSearch(rowTitle);
          const snippetSource = titleOnly ? '' : row.contentSnippet || '';
          const normSnippet = titleOnly ? '' : normalizeForSearch(snippetSource);

          if (tokens.length === 0 && blockTypeFilter !== 'row') continue;

          let score = 10;
          if (tokens.length > 0) {
            const titleMatch = tokens.every((t) => normRowTitle.includes(t));
            const bodyMatch = !titleOnly && tokens.every((t) => normSnippet.includes(t));
            const combinedMatch =
              !titleMatch &&
              !bodyMatch &&
              tokens.every((t) => `${normRowTitle} ${normColTitle} ${normSnippet}`.includes(t));

            if (!titleMatch && !bodyMatch && !combinedMatch) continue;

            score = 0;
            if (normRowTitle === normQuery) score += 95;
            else if (normRowTitle.startsWith(normQuery)) score += 55;
            else if (titleMatch) score += 35;
            if (bodyMatch) score += 18;
            if (combinedMatch) score += 8;
          }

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

    const visibleContent = matchedContent.slice(0, localVisibleLimit);
    const today = visibleContent.filter((item) => item.group === 'today');
    const older = visibleContent.filter((item) => item.group === 'older');

    return {
      todayItems: today,
      olderItems: older,
      actionItems: actions,
      flatItems: [...today, ...older, ...actions] as SearchResultEntry[],
      hasMoreResults: matchedContent.length > visibleContent.length,
      shownContentCount: visibleContent.length,
      totalContentCount: matchedContent.length,
      totalIsEstimate: false,
    };
  }, [
    open,
    pages,
    dbStore.collectionList,
    query,
    titleOnly,
    blockTypeFilter,
    createdBy,
    scopeFilter,
    datePreset,
    dateFrom,
    dateTo,
    sort,
    recentVisits,
    getPagePlainText,
    localVisibleLimit,
    serverItems,
    serverHasMore,
    serverNextCursor,
    serverTotal,
    serverTotalIsEstimate,
    onCreatePage,
    onToggleTheme,
    onOpenSettings,
    onOpenTrash,
    t,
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
    if (target.kind === 'server_item') {
      const { item } = target;
      if (item.block_type === 'row' && onOpenDatabaseRow) {
        for (const col of dbStore.collectionList) {
          if (col.rows.some((r) => r.id === item.page_id)) {
            onOpenDatabaseRow(col.id, item.page_id, item.title || t('common.untitled'), 'side');
            onClose();
            return;
          }
        }
      }
      if (peek) {
        onOpenPeek(item.page_id, 'side');
      } else {
        onSelectPage(item.page_id, item.block_uuid);
      }
      onClose();
      return;
    }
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
    setBlockTypeFilter('all');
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

    if (item.kind === 'server_item') {
      const hit = item.item;
      const isRow = hit.block_type === 'row';
      const isDatabase = hit.block_type === 'database';
      const breadcrumb = hit.breadcrumb_titles.join(' / ');
      const testId = isRow ? `quick-search-row-${hit.page_id}` : `quick-search-item-${hit.page_id}`;
      const snippetNode = hit.snippet_html
        ? renderMarkedSnippetHtml(hit.snippet_html)
        : hit.snippet
          ? highlightMatch(hit.snippet, query)
          : null;

      return (
        <div
          key={item.key}
          id={optionId}
          ref={(el) => {
            itemRefs.current[globalIdx] = el;
          }}
          role="option"
          aria-selected={isSelected}
          data-testid={testId}
          className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors cursor-pointer ${
            isSelected ? 'yesson-active' : 'yesson-hover'
          }`}
          style={isSelected ? { backgroundColor: 'var(--yesson-accent-subtle)' } : undefined}
          onMouseEnter={() => setSelectedIndex(globalIdx)}
          onClick={() => executeItem(item, false)}
        >
          <div className="flex flex-1 items-start gap-2.5 text-left min-w-0">
            <span className="mt-0.5 shrink-0">
              {isRow || isDatabase ? (
                <Database size={14} className="opacity-75" />
              ) : (
                <PageIconDisplay icon={iconCoverToPageIcon(hit.icon_cover)} size="sm" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-[13px]">
                  {highlightMatch(hit.title || t('common.untitled'), query)}
                </span>
                {(isRow || isDatabase) && (
                  <span
                    className="shrink-0 rounded px-1 py-0.25 text-[10px] font-medium border"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    {isDatabase ? t('common.database') : t('search.row')}
                  </span>
                )}
                {breadcrumb && (
                  <span
                    className="truncate text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    — {breadcrumb}
                  </span>
                )}
              </div>
              {snippetNode && (
                <p
                  data-testid="quick-search-snippet"
                  className="mt-0.5 truncate text-[11px]"
                  style={{ color: isSelected ? 'var(--yesson-text)' : 'var(--yesson-text-muted)' }}
                >
                  {snippetNode}
                </p>
              )}
            </div>
          </div>
          <span
            title={t('search.openInSidePeekShiftEnter')}
            className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-0 group-hover:opacity-100 yesson-hover transition-opacity cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              executeItem(item, true);
            }}
          >
            <PanelRight size={12} />
            {t('search.peek')}
          </span>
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
                  {t('search.inCollectionIconCollectionTitle', {
                    collectionIcon: item.collectionIcon,
                    collectionTitle: item.collectionTitle,
                  })}
                </span>
              </div>
              {item.snippet && (
                <p
                  data-testid="quick-search-snippet"
                  className="mt-0.5 truncate text-[11px]"
                  style={{ color: isSelected ? 'var(--yesson-text)' : 'var(--yesson-text-muted)' }}
                >
                  {highlightMatch(item.snippet, query)}
                </p>
              )}
            </div>
          </div>
          <span
            title={t('search.openInSidePeekShiftEnter')}
            className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-0 group-hover:opacity-100 yesson-hover transition-opacity cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              executeItem(item, true);
            }}
          >
            <PanelRight size={12} />
            {t('search.peek')}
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
                {highlightMatch(item.page.title || t('common.untitled'), query)}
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
                data-testid="quick-search-snippet"
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {highlightMatch(item.snippet, query)}
              </p>
            )}
          </div>
        </div>
        <span
          title={t('search.openInSidePeekShiftEnter')}
          className="shrink-0 flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-0 group-hover:opacity-100 yesson-hover transition-opacity cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            executeItem(item, true);
          }}
        >
          <PanelRight size={12} />
          {t('search.peek')}
        </span>
      </div>
    );
  };

  const selectedEntry = flatItems[selectedIndex] ?? flatItems[0] ?? null;

  let runningIdx = 0;

  return (
    <div
      data-testid="quick-search-modal"
      className="yesson-animate-fade-in fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-start justify-center pt-[10vh] p-4"
      style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.45))' }}
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="yesson-animate-dialog-in flex w-full max-w-[780px] flex-col overflow-hidden rounded-[12px] border outline-none"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
          maxHeight: 'min(580px, 82vh)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="sr-only">
          {t('search.quickSearch')}
        </h2>
        {/* Search Input Header (Zero AI Q&A — R1) */}
        <div
          className="flex shrink-0 items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: 'var(--yesson-border-subtle)' }}
        >
          <Search size={17} className="shrink-0 opacity-60" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={t('search.searchPagesDatabaseRowsOrActions')}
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
            placeholder={t('search.searchPagesDatabaseRowsOrActions2')}
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:opacity-45"
          />
          {query && (
            <button
              type="button"
              aria-label={t('search.clearQuery')}
              className="flex h-6 w-6 items-center justify-center rounded-md opacity-60 yesson-hover hover:opacity-100 cursor-pointer"
              onClick={() => setQuery('')}
            >
              <X size={13.5} />
            </button>
          )}
          <Tooltip
            content={showPreview ? t('common.hidePreviewPane') : t('common.showPreviewPane')}
            asChild
          >
            <button
              type="button"
              data-testid="quick-search-toggle-preview"
              aria-label={showPreview ? t('common.hidePreviewPane') : t('common.showPreviewPane')}
              aria-pressed={showPreview}
              onClick={() => setShowPreview((v) => !v)}
              className="hidden sm:flex h-7 w-7 items-center justify-center rounded-[6px] yesson-hover cursor-pointer transition-colors"
              style={{
                backgroundColor: showPreview ? 'var(--yesson-accent-subtle)' : 'transparent',
                color: showPreview ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
              }}
            >
              <PanelRight size={15} />
            </button>
          </Tooltip>
          <button
            type="button"
            data-testid="quick-search-toggle-filters"
            aria-expanded={showFilters}
            aria-controls={showFilters ? filterBarId : undefined}
            className={`flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium cursor-pointer transition-colors ${
              showFilters || activeFilterCount > 0 ? '' : 'yesson-hover'
            }`}
            style={
              showFilters || activeFilterCount > 0
                ? {
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    color: 'var(--yesson-accent)',
                  }
                : { color: 'var(--yesson-text-muted)' }
            }
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={12.5} />
            <span>
              {t('search.filtersValue', {
                value: activeFilterCount > 0 ? ` (${activeFilterCount})` : '',
              })}
            </span>
          </button>
          <Tooltip content={t('common.closeEsc')} asChild>
            <button
              type="button"
              aria-label={t('common.closeSearch')}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 yesson-hover cursor-pointer"
              onClick={onClose}
            >
              <X size={14.5} />
            </button>
          </Tooltip>
        </div>

        {/* Collapsible Notion-Style Facet Filter Bar (Teamspace, Author, Date, Title only, Type) */}
        {showFilters && (
          <div
            id={filterBarId}
            data-testid="quick-search-filter-bar"
            className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3.5 py-2 text-[11px]"
            style={{
              borderColor: 'var(--yesson-border-subtle)',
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
              {t('common.titleOnly')}
            </button>

            <Select
              ariaLabel={t('search.type')}
              data-testid="search-filter-type"
              value={blockTypeFilter}
              onValueChange={(v) => setBlockTypeFilter(v as BlockTypeFilter)}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: 'all', label: t('search.typeAll'), icon: <Layers size={11} /> },
                { value: 'page', label: t('search.pages') },
                { value: 'database', label: t('search.databases') },
                { value: 'row', label: t('search.databaseRows') },
              ]}
            />

            <Select
              ariaLabel={t('search.sortResults')}
              data-testid="search-filter-sort"
              value={sort}
              onValueChange={(v) => setSort(v as SearchSort)}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                {
                  value: 'relevance',
                  label: t('search.bestMatch'),
                  icon: <ArrowDownUp size={11} />,
                },
                { value: 'edited_desc', label: t('search.lastEditedNewest') },
                { value: 'edited_asc', label: t('search.lastEditedOldest') },
                { value: 'created_desc', label: t('search.createdNewest') },
                { value: 'created_asc', label: t('search.createdOldest') },
              ]}
            />

            <Select
              ariaLabel={t('search.author')}
              data-testid="search-filter-created-by"
              value={createdBy}
              onValueChange={setCreatedBy}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: '', label: t('search.authorAnyone'), icon: <User size={11} /> },
                ...people.map((person) => ({
                  value: person.id,
                  label: person.name,
                })),
              ]}
            />

            <Select
              ariaLabel={t('search.teamspaceOrPage')}
              data-testid="search-filter-scope"
              value={scopeFilter}
              onValueChange={setScopeFilter}
              className="h-6 max-w-44 rounded-full px-2 text-[11px]"
              options={[
                { value: '', label: t('search.teamspaceAll'), icon: <FolderTree size={11} /> },
                ...teamspaces.map((ts) => ({
                  value: `ts:${ts.id}`,
                  label: `${ts.icon} ${ts.name}`,
                  description: t('common.teamspace'),
                })),
                ...pages.map((p) => ({
                  value: `page:${p.id}`,
                  label: p.title || t('common.untitled'),
                  description: t('search.pageSubtree'),
                })),
              ]}
            />

            <Select
              ariaLabel={t('search.dateRange')}
              data-testid="search-filter-date"
              value={datePreset}
              onValueChange={(v) => setDatePreset(v as DateRangePreset)}
              className="h-6 rounded-full px-2 text-[11px]"
              options={[
                { value: 'any', label: t('search.dateAnyTime'), icon: <Calendar size={11} /> },
                { value: 'today', label: t('common.today') },
                { value: '7d', label: t('search.past7Days') },
                { value: '30d', label: t('search.past30Days') },
                { value: 'custom', label: t('search.customRange') },
              ]}
            />

            {datePreset === 'custom' && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  aria-label={t('search.fromDate')}
                  data-testid="search-filter-date-from"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="rounded border bg-transparent px-1.5 py-0.5 text-[11px]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <span className="opacity-50">–</span>
                <input
                  type="date"
                  aria-label={t('search.toDate')}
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
                {t('common.reset')}
              </button>
            )}
          </div>
        )}

        {/* Two-Pane Body: Grouped Results List + Toggleable Live Preview Card (Notion 2026 parity) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            id={resultsId}
            data-testid="quick-search-results"
            role="listbox"
            aria-label={t('search.searchResults')}
            className="min-h-0 flex-1 overflow-y-auto p-2 space-y-2 text-xs"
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
                {serverLoading ? t('search.searching') : t('search.noMatchingPagesOrDatabaseRows')}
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
                      {t('common.today')}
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
                      {t('common.older')}
                    </div>
                    {olderItems.map((item) => {
                      const idx = runningIdx++;
                      return renderResultRow(item, idx);
                    })}
                  </div>
                )}

                {hasMoreResults && (
                  <div className="px-2 py-1">
                    <button
                      type="button"
                      data-testid="quick-search-load-more"
                      disabled={serverLoadingMore}
                      onClick={handleLoadMore}
                      className="w-full rounded-md border px-3 py-1.5 text-center text-[11px] font-medium yesson-hover cursor-pointer disabled:opacity-50"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        color: 'var(--yesson-text)',
                      }}
                    >
                      {serverLoadingMore ? t('search.loadingMore') : t('common.loadMore')}
                    </button>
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
                      {t('search.actions')}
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

          {showPreview && selectedEntry && (
            <aside
              aria-label={t('search.resultPreview')}
              data-testid="quick-search-preview-pane"
              className="hidden sm:flex w-[275px] shrink-0 flex-col border-l p-3"
              style={{ borderColor: 'var(--yesson-border-subtle)' }}
            >
              <div
                className="flex flex-1 flex-col overflow-hidden rounded-[10px] border"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-subtle)',
                }}
              >
                <div
                  className="flex h-16 items-end px-4 pb-2.5"
                  style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-md">
                    {selectedEntry.kind === 'page' ? (
                      <PageIconDisplay icon={selectedEntry.page.icon} size="md" />
                    ) : selectedEntry.kind === 'server_item' ? (
                      <PageIconDisplay
                        icon={iconCoverToPageIcon(selectedEntry.item.icon_cover)}
                        size="md"
                      />
                    ) : selectedEntry.kind === 'database_row' ? (
                      <Database size={18} className="opacity-75" />
                    ) : (
                      selectedEntry.icon
                    )}
                  </span>
                </div>
                <div className="flex flex-1 flex-col gap-1.5 overflow-hidden p-4">
                  <div
                    className="truncate text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {selectedEntry.kind === 'page'
                      ? getBreadcrumb(selectedEntry.page.id) || t('common.workspace')
                      : selectedEntry.kind === 'server_item'
                        ? selectedEntry.item.breadcrumb_titles?.join(' / ') || t('common.workspace')
                        : selectedEntry.kind === 'database_row'
                          ? `${selectedEntry.collectionIcon} ${selectedEntry.collectionTitle}`
                          : t('search.action')}
                  </div>
                  <div className="text-[15px] font-semibold leading-snug">
                    {selectedEntry.kind === 'page'
                      ? selectedEntry.page.title || t('common.newPage')
                      : selectedEntry.kind === 'server_item'
                        ? selectedEntry.item.title || t('common.newPage')
                        : selectedEntry.kind === 'database_row'
                          ? selectedEntry.rowTitle
                          : selectedEntry.label}
                  </div>
                  <p
                    className="mt-1 line-clamp-6 text-[12px] leading-relaxed"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {selectedEntry.kind === 'page'
                      ? getPagePlainText(selectedEntry.page.id).slice(0, 420) ||
                        t('search.pressEnterToOpenThisPage')
                      : selectedEntry.kind === 'server_item'
                        ? (() => {
                            const raw = selectedEntry.item.snippet ?? '';
                            let plain = '';
                            let inTag = false;
                            for (let i = 0; i < raw.length; i += 1) {
                              const ch = raw[i];
                              if (ch === '<') {
                                inTag = true;
                              } else if (ch === '>') {
                                inTag = false;
                              } else if (!inTag) {
                                plain += ch;
                              }
                            }
                            return plain.trim() || t('search.pressEnterToOpenThisResult');
                          })()
                        : selectedEntry.kind === 'database_row'
                          ? selectedEntry.snippet || t('search.pressEnterToOpenThisDatabase')
                          : selectedEntry.subtitle}
                  </p>
                </div>
              </div>
            </aside>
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
          <span>{t('search.navigateOpenSidePeekEscClose')}</span>
          <span data-testid="quick-search-count">
            {hasMoreResults || totalContentCount > shownContentCount
              ? t('search.showingCount', {
                  shown: shownContentCount,
                  total: `${formatNumber(totalContentCount, formatPrefs)}${totalIsEstimate ? '+' : ''}`,
                })
              : t('search.resultCount', { count: shownContentCount })}
          </span>
        </footer>
      </div>
    </div>
  );
}
