// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { createUuidV7 } from '@yesson/contracts';
import { Awareness, Y } from '@yesson/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_CACHE_DB_NAME, resetOfflineCacheDbConnection } from './offline-cache';
import { formatOfflineYjsDbName, OfflineYjsManager } from './offline-yjs';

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

describe('P-M20A-06 (PERF-004): Bounded OfflineYjsManager global listeners, detach persistence & Awareness cleanup', () => {
  it('registers exactly 3 manager-level global listeners regardless of attaching 25 pages and releases all 3 on detach/destroy', async () => {
    const winAdd = vi.spyOn(window, 'addEventListener');
    const winRemove = vi.spyOn(window, 'removeEventListener');
    const docAdd = vi.spyOn(document, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');

    const wsId = createUuidV7();
    const manager = new OfflineYjsManager();
    const docs: Array<{ pageId: string; ydoc: Y.Doc }> = [];

    try {
      for (let i = 0; i < 25; i += 1) {
        const pageId = createUuidV7();
        const ydoc = new Y.Doc();
        docs.push({ pageId, ydoc });
        manager.attach(wsId, pageId, ydoc);
      }

      expect(manager.attachedCount).toBe(25);

      const pagehideAdds = winAdd.mock.calls.filter(([evt]) => evt === 'pagehide').length;
      const beforeUnloadAdds = winAdd.mock.calls.filter(([evt]) => evt === 'beforeunload').length;
      const visAdds = docAdd.mock.calls.filter(([evt]) => evt === 'visibilitychange').length;
      expect(pagehideAdds).toBe(1);
      expect(beforeUnloadAdds).toBe(1);
      expect(visAdds).toBe(1);

      // Detach all 25 pages one by one -> global listeners stay registered until the last page detaches, then all 3 are removed
      for (const { pageId, ydoc } of docs) {
        await manager.detach(wsId, pageId);
        ydoc.destroy();
      }
      expect(manager.attachedCount).toBe(0);

      const pagehideRemoves = winRemove.mock.calls.filter(([evt]) => evt === 'pagehide').length;
      const beforeUnloadRemoves = winRemove.mock.calls.filter(
        ([evt]) => evt === 'beforeunload',
      ).length;
      const visRemoves = docRemove.mock.calls.filter(([evt]) => evt === 'visibilitychange').length;
      expect(pagehideRemoves).toBe(1);
      expect(beforeUnloadRemoves).toBe(1);
      expect(visRemoves).toBe(1);
    } finally {
      await manager.destroyAll();
      for (const { pageId, ydoc } of docs) {
        ydoc.destroy();
        await deleteIdb(formatOfflineYjsDbName(wsId, pageId));
      }
      winAdd.mockRestore();
      winRemove.mockRestore();
      docAdd.mockRestore();
      docRemove.mockRestore();
    }
  });

  it('flushes coalesced updates on detach() so LRU-evicted pages rehydrate intact from IndexedDB', async () => {
    const wsId = createUuidV7();
    const pageId = createUuidV7();
    const dbName = formatOfflineYjsDbName(wsId, pageId);
    const manager = new OfflineYjsManager();

    const doc1 = new Y.Doc();
    try {
      await manager.ensureSynced(wsId, pageId, doc1);
      const frag = doc1.getXmlFragment('prosemirror');
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText('Saved before LRU eviction')]);
      frag.insert(0, [p]);

      // Immediately detach (before 350ms coalesce idle window expires)
      await manager.detach(wsId, pageId);
      doc1.destroy();

      // Re-open fresh Y.Doc after eviction
      const doc2 = new Y.Doc();
      try {
        await manager.ensureSynced(wsId, pageId, doc2);
        expect(doc2.getXmlFragment('prosemirror').toString()).toContain(
          'Saved before LRU eviction',
        );
      } finally {
        await manager.detach(wsId, pageId);
        doc2.destroy();
      }
    } finally {
      await manager.destroyAll();
      await deleteIdb(dbName);
    }
  });

  it('Awareness.destroy() clears its internal check interval so destroyed page awareness never leaks timers', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const ydoc = new Y.Doc();
    const awareness = new Awareness(ydoc);
    try {
      awareness.setLocalStateField('user', { id: 'u1', name: 'Tester', color: '#2383E2' });
      awareness.destroy();
      expect(clearSpy).toHaveBeenCalled();
    } finally {
      ydoc.destroy();
      clearSpy.mockRestore();
    }
  });
});
