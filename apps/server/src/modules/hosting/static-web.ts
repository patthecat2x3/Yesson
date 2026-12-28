import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import { createApiError } from '@yesson/contracts';
import type { FastifyInstance, FastifyReply } from 'fastify';

/**
 * Backend API, protocol, and control-plane path prefixes that must NEVER fall
 * back to the SPA `index.html` document (always returning JSON 404 on miss).
 */
const RESERVED_BACKEND_PREFIXES = [
  '/api',
  '/internal',
  '/v1',
  '/scim',
  '/oauth',
  '/host-admin',
  '/docs',
  '/public',
  '/public-data',
  '/pages',
  '/workspaces',
  '/export',
  '/health',
  '/openapi.json',
  '/ws',
] as const;

/**
 * File extensions that represent discrete static assets rather than client-side
 * SPA navigation routes. A missing asset returns 404 instead of `index.html`.
 */
const STATIC_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.map',
  '.json',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.wasm',
  '.xml',
  '.txt',
  '.pdf',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
]);

export interface RegisterStaticWebDistOptions {
  /** Absolute path to the built `apps/web/dist` directory. */
  webDistDir: string;
  /** Optional isolated usercontent origin allowed for img/media/connect in SPA CSP. */
  usercontentOrigin?: string;
}

export function isReservedBackendPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase();
  return RESERVED_BACKEND_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function buildSpaContentSecurityPolicy(usercontentOrigin?: string): string {
  const extraOrigin = usercontentOrigin ? ` ${usercontentOrigin}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https:${extraOrigin}`,
    `media-src 'self' blob: https:${extraOrigin}`,
    "font-src 'self' data:",
    `connect-src 'self' ws: wss:${extraOrigin}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'self' blob: data: https:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function buildServiceWorkerContentSecurityPolicy(usercontentOrigin?: string): string {
  const extraOrigin = usercontentOrigin ? ` ${usercontentOrigin}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    `connect-src 'self' ws: wss:${extraOrigin}`,
    "object-src 'none'",
  ].join('; ');
}

function applyStaticAssetHeaders(
  reply: FastifyReply,
  filePath: string,
  rootDir: string,
  spaCsp: string,
  swCsp: string,
): void {
  const rel = path.relative(rootDir, filePath).replace(/\\/g, '/').toLowerCase();
  const base = path.basename(rel);

  if (rel === 'sw.js' || base === 'sw.js') {
    reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
    reply.header('Service-Worker-Allowed', '/');
    reply.header('Content-Type', 'application/javascript; charset=utf-8');
    reply.header('Content-Security-Policy', swCsp);
  } else if (rel === 'manifest.webmanifest' || base.endsWith('.webmanifest')) {
    reply.header('Cache-Control', 'no-cache, must-revalidate');
    reply.header('Content-Type', 'application/manifest+json; charset=utf-8');
  } else if (rel === 'index.html' || base.endsWith('.html')) {
    reply.header('Cache-Control', 'no-cache, must-revalidate');
    reply.header('Content-Security-Policy', spaCsp);
  } else if (rel.startsWith('assets/')) {
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    reply.header('Cache-Control', 'public, max-age=3600');
  }
}

function decodePathnameSafe(rawUrl: string): string | null {
  const rawPath = rawUrl.split('?')[0] ?? '/';
  if (rawPath.includes('\0') || rawPath.includes('\\')) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  const segments = decoded.split('/');
  if (segments.some((seg) => seg === '..')) {
    return null;
  }
  return decoded.startsWith('/') ? decoded : `/${decoded}`;
}

function resolveContainedFile(rootRealPath: string, pathname: string): string | null {
  const trimmed = pathname.replace(/^\/+/, '');
  if (!trimmed || trimmed.endsWith('/')) {
    return null;
  }
  const candidate = path.resolve(rootRealPath, trimmed);
  if (!candidate.startsWith(`${rootRealPath}${path.sep}`)) {
    return null;
  }
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) {
      return null;
    }
    const realCandidate = fs.realpathSync(candidate);
    if (!realCandidate.startsWith(`${rootRealPath}${path.sep}`)) {
      return null;
    }
    return path.relative(rootRealPath, realCandidate).replace(/\\/g, '/');
  } catch {
    return null;
  }
}

function isExplicitAssetPath(pathname: string): boolean {
  const ext = path.extname(pathname).toLowerCase();
  return ext.length > 0 && STATIC_ASSET_EXTENSIONS.has(ext);
}

/**
 * Registers MIT `@fastify/static` for single-node production web serving (`SERVE_WEB_DIST=true`).
 *
 * - Validates `webDistDir` + `index.html` fail-closed at startup.
 * - Uses `@fastify/static` with `serve: false` + `reply.sendFile(...)` inside the
 *   Fastify not-found handler so every registered API, auth, public, and `/host-admin/*`
 *   route matches first without altering `HTTP_ROUTE_MANIFEST`.
 * - Enforces explicit cache policies for `sw.js`, `manifest.webmanifest`, `index.html`,
 *   and immutable hashed `/assets/*`, plus SPA fallback strictly for non-API navigation paths.
 */
export async function registerStaticWebDist(
  app: FastifyInstance,
  options: RegisterStaticWebDistOptions,
): Promise<{ rootDir: string }> {
  const resolvedRoot = path.resolve(options.webDistDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(
      `SERVE_WEB_DIST=true requires an existing web dist directory at "${resolvedRoot}". Run "pnpm --filter @yesson/web build" or set WEB_DIST_DIR.`,
    );
  }
  const rootRealPath = fs.realpathSync(resolvedRoot);
  const indexPath = path.join(rootRealPath, 'index.html');
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    throw new Error(
      `SERVE_WEB_DIST=true requires "${indexPath}" to exist. Run "pnpm --filter @yesson/web build" first.`,
    );
  }

  const spaCsp = buildSpaContentSecurityPolicy(options.usercontentOrigin);
  const swCsp = buildServiceWorkerContentSecurityPolicy(options.usercontentOrigin);

  await app.register(fastifyStatic, {
    root: rootRealPath,
    serve: false,
    decorateReply: true,
    dotfiles: 'ignore',
    etag: true,
    lastModified: true,
    cacheControl: false,
    setHeaders: (reply, filePath) => {
      applyStaticAssetHeaders(reply, filePath, rootRealPath, spaCsp, swCsp);
    },
  });

  app.setNotFoundHandler((request, reply) => {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return reply.status(404).send(
        createApiError(404, 'not_found', `Route ${request.method} ${request.url} not found`, {
          requestId: request.id,
        }),
      );
    }

    const pathname = decodePathnameSafe(request.url);
    if (!pathname || isReservedBackendPath(pathname)) {
      return reply.status(404).send(
        createApiError(404, 'not_found', `Route ${request.method} ${request.url} not found`, {
          requestId: request.id,
        }),
      );
    }

    if (pathname === '/' || pathname === '/index.html') {
      return reply.code(200).sendFile('index.html');
    }

    const containedRelPath = resolveContainedFile(rootRealPath, pathname);
    if (containedRelPath) {
      return reply.code(200).sendFile(containedRelPath);
    }

    if (isExplicitAssetPath(pathname)) {
      return reply.status(404).send(
        createApiError(404, 'not_found', `Static asset ${pathname} not found`, {
          requestId: request.id,
        }),
      );
    }

    // Client-side SPA route fallback (e.g. /graph, /inbox, /hosting, /page/<id>)
    return reply.code(200).sendFile('index.html');
  });

  return { rootDir: rootRealPath };
}
