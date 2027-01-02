import {
  type BulkExportFormat,
  type BulkExportJob,
  type BulkExportScope,
  type DuplicatePublicPageResponse,
  type PdfPageFormat,
  type PublicPageHeaderConfig,
  type PublicPageViewResponse,
  type PublicSubtreeSearchResponse,
  type PublishPageRequest,
  type PublishedPage,
  isUuidV7,
} from '@yesson/contracts';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { getApiBaseUrl } from './server-config';
import type { ClientCollection } from '../features/databases/types';

const LOCAL_PUBLISH_KEY = 'yesson.publishedPages.v1';
const LOCAL_EXPORT_JOBS_KEY = 'yesson.bulkExportJobs.v1';

export interface LocalPublishedPageRecord {
  id: string;
  workspace_id: string;
  block_id: string;
  page_title: string;
  slug: string;
  public_url: string;
  is_published: boolean;
  include_subpages: boolean;
  allow_editing: boolean;
  allow_comments: boolean;
  allow_duplicate_as_template: boolean;
  allow_search_indexing: boolean;
  expires_at: string | null;
  header_config: PublicPageHeaderConfig;
  published_by: string | null;
  published_at: string;
  created_at: string;
  updated_at: string;
}

export interface LocalBulkExportJobRecord {
  id: string;
  workspace_id: string;
  scope: BulkExportScope;
  root_block_id: string | null;
  format: BulkExportFormat;
  include_subpages: boolean;
  pdf_page_format: PdfPageFormat;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress_percent: number;
  pages_exported: number;
  databases_exported: number;
  assets_bundled: number;
  archive_blob_id: string | null;
  archive_filename: string | null;
  archive_byte_size: number | null;
  download_url: string | null;
  error_message: string | null;
  created_by: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

function actorHeaders(actorId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (actorId && isUuidV7(actorId)) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  return parseJsonResponse<T>(res);
}

export function slugifyForPublicUrl(title: string, pageId: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 56);
  const suffix =
    pageId
      .replace(/[^a-z0-9]/gi, '')
      .slice(-6)
      .toLowerCase() || 'page';
  return base.length >= 2 ? `${base}-${suffix}` : `page-${suffix}`;
}

export function loadLocalPublishedPages(): Record<string, LocalPublishedPageRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_PUBLISH_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, LocalPublishedPageRecord>)
      : {};
  } catch {
    return {};
  }
}

export function saveLocalPublishedPages(records: Record<string, LocalPublishedPageRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_PUBLISH_KEY, JSON.stringify(records));
  } catch {
    // ignore quota errors
  }
}

export function loadLocalBulkExportJobs(): LocalBulkExportJobRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_EXPORT_JOBS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as LocalBulkExportJobRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalBulkExportJobs(jobs: LocalBulkExportJobRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_EXPORT_JOBS_KEY, JSON.stringify(jobs.slice(0, 30)));
  } catch {
    // ignore quota errors
  }
}

export async function fetchPagePublishState(
  workspaceId: string,
  pageId: string,
  actorId?: string,
): Promise<PublishedPage | null> {
  if (!isUuidV7(workspaceId) || !isUuidV7(pageId)) {
    const local = loadLocalPublishedPages()[pageId];
    return local ? (local as unknown as PublishedPage) : null;
  }
  try {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/publish?${params.toString()}`, {
      headers: actorHeaders(actorId),
    });
    const data = await parseJsonOrThrow<{ published: PublishedPage | null }>(res);
    return data.published;
  } catch {
    const local = loadLocalPublishedPages()[pageId];
    return local ? (local as unknown as PublishedPage) : null;
  }
}

const publishRequestTails = new Map<string, Promise<unknown>>();

/**
 * Sends publish and unpublish requests for one page in the order they were made. Each waits for the
 * previous one to finish, so an earlier request that arrives late cannot undo a later change.
 */
export function enqueuePublishRequest<T>(pageId: string, send: () => Promise<T>): Promise<T> {
  const previous = publishRequestTails.get(pageId) ?? Promise.resolve();
  const result = previous.then(send, send);
  publishRequestTails.set(pageId, result);
  const release = () => {
    if (publishRequestTails.get(pageId) === result) publishRequestTails.delete(pageId);
  };
  result.then(release, release);
  return result;
}

export async function publishOrUpdatePageApi(
  workspaceId: string,
  pageId: string,
  payload: Omit<PublishPageRequest, 'workspace_id'>,
  actorId?: string,
): Promise<PublishedPage> {
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/publish`, {
    method: 'PUT',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      ...payload,
      ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<PublishedPage>(res);
}

export async function unpublishPageApi(
  workspaceId: string,
  pageId: string,
  actorId?: string,
): Promise<PublishedPage> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/publish?${params.toString()}`, {
    method: 'DELETE',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<PublishedPage>(res);
}

export async function listWorkspacePublishedPagesApi(
  workspaceId: string,
  actorId?: string,
): Promise<PublishedPage[]> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/published-pages`, {
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<{ items: PublishedPage[] }>(res);
  return data.items;
}

export async function fetchPublicPageApi(
  slug: string,
  pageId?: string | null,
  actorId?: string,
): Promise<PublicPageViewResponse> {
  const params = new URLSearchParams();
  if (pageId) params.set('page_id', pageId);
  const qs = params.toString();
  const res = await apiFetch(
    `${getApiBaseUrl()}/public/${encodeURIComponent(slug)}${qs ? `?${qs}` : ''}`,
    {
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<PublicPageViewResponse>(res);
}

export async function searchPublicSubtreeApi(
  slug: string,
  query: string,
): Promise<PublicSubtreeSearchResponse> {
  const params = new URLSearchParams({ q: query });
  const res = await apiFetch(
    `${getApiBaseUrl()}/public/${encodeURIComponent(slug)}/search?${params.toString()}`,
  );
  return parseJsonOrThrow<PublicSubtreeSearchResponse>(res);
}

export async function duplicatePublicPageApi(
  slug: string,
  targetWorkspaceId: string,
  actorId?: string,
): Promise<DuplicatePublicPageResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/public/${encodeURIComponent(slug)}/duplicate`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      target_workspace_id: targetWorkspaceId,
      ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<DuplicatePublicPageResponse>(res);
}

function escapePublicHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders a read-only HTML table snapshot of a client-side `ClientCollection`
 * so standalone/local-offline DB-only `Publish to Web` pages render complete
 * columns and rows instead of an empty placeholder body.
 */
export function renderClientCollectionHtml(collection: ClientCollection): string {
  const cols = collection.properties.filter((p) => p.isVisible);
  const activeCols =
    cols.length > 0 ? cols : [{ id: '__title', name: 'Name', type: 'title' as const, config: {} }];
  const headerHtml = activeCols.map((c) => `<th>${escapePublicHtml(c.name)}</th>`).join('');
  const rowsHtml =
    collection.rows.length > 0
      ? collection.rows
          .map((row) => {
            const cells = activeCols
              .map((col) => {
                if (col.type === 'title') {
                  return `<td>${escapePublicHtml(row.title || 'Untitled')}</td>`;
                }
                const raw = row.properties[col.id];
                let display = '';
                if (raw !== null && raw !== undefined && raw !== '') {
                  if (col.type === 'checkbox') {
                    display = raw === true ? '✓' : '';
                  } else if (col.type === 'select' || col.type === 'status') {
                    const opts = Array.isArray(col.config?.['options'])
                      ? (col.config['options'] as Array<{ id?: string; name?: string }>)
                      : [];
                    const str = String(raw);
                    display = opts.find((o) => o.id === str || o.name === str)?.name ?? str;
                  } else if (col.type === 'multi_select') {
                    const opts = Array.isArray(col.config?.['options'])
                      ? (col.config['options'] as Array<{ id?: string; name?: string }>)
                      : [];
                    const arr = Array.isArray(raw) ? raw : [raw];
                    display = arr
                      .map((v) => {
                        const s = String(v);
                        return opts.find((o) => o.id === s || o.name === s)?.name ?? s;
                      })
                      .filter(Boolean)
                      .join(', ');
                  } else if (col.type === 'date' && typeof raw === 'object') {
                    const d = raw as { start?: string; end?: string | null };
                    display = d.start && d.end ? `${d.start} → ${d.end}` : (d.start ?? '');
                  } else if (Array.isArray(raw)) {
                    display = raw.map((v) => String(v)).join(', ');
                  } else {
                    display = String(raw);
                  }
                }
                return `<td>${escapePublicHtml(display)}</td>`;
              })
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('')
      : `<tr><td colspan="${activeCols.length}">No rows yet</td></tr>`;
  return `<section class="yesson-public-db" data-collection-id="${escapePublicHtml(collection.id)}"><h2>${escapePublicHtml(collection.title)}</h2><table class="yesson-table"><thead><tr>${headerHtml}</tr></thead><tbody>${rowsHtml}</tbody></table></section>`;
}

export async function createBulkExportJobApi(input: {
  workspace_id: string;
  scope: BulkExportScope;
  root_block_id?: string | null;
  format: BulkExportFormat;
  include_subpages: boolean;
  pdf_page_format: PdfPageFormat;
  wait?: boolean;
  actorId?: string;
}): Promise<BulkExportJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/export/jobs`, {
    method: 'POST',
    headers: actorHeaders(input.actorId),
    body: JSON.stringify({
      workspace_id: input.workspace_id,
      scope: input.scope,
      ...(input.root_block_id ? { root_block_id: input.root_block_id } : {}),
      format: input.format,
      include_subpages: input.include_subpages,
      pdf_page_format: input.pdf_page_format,
      wait: input.wait ?? false,
      ...(input.actorId && isUuidV7(input.actorId) ? { actor_id: input.actorId } : {}),
    }),
  });
  return parseJsonOrThrow<BulkExportJob>(res);
}

export async function getBulkExportJobApi(
  workspaceId: string,
  jobId: string,
  actorId?: string,
): Promise<BulkExportJob> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  const res = await apiFetch(`${getApiBaseUrl()}/export/jobs/${jobId}?${params.toString()}`, {
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<BulkExportJob>(res);
}

export async function listBulkExportJobsApi(
  workspaceId: string,
  actorId?: string,
): Promise<BulkExportJob[]> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  const res = await apiFetch(`${getApiBaseUrl()}/export/jobs?${params.toString()}`, {
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<{ items: BulkExportJob[] }>(res);
  return data.items;
}

export function getBulkExportDownloadHref(workspaceId: string, jobId: string): string {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  return `${getApiBaseUrl()}/export/jobs/${jobId}/download?${params.toString()}`;
}

export async function exportSinglePagePdfApi(input: {
  workspaceId: string;
  pageId: string;
  pdfPageFormat?: PdfPageFormat;
  actorId?: string;
}): Promise<Blob> {
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${input.pageId}/export/pdf`, {
    method: 'POST',
    headers: actorHeaders(input.actorId),
    body: JSON.stringify({
      workspace_id: input.workspaceId,
      pdf_page_format: input.pdfPageFormat ?? 'A4',
      include_cover: true,
      ...(input.actorId && isUuidV7(input.actorId) ? { actor_id: input.actorId } : {}),
    }),
  });
  if (!res.ok) {
    let message = `PDF export failed (${res.status})`;
    try {
      await parseJsonResponse<never>(res, {
        errorFactory: (msg, _status, body) => {
          let combined = msg || message;
          const details = body?.['details'] as { guidance?: unknown } | undefined;
          const firstTip = Array.isArray(details?.guidance)
            ? String(details.guidance[0] ?? '')
            : '';
          if (firstTip && !combined.includes(firstTip)) {
            combined = `${combined} ${firstTip}`;
          }
          return new Error(combined);
        },
      });
    } catch (err) {
      message = err instanceof Error ? err.message : message;
    }
    throw new Error(message);
  }
  return res.blob();
}
