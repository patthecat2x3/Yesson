import {
  DEFAULT_NOTION_API_VERSION,
  type BacklinksResponse,
  type GraphResponse,
  type HealthResponse,
  type MetaResponse,
  type NotionApiVersion,
  type NotionAppendBlockChildrenRequest,
  type NotionBlock,
  type NotionComment,
  type NotionCreateCommentRequest,
  type NotionCreateDatabaseRequest,
  type NotionCreatePageRequest,
  type NotionDatabase,
  type NotionDataSource,
  type NotionMovePageRequest,
  type NotionPage,
  type NotionQueryDatabaseRequest,
  type NotionSearchRequest,
  type NotionUpdateDatabaseRequest,
  type NotionUpdatePageRequest,
  type NotionUser,
  type RetrievalBlockWindowResponse,
  type RetrievalGraphResponse,
  type RetrievalPageOutlineResponse,
  type RetrievalSearchRequestInput,
  type RetrievalSearchResponse,
} from '@yesson/contracts';

export type SdkFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface YessonClientOptions {
  baseUrl: string;
  token?: string;
  notionVersion?: NotionApiVersion;
  fetchImpl?: SdkFetchLike;
}

export interface PaginationParams {
  start_cursor?: string;
  page_size?: number;
}

export interface TypedNotionList<T> {
  object: 'list';
  results: T[];
  next_cursor: string | null;
  has_more: boolean;
  type?: string;
  request_id?: string;
  [key: string]: unknown;
}

export class YessonSdkError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { requestId?: string; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = 'YessonSdkError';
    this.status = status;
    this.code = code;
    this.requestId = options?.requestId;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

function stripTrailingSlashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}

export class YessonClient {
  readonly baseUrl: string;
  readonly notionVersion: NotionApiVersion;
  private readonly token: string | undefined;
  private readonly fetchImpl: SdkFetchLike;

  constructor(options: YessonClientOptions) {
    this.baseUrl = stripTrailingSlashes(options.baseUrl);
    this.token = options.token;
    this.notionVersion = options.notionVersion ?? DEFAULT_NOTION_API_VERSION;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    endpointPath: string,
    options?: {
      query?: Record<string, string | number | string[] | undefined>;
      body?: unknown;
      authenticated?: boolean;
      notionVersionHeader?: boolean;
    },
  ): Promise<T> {
    const url = new URL(
      endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`,
      `${this.baseUrl}/`,
    );
    if (options?.query) {
      for (const [key, rawValue] of Object.entries(options.query)) {
        if (rawValue === undefined) continue;
        if (Array.isArray(rawValue)) {
          for (const item of rawValue) {
            url.searchParams.append(key, item);
          }
        } else {
          url.searchParams.set(key, String(rawValue));
        }
      }
    }

    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    const includeAuth = options?.authenticated ?? endpointPath.startsWith('/v1/');
    if (includeAuth && this.token) {
      headers['authorization'] = `Bearer ${this.token}`;
    }
    const includeVersion =
      options?.notionVersionHeader ??
      (endpointPath.startsWith('/v1/') && endpointPath !== '/v1/meta');
    if (includeVersion) {
      headers['notion-version'] = this.notionVersion;
    }

    const init: RequestInit = { method, headers };
    if (options?.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const response = await this.fetchImpl(url.toString(), init);
    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.length > 0) {
      try {
        parsed = JSON.parse(rawText) as unknown;
      } catch {
        parsed = rawText;
      }
    }

    if (!response.ok) {
      const errObj =
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      const code =
        typeof errObj['code'] === 'string'
          ? errObj['code']
          : typeof (errObj['error'] as Record<string, unknown> | undefined)?.['code'] === 'string'
            ? String((errObj['error'] as Record<string, unknown>)['code'])
            : `http_${response.status}`;
      const message =
        typeof errObj['message'] === 'string'
          ? errObj['message']
          : typeof (errObj['error'] as Record<string, unknown> | undefined)?.['message'] ===
              'string'
            ? String((errObj['error'] as Record<string, unknown>)['message'])
            : rawText || response.statusText || 'Request failed';
      const requestId = typeof errObj['request_id'] === 'string' ? errObj['request_id'] : undefined;
      const retryAfterRaw = response.headers.get('retry-after');
      const retryAfterNum = retryAfterRaw ? Number(retryAfterRaw) : NaN;
      throw new YessonSdkError(response.status, code, message, {
        ...(requestId !== undefined ? { requestId } : {}),
        ...(Number.isFinite(retryAfterNum) ? { retryAfterSeconds: retryAfterNum } : {}),
      });
    }

    return parsed as T;
  }

  async health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('GET', '/health', {
      authenticated: false,
      notionVersionHeader: false,
    });
  }

  async meta(): Promise<MetaResponse> {
    return this.request<MetaResponse>('GET', '/v1/meta', {
      authenticated: false,
      notionVersionHeader: false,
    });
  }

  readonly users = {
    me: (): Promise<NotionUser> => this.request<NotionUser>('GET', '/v1/users/me'),
    list: (params?: PaginationParams): Promise<TypedNotionList<NotionUser>> =>
      this.request<TypedNotionList<NotionUser>>('GET', '/v1/users', {
        ...(params
          ? {
              query: {
                ...(params.start_cursor !== undefined ? { start_cursor: params.start_cursor } : {}),
                ...(params.page_size !== undefined ? { page_size: params.page_size } : {}),
              },
            }
          : {}),
      }),
    retrieve: (userId: string): Promise<NotionUser> =>
      this.request<NotionUser>('GET', `/v1/users/${encodeURIComponent(userId)}`),
  };

  async search(
    body?: Partial<NotionSearchRequest>,
  ): Promise<TypedNotionList<NotionPage | NotionDatabase | NotionDataSource>> {
    return this.request<TypedNotionList<NotionPage | NotionDatabase | NotionDataSource>>(
      'POST',
      '/v1/search',
      { body: body ?? {} },
    );
  }

  readonly pages = {
    create: (body: NotionCreatePageRequest): Promise<NotionPage> =>
      this.request<NotionPage>('POST', '/v1/pages', { body }),
    retrieve: (pageId: string, params?: { filter_properties?: string[] }): Promise<NotionPage> =>
      this.request<NotionPage>('GET', `/v1/pages/${encodeURIComponent(pageId)}`, {
        ...(params?.filter_properties
          ? { query: { filter_properties: params.filter_properties } }
          : {}),
      }),
    update: (pageId: string, body: NotionUpdatePageRequest): Promise<NotionPage> =>
      this.request<NotionPage>('PATCH', `/v1/pages/${encodeURIComponent(pageId)}`, { body }),
    move: (pageId: string, body: NotionMovePageRequest): Promise<NotionPage> =>
      this.request<NotionPage>('POST', `/v1/pages/${encodeURIComponent(pageId)}/move`, { body }),
    delete: (pageId: string): Promise<NotionPage> =>
      this.request<NotionPage>('DELETE', `/v1/pages/${encodeURIComponent(pageId)}`),
    retrieveProperty: (
      pageId: string,
      propertyId: string,
      params?: PaginationParams,
    ): Promise<Record<string, unknown>> =>
      this.request<Record<string, unknown>>(
        'GET',
        `/v1/pages/${encodeURIComponent(pageId)}/properties/${encodeURIComponent(propertyId)}`,
        {
          ...(params
            ? {
                query: {
                  ...(params.start_cursor !== undefined
                    ? { start_cursor: params.start_cursor }
                    : {}),
                  ...(params.page_size !== undefined ? { page_size: params.page_size } : {}),
                },
              }
            : {}),
        },
      ),
    backlinks: (pageId: string): Promise<BacklinksResponse> =>
      this.request<BacklinksResponse>('GET', `/v1/pages/${encodeURIComponent(pageId)}/backlinks`),
  };

  readonly blocks = {
    retrieve: (blockId: string): Promise<NotionBlock> =>
      this.request<NotionBlock>('GET', `/v1/blocks/${encodeURIComponent(blockId)}`),
    update: (blockId: string, body: Record<string, unknown>): Promise<NotionBlock> =>
      this.request<NotionBlock>('PATCH', `/v1/blocks/${encodeURIComponent(blockId)}`, { body }),
    delete: (blockId: string): Promise<NotionBlock> =>
      this.request<NotionBlock>('DELETE', `/v1/blocks/${encodeURIComponent(blockId)}`),
    children: {
      list: (blockId: string, params?: PaginationParams): Promise<TypedNotionList<NotionBlock>> =>
        this.request<TypedNotionList<NotionBlock>>(
          'GET',
          `/v1/blocks/${encodeURIComponent(blockId)}/children`,
          {
            ...(params
              ? {
                  query: {
                    ...(params.start_cursor !== undefined
                      ? { start_cursor: params.start_cursor }
                      : {}),
                    ...(params.page_size !== undefined ? { page_size: params.page_size } : {}),
                  },
                }
              : {}),
          },
        ),
      append: (
        blockId: string,
        body: NotionAppendBlockChildrenRequest,
      ): Promise<TypedNotionList<NotionBlock>> =>
        this.request<TypedNotionList<NotionBlock>>(
          'PATCH',
          `/v1/blocks/${encodeURIComponent(blockId)}/children`,
          { body },
        ),
    },
  };

  readonly databases = {
    create: (
      body: Omit<NotionCreateDatabaseRequest, 'is_inline' | 'title' | 'properties'> & {
        title?: NotionCreateDatabaseRequest['title'];
        properties?: NotionCreateDatabaseRequest['properties'];
        is_inline?: boolean;
      },
    ): Promise<NotionDatabase> => this.request<NotionDatabase>('POST', '/v1/databases', { body }),
    retrieve: (databaseId: string): Promise<NotionDatabase> =>
      this.request<NotionDatabase>('GET', `/v1/databases/${encodeURIComponent(databaseId)}`),
    update: (databaseId: string, body: NotionUpdateDatabaseRequest): Promise<NotionDatabase> =>
      this.request<NotionDatabase>('PATCH', `/v1/databases/${encodeURIComponent(databaseId)}`, {
        body,
      }),
    query: (
      databaseId: string,
      body?: Partial<NotionQueryDatabaseRequest>,
    ): Promise<TypedNotionList<NotionPage>> =>
      this.request<TypedNotionList<NotionPage>>(
        'POST',
        `/v1/databases/${encodeURIComponent(databaseId)}/query`,
        { body: body ?? {} },
      ),
  };

  readonly dataSources = {
    retrieve: (dataSourceId: string): Promise<NotionDataSource> =>
      this.request<NotionDataSource>('GET', `/v1/data_sources/${encodeURIComponent(dataSourceId)}`),
    update: (dataSourceId: string, body: NotionUpdateDatabaseRequest): Promise<NotionDataSource> =>
      this.request<NotionDataSource>(
        'PATCH',
        `/v1/data_sources/${encodeURIComponent(dataSourceId)}`,
        { body },
      ),
    query: (
      dataSourceId: string,
      body?: Partial<NotionQueryDatabaseRequest>,
    ): Promise<TypedNotionList<NotionPage>> =>
      this.request<TypedNotionList<NotionPage>>(
        'POST',
        `/v1/data_sources/${encodeURIComponent(dataSourceId)}/query`,
        { body: body ?? {} },
      ),
    listTemplates: (
      dataSourceId: string,
      params?: PaginationParams,
    ): Promise<TypedNotionList<Record<string, unknown>>> =>
      this.request<TypedNotionList<Record<string, unknown>>>(
        'GET',
        `/v1/data_sources/${encodeURIComponent(dataSourceId)}/templates`,
        {
          ...(params
            ? {
                query: {
                  ...(params.start_cursor !== undefined
                    ? { start_cursor: params.start_cursor }
                    : {}),
                  ...(params.page_size !== undefined ? { page_size: params.page_size } : {}),
                },
              }
            : {}),
        },
      ),
  };

  readonly comments = {
    list: (
      params: { block_id: string } & PaginationParams,
    ): Promise<TypedNotionList<NotionComment>> =>
      this.request<TypedNotionList<NotionComment>>('GET', '/v1/comments', {
        query: {
          block_id: params.block_id,
          ...(params.start_cursor !== undefined ? { start_cursor: params.start_cursor } : {}),
          ...(params.page_size !== undefined ? { page_size: params.page_size } : {}),
        },
      }),
    create: (body: NotionCreateCommentRequest): Promise<NotionComment> =>
      this.request<NotionComment>('POST', '/v1/comments', { body }),
  };

  readonly graph = {
    neighbors: (params: {
      page_id: string;
      depth?: number;
      direction?: 'in' | 'out' | 'both';
    }): Promise<GraphResponse> =>
      this.request<GraphResponse>('GET', '/v1/graph/neighbors', {
        query: {
          page_id: params.page_id,
          ...(params.depth !== undefined ? { depth: params.depth } : {}),
          ...(params.direction !== undefined ? { direction: params.direction } : {}),
        },
      }),
  };

  readonly retrieval = {
    search: (body: RetrievalSearchRequestInput): Promise<RetrievalSearchResponse> =>
      this.request<RetrievalSearchResponse>('POST', '/v1/retrieval/search', { body }),
    pageOutline: (
      pageId: string,
      params?: { max_headings?: number; include_properties?: boolean },
    ): Promise<RetrievalPageOutlineResponse> =>
      this.request<RetrievalPageOutlineResponse>(
        'GET',
        `/v1/retrieval/pages/${encodeURIComponent(pageId)}/outline`,
        {
          ...(params
            ? {
                query: {
                  ...(params.max_headings !== undefined
                    ? { max_headings: params.max_headings }
                    : {}),
                  ...(params.include_properties !== undefined
                    ? { include_properties: String(params.include_properties) }
                    : {}),
                },
              }
            : {}),
        },
      ),
    blockWindow: (
      blockId: string,
      params?: {
        before?: number;
        after?: number;
        include_children?: boolean;
        max_tokens?: number;
      },
    ): Promise<RetrievalBlockWindowResponse> =>
      this.request<RetrievalBlockWindowResponse>(
        'GET',
        `/v1/retrieval/blocks/${encodeURIComponent(blockId)}/window`,
        {
          ...(params
            ? {
                query: {
                  ...(params.before !== undefined ? { before: params.before } : {}),
                  ...(params.after !== undefined ? { after: params.after } : {}),
                  ...(params.include_children !== undefined
                    ? { include_children: String(params.include_children) }
                    : {}),
                  ...(params.max_tokens !== undefined ? { max_tokens: params.max_tokens } : {}),
                },
              }
            : {}),
        },
      ),
    graph: (params: {
      page_id?: string;
      center_id?: string;
      query?: string;
      depth?: number;
      direction?: 'both' | 'incoming' | 'outgoing' | 'in' | 'out';
      include_relations?: boolean;
      max_nodes?: number;
      max_edges?: number;
    }): Promise<RetrievalGraphResponse> =>
      this.request<RetrievalGraphResponse>('GET', '/v1/retrieval/graph', {
        query: {
          ...(params.page_id !== undefined ? { page_id: params.page_id } : {}),
          ...(params.center_id !== undefined ? { center_id: params.center_id } : {}),
          ...(params.query !== undefined ? { query: params.query } : {}),
          ...(params.depth !== undefined ? { depth: params.depth } : {}),
          ...(params.direction !== undefined ? { direction: params.direction } : {}),
          ...(params.include_relations !== undefined
            ? { include_relations: String(params.include_relations) }
            : {}),
          ...(params.max_nodes !== undefined ? { max_nodes: params.max_nodes } : {}),
          ...(params.max_edges !== undefined ? { max_edges: params.max_edges } : {}),
        },
      }),
  };

  async *paginate<T>(
    fetchPage: (startCursor?: string) => Promise<TypedNotionList<T>>,
  ): AsyncGenerator<T, void, void> {
    let cursor: string | undefined;
    for (;;) {
      const page = await fetchPage(cursor);
      for (const item of page.results) {
        yield item;
      }
      if (!page.has_more || !page.next_cursor) {
        break;
      }
      cursor = page.next_cursor;
    }
  }
}
