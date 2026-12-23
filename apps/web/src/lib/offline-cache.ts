import type { ClientCollection } from '../features/databases/types';
import type { WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord, WorkspaceRecord } from '../types/workspace';

export const OFFLINE_CACHE_DB_NAME = 'yesson-offline-cache-v1';
export const OFFLINE_CACHE_DB_VERSION = 1;

const STORE_PINS = 'offline_pins';
const STORE_VISITED = 'visited_pages';
const STORE_NAV_TREE = 'nav_tree';
const STORE_DB_SLICES = 'db_slices';

const MAX_CACHED_DB_SLICES_PER_WORKSPACE = 20;
const MAX_CACHED_ROWS_PER_DB_SLICE = 500;

export interface OfflinePagePin {
  key: string;
  workspaceId: string;
  pageId: string;
  includeSubpages: boolean;
  pinnedAt: string;
  lastSyncedAt: string | null;
}

export interface OfflineVisitedPageEntry {
  key: string;
  workspaceId: string;
  pageId: string;
  lastVisitedAt: string;
  pendingLocalUpdates: number;
  lastSyncedAt: string | null;
}

export interface CachedNavTreeSnapshot {
  workspaceId: string;
  workspaces: WorkspaceRecord[];
  teamspaces: TeamspaceRecord[];
  pages: WorkspacePageRecord[];
  cachedAt: string;
}

export interface CachedDatabaseSlice {
  key: string;
  workspaceId: string;
  collectionId: string;
  collection: ClientCollection;
  activeViewId: string | null;
  cachedAt: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export function formatOfflineCompositeKey(workspaceId: string, entityId: string): string {
  return `${workspaceId}:${entityId}`;
}

export function openOfflineCacheDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_CACHE_DB_NAME, OFFLINE_CACHE_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_PINS)) {
          const store = db.createObjectStore(STORE_PINS, { keyPath: 'key' });
          store.createIndex('by_workspace', 'workspaceId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_VISITED)) {
          const store = db.createObjectStore(STORE_VISITED, { keyPath: 'key' });
          store.createIndex('by_workspace', 'workspaceId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_NAV_TREE)) {
          db.createObjectStore(STORE_NAV_TREE, { keyPath: 'workspaceId' });
        }
        if (!db.objectStoreNames.contains(STORE_DB_SLICES)) {
          const store = db.createObjectStore(STORE_DB_SLICES, { keyPath: 'key' });
          store.createIndex('by_workspace', 'workspaceId', { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function resetOfflineCacheDbConnection(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise.catch(() => null);
    db?.close();
    dbPromise = null;
  }
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTxComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Pure helper: expands explicit offline page pins (with optional `includeSubpages`)
 * into the full set of page IDs that should be kept offline-ready.
 */
export function resolveEffectiveOfflinePageIds(
  pages: readonly Pick<WorkspacePageRecord, 'id' | 'parentId' | 'deletedAt'>[],
  pins: readonly OfflinePagePin[],
): Set<string> {
  const result = new Set<string>();
  const childrenByParent = new Map<string, string[]>();
  for (const page of pages) {
    if (page.deletedAt !== null) continue;
    if (page.parentId) {
      const list = childrenByParent.get(page.parentId);
      if (list) list.push(page.id);
      else childrenByParent.set(page.parentId, [page.id]);
    }
  }

  for (const pin of pins) {
    result.add(pin.pageId);
    if (!pin.includeSubpages) continue;
    const queue = [pin.pageId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = childrenByParent.get(current);
      if (!children) continue;
      for (const childId of children) {
        if (!result.has(childId)) {
          result.add(childId);
          queue.push(childId);
        }
      }
    }
  }

  return result;
}

/**
 * Counts active (non-trashed) descendant pages under `rootPageId`.
 */
export function countPageDescendants(
  pages: readonly Pick<WorkspacePageRecord, 'id' | 'parentId' | 'deletedAt'>[],
  rootPageId: string,
): number {
  const visited = new Set<string>([rootPageId]);
  const queue = [rootPageId];
  let count = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const page of pages) {
      if (page.deletedAt !== null) continue;
      if (page.parentId === current && !visited.has(page.id)) {
        visited.add(page.id);
        count += 1;
        queue.push(page.id);
      }
    }
  }
  return count;
}

export async function getOfflinePins(workspaceId: string): Promise<OfflinePagePin[]> {
  const db = await openOfflineCacheDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_PINS, 'readonly');
    const index = tx.objectStore(STORE_PINS).index('by_workspace');
    const items = await idbRequestToPromise(index.getAll(workspaceId));
    return Array.isArray(items) ? (items as OfflinePagePin[]) : [];
  } catch {
    return [];
  }
}

export async function setOfflinePin(
  workspaceId: string,
  pageId: string,
  includeSubpages: boolean,
  lastSyncedAt: string | null = new Date().toISOString(),
): Promise<OfflinePagePin> {
  const record: OfflinePagePin = {
    key: formatOfflineCompositeKey(workspaceId, pageId),
    workspaceId,
    pageId,
    includeSubpages,
    pinnedAt: new Date().toISOString(),
    lastSyncedAt,
  };
  const db = await openOfflineCacheDb();
  if (!db) return record;
  try {
    const tx = db.transaction(STORE_PINS, 'readwrite');
    tx.objectStore(STORE_PINS).put(record);
    await idbTxComplete(tx);
  } catch {
    // ignore storage quota errors
  }
  return record;
}

export async function removeOfflinePin(workspaceId: string, pageId: string): Promise<void> {
  const db = await openOfflineCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_PINS, 'readwrite');
    tx.objectStore(STORE_PINS).delete(formatOfflineCompositeKey(workspaceId, pageId));
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function recordVisitedPage(
  workspaceId: string,
  pageId: string,
  patch: Partial<Pick<OfflineVisitedPageEntry, 'pendingLocalUpdates' | 'lastSyncedAt'>> = {},
): Promise<void> {
  const db = await openOfflineCacheDb();
  if (!db) return;
  try {
    const key = formatOfflineCompositeKey(workspaceId, pageId);
    const tx = db.transaction(STORE_VISITED, 'readwrite');
    const store = tx.objectStore(STORE_VISITED);
    const existing = (await idbRequestToPromise(store.get(key))) as
      | OfflineVisitedPageEntry
      | undefined;
    const next: OfflineVisitedPageEntry = {
      key,
      workspaceId,
      pageId,
      lastVisitedAt: new Date().toISOString(),
      pendingLocalUpdates: patch.pendingLocalUpdates ?? existing?.pendingLocalUpdates ?? 0,
      lastSyncedAt:
        patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : (existing?.lastSyncedAt ?? null),
    };
    store.put(next);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function listVisitedPages(workspaceId: string): Promise<OfflineVisitedPageEntry[]> {
  const db = await openOfflineCacheDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_VISITED, 'readonly');
    const index = tx.objectStore(STORE_VISITED).index('by_workspace');
    const items = await idbRequestToPromise(index.getAll(workspaceId));
    return Array.isArray(items) ? (items as OfflineVisitedPageEntry[]) : [];
  } catch {
    return [];
  }
}

export async function saveNavTreeCache(
  snapshot: Omit<CachedNavTreeSnapshot, 'cachedAt'> & { cachedAt?: string },
): Promise<CachedNavTreeSnapshot> {
  const record: CachedNavTreeSnapshot = {
    workspaceId: snapshot.workspaceId,
    workspaces: snapshot.workspaces,
    teamspaces: snapshot.teamspaces,
    pages: snapshot.pages,
    cachedAt: snapshot.cachedAt ?? new Date().toISOString(),
  };
  const db = await openOfflineCacheDb();
  if (!db) return record;
  try {
    const tx = db.transaction(STORE_NAV_TREE, 'readwrite');
    tx.objectStore(STORE_NAV_TREE).put(record);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
  return record;
}

export async function loadNavTreeCache(workspaceId: string): Promise<CachedNavTreeSnapshot | null> {
  const db = await openOfflineCacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_NAV_TREE, 'readonly');
    const item = await idbRequestToPromise(tx.objectStore(STORE_NAV_TREE).get(workspaceId));
    return (item as CachedNavTreeSnapshot | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function loadLatestNavTreeCache(): Promise<CachedNavTreeSnapshot | null> {
  const db = await openOfflineCacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_NAV_TREE, 'readonly');
    const all = (await idbRequestToPromise(tx.objectStore(STORE_NAV_TREE).getAll())) as
      | CachedNavTreeSnapshot[]
      | undefined;
    if (!Array.isArray(all) || all.length === 0) return null;
    return all.sort((a, b) => b.cachedAt.localeCompare(a.cachedAt))[0] ?? null;
  } catch {
    return null;
  }
}

export async function saveDatabaseSliceCache(
  workspaceId: string,
  collection: ClientCollection,
  activeViewId: string | null = null,
): Promise<CachedDatabaseSlice> {
  // Bound cached slice row count so 100k-row scale tables never stall IndexedDB serialization
  const boundedCollection: ClientCollection =
    collection.rows.length > MAX_CACHED_ROWS_PER_DB_SLICE
      ? { ...collection, rows: collection.rows.slice(0, MAX_CACHED_ROWS_PER_DB_SLICE) }
      : collection;
  const record: CachedDatabaseSlice = {
    key: formatOfflineCompositeKey(workspaceId, collection.id),
    workspaceId,
    collectionId: collection.id,
    collection: boundedCollection,
    activeViewId,
    cachedAt: new Date().toISOString(),
  };
  const db = await openOfflineCacheDb();
  if (!db) return record;
  try {
    const tx = db.transaction(STORE_DB_SLICES, 'readwrite');
    const store = tx.objectStore(STORE_DB_SLICES);
    store.put(record);

    // Prune oldest slices beyond MAX_CACHED_DB_SLICES_PER_WORKSPACE for this workspace
    const existing = (await idbRequestToPromise(
      store.index('by_workspace').getAll(workspaceId),
    )) as CachedDatabaseSlice[];
    if (existing.length > MAX_CACHED_DB_SLICES_PER_WORKSPACE) {
      const sorted = existing
        .slice()
        .sort((a, b) => b.cachedAt.localeCompare(a.cachedAt));
      for (const stale of sorted.slice(MAX_CACHED_DB_SLICES_PER_WORKSPACE)) {
        store.delete(stale.key);
      }
    }
    await idbTxComplete(tx);
  } catch {
    // ignore quota errors
  }
  return record;
}

export async function loadDatabaseSlicesForWorkspace(
  workspaceId: string,
): Promise<CachedDatabaseSlice[]> {
  const db = await openOfflineCacheDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_DB_SLICES, 'readonly');
    const items = await idbRequestToPromise(
      tx.objectStore(STORE_DB_SLICES).index('by_workspace').getAll(workspaceId),
    );
    if (!Array.isArray(items)) return [];
    return (items as CachedDatabaseSlice[]).sort((a, b) =>
      b.cachedAt.localeCompare(a.cachedAt),
    );
  } catch {
    return [];
  }
}

export async function loadAllCachedDatabaseSlices(): Promise<CachedDatabaseSlice[]> {
  const db = await openOfflineCacheDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_DB_SLICES, 'readonly');
    const items = await idbRequestToPromise(tx.objectStore(STORE_DB_SLICES).getAll());
    if (!Array.isArray(items)) return [];
    return (items as CachedDatabaseSlice[]).sort((a, b) =>
      b.cachedAt.localeCompare(a.cachedAt),
    );
  } catch {
    return [];
  }
}
