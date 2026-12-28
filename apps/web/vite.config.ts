import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react-swc';
import { defineConfig, type Plugin } from 'vite';

const PRECACHE_EXTS = new Set([
  '.js',
  '.css',
  '.html',
  '.ico',
  '.png',
  '.svg',
  '.woff2',
  '.webmanifest',
]);

function collectDistFiles(dir: string, rootDir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(full, rootDir, out);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (!PRECACHE_EXTS.has(ext)) continue;
      const rel = `/${path.relative(rootDir, full).replace(/\\/g, '/')}`;
      if (rel === '/sw.js') continue;
      out.push(rel);
    }
  }
  return out;
}

/**
 * Zero-dependency, 100% OSI first-party PWA Service Worker generator.
 * Precaches all built app-shell assets (`dist/sw.js`) for instant offline cold boot,
 * serves StaleWhileRevalidate static assets, NetworkFirst API read caching, and `/index.html`
 * SPA navigation fallback — without pulling `workbox-build` -> `browserslist` -> `caniuse-lite` (CC-BY-4.0).
 */
function yessonPwaServiceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'yesson-pwa-sw',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;
      const assets = collectDistFiles(outDir, outDir).sort();
      const revision = crypto
        .createHash('sha256')
        .update(assets.join('\n'))
        .digest('hex')
        .slice(0, 12);

      const swSource = `/* Yesson Offline-First PWA Service Worker (${revision}) */
const SHELL_CACHE = 'yesson-shell-${revision}';
const ASSET_CACHE = 'yesson-app-assets';
const API_CACHE = 'yesson-api-read-cache';
const PRECACHE_URLS = ${JSON.stringify(Array.from(new Set(['/', '/index.html', ...assets])), null, 2)};
const NAV_DENYLIST = [
  /^\\/api\\//,
  /^\\/v1\\//,
  /^\\/internal\\//,
  /^\\/host-admin\\//,
  /^\\/scim\\//,
  /^\\/docs\\//,
  /^\\/health$/,
  /^\\/openapi\\.json$/,
];

self.addEventListener('install', (event) => {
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
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('yesson-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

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

  // API read cache (NetworkFirst w/ 4s timeout)
  if (
    url.pathname.startsWith('/api/pages/') ||
    url.pathname.startsWith('/api/databases/') ||
    url.pathname.startsWith('/api/workspaces/')
  ) {
    event.respondWith(
      Promise.race([
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(API_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
      ]).catch(async () => {
        const cached =
          (await caches.match(request, { ignoreVary: true })) ||
          (await caches.match(url.pathname, { ignoreVary: true }));
        return cached || Response.error();
      }),
    );
    return;
  }

  // Precached shell & static assets -> CacheFirst (w/ pathname + ignoreVary fallback)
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
        if (res.ok) {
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
      fs.writeFileSync(path.join(outDir, 'sw.js'), swSource, 'utf8');
    },
  };
}

const DEFAULT_API_PROXY_TARGET = process.env['YESSON_API_PROXY_TARGET'] ?? 'http://127.0.0.1:3001';

export function createDevProxyConfig(target = DEFAULT_API_PROXY_TARGET) {
  const forward = { target, changeOrigin: true };
  return {
    '/api': forward,
    '/health': {
      ...forward,
      configure(proxy: {
        on: (
          event: string,
          handler: (
            err: Error,
            req: unknown,
            res: {
              headersSent?: boolean;
              writeHead?: (code: number, headers: Record<string, string>) => void;
              end?: (body: string) => void;
            },
          ) => void,
        ) => void;
      }) {
        proxy.on('error', (_err, _req, res) => {
          if (
            res &&
            !res.headersSent &&
            typeof res.writeHead === 'function' &&
            typeof res.end === 'function'
          ) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'offline', mode: 'local-offline' }));
          }
        });
      },
    },
    '/v1': forward,
    '/internal': forward,
    '/host-admin': forward,
    '/oauth': forward,
    '/scim': forward,
    '/docs': forward,
    '/openapi.json': forward,
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), yessonPwaServiceWorkerPlugin()],
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
  server: {
    port: 5173,
    proxy: createDevProxyConfig(),
  },
});
