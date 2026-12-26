import { getServerRootUrl } from './server-config';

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

function isFirstPartyApiUrl(input: RequestInfo | URL): boolean {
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

let csrfInterceptorInstalled = false;

/**
 * Installs a lightweight fetch wrapper that attaches the signed `X-CSRF-Token`
 * double-submit header from the `yesson_csrf` cookie on first-party mutating requests.
 * Never leaks the CSRF token to third-party origins.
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

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (
      init?.method ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    if (!MUTATING_METHODS.has(method) || !isFirstPartyApiUrl(input)) {
      return nativeFetch(input, init);
    }

    const token = getCsrfTokenFromCookie();
    if (!token) {
      return nativeFetch(input, init);
    }

    const headers = new Headers(
      init?.headers ??
        (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined),
    );
    if (!headers.has(CSRF_HEADER_NAME)) {
      headers.set(CSRF_HEADER_NAME, token);
    }

    return nativeFetch(input, {
      ...init,
      headers,
    });
  };
}
