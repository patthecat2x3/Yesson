import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildYessonServiceWorkerSource } from './pwa-sw-template';
import { parseServerConnectPayload } from '../components/StartupModePicker';
import { resolveAuthGateState } from '../hooks/useAuthSession';
import { apiFetch, clearCachedCsrfTokens } from './api-fetch';
import {
  DEFAULT_DESKTOP_CONFIG,
  desktopGetConfig,
  ensureNativeConfigHydrated,
  hostGetStatus,
  hostStart,
  isAndroidTauri,
  isDesktopApp,
  isDesktopTauri,
  isNativeTauriApp,
  resetNativeConfigHydrationCache,
} from './desktop-bridge';
import { resolveRealtimeAuthToken } from './realtime';
import {
  clearNativeSessionToken,
  getConfiguredServerOrigin,
  getNativeSessionToken,
  getSameOriginWsUrl,
  resetServerConfigCache,
  setConfiguredServerOrigin,
  setNativeSessionToken,
} from './server-config';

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

describe('P-M20B-01: Production PWA Service Worker Network-Only Bypass & Cache Purge', () => {
  it('bypasses all API/auth/health/WS/admin/openapi endpoints (never calls respondWith) and purges legacy caches on activate', async () => {
    const swSource = buildYessonServiceWorkerSource('abc123def456', ['/assets/index.js']);
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const deletedCaches: string[] = [];
    const openedCaches = new Map<string, Map<string, Response>>();

    const existingCacheNames = [
      'yesson-app-assets',
      'yesson-api-read-cache',
      'yesson-shell-oldrev000000',
      'yesson-static-oldrev000000',
      'yesson-shell-abc123def456',
      'yesson-static-abc123def456',
    ];

    const fakeCaches = {
      keys: async () => [...existingCacheNames],
      delete: async (key: string) => {
        deletedCaches.push(key);
        return true;
      },
      open: async (name: string) => {
        let store = openedCaches.get(name);
        if (!store) {
          store = new Map<string, Response>();
          openedCaches.set(name, store);
        }
        return {
          put: async (req: string | Request, res: Response) => {
            const k = typeof req === 'string' ? req : req.url;
            store!.set(k, res);
          },
        };
      },
      match: async () => undefined,
    };

    const fakeSelf = {
      location: { origin: 'https://notes.yesson.test' },
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    };

    const fakeFetch = vi.fn(
      async () =>
        new Response('console.log("ok");', {
          status: 200,
          headers: { 'content-type': 'application/javascript' },
        }),
    );

    vm.runInNewContext(swSource, {
      self: fakeSelf,
      caches: fakeCaches,
      fetch: fakeFetch,
      URL,
      Response,
      Promise,
      Set,
    });

    // 1. Activate event MUST purge legacy yesson-app-assets, yesson-api-read-cache, and old revision caches
    const activateHandlers = listeners.get('activate') ?? [];
    expect(activateHandlers).toHaveLength(1);
    let activateDone: Promise<unknown> = Promise.resolve();
    activateHandlers[0]!({
      waitUntil: (p: Promise<unknown>) => {
        activateDone = p;
      },
    });
    await activateDone;

    expect(deletedCaches).toContain('yesson-app-assets');
    expect(deletedCaches).toContain('yesson-api-read-cache');
    expect(deletedCaches).toContain('yesson-shell-oldrev000000');
    expect(deletedCaches).toContain('yesson-static-oldrev000000');
    expect(deletedCaches).not.toContain('yesson-shell-abc123def456');
    expect(deletedCaches).not.toContain('yesson-static-abc123def456');

    // 2. Fetch event MUST immediately return (bypass, respondWith NOT called) for every dynamic endpoint
    const fetchHandlers = listeners.get('fetch') ?? [];
    expect(fetchHandlers).toHaveLength(1);

    const bypassedPaths = [
      '/internal/workspaces',
      '/internal/pages/123?workspace_id=abc',
      '/api/auth/session',
      '/api/pages/123',
      '/api/databases/456',
      '/v1/meta',
      '/host-admin/status',
      '/scim/v2/Users',
      '/oauth/token',
      '/health',
      '/ws',
      '/ws/page-room',
      '/openapi.json',
    ];

    for (const pathname of bypassedPaths) {
      const respondWith = vi.fn();
      fetchHandlers[0]!({
        request: {
          method: 'GET',
          mode: 'cors',
          url: `https://notes.yesson.test${pathname}`,
        },
        respondWith,
      });
      expect(respondWith, `Expected SW to bypass ${pathname}`).not.toHaveBeenCalled();
    }

    // 3. Static JS asset IS handled via respondWith and cached in yesson-static-abc123def456
    let staticRespPromise: Promise<Response> | null = null;
    const respondWithStatic = vi.fn((p: Promise<Response>) => {
      staticRespPromise = p;
    });
    fetchHandlers[0]!({
      request: {
        method: 'GET',
        mode: 'no-cors',
        url: 'https://notes.yesson.test/assets/index.js',
      },
      respondWith: respondWithStatic,
    });
    expect(respondWithStatic).toHaveBeenCalledTimes(1);
    const res = await staticRespPromise!;
    expect(res.ok).toBe(true);
    expect(openedCaches.get('yesson-static-abc123def456')?.has('/assets/index.js')).toBe(true);
  });
});

describe('P-M20B-01: getSameOriginWsUrl (:3001 -> :1234), Platform Split, Native Bearer & Startup Picker', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['window'];
    resetServerConfigCache();
    resetNativeConfigHydrationCache();
    clearCachedCsrfTokens();
    tauriMocks.invoke.mockReset();
    tauriMocks.listen.mockReset();
  });

  it('derives :1234 for direct :3001 loads, /ws for reverse proxies, and null for Vite :5173', () => {
    (globalThis as Record<string, unknown>)['window'] = {
      location: { protocol: 'http:', host: '127.0.0.1:3001', hostname: '127.0.0.1', port: '3001' },
    };
    expect(getSameOriginWsUrl()).toBe('ws://127.0.0.1:1234');

    (globalThis as Record<string, unknown>)['window'] = {
      location: {
        protocol: 'http:',
        host: '192.168.1.44:3001',
        hostname: '192.168.1.44',
        port: '3001',
      },
    };
    expect(getSameOriginWsUrl()).toBe('ws://192.168.1.44:1234');

    (globalThis as Record<string, unknown>)['window'] = {
      location: {
        protocol: 'https:',
        host: 'notes.local:3001',
        hostname: 'notes.local',
        port: '3001',
      },
    };
    expect(getSameOriginWsUrl()).toBe('wss://notes.local:1234');

    (globalThis as Record<string, unknown>)['window'] = {
      location: { protocol: 'http:', host: '[::1]:3001', hostname: '::1', port: '3001' },
    };
    expect(getSameOriginWsUrl()).toBe('ws://[::1]:1234');

    (globalThis as Record<string, unknown>)['window'] = {
      location: {
        protocol: 'https:',
        host: 'notes.example.com',
        hostname: 'notes.example.com',
        port: '',
      },
    };
    expect(getSameOriginWsUrl()).toBe('wss://notes.example.com/ws');

    (globalThis as Record<string, unknown>)['window'] = {
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost', port: '5173' },
    };
    expect(getSameOriginWsUrl()).toBeNull();
  });

  it('splits isNativeTauriApp, isDesktopTauri, and isAndroidTauri and prevents Android from invoking desktop-only Postgres host IPC', async () => {
    // 1. Standard browser
    (globalThis as Record<string, unknown>)['window'] = {
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/135.0' },
    };
    expect(isNativeTauriApp()).toBe(false);
    expect(isDesktopTauri()).toBe(false);
    expect(isAndroidTauri()).toBe(false);
    expect(isDesktopApp()).toBe(false);

    // 2. Windows Desktop Tauri
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI_INTERNALS__: {},
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    };
    expect(isNativeTauriApp()).toBe(true);
    expect(isDesktopTauri()).toBe(true);
    expect(isAndroidTauri()).toBe(false);
    expect(isDesktopApp()).toBe(true);

    tauriMocks.invoke.mockResolvedValueOnce({ state: 'running' });
    expect(await hostStart()).toEqual({ state: 'running' });
    expect(tauriMocks.invoke).toHaveBeenCalledWith('host_start', undefined);
    tauriMocks.invoke.mockReset();

    // 3. Android APK Tauri
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI_INTERNALS__: {},
      navigator: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
      },
    };
    expect(isNativeTauriApp()).toBe(true);
    expect(isAndroidTauri()).toBe(true);
    expect(isDesktopTauri()).toBe(false);
    expect(isDesktopApp()).toBe(false);

    // Android CAN load server config via invokeDesktop
    tauriMocks.invoke.mockResolvedValueOnce({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: 'https://notes.example.com',
      onboardingCompleted: true,
    });
    const cfg = await desktopGetConfig();
    expect(cfg.activeServerUrl).toBe('https://notes.example.com');
    expect(tauriMocks.invoke).toHaveBeenCalledWith('desktop_get_config', undefined);
    tauriMocks.invoke.mockReset();

    // Android NEVER invokes desktop-only local Postgres host controls
    expect(await hostGetStatus()).toBeNull();
    expect(await hostStart()).toBeNull();
    expect(tauriMocks.invoke).not.toHaveBeenCalled();
  });

  it('hydrates native desktop config before /health probes and attaches native Bearer token on apiFetch and realtime WS', async () => {
    const storage = new Map<string, string>();
    (globalThis as Record<string, unknown>)['window'] = {
      __TAURI_INTERNALS__: {},
      location: { origin: 'http://tauri.localhost', search: '' },
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    };

    tauriMocks.invoke.mockResolvedValueOnce({
      ...DEFAULT_DESKTOP_CONFIG,
      activeServerUrl: 'https://notes.yesson.test',
      onboardingCompleted: true,
    });

    const hydrated = await ensureNativeConfigHydrated();
    expect(hydrated.activeServerUrl).toBe('https://notes.yesson.test');
    expect(getConfiguredServerOrigin()).toBe('https://notes.yesson.test');

    // Store native session Bearer token and verify apiFetch + resolveRealtimeAuthToken use it
    setNativeSessionToken('native-session-token.hmacsig', 'https://notes.yesson.test');
    expect(getNativeSessionToken('https://notes.yesson.test')).toBe('native-session-token.hmacsig');
    expect(resolveRealtimeAuthToken()).toBe('native-session-token.hmacsig');

    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    await apiFetch(
      'https://notes.yesson.test/internal/pages',
      { method: 'POST', body: JSON.stringify({ title: 'Synced' }) },
      mockFetch as unknown as typeof fetch,
    );

    // Must NOT call /api/auth/csrf when native Bearer token is attached; sends Authorization: Bearer
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, initArg] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const headersObj = initArg.headers as Record<string, string>;
    expect(headersObj['Authorization']).toBe('Bearer native-session-token.hmacsig');

    // Third-party URLs must NEVER receive the native Bearer token
    mockFetch.mockClear();
    await apiFetch(
      'https://thirdparty.example.org/webhook',
      { method: 'GET' },
      mockFetch as unknown as typeof fetch,
    );
    const [, thirdPartyInit] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(thirdPartyInit?.headers).toBeUndefined();

    // Clearing token restores cookie-session fallback
    clearNativeSessionToken('https://notes.yesson.test');
    expect(resolveRealtimeAuthToken()).toBe('cookie-session');
    setConfiguredServerOrigin(null);
  });

  it('resolves startup_picker gate transitions and parses server URL + QR payloads cleanly', () => {
    expect(
      resolveAuthGateState({
        serverOnline: false,
        session: null,
        mfaStatus: null,
        bootstrapStatus: null,
        serverRequiresAuth: false,
        explicitAuthRouteRequested: false,
        requireStartupModeChoice: true,
        explicitLocalOnlyOptIn: false,
      }),
    ).toBe('startup_picker');

    expect(
      resolveAuthGateState({
        serverOnline: false,
        session: null,
        mfaStatus: null,
        bootstrapStatus: null,
        serverRequiresAuth: false,
        explicitAuthRouteRequested: false,
        requireStartupModeChoice: true,
        explicitLocalOnlyOptIn: true,
      }),
    ).toBe('local_offline');

    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: null,
        mfaStatus: null,
        bootstrapStatus: null,
        serverRequiresAuth: false,
        explicitAuthRouteRequested: false,
        explicitStartupPickerRequested: true,
      }),
    ).toBe('startup_picker');

    expect(parseServerConnectPayload('  https://notes.example.com/  ')).toEqual({
      url: 'https://notes.example.com',
      wsUrl: null,
    });
    expect(
      parseServerConnectPayload(
        JSON.stringify({ url: 'https://notes.example.com/', wsUrl: 'wss://notes.example.com/ws/' }),
      ),
    ).toEqual({
      url: 'https://notes.example.com',
      wsUrl: 'wss://notes.example.com/ws',
    });
    expect(() => parseServerConnectPayload('ftp://invalid.example.com')).toThrow();
  });
});
