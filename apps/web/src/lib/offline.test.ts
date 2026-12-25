import 'fake-indexeddb/auto';
import { createUuidV7 } from '@yesson/contracts';
import { Y } from '@yesson/editor';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientCollection } from '../features/databases/types';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import {
  countPageDescendants,
  getOfflinePins,
  listVisitedPages,
  loadDatabaseSlicesForWorkspace,
  loadLatestNavTreeCache,
  loadNavTreeCache,
  OFFLINE_CACHE_DB_NAME,
  removeOfflinePin,
  resetOfflineCacheDbConnection,
  resolveEffectiveOfflinePageIds,
  saveDatabaseSliceCache,
  saveNavTreeCache,
  setOfflinePin,
} from './offline-cache';
import { formatOfflineYjsDbName, OfflineYjsManager } from './offline-yjs';
import { computeOfflineSyncBadgeState } from './realtime';

async function deleteIdb(name: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

afterEach(async () => {
  await resetOfflineCacheDbConnection();
  await deleteIdb(OFFLINE_CACHE_DB_NAME);
});

describe('P-M10-02: Offline Yjs Persistence, Cache & Sync State', () => {
  it('persists visited page Yjs doc to IndexedDB and restores across cold reloads', async () => {
    const wsId = createUuidV7();
    const pageId = createUuidV7();
    const dbName = formatOfflineYjsDbName(wsId, pageId);

    const managerA = new OfflineYjsManager();
    const docA = new Y.Doc();
    await managerA.ensureSynced(wsId, pageId, docA);

    const fragA = docA.getXmlFragment('prosemirror');
    const para = new Y.XmlElement('paragraph');
    para.insert(0, [new Y.XmlText('Persisted offline paragraph')]);
    fragA.insert(0, [para]);

    // Give y-indexeddb microtask/IndexedDB tx a tick to flush
    await new Promise((r) => setTimeout(r, 30));
    await managerA.destroyAll();
    docA.destroy();

    // Cold reload: fresh Y.Doc + fresh OfflineYjsManager
    const managerB = new OfflineYjsManager();
    const docB = new Y.Doc();
    await managerB.ensureSynced(wsId, pageId, docB);

    expect(docB.getXmlFragment('prosemirror').toString()).toContain('Persisted offline paragraph');

    const visited = await listVisitedPages(wsId);
    expect(visited.some((v) => v.pageId === pageId)).toBe(true);

    await managerB.destroyAll();
    docB.destroy();
    await deleteIdb(dbName);
  });

  it('merges concurrent offline edits from two disconnected Y.Docs conflict-free on reconnect', async () => {
    const wsId = createUuidV7();
    const pageId = createUuidV7();
    const dbA = formatOfflineYjsDbName(`${wsId}-a`, pageId);
    const dbB = formatOfflineYjsDbName(`${wsId}-b`, pageId);

    // Seed shared base state
    const baseDoc = new Y.Doc();
    const basePara = new Y.XmlElement('paragraph');
    basePara.insert(0, [new Y.XmlText('Shared Base')]);
    baseDoc.getXmlFragment('prosemirror').insert(0, [basePara]);
    const baseUpdate = Y.encodeStateAsUpdate(baseDoc);

    // Two clients start from identical base state and go offline
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    Y.applyUpdate(docA, baseUpdate);
    Y.applyUpdate(docB, baseUpdate);

    const mgrA = new OfflineYjsManager();
    const mgrB = new OfflineYjsManager();
    await mgrA.ensureSynced(`${wsId}-a`, pageId, docA);
    await mgrB.ensureSynced(`${wsId}-b`, pageId, docB);

    // Disconnected edits on both clients
    const editA = new Y.XmlElement('paragraph');
    editA.insert(0, [new Y.XmlText('Offline Edit From Client A')]);
    docA.getXmlFragment('prosemirror').insert(1, [editA]);

    const editB = new Y.XmlElement('paragraph');
    editB.insert(0, [new Y.XmlText('Offline Edit From Client B')]);
    docB.getXmlFragment('prosemirror').insert(1, [editB]);

    // Reconnect: exchange state vector diffs (exact Yjs sync protocol)
    const diffForB = Y.encodeStateAsUpdate(docA, Y.encodeStateVector(docB));
    const diffForA = Y.encodeStateAsUpdate(docB, Y.encodeStateVector(docA));
    Y.applyUpdate(docB, diffForB);
    Y.applyUpdate(docA, diffForA);

    const xmlA = docA.getXmlFragment('prosemirror').toString();
    const xmlB = docB.getXmlFragment('prosemirror').toString();
    expect(xmlA).toBe(xmlB);
    expect(xmlA).toContain('Shared Base');
    expect(xmlA).toContain('Offline Edit From Client A');
    expect(xmlA).toContain('Offline Edit From Client B');

    await mgrA.destroyAll();
    await mgrB.destroyAll();
    baseDoc.destroy();
    docA.destroy();
    docB.destroy();
    await deleteIdb(dbA);
    await deleteIdb(dbB);
  });

  it('persists explicit offline page pins and expands optional sub-pages cleanly', async () => {
    const wsId = createUuidV7();
    const pages: WorkspacePageRecord[] = [
      {
        id: 'p-root',
        workspaceId: wsId,
        title: 'Root',
        icon: null,
        cover: null,
        parentId: null,
        sortOrder: 1000,
        settings: { ...DEFAULT_PAGE_SETTINGS },
        isLocked: false,
        deletedAt: null,
      },
      {
        id: 'p-child-1',
        workspaceId: wsId,
        title: 'Child 1',
        icon: null,
        cover: null,
        parentId: 'p-root',
        sortOrder: 2000,
        settings: { ...DEFAULT_PAGE_SETTINGS },
        isLocked: false,
        deletedAt: null,
      },
      {
        id: 'p-grandchild',
        workspaceId: wsId,
        title: 'Grandchild',
        icon: null,
        cover: null,
        parentId: 'p-child-1',
        sortOrder: 3000,
        settings: { ...DEFAULT_PAGE_SETTINGS },
        isLocked: false,
        deletedAt: null,
      },
      {
        id: 'p-trashed',
        workspaceId: wsId,
        title: 'Trashed child',
        icon: null,
        cover: null,
        parentId: 'p-root',
        sortOrder: 4000,
        settings: { ...DEFAULT_PAGE_SETTINGS },
        isLocked: false,
        deletedAt: '2026-12-20T00:00:00.000Z',
      },
    ];

    expect(countPageDescendants(pages, 'p-root')).toBe(2);

    await setOfflinePin(wsId, 'p-root', false);
    let pins = await getOfflinePins(wsId);
    expect(pins).toHaveLength(1);
    expect(Array.from(resolveEffectiveOfflinePageIds(pages, pins))).toEqual(['p-root']);

    await setOfflinePin(wsId, 'p-root', true);
    pins = await getOfflinePins(wsId);
    const expanded = resolveEffectiveOfflinePageIds(pages, pins);
    expect(expanded.has('p-root')).toBe(true);
    expect(expanded.has('p-child-1')).toBe(true);
    expect(expanded.has('p-grandchild')).toBe(true);
    expect(expanded.has('p-trashed')).toBe(false);

    await removeOfflinePin(wsId, 'p-root');
    expect(await getOfflinePins(wsId)).toHaveLength(0);
  });

  it('caches sidebar navigation tree metadata and recently viewed database view slices in IndexedDB', async () => {
    const wsId = createUuidV7();
    await saveNavTreeCache({
      workspaceId: wsId,
      workspaces: [{ id: wsId, name: 'Offline WS', icon: '✦' }],
      teamspaces: [
        {
          id: 'ts-1',
          workspaceId: wsId,
          name: 'Engineering',
          icon: '⚙️',
          description: '',
          visibility: 'open',
          archivedAt: null,
        },
      ],
      pages: [
        {
          id: 'p-1',
          workspaceId: wsId,
          title: 'Cached Guide',
          icon: null,
          cover: null,
          parentId: null,
          sortOrder: 1000,
          settings: { ...DEFAULT_PAGE_SETTINGS },
          isLocked: false,
          deletedAt: null,
        },
      ],
    });

    const loadedNav = await loadNavTreeCache(wsId);
    expect(loadedNav?.pages[0]?.title).toBe('Cached Guide');
    const latestNav = await loadLatestNavTreeCache();
    expect(latestNav?.workspaceId).toBe(wsId);

    const mockCol: ClientCollection = {
      id: 'col-1',
      title: 'Project Tasks',
      description: '',
      icon: '📋',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'TASK',
      uniqueIdSeq: 1,
      properties: [
        {
          id: 'prop-title',
          name: 'Name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
      ],
      rows: [
        {
          id: 'row-1',
          collectionId: 'col-1',
          title: 'Ship offline mode',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: {},
          uniqueIdNumber: 1,
          createdBy: 'person-alex',
          updatedBy: 'person-alex',
          createdAt: '2026-12-23T00:00:00.000Z',
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      views: [],
      linkedViews: {},
      templates: [],
      defaultTemplateId: null,
      rowPropertyVisibility: {},
      subItemsConfig: null,
      dependenciesConfig: null,
      pageLayout: null,
      automations: [],
      automationRunLogs: [],
      tasksConfig: null,
    };

    await saveDatabaseSliceCache(wsId, mockCol, 'view-table');
    const slices = await loadDatabaseSlicesForWorkspace(wsId);
    expect(slices).toHaveLength(1);
    expect(slices[0]?.collection.title).toBe('Project Tasks');
    expect(slices[0]?.collection.rows[0]?.title).toBe('Ship offline mode');
    expect(slices[0]?.activeViewId).toBe('view-table');
  });

  it('computes accurate top-bar Offline / Syncing / Synced badge states', () => {
    expect(
      computeOfflineSyncBadgeState({
        isOnline: false,
        canConnectRemote: true,
        wsConnected: false,
        wsSynced: false,
        pendingLocalUpdates: 3,
      }),
    ).toBe('offline');

    expect(
      computeOfflineSyncBadgeState({
        isOnline: true,
        canConnectRemote: true,
        wsConnected: false,
        wsSynced: false,
        pendingLocalUpdates: 2,
      }),
    ).toBe('syncing');

    expect(
      computeOfflineSyncBadgeState({
        isOnline: true,
        canConnectRemote: true,
        wsConnected: true,
        wsSynced: true,
        pendingLocalUpdates: 0,
      }),
    ).toBe('synced');

    expect(
      computeOfflineSyncBadgeState({
        isOnline: true,
        canConnectRemote: false,
        wsConnected: false,
        wsSynced: false,
        pendingLocalUpdates: 0,
      }),
    ).toBe('synced');
  });
});
