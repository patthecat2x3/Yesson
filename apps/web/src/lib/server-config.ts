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

let memoryServerOrigin: string | null = null;
let memoryWsUrl: string | null = null;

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
 * Derives the same-origin `/ws` WebSocket endpoint when the web/PWA client is served
 * through a single-origin reverse proxy or LAN gateway (excluding Vite dev `:5173`).
 */
export function getSameOriginWsUrl(): string | null {
  if (typeof window === 'undefined' || !window.location?.host) return null;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return null;
  if (window.location.port === '5173') return null;
  const wsProtocol = proto === 'https:' ? 'wss:' : 'ws:';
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
