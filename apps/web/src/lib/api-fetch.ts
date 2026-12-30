import {
  CSRF_HEADER_NAME,
  getCsrfTokenFromCookie,
  isFirstPartyApiUrl,
  resolveFirstPartyApiOrigin,
} from './csrf';
import { getNativeSessionToken } from './server-config';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const cachedCsrfTokensByOrigin = new Map<string, string>();
const inFlightCsrfFetchByOrigin = new Map<string, Promise<string | null>>();

function getNativeOrGlobalFetch(): typeof fetch {
  return globalThis.fetch.bind(globalThis);
}

/**
 * Clears cached cross-origin CSRF tokens (call on sign-out, server switch, or in tests).
 */
export function clearCachedCsrfTokens(origin?: string): void {
  if (origin) {
    const key = origin.toLowerCase();
    cachedCsrfTokensByOrigin.delete(key);
    inFlightCsrfFetchByOrigin.delete(key);
  } else {
    cachedCsrfTokensByOrigin.clear();
    inFlightCsrfFetchByOrigin.clear();
  }
}

/**
 * Resolves a valid CSRF token for `targetOrigin`:
 * 1. For same-origin requests, prefers the live `yesson_csrf` cookie.
 * 2. Checks the per-origin in-memory cache (essential for cross-origin Tauri WebView -> API).
 * 3. Fetches & caches a signed token via `GET <origin>/api/auth/csrf` with `credentials: 'include'`.
 */
export async function resolveCsrfTokenForOrigin(
  targetOrigin: string,
  fetchImpl: typeof fetch = getNativeOrGlobalFetch(),
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const key = targetOrigin.toLowerCase();
  const isSameOrigin =
    typeof window !== 'undefined' &&
    Boolean(window.location?.origin) &&
    window.location.origin.toLowerCase() === key;

  if (!options.forceRefresh) {
    if (isSameOrigin) {
      const fromCookie = getCsrfTokenFromCookie();
      if (fromCookie) {
        cachedCsrfTokensByOrigin.set(key, fromCookie);
        return fromCookie;
      }
    }
    const cached = cachedCsrfTokensByOrigin.get(key);
    if (cached) {
      return cached;
    }
  } else {
    cachedCsrfTokensByOrigin.delete(key);
  }

  const existingPromise = inFlightCsrfFetchByOrigin.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  const csrfUrl = targetOrigin ? `${targetOrigin}/api/auth/csrf` : '/api/auth/csrf';
  const promise = (async (): Promise<string | null> => {
    try {
      const res = await fetchImpl(csrfUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const fromHeader =
        typeof res.headers?.get === 'function'
          ? res.headers.get(CSRF_HEADER_NAME)?.trim()
          : undefined;
      let token = fromHeader || null;
      if (!token) {
        try {
          const body = (await res.json()) as { csrf_token?: unknown };
          if (typeof body.csrf_token === 'string' && body.csrf_token.trim().length > 0) {
            token = body.csrf_token.trim();
          }
        } catch {
          // ignore non-JSON body
        }
      }
      if (token) {
        cachedCsrfTokensByOrigin.set(key, token);
      }
      return token;
    } catch {
      return null;
    } finally {
      inFlightCsrfFetchByOrigin.delete(key);
    }
  })();

  inFlightCsrfFetchByOrigin.set(key, promise);
  return promise;
}

function isReplayableBody(body: BodyInit | null | undefined): boolean {
  if (body === undefined || body === null) return true;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return false;
  return true;
}

function hasHeaderCaseInsensitive(headersInit: HeadersInit | undefined, name: string): boolean {
  if (!headersInit) return false;
  const lower = name.toLowerCase();
  if (headersInit instanceof Headers) return headersInit.has(name);
  if (Array.isArray(headersInit)) {
    return headersInit.some(([k]) => k.toLowerCase() === lower);
  }
  return Object.keys(headersInit).some((k) => k.toLowerCase() === lower);
}

function withAddedHeader(
  headersInit: HeadersInit | undefined,
  name: string,
  value: string,
): HeadersInit {
  if (!headersInit) return { [name]: value };
  if (headersInit instanceof Headers) {
    const next = new Headers(headersInit);
    next.set(name, value);
    return next;
  }
  if (Array.isArray(headersInit)) {
    return [...headersInit.filter(([k]) => k.toLowerCase() !== name.toLowerCase()), [name, value]];
  }
  return { ...headersInit, [name]: value };
}

/**
 * Unified first-party API fetch helper (BUG-038):
 * - Always attaches `credentials: 'include'` on first-party API calls (never leaking cookies to third-party origins).
 * - Automatically attaches `X-CSRF-Token` on mutating requests, supporting both same-origin cookies
 *   and cross-origin `/api/auth/csrf` token caching (e.g. Tauri `tauri://localhost` -> remote server).
 * - Retries once with a refreshed CSRF token if the server rejects a stale token with HTTP 403.
 */
export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  fetchImpl: typeof fetch = getNativeOrGlobalFetch(),
): Promise<Response> {
  const firstParty = isFirstPartyApiUrl(input);
  if (!firstParty) {
    return fetchImpl(input, init);
  }

  const method = (
    init?.method ??
    (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
  ).toUpperCase();

  let resolvedHeaders: HeadersInit | undefined =
    init?.headers ??
    (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);

  const credentials: RequestCredentials = init?.credentials ?? 'include';
  const targetOrigin = resolveFirstPartyApiOrigin(input);

  const hadExplicitAuth = hasHeaderCaseInsensitive(resolvedHeaders, 'authorization');
  const nativeBearerToken = hadExplicitAuth ? null : getNativeSessionToken(targetOrigin);
  if (nativeBearerToken) {
    resolvedHeaders = withAddedHeader(
      resolvedHeaders,
      'Authorization',
      `Bearer ${nativeBearerToken}`,
    );
  }

  const isMutating = MUTATING_METHODS.has(method);
  const hadExplicitCsrf = hasHeaderCaseInsensitive(resolvedHeaders, CSRF_HEADER_NAME);

  if (isMutating && !hadExplicitCsrf && !nativeBearerToken) {
    const token = await resolveCsrfTokenForOrigin(targetOrigin, fetchImpl);
    if (token) {
      resolvedHeaders = withAddedHeader(resolvedHeaders, CSRF_HEADER_NAME, token);
    }
  }

  const response = await fetchImpl(input, {
    ...init,
    credentials,
    ...(resolvedHeaders !== undefined ? { headers: resolvedHeaders } : {}),
  });

  // Update cache if server rotated/returned X-CSRF-Token header
  const returnedToken =
    typeof response.headers?.get === 'function'
      ? response.headers.get(CSRF_HEADER_NAME)?.trim()
      : undefined;
  if (returnedToken) {
    cachedCsrfTokensByOrigin.set(targetOrigin.toLowerCase(), returnedToken);
  }

  // Retry once on CSRF rejection if body is safely replayable
  if (response.status === 403 && isMutating && !hadExplicitCsrf && isReplayableBody(init?.body)) {
    let looksLikeCsrfError = false;
    try {
      const cloned = response.clone();
      const body = (await cloned.json()) as { code?: string; message?: string };
      const text = `${body.code ?? ''} ${body.message ?? ''}`.toLowerCase();
      looksLikeCsrfError = text.includes('csrf');
    } catch {
      // non-JSON 403; do not assume CSRF failure
    }
    if (looksLikeCsrfError) {
      const refreshed = await resolveCsrfTokenForOrigin(targetOrigin, fetchImpl, {
        forceRefresh: true,
      });
      if (refreshed) {
        const retryHeaders = withAddedHeader(resolvedHeaders, CSRF_HEADER_NAME, refreshed);
        return fetchImpl(input, {
          ...init,
          credentials,
          headers: retryHeaders,
        });
      }
    }
  }

  return response;
}
