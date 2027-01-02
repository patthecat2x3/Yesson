// @vitest-environment happy-dom
import { Y } from '@yesson/editor';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as DesktopBridgeModule from '../lib/desktop-bridge';
import { SettingsModal } from '../components/SettingsModal';
import {
  DEFAULT_DESKTOP_CONFIG,
  type DesktopConfig,
  LOCAL_ONLY_UPDATE_DISABLED_REASON,
} from '../lib/desktop-bridge';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import type { UserPreferences, WorkspaceRecord } from '../types/workspace';
import {
  type DesktopIntegration,
  useDesktopIntegration,
  type UseDesktopIntegrationOptions,
} from './useDesktopIntegration';

const bridgeMocks = vi.hoisted(() => ({
  appCheckReleaseUpdate: vi.fn(),
  appGetPlatformInfo: vi.fn(),
  desktopCheckUpdate: vi.fn(),
  desktopInstallUpdate: vi.fn(),
  desktopSaveConfig: vi.fn(),
  desktopSendNotification: vi.fn(),
  desktopTakePendingDeepLink: vi.fn(),
  desktopUpdateShortcuts: vi.fn(),
  ensureNativeConfigHydrated: vi.fn(),
  isAndroidTauri: vi.fn(() => false),
  isDesktopTauri: vi.fn(() => true),
  isNativeTauriApp: vi.fn(() => true),
  isSafeReleaseDownloadUrl: vi.fn(() => true),
  listenDesktopEvent: vi.fn(async () => () => {}),
  listenDesktopUpdateProgress: vi.fn(async () => () => {}),
}));

vi.mock('../lib/desktop-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof DesktopBridgeModule>();
  return {
    ...actual,
    appCheckReleaseUpdate: bridgeMocks.appCheckReleaseUpdate,
    appGetPlatformInfo: bridgeMocks.appGetPlatformInfo,
    desktopCheckUpdate: bridgeMocks.desktopCheckUpdate,
    desktopInstallUpdate: bridgeMocks.desktopInstallUpdate,
    desktopSaveConfig: bridgeMocks.desktopSaveConfig,
    desktopSendNotification: bridgeMocks.desktopSendNotification,
    desktopTakePendingDeepLink: bridgeMocks.desktopTakePendingDeepLink,
    desktopUpdateShortcuts: bridgeMocks.desktopUpdateShortcuts,
    ensureNativeConfigHydrated: bridgeMocks.ensureNativeConfigHydrated,
    isAndroidTauri: bridgeMocks.isAndroidTauri,
    isDesktopTauri: bridgeMocks.isDesktopTauri,
    isNativeTauriApp: bridgeMocks.isNativeTauriApp,
    isSafeReleaseDownloadUrl: bridgeMocks.isSafeReleaseDownloadUrl,
    listenDesktopEvent: bridgeMocks.listenDesktopEvent,
    listenDesktopUpdateProgress: bridgeMocks.listenDesktopUpdateProgress,
  };
});

function createOptions(): UseDesktopIntegrationOptions {
  const page: WorkspacePageRecord = {
    id: 'page-1',
    title: 'Welcome',
    icon: null,
    cover: null,
    parentId: null,
    section: 'private',
    sortOrder: 0,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    activeView: 'page',
    activePage: page,
    activePages: [page],
    navCurrent: { view: 'page', pageId: 'page-1', peekPageId: null, peekMode: 'full' },
    onNavigate: vi.fn(),
    getYDocForPage: () => new Y.Doc(),
    onCreatePage: vi.fn(() => 'page-2'),
    onJumpToPageAndBlock: vi.fn(),
    setJumpBlockNonce: vi.fn(),
    setSearchOpen: vi.fn(),
    setSearchInitialQuery: vi.fn(),
    workspaceNotifications: [],
    loadStatus: vi.fn(async () => {}),
    reloadWorkspaceAdapter: vi.fn(async () => {}),
    refreshAuthSession: vi.fn(async () => {}),
    setHealth: vi.fn(),
    setMeta: vi.fn(),
    setStatusError: vi.fn(),
    pushToast: vi.fn(),
  };
}

describe('useDesktopIntegration startup update-check scheduling & Option A opt-out', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
    window.localStorage?.clear?.();
    container = document.createElement('div');
    document.body.appendChild(container);

    bridgeMocks.isNativeTauriApp.mockReturnValue(true);
    bridgeMocks.isDesktopTauri.mockReturnValue(true);
    bridgeMocks.isAndroidTauri.mockReturnValue(false);
    bridgeMocks.desktopTakePendingDeepLink.mockResolvedValue(null);
    bridgeMocks.listenDesktopEvent.mockResolvedValue(() => {});
    bridgeMocks.listenDesktopUpdateProgress.mockResolvedValue(() => {});
    bridgeMocks.desktopSaveConfig.mockImplementation(async (cfg: DesktopConfig) => cfg);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('fires desktopCheckUpdate exactly once with the hydrated platformInfo.version under StrictMode in Local-Only mode', async () => {
    bridgeMocks.ensureNativeConfigHydrated.mockResolvedValue({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: null,
      autoCheckUpdates: true,
    });
    bridgeMocks.appGetPlatformInfo.mockResolvedValue({
      platform: 'windows',
      version: '2.1.7',
      canAutoUpdate: true,
    });
    bridgeMocks.desktopCheckUpdate.mockResolvedValue({
      updateAvailable: true,
      currentVersion: '2.1.7',
      latestVersion: '2.1.8',
      releaseNotes: 'Fixes and polish',
      downloadUrl:
        'https://github.com/patthecat2x3/Yesson/releases/download/v2.1.8/Yesson_2.1.8_x64-setup.exe',
      sha256: null,
      disabledReason: null,
    });

    const opts = createOptions();
    let latest: DesktopIntegration | null = null;
    function Harness() {
      latest = useDesktopIntegration(opts);
      return null;
    }

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(StrictMode, null, createElement(Harness)));
    });

    // Flush async hydration microtasks (ensureNativeConfigHydrated + appGetPlatformInfo)
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latest!.platformInfo.version).toBe('2.1.7');
    expect(latest!.isLocalOnlyUpdatesSuppressed).toBe(false);
    expect(bridgeMocks.desktopCheckUpdate).not.toHaveBeenCalled();

    // Advance past the 4s startup timer
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });

    expect(bridgeMocks.desktopCheckUpdate).toHaveBeenCalledTimes(1);
    expect(bridgeMocks.desktopCheckUpdate).toHaveBeenCalledWith({
      currentVersion: '2.1.7',
    });
    expect(latest!.showUpdateBanner).toBe(true);
    expect(latest!.updateInfo?.latestVersion).toBe('2.1.8');

    // Advancing further must NOT re-trigger the one-shot startup check
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(bridgeMocks.desktopCheckUpdate).toHaveBeenCalledTimes(1);

    // Turning off autoCheckUpdates persists the setting and suppresses updates immediately
    await act(async () => {
      await latest!.handleToggleAutoCheckUpdates(false);
    });
    expect(bridgeMocks.desktopSaveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ autoCheckUpdates: false }),
    );
    expect(latest!.isLocalOnlyUpdatesSuppressed).toBe(true);
    expect(latest!.showUpdateBanner).toBe(false);
  });

  it('suppresses automatic and manual update checks when autoCheckUpdates is disabled in Settings', async () => {
    bridgeMocks.ensureNativeConfigHydrated.mockResolvedValue({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: null,
      autoCheckUpdates: false,
    });
    bridgeMocks.appGetPlatformInfo.mockResolvedValue({
      platform: 'windows',
      version: '2.1.7',
      canAutoUpdate: true,
    });

    const opts = createOptions();
    let latest: DesktopIntegration | null = null;
    function Harness() {
      latest = useDesktopIntegration(opts);
      return null;
    }

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(StrictMode, null, createElement(Harness)));
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(latest!.isLocalOnlyUpdatesSuppressed).toBe(true);
    expect(bridgeMocks.desktopCheckUpdate).not.toHaveBeenCalled();

    let manualResult: unknown = null;
    await act(async () => {
      manualResult = await latest!.handleCheckForUpdates();
    });
    expect(bridgeMocks.desktopCheckUpdate).not.toHaveBeenCalled();
    expect(manualResult).toEqual(
      expect.objectContaining({
        updateAvailable: false,
        currentVersion: '2.1.7',
        disabledReason: LOCAL_ONLY_UPDATE_DISABLED_REASON,
      }),
    );
  });

  it('waits for slow appGetPlatformInfo() hydration before scheduling the 4s check (no cancellation race)', async () => {
    bridgeMocks.ensureNativeConfigHydrated.mockResolvedValue({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: 'https://notes.example.com',
      autoCheckUpdates: true,
    });
    let resolvePlatformInfo!: (value: {
      platform: 'windows';
      version: string;
      canAutoUpdate: boolean;
    }) => void;
    bridgeMocks.appGetPlatformInfo.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePlatformInfo = resolve;
        }),
    );
    bridgeMocks.desktopCheckUpdate.mockResolvedValue({
      updateAvailable: false,
      currentVersion: '2.1.7',
      latestVersion: '2.1.7',
      releaseNotes: null,
      downloadUrl: null,
      sha256: null,
      disabledReason: null,
    });

    const opts = createOptions();
    function Harness() {
      useDesktopIntegration(opts);
      return null;
    }

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(StrictMode, null, createElement(Harness)));
    });

    // Even after 6s while appGetPlatformInfo is still pending, check must NOT fire with fallback 0.1.0
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(bridgeMocks.desktopCheckUpdate).not.toHaveBeenCalled();

    // Now resolve platformInfo with real hydrated version -> 4s timer starts and fires once with 2.1.7
    await act(async () => {
      resolvePlatformInfo({ platform: 'windows', version: '2.1.7', canAutoUpdate: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });

    expect(bridgeMocks.desktopCheckUpdate).toHaveBeenCalledTimes(1);
    expect(bridgeMocks.desktopCheckUpdate).toHaveBeenCalledWith({
      currentVersion: '2.1.7',
    });
  });

  it('fires appCheckReleaseUpdate once on Android in Local-Only mode and respects Settings opt-out', async () => {
    bridgeMocks.isNativeTauriApp.mockReturnValue(true);
    bridgeMocks.isDesktopTauri.mockReturnValue(false);
    bridgeMocks.isAndroidTauri.mockReturnValue(true);
    bridgeMocks.ensureNativeConfigHydrated.mockResolvedValue({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: null,
      autoCheckUpdates: true,
    });
    bridgeMocks.appGetPlatformInfo.mockResolvedValue({
      platform: 'android',
      version: '2.1.7',
      canAutoUpdate: false,
    });
    bridgeMocks.appCheckReleaseUpdate.mockResolvedValue({
      updateAvailable: true,
      currentVersion: '2.1.7',
      latestVersion: '2.1.8',
      releaseNotes: 'Android APK release',
      downloadUrl:
        'https://github.com/patthecat2x3/Yesson/releases/download/v2.1.8/yesson-2.1.8-android.apk',
      sha256: 'deadbeef',
      disabledReason: null,
    });

    const opts = createOptions();
    let latest: DesktopIntegration | null = null;
    function Harness() {
      latest = useDesktopIntegration(opts);
      return null;
    }

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(StrictMode, null, createElement(Harness)));
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(4100);
    });

    expect(bridgeMocks.appCheckReleaseUpdate).toHaveBeenCalledTimes(1);
    expect(bridgeMocks.appCheckReleaseUpdate).toHaveBeenCalledWith({
      currentVersion: '2.1.7',
    });
    expect(bridgeMocks.desktopCheckUpdate).not.toHaveBeenCalled();
    expect(latest!.showUpdateBanner).toBe(true);
    expect(latest!.updateInfo?.downloadUrl).toContain('.apk');

    await act(async () => {
      await latest!.handleToggleAutoCheckUpdates(false);
    });
    expect(latest!.isLocalOnlyUpdatesSuppressed).toBe(true);
    expect(latest!.showUpdateBanner).toBe(false);
  });

  it('renders SettingsModal About & Updates toggle and disables Check for Updates when opted out', async () => {
    const workspace: WorkspaceRecord = {
      id: 'local-workspace',
      name: 'Personal',
      icon: '📒',
    };
    const prefs: UserPreferences = {
      theme: 'dark',
      highContrast: false,
      enterAddsNewline: false,
      homeWidgets: { recent: true, reminders: true, myTasks: true },
      sidebarWidth: 260,
      sidebarCollapsed: false,
      sidebarSections: { favorites: true, teamspaces: true, shared: true, private: true },
      defaultStartPage: 'last_visited',
      rightPanelWidth: 360,
      peekWidth: 520,
      language: 'en-US',
      timezone: 'UTC',
      startOfWeek: 'monday',
    };
    const onToggle = vi.fn();
    const onCheck = vi.fn();

    const renderModal = async (props: {
      platform: 'windows' | 'android';
      autoCheckUpdates: boolean;
      suppressed: boolean;
      installing?: boolean;
    }) => {
      await act(async () => {
        if (!root) {
          root = createRoot(container);
        }
        root.render(
          createElement(SettingsModal, {
            open: true,
            onClose: vi.fn(),
            initialTab: 'about',
            prefs,
            onUpdatePrefs: vi.fn(),
            activeWorkspace: workspace,
            onRenameWorkspace: vi.fn(),
            health: null,
            meta: null,
            statusError: null,
            statusLoading: false,
            onRefreshStatus: vi.fn(),
            appPlatformInfo: {
              platform: props.platform,
              version: '2.1.7',
              canAutoUpdate: props.platform === 'windows',
            },
            autoCheckUpdates: props.autoCheckUpdates,
            isLocalOnlyUpdatesSuppressed: props.suppressed,
            appUpdateInstalling: Boolean(props.installing),
            onToggleAutoCheckUpdates: onToggle,
            onCheckForUpdates: onCheck,
          }),
        );
      });
    };

    // Enabled state (Windows Local-Only): Check button enabled, no suppression notice, toggle checked
    await renderModal({ platform: 'windows', autoCheckUpdates: true, suppressed: false });
    const checkBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="settings-check-updates-btn"]',
    );
    const toggle = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="settings-auto-check-updates-toggle"]',
    );
    expect(checkBtn).toBeTruthy();
    expect(checkBtn!.disabled).toBe(false);
    expect(toggle).toBeTruthy();
    expect(toggle!.getAttribute('aria-checked')).toBe('true');
    expect(
      document.body.querySelector('[data-testid="settings-updates-local-only-notice"]'),
    ).toBeNull();

    // Clicking toggle invokes onToggle(false)
    await act(async () => {
      toggle!.click();
    });
    expect(onToggle).toHaveBeenCalledWith(false);

    // Opted-out state (Android): Check button disabled (no silent no-op) + notice rendered
    await renderModal({ platform: 'android', autoCheckUpdates: false, suppressed: true });
    const androidCheckBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="settings-check-updates-btn"]',
    );
    const notice = document.body.querySelector(
      '[data-testid="settings-updates-local-only-notice"]',
    );
    expect(androidCheckBtn!.disabled).toBe(true);
    expect(notice?.textContent).toContain(LOCAL_ONLY_UPDATE_DISABLED_REASON);

    // Active install disables toggle so users cannot hide progress mid-download
    await renderModal({
      platform: 'windows',
      autoCheckUpdates: true,
      suppressed: false,
      installing: true,
    });
    const toggleDuringInstall = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="settings-auto-check-updates-toggle"]',
    );
    expect(toggleDuringInstall!.disabled).toBe(true);
  });
});
