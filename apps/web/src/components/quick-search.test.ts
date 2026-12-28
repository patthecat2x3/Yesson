import { createUuidV7, type SearchResultItem } from '@yesson/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDataAdapter } from '../lib/workspace-adapter';
import {
  buildServerSearchRequest,
  decodeHtmlEntities,
  mergeCursorSearchItems,
  parseMarkedSnippetHtml,
} from './quick-search-utils';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('P-M18-03: Quick Search XSS-Safe ts_headline Parser, Facet Payload Builder & Cursor Merge', () => {
  it('parses server ts_headline <mark> tags cleanly while rendering XSS payloads as harmless plain text', () => {
    const html =
      'Payload &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; <mark>Café</mark> &amp; &amp;lt;img&amp;gt; <mark>Brûlée</mark>';
    const segments = parseMarkedSnippetHtml(html);

    expect(segments).toEqual([
      { text: 'Payload <script>alert("xss")</script> ', marked: false },
      { text: 'Café', marked: true },
      { text: ' & &lt;img&gt; ', marked: false },
      { text: 'Brûlée', marked: true },
    ]);

    // Single-pass decoding never double-unescapes &amp;lt;
    expect(decodeHtmlEntities('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    expect(parseMarkedSnippetHtml('')).toEqual([]);
  });

  it('maps all 5 Quick Search facets (Teamspace, Author, Date, Title only, Type) and search_cursor into SearchQueryInput', () => {
    const authorId = createUuidV7();
    const teamspaceId = createUuidV7();
    const pageId = createUuidV7();

    const tsPayload = buildServerSearchRequest({
      query: '  Solaris  ',
      titleOnly: true,
      createdBy: authorId,
      scopeFilter: `ts:${teamspaceId}`,
      datePreset: 'custom',
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      blockTypeFilter: 'row',
      sort: 'edited_desc',
      limit: 20,
      cursor: 'eyJ2IjoxfQ',
    });

    expect(tsPayload).toEqual({
      query: 'Solaris',
      title_only: true,
      sort: 'edited_desc',
      limit: 20,
      created_by: authorId,
      teamspace_id: teamspaceId,
      date_from: '2026-07-01T00:00:00.000Z',
      date_to: '2026-07-31T23:59:59.999Z',
      block_types: ['row'],
      search_cursor: 'eyJ2IjoxfQ',
    });

    // Page subtree scope & non-UUID demo author ignored cleanly
    const pagePayload = buildServerSearchRequest({
      query: 'roadmap',
      titleOnly: false,
      createdBy: 'person-alex',
      scopeFilter: `page:${pageId}`,
      datePreset: '7d',
      dateFrom: '',
      dateTo: '',
      blockTypeFilter: 'all',
      sort: 'relevance',
      limit: 25,
      nowMs: Date.parse('2026-12-28T12:00:00.000Z'),
    });

    expect(pagePayload.in_page_id).toBe(pageId);
    expect(pagePayload.teamspace_id).toBeUndefined();
    expect(pagePayload.created_by).toBeUndefined();
    expect(pagePayload.block_types).toBeUndefined();
    expect(pagePayload.date_from).toBe('2026-12-21T12:00:00.000Z');
  });

  it('appends cursor pages without duplicates while preserving server order', () => {
    const id1 = createUuidV7();
    const id2 = createUuidV7();
    const id3 = createUuidV7();
    const mk = (page_id: string, title: string): SearchResultItem => ({
      page_id,
      block_uuid: null,
      block_type: 'page',
      title,
      snippet: '',
      snippet_html: '',
      icon_cover: {},
      parent_id: null,
      teamspace_id: null,
      created_by: null,
      created_at: '2026-12-28T00:00:00.000Z',
      updated_at: '2026-12-28T00:00:00.000Z',
      score: 1,
      match_source: 'title',
      breadcrumb_titles: [],
    });

    const merged = mergeCursorSearchItems(
      [mk(id1, 'A'), mk(id2, 'B')],
      [mk(id2, 'B-dup'), mk(id3, 'C')],
    );
    expect(merged.map((m) => m.page_id)).toEqual([id1, id2, id3]);
    expect(merged[1]?.title).toBe('B');
  });

  it('calls GET /internal/search via WorkspaceDataAdapter.searchWorkspace and validates SearchResponseSchema', async () => {
    const wsId = createUuidV7();
    const actorId = createUuidV7();
    const pageId = createUuidV7();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            page_id: pageId,
            block_uuid: null,
            block_type: 'page',
            title: 'Café Architecture',
            snippet: 'Fast Café search',
            snippet_html: 'Fast <mark>Café</mark> search',
            icon_cover: {},
            parent_id: null,
            teamspace_id: null,
            created_by: actorId,
            created_at: '2026-12-28T10:00:00.000Z',
            updated_at: '2026-12-28T10:00:00.000Z',
            score: 12.5,
            match_source: 'both',
            breadcrumb_titles: ['Engineering'],
          },
        ],
        total: 42,
        total_is_estimate: false,
        next_cursor: 'cursor-page-2',
        has_more: true,
        used_fuzzy_fallback: false,
        query: 'cafe',
        engine: 'postgres',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new WorkspaceDataAdapter('server-api', actorId);
    const res = await adapter.searchWorkspace(wsId, {
      query: 'cafe',
      title_only: false,
      block_types: ['page'],
      limit: 20,
      search_cursor: 'cursor-page-1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    const parsedUrl = new URL(url, 'http://localhost');
    expect(parsedUrl.pathname).toBe('/internal/search');
    expect(parsedUrl.searchParams.get('workspace_id')).toBe(wsId);
    expect(parsedUrl.searchParams.get('q')).toBe('cafe');
    expect(parsedUrl.searchParams.get('block_types')).toBe('page');
    expect(parsedUrl.searchParams.get('limit')).toBe('20');
    expect(parsedUrl.searchParams.get('search_cursor')).toBe('cursor-page-1');
    expect(parsedUrl.searchParams.get('actor_id')).toBe(actorId);
    expect(res?.items[0]?.snippet_html).toBe('Fast <mark>Café</mark> search');
    expect(res?.next_cursor).toBe('cursor-page-2');
    expect(res?.has_more).toBe(true);
    expect(res?.engine).toBe('postgres');
  });
});
