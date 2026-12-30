import { IndexeddbPersistence, Y } from '@yesson/editor';
import { recordVisitedPage } from './offline-cache';

export const IDB_WRITE_COALESCE_MS = 350;
export const IDB_WRITE_MAX_WAIT_MS = 1500;
const YJS_BROADCAST_CHANNEL = 'yesson:yjs-sync';
export const YJS_BROADCAST_ORIGIN = Symbol('yesson-yjs-broadcast');

interface YjsBroadcastMessage {
  type: 'yjs_update';
  senderId: string;
  dbName: string;
  update: Uint8Array;
}

type PersistenceWithInternalStore = IndexeddbPersistence & {
  _storeUpdate?: (update: Uint8Array, origin: unknown) => void;
};

function getSafePersistenceStoreUpdate(
  persistence: IndexeddbPersistence,
): ((update: Uint8Array, origin: unknown) => void) | null {
  const candidate = (persistence as PersistenceWithInternalStore)._storeUpdate;
  return typeof candidate === 'function' ? candidate : null;
}

export function installCoalescedIdbWriter(
  ydoc: Y.Doc,
  persistence: IndexeddbPersistence,
  options?: { registerGlobalListeners?: boolean },
): { flush: () => void; teardown: () => void } {
  const registerGlobalListeners = options?.registerGlobalListeners ?? true;
  const rawStoreUpdate = getSafePersistenceStoreUpdate(persistence);
  if (!rawStoreUpdate) {
    // Graceful fallback: leave y-indexeddb's default listener untouched if internal API changes.
    return { flush: () => {}, teardown: () => {} };
  }

  ydoc.off('update', rawStoreUpdate);

  let pending: Uint8Array[] = [];
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let tornDown = false;

  const flush = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (maxWaitTimer !== null) {
      clearTimeout(maxWaitTimer);
      maxWaitTimer = null;
    }
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    const merged = batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch);
    rawStoreUpdate.call(persistence, merged, 'yesson-coalesced-idb');
  };

  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (tornDown || origin === persistence) return;
    pending.push(update);
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(flush, IDB_WRITE_COALESCE_MS);
    if (maxWaitTimer === null) {
      maxWaitTimer = setTimeout(flush, IDB_WRITE_MAX_WAIT_MS);
    }
  };

  const onVisibilityOrHide = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') {
      flush();
    }
  };

  ydoc.on('update', onUpdate);
  if (registerGlobalListeners) {
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flush);
      window.addEventListener('beforeunload', flush);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityOrHide);
    }
  }

  const teardown = () => {
    if (tornDown) return;
    flush();
    tornDown = true;
    ydoc.off('update', onUpdate);
    if (registerGlobalListeners) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', flush);
        window.removeEventListener('beforeunload', flush);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityOrHide);
      }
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
  _flushWriter?: (() => void) | undefined;
  /** @internal */
  _teardownWriter?: (() => void) | undefined;
  /** @internal */
  _teardownBroadcast?: (() => void) | undefined;
}

/**
 * Manages `y-indexeddb` bindings for visited and pinned-offline page `Y.Doc`s.
 *
 * - Workspace-scoped IndexedDB naming (`yesson-yjs:<workspaceId>:<pageId>`) per `R2`.
 * - Idempotent attachment per `(workspaceId, pageId, ydoc)`.
 * - Coalesces rapid typing updates via `Y.mergeUpdates` (350ms idle, 1,500ms `maxWait` cap,
 *   plus a SINGLE shared manager-level `pagehide`/`beforeunload`/`visibilitychange` registration
 *   — 3 listeners total regardless of visited pages, PERF-004) to preserve 60 FPS on 5,000+ block pages.
 * - Replicates local Yjs updates across sibling browser tabs via `BroadcastChannel`.
 * - Gracefully degrades to a resolved no-op when IndexedDB is unavailable.
 */
export class OfflineYjsManager {
  private readonly entries = new Map<string, AttachedOfflineYDoc>();
  private readonly senderId = `yjs-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
  private broadcastChannel: BroadcastChannel | null = null;
  private globalListenersRegistered = false;

  private readonly handleFlushAll = (): void => {
    for (const entry of this.entries.values()) {
      entry._flushWriter?.();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') {
      this.handleFlushAll();
    }
  };

  private ensureGlobalFlushListeners(): void {
    if (this.globalListenersRegistered) return;
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handleFlushAll);
      window.addEventListener('beforeunload', this.handleFlushAll);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.globalListenersRegistered = true;
  }

  private maybeReleaseGlobalFlushListeners(): void {
    if (!this.globalListenersRegistered || this.entries.size > 0) return;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handleFlushAll);
      window.removeEventListener('beforeunload', this.handleFlushAll);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.globalListenersRegistered = false;
  }

  get attachedCount(): number {
    return this.entries.size;
  }

  private ensureBroadcastChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (this.broadcastChannel) return this.broadcastChannel;
    try {
      const channel = new BroadcastChannel(YJS_BROADCAST_CHANNEL);
      channel.addEventListener('message', this.handleBroadcastMessage);
      this.broadcastChannel = channel;
      return channel;
    } catch {
      return null;
    }
  }

  private readonly handleBroadcastMessage = (event: MessageEvent<unknown>): void => {
    const msg = event.data as Partial<YjsBroadcastMessage> | null;
    if (!msg || msg.type !== 'yjs_update') return;
    if (msg.senderId === this.senderId || typeof msg.dbName !== 'string') return;
    const entry = this.entries.get(msg.dbName);
    if (!entry || !msg.update) return;
    const bytes = msg.update instanceof Uint8Array ? msg.update : new Uint8Array(msg.update);
    if (bytes.byteLength === 0) return;
    try {
      Y.applyUpdate(entry.ydoc, bytes, YJS_BROADCAST_ORIGIN);
    } catch {
      // Ignore malformed cross-tab update payloads
    }
  };

  private bindDocBroadcast(dbName: string, ydoc: Y.Doc): () => void {
    const channel = this.ensureBroadcastChannel();
    if (!channel) return () => {};
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === YJS_BROADCAST_ORIGIN || isIndexedDbOrigin(origin)) return;
      try {
        const msg: YjsBroadcastMessage = {
          type: 'yjs_update',
          senderId: this.senderId,
          dbName,
          update,
        };
        this.broadcastChannel?.postMessage(msg);
      } catch {
        // Ignore broadcast errors on closed channels
      }
    };
    ydoc.on('update', onUpdate);
    return () => {
      ydoc.off('update', onUpdate);
    };
  }

  attach(workspaceId: string, pageId: string, ydoc: Y.Doc): AttachedOfflineYDoc {
    const dbName = formatOfflineYjsDbName(workspaceId, pageId);
    const existing = this.entries.get(dbName);
    if (existing && existing.ydoc === ydoc) {
      return existing;
    }
    if (existing) {
      existing._teardownBroadcast?.();
      existing._teardownWriter?.();
      void existing.persistence?.destroy().catch(() => {});
      this.entries.delete(dbName);
    }

    const teardownBroadcast = this.bindDocBroadcast(dbName, ydoc);

    if (typeof indexedDB === 'undefined' || indexedDB === null) {
      const fallback: AttachedOfflineYDoc = {
        dbName,
        workspaceId,
        pageId,
        ydoc,
        persistence: null,
        synced: true,
        whenSynced: Promise.resolve(),
        _teardownBroadcast: teardownBroadcast,
      };
      this.entries.set(dbName, fallback);
      return fallback;
    }

    const persistence = new IndexeddbPersistence(dbName, ydoc);
    const writer = installCoalescedIdbWriter(ydoc, persistence, {
      registerGlobalListeners: false,
    });
    this.ensureGlobalFlushListeners();
    const entry: AttachedOfflineYDoc = {
      dbName,
      workspaceId,
      pageId,
      ydoc,
      persistence,
      synced: persistence.synced,
      _flushWriter: writer.flush,
      _teardownWriter: writer.teardown,
      _teardownBroadcast: teardownBroadcast,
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
    existing._teardownBroadcast?.();
    existing._teardownWriter?.();
    this.maybeReleaseGlobalFlushListeners();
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
    existing?._teardownBroadcast?.();
    existing?._teardownWriter?.();
    this.maybeReleaseGlobalFlushListeners();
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
      _teardownBroadcast: this.bindDocBroadcast(dbName, nextYdoc),
    };
    this.entries.set(dbName, placeholder);

    if (typeof indexedDB === 'undefined' || indexedDB === null) {
      previous?._teardownBroadcast?.();
      previous?._teardownWriter?.();
      return placeholder;
    }

    placeholder.whenSynced = (async () => {
      previous?._teardownBroadcast?.();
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
      const writer = installCoalescedIdbWriter(nextYdoc, persistence, {
        registerGlobalListeners: false,
      });
      this.ensureGlobalFlushListeners();
      placeholder.persistence = persistence;
      placeholder._flushWriter = writer.flush;
      placeholder._teardownWriter = writer.teardown;
      await persistence.whenSynced.catch(() => {});
      writer.flush();
    })();

    return placeholder;
  }

  async destroyAll(): Promise<void> {
    const all = Array.from(this.entries.values());
    this.entries.clear();
    this.maybeReleaseGlobalFlushListeners();
    if (this.broadcastChannel) {
      this.broadcastChannel.removeEventListener('message', this.handleBroadcastMessage);
      try {
        this.broadcastChannel.close();
      } catch {
        // ignore close errors
      }
      this.broadcastChannel = null;
    }
    await Promise.all(
      all.map((entry) => {
        entry._teardownBroadcast?.();
        entry._teardownWriter?.();
        return entry.persistence?.destroy().catch(() => {}) ?? Promise.resolve();
      }),
    );
  }
}

export function isIndexedDbOrigin(origin: unknown): boolean {
  return origin instanceof IndexeddbPersistence;
}

export function isBroadcastOrigin(origin: unknown): boolean {
  return origin === YJS_BROADCAST_ORIGIN;
}
