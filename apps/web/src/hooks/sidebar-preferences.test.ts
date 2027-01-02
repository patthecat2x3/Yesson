// @vitest-environment happy-dom
import { ToastProvider } from '@yesson/ui';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageTreeSidebar, type PageTreeSidebarProps } from '../components/PageTreeSidebar';
import { I18nProvider } from '../lib/i18n/I18nProvider';
import {
  readLastVisitedPageId,
  resolveStartLocation,
  type StartLocationInput,
  writeLastVisitedPageId,
} from '../lib/start-page';
import { LOCAL_INITIAL_PAGES } from '../lib/workspace-adapter';
import type { NavLocation, SidebarSectionsPreferences } from '../types/workspace';
import { useNavigationHistory } from './useNavigationHistory';
import { DEFAULT_SIDEBAR_SECTIONS, loadStoredPreferences } from './useUserPreferences';

const ALL_SECTIONS = ['favorites', 'teamspaces', 'shared', 'private'] as const;

let root: Root;
let host: HTMLElement;
let stored: Map<string, string>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('stored sidebar preferences', () => {
  const load = (value: unknown) => {
    stored.set('yesson:prefs:v1', JSON.stringify(value));
    return loadStoredPreferences();
  };

  it('shows every section and opens the last visited page by default', () => {
    expect(load({ sidebarWidth: 300 })).toMatchObject({
      sidebarWidth: 300,
      sidebarSections: DEFAULT_SIDEBAR_SECTIONS,
      defaultStartPage: 'last_visited',
    });
  });

  it('keeps saved choices and replaces invalid ones', () => {
    expect(
      load({ sidebarSections: { shared: false, private: 'no' }, defaultStartPage: 'inbox' }),
    ).toMatchObject({
      sidebarSections: { favorites: true, teamspaces: true, shared: false, private: true },
      defaultStartPage: 'inbox',
    });
    expect(load({ defaultStartPage: 'moon' }).defaultStartPage).toBe('last_visited');
  });
});

describe('sidebar section visibility', () => {
  const page = (id: string, section: 'private' | 'shared', isFavorite = false) => ({
    ...LOCAL_INITIAL_PAGES[0]!,
    id,
    title: id,
    workspaceId: 'ws',
    parentId: null,
    section,
    settings: { ...LOCAL_INITIAL_PAGES[0]!.settings, isFavorite },
  });
  const TEST_IDS = {
    favorites: 'favorites-section',
    teamspaces: 'teamspaces-section',
    shared: 'shared-section',
    private: 'pages-tree-section',
  } as const;

  async function visibleSections(sidebarSections: SidebarSectionsPreferences) {
    const props = {
      workspaces: [{ id: 'ws', name: 'Acme', icon: 'A' }],
      activeWorkspaceId: 'ws',
      teamspaces: [],
      pages: [page('fav', 'private', true), page('team-doc', 'shared')],
      activeView: 'page',
      activePageId: 'fav',
      sidebarWidth: 248,
      sidebarCollapsed: false,
      sidebarSections,
      hoverPeekOpen: false,
      moveModalPageId: null,
      trashOpen: false,
      teamspaceModalOpen: false,
    } as unknown as PageTreeSidebarProps;
    await act(async () => {
      root.render(
        createElement(
          I18nProvider,
          null,
          createElement(ToastProvider, null, createElement(PageTreeSidebar, props)),
        ),
      );
    });
    return ALL_SECTIONS.filter((id) => host.querySelector(`[data-testid="${TEST_IDS[id]}"]`));
  }

  it('hides exactly the sections that are turned off, and brings them back', async () => {
    expect(await visibleSections(DEFAULT_SIDEBAR_SECTIONS)).toEqual(ALL_SECTIONS);
    for (const off of ALL_SECTIONS) {
      expect(await visibleSections({ ...DEFAULT_SIDEBAR_SECTIONS, [off]: false })).toEqual(
        ALL_SECTIONS.filter((id) => id !== off),
      );
    }
    expect(await visibleSections(DEFAULT_SIDEBAR_SECTIONS)).toEqual(ALL_SECTIONS);
  });
});

describe('default start page', () => {
  const start = (patch: Partial<StartLocationInput> = {}) =>
    resolveStartLocation({
      pathname: '/',
      search: '',
      historyState: null,
      startPage: 'home',
      lastVisitedPageId: 'page-2',
      defaultPageId: 'page-1',
      ...patch,
    });

  it('opens the chosen place on a fresh start', () => {
    expect(start()).toMatchObject({ view: 'home', pageId: 'page-1' });
    expect(start({ startPage: 'inbox' })).toMatchObject({ view: 'inbox' });
    expect(start({ startPage: 'last_visited' })).toMatchObject({ view: 'page', pageId: 'page-2' });
    expect(start({ search: '?api=http%3A%2F%2Flocalhost' })).toMatchObject({ view: 'home' });
  });

  it('opens the initial page when no page was visited yet', () => {
    expect(start({ startPage: 'last_visited', lastVisitedPageId: null })).toBeNull();
  });

  it.each(['?p=page-3', '?v=inbox', '?ws=abc', '?form=f', '?guest_invite=x'])(
    'follows the link %s',
    (search) => expect(start({ search })).toBeNull(),
  );

  it('follows other addresses, and stays in place after a reload', () => {
    expect(start({ pathname: '/graph' })).toBeNull();
    expect(start({ pathname: '/hosting' })).toBeNull();
    expect(start({ historyState: { view: 'page', pageId: 'page-1' } })).toBeNull();
  });

  it('remembers the last visited page', () => {
    expect(readLastVisitedPageId()).toBeNull();
    writeLastVisitedPageId('page-9');
    expect(readLastVisitedPageId()).toBe('page-9');
  });

  it('lets Back return to the start page', async () => {
    let nav!: ReturnType<typeof useNavigationHistory>;
    const home: NavLocation = {
      view: 'home',
      pageId: 'page-1',
      peekPageId: null,
      peekMode: 'full',
    };
    const Harness = () => {
      nav = useNavigationHistory('page-1', home);
      return null;
    };
    await act(async () => root.render(createElement(Harness)));
    expect(window.location.search).toBe('?v=home');
    await act(async () => nav.navigate({ view: 'page' }));
    expect(window.location.pathname + window.location.search).toBe('/');
    expect(window.history.state).toMatchObject({ view: 'page', pageId: 'page-1' });
    await act(async () => nav.goBack());
    expect(nav.current).toEqual(home);
  });
});
