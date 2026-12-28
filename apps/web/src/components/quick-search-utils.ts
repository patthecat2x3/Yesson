import {
  type SearchBlockType,
  type SearchQueryInput,
  type SearchResultItem,
  type SearchSort,
  isUuidV7,
} from '@yesson/contracts';

export type DateRangePreset = 'any' | 'today' | '7d' | '30d' | 'custom';
export type BlockTypeFilter = 'all' | SearchBlockType;

export interface MarkedSnippetSegment {
  text: string;
  marked: boolean;
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

const ENTITY_RE = /&(amp|lt|gt|quot|#39);/g;
const MARK_TAG_RE = /<mark>([\s\S]*?)<\/mark>/gi;

/**
 * Single-pass HTML entity decoder for server-escaped `ts_headline()` snippets.
 * Never double-unescapes nested entities (e.g. `&amp;lt;` stays `&lt;`).
 */
export function decodeHtmlEntities(input: string): string {
  return input.replace(ENTITY_RE, (m) => ENTITY_MAP[m] ?? m);
}

/**
 * Parses server `ts_headline()` HTML (`snippet_html`) into React-safe segments.
 * Only literal `<mark>...</mark>` pairs are treated as highlights; every other character
 * (including escaped `<script>` or `<img onerror>`) is rendered as plain text — zero
 * `dangerouslySetInnerHTML` required.
 */
export function parseMarkedSnippetHtml(snippetHtml: string): MarkedSnippetSegment[] {
  if (!snippetHtml) return [];
  const segments: MarkedSnippetSegment[] = [];
  let lastIndex = 0;

  MARK_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARK_TAG_RE.exec(snippetHtml)) !== null) {
    if (match.index > lastIndex) {
      const before = decodeHtmlEntities(snippetHtml.slice(lastIndex, match.index));
      if (before.length > 0) {
        segments.push({ text: before, marked: false });
      }
    }
    const inside = decodeHtmlEntities(match[1] ?? '');
    if (inside.length > 0) {
      segments.push({ text: inside, marked: true });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < snippetHtml.length) {
    const tail = decodeHtmlEntities(snippetHtml.slice(lastIndex));
    if (tail.length > 0) {
      segments.push({ text: tail, marked: false });
    }
  }

  return segments;
}

export function computeDateBoundsIso(
  datePreset: DateRangePreset,
  dateFrom: string,
  dateTo: string,
  nowMs = Date.now(),
): { dateFromIso: string | null; dateToIso: string | null } {
  let dateFromIso: string | null = null;
  let dateToIso: string | null = null;

  if (datePreset === 'today') {
    const startOfDay = new Date(nowMs);
    startOfDay.setHours(0, 0, 0, 0);
    dateFromIso = startOfDay.toISOString();
  } else if (datePreset === '7d') {
    dateFromIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
  } else if (datePreset === '30d') {
    dateFromIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
  } else if (datePreset === 'custom') {
    if (dateFrom) {
      const d = new Date(`${dateFrom}T00:00:00.000Z`);
      if (!Number.isNaN(d.getTime())) dateFromIso = d.toISOString();
    }
    if (dateTo) {
      const d = new Date(`${dateTo}T23:59:59.999Z`);
      if (!Number.isNaN(d.getTime())) dateToIso = d.toISOString();
    }
  }

  return { dateFromIso, dateToIso };
}

export interface BuildServerSearchParams {
  query: string;
  titleOnly: boolean;
  createdBy: string;
  scopeFilter: string;
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
  blockTypeFilter: BlockTypeFilter;
  sort: SearchSort;
  limit: number;
  cursor?: string | null;
  nowMs?: number;
}

export function buildServerSearchRequest(
  params: BuildServerSearchParams,
): Omit<SearchQueryInput, 'workspace_id'> {
  const { dateFromIso, dateToIso } = computeDateBoundsIso(
    params.datePreset,
    params.dateFrom,
    params.dateTo,
    params.nowMs,
  );

  let teamspaceId: string | null = null;
  let inPageId: string | null = null;
  if (params.scopeFilter.startsWith('ts:')) {
    const raw = params.scopeFilter.slice(3);
    if (isUuidV7(raw)) teamspaceId = raw;
  } else if (params.scopeFilter.startsWith('page:')) {
    const raw = params.scopeFilter.slice(5);
    if (isUuidV7(raw)) inPageId = raw;
  }

  const createdBy = params.createdBy && isUuidV7(params.createdBy) ? params.createdBy : null;

  const payload: Omit<SearchQueryInput, 'workspace_id'> = {
    query: params.query.trim(),
    title_only: params.titleOnly,
    sort: params.sort,
    limit: Math.max(1, Math.min(100, Math.trunc(params.limit))),
    ...(createdBy ? { created_by: createdBy } : {}),
    ...(teamspaceId ? { teamspace_id: teamspaceId } : {}),
    ...(inPageId ? { in_page_id: inPageId } : {}),
    ...(dateFromIso ? { date_from: dateFromIso } : {}),
    ...(dateToIso ? { date_to: dateToIso } : {}),
    ...(params.blockTypeFilter !== 'all' ? { block_types: [params.blockTypeFilter] } : {}),
    ...(params.cursor ? { search_cursor: params.cursor } : {}),
  };

  return payload;
}

/**
 * Appends incoming cursor page results while deduplicating by `page_id`
 * and preserving exact server ranking order.
 */
export function mergeCursorSearchItems(
  existing: readonly SearchResultItem[],
  incoming: readonly SearchResultItem[],
): SearchResultItem[] {
  const seen = new Set(existing.map((item) => item.page_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.page_id)) {
      seen.add(item.page_id);
      merged.push(item);
    }
  }
  return merged;
}
