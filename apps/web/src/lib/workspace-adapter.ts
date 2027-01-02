import {
  type Block,
  type Collection,
  type CollectionDetail,
  type CollectionView,
  type CollectionViewType,
  type CommentMessage,
  type CommentThread,
  type DatabaseRow,
  type IconCover,
  type PageSettings,
  type PageSnapshotDetail,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  type PageSnapshotSummary,
  PageSnapshotSummarySchema,
  type PropertyDef,
  type PropertyType,
  type PublishedPage,
  type RestoreSnapshotResponse,
  RestoreSnapshotResponseSchema,
  type SearchQueryInput,
  type SearchResponse,
  SearchResponseSchema,
  type Teamspace,
  type Workspace,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientDatabaseRow,
  type ClientPropertyDef,
  DEFAULT_CHART_VIEW_SETTINGS,
  DEFAULT_CUSTOM_VIEW_SETTINGS,
  DEFAULT_DASHBOARD_VIEW_SETTINGS,
  DEFAULT_FEED_VIEW_SETTINGS,
  DEFAULT_FORM_VIEW_SETTINGS,
  DEFAULT_MAP_VIEW_SETTINGS,
  DEFAULT_VIEW_SETTINGS,
} from '../features/databases/types';
import type {
  ClientCommentAnchorType,
  ClientCommentMessage,
  ClientCommentReactionGroup,
  ClientCommentThread,
} from '../types/collaboration';
import {
  DEFAULT_PAGE_SETTINGS,
  type PageCover,
  type PageIcon,
  type PageSettingsState,
  type WorkspacePageRecord,
} from '../types/page';
import type { TeamspaceRecord, WorkspaceRecord } from '../types/workspace';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { saveDatabaseSliceCache, saveNavTreeCache } from './offline-cache';
import type { LocalPublishedPageRecord } from './publish';
import { getApiBaseUrl, getServerRootUrl } from './server-config';

export type AdapterMode = 'server-api' | 'local-offline';

export const DEFAULT_LOCAL_WORKSPACE_ID = 'ws-default';
const STORAGE_KEY_ACTOR_ID = 'yesson.actor.v1';
const STORAGE_KEY_ACTIVE_WS = 'yesson.activeWorkspaceId.v1';

export const LOCAL_INITIAL_WORKSPACES: WorkspaceRecord[] = [
  { id: DEFAULT_LOCAL_WORKSPACE_ID, name: 'Yesson Workspace', icon: 'Y' },
];

export const LOCAL_INITIAL_TEAMSPACES: TeamspaceRecord[] = [
  {
    id: 'ts-general',
    workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
    name: 'General',
    icon: '🏛️',
    description: 'Default workspace teamspace',
    visibility: 'open',
    archivedAt: null,
  },
];

const INITIAL_LOCAL_NOW = new Date().toISOString();

export const LOCAL_INITIAL_PAGES: WorkspacePageRecord[] = [
  {
    id: 'page-1',
    workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
    section: 'private',
    teamspaceId: null,
    title: 'Untitled Page',
    icon: null,
    cover: null,
    parentId: null,
    sortOrder: 1000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdBy: 'local-user',
    createdAt: INITIAL_LOCAL_NOW,
    updatedAt: INITIAL_LOCAL_NOW,
  },
  {
    id: 'page-2',
    workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
    section: 'private',
    teamspaceId: null,
    title: 'Second Page',
    icon: null,
    cover: null,
    parentId: 'page-1',
    sortOrder: 2000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdBy: 'local-user',
    createdAt: INITIAL_LOCAL_NOW,
    updatedAt: INITIAL_LOCAL_NOW,
  },
];

export class WorkspaceAdapterError extends Error {
  readonly status: number;
  readonly isNetworkError: boolean;

  constructor(message: string, status: number, isNetworkError = false) {
    super(message);
    this.name = 'WorkspaceAdapterError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

export interface WorkspaceHydrationSnapshot {
  workspaceId: string;
  teamspaces: TeamspaceRecord[];
  pages: WorkspacePageRecord[];
  collections: ClientCollection[];
  publishedPages: Record<string, LocalPublishedPageRecord>;
}

export interface WorkspaceBootstrapResult extends Omit<WorkspaceHydrationSnapshot, 'workspaceId'> {
  mode: AdapterMode;
  actorId: string | null;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  initialPageId: string;
}

export interface ServerSearchHit {
  block_id: string;
  title: string;
  snippet?: string;
}

export function isExplicitLocalModeRequested(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mode = new URLSearchParams(window.location.search).get('mode');
    return mode === 'local' || mode === 'offline';
  } catch {
    return false;
  }
}

export function readStoredActiveWorkspaceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(STORAGE_KEY_ACTIVE_WS);
    return val && isUuidV7(val) ? val : null;
  } catch {
    return null;
  }
}

export function writeStoredActiveWorkspaceId(workspaceId: string): void {
  if (typeof window === 'undefined' || !isUuidV7(workspaceId)) return;
  try {
    window.localStorage.setItem(STORAGE_KEY_ACTIVE_WS, workspaceId);
  } catch {
    // ignore storage errors
  }
}

export function getOrCreateLocalActorUuid(): string {
  if (typeof window === 'undefined') return createUuidV7();
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY_ACTOR_ID);
    if (existing && isUuidV7(existing)) return existing;
    const created = createUuidV7();
    window.localStorage.setItem(STORAGE_KEY_ACTOR_ID, created);
    return created;
  } catch {
    return createUuidV7();
  }
}

export interface ServerHealthProbeResult {
  online: boolean;
  /** True only when Vite dev server's `/health` proxy returned `{ status: 'offline', mode: 'local-offline' }`. */
  isViteDevOfflineFallback: boolean;
}

export async function probeServerHealthDetailed(
  timeoutMs = 1200,
): Promise<ServerHealthProbeResult> {
  if (isExplicitLocalModeRequested()) {
    return { online: false, isViteDevOfflineFallback: false };
  }
  if (typeof fetch !== 'function') {
    return { online: false, isViteDevOfflineFallback: false };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const serverRoot = getServerRootUrl();
    const res = await apiFetch(`${serverRoot}/health`, {
      method: 'GET',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) return { online: false, isViteDevOfflineFallback: false };
    const data = await parseJsonResponse<{ status?: string; mode?: string }>(res);
    if (data?.status === 'ok') {
      return { online: true, isViteDevOfflineFallback: false };
    }
    const isViteFallback =
      !serverRoot && data?.status === 'offline' && data?.mode === 'local-offline';
    return { online: false, isViteDevOfflineFallback: isViteFallback };
  } catch {
    return { online: false, isViteDevOfflineFallback: false };
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
}

export async function probeServerHealth(timeoutMs = 1200): Promise<boolean> {
  const result = await probeServerHealthDetailed(timeoutMs);
  return result.online;
}

export async function resolveServerActorId(): Promise<string | null> {
  try {
    const res = await apiFetch(`${getApiBaseUrl()}/auth/session`, {
      credentials: 'include',
    });
    if (res.ok) {
      const data = await parseJsonResponse<{
        user?: { id?: string } | null;
        session?: { userId?: string } | null;
      }>(res);
      const sessionUserId = data.user?.id ?? data.session?.userId;
      if (sessionUserId && isUuidV7(sessionUserId)) {
        return sessionUserId;
      }
    }
  } catch {
    // Unauthenticated dev/test mode (REQUIRE_AUTH=false): omit actorId so server does not FK-fail on non-existent user rows
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pure DTO <-> Client Record Mappers
// ---------------------------------------------------------------------------

export function workspaceDtoToRecord(dto: Workspace): WorkspaceRecord {
  return {
    id: dto.id,
    name: dto.name,
    icon: dto.name.trim().charAt(0).toUpperCase() || 'Y',
  };
}

export function teamspaceDtoToRecord(dto: Teamspace): TeamspaceRecord {
  return {
    id: dto.id,
    workspaceId: dto.workspace_id,
    name: dto.name,
    icon: dto.icon || '🏛️',
    description: dto.description ?? '',
    visibility: dto.visibility,
    isDefault: dto.is_default,
    memberCount: dto.member_count,
    currentUserRole: dto.current_user_role,
    isMember: dto.is_member,
    securityPolicy: dto.security_policy,
    archivedAt: dto.archived_at ?? null,
  };
}

export function iconCoverToPageChrome(iconCover: IconCover | Record<string, unknown> | undefined): {
  icon: PageIcon | null;
  cover: PageCover | null;
} {
  const ic = (iconCover ?? {}) as IconCover;
  let icon: PageIcon | null = null;
  if (ic.icon && typeof ic.icon === 'object' && typeof ic.icon.value === 'string') {
    if (ic.icon.type === 'emoji') {
      icon = { type: 'emoji', value: ic.icon.value };
    } else if (ic.icon.type === 'lucide') {
      icon = {
        type: 'lucide',
        value: ic.icon.value,
        ...(ic.icon.color ? { color: ic.icon.color } : {}),
      };
    } else if (ic.icon.type === 'url') {
      icon = { type: 'url', value: ic.icon.value };
    }
  }

  let cover: PageCover | null = null;
  if (ic.cover && typeof ic.cover === 'object' && typeof ic.cover.value === 'string') {
    cover = {
      type: ic.cover.type,
      value: ic.cover.value,
      position: typeof ic.cover.position === 'number' ? ic.cover.position : 50,
    };
  }
  return { icon, cover };
}

export function pageChromeToIconCover(
  icon: PageIcon | null | undefined,
  cover: PageCover | null | undefined,
): IconCover {
  const out: IconCover = {};
  if (icon !== undefined) {
    out.icon = icon
      ? {
          type: icon.type,
          value: icon.value,
          ...(icon.type === 'lucide' && icon.color ? { color: icon.color } : {}),
        }
      : null;
  }
  if (cover !== undefined) {
    out.cover = cover
      ? {
          type: cover.type,
          value: cover.value,
          position: cover.position,
        }
      : null;
  }
  return out;
}

export function pageSettingsToContract(settings: PageSettingsState): PageSettings {
  return {
    font: settings.font,
    full_width: settings.fullWidth,
    small_text: settings.smallText,
    show_toc: Boolean(settings.showTableOfContents),
    show_page_discussions: Boolean(settings.showPageDiscussions),
    inline_comments_mode: settings.inlineCommentsMode ?? 'expanded',
    show_backlinks: settings.backlinksMode !== 'off',
    backlinks_mode: settings.backlinksMode,
    is_favorite: settings.isFavorite,
  };
}

export function blockToWorkspacePageRecord(
  block: Block,
  options: {
    collectionIdByBlockId?: ReadonlyMap<string, string>;
    sortOrder?: number;
  } = {},
): WorkspacePageRecord {
  const { icon, cover } = iconCoverToPageChrome(block.icon_cover);
  const ps = (block.page_settings ?? {}) as PageSettings;
  const settings: PageSettingsState = {
    font: ps.font ?? DEFAULT_PAGE_SETTINGS.font,
    smallText: Boolean(ps.small_text),
    fullWidth: Boolean(ps.full_width),
    isFavorite: Boolean(ps.is_favorite),
    backlinksMode: ps.backlinks_mode ?? DEFAULT_PAGE_SETTINGS.backlinksMode,
    ...(ps.show_toc !== undefined ? { showTableOfContents: Boolean(ps.show_toc) } : {}),
    ...(ps.show_page_discussions !== undefined
      ? { showPageDiscussions: Boolean(ps.show_page_discussions) }
      : {}),
    ...(ps.inline_comments_mode !== undefined
      ? { inlineCommentsMode: ps.inline_comments_mode }
      : {}),
  };
  const databaseCollectionId =
    block.type === 'database' ? (options.collectionIdByBlockId?.get(block.id) ?? null) : null;

  return {
    id: block.id,
    workspaceId: block.workspace_id,
    section: block.teamspace_id ? 'teamspace' : 'private',
    teamspaceId: block.teamspace_id,
    title: block.title,
    icon,
    cover,
    parentId: block.parent_id,
    sortOrder: options.sortOrder ?? 1000,
    settings,
    isLocked: block.is_locked,
    deletedAt: block.deleted_at,
    createdBy: block.created_by ?? null,
    createdAt: block.created_at,
    updatedAt: block.updated_at,
    ...(databaseCollectionId ? { databaseCollectionId } : {}),
  };
}

export function publishedPageDtoToLocalRecord(dto: PublishedPage): LocalPublishedPageRecord {
  return {
    id: dto.id,
    workspace_id: dto.workspace_id,
    block_id: dto.block_id,
    page_title: dto.page_title ?? 'Untitled',
    slug: dto.slug,
    public_url: dto.public_url ?? `/public/${dto.slug}`,
    is_published: dto.is_published,
    include_subpages: dto.include_subpages,
    allow_editing: dto.allow_editing,
    allow_comments: dto.allow_comments,
    allow_duplicate_as_template: dto.allow_duplicate_as_template,
    allow_search_indexing: dto.allow_search_indexing,
    expires_at: dto.expires_at,
    header_config: dto.header_config,
    published_by: dto.published_by,
    published_at: dto.published_at,
    created_at: dto.created_at,
    updated_at: dto.updated_at,
  };
}

function mapServerCommentMessage(msg: CommentMessage): ClientCommentMessage {
  const reactions: ClientCommentReactionGroup[] = (msg.reactions ?? []).map((r) => ({
    emoji: r.emoji,
    userIds: [...r.user_ids],
    count: r.count,
  }));
  const attachments = (msg.attachments ?? []).map((att, idx) => ({
    id: att.id ?? att.blob_id ?? `${msg.id}-att-${idx}`,
    name: att.name || 'attachment',
    mimeType: att.mime_type || 'application/octet-stream',
    sizeBytes: att.size_bytes ?? 0,
    url: att.url || (att.blob_id ? `/internal/blobs/${att.blob_id}` : ''),
  }));
  const authorLabel = 'Workspace Member';
  return {
    id: msg.id,
    threadId: msg.thread_id,
    authorId: msg.author_id ?? 'anonymous',
    authorName: authorLabel,
    authorAvatar: authorLabel.slice(0, 1).toUpperCase(),
    body: msg.body,
    mentions: [...(msg.mentions ?? [])],
    attachments,
    reactions,
    createdAt: msg.created_at,
    editedAt: msg.edited_at,
  };
}

export function commentThreadDtoToClient(dto: CommentThread): ClientCommentThread {
  return {
    id: dto.id,
    pageId: dto.page_id,
    anchorType: dto.anchor_type as ClientCommentAnchorType,
    blockId: dto.block_id,
    inlineMarkId: dto.inline_mark_id,
    propertyId: dto.property_id,
    quotedText: dto.quoted_text ?? '',
    status: dto.status,
    createdBy: dto.created_by ?? 'anonymous',
    resolvedBy: dto.resolved_by,
    resolvedAt: dto.resolved_at,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    messages: (dto.messages ?? []).map(mapServerCommentMessage),
  };
}

function serverViewDtoToClient(
  view: CollectionView,
  properties: readonly ClientPropertyDef[],
): ClientCollectionView {
  const rawSettings = (view.view_settings ?? {}) as Record<string, unknown>;
  const hiddenProperties = Array.isArray(rawSettings['hiddenProperties'])
    ? (rawSettings['hiddenProperties'] as string[])
    : [];
  const columnOrder =
    Array.isArray(rawSettings['columnOrder']) && rawSettings['columnOrder'].length > 0
      ? (rawSettings['columnOrder'] as string[])
      : properties.map((p) => p.id);
  const rawFilter = view.filter as Record<string, unknown> | undefined;
  const filter =
    rawFilter && rawFilter['op'] && Array.isArray(rawFilter['conditions'])
      ? (rawFilter as unknown as ClientCollectionView['filter'])
      : null;

  return {
    id: view.id,
    name: view.name,
    type: view.type as CollectionViewType,
    filter,
    sorts: Array.isArray(view.sorts)
      ? (view.sorts as unknown as ClientCollectionView['sorts'])
      : [],
    groupBy: (view.group_by as unknown as ClientCollectionView['groupBy']) ?? null,
    subGroupBy: (view.sub_group_by as unknown as ClientCollectionView['subGroupBy']) ?? null,
    defaultTemplateId: view.default_template_id ?? null,
    settings: {
      ...DEFAULT_VIEW_SETTINGS,
      columnWidths: (rawSettings['columnWidths'] as Record<string, number> | undefined) ?? {},
      columnOrder,
      hiddenProperties,
      columnCalculations:
        (rawSettings['columnCalculations'] as Record<string, 'none'> | undefined) ?? {},
      listProperties: Array.isArray(rawSettings['listProperties'])
        ? (rawSettings['listProperties'] as string[])
        : properties
            .filter((p) => !p.isPrimary)
            .slice(0, 3)
            .map((p) => p.id),
      chart: {
        ...DEFAULT_CHART_VIEW_SETTINGS,
        ...((rawSettings['chart'] as Record<string, unknown> | undefined) ?? {}),
      },
      feed: {
        ...DEFAULT_FEED_VIEW_SETTINGS,
        ...((rawSettings['feed'] as Record<string, unknown> | undefined) ?? {}),
      },
      map: {
        ...DEFAULT_MAP_VIEW_SETTINGS,
        ...((rawSettings['map'] as Record<string, unknown> | undefined) ?? {}),
      },
      form: {
        ...DEFAULT_FORM_VIEW_SETTINGS,
        ...((rawSettings['form'] as Record<string, unknown> | undefined) ?? {}),
      },
      dashboard: {
        ...DEFAULT_DASHBOARD_VIEW_SETTINGS,
        ...((rawSettings['dashboard'] as Record<string, unknown> | undefined) ?? {}),
      },
      custom: {
        ...DEFAULT_CUSTOM_VIEW_SETTINGS,
        ...((rawSettings['custom'] as Record<string, unknown> | undefined) ?? {}),
      },
    },
  };
}

export function serverPropertyDefToClient(prop: PropertyDef): ClientPropertyDef {
  return {
    id: prop.id,
    name: prop.name,
    type: prop.type as PropertyType,
    config: (prop.config ?? {}) as Record<string, unknown>,
    isPrimary: prop.is_primary,
    isVisible: prop.is_visible,
  };
}

export function serverDatabaseRowToClient(row: DatabaseRow, seqFallback = 1): ClientDatabaseRow {
  const { icon, cover } = iconCoverToPageChrome(row.icon_cover);
  return {
    id: row.id,
    collectionId: row.collection_id,
    title: row.title,
    icon: icon?.value ?? null,
    cover: cover?.value ?? null,
    coverPosition: cover?.position ?? 50,
    contentSnippet: '',
    properties: { ...(row.properties ?? {}) },
    uniqueIdNumber: seqFallback,
    createdBy: row.created_by ?? 'workspace-member',
    updatedBy: row.updated_by ?? row.created_by ?? 'workspace-member',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function collectionDetailDtoToClient(
  detail: CollectionDetail,
  rows: readonly DatabaseRow[],
): ClientCollection {
  const properties = detail.properties.map(serverPropertyDefToClient);
  const views =
    detail.views.length > 0
      ? detail.views.map((v) => serverViewDtoToClient(v, properties))
      : [
          {
            id: createUuidV7(),
            name: 'Table',
            type: 'table' as const,
            filter: null,
            sorts: [],
            groupBy: null,
            subGroupBy: null,
            defaultTemplateId: null,
            settings: {
              ...DEFAULT_VIEW_SETTINGS,
              columnWidths: {},
              columnOrder: properties.map((p) => p.id),
              hiddenProperties: [],
              columnCalculations: {},
              listProperties: properties
                .filter((p) => !p.isPrimary)
                .slice(0, 3)
                .map((p) => p.id),
            },
          },
        ];

  const { icon } = iconCoverToPageChrome(detail.icon_cover);
  const clientRows = rows.map((r, idx) => serverDatabaseRowToClient(r, idx + 1));

  return {
    id: detail.id,
    title: detail.title,
    description: detail.description ?? '',
    icon: icon?.value ?? '▦',
    isInline: detail.is_inline,
    isLocked: detail.is_locked,
    properties,
    rows: clientRows,
    views,
    linkedViews: {},
    templates: [],
    defaultTemplateId: detail.default_template_id ?? null,
    rowPropertyVisibility: {},
    uniqueIdPrefix: 'YES',
    uniqueIdSeq: clientRows.length,
    subItemsConfig: detail.sub_items_config ?? null,
    dependenciesConfig: detail.dependencies_config ?? null,
    pageLayout: detail.page_layout ?? null,
    automations: [],
    automationRunLogs: [],
    tasksConfig: detail.tasks_config ?? null,
    wikiConfig: detail.wiki_config ?? null,
  };
}

function slugifyWorkspaceName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = createUuidV7().replace(/-/g, '').slice(-6);
  return `${base || 'workspace'}-${suffix}`;
}

// ---------------------------------------------------------------------------
// WorkspaceDataAdapter
// ---------------------------------------------------------------------------

export class WorkspaceDataAdapter {
  readonly mode: AdapterMode;
  readonly actorId: string | null;

  constructor(mode: AdapterMode, actorId: string | null = null) {
    this.mode = mode;
    this.actorId = actorId;
  }

  static async create(options: { forceMode?: AdapterMode } = {}): Promise<WorkspaceDataAdapter> {
    if (options.forceMode === 'local-offline') {
      return new WorkspaceDataAdapter('local-offline', null);
    }
    const serverUp = options.forceMode === 'server-api' ? true : await probeServerHealth(1200);
    if (!serverUp) {
      return new WorkspaceDataAdapter('local-offline', null);
    }
    const actorId = await resolveServerActorId();
    return new WorkspaceDataAdapter('server-api', actorId);
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(extra ?? {}),
    };
    if (this.actorId && isUuidV7(this.actorId)) {
      h['x-actor-id'] = this.actorId;
    }
    return h;
  }

  private async requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await apiFetch(url, {
        credentials: 'include',
        ...init,
        headers: this.headers(init.headers as Record<string, string> | undefined),
      });
    } catch (err) {
      throw new WorkspaceAdapterError(
        err instanceof Error ? err.message : 'Network request failed',
        0,
        true,
      );
    }

    return parseJsonResponse<T>(res, {
      errorFactory: (message, status) => new WorkspaceAdapterError(message, status, false),
    });
  }

  // ---- Bootstrap & Hydration ---------------------------------------------

  async bootstrapWorkspace(
    options: {
      urlWorkspaceId?: string | null;
      urlPageId?: string | null;
    } = {},
  ): Promise<WorkspaceBootstrapResult> {
    if (this.mode === 'local-offline') {
      const wsId =
        options.urlWorkspaceId && isUuidV7(options.urlWorkspaceId)
          ? options.urlWorkspaceId
          : DEFAULT_LOCAL_WORKSPACE_ID;
      if (wsId !== DEFAULT_LOCAL_WORKSPACE_ID) {
        const pageId =
          options.urlPageId && options.urlPageId.trim().length > 0
            ? options.urlPageId.trim()
            : createUuidV7();
        const now = new Date().toISOString();
        return {
          mode: 'local-offline',
          actorId: null,
          workspaces: [{ id: wsId, name: 'Yesson Workspace', icon: 'Y' }],
          activeWorkspaceId: wsId,
          teamspaces: [
            {
              id: 'ts-general',
              workspaceId: wsId,
              name: 'General',
              icon: '🏛️',
              description: 'Default workspace teamspace',
              visibility: 'open',
              archivedAt: null,
            },
          ],
          pages: [
            {
              id: pageId,
              workspaceId: wsId,
              section: 'private',
              teamspaceId: null,
              title: 'Untitled Page',
              icon: null,
              cover: null,
              parentId: null,
              sortOrder: 1000,
              settings: { ...DEFAULT_PAGE_SETTINGS },
              isLocked: false,
              deletedAt: null,
              createdBy: 'local-user',
              createdAt: now,
              updatedAt: now,
            },
          ],
          collections: [],
          publishedPages: {},
          initialPageId: pageId,
        };
      }
      return {
        mode: 'local-offline',
        actorId: null,
        workspaces: LOCAL_INITIAL_WORKSPACES,
        activeWorkspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
        teamspaces: LOCAL_INITIAL_TEAMSPACES,
        pages: LOCAL_INITIAL_PAGES,
        collections: [],
        publishedPages: {},
        initialPageId: 'page-1',
      };
    }

    // server-api mode: hydrate real UUIDv7 workspaces from Postgres
    let serverWorkspaces = await this.listWorkspaces();
    const requestedWsId =
      options.urlWorkspaceId && isUuidV7(options.urlWorkspaceId) ? options.urlWorkspaceId : null;

    let activeWs: Workspace | undefined;
    if (requestedWsId) {
      activeWs = serverWorkspaces.find((w) => w.id === requestedWsId);
      if (!activeWs) {
        try {
          activeWs = await this.getWorkspace(requestedWsId);
          serverWorkspaces = [...serverWorkspaces, activeWs];
        } catch {
          // If requested workspace does not exist, fall through to default resolution
        }
      }
    }

    if (!activeWs) {
      const storedId = readStoredActiveWorkspaceId();
      if (storedId) {
        activeWs = serverWorkspaces.find((w) => w.id === storedId);
      }
    }

    if (!activeWs) {
      activeWs = serverWorkspaces[0];
    }

    if (!activeWs) {
      activeWs = await this.createWorkspace('My Workspace');
      serverWorkspaces = [activeWs];
    }

    writeStoredActiveWorkspaceId(activeWs.id);
    const workspaces = serverWorkspaces.map(workspaceDtoToRecord);
    const snapshot = await this.hydrateWorkspace(activeWs.id, workspaces);

    let pages = snapshot.pages;
    const activePages = pages.filter((p) => p.deletedAt === null);
    if (activePages.length === 0) {
      const starterBlock = await this.createPage({
        workspaceId: activeWs.id,
        title: 'Getting Started',
      });
      pages = [blockToWorkspacePageRecord(starterBlock, { sortOrder: 1000 }), ...pages];
      void saveNavTreeCache({
        workspaceId: activeWs.id,
        workspaces,
        teamspaces: snapshot.teamspaces,
        pages,
      });
    }

    const requestedPageId =
      options.urlPageId && isUuidV7(options.urlPageId) ? options.urlPageId : null;
    const resolvedInitialPage =
      (requestedPageId ? pages.find((p) => p.id === requestedPageId && !p.deletedAt) : null) ??
      pages.find((p) => !p.deletedAt) ??
      pages[0]!;

    return {
      mode: 'server-api',
      actorId: this.actorId,
      workspaces,
      activeWorkspaceId: activeWs.id,
      teamspaces: snapshot.teamspaces,
      pages,
      collections: snapshot.collections,
      publishedPages: snapshot.publishedPages,
      initialPageId: resolvedInitialPage.id,
    };
  }

  async hydrateWorkspace(
    workspaceId: string,
    workspacesForCache: WorkspaceRecord[] = [],
  ): Promise<WorkspaceHydrationSnapshot> {
    if (this.mode !== 'server-api' || !isUuidV7(workspaceId)) {
      return {
        workspaceId,
        teamspaces: [],
        pages: [],
        collections: [],
        publishedPages: {},
      };
    }

    const root = getServerRootUrl();
    const api = getApiBaseUrl();

    const [teamspacesRes, blocksRes, collectionsListRes, publishedRes] = await Promise.all([
      this.requestJson<{ results: Teamspace[] }>(
        `${api}/teamspaces?workspace_id=${encodeURIComponent(workspaceId)}&include_archived=true`,
      ).catch(() => ({ results: [] as Teamspace[] })),
      this.requestJson<{ results: Block[] }>(
        `${root}/internal/workspaces/${encodeURIComponent(workspaceId)}/pages?include_deleted=true`,
      ),
      this.requestJson<{ results: Collection[] }>(
        `${api}/databases?workspace_id=${encodeURIComponent(workspaceId)}`,
      ).catch(() => ({ results: [] as Collection[] })),
      this.requestJson<{ items: PublishedPage[] }>(
        `${api}/workspaces/${encodeURIComponent(workspaceId)}/published-pages`,
      ).catch(() => ({ items: [] as PublishedPage[] })),
    ]);

    const collectionIdByBlockId = new Map<string, string>();
    for (const col of collectionsListRes.results) {
      collectionIdByBlockId.set(col.block_id, col.id);
    }

    const collections: ClientCollection[] = await Promise.all(
      collectionsListRes.results.map(async (col) => {
        const [detail, rowsRes] = await Promise.all([
          this.requestJson<CollectionDetail>(
            `${api}/databases/${encodeURIComponent(col.id)}?workspace_id=${encodeURIComponent(workspaceId)}`,
          ),
          this.requestJson<{ results: DatabaseRow[] }>(
            `${api}/databases/${encodeURIComponent(col.id)}/rows?workspace_id=${encodeURIComponent(workspaceId)}&limit=500`,
          ).catch(() => ({ results: [] as DatabaseRow[] })),
        ]);
        const mapped = collectionDetailDtoToClient(detail, rowsRes.results);
        void saveDatabaseSliceCache(workspaceId, mapped, mapped.views[0]?.id ?? null);
        return mapped;
      }),
    );

    const teamspaces = teamspacesRes.results.map(teamspaceDtoToRecord);
    const pages = blocksRes.results
      .filter((b) => b.type !== 'row')
      .map((b, idx) =>
        blockToWorkspacePageRecord(b, {
          collectionIdByBlockId,
          sortOrder: (idx + 1) * 1000,
        }),
      );

    const publishedPages: Record<string, LocalPublishedPageRecord> = {};
    for (const item of publishedRes.items) {
      if (item.is_published) {
        publishedPages[item.block_id] = publishedPageDtoToLocalRecord(item);
      }
    }

    // Write-through to IndexedDB offline cache
    void saveNavTreeCache({
      workspaceId,
      workspaces: workspacesForCache,
      teamspaces,
      pages,
    });

    return {
      workspaceId,
      teamspaces,
      pages,
      collections,
      publishedPages,
    };
  }

  // ---- Workspaces --------------------------------------------------------

  async listWorkspaces(): Promise<Workspace[]> {
    const res = await this.requestJson<{ results: Workspace[] }>(
      `${getServerRootUrl()}/internal/workspaces`,
    );
    return res.results;
  }

  async getWorkspace(workspaceId: string): Promise<Workspace> {
    return this.requestJson<Workspace>(
      `${getServerRootUrl()}/internal/workspaces/${encodeURIComponent(workspaceId)}`,
    );
  }

  async createWorkspace(name: string): Promise<Workspace> {
    return this.requestJson<Workspace>(`${getServerRootUrl()}/internal/workspaces`, {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim() || 'New Workspace',
        slug: slugifyWorkspaceName(name),
      }),
    });
  }

  async updateWorkspace(workspaceId: string, patch: { name?: string }): Promise<Workspace> {
    return this.requestJson<Workspace>(
      `${getServerRootUrl()}/internal/workspaces/${encodeURIComponent(workspaceId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
  }

  // ---- Teamspaces --------------------------------------------------------

  async createTeamspace(input: {
    id?: string;
    workspaceId: string;
    name: string;
    icon?: string;
    description?: string;
    visibility?: 'open' | 'closed' | 'private';
    isDefault?: boolean;
  }): Promise<Teamspace> {
    return this.requestJson<Teamspace>(`${getApiBaseUrl()}/teamspaces`, {
      method: 'POST',
      body: JSON.stringify({
        ...(input.id && isUuidV7(input.id) ? { id: input.id } : {}),
        workspace_id: input.workspaceId,
        name: input.name,
        ...(input.icon ? { icon: input.icon } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.visibility ? { visibility: input.visibility } : {}),
        ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
        ...(this.actorId ? { actor_id: this.actorId } : {}),
      }),
    });
  }

  async updateTeamspace(
    teamspaceId: string,
    input: {
      workspaceId: string;
      name?: string;
      icon?: string;
      description?: string;
      visibility?: 'open' | 'closed' | 'private';
      isDefault?: boolean;
    },
  ): Promise<Teamspace> {
    return this.requestJson<Teamspace>(
      `${getApiBaseUrl()}/teamspaces/${encodeURIComponent(teamspaceId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.icon !== undefined ? { icon: input.icon } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
          ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async archiveTeamspace(workspaceId: string, teamspaceId: string): Promise<Teamspace> {
    return this.requestJson<Teamspace>(
      `${getApiBaseUrl()}/teamspaces/${encodeURIComponent(teamspaceId)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async restoreTeamspace(workspaceId: string, teamspaceId: string): Promise<Teamspace> {
    return this.requestJson<Teamspace>(
      `${getApiBaseUrl()}/teamspaces/${encodeURIComponent(teamspaceId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  // ---- Pages / Blocks ----------------------------------------------------

  async createPage(input: {
    id?: string;
    workspaceId: string;
    parentId?: string | null;
    teamspaceId?: string | null;
    title?: string;
    icon?: PageIcon | null;
    cover?: PageCover | null;
    settings?: PageSettingsState;
  }): Promise<Block> {
    return this.requestJson<Block>(`${getServerRootUrl()}/internal/pages`, {
      method: 'POST',
      body: JSON.stringify({
        ...(input.id && isUuidV7(input.id) ? { id: input.id } : {}),
        workspace_id: input.workspaceId,
        ...(input.parentId && isUuidV7(input.parentId) ? { parent_id: input.parentId } : {}),
        ...(input.teamspaceId && isUuidV7(input.teamspaceId)
          ? { teamspace_id: input.teamspaceId }
          : {}),
        type: 'page',
        title: input.title ?? '',
        icon_cover: pageChromeToIconCover(input.icon, input.cover),
        ...(input.settings ? { page_settings: pageSettingsToContract(input.settings) } : {}),
        ...(this.actorId ? { actor_id: this.actorId } : {}),
      }),
    });
  }

  async updatePage(
    pageId: string,
    input: {
      workspaceId: string;
      title?: string;
      icon?: PageIcon | null;
      cover?: PageCover | null;
      settings?: PageSettingsState;
      isLocked?: boolean;
    },
  ): Promise<Block> {
    const body: Record<string, unknown> = {
      workspace_id: input.workspaceId,
      ...(this.actorId ? { actor_id: this.actorId } : {}),
    };
    if (input.title !== undefined) body['title'] = input.title;
    if (input.icon !== undefined || input.cover !== undefined) {
      body['icon_cover'] = pageChromeToIconCover(input.icon, input.cover);
    }
    if (input.settings !== undefined) {
      body['page_settings'] = pageSettingsToContract(input.settings);
    }
    if (input.isLocked !== undefined) body['is_locked'] = input.isLocked;

    return this.requestJson<Block>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    );
  }

  async moveBlock(
    blockId: string,
    input: {
      workspaceId: string;
      parentId: string | null;
      teamspaceId?: string | null;
    },
  ): Promise<Block> {
    return this.requestJson<Block>(
      `${getServerRootUrl()}/internal/blocks/${encodeURIComponent(blockId)}/move`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          parent_id: input.parentId && isUuidV7(input.parentId) ? input.parentId : null,
          ...(input.teamspaceId !== undefined
            ? {
                teamspace_id:
                  input.teamspaceId && isUuidV7(input.teamspaceId) ? input.teamspaceId : null,
              }
            : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async duplicatePage(
    pageId: string,
    input: {
      workspaceId: string;
      targetWorkspaceId?: string;
      parentId?: string | null;
      title?: string;
    },
  ): Promise<Block> {
    return this.requestJson<Block>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}/duplicate`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          ...(input.targetWorkspaceId ? { target_workspace_id: input.targetWorkspaceId } : {}),
          ...(input.parentId !== undefined ? { parent_id: input.parentId } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async trashBlock(workspaceId: string, blockId: string): Promise<Block> {
    return this.requestJson<Block>(
      `${getServerRootUrl()}/internal/blocks/${encodeURIComponent(blockId)}/trash`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async restoreBlock(workspaceId: string, blockId: string): Promise<Block> {
    return this.requestJson<Block>(
      `${getServerRootUrl()}/internal/blocks/${encodeURIComponent(blockId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async permanentDeleteBlock(workspaceId: string, blockId: string): Promise<void> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId) params.set('actor_id', this.actorId);
    await this.requestJson(
      `${getServerRootUrl()}/internal/blocks/${encodeURIComponent(blockId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
  }

  // ---- Databases ---------------------------------------------------------

  async createCollection(input: {
    id?: string;
    blockId?: string;
    titlePropertyId?: string;
    workspaceId: string;
    title: string;
    isInline?: boolean;
    parentId?: string | null;
    teamspaceId?: string | null;
    properties?: Array<{
      id?: string;
      name: string;
      type: PropertyType;
      config?: Record<string, unknown>;
      is_visible?: boolean;
    }>;
  }): Promise<CollectionDetail> {
    return this.requestJson<CollectionDetail>(`${getApiBaseUrl()}/databases`, {
      method: 'POST',
      body: JSON.stringify({
        ...(input.id && isUuidV7(input.id) ? { id: input.id } : {}),
        ...(input.blockId && isUuidV7(input.blockId) ? { block_id: input.blockId } : {}),
        ...(input.titlePropertyId && isUuidV7(input.titlePropertyId)
          ? { title_property_id: input.titlePropertyId }
          : {}),
        workspace_id: input.workspaceId,
        title: input.title || 'Untitled Database',
        is_inline: Boolean(input.isInline),
        ...(input.parentId && isUuidV7(input.parentId) ? { parent_id: input.parentId } : {}),
        ...(input.teamspaceId && isUuidV7(input.teamspaceId)
          ? { teamspace_id: input.teamspaceId }
          : {}),
        ...(input.properties ? { properties: input.properties } : {}),
        ...(this.actorId ? { actor_id: this.actorId } : {}),
      }),
    });
  }

  async updateCollection(
    collectionId: string,
    input: {
      workspaceId: string;
      title?: string;
      description?: string;
      isLocked?: boolean;
    },
  ): Promise<Collection> {
    return this.requestJson<Collection>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isLocked !== undefined ? { is_locked: input.isLocked } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async createDatabaseRow(
    collectionId: string,
    input: {
      id?: string;
      workspaceId: string;
      title?: string;
      properties?: Record<string, unknown>;
    },
  ): Promise<DatabaseRow> {
    return this.requestJson<DatabaseRow>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/rows`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(input.id && isUuidV7(input.id) ? { id: input.id } : {}),
          workspace_id: input.workspaceId,
          title: input.title ?? '',
          properties: input.properties ?? {},
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async updateDatabaseRow(
    collectionId: string,
    rowId: string,
    input: {
      workspaceId: string;
      title?: string;
      properties?: Record<string, unknown>;
    },
  ): Promise<DatabaseRow> {
    return this.requestJson<DatabaseRow>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/rows/${encodeURIComponent(rowId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.properties !== undefined ? { properties: input.properties } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async deleteDatabaseRow(workspaceId: string, collectionId: string, rowId: string): Promise<void> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId) params.set('actor_id', this.actorId);
    await this.requestJson(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/rows/${encodeURIComponent(rowId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
  }

  async listDatabaseRows(
    workspaceId: string,
    collectionId: string,
    limit = 200,
  ): Promise<DatabaseRow[]> {
    const params = new URLSearchParams({ workspace_id: workspaceId, limit: String(limit) });
    if (this.actorId) params.set('actor_id', this.actorId);
    const res = await this.requestJson<{ results?: DatabaseRow[] }>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/rows?${params.toString()}`,
    );
    return Array.isArray(res.results) ? res.results : [];
  }

  async addDatabaseProperty(
    collectionId: string,
    input: {
      workspaceId: string;
      name: string;
      type: PropertyType;
      config?: Record<string, unknown>;
    },
  ): Promise<PropertyDef> {
    return this.requestJson<PropertyDef>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/properties`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          name: input.name,
          type: input.type,
          ...(input.config ? { config: input.config } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async updateDatabaseProperty(
    collectionId: string,
    propertyId: string,
    input: {
      workspaceId: string;
      name?: string;
      config?: Record<string, unknown>;
      isVisible?: boolean;
    },
  ): Promise<PropertyDef> {
    return this.requestJson<PropertyDef>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/properties/${encodeURIComponent(propertyId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.config !== undefined ? { config: input.config } : {}),
          ...(input.isVisible !== undefined ? { is_visible: input.isVisible } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async changeDatabasePropertyType(
    collectionId: string,
    propertyId: string,
    input: {
      workspaceId: string;
      type: PropertyType;
      config?: Record<string, unknown>;
    },
  ): Promise<{ property: PropertyDef; migrated_rows: number }> {
    return this.requestJson<{ property: PropertyDef; migrated_rows: number }>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/properties/${encodeURIComponent(propertyId)}/change-type`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          type: input.type,
          ...(input.config !== undefined ? { config: input.config } : {}),
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  async deleteDatabaseProperty(
    workspaceId: string,
    collectionId: string,
    propertyId: string,
  ): Promise<void> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId) params.set('actor_id', this.actorId);
    await this.requestJson(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/properties/${encodeURIComponent(propertyId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
  }

  async createDatabaseView(
    collectionId: string,
    input: {
      workspaceId: string;
      name: string;
      type: CollectionViewType;
    },
  ): Promise<CollectionView> {
    return this.requestJson<CollectionView>(
      `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/views`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          name: input.name,
          type: input.type,
          ...(this.actorId ? { actor_id: this.actorId } : {}),
        }),
      },
    );
  }

  // ---- Comments ----------------------------------------------------------

  async listComments(workspaceId: string, pageId: string): Promise<ClientCommentThread[]> {
    const res = await this.requestJson<{ items?: CommentThread[]; results?: CommentThread[] }>(
      `${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/comments?workspace_id=${encodeURIComponent(workspaceId)}`,
    );
    return (res.items ?? res.results ?? []).map(commentThreadDtoToClient);
  }

  async createCommentThread(
    pageId: string,
    input: {
      workspaceId: string;
      anchorType: ClientCommentAnchorType;
      blockId?: string | null;
      inlineMarkId?: string | null;
      propertyId?: string | null;
      quotedText?: string;
      body: string;
      mentions?: readonly string[];
      authorName?: string;
    },
  ): Promise<ClientCommentThread> {
    const dto = await this.requestJson<CommentThread>(
      `${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          anchor_type: input.anchorType,
          ...(input.blockId && isUuidV7(input.blockId) ? { block_id: input.blockId } : {}),
          ...(input.inlineMarkId ? { inline_mark_id: input.inlineMarkId } : {}),
          ...(input.propertyId && isUuidV7(input.propertyId)
            ? { property_id: input.propertyId }
            : {}),
          ...(input.quotedText ? { quoted_text: input.quotedText } : {}),
          body: input.body,
          ...(input.mentions?.length ? { mentions: input.mentions } : {}),
          ...(this.actorId ? { author_id: this.actorId } : {}),
          ...(input.authorName ? { author_name: input.authorName } : {}),
        }),
      },
    );
    return commentThreadDtoToClient(dto);
  }

  async addCommentReply(
    threadId: string,
    input: {
      workspaceId: string;
      body: string;
      mentions?: readonly string[];
      authorName?: string;
    },
  ): Promise<ClientCommentMessage> {
    const dto = await this.requestJson<CommentMessage>(
      `${getApiBaseUrl()}/comments/${encodeURIComponent(threadId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: input.workspaceId,
          body: input.body,
          ...(input.mentions?.length ? { mentions: input.mentions } : {}),
          ...(this.actorId ? { author_id: this.actorId } : {}),
          ...(input.authorName ? { author_name: input.authorName } : {}),
        }),
      },
    );
    return mapServerCommentMessage(dto);
  }

  async setCommentThreadStatus(
    workspaceId: string,
    threadId: string,
    status: 'open' | 'resolved',
  ): Promise<ClientCommentThread> {
    const dto = await this.requestJson<CommentThread>(
      `${getApiBaseUrl()}/comments/${encodeURIComponent(threadId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: workspaceId,
          status,
        }),
      },
    );
    return commentThreadDtoToClient(dto);
  }

  async toggleCommentReaction(
    workspaceId: string,
    messageId: string,
    emoji: string,
  ): Promise<void> {
    await this.requestJson(
      `${getApiBaseUrl()}/comments/messages/${encodeURIComponent(messageId)}/reactions`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          emoji,
          ...(this.actorId ? { user_id: this.actorId } : {}),
        }),
      },
    );
  }

  async updateCommentMessage(workspaceId: string, messageId: string, body: string): Promise<void> {
    await this.requestJson(
      `${getApiBaseUrl()}/comments/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_id: workspaceId,
          body,
        }),
      },
    );
  }

  async deleteCommentMessage(workspaceId: string, messageId: string): Promise<void> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId) params.set('actor_id', this.actorId);
    await this.requestJson(
      `${getApiBaseUrl()}/comments/messages/${encodeURIComponent(messageId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
  }

  // ---- Search ------------------------------------------------------------

  async searchWorkspace(
    workspaceId: string,
    query: Omit<SearchQueryInput, 'workspace_id'>,
  ): Promise<SearchResponse | null> {
    if (this.mode !== 'server-api' || !isUuidV7(workspaceId)) return null;
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (query.query) params.set('q', query.query);
    if (query.title_only) params.set('title_only', 'true');
    if (query.created_by) params.set('created_by', query.created_by);
    if (query.in_page_id) params.set('in_page_id', query.in_page_id);
    if (query.teamspace_id) params.set('teamspace_id', query.teamspace_id);
    if (query.date_from) params.set('date_from', query.date_from);
    if (query.date_to) params.set('date_to', query.date_to);
    if (query.block_types && query.block_types.length > 0) {
      params.set('block_types', query.block_types.join(','));
    }
    if (query.tags && query.tags.length > 0) {
      params.set('tags', query.tags.join(','));
    }
    if (query.property_filters && query.property_filters.length > 0) {
      params.set('property_filters', JSON.stringify(query.property_filters));
    }
    if (query.sort) params.set('sort', query.sort);
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.offset !== undefined && query.offset > 0) params.set('offset', String(query.offset));
    if (query.search_cursor) params.set('search_cursor', query.search_cursor);
    if (query.fuzzy === false) params.set('fuzzy', 'false');
    if (this.actorId && isUuidV7(this.actorId)) params.set('actor_id', this.actorId);

    const res = await this.requestJson<unknown>(
      `${getServerRootUrl()}/internal/search?${params.toString()}`,
    );
    return SearchResponseSchema.parse(res);
  }

  // ---- Page Version History Snapshots -----------------------------------

  async listPageSnapshots(workspaceId: string, pageId: string): Promise<PageSnapshotSummary[]> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId && isUuidV7(this.actorId)) params.set('actor_id', this.actorId);
    const res = await this.requestJson<unknown>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}/snapshots?${params.toString()}`,
    );
    return PageSnapshotListResponseSchema.parse(res).results;
  }

  async getPageSnapshot(
    workspaceId: string,
    pageId: string,
    snapshotId: string,
  ): Promise<PageSnapshotDetail> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (this.actorId && isUuidV7(this.actorId)) params.set('actor_id', this.actorId);
    const res = await this.requestJson<unknown>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}/snapshots/${encodeURIComponent(snapshotId)}?${params.toString()}`,
    );
    return PageSnapshotDetailSchema.parse(res);
  }

  async createPageSnapshot(
    workspaceId: string,
    pageId: string,
    input: {
      title: string;
      label?: string | null;
      yjsStateBase64?: string;
    },
  ): Promise<PageSnapshotSummary> {
    const res = await this.requestJson<unknown>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}/snapshots`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          title: input.title,
          ...(input.label ? { label: input.label } : {}),
          ...(input.yjsStateBase64 ? { yjs_state_base64: input.yjsStateBase64 } : {}),
          ...(this.actorId && isUuidV7(this.actorId) ? { actor_id: this.actorId } : {}),
        }),
      },
    );
    return PageSnapshotSummarySchema.parse(res);
  }

  async restorePageSnapshot(
    workspaceId: string,
    pageId: string,
    snapshotId: string,
  ): Promise<RestoreSnapshotResponse> {
    const res = await this.requestJson<unknown>(
      `${getServerRootUrl()}/internal/pages/${encodeURIComponent(pageId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          ...(this.actorId && isUuidV7(this.actorId) ? { actor_id: this.actorId } : {}),
        }),
      },
    );
    return RestoreSnapshotResponseSchema.parse(res);
  }
}
