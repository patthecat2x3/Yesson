import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialDesktopTabsState,
  desktopTabsReducer,
  type DesktopTab,
} from '../hooks/useDesktopTabs';
import type { NavLocation } from '../types/workspace';
import { buildYessonDeepLink, parseYessonDeepLink } from './deep-link';
import {
  appCheckReleaseUpdate,
  appGetPlatformInfo,
  DEFAULT_DESKTOP_CONFIG,
  desktopCheckUpdate,
  desktopGetConfig,
  desktopInstallUpdate,
  desktopTakePendingDeepLink,
  hostStart,
  invokeDesktop,
  isAndroidTauri,
  isDesktopApp,
  isDesktopTauri,
  isNativeTauriApp,
  isSafeReleaseDownloadUrl,
  listenDesktopEvent,
  listenDesktopUpdateProgress,
  LOCAL_ONLY_UPDATE_DISABLED_REASON,
} from './desktop-bridge';

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => {
    if (typeof window === 'undefined') return false;
    return '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>);
  }),
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: tauriMocks.invoke,
  isTauri: tauriMocks.isTauri,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: tauriMocks.listen,
}));
import {
  formatServerDisplayLabel,
  getApiBaseUrl,
  getConfiguredServerOrigin,
  getDerivedWsUrl,
  getServerRootUrl,
  normalizeServerUrl,
  normalizeWsUrl,
  resetServerConfigCache,
  setConfiguredServerOrigin,
} from './server-config';

describe('server-config (self-hosted URL resolution)', () => {
  afterEach(() => {
    resetServerConfigCache();
  });

  it('normalizes valid local, LAN/NAS, and VPS HTTP(S) URLs', () => {
    expect(normalizeServerUrl('  http://127.0.0.1:3001/  ')).toBe('http://127.0.0.1:3001');
    expect(normalizeServerUrl('http://192.168.1.50:3001///')).toBe('http://192.168.1.50:3001');
    expect(normalizeServerUrl('https://notes.my-vps.example/yesson/')).toBe(
      'https://notes.my-vps.example/yesson',
    );
  });

  it('rejects empty, malformed, and non-HTTP(S) URLs', () => {
    expect(() => normalizeServerUrl('')).toThrow();
    expect(() => normalizeServerUrl('not-a-url')).toThrow();
    expect(() => normalizeServerUrl('ftp://nas.local:21')).toThrow();
    expect(() => normalizeServerUrl('javascript:alert(1)')).toThrow();
  });

  it('normalizes optional ws:// and wss:// URLs and rejects invalid schemes', () => {
    expect(normalizeWsUrl('')).toBeNull();
    expect(normalizeWsUrl(null)).toBeNull();
    expect(normalizeWsUrl('ws://127.0.0.1:1234/')).toBe('ws://127.0.0.1:1234');
    expect(normalizeWsUrl('wss://notes.my-vps.example/ws/')).toBe('wss://notes.my-vps.example/ws');
    expect(() => normalizeWsUrl('https://notes.my-vps.example')).toThrow();
  });

  it('resolves root, /api, and derived WS URLs dynamically with zero hardcoded cloud defaults', () => {
    expect(getConfiguredServerOrigin()).toBeNull();
    expect(getServerRootUrl()).toBe('');
    expect(getApiBaseUrl()).toBe('/api');
    expect(`${getServerRootUrl()}/health`).toBe('/health');
    expect(`${getServerRootUrl()}/v1/meta`).toBe('/v1/meta');
    expect(`${getServerRootUrl()}/internal/inbox`).toBe('/internal/inbox');
    expect(`${getApiBaseUrl()}/integrations`).toBe('/api/integrations');
    expect(`${getApiBaseUrl()}/import/jobs`).toBe('/api/import/jobs');
    expect(getDerivedWsUrl()).toBeNull();
    expect(formatServerDisplayLabel(null)).toBe('Local');

    // Local dev server on :3001 derives :1234 for Hocuspocus
    setConfiguredServerOrigin('http://127.0.0.1:3001');
    expect(getServerRootUrl()).toBe('http://127.0.0.1:3001');
    expect(getApiBaseUrl()).toBe('http://127.0.0.1:3001/api');
    expect(getDerivedWsUrl()).toBe('ws://127.0.0.1:1234');
    expect(formatServerDisplayLabel('http://127.0.0.1:3001')).toBe('127.0.0.1:3001');

    // LAN IP self-hosted server on :3001 also derives :1234 for Hocuspocus
    setConfiguredServerOrigin('http://192.168.1.14:3001');
    expect(getDerivedWsUrl()).toBe('ws://192.168.1.14:1234');

    // LAN HTTPS reverse proxy on :8443 derives wss://.../ws
    setConfiguredServerOrigin('https://192.168.1.14:8443');
    expect(getDerivedWsUrl()).toBe('wss://192.168.1.14:8443/ws');

    // HTTPS VPS reverse proxy derives wss://.../ws
    setConfiguredServerOrigin('https://yesson.selfhosted.org');
    expect(getServerRootUrl()).toBe('https://yesson.selfhosted.org');
    expect(getApiBaseUrl()).toBe('https://yesson.selfhosted.org/api');
    expect(getDerivedWsUrl()).toBe('wss://yesson.selfhosted.org/ws');

    // Explicit custom WS URL overrides derivation
    setConfiguredServerOrigin('https://yesson.selfhosted.org', 'wss://ws.selfhosted.org');
    expect(getDerivedWsUrl()).toBe('wss://ws.selfhosted.org');

    // Clearing returns cleanly to local fallback
    setConfiguredServerOrigin(null);
    expect(getConfiguredServerOrigin()).toBeNull();
    expect(getServerRootUrl()).toBe('');
    expect(getApiBaseUrl()).toBe('/api');
    expect(getDerivedWsUrl()).toBeNull();
  });
});

describe('deep-link (yesson:// URI parser & builder)', () => {
  it('parses yesson://page/<id> with optional block hash/query and tab=new', () => {
    expect(parseYessonDeepLink('yesson://page/page-123')).toEqual({
      kind: 'page',
      pageId: 'page-123',
      blockId: null,
      openInNewTab: false,
    });
    expect(parseYessonDeepLink('yesson://page/page-123#block-blk-9')).toEqual({
      kind: 'page',
      pageId: 'page-123',
      blockId: 'blk-9',
      openInNewTab: false,
    });
    expect(parseYessonDeepLink('yesson://page/page-123?block=blk-42&tab=new')).toEqual({
      kind: 'page',
      pageId: 'page-123',
      blockId: 'blk-42',
      openInNewTab: true,
    });
  });

  it('parses block, database, primary views, search, and quick-capture URIs', () => {
    expect(parseYessonDeepLink('yesson://block/blk-77?page=page-9')).toEqual({
      kind: 'block',
      blockId: 'blk-77',
      pageId: 'page-9',
      openInNewTab: false,
    });
    expect(parseYessonDeepLink('yesson://database/col-1?tab=new')).toEqual({
      kind: 'database',
      collectionId: 'col-1',
      openInNewTab: true,
    });
    expect(parseYessonDeepLink('yesson://home')).toEqual({
      kind: 'view',
      view: 'home',
      openInNewTab: false,
    });
    expect(parseYessonDeepLink('yesson://inbox?tab=new')).toEqual({
      kind: 'view',
      view: 'inbox',
      openInNewTab: true,
    });
    expect(parseYessonDeepLink('yesson://graph')).toEqual({
      kind: 'view',
      view: 'graph',
      openInNewTab: false,
    });
    expect(parseYessonDeepLink('yesson://search?q=roadmap')).toEqual({
      kind: 'search',
      query: 'roadmap',
    });
    expect(parseYessonDeepLink('yesson://quick-capture?title=Meeting&body=Action%20items')).toEqual(
      {
        kind: 'quick-capture',
        title: 'Meeting',
        body: 'Action items',
      },
    );
  });

  it('rejects non-yesson schemes and unknown routes and builds canonical links', () => {
    expect(parseYessonDeepLink('https://example.com/page/1')).toBeNull();
    expect(parseYessonDeepLink('yesson://unknown/123')).toBeNull();
    expect(parseYessonDeepLink('yesson://page')).toBeNull();

    expect(buildYessonDeepLink('page-1')).toBe('yesson://page/page-1');
    expect(buildYessonDeepLink('page-1', 'blk-2')).toBe('yesson://page/page-1#block-blk-2');
  });
});

describe('desktop-bridge runtime detection & @tauri-apps/api IPC (BUG-037)', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['window'];
    tauriMocks.invoke.mockReset();
    tauriMocks.listen.mockReset();
  });

  it('enforces withGlobalTauri: false in tauri.conf.json and uses @tauri-apps/api/core isTauri()', () => {
    const tauriConfPath = path.resolve(
      import.meta.dirname,
      '../../../desktop/src-tauri/tauri.conf.json',
    );
    const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8')) as {
      app?: { withGlobalTauri?: boolean };
    };
    expect(tauriConf.app?.withGlobalTauri).toBe(false);

    expect(isDesktopApp()).toBe(false);
    expect(DEFAULT_DESKTOP_CONFIG.activeServerUrl).toBeNull();
    expect(DEFAULT_DESKTOP_CONFIG.autoCheckUpdates).toBe(true);

    // Legacy window.__TAURI__ alone must NOT enable desktop mode once migrated to @tauri-apps/api
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI__: { core: { invoke: vi.fn() } },
    };
    expect(isDesktopApp()).toBe(false);

    (globalThis as Record<string, unknown>)['window'] = { __TAURI_INTERNALS__: {} };
    expect(isDesktopApp()).toBe(true);
  });

  it('routes invokeDesktop and listenDesktopEvent strictly through @tauri-apps/api/core and @tauri-apps/api/event', async () => {
    // Outside Tauri WebView -> safe browser no-op fallbacks
    expect(await invokeDesktop('desktop_get_config')).toBeNull();
    const noopUnsub = await listenDesktopEvent('yesson://deep-link', vi.fn());
    expect(typeof noopUnsub).toBe('function');
    expect(tauriMocks.invoke).not.toHaveBeenCalled();
    expect(tauriMocks.listen).not.toHaveBeenCalled();

    // Inside Tauri v2 WebView (withGlobalTauri: false, __TAURI_INTERNALS__ present)
    (globalThis as Record<string, unknown>)['window'] = { __TAURI_INTERNALS__: {} };

    tauriMocks.invoke
      .mockResolvedValueOnce({ ...DEFAULT_DESKTOP_CONFIG, onboardingCompleted: true })
      .mockResolvedValueOnce('yesson://page/page-42')
      .mockResolvedValueOnce({ state: 'running' });

    const cfg = await desktopGetConfig();
    expect(cfg.onboardingCompleted).toBe(true);
    expect(tauriMocks.invoke).toHaveBeenCalledWith('desktop_get_config', undefined);

    const link = await desktopTakePendingDeepLink();
    expect(link).toBe('yesson://page/page-42');
    expect(tauriMocks.invoke).toHaveBeenCalledWith('desktop_take_pending_deep_link', undefined);

    const started = await hostStart();
    expect(started).toEqual({ state: 'running' });
    expect(tauriMocks.invoke).toHaveBeenCalledWith('host_start', undefined);

    // Event listeners preserve deep-link, tray, shortcut, and server-picker IPC
    const unsubSpy = vi.fn();
    const handlers = new Map<string, (ev: { payload: unknown }) => void>();
    tauriMocks.listen.mockImplementation(
      async (eventName: string, cb: (ev: { payload: unknown }) => void) => {
        handlers.set(eventName, cb);
        return unsubSpy;
      },
    );

    const deepLinkSpy = vi.fn();
    const quickSearchSpy = vi.fn();
    const serverPickerSpy = vi.fn();

    const u1 = await listenDesktopEvent<string>('yesson://deep-link', deepLinkSpy);
    const u2 = await listenDesktopEvent<void>('yesson://open-quick-search', quickSearchSpy);
    const u3 = await listenDesktopEvent<void>('yesson://open-server-picker', serverPickerSpy);

    handlers.get('yesson://deep-link')?.({ payload: 'yesson://page/abc' });
    handlers.get('yesson://open-quick-search')?.({ payload: undefined });
    handlers.get('yesson://open-server-picker')?.({ payload: undefined });

    expect(deepLinkSpy).toHaveBeenCalledWith('yesson://page/abc');
    expect(quickSearchSpy).toHaveBeenCalledTimes(1);
    expect(serverPickerSpy).toHaveBeenCalledTimes(1);

    u1();
    u2();
    u3();
    expect(unsubSpy).toHaveBeenCalledTimes(3);
  });

  it('validates updater & cross-platform Android/Windows IPC, Local-only suppression, and tauri.conf.json/capabilities gating (P-M20B-03)', async () => {
    // 1. Verify tauri.conf.json updater settings and locked dev.yesson.desktop identifier (ADR-0016 §5)
    const tauriDir = path.resolve(import.meta.dirname, '../../../desktop/src-tauri');
    const tauriConf = JSON.parse(
      fs.readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8'),
    ) as {
      identifier?: string;
      bundle?: {
        createUpdaterArtifacts?: boolean;
        windows?: { nsis?: { installMode?: string } };
      };
      plugins?: {
        updater?: { endpoints?: string[]; pubkey?: string };
      };
    };
    expect(tauriConf.identifier).toBe('dev.yesson.desktop');
    expect(tauriConf.bundle?.createUpdaterArtifacts).toBe(true);
    expect(tauriConf.bundle?.windows?.nsis?.installMode).toBe('currentUser');
    expect(tauriConf.plugins?.updater?.endpoints).toContain(
      'https://github.com/patthecat2x3/Yesson/releases/latest/download/latest.json',
    );
    expect(typeof tauriConf.plugins?.updater?.pubkey).toBe('string');

    // 2. Verify split capabilities (shared mobile+desktop default.json vs desktop-only desktop.json)
    const defaultCap = JSON.parse(
      fs.readFileSync(path.join(tauriDir, 'capabilities/default.json'), 'utf8'),
    ) as { permissions?: string[]; platforms?: string[] };
    const desktopCap = JSON.parse(
      fs.readFileSync(path.join(tauriDir, 'capabilities/desktop.json'), 'utf8'),
    ) as { permissions?: string[]; platforms?: string[] };
    expect(defaultCap.permissions).toContain('core:default');
    expect(defaultCap.permissions).toContain('core:event:default');
    expect(defaultCap.permissions).toContain('notification:default');
    expect(defaultCap.permissions).toContain('deep-link:default');
    expect(defaultCap.permissions).not.toContain('global-shortcut:default');
    expect(defaultCap.permissions).not.toContain('updater:default');
    expect(desktopCap.platforms).toEqual(['linux', 'macOS', 'windows']);
    expect(desktopCap.permissions).toContain('global-shortcut:default');
    expect(desktopCap.permissions).toContain('updater:default');
    expect(desktopCap.permissions).toContain('process:default');

    // 3. Safe GitHub Release download URL validation
    expect(
      isSafeReleaseDownloadUrl(
        'https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/yesson-2.1.0-android.apk',
      ),
    ).toBe(true);
    expect(isSafeReleaseDownloadUrl('http://github.com/patthecat2x3/Yesson/file.apk')).toBe(false);
    expect(isSafeReleaseDownloadUrl('https://evil.example/yesson.apk')).toBe(false);
    expect(isSafeReleaseDownloadUrl('javascript:alert(1)')).toBe(false);

    // 4. Local-only mode suppresses update checks with zero Tauri IPC / network calls
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI_INTERNALS__: {},
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    };
    const suppressedApp = await appCheckReleaseUpdate({
      localOnly: true,
      currentVersion: '2.1.0',
    });
    expect(suppressedApp.updateAvailable).toBe(false);
    expect(suppressedApp.disabledReason).toBe(LOCAL_ONLY_UPDATE_DISABLED_REASON);
    const suppressedDesktop = await desktopCheckUpdate({
      localOnly: true,
      currentVersion: '2.1.0',
    });
    expect(suppressedDesktop.updateAvailable).toBe(false);
    expect(suppressedDesktop.disabledReason).toBe(LOCAL_ONLY_UPDATE_DISABLED_REASON);
    await expect(desktopInstallUpdate({ localOnly: true })).rejects.toThrow(
      LOCAL_ONLY_UPDATE_DISABLED_REASON,
    );
    expect(tauriMocks.invoke).not.toHaveBeenCalled();

    // 5. Desktop updater IPC + progress event stream on Windows
    expect(isNativeTauriApp()).toBe(true);
    expect(isDesktopTauri()).toBe(true);
    expect(isAndroidTauri()).toBe(false);

    tauriMocks.invoke
      .mockResolvedValueOnce({ platform: 'windows', version: '2.0.0', canAutoUpdate: true })
      .mockResolvedValueOnce({
        updateAvailable: true,
        currentVersion: '2.0.0',
        latestVersion: '2.1.0',
        releaseNotes: 'Auto-update ready',
        downloadUrl:
          'https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/Yesson_2.1.0_x64-setup.exe',
        sha256: null,
      })
      .mockResolvedValueOnce(true);

    const winInfo = await appGetPlatformInfo();
    expect(winInfo).toEqual({ platform: 'windows', version: '2.0.0', canAutoUpdate: true });
    const winUpdate = await desktopCheckUpdate();
    expect(winUpdate.updateAvailable).toBe(true);
    expect(winUpdate.latestVersion).toBe('2.1.0');
    expect(tauriMocks.invoke).toHaveBeenCalledWith('desktop_check_update', {});
    expect(await desktopInstallUpdate()).toBe(true);
    expect(tauriMocks.invoke).toHaveBeenCalledWith('desktop_install_update', {});

    const progressSpy = vi.fn();
    const unsubProgress = vi.fn();
    tauriMocks.listen.mockImplementationOnce(
      async (_eventName: string, cb: (ev: { payload: unknown }) => void) => {
        cb({
          payload: {
            stage: 'downloading',
            downloadedBytes: 5_000_000,
            totalBytes: 10_000_000,
            percent: 50,
            version: '2.1.0',
            message: null,
          },
        });
        return unsubProgress;
      },
    );
    const stopProgress = await listenDesktopUpdateProgress(progressSpy);
    expect(progressSpy).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'downloading', percent: 50 }),
    );
    stopProgress();
    expect(unsubProgress).toHaveBeenCalledTimes(1);

    // 6. Android APK calls app_check_release_update and skips desktop-only commands
    tauriMocks.invoke.mockReset();
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI_INTERNALS__: {},
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' },
    };
    expect(isNativeTauriApp()).toBe(true);
    expect(isAndroidTauri()).toBe(true);
    expect(isDesktopTauri()).toBe(false);

    tauriMocks.invoke.mockResolvedValueOnce({
      updateAvailable: true,
      currentVersion: '2.0.0',
      latestVersion: '2.1.0',
      releaseNotes: 'Android APK update',
      downloadUrl:
        'https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/yesson-2.1.0-android.apk',
      sha256: 'abcd1234',
    });

    const apkUpdate = await appCheckReleaseUpdate({ localOnly: false });
    expect(apkUpdate.updateAvailable).toBe(true);
    expect(apkUpdate.downloadUrl).toContain('.apk');
    expect(tauriMocks.invoke).toHaveBeenCalledWith('app_check_release_update', {
      localOnly: false,
    });

    // Desktop-only install is no-op on Android WebView
    expect(await desktopInstallUpdate({ localOnly: false })).toBe(false);
    expect(tauriMocks.invoke).toHaveBeenCalledTimes(1);
  });
});

describe('desktopTabsReducer (multi-tab state machine)', () => {
  const loc = (pageId: string, view: NavLocation['view'] = 'page'): NavLocation => ({
    view,
    pageId,
    peekPageId: null,
    peekMode: 'full',
  });

  const makeTab = (id: string, pageId: string, title: string): DesktopTab => {
    const location = loc(pageId);
    return {
      id,
      title,
      icon: null,
      location,
      history: [location],
      historyIndex: 0,
    };
  };

  it('opens foreground and background tabs, cycles wrap-around, closes, and reopens LIFO', () => {
    let state = createInitialDesktopTabsState(loc('page-1'), 'Page 1', null);
    const firstId = state.activeTabId;

    // Middle-click background tab keeps focus on first tab
    state = desktopTabsReducer(state, {
      type: 'OPEN_TAB',
      tab: makeTab('tab-bg', 'page-2', 'Page 2'),
      background: true,
    });
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe(firstId);

    // Ctrl+T foreground tab focuses new tab
    state = desktopTabsReducer(state, {
      type: 'OPEN_TAB',
      tab: makeTab('tab-3', 'page-3', 'Page 3'),
    });
    expect(state.tabs).toHaveLength(3);
    expect(state.activeTabId).toBe('tab-3');

    // Ctrl+Tab wraps from last to first; Ctrl+Shift+Tab wraps back to last
    state = desktopTabsReducer(state, { type: 'CYCLE_TAB', delta: 1 });
    expect(state.activeTabId).toBe(firstId);
    state = desktopTabsReducer(state, { type: 'CYCLE_TAB', delta: -1 });
    expect(state.activeTabId).toBe('tab-3');

    // Reorder last tab to index 0
    state = desktopTabsReducer(state, { type: 'REORDER_TAB', fromIndex: 2, toIndex: 0 });
    expect(state.tabs.map((t) => t.id)).toEqual(['tab-3', firstId, 'tab-bg']);

    // Ctrl+W closes active tab and pushes onto closedStack
    state = desktopTabsReducer(state, { type: 'CLOSE_TAB', tabId: 'tab-3' });
    expect(state.tabs.map((t) => t.id)).toEqual([firstId, 'tab-bg']);
    expect(state.activeTabId).toBe(firstId);
    expect(state.closedStack).toHaveLength(1);

    // Ctrl+Shift+T reopens last closed tab and focuses it
    state = desktopTabsReducer(state, { type: 'REOPEN_CLOSED_TAB' });
    expect(state.tabs).toHaveLength(3);
    expect(state.activeTabId).toBe('tab-3');
    expect(state.closedStack).toHaveLength(0);
  });

  it('replaces the last remaining tab with a New Tab view instead of leaving 0 tabs', () => {
    let state = createInitialDesktopTabsState(loc('page-1'), 'Page 1', null);
    const onlyId = state.activeTabId;
    state = desktopTabsReducer(state, { type: 'CLOSE_TAB', tabId: onlyId });
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]!.location.view).toBe('new_tab');
    expect(state.closedStack).toHaveLength(1);
  });
});
