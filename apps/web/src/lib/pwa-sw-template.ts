/**
 * Generates the first-party offline-first PWA Service Worker source (`dist/sw.js`).
 *
 * Security & Cross-Device Sync Rules (`ADR-0016` §3):
 * - Immediately bypasses (network-only) all dynamic API, auth, health, WS, admin, and OpenAPI routes
 *   so `CacheFirst` NEVER caches stale API/session/health responses.
 * - Purges legacy `yesson-app-assets` and `yesson-api-read-cache` caches on `activate`.
 * - Only caches precached shell/static assets and SPA `/index.html` offline navigation fallback.
 */
export function buildYessonServiceWorkerSource(
  revision: string,
  precacheUrls: readonly string[],
): string {
  const uniquePrecache = Array.from(new Set(['/', '/index.html', ...precacheUrls]));
  return `/* Yesson Offline-First PWA Service Worker (${revision}) */
const SHELL_CACHE = 'yesson-shell-${revision}';
const ASSET_CACHE = 'yesson-static-${revision}';
const LEGACY_CACHES = new Set(['yesson-app-assets', 'yesson-api-read-cache']);
const IS_NATIVE_TAURI_ORIGIN = (() => {
  try {
    const loc = self.location;
    const protocol = loc.protocol || (loc.origin ? new URL(loc.origin).protocol : '');
    const hostname = loc.hostname || (loc.origin ? new URL(loc.origin).hostname : '');
    return (
      protocol === 'tauri:' ||
      hostname === 'tauri.localhost' ||
      hostname.endsWith('.tauri.localhost')
    );
  } catch {
    return false;
  }
})();
const PRECACHE_URLS = ${JSON.stringify(uniquePrecache, null, 2)};
const NETWORK_ONLY_PATHS = [
  /^\\/internal(?:\\/|$)/,
  /^\\/api(?:\\/|$)/,
  /^\\/v1(?:\\/|$)/,
  /^\\/host-admin(?:\\/|$)/,
  /^\\/scim(?:\\/|$)/,
  /^\\/oauth(?:\\/|$)/,
  /^\\/health$/,
  /^\\/ws(?:\\/|$)/,
  /^\\/openapi\\.json$/,
];
const NAV_DENYLIST = [...NETWORK_ONLY_PATHS, /^\\/docs(?:\\/|$)/];

self.addEventListener('install', (event) => {
  if (IS_NATIVE_TAURI_ORIGIN) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(async (cache) => {
        // Batch precache requests to avoid saturating single-threaded preview servers
        const batchSize = 12;
        for (let i = 0; i < PRECACHE_URLS.length; i += batchSize) {
          const slice = PRECACHE_URLS.slice(i, i + batchSize);
          await Promise.all(
            slice.map(async (url) => {
              const res = await fetch(url, { cache: 'reload' });
              if (res.ok) {
                await cache.put(url, res);
              }
            }),
          );
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  if (IS_NATIVE_TAURI_ORIGIN) {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(keys.filter((k) => k.startsWith('yesson-')).map((k) => caches.delete(k))),
        )
        .then(() => self.registration?.unregister?.())
        .catch(() => {}),
    );
    return;
  }
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                LEGACY_CACHES.has(k) ||
                (k.startsWith('yesson-shell-') && k !== SHELL_CACHE) ||
                (k.startsWith('yesson-static-') && k !== ASSET_CACHE),
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (IS_NATIVE_TAURI_ORIGIN) return;
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-only bypass: NEVER cache API, auth, health, WS, admin, or OpenAPI responses
  if (NETWORK_ONLY_PATHS.some((rx) => rx.test(url.pathname))) {
    return;
  }

  // Navigation requests -> NetworkFirst with offline /index.html shell fallback
  if (request.mode === 'navigate') {
    if (NAV_DENYLIST.some((rx) => rx.test(url.pathname))) return;
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(async () => {
          const cached =
            (await caches.match('/index.html', { ignoreVary: true })) ||
            (await caches.match('/', { ignoreVary: true }));
          return cached || Response.error();
        }),
    );
    return;
  }

  // Precached shell & static assets only -> CacheFirst (w/ pathname + ignoreVary fallback)
  event.respondWith(
    (async () => {
      const cached =
        (await caches.match(request, { ignoreVary: true })) ||
        (await caches.match(url.pathname, { ignoreVary: true }));
      if (cached) {
        return cached;
      }
      try {
        const res = await fetch(request);
        const contentType = (res.headers && res.headers.get('content-type')) || '';
        if (res.ok && !contentType.toLowerCase().includes('application/json')) {
          const copy = res.clone();
          void caches.open(ASSET_CACHE).then((c) => c.put(url.pathname, copy));
        }
        return res;
      } catch {
        return Response.error();
      }
    })(),
  );
});
`;
}
