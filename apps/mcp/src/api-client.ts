import type {
  RetrievalBlockWindowResponse,
  RetrievalGraphResponse,
  RetrievalPageOutlineResponse,
  RetrievalSearchRequestInput,
  RetrievalSearchResponse,
} from '@yesson/contracts';

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type McpRetrievalChannel = 'mcp_http' | 'mcp_stdio' | 'mcp';

export interface YessonApiClientOptions {
  apiBaseUrl: string;
  token: string;
  notionVersion?: string;
  fetchImpl?: FetchLike;
  retrievalChannel?: McpRetrievalChannel;
}

export class YessonApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'YessonApiClientError';
  }
}

export interface NotionRichTextLike {
  type?: string;
  plain_text?: string;
  text?: { content: string; link?: { url: string } | null };
  href?: string | null;
  annotations?: {
    bold?: boolean;
    italic?: boolean;
    strikethrough?: boolean;
    underline?: boolean;
    code?: boolean;
    color?: string;
  };
}

export interface NotionBlockLike {
  object: 'block';
  id: string;
  type: string;
  has_children?: boolean;
  in_trash?: boolean;
  [key: string]: unknown;
}

export interface NotionBlockTree extends NotionBlockLike {
  _children?: NotionBlockTree[];
}

export interface NotionPageLike {
  object: 'page';
  id: string;
  url?: string;
  created_time?: string;
  last_edited_time?: string;
  created_by?: { object: 'user'; id: string };
  last_edited_by?: { object: 'user'; id: string };
  in_trash?: boolean;
  parent?: Record<string, unknown>;
  properties?: Record<string, unknown>;
}

export interface NotionListLike<T = Record<string, unknown>> {
  object: 'list';
  results: T[];
  next_cursor: string | null;
  has_more: boolean;
  request_id?: string;
}

function stripTrailingSlashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}

export class YessonPublicApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly notionVersion: string;
  private readonly fetchImpl: FetchLike;
  private readonly retrievalChannel: McpRetrievalChannel;

  constructor(options: YessonApiClientOptions) {
    this.baseUrl = stripTrailingSlashes(options.apiBaseUrl);
    this.token = options.token;
    this.notionVersion = options.notionVersion ?? '2025-09-03';
    this.fetchImpl = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this.retrievalChannel = options.retrievalChannel ?? 'mcp';
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      'Notion-Version': this.notionVersion,
      'X-Yesson-Retrieval-Channel': this.retrievalChannel,
      Accept: 'application/json',
    };
    const init: RequestInit = {
      method,
      headers,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const res = await this.fetchImpl(url, init);
    const text = await res.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = { message: text };
      }
    }

    if (!res.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<
        string,
        unknown
      >;
      const code = typeof errObj['code'] === 'string' ? errObj['code'] : `http_${res.status}`;
      const message =
        typeof errObj['message'] === 'string' && errObj['message'].trim().length > 0
          ? errObj['message']
          : `Yesson API request failed (${res.status})`;
      const requestId = typeof errObj['request_id'] === 'string' ? errObj['request_id'] : undefined;
      throw new YessonApiClientError(res.status, code, message, requestId);
    }

    return parsed as T;
  }

  async getMe(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('GET', '/v1/users/me');
  }

  async search(params: {
    query?: string;
    filter_type?: 'page' | 'database';
    page_size?: number;
    start_cursor?: string;
  }): Promise<NotionListLike<Record<string, unknown>>> {
    const body: Record<string, unknown> = {};
    if (params.query !== undefined) body['query'] = params.query;
    if (params.filter_type === 'page') {
      body['filter'] = { property: 'object', value: 'page' };
    } else if (params.filter_type === 'database') {
      body['filter'] = { property: 'object', value: 'data_source' };
    }
    if (params.page_size !== undefined) body['page_size'] = params.page_size;
    if (params.start_cursor !== undefined) body['start_cursor'] = params.start_cursor;
    return this.request<NotionListLike<Record<string, unknown>>>('POST', '/v1/search', body);
  }

  async getPage(pageId: string): Promise<NotionPageLike> {
    return this.request<NotionPageLike>('GET', `/v1/pages/${encodeURIComponent(pageId)}`);
  }

  async createPage(body: Record<string, unknown>): Promise<NotionPageLike> {
    return this.request<NotionPageLike>('POST', '/v1/pages', body);
  }

  async updatePage(pageId: string, body: Record<string, unknown>): Promise<NotionPageLike> {
    return this.request<NotionPageLike>('PATCH', `/v1/pages/${encodeURIComponent(pageId)}`, body);
  }

  async getBlock(blockId: string): Promise<NotionBlockLike> {
    return this.request<NotionBlockLike>('GET', `/v1/blocks/${encodeURIComponent(blockId)}`);
  }

  async updateBlock(blockId: string, body: Record<string, unknown>): Promise<NotionBlockLike> {
    return this.request<NotionBlockLike>(
      'PATCH',
      `/v1/blocks/${encodeURIComponent(blockId)}`,
      body,
    );
  }

  async deleteBlock(blockId: string): Promise<NotionBlockLike> {
    return this.request<NotionBlockLike>('DELETE', `/v1/blocks/${encodeURIComponent(blockId)}`);
  }

  async listBlockChildren(
    blockId: string,
    options: { page_size?: number; start_cursor?: string } = {},
  ): Promise<NotionListLike<NotionBlockLike>> {
    const q = new URLSearchParams();
    if (options.page_size !== undefined) q.set('page_size', String(options.page_size));
    if (options.start_cursor) q.set('start_cursor', options.start_cursor);
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return this.request<NotionListLike<NotionBlockLike>>(
      'GET',
      `/v1/blocks/${encodeURIComponent(blockId)}/children${suffix}`,
    );
  }

  async getBlockTree(
    blockId: string,
    maxDepth = 4,
    options: {
      maxNodes?: number;
      maxPagesPerNode?: number;
      _state?: { remainingNodes: number; visited: Set<string> };
    } = {},
  ): Promise<NotionBlockTree[]> {
    const clampedDepth = Math.min(Math.max(0, Math.floor(maxDepth)), 10);
    const maxPagesPerNode = Math.min(Math.max(1, Math.floor(options.maxPagesPerNode ?? 20)), 50);
    const state = options._state ?? {
      remainingNodes: Math.min(Math.max(1, Math.floor(options.maxNodes ?? 500)), 2_000),
      visited: new Set<string>(),
    };

    if (state.remainingNodes <= 0 || state.visited.has(blockId)) {
      return [];
    }
    state.visited.add(blockId);

    const all: NotionBlockTree[] = [];
    let cursor: string | undefined;
    let pagesFetched = 0;

    do {
      if (state.remainingNodes <= 0 || pagesFetched >= maxPagesPerNode) break;
      pagesFetched += 1;
      const page = await this.listBlockChildren(blockId, {
        page_size: Math.min(100, state.remainingNodes),
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      for (const item of page.results) {
        if (state.remainingNodes <= 0) break;
        state.remainingNodes -= 1;
        const node: NotionBlockTree = { ...item };
        if (
          clampedDepth > 0 &&
          state.remainingNodes > 0 &&
          item.has_children &&
          item.type !== 'child_page' &&
          item.type !== 'child_database' &&
          !state.visited.has(item.id)
        ) {
          node._children = await this.getBlockTree(item.id, clampedDepth - 1, {
            maxPagesPerNode,
            _state: state,
          });
        }
        all.push(node);
      }
      cursor =
        state.remainingNodes > 0 && page.has_more && page.next_cursor
          ? page.next_cursor
          : undefined;
    } while (cursor);

    return all;
  }

  async appendBlockChildren(
    blockId: string,
    children: Record<string, unknown>[],
    after?: string,
  ): Promise<NotionListLike<NotionBlockLike>> {
    const body: Record<string, unknown> = { children };
    if (after) body['after'] = after;
    return this.request<NotionListLike<NotionBlockLike>>(
      'PATCH',
      `/v1/blocks/${encodeURIComponent(blockId)}/children`,
      body,
    );
  }

  async getDatabase(databaseId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      'GET',
      `/v1/databases/${encodeURIComponent(databaseId)}`,
    );
  }

  async getDataSource(dataSourceId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      'GET',
      `/v1/data_sources/${encodeURIComponent(dataSourceId)}`,
    );
  }

  async queryDatabase(
    databaseId: string,
    params: {
      filter?: Record<string, unknown>;
      sorts?: Array<Record<string, unknown>>;
      filter_properties?: string[];
      page_size?: number;
      start_cursor?: string;
    } = {},
  ): Promise<NotionListLike<NotionPageLike>> {
    const q = new URLSearchParams();
    if (params.filter_properties && params.filter_properties.length > 0) {
      for (const fp of params.filter_properties) {
        q.append('filter_properties', fp);
      }
    }
    const suffix = q.toString() ? `?${q.toString()}` : '';
    const body: Record<string, unknown> = {};
    if (params.filter !== undefined) body['filter'] = params.filter;
    if (params.sorts !== undefined) body['sorts'] = params.sorts;
    if (params.page_size !== undefined) body['page_size'] = params.page_size;
    if (params.start_cursor !== undefined) body['start_cursor'] = params.start_cursor;
    return this.request<NotionListLike<NotionPageLike>>(
      'POST',
      `/v1/data_sources/${encodeURIComponent(databaseId)}/query${suffix}`,
      body,
    );
  }

  async listBacklinks(pageId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      'GET',
      `/v1/pages/${encodeURIComponent(pageId)}/backlinks`,
    );
  }

  async getGraphNeighbors(
    centerId: string,
    options: { depth?: number; direction?: 'both' | 'in' | 'out' | 'incoming' | 'outgoing' } = {},
  ): Promise<Record<string, unknown>> {
    const q = new URLSearchParams({ center_id: centerId });
    if (options.depth !== undefined) q.set('depth', String(options.depth));
    if (options.direction) q.set('direction', options.direction);
    return this.request<Record<string, unknown>>('GET', `/v1/graph/neighbors?${q.toString()}`);
  }

  async addComment(params: {
    page_id?: string;
    discussion_id?: string;
    text: string;
  }): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = {
      rich_text: [{ type: 'text', text: { content: params.text } }],
    };
    if (params.discussion_id) {
      body['discussion_id'] = params.discussion_id;
    } else if (params.page_id) {
      body['parent'] = { page_id: params.page_id };
    }
    return this.request<Record<string, unknown>>('POST', '/v1/comments', body);
  }

  async listComments(
    blockId: string,
    options: { page_size?: number; start_cursor?: string } = {},
  ): Promise<NotionListLike<Record<string, unknown>>> {
    const q = new URLSearchParams({ block_id: blockId });
    if (options.page_size !== undefined) q.set('page_size', String(options.page_size));
    if (options.start_cursor) q.set('start_cursor', options.start_cursor);
    return this.request<NotionListLike<Record<string, unknown>>>(
      'GET',
      `/v1/comments?${q.toString()}`,
    );
  }

  // -------------------------------------------------------------------------
  // MS-20 Progressive Retrieval Endpoints (`/v1/retrieval/*`)
  // -------------------------------------------------------------------------

  async retrievalSearch(params: RetrievalSearchRequestInput): Promise<RetrievalSearchResponse> {
    return this.request<RetrievalSearchResponse>('POST', '/v1/retrieval/search', params);
  }

  async retrievalPageOutline(
    pageId: string,
    options: { max_headings?: number; include_properties?: boolean } = {},
  ): Promise<RetrievalPageOutlineResponse> {
    const q = new URLSearchParams();
    if (options.max_headings !== undefined) q.set('max_headings', String(options.max_headings));
    if (options.include_properties !== undefined) {
      q.set('include_properties', String(options.include_properties));
    }
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return this.request<RetrievalPageOutlineResponse>(
      'GET',
      `/v1/retrieval/pages/${encodeURIComponent(pageId)}/outline${suffix}`,
    );
  }

  async retrievalBlocksWindow(
    blockId: string,
    options: {
      before?: number;
      after?: number;
      include_parent?: boolean;
      include_children?: boolean;
      max_tokens?: number;
    } = {},
  ): Promise<RetrievalBlockWindowResponse> {
    const q = new URLSearchParams();
    if (options.before !== undefined) q.set('before', String(options.before));
    if (options.after !== undefined) q.set('after', String(options.after));
    if (options.include_parent !== undefined) {
      q.set('include_parent', String(options.include_parent));
    }
    if (options.include_children !== undefined) {
      q.set('include_children', String(options.include_children));
    }
    if (options.max_tokens !== undefined) q.set('max_tokens', String(options.max_tokens));
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return this.request<RetrievalBlockWindowResponse>(
      'GET',
      `/v1/retrieval/blocks/${encodeURIComponent(blockId)}/window${suffix}`,
    );
  }

  async retrievalGraph(options: {
    page_id?: string;
    query?: string;
    depth?: number;
    direction?: 'both' | 'in' | 'out' | 'incoming' | 'outgoing';
    include_relations?: boolean;
    max_nodes?: number;
    max_edges?: number;
  }): Promise<RetrievalGraphResponse> {
    const q = new URLSearchParams();
    if (options.page_id) q.set('page_id', options.page_id);
    if (options.query) q.set('query', options.query);
    if (options.depth !== undefined) q.set('depth', String(options.depth));
    if (options.direction) q.set('direction', options.direction);
    if (options.include_relations !== undefined) {
      q.set('include_relations', String(options.include_relations));
    }
    if (options.max_nodes !== undefined) q.set('max_nodes', String(options.max_nodes));
    if (options.max_edges !== undefined) q.set('max_edges', String(options.max_edges));
    return this.request<RetrievalGraphResponse>('GET', `/v1/retrieval/graph?${q.toString()}`);
  }
}
