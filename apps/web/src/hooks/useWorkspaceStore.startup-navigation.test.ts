// @vitest-environment happy-dom
import { createUuidV7 } from '@yesson/contracts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { DatabaseStoreProvider } from '../features/databases/store';
import * as offlineCache from '../lib/offline-cache';
import {
  LOCAL_INITIAL_PAGES,
  WorkspaceDataAdapter,
  writeStoredActiveWorkspaceId,
} from '../lib/workspace-adapter';
import type { WorkspacePageRecord } from '../types/page';
import type { NavLocation } from '../types/workspace';
import { useNavigationHistory } from './useNavigationHistory';
import { computeInitialWorkspaceBootstrap, useWorkspaceStore } from './useWorkspaceStore';

const WS = createUuidV7();
const FIRST = createUuidV7();
const SECOND = createUuidV7();
const TRASHED = createUuidV7();
const MISSING = createUuidV7();
const NOW = '2027-01-02T00:00:00.000Z';

const page = (id: string, deletedAt: string | null = null): WorkspacePageRecord => ({
  ...LOCAL_INITIAL_PAGES[0]!,
  id,
  workspaceId: WS,
  parentId: null,
  deletedAt,
});
const pages = [page(FIRST), page(SECOND), page(TRASHED, NOW)];
const workspaces = [{ id: WS, name: 'Acme', icon: 'A' }];

let root: Root;
let nav: ReturnType<typeof useNavigationHistory>;
let store: ReturnType<typeof useWorkspaceStore>;
let answer: () => void;

interface HarnessProps {
  initial: ReturnType<typeof computeInitialWorkspaceBootstrap>;
  authReady?: boolean;
}

function Harness({ initial, authReady = true }: HarnessProps) {
  nav = useNavigationHistory(initial.defaultPageId);
  store = useWorkspaceStore({
    initialBootstrap: initial,
    isOnline: true,
    authReady,
    location: nav.current,
    currentUserId: 'local-user',
    currentUserName: 'Olivia',
    onNavigate: nav.navigate,
    pushToast: () => {},
  });
  return null;
}

const render = (props: HarnessProps) =>
  act(async () => {
    root.render(createElement(DatabaseStoreProvider, null, createElement(Harness, props)));
  });

/** Opens the app at `url`; the workspace arrives only when `finishLoading` is called. */
async function open(url: string) {
  window.history.replaceState(null, '', url);
  await render({ initial: computeInitialWorkspaceBootstrap() });
}

async function finishLoading() {
  await act(async () => {
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const go = (patch: Partial<NavLocation>) => act(async () => nav.navigate(patch));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 503 })),
  );
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(['server', 'cached copy'] as const)('startup navigation (%s)', (source) => {
  beforeEach(() => {
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    if (source === 'server') {
      const adapter = new WorkspaceDataAdapter('server-api', null);
      vi.spyOn(WorkspaceDataAdapter, 'create').mockResolvedValue(adapter);
      vi.spyOn(adapter, 'bootstrapWorkspace').mockImplementation(async ({ urlPageId } = {}) => {
        await gate;
        return {
          mode: 'server-api',
          actorId: null,
          workspaces,
          activeWorkspaceId: WS,
          teamspaces: [],
          pages,
          collections: [],
          publishedPages: {},
          initialPageId: urlPageId === SECOND ? SECOND : FIRST,
        };
      });
    } else {
      writeStoredActiveWorkspaceId(WS);
      vi.spyOn(WorkspaceDataAdapter, 'create').mockResolvedValue(
        new WorkspaceDataAdapter('local-offline', null),
      );
      vi.spyOn(offlineCache, 'loadNavTreeCache').mockImplementation(async (workspaceId) => {
        await gate;
        return workspaceId === WS
          ? { workspaceId: WS, workspaces, teamspaces: [], pages, cachedAt: NOW }
          : null;
      });
    }
  });

  it('counts as loaded only once the workspace has arrived (BUG-053)', async () => {
    await open('/');
    expect(store.serverHydrated).toBe(false);
    await finishLoading();
    expect(store.serverHydrated).toBe(true);
    expect(store.pages.map((p) => p.id)).toEqual(pages.map((p) => p.id));
  });

  it('opens the initial page when nothing else was chosen', async () => {
    await open('/');
    await finishLoading();
    expect(nav.current).toEqual({
      view: 'page',
      pageId: FIRST,
      peekPageId: null,
      peekMode: 'full',
    });
    expect(nav.canGoBack).toBe(false);
  });

  it.each(['inbox', 'home', 'graph'] as const)('keeps %s from the URL', async (view) => {
    await open(view === 'graph' ? '/graph' : `/?v=${view}`);
    await finishLoading();
    expect(nav.current).toMatchObject({ view, pageId: FIRST });
    expect(window.location.pathname + window.location.search).toContain(view);
  });

  it.each(['inbox', 'home', 'graph'] as const)('keeps %s opened while loading', async (view) => {
    await open('/');
    await go({ view });
    await finishLoading();
    expect(nav.current).toMatchObject({ view, pageId: FIRST });
  });

  it('keeps a page chosen in the URL', async () => {
    await open(`/?p=${SECOND}`);
    await finishLoading();
    expect(nav.current).toMatchObject({ view: 'page', pageId: SECOND });
  });

  it('keeps a page opened while loading over the one in the URL', async () => {
    await open(`/?p=${SECOND}`);
    await go({ view: 'page', pageId: FIRST });
    await finishLoading();
    expect(nav.current).toMatchObject({ view: 'page', pageId: FIRST });
  });

  it.each([
    ['missing', MISSING],
    ['trashed', TRASHED],
  ])('opens the initial page instead of a %s one', async (_name, id) => {
    await open(`/?p=${id}&peek=${SECOND}&pm=side`);
    await finishLoading();
    expect(nav.current).toEqual({
      view: 'page',
      pageId: FIRST,
      peekPageId: null,
      peekMode: 'full',
    });
  });

  it('keeps a side peek whose page exists', async () => {
    await open(`/?p=${FIRST}&peek=${SECOND}&pm=side`);
    await finishLoading();
    expect(nav.current).toMatchObject({ pageId: FIRST, peekPageId: SECOND, peekMode: 'side' });
  });

  it('closes a side peek whose page is missing', async () => {
    await open(`/?p=${SECOND}&peek=${MISSING}&pm=side`);
    await finishLoading();
    expect(nav.current).toMatchObject({ pageId: SECOND, peekPageId: null, peekMode: 'full' });
  });
});

describe('loading again (BUG-053)', () => {
  const boot = () => ({
    mode: 'server-api' as const,
    actorId: null,
    workspaces,
    activeWorkspaceId: WS,
    teamspaces: [],
    pages,
    collections: [],
    publishedPages: {},
    initialPageId: FIRST,
  });
  let load: MockInstance<WorkspaceDataAdapter['bootstrapWorkspace']>;

  beforeEach(() => {
    const adapter = new WorkspaceDataAdapter('server-api', null);
    vi.spyOn(WorkspaceDataAdapter, 'create').mockResolvedValue(adapter);
    load = vi.spyOn(adapter, 'bootstrapWorkspace').mockImplementation(async () => boot());
  });

  it('reports a failed load, and recovers on the next try', async () => {
    load.mockRejectedValueOnce(new Error('down'));
    await open('/');
    expect(store).toMatchObject({ serverHydrated: false, workspaceLoadFailed: true });
    await act(async () => store.reloadWorkspaceAdapter());
    expect(store).toMatchObject({ serverHydrated: true, workspaceLoadFailed: false });
  });

  it('keeps a loaded workspace open when a later reload fails', async () => {
    await open('/');
    load.mockRejectedValueOnce(new Error('down'));
    await act(async () => store.reloadWorkspaceAdapter());
    expect(store.serverHydrated).toBe(true);
  });

  it('has to load again after signing out', async () => {
    window.history.replaceState(null, '', '/');
    const initial = computeInitialWorkspaceBootstrap();
    await render({ initial });
    expect(store.serverHydrated).toBe(true);
    await render({ initial, authReady: false });
    expect(store.serverHydrated).toBe(false);
    load.mockReturnValueOnce(new Promise(() => {}));
    await render({ initial });
    expect(store.serverHydrated).toBe(false);
  });
});
