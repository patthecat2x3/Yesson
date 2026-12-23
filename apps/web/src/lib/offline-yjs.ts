import { IndexeddbPersistence, type Y } from '@yesson/editor';
import { recordVisitedPage } from './offline-cache';

export function formatOfflineYjsDbName(workspaceId: string, pageId: string): string {
  return `yesson-yjs:${workspaceId}:${pageId}`;
}

export interface AttachedOfflineYDoc {
  dbName: string;
  workspaceId: string;
  pageId: string;
  ydoc: Y.Doc;
  persistence: IndexeddbPersistence | null;
  synced: boolean;
  whenSynced: Promise<void>;
}

/**
 * Manages `y-indexeddb` bindings for visited and pinned-offline page `Y.Doc`s.
 *
 * - Workspace-scoped IndexedDB naming (`yesson-yjs:<workspaceId>:<pageId>`) per `R2`.
 * - Idempotent attachment per `(workspaceId, pageId, ydoc)`.
 * - Gracefully degrades to a resolved no-op when IndexedDB is unavailable.
 */
export class OfflineYjsManager {
  private readonly entries = new Map<string, AttachedOfflineYDoc>();

  attach(workspaceId: string, pageId: string, ydoc: Y.Doc): AttachedOfflineYDoc {
    const dbName = formatOfflineYjsDbName(workspaceId, pageId);
    const existing = this.entries.get(dbName);
    if (existing && existing.ydoc === ydoc) {
      return existing;
    }
    if (existing) {
      void existing.persistence?.destroy().catch(() => {});
      this.entries.delete(dbName);
    }

    if (typeof indexedDB === 'undefined' || indexedDB === null) {
      const fallback: AttachedOfflineYDoc = {
        dbName,
        workspaceId,
        pageId,
        ydoc,
        persistence: null,
        synced: true,
        whenSynced: Promise.resolve(),
      };
      this.entries.set(dbName, fallback);
      return fallback;
    }

    const persistence = new IndexeddbPersistence(dbName, ydoc);
    const entry: AttachedOfflineYDoc = {
      dbName,
      workspaceId,
      pageId,
      ydoc,
      persistence,
      synced: persistence.synced,
      whenSynced: persistence.whenSynced
        .then(() => {
          entry.synced = true;
          void recordVisitedPage(workspaceId, pageId);
        })
        .catch(() => {
          entry.synced = true;
        }),
    };

    this.entries.set(dbName, entry);
    return entry;
  }

  get(workspaceId: string, pageId: string): AttachedOfflineYDoc | null {
    return this.entries.get(formatOfflineYjsDbName(workspaceId, pageId)) ?? null;
  }

  async ensureSynced(workspaceId: string, pageId: string, ydoc: Y.Doc): Promise<AttachedOfflineYDoc> {
    const entry = this.attach(workspaceId, pageId, ydoc);
    await entry.whenSynced;
    return entry;
  }

  /**
   * Explicitly persists a page (and optionally its entire descendant subtree)
   * into `y-indexeddb` so every page in the subtree is ready for offline editing.
   */
  async persistPageSubtree(
    workspaceId: string,
    pageIds: readonly string[],
    getYDoc: (pageId: string) => Y.Doc,
  ): Promise<string[]> {
    const persisted: string[] = [];
    for (const pageId of pageIds) {
      const ydoc = getYDoc(pageId);
      await this.ensureSynced(workspaceId, pageId, ydoc);
      persisted.push(pageId);
    }
    return persisted;
  }

  async detach(workspaceId: string, pageId: string): Promise<void> {
    const dbName = formatOfflineYjsDbName(workspaceId, pageId);
    const existing = this.entries.get(dbName);
    if (!existing) return;
    this.entries.delete(dbName);
    if (existing.persistence) {
      await existing.persistence.destroy().catch(() => {});
    }
  }

  /**
   * Permanently removes a page's IndexedDB Yjs store (used on permanent delete).
   */
  async clearAndDetach(workspaceId: string, pageId: string): Promise<void> {
    const dbName = formatOfflineYjsDbName(workspaceId, pageId);
    const existing = this.entries.get(dbName);
    this.entries.delete(dbName);
    if (existing?.persistence) {
      await existing.persistence.clearData().catch(() => {});
    } else if (typeof indexedDB !== 'undefined' && indexedDB !== null) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(dbName);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  }

  /**
   * Atomically replaces the persisted `Y.Doc` for a page (e.g. Page History snapshot
   * restore) so stale IndexedDB updates are cleared instead of merging back into
   * the restored document.
   */
  replaceDoc(workspaceId: string, pageId: string, nextYdoc: Y.Doc): AttachedOfflineYDoc {
    const dbName = formatOfflineYjsDbName(workspaceId, pageId);
    const previous = this.entries.get(dbName);

    const placeholder: AttachedOfflineYDoc = {
      dbName,
      workspaceId,
      pageId,
      ydoc: nextYdoc,
      persistence: null,
      synced: true,
      whenSynced: Promise.resolve(),
    };
    this.entries.set(dbName, placeholder);

    if (typeof indexedDB === 'undefined' || indexedDB === null) {
      return placeholder;
    }

    placeholder.whenSynced = (async () => {
      if (previous?.persistence) {
        await previous.persistence.clearData().catch(() => {});
      } else {
        await new Promise<void>((resolve) => {
          const req = indexedDB.deleteDatabase(dbName);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        });
      }
      // If another restore/detach superseded this doc while clearing, abort cleanly
      if (this.entries.get(dbName)?.ydoc !== nextYdoc) return;
      const persistence = new IndexeddbPersistence(dbName, nextYdoc);
      placeholder.persistence = persistence;
      await persistence.whenSynced.catch(() => {});
    })();

    return placeholder;
  }

  async destroyAll(): Promise<void> {
    const all = Array.from(this.entries.values());
    this.entries.clear();
    await Promise.all(
      all.map((entry) => entry.persistence?.destroy().catch(() => {}) ?? Promise.resolve()),
    );
  }
}

export function isIndexedDbOrigin(origin: unknown): boolean {
  return origin instanceof IndexeddbPersistence;
}
