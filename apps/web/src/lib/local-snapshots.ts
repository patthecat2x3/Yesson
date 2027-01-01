import type { PageSnapshotEntry } from '../types/page';

const SNAPSHOT_IDB_NAME = 'yesson-snapshots-v1';
const SNAPSHOT_STORE_NAME = 'snapshots';
const SNAPSHOT_IDB_VERSION = 1;
export const MAX_LOCAL_SNAPSHOTS_PER_PAGE = 200;

interface StoredSnapshotRecord {
  id: string;
  workspaceId: string;
  pageId: string;
  version: number;
  title: string;
  label: string | null;
  markdown: string;
  yjsUpdateBase64: string;
  createdAt: string;
  source: 'local' | 'server';
}

const memoryFallback = new Map<string, StoredSnapshotRecord[]>();

function fallbackKey(workspaceId: string, pageId: string): string {
  return `${workspaceId}::${pageId}`;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openSnapshotDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(SNAPSHOT_IDB_NAME, SNAPSHOT_IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE_NAME)) {
          const store = db.createObjectStore(SNAPSHOT_STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_workspace_page', ['workspaceId', 'pageId'], { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toEntry(rec: StoredSnapshotRecord): PageSnapshotEntry {
  return {
    id: rec.id,
    version: rec.version,
    title: rec.title,
    label: rec.label,
    markdown: rec.markdown,
    yjsUpdate: base64ToUint8(rec.yjsUpdateBase64),
    createdAt: rec.createdAt,
    source: rec.source,
  };
}

function sortSnapshotsDesc(list: PageSnapshotEntry[]): PageSnapshotEntry[] {
  return [...list].sort((a, b) => {
    const tDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (tDiff !== 0) return tDiff;
    return b.version - a.version;
  });
}

export async function loadLocalSnapshots(
  workspaceId: string,
  pageId: string,
): Promise<PageSnapshotEntry[]> {
  const db = await openSnapshotDb();
  if (!db) {
    const cached = memoryFallback.get(fallbackKey(workspaceId, pageId)) ?? [];
    return sortSnapshotsDesc(cached.map(toEntry));
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readonly');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      const index = store.index('by_workspace_page');
      const req = index.getAll(IDBKeyRange.only([workspaceId, pageId]));
      req.onsuccess = () => {
        const rows = (req.result as StoredSnapshotRecord[] | undefined) ?? [];
        resolve(sortSnapshotsDesc(rows.map(toEntry)));
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function saveLocalSnapshot(
  workspaceId: string,
  pageId: string,
  entry: PageSnapshotEntry,
): Promise<void> {
  const record: StoredSnapshotRecord = {
    id: entry.id,
    workspaceId,
    pageId,
    version: entry.version,
    title: entry.title,
    label: entry.label ?? null,
    markdown: entry.markdown,
    yjsUpdateBase64: uint8ToBase64(entry.yjsUpdate),
    createdAt: entry.createdAt,
    source: entry.source ?? 'local',
  };

  const db = await openSnapshotDb();
  if (!db) {
    const key = fallbackKey(workspaceId, pageId);
    const existing = memoryFallback.get(key) ?? [];
    const nextList = [record, ...existing.filter((r) => r.id !== record.id)].slice(
      0,
      MAX_LOCAL_SNAPSHOTS_PER_PAGE,
    );
    memoryFallback.set(key, nextList);
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      store.put(record);
      const index = store.index('by_workspace_page');
      const allReq = index.getAll(IDBKeyRange.only([workspaceId, pageId]));
      allReq.onsuccess = () => {
        const rows = (allReq.result as StoredSnapshotRecord[] | undefined) ?? [];
        if (rows.length > MAX_LOCAL_SNAPSHOTS_PER_PAGE) {
          const sorted = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          for (const stale of sorted.slice(MAX_LOCAL_SNAPSHOTS_PER_PAGE)) {
            store.delete(stale.id);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function deleteLocalSnapshotsForPage(
  workspaceId: string,
  pageId: string,
): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) {
    memoryFallback.delete(fallbackKey(workspaceId, pageId));
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      const index = store.index('by_workspace_page');
      const req = index.getAllKeys(IDBKeyRange.only([workspaceId, pageId]));
      req.onsuccess = () => {
        const keys = (req.result as IDBValidKey[] | undefined) ?? [];
        for (const k of keys) {
          store.delete(k);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
