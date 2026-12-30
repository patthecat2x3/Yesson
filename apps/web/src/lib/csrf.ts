import { getNativeSessionToken, getServerRootUrl } from './server-config';

export const CSRF_COOKIE_NAME = 'yesson_csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function getCsrfTokenFromCookie(cookieSource?: string): string | null {
  const raw =
    cookieSource !== undefined
      ? cookieSource
      : typeof document !== 'undefined'
        ? document.cookie
        : '';
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== CSRF_COOKIE_NAME) continue;
    const value = part.slice(eqIdx + 1).trim();
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

export function isFirstPartyApiUrl(input: RequestInfo | URL): boolean {
  const urlStr =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

  if (!urlStr) return false;
  if (urlStr.startsWith('/') && !urlStr.startsWith('//')) {
    return true;
  }

  try {
    const targetOrigin = new URL(urlStr).origin.toLowerCase();
    if (typeof window !== 'undefined' && window.location?.origin) {
      if (targetOrigin === window.location.origin.toLowerCase()) {
        return true;
      }
    }
    const serverRoot = getServerRootUrl();
    if (serverRoot) {
      const serverOrigin = new URL(serverRoot).origin.toLowerCase();
      if (targetOrigin === serverOrigin) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function resolveFirstPartyApiOrigin(input: RequestInfo | URL): string {
  const urlStr =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (urlStr.startsWith('/') && !urlStr.startsWith('//')) {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return '';
  }
  try {
    return new URL(urlStr).origin;
  } catch {
    return '';
  }
}

let csrfInterceptorInstalled = false;
let nativeFetchRef: typeof fetch | null = null;

/**
 * Installs a lightweight fetch wrapper that attaches `credentials: 'include'` and
 * the signed `X-CSRF-Token` double-submit header (from cookie or `/api/auth/csrf`
 * cache for cross-origin desktop clients) on first-party API requests.
 * Never leaks credentials or CSRF tokens to third-party origins.
 */
export function installCsrfFetchInterceptor(): void {
  if (
    csrfInterceptorInstalled ||
    typeof window === 'undefined' ||
    typeof window.fetch !== 'function'
  ) {
    return;
  }
  csrfInterceptorInstalled = true;
  const nativeFetch = window.fetch.bind(window);
  nativeFetchRef = nativeFetch;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!isFirstPartyApiUrl(input)) {
      return nativeFetch(input, init);
    }

    const method = (
      init?.method ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    const credentials: RequestCredentials = init?.credentials ?? 'include';
    const targetOrigin = resolveFirstPartyApiOrigin(input);
    const headers = new Headers(
      init?.headers ??
        (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined),
    );
    const nativeBearerToken = headers.has('Authorization')
      ? null
      : getNativeSessionToken(targetOrigin);
    if (nativeBearerToken) {
      headers.set('Authorization', `Bearer ${nativeBearerToken}`);
    }

    if (!MUTATING_METHODS.has(method)) {
      return nativeFetch(input, {
        ...init,
        credentials,
        ...(nativeBearerToken ? { headers } : {}),
      });
    }

    if (!headers.has(CSRF_HEADER_NAME) && !nativeBearerToken) {
      const isSameOrigin =
        Boolean(window.location?.origin) &&
        window.location.origin.toLowerCase() === targetOrigin.toLowerCase();
      let token = isSameOrigin ? getCsrfTokenFromCookie() : null;
      if (!token) {
        // Dynamically reuse api-fetch's per-origin token cache without circular top-level import
        const { resolveCsrfTokenForOrigin } = await import('./api-fetch');
        token = await resolveCsrfTokenForOrigin(targetOrigin, nativeFetch);
      }
      if (token) {
        headers.set(CSRF_HEADER_NAME, token);
      }
    }

    return nativeFetch(input, {
      ...init,
      credentials,
      headers,
    });
  };
}

export function getNativeFetchForInternalUse(): typeof fetch {
  return nativeFetchRef ?? globalThis.fetch.bind(globalThis);
}
