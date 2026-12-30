export interface ServerProfile {
  id: string;
  name: string;
  url: string;
  wsUrl?: string | null;
  lastConnectedAt?: string | null;
}

const STORAGE_KEY_SERVER_URL = 'yesson.desktop.serverUrl';
const STORAGE_KEY_WS_URL = 'yesson.desktop.wsUrl';
const STORAGE_KEY_PROFILES = 'yesson.desktop.serverProfiles';
const STORAGE_KEY_NATIVE_TOKENS = 'yesson.native.sessionTokens.v1';
const STORAGE_KEY_STARTUP_MODE = 'yesson.startupMode.v1';

let memoryServerOrigin: string | null = null;
let memoryWsUrl: string | null = null;
const memoryNativeTokensByOrigin = new Map<string, string>();
const nativeTokenListeners = new Set<() => void>();

function notifyNativeTokenListeners(): void {
  for (const listener of nativeTokenListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

function normalizeTokenOriginKey(origin?: string | null): string {
  const candidate = origin ?? getConfiguredServerOrigin() ?? getServerRootUrl();
  if (!candidate || candidate.trim().length === 0) return '__same_origin__';
  try {
    return new URL(candidate).origin.toLowerCase();
  } catch {
    return candidate.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function readStoredNativeTokens(): Record<string, string> {
  const raw = readLocalStorage(STORAGE_KEY_NATIVE_TOKENS);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        out[k.toLowerCase()] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredNativeTokens(tokens: Record<string, string>): void {
  const entries = Object.entries(tokens).filter(([, v]) => v.trim().length > 0);
  if (entries.length === 0) {
    writeLocalStorage(STORAGE_KEY_NATIVE_TOKENS, null);
    return;
  }
  writeLocalStorage(STORAGE_KEY_NATIVE_TOKENS, JSON.stringify(Object.fromEntries(entries)));
}

/**
 * Retrieves the persisted native Bearer session token for the given (or active) server origin.
 * Only populated when the server explicitly returns a native session token to an allowlisted Tauri origin.
 */
export function getNativeSessionToken(origin?: string | null): string | null {
  const key = normalizeTokenOriginKey(origin);
  const inMemory = memoryNativeTokensByOrigin.get(key);
  if (inMemory) return inMemory;
  const stored = readStoredNativeTokens()[key];
  if (stored) {
    memoryNativeTokensByOrigin.set(key, stored);
    return stored;
  }
  return null;
}

/**
 * Stores or clears the native Bearer session token for the given (or active) server origin.
 */
export function setNativeSessionToken(token: string | null, origin?: string | null): void {
  const key = normalizeTokenOriginKey(origin);
  const stored = readStoredNativeTokens();
  const trimmed = token?.trim() ?? '';
  if (trimmed.length > 0) {
    memoryNativeTokensByOrigin.set(key, trimmed);
    stored[key] = trimmed;
  } else {
    memoryNativeTokensByOrigin.delete(key);
    delete stored[key];
  }
  writeStoredNativeTokens(stored);
  notifyNativeTokenListeners();
}

export function clearNativeSessionToken(origin?: string | null): void {
  if (origin !== undefined) {
    setNativeSessionToken(null, origin);
    return;
  }
  const activeKey = normalizeTokenOriginKey(null);
  memoryNativeTokensByOrigin.delete(activeKey);
  const stored = readStoredNativeTokens();
  delete stored[activeKey];
  writeStoredNativeTokens(stored);
  notifyNativeTokenListeners();
}

export function subscribeNativeSessionToken(listener: () => void): () => void {
  nativeTokenListeners.add(listener);
  return () => {
    nativeTokenListeners.delete(listener);
  };
}

/**
 * True when the user explicitly opted into Local-Only mode on this device
 * (via Startup Mode Picker or `?mode=local|offline`).
 */
export function getExplicitLocalOnlyOptIn(): boolean {
  const modeParam = readUrlQueryParam('mode');
  if (modeParam === 'local' || modeParam === 'offline') {
    return true;
  }
  return readLocalStorage(STORAGE_KEY_STARTUP_MODE) === 'local_only';
}

export function setExplicitLocalOnlyOptIn(enabled: boolean): void {
  writeLocalStorage(STORAGE_KEY_STARTUP_MODE, enabled ? 'local_only' : null);
}

export function isExplicitStartupPickerRequested(): boolean {
  const startupParam = readUrlQueryParam('startup');
  return startupParam === 'picker' || startupParam === 'connect';
}

function readLocalStorage(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeLocalStorage(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (value && value.trim().length > 0) {
      window.localStorage.setItem(key, value.trim());
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function getEnvVar(name: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const val = env?.[name];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

/**
 * Validates and normalizes any user-supplied self-hosted Yesson server URL.
 * Rejects non-HTTP(S) schemes and never falls back to a hardcoded cloud endpoint.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Server URL is required');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// self-hosted server URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must use http:// or https://');
  }
  if (!parsed.hostname) {
    throw new Error('Server URL must include a hostname or IP address');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function normalizeWsUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.trim().length === 0) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('WebSocket URL must be a valid ws:// or wss:// URL');
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error('WebSocket URL must use ws:// or wss://');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function readUrlQueryParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = new URLSearchParams(window.location.search).get(name);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function getConfiguredServerOrigin(): string | null {
  const queryApi = readUrlQueryParam('api');
  if (queryApi) {
    try {
      return normalizeServerUrl(queryApi);
    } catch {
      // Ignore malformed query param
    }
  }
  if (memoryServerOrigin !== null) return memoryServerOrigin;
  const stored = readLocalStorage(STORAGE_KEY_SERVER_URL);
  if (!stored) return null;
  try {
    const normalized = normalizeServerUrl(stored);
    memoryServerOrigin = normalized;
    return normalized;
  } catch {
    return null;
  }
}

export function getConfiguredWsUrl(): string | null {
  if (memoryWsUrl !== null) return memoryWsUrl;
  const stored = readLocalStorage(STORAGE_KEY_WS_URL);
  if (!stored) return null;
  try {
    const normalized = normalizeWsUrl(stored);
    memoryWsUrl = normalized;
    return normalized;
  } catch {
    return null;
  }
}

export function setConfiguredServerOrigin(origin: string | null, wsUrl?: string | null): void {
  const normalizedOrigin = origin && origin.trim().length > 0 ? normalizeServerUrl(origin) : null;
  const normalizedWs = normalizeWsUrl(wsUrl);
  memoryServerOrigin = normalizedOrigin;
  memoryWsUrl = normalizedWs;
  writeLocalStorage(STORAGE_KEY_SERVER_URL, normalizedOrigin);
  writeLocalStorage(STORAGE_KEY_WS_URL, normalizedWs);
}

/** Reset in-memory cache (primarily for unit tests). */
export function resetServerConfigCache(): void {
  memoryServerOrigin = null;
  memoryWsUrl = null;
  memoryNativeTokensByOrigin.clear();
}

/**
 * Root base URL for endpoints mounted directly on the server root (`/health`, `/v1/meta`, `/internal/*`).
 * In browser dev mode without a configured desktop server, uses same-origin root (`''`)
 * which Vite proxies directly to the API server without rewriting route prefixes.
 */
export function getServerRootUrl(): string {
  const configured = getConfiguredServerOrigin();
  if (configured) return configured;
  const envUrl = getEnvVar('VITE_API_BASE_URL');
  return envUrl ? envUrl.replace(/\/+$/, '').replace(/\/api$/, '') : '';
}

/**
 * Base URL for feature endpoints mounted under `/api/*` (`/api/pages`, `/api/workspaces`, etc.).
 */
export function getApiBaseUrl(): string {
  const configured = getConfiguredServerOrigin();
  if (configured) return `${configured}/api`;
  const envUrl = getEnvVar('VITE_API_BASE_URL');
  if (!envUrl) return '/api';
  const normalized = envUrl.replace(/\/+$/, '');
  return normalized.endsWith('/api') ? normalized : `${normalized}/api`;
}

/**
 * Derives the Hocuspocus realtime WebSocket URL from:
 * 1. Explicit desktop profile `wsUrl`
 * 2. `VITE_WS_URL` environment variable
 * 3. Configured self-hosted server origin (`ws:`/`wss:` on port 1234 when server runs on default `:3001`, else `/ws`)
 */
export function getDerivedWsUrl(): string | null {
  const explicit = getConfiguredWsUrl();
  if (explicit) return explicit;

  const envUrl = getEnvVar('VITE_WS_URL');
  if (envUrl) return envUrl;

  const configured = getConfiguredServerOrigin();
  if (!configured) return null;

  try {
    const parsed = new URL(configured);
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    if (parsed.port === '3001') {
      return `${wsProtocol}//${parsed.hostname}:1234`;
    }
    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${wsProtocol}//${parsed.host}${basePath}/ws`;
  } catch {
    return null;
  }
}

/**
 * Derives the same-origin WebSocket endpoint when the web/PWA client is served
 * directly from Yesson (`:3001` -> `:1234` Hocuspocus) or through a single-origin
 * reverse proxy / LAN gateway (`.../ws`), excluding Vite dev (`:5173`).
 */
export function getSameOriginWsUrl(): string | null {
  if (typeof window === 'undefined' || !window.location?.host) return null;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return null;
  const port = window.location.port;
  if (port === '5173' || window.location.host.endsWith(':5173')) return null;
  const wsProtocol = proto === 'https:' ? 'wss:' : 'ws:';
  if (port === '3001' || window.location.host.endsWith(':3001')) {
    const rawHost = window.location.hostname || window.location.host.replace(/:3001$/, '');
    const formattedHost =
      rawHost.includes(':') && !rawHost.startsWith('[') ? `[${rawHost}]` : rawHost;
    return `${wsProtocol}//${formattedHost}:1234`;
  }
  return `${wsProtocol}//${window.location.host}/ws`;
}

export function formatServerDisplayLabel(origin: string | null): string {
  if (!origin) return 'Local';
  try {
    const parsed = new URL(origin);
    return parsed.host || origin;
  } catch {
    return origin;
  }
}

export function loadLocalServerProfiles(): ServerProfile[] {
  const raw = readLocalStorage(STORAGE_KEY_PROFILES);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ServerProfile =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ServerProfile).id === 'string' &&
        typeof (item as ServerProfile).name === 'string' &&
        typeof (item as ServerProfile).url === 'string',
    );
  } catch {
    return [];
  }
}

export function saveLocalServerProfiles(profiles: readonly ServerProfile[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}
