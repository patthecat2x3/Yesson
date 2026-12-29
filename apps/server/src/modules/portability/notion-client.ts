import {
  type DnsResolver,
  type ValidatedExternalTarget,
  pinnedHttpFetch,
  validateExternalUrlWithAddresses,
} from '../media/ssrf.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import type {
  NotionBlock,
  NotionComment,
  NotionDatabase,
  NotionListResponse,
  NotionPage,
} from './notion-types.js';

export type FetchLike = typeof fetch;

export interface NotionClientOptions {
  token: string;
  baseUrl?: string;
  notionVersion?: string;
  fetchFn?: FetchLike;
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  /** Base delay in ms for retries (kept small in tests for deterministic speed). */
  retryBaseDelayMs?: number;
  maxRetries?: number;
  /** Per-request timeout in ms (default 30,000). */
  timeoutMs?: number;
  /** Max JSON API response bytes (default 20 MiB). */
  maxJsonBytes?: number;
  /** Max downloaded file bytes (default 50 MiB). */
  maxFileBytes?: number;
  onRateLimitRetry?: (info: {
    status: number;
    attempt: number;
    delayMs: number;
    path: string;
  }) => void;
}

export class NotionApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'NotionApiError';
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const asSeconds = Number(headerVal);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.round(asSeconds * 1000);
  }
  const asDate = Date.parse(headerVal);
  if (!Number.isNaN(asDate)) {
    return Math.max(0, asDate - Date.now());
  }
  return fallbackMs;
}

/**
 * Dependency-free Notion Public API v1 HTTP client with 429 Retry-After backoff
 * and transient 5xx retry support. Tokens are held in memory only for the active
 * request lifecycle and never persisted or logged.
 */
export class NotionApiClient {
  private readonly baseUrl: string;
  private readonly notionVersion: string;
  private readonly fetchFn: FetchLike;
  private readonly hasCustomFetch: boolean;
  private readonly resolveDns?: DnsResolver;
  private readonly egressPolicy?: OutboundEgressPolicy;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly maxJsonBytes: number;
  private readonly maxFileBytes: number;
  private readonly onRateLimitRetry?: NotionClientOptions['onRateLimitRetry'];

  constructor(private readonly options: NotionClientOptions) {
    this.baseUrl = (options.baseUrl ?? 'https://api.notion.com').replace(/\/+$/, '');
    this.notionVersion = options.notionVersion ?? '2022-06-28';
    this.hasCustomFetch = options.fetchFn !== undefined;
    this.fetchFn = options.fetchFn ?? fetch;
    if (options.resolveDns) this.resolveDns = options.resolveDns;
    if (options.egressPolicy) this.egressPolicy = options.egressPolicy;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 500;
    this.maxRetries = options.maxRetries ?? 5;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxJsonBytes = options.maxJsonBytes ?? 20 * 1024 * 1024;
    this.maxFileBytes = options.maxFileBytes ?? 50 * 1024 * 1024;
    this.onRateLimitRetry = options.onRateLimitRetry;
  }

  private async readBoundedResponseBuffer(
    response: Response,
    maxBytes: number,
    context: string,
  ): Promise<Buffer> {
    const contentLen = response.headers.get('content-length');
    if (contentLen && Number(contentLen) > maxBytes) {
      throw new NotionApiError(
        413,
        'response_too_large',
        `${context} exceeds maximum allowed size (${maxBytes} bytes)`,
      );
    }

    if (!response.body) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        throw new NotionApiError(
          413,
          'response_too_large',
          `${context} exceeds maximum allowed size (${maxBytes} bytes)`,
        );
      }
      return buf;
    }

    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new NotionApiError(
            413,
            'response_too_large',
            `${context} exceeds maximum allowed size (${maxBytes} bytes)`,
          );
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total);
  }

  private async validateOutboundTarget(url: string): Promise<ValidatedExternalTarget> {
    return validateExternalUrlWithAddresses(url, {
      ...(this.resolveDns ? { resolveDns: this.resolveDns } : {}),
      ...(this.egressPolicy ? { egressPolicy: this.egressPolicy } : {}),
      ...(this.hasCustomFetch && !this.resolveDns ? { skipDnsLookup: true } : {}),
    });
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    endpointPath: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const initialTarget = await this.validateOutboundTarget(`${this.baseUrl}${endpointPath}`);
    const initialUrl = initialTarget.url.toString();
    const initialOrigin = initialTarget.url.origin;
    const maxRedirects = 5;
    let attempt = 0;

    while (true) {
      attempt += 1;
      let currentUrl = initialUrl;
      let response: Response | null = null;

      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const { url: validated, addresses } = await this.validateOutboundTarget(currentUrl);
        const validatedUrl = validated.toString();
        const sameOrigin = validated.origin === initialOrigin;
        const headers: Record<string, string> = {
          'Notion-Version': this.notionVersion,
          'Content-Type': 'application/json',
        };
        if (sameOrigin) {
          headers['Authorization'] = `Bearer ${this.options.token}`;
        }

        const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;
        const hopRes = this.hasCustomFetch
          ? await this.fetchFn(validatedUrl, {
              method,
              redirect: 'manual',
              signal: AbortSignal.timeout(this.timeoutMs),
              headers,
              ...(serializedBody !== undefined ? { body: serializedBody } : {}),
            })
          : await pinnedHttpFetch(validated, addresses, {
              method,
              signal: AbortSignal.timeout(this.timeoutMs),
              timeoutMs: this.timeoutMs,
              headers,
              ...(serializedBody !== undefined ? { body: serializedBody } : {}),
            });

        if (hopRes.status >= 300 && hopRes.status < 400) {
          await hopRes.body?.cancel().catch(() => undefined);
          const location = hopRes.headers.get('location');
          if (!location || hop === maxRedirects) {
            throw new NotionApiError(
              502,
              'redirect_failed',
              `Notion API redirect failed or exceeded hop limit for ${endpointPath}`,
            );
          }
          currentUrl = new URL(location, validatedUrl).toString();
          continue;
        }
        response = hopRes;
        break;
      }

      if (!response) {
        throw new NotionApiError(502, 'notion_api_error', `No response for ${endpointPath}`);
      }

      if (response.ok) {
        const rawBuf = await this.readBoundedResponseBuffer(
          response,
          this.maxJsonBytes,
          `Notion API response for ${endpointPath}`,
        );
        return JSON.parse(rawBuf.toString('utf8')) as T;
      }

      const isRateLimited = response.status === 429;
      const isTransient =
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;

      if ((isRateLimited || isTransient) && attempt <= this.maxRetries) {
        const expBackoff = this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        const rawDelay = isRateLimited
          ? parseRetryAfterMs(response.headers.get('retry-after'), expBackoff)
          : expBackoff;
        // Clamp delay if test configured a tiny retryBaseDelayMs (< 50ms) so fixture tests run fast
        const delayMs =
          this.retryBaseDelayMs < 50 ? Math.min(rawDelay, 25) : Math.min(rawDelay, 30_000);
        this.onRateLimitRetry?.({
          status: response.status,
          attempt,
          delayMs,
          path: endpointPath,
        });
        await sleep(delayMs);
        continue;
      }

      let code = 'notion_api_error';
      let message = `Notion API returned HTTP ${response.status} for ${endpointPath}`;
      try {
        const errBuf = await this.readBoundedResponseBuffer(
          response,
          Math.min(this.maxJsonBytes, 64 * 1024),
          `Notion error response for ${endpointPath}`,
        );
        const errPayload = JSON.parse(errBuf.toString('utf8')) as {
          code?: string;
          message?: string;
        };
        if (typeof errPayload.code === 'string') code = errPayload.code;
        if (typeof errPayload.message === 'string') message = errPayload.message;
      } catch {
        // ignore non-JSON error body
      }
      throw new NotionApiError(response.status, code, message);
    }
  }

  async search(
    params: {
      startCursor?: string | null;
      pageSize?: number;
      filterValue?: 'page' | 'database';
    } = {},
  ): Promise<NotionListResponse<NotionPage | NotionDatabase>> {
    const body: Record<string, unknown> = {
      page_size: params.pageSize ?? 100,
    };
    if (params.startCursor) body['start_cursor'] = params.startCursor;
    if (params.filterValue) {
      body['filter'] = { property: 'object', value: params.filterValue };
    }
    return this.requestJson<NotionListResponse<NotionPage | NotionDatabase>>(
      'POST',
      '/v1/search',
      body,
    );
  }

  async retrievePage(pageId: string): Promise<NotionPage> {
    return this.requestJson<NotionPage>('GET', `/v1/pages/${encodeURIComponent(pageId)}`);
  }

  async retrieveDatabase(databaseId: string): Promise<NotionDatabase> {
    return this.requestJson<NotionDatabase>(
      'GET',
      `/v1/databases/${encodeURIComponent(databaseId)}`,
    );
  }

  async queryDatabase(
    databaseId: string,
    params: { startCursor?: string | null; pageSize?: number } = {},
  ): Promise<NotionListResponse<NotionPage>> {
    const body: Record<string, unknown> = {
      page_size: params.pageSize ?? 100,
    };
    if (params.startCursor) body['start_cursor'] = params.startCursor;
    return this.requestJson<NotionListResponse<NotionPage>>(
      'POST',
      `/v1/databases/${encodeURIComponent(databaseId)}/query`,
      body,
    );
  }

  async listBlockChildren(
    blockId: string,
    params: { startCursor?: string | null; pageSize?: number } = {},
  ): Promise<NotionListResponse<NotionBlock>> {
    const qs = new URLSearchParams();
    qs.set('page_size', String(params.pageSize ?? 100));
    if (params.startCursor) qs.set('start_cursor', params.startCursor);
    return this.requestJson<NotionListResponse<NotionBlock>>(
      'GET',
      `/v1/blocks/${encodeURIComponent(blockId)}/children?${qs.toString()}`,
    );
  }

  async listComments(
    blockId: string,
    params: { startCursor?: string | null; pageSize?: number } = {},
  ): Promise<NotionListResponse<NotionComment>> {
    const qs = new URLSearchParams();
    qs.set('block_id', blockId);
    qs.set('page_size', String(params.pageSize ?? 100));
    if (params.startCursor) qs.set('start_cursor', params.startCursor);
    return this.requestJson<NotionListResponse<NotionComment>>(
      'GET',
      `/v1/comments?${qs.toString()}`,
    );
  }

  async downloadFile(url: string): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    let attempt = 0;
    const maxRedirects = 5;
    while (true) {
      attempt += 1;
      let currentUrl = url;
      let response: Response | null = null;
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const { url: validated, addresses } = await this.validateOutboundTarget(currentUrl);
        const validatedUrl = validated.toString();
        const hopRes = this.hasCustomFetch
          ? await this.fetchFn(validatedUrl, {
              method: 'GET',
              redirect: 'manual',
              signal: AbortSignal.timeout(this.timeoutMs),
            })
          : await pinnedHttpFetch(validated, addresses, {
              method: 'GET',
              signal: AbortSignal.timeout(this.timeoutMs),
              timeoutMs: this.timeoutMs,
            });
        if (hopRes.status >= 300 && hopRes.status < 400) {
          await hopRes.body?.cancel().catch(() => undefined);
          const location = hopRes.headers.get('location');
          if (!location || hop === maxRedirects) {
            response = hopRes;
            break;
          }
          currentUrl = new URL(location, validatedUrl).toString();
          continue;
        }
        response = hopRes;
        break;
      }
      if (!response) {
        throw new NotionApiError(502, 'file_download_failed', `Failed to download ${url}`);
      }
      if (response.ok) {
        const buffer = await this.readBoundedResponseBuffer(
          response,
          this.maxFileBytes,
          `Notion file download ${url}`,
        );
        const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
        const mimeType = contentType.split(';')[0]?.trim() || 'application/octet-stream';
        let filename = 'attachment.bin';
        try {
          const parsedUrl = new URL(url);
          const seg = parsedUrl.pathname.split('/').filter(Boolean).pop();
          if (seg) filename = decodeURIComponent(seg);
        } catch {
          // keep fallback filename
        }
        return { buffer, mimeType, filename };
      }

      if ((response.status === 429 || response.status >= 500) && attempt <= this.maxRetries) {
        const delayMs =
          this.retryBaseDelayMs < 50 ? 10 : this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        this.onRateLimitRetry?.({ status: response.status, attempt, delayMs, path: url });
        await sleep(delayMs);
        continue;
      }

      throw new NotionApiError(
        response.status,
        'file_download_failed',
        `Failed to download ${url} (HTTP ${response.status})`,
      );
    }
  }
}
