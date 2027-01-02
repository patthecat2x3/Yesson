import 'fake-indexeddb/auto';
import { createUuidV7 } from '@yesson/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord, WorkspaceRecord } from '../types/workspace';
import { type NavTreeMerge, NavTreeSyncTracker } from './nav-tree-sync';
import {
  type CachedNavTreeSnapshot,
  loadNavTreeCache,
  resetOfflineCacheDbConnection,
  saveNavTreeCache,
} from './offline-cache';

const T0 = '2027-01-02T00:00:00.000Z';
const T1 = '2027-01-02T00:00:01.000Z';
const T2 = '2027-01-02T00:00:02.000Z';

function makePage(id: string, patch: Partial<WorkspacePageRecord> = {}): WorkspacePageRecord {
  return {
    id,
    title: id,
    icon: null,
    cover: null,
    parentId: null,
    sortOrder: 1000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    updatedAt: T0,
    ...patch,
  };
}

/** The part of a browser tab that owns navigation tree state, without React timing. */
class Tab {
  workspaces: WorkspaceRecord[];
  teamspaces: TeamspaceRecord[] = [];
  pages: WorkspacePageRecord[];
  readonly sync: NavTreeSyncTracker;

  constructor(
    readonly workspaceId: string,
    pages: WorkspacePageRecord[],
  ) {
    this.workspaces = [{ id: workspaceId, name: 'WS', icon: 'W' }];
    this.pages = pages;
    this.sync = new NavTreeSyncTracker(workspaceId, this);
  }

  apply(merge: NavTreeMerge | null): void {
    if (!merge) return;
    this.workspaces = merge.workspaces(this.workspaces);
    this.teamspaces = merge.teamspaces(this.teamspaces);
    this.pages = merge.pages(this.pages);
  }

  edit(id: string, patch: Partial<WorkspacePageRecord>): void {
    this.pages = this.pages.map((p) => (p.id === id ? { ...p, ...patch } : p));
  }

  page(id: string): WorkspacePageRecord | undefined {
    return this.pages.find((p) => p.id === id);
  }

  get needsSave(): boolean {
    return this.sync.needsSave(this.sync.getChangedIds(this));
  }

  async save(): Promise<CachedNavTreeSnapshot> {
    const { workspaceId, workspaces, teamspaces, pages } = this;
    const state = { workspaces, teamspaces, pages };
    const changedIds = this.sync.getChangedIds(state);
    const saved = await saveNavTreeCache({ workspaceId, ...state }, { changedIds });
    this.apply(this.sync.acknowledgeSave(state, changedIds, saved));
    return structuredClone(saved);
  }
}

describe('BUG-038: navigation tree sync between tabs', () => {
  afterEach(async () => {
    await resetOfflineCacheDbConnection();
  });

  async function openTwoTabs(): Promise<[Tab, Tab]> {
    const wsId = createUuidV7();
    const a = new Tab(wsId, [makePage('p-1'), makePage('p-2')]);
    const first = await a.save();
    const b = new Tab(wsId, [makePage('p-1'), makePage('p-2')]);
    b.apply(b.sync.hydrate(first));
    expect([a.needsSave, b.needsSave]).toEqual([false, false]);
    return [a, b];
  }

  it('keeps an unsaved edit, and its save, when a sibling snapshot arrives', async () => {
    const [a, b] = await openTwoTabs();
    a.pages = [...a.pages, makePage('p-a', { title: 'From A', updatedAt: T1 })];
    a.edit('p-2', { deletedAt: T1 });
    b.edit('p-1', { title: 'From B', updatedAt: T1 });

    a.apply(a.sync.receive(await b.save()));
    expect(a.page('p-1')?.title).toBe('From B');
    expect(a.page('p-a')?.title).toBe('From A');
    expect(a.page('p-2')?.deletedAt).toBe(T1);
    expect(a.needsSave).toBe(true);

    b.apply(b.sync.receive(await a.save()));
    expect(b.pages).toEqual(a.pages);
    // Both tabs are in sync, so neither answers the other again
    expect([a.needsSave, b.needsSave]).toEqual([false, false]);
  });

  it('does not undo a sibling edit it has not received yet when it saves', async () => {
    const [a, b] = await openTwoTabs();
    // Moving a page leaves updatedAt alone, so timestamps cannot order the two versions
    a.edit('p-2', { parentId: 'p-1' });
    await a.save();
    b.edit('p-1', { title: 'From B', updatedAt: T1 });
    await b.save();

    const stored = await loadNavTreeCache(a.workspaceId);
    expect(stored?.pages.find((p) => p.id === 'p-2')?.parentId).toBe('p-1');
    // The save also brings the missed edit into this tab
    expect(b.page('p-2')?.parentId).toBe('p-1');
    expect(b.needsSave).toBe(false);
  });

  it('keeps pages created or received while the stored tree is still loading', async () => {
    const [a] = await openTwoTabs();
    const placeholders = [makePage('p-1', { updatedAt: T2 }), makePage('p-demo')];
    const c = new Tab(a.workspaceId, placeholders);
    const options = { disposable: new Set<object>([...placeholders, ...c.workspaces]) };
    const read = (await loadNavTreeCache(a.workspaceId))!;

    c.pages = [...c.pages, makePage('p-c', { title: 'Early', updatedAt: T1 })];
    a.edit('p-1', { title: 'Renamed', updatedAt: T1 });
    c.apply(c.sync.receive(await a.save(), options));
    c.apply(c.sync.hydrate(read, options));

    expect(c.page('p-1')?.title).toBe('Renamed');
    expect(c.page('p-c')?.title).toBe('Early');
    expect(c.page('p-demo')).toBeUndefined();
    expect(c.needsSave).toBe(true);
  });

  it('does not bring back a page that was permanently deleted', async () => {
    const [a, b] = await openTwoTabs();
    b.edit('p-1', { title: 'From B', updatedAt: T1 });
    const beforeDelete = await b.save();

    a.pages = a.pages.filter((p) => p.id !== 'p-2');
    a.apply(a.sync.receive(beforeDelete));
    expect(a.page('p-2')).toBeUndefined();

    const deleted = await saveNavTreeCache(
      { workspaceId: a.workspaceId, workspaces: a.workspaces, teamspaces: [], pages: a.pages },
      { removedPageIds: ['p-2'] },
    );
    b.apply(b.sync.receive(deleted));
    expect(b.page('p-2')).toBeUndefined();
  });
});
