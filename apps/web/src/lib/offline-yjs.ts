import { IndexeddbPersistence, Y } from '@yesson/editor';
import { recordVisitedPage } from './offline-cache';

const IDB_WRITE_COALESCE_MS = 350;

function installCoalescedIdbWriter(
  ydoc: Y.Doc,
  persistence: IndexeddbPersistence,
): { flush: () => void; teardown: () => void } {
  const rawStoreUpdate = persistence._storeUpdate;
  if (typeof rawStoreUpdate !== 'function') {
    return { flush: () => {}, teardown: () => {} };
  }

  ydoc.off('update', rawStoreUpdate);

  let pending: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tornDown = false;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    const merged = batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch);
    rawStoreUpdate(merged, 'yesson-coalesced-idb');
  };

  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (tornDown || origin === persistence) return;
    pending.push(update);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, IDB_WRITE_COALESCE_MS);
  };

  const onVisibilityOrHide = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') {
      flush();
    }
  };

  ydoc.on('update', onUpdate);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrHide);
  }

  const teardown = () => {
    if (tornDown) return;
    flush();
    tornDown = true;
    ydoc.off('update', onUpdate);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrHide);
    }
  };

  return { flush, teardown };
}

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
  /** @internal */
  _teardownWriter?: (() => void) | undefined;
}

/**
 * Manages `y-indexeddb` bindings for visited and pinned-offline page `Y.Doc`s.
 *
 * - Workspace-scoped IndexedDB naming (`yesson-yjs:<workspaceId>:<pageId>`) per `R2`.
 * - Idempotent attachment per `(workspaceId, pageId, ydoc)`.
 * - Coalesces rapid typing updates via `Y.mergeUpdates` (150ms idle + immediate flush on
 *   `pagehide`/`visibilitychange`/`detach`) to preserve 60 FPS on 5,000+ block pages.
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
      existing._teardownWriter?.();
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
    const writer = installCoalescedIdbWriter(ydoc, persistence);
    const entry: AttachedOfflineYDoc = {
      dbName,
      workspaceId,
      pageId,
      ydoc,
      persistence,
      synced: persistence.synced,
      _teardownWriter: writer.teardown,
      whenSynced: persistence.whenSynced
        .then(async () => {
          entry.synced = true;
          await recordVisitedPage(workspaceId, pageId);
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

  async ensureSynced(
    workspaceId: string,
    pageId: string,
    ydoc: Y.Doc,
  ): Promise<AttachedOfflineYDoc> {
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
    existing._teardownWriter?.();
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
    existing?._teardownWriter?.();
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
      previous?._teardownWriter?.();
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
      const writer = installCoalescedIdbWriter(nextYdoc, persistence);
      placeholder.persistence = persistence;
      placeholder._teardownWriter = writer.teardown;
      await persistence.whenSynced.catch(() => {});
      writer.flush();
    })();

    return placeholder;
  }

  async destroyAll(): Promise<void> {
    const all = Array.from(this.entries.values());
    this.entries.clear();
    await Promise.all(
      all.map((entry) => {
        entry._teardownWriter?.();
        return entry.persistence?.destroy().catch(() => {}) ?? Promise.resolve();
      }),
    );
  }
}

export function isIndexedDbOrigin(origin: unknown): boolean {
  return origin instanceof IndexeddbPersistence;
}
