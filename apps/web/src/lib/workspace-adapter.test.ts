import {
  createUuidV7,
  type Block,
  type CollectionDetail,
  type DatabaseRow,
} from '@yesson/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderClientCollectionHtml } from './publish';
import {
  DEFAULT_LOCAL_WORKSPACE_ID,
  WorkspaceDataAdapter,
  blockToWorkspacePageRecord,
  collectionDetailDtoToClient,
  commentThreadDtoToClient,
  probeServerHealth,
  teamspaceDtoToRecord,
} from './workspace-adapter';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('P-M12-02: WorkspaceDataAdapter & DB Publish HTML Snapshot', () => {
  it('probes server health and switches cleanly between server-api and local-offline modes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'ok' }),
      }),
    );
    expect(await probeServerHealth(500)).toBe(true);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    expect(await probeServerHealth(500)).toBe(false);

    const localAdapter = await WorkspaceDataAdapter.create();
    expect(localAdapter.mode).toBe('local-offline');
    const localBoot = await localAdapter.bootstrapWorkspace();
    expect(localBoot.activeWorkspaceId).toBe(DEFAULT_LOCAL_WORKSPACE_ID);
    expect(localBoot.pages[0]?.id).toBe('page-1');
  });

  it('hydrates real UUIDv7 workspaces, teamspaces, pages, databases, and published pages in server-api mode with zero ws-default or synthetic Untitled Page', async () => {
    const wsId = createUuidV7();
    const tsId = createUuidV7();
    const pageId = createUuidV7();
    const dbBlockId = createUuidV7();
    const collectionId = createUuidV7();
    const titlePropId = createUuidV7();
    const statusPropId = createUuidV7();
    const rowId = createUuidV7();
    const now = '2026-12-25T10:00:00.000Z';

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/internal/workspaces')) {
        return {
          ok: true,
          json: async () => ({
            object: 'list',
            results: [
              { id: wsId, slug: 'acme', name: 'Acme Corp', created_at: now, updated_at: now },
            ],
          }),
        };
      }
      if (url.includes('/teamspaces?')) {
        return {
          ok: true,
          json: async () => ({
            object: 'list',
            results: [
              {
                id: tsId,
                workspace_id: wsId,
                name: 'Engineering',
                icon: '🛠️',
                description: 'Core team',
                visibility: 'open',
                is_default: true,
                security_policy: {},
                archived_at: null,
                created_at: now,
                updated_at: now,
              },
            ],
          }),
        };
      }
      if (url.includes(`/internal/workspaces/${wsId}/pages`)) {
        return {
          ok: true,
          json: async () => ({
            object: 'list',
            results: [
              {
                id: pageId,
                workspace_id: wsId,
                teamspace_id: tsId,
                parent_id: null,
                type: 'page',
                title: 'Architecture Handbook',
                icon_cover: { icon: { type: 'emoji', value: '📘' } },
                page_settings: { font: 'serif', full_width: true, is_favorite: true },
                properties: {},
                sort_key: 'a0',
                is_locked: false,
                restrict_access: false,
                archived_at: null,
                deleted_at: null,
                created_by: null,
                created_at: now,
                updated_at: now,
              },
              {
                id: dbBlockId,
                workspace_id: wsId,
                teamspace_id: tsId,
                parent_id: pageId,
                type: 'database',
                title: 'Release Tracker',
                icon_cover: {},
                page_settings: {},
                properties: {},
                sort_key: 'a1',
                is_locked: false,
                restrict_access: false,
                archived_at: null,
                deleted_at: null,
                created_by: null,
                created_at: now,
                updated_at: now,
              },
              {
                id: rowId,
                workspace_id: wsId,
                teamspace_id: tsId,
                parent_id: dbBlockId,
                type: 'row',
                title: 'Ship MS-12',
                icon_cover: {},
                page_settings: {},
                properties: { [statusPropId]: 'Done' },
                sort_key: 'a0',
                is_locked: false,
                restrict_access: false,
                archived_at: null,
                deleted_at: null,
                created_by: null,
                created_at: now,
                updated_at: now,
              },
            ],
          }),
        };
      }
      if (url.includes(`/databases?workspace_id=${wsId}`)) {
        return {
          ok: true,
          json: async () => ({
            object: 'list',
            results: [
              {
                id: collectionId,
                workspace_id: wsId,
                block_id: dbBlockId,
                title: 'Release Tracker',
              },
            ],
          }),
        };
      }
      if (url.includes(`/databases/${collectionId}?`)) {
        return {
          ok: true,
          json: async () => ({
            id: collectionId,
            workspace_id: wsId,
            block_id: dbBlockId,
            parent_id: pageId,
            teamspace_id: tsId,
            title: 'Release Tracker',
            description: '',
            icon_cover: {},
            is_inline: false,
            is_locked: false,
            default_template_id: null,
            sub_items_config: null,
            dependencies_config: null,
            page_layout: null,
            tasks_config: null,
            wiki_config: null,
            created_by: null,
            created_at: now,
            updated_at: now,
            properties: [
              {
                id: titlePropId,
                workspace_id: wsId,
                collection_id: collectionId,
                name: 'Name',
                type: 'title',
                config: {},
                sort_key: 'a0',
                is_primary: true,
                is_visible: true,
                created_at: now,
                updated_at: now,
              },
              {
                id: statusPropId,
                workspace_id: wsId,
                collection_id: collectionId,
                name: 'Status',
                type: 'text',
                config: {},
                sort_key: 'a1',
                is_primary: false,
                is_visible: true,
                created_at: now,
                updated_at: now,
              },
            ],
            views: [],
            templates: [],
          }),
        };
      }
      if (url.includes(`/databases/${collectionId}/rows?`)) {
        return {
          ok: true,
          json: async () => ({
            object: 'list',
            results: [
              {
                id: rowId,
                workspace_id: wsId,
                collection_id: collectionId,
                parent_id: dbBlockId,
                teamspace_id: tsId,
                type: 'row',
                title: 'Ship MS-12',
                icon_cover: {},
                page_settings: {},
                properties: { [statusPropId]: 'Done' },
                sort_key: 'a0',
                is_locked: false,
                archived_at: null,
                deleted_at: null,
                created_by: null,
                updated_by: null,
                created_at: now,
                updated_at: now,
              },
            ],
            total: 1,
          }),
        };
      }
      if (url.includes('/published-pages')) {
        return { ok: true, json: async () => ({ items: [] }) };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new WorkspaceDataAdapter('server-api', createUuidV7());
    const boot = await adapter.bootstrapWorkspace({ urlWorkspaceId: wsId });

    expect(boot.mode).toBe('server-api');
    expect(boot.activeWorkspaceId).toBe(wsId);
    expect(boot.activeWorkspaceId).not.toBe(DEFAULT_LOCAL_WORKSPACE_ID);
    expect(boot.teamspaces.map((t) => t.name)).toEqual(['Engineering']);
    // Rows excluded from page sidebar tree; full-page DB linked via databaseCollectionId
    expect(boot.pages.map((p) => p.title)).toEqual(['Architecture Handbook', 'Release Tracker']);
    expect(boot.pages[0]?.settings.font).toBe('serif');
    expect(boot.pages[0]?.settings.isFavorite).toBe(true);
    expect(boot.pages[1]?.databaseCollectionId).toBe(collectionId);
    expect(boot.collections).toHaveLength(1);
    expect(boot.collections[0]?.rows[0]?.title).toBe('Ship MS-12');
    expect(boot.initialPageId).toBe(pageId);
  });

  it('maps DTOs and renders XSS-safe HTML table snapshots for DB-only published pages', () => {
    const wsId = createUuidV7();
    const blockId = createUuidV7();
    const colId = createUuidV7();
    const statusPropId = createUuidV7();
    const optDoneId = createUuidV7();
    const now = '2026-12-25T10:00:00.000Z';

    const pageRec = blockToWorkspacePageRecord(
      {
        id: blockId,
        workspace_id: wsId,
        teamspace_id: null,
        parent_id: null,
        type: 'database',
        title: 'Roadmap',
        icon_cover: {},
        page_settings: {},
        properties: {},
        sort_key: 'a0',
        is_locked: false,
        restrict_access: false,
        archived_at: null,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      } satisfies Block,
      { collectionIdByBlockId: new Map([[blockId, colId]]) },
    );
    expect(pageRec.databaseCollectionId).toBe(colId);

    const ts = teamspaceDtoToRecord({
      id: createUuidV7(),
      workspace_id: wsId,
      name: 'Product',
      icon: '🚀',
      description: 'PMs',
      visibility: 'open',
      is_default: false,
      security_policy: {},
      archived_at: null,
      created_at: now,
      updated_at: now,
    });
    expect(ts.name).toBe('Product');

    const thread = commentThreadDtoToClient({
      id: createUuidV7(),
      workspace_id: wsId,
      page_id: blockId,
      anchor_type: 'page',
      block_id: null,
      inline_mark_id: null,
      property_id: null,
      quoted_text: '',
      status: 'open',
      created_by: createUuidV7(),
      resolved_by: null,
      resolved_at: null,
      created_at: now,
      updated_at: now,
      messages: [
        {
          id: createUuidV7(),
          workspace_id: wsId,
          thread_id: createUuidV7(),
          author_id: createUuidV7(),
          body: 'Looks great!',
          mentions: [],
          attachments: [],
          reactions: [],
          edited_at: null,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        },
      ],
    });
    expect(thread.messages[0]?.body).toBe('Looks great!');

    const detail: CollectionDetail = {
      id: colId,
      workspace_id: wsId,
      block_id: blockId,
      parent_id: null,
      teamspace_id: null,
      title: 'Release <Tracker>',
      description: '',
      icon_cover: {},
      is_inline: false,
      is_locked: false,
      default_template_id: null,
      sub_items_config: null,
      dependencies_config: null,
      page_layout: null,
      tasks_config: null,
      wiki_config: null,
      created_by: null,
      created_at: now,
      updated_at: now,
      properties: [
        {
          id: createUuidV7(),
          workspace_id: wsId,
          collection_id: colId,
          name: 'Name',
          type: 'title',
          config: {},
          sort_key: 'a0',
          is_primary: true,
          is_visible: true,
          created_at: now,
          updated_at: now,
        },
        {
          id: statusPropId,
          workspace_id: wsId,
          collection_id: colId,
          name: 'Status',
          type: 'select',
          config: { options: [{ id: optDoneId, name: 'Shipped', color: 'green' }] },
          sort_key: 'a1',
          is_primary: false,
          is_visible: true,
          created_at: now,
          updated_at: now,
        },
      ],
      views: [],
      templates: [],
    };
    const rows: DatabaseRow[] = [
      {
        id: createUuidV7(),
        workspace_id: wsId,
        collection_id: colId,
        parent_id: blockId,
        teamspace_id: null,
        type: 'row',
        title: 'Launch <script>alert(1)</script>',
        icon_cover: {},
        page_settings: {},
        properties: { [statusPropId]: optDoneId },
        sort_key: 'a0',
        is_locked: false,
        archived_at: null,
        deleted_at: null,
        created_by: null,
        updated_by: null,
        created_at: now,
        updated_at: now,
      },
    ];
    const clientCol = collectionDetailDtoToClient(detail, rows);
    const html = renderClientCollectionHtml(clientCol);
    expect(html).toContain('<th>Name</th><th>Status</th>');
    expect(html).toContain('Shipped');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });
});
