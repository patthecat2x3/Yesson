import 'fake-indexeddb/auto';
import { createUuidV7 } from '@yesson/contracts';
import type { IndexeddbPersistence } from '@yesson/editor';
import { Y } from '@yesson/editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateCollectionRows } from '../features/databases/query-client';
import type { ClientCollection } from '../features/databases/types';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import { apiFetch, clearCachedCsrfTokens } from './api-fetch';
import { CSRF_HEADER_NAME } from './csrf';
import {
  loadNavTreeCache,
  mergeNavTreeSnapshots,
  resetOfflineCacheDbConnection,
  saveNavTreeCache,
} from './offline-cache';
import {
  IDB_WRITE_COALESCE_MS,
  IDB_WRITE_MAX_WAIT_MS,
  installCoalescedIdbWriter,
} from './offline-yjs';
import { setConfiguredServerOrigin } from './server-config';

function makePage(
  workspaceId: string,
  id: string,
  title: string,
  updatedAt: string,
): WorkspacePageRecord {
  return {
    id,
    workspaceId,
    title,
    icon: null,
    cover: null,
    parentId: null,
    sortOrder: 1000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    updatedAt,
  };
}

describe('P-M20A-05 (BUG-038 & BUG-041): Cross-tab merge, IDB maxWait, apiFetch CSRF & Formula relations', () => {
  beforeEach(() => {
    clearCachedCsrfTokens();
  });

  afterEach(async () => {
    vi.useRealTimers();
    setConfiguredServerOrigin(null);
    clearCachedCsrfTokens();
    await resetOfflineCacheDbConnection();
  });

  it('BUG-038: merges cross-tab nav_tree writes without clobbering sibling tab pages and respects tombstones', async () => {
    const wsId = createUuidV7();
    const basePage = makePage(wsId, 'p-base', 'Welcome', '2026-12-30T00:00:00.000Z');
    const tab1Page = makePage(wsId, 'p-tab-1', 'Created in Tab 1', '2026-12-30T00:01:00.000Z');
    const tab2Page = makePage(wsId, 'p-tab-2', 'Created in Tab 2', '2026-12-30T00:02:00.000Z');

    // Tab 1 creates p-tab-1
    const snap1 = await saveNavTreeCache({
      workspaceId: wsId,
      workspaces: [{ id: wsId, name: 'WS', icon: '✦' }],
      teamspaces: [],
      pages: [basePage, tab1Page],
    });
    expect(snap1.revision).toBeGreaterThanOrEqual(1);

    // Stale Tab 2 (which does not know about p-tab-1) creates p-tab-2
    const snap2 = await saveNavTreeCache({
      workspaceId: wsId,
      workspaces: [{ id: wsId, name: 'WS', icon: '✦' }],
      teamspaces: [],
      pages: [basePage, tab2Page],
    });
    expect(snap2.revision).toBe((snap1.revision ?? 0) + 1);

    const loaded = await loadNavTreeCache(wsId);
    const loadedIds = new Set((loaded?.pages ?? []).map((p) => p.id));
    expect(loadedIds.has('p-base')).toBe(true);
    expect(loadedIds.has('p-tab-1')).toBe(true);
    expect(loadedIds.has('p-tab-2')).toBe(true);

    // Explicit permanent delete tombstone removes p-tab-1 permanently
    const afterDelete = await saveNavTreeCache(
      {
        workspaceId: wsId,
        workspaces: [{ id: wsId, name: 'WS', icon: '✦' }],
        teamspaces: [],
        pages: [basePage, tab2Page],
      },
      { removedPageIds: ['p-tab-1'] },
    );
    expect(afterDelete.pages.some((p) => p.id === 'p-tab-1')).toBe(false);
    const mergedStale = mergeNavTreeSnapshots(afterDelete, snap1);
    expect(mergedStale.pages.some((p) => p.id === 'p-tab-1')).toBe(false);
  });

  it('BUG-038: flushes coalesced Yjs IDB updates within maxWait during continuous typing without 350ms pauses', () => {
    const storeUpdate = vi.fn();
    const fakePersistence = { _storeUpdate: storeUpdate } as unknown as IndexeddbPersistence;
    const ydoc = new Y.Doc();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const writer = installCoalescedIdbWriter(ydoc, fakePersistence);
    try {
      const text = ydoc.getText('content');
      const stepMs = 100;
      expect(stepMs).toBeLessThan(IDB_WRITE_COALESCE_MS);

      // Continuous edits every 100ms for 1,600ms (never pausing >= 350ms idle)
      for (let elapsed = 0; elapsed <= IDB_WRITE_MAX_WAIT_MS + 100; elapsed += stepMs) {
        text.insert(text.length, 'x');
        vi.advanceTimersByTime(stepMs);
      }

      // maxWait cap MUST have flushed coalesced updates at least once despite continuous typing
      expect(storeUpdate).toHaveBeenCalled();
    } finally {
      writer.teardown();
      vi.useRealTimers();
      ydoc.destroy();
    }

    // Also gracefully handles persistence objects without private _storeUpdate
    const noInternalDoc = new Y.Doc();
    const safeWriter = installCoalescedIdbWriter(noInternalDoc, {} as IndexeddbPersistence);
    expect(() => {
      noInternalDoc.getText('t').insert(0, 'safe');
      safeWriter.flush();
      safeWriter.teardown();
    }).not.toThrow();
    noInternalDoc.destroy();
  });

  it('BUG-038: apiFetch sends credentials:include and caches cross-origin CSRF tokens via /api/auth/csrf without leaking to third parties', async () => {
    setConfiguredServerOrigin('https://api.yesson.test');

    let csrfFetchCount = 0;
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, ...(init ? { init } : {}) });
      if (url === 'https://api.yesson.test/api/auth/csrf') {
        csrfFetchCount += 1;
        return new Response(JSON.stringify({ csrf_token: `tok-${csrfFetchCount}` }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            [CSRF_HEADER_NAME]: `tok-${csrfFetchCount}`,
          },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    // 1. First mutating call fetches CSRF token and sends credentials: 'include'
    await apiFetch(
      'https://api.yesson.test/api/pages/123',
      { method: 'POST', body: '{}' },
      mockFetch,
    );
    // 2. Second mutating call reuses cached CSRF token (no second /api/auth/csrf fetch)
    await apiFetch(
      'https://api.yesson.test/api/pages/456',
      { method: 'PATCH', body: '{}' },
      mockFetch,
    );

    expect(csrfFetchCount).toBe(1);
    const postCall = calls.find((c) => c.url.endsWith('/api/pages/123'));
    const patchCall = calls.find((c) => c.url.endsWith('/api/pages/456'));
    expect(postCall?.init?.credentials).toBe('include');
    expect(new Headers(postCall?.init?.headers).get(CSRF_HEADER_NAME)).toBe('tok-1');
    expect(new Headers(patchCall?.init?.headers).get(CSRF_HEADER_NAME)).toBe('tok-1');

    // 3. Third-party URL never gets credentials: 'include' or X-CSRF-Token
    await apiFetch(
      'https://external.example.com/webhook',
      { method: 'POST', body: '{}' },
      mockFetch,
    );
    const externalCall = calls.find((c) => c.url === 'https://external.example.com/webhook');
    expect(externalCall?.init?.credentials).toBeUndefined();
    expect(new Headers(externalCall?.init?.headers).get(CSRF_HEADER_NAME)).toBeNull();
  });

  it('BUG-041: hydrates relation properties as FormulaPage[] matching server formulas.ts', () => {
    const tasksCol: ClientCollection = {
      id: 'col-tasks',
      title: 'Tasks',
      description: '',
      icon: '✅',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'TASK',
      uniqueIdSeq: 2,
      properties: [
        {
          id: 't-title',
          name: 'Name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: 't-hours',
          name: 'Hours',
          type: 'number',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
      ],
      rows: [
        {
          id: 'task-1',
          collectionId: 'col-tasks',
          title: 'Design',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: { 't-hours': 6 },
          uniqueIdNumber: 1,
          createdBy: 'u1',
          updatedBy: 'u1',
          createdAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
        {
          id: 'task-2',
          collectionId: 'col-tasks',
          title: 'Implement',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: { 't-hours': 9 },
          uniqueIdNumber: 2,
          createdBy: 'u1',
          updatedBy: 'u1',
          createdAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
      ],
      views: [],
      templates: [],
      defaultTemplateId: null,
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const projectsCol: ClientCollection = {
      id: 'col-projects',
      title: 'Projects',
      description: '',
      icon: '📁',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'PROJ',
      uniqueIdSeq: 1,
      properties: [
        {
          id: 'p-title',
          name: 'Name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: 'p-tasks',
          name: 'Tasks',
          type: 'relation',
          config: { target_collection_id: 'col-tasks', relation_type: 'single_property' },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-total-hours',
          name: 'Total Hours',
          type: 'formula',
          config: { expression: 'prop("Tasks").map(current.prop("Hours")).sum()' },
          isPrimary: false,
          isVisible: true,
        },
      ],
      rows: [
        {
          id: 'proj-1',
          collectionId: 'col-projects',
          title: 'Alpha',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: { 'p-tasks': ['task-1', 'task-2'] },
          uniqueIdNumber: 1,
          createdBy: 'u1',
          updatedBy: 'u1',
          createdAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
      ],
      views: [],
      templates: [],
      defaultTemplateId: null,
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const evaluated = evaluateCollectionRows(projectsCol, {
      'col-tasks': tasksCol,
      'col-projects': projectsCol,
    });
    expect(evaluated[0]?.computed['p-total-hours']).toBe(15);
  });
});
