import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react-swc';
import { defineConfig, type Plugin } from 'vite';
import { buildYessonServiceWorkerSource } from './src/lib/pwa-sw-template';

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
 * bypasses all dynamic API/auth/health/WS routes (network-only), and serves `/index.html`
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

      const swSource = buildYessonServiceWorkerSource(revision, assets);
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

const WEB_PKG_VERSION = (() => {
  try {
    const pkgPath = path.resolve(import.meta.dirname, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '2.2.0';
  } catch {
    return '2.2.0';
  }
})();

export default defineConfig({
  define: {
    __YESSON_APP_VERSION__: JSON.stringify(WEB_PKG_VERSION),
  },
  plugins: [react(), tailwindcss(), yessonPwaServiceWorkerPlugin()],
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
  server: {
    port: 5173,
    proxy: createDevProxyConfig(),
  },
});
