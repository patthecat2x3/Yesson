import type { UploadedMediaAsset } from '@yesson/editor';
import { useEffect, useState } from 'react';
import { useServerMediaSource } from './server-media';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { isDesktopTauri } from './desktop-bridge';

const DB_NAME = 'yesson-local-blobs-v1';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

export const LOCAL_BLOB_SCHEME = 'local-blob://';

const EXTENSION_MIME_MAP: Record<string, string> = {
  // Images
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  // Video
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  avi: 'video/x-msvideo',
  // Audio
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/opus',
  // Documents
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
};

/**
 * Resolves a reliable MIME type for dropped/selected files, falling back to
 * filename extension when Windows Explorer supplies an empty `file.type`
 * (common for `.mkv`, `.mov`, `.webp`, `.avif`, `.heic`, `.flac`, `.m4v`).
 */
export function inferMediaMimeType(file: Pick<File, 'name' | 'type'>): string {
  const declared = (file.type || '').trim().toLowerCase();
  if (declared && declared !== 'application/octet-stream') {
    return declared;
  }
  const name = (file.name || '').trim().toLowerCase();
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > -1 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx + 1);
    const mapped = EXTENSION_MIME_MAP[ext];
    if (mapped) return mapped;
  }
  return declared || 'application/octet-stream';
}

export function isLocalBlobUri(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith(LOCAL_BLOB_SCHEME);
}

export function extractLocalBlobSha256(uri: string): string | null {
  if (!isLocalBlobUri(uri)) return null;
  const candidate = uri.slice(LOCAL_BLOB_SCHEME.length).split(/[/?#]/)[0] ?? '';
  return /^[0-9a-f]{64}$/.test(candidate) ? candidate : null;
}

/** Pure-JS fallback SHA-256 for non-secure HTTP LAN origins where `crypto.subtle` is absent. */
function sha256FallbackHex(bytes: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(W[i - 15]!, 7) ^ rotr(W[i - 15]!, 18) ^ (W[i - 15]! >>> 3);
      const s1 = rotr(W[i - 2]!, 17) ^ rotr(W[i - 2]!, 19) ^ (W[i - 2]! >>> 10);
      W[i] = (W[i - 16]! + s0 + W[i - 7]! + s1) >>> 0;
    }

    let a = H[0]!;
    let b = H[1]!;
    let c = H[2]!;
    let d = H[3]!;
    let e = H[4]!;
    let f = H[5]!;
    let g = H[6]!;
    let hh = H[7]!;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + K[i]! + W[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0]! + a) >>> 0;
    H[1] = (H[1]! + b) >>> 0;
    H[2] = (H[2]! + c) >>> 0;
    H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0;
    H[5] = (H[5]! + f) >>> 0;
    H[6] = (H[6]! + g) >>> 0;
    H[7] = (H[7]! + hh) >>> 0;
  }

  return Array.from(H, (n) => n.toString(16).padStart(8, '0')).join('');
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (
    typeof crypto !== 'undefined' &&
    crypto.subtle &&
    typeof crypto.subtle.digest === 'function'
  ) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // Fall through to pure-JS implementation
    }
  }
  return sha256FallbackHex(new Uint8Array(buffer));
}

export interface StoredLocalBlobRecord {
  sha256: string;
  blob: Blob;
  mimeType: string;
  filename: string;
  byteSize: number;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openBlobDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'sha256' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error('Failed to open local blob IndexedDB'));
      };
    });
  }
  return dbPromise;
}

/** Resets cached DB handle (used in unit tests). */
export function __resetLocalBlobStoreForTests(): void {
  for (const entry of resolvedUrlCache.values()) {
    if (entry.revokeTimer !== null) {
      clearTimeout(entry.revokeTimer);
    }
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // ignore
    }
  }
  resolvedUrlCache.clear();
  inflightResolutions.clear();
  dbPromise = null;
}

export async function putIndexedDbBlob(file: File): Promise<UploadedMediaAsset> {
  const mimeType = inferMediaMimeType(file);
  const filename = file.name || 'upload.bin';
  const buffer = await file.arrayBuffer();
  const sha256 = await computeSha256Hex(buffer);
  const storedBlob = new Blob([buffer], { type: mimeType });
  const uri = `${LOCAL_BLOB_SCHEME}${sha256}`;

  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredLocalBlobRecord = {
        sha256,
        blob: storedBlob,
        mimeType,
        filename,
        byteSize: buffer.byteLength,
        createdAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store local blob'));
      tx.onabort = () => reject(tx.error ?? new Error('Local blob transaction aborted'));
    });

    // Warm the resolved ObjectURL cache immediately so rendering has 0ms flicker.
    if (
      !resolvedUrlCache.has(uri) &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      resolvedUrlCache.set(uri, {
        objectUrl: URL.createObjectURL(storedBlob),
        refCount: 0,
        revokeTimer: null,
      });
    }

    return {
      id: `local-blob-${sha256}`,
      url: uri,
      filename,
      mimeType,
      byteSize: buffer.byteLength,
    };
  } catch {
    // Last-resort in-memory fallback if IndexedDB is disabled in private mode.
    const fallbackUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(storedBlob)
        : '';
    return {
      id: `local-${sha256.slice(0, 16)}`,
      url: fallbackUrl,
      filename,
      mimeType,
      byteSize: buffer.byteLength,
    };
  }
}

export async function getIndexedDbBlob(sha256: string): Promise<StoredLocalBlobRecord | null> {
  try {
    const db = await openBlobDb();
    return await new Promise<StoredLocalBlobRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(sha256);
      req.onsuccess = () => resolve((req.result as StoredLocalBlobRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local blob'));
    });
  } catch {
    return null;
  }
}

export async function deleteIndexedDbBlob(sha256: string): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(sha256);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete local blob'));
    });
  } catch {
    // ignore
  }
}

interface CachedBlobEntry {
  objectUrl: string;
  refCount: number;
  revokeTimer: ReturnType<typeof setTimeout> | null;
}

const resolvedUrlCache = new Map<string, CachedBlobEntry>();
const inflightResolutions = new Map<string, Promise<string>>();

/**
 * Resolves a persistent `local-blob://<sha256>` URI into a live runtime `blob:` URL
 * backed by IndexedDB. Non-`local-blob://` URLs pass through untouched.
 */
export async function resolveLocalBlobUrl(uri: string): Promise<string> {
  if (!isLocalBlobUri(uri)) return uri;

  const cached = resolvedUrlCache.get(uri);
  if (cached) {
    if (cached.revokeTimer !== null) {
      clearTimeout(cached.revokeTimer);
      cached.revokeTimer = null;
    }
    return cached.objectUrl;
  }

  const inflight = inflightResolutions.get(uri);
  if (inflight) return inflight;

  const sha256 = extractLocalBlobSha256(uri);
  if (!sha256) return '';

  const promise = (async () => {
    const record = await getIndexedDbBlob(sha256);
    if (!record || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return '';
    }
    const existing = resolvedUrlCache.get(uri);
    if (existing) return existing.objectUrl;
    const objectUrl = URL.createObjectURL(record.blob);
    resolvedUrlCache.set(uri, {
      objectUrl,
      refCount: 0,
      revokeTimer: null,
    });
    return objectUrl;
  })().finally(() => {
    inflightResolutions.delete(uri);
  });

  inflightResolutions.set(uri, promise);
  return promise;
}

function retainLocalBlobUri(uri: string): void {
  const entry = resolvedUrlCache.get(uri);
  if (!entry) return;
  if (entry.revokeTimer !== null) {
    clearTimeout(entry.revokeTimer);
    entry.revokeTimer = null;
  }
  entry.refCount += 1;
}

function releaseLocalBlobUri(uri: string): void {
  const entry = resolvedUrlCache.get(uri);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount === 0 && entry.revokeTimer === null) {
    // Grace period prevents flicker when switching tabs or re-ordering blocks
    entry.revokeTimer = setTimeout(() => {
      const latest = resolvedUrlCache.get(uri);
      if (latest && latest.refCount === 0) {
        resolvedUrlCache.delete(uri);
        try {
          URL.revokeObjectURL(latest.objectUrl);
        } catch {
          // ignore
        }
      }
    }, 30_000);
  }
}

/**
 * React hook that resolves `local-blob://<sha256>` URIs transparently for `<img>`, `<video>`,
 * `<audio>`, `<iframe>`, and `<a href>` elements while passing HTTP(S) and `yesson-blob://`
 * URLs straight through with zero overhead.
 */
export function useResolvedMediaUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? '').trim();
  const isLocal = isLocalBlobUri(trimmed);
  const initial = isLocal ? (resolvedUrlCache.get(trimmed)?.objectUrl ?? '') : trimmed;
  const [resolved, setResolved] = useState<string>(initial);

  useEffect(() => {
    if (!trimmed) {
      setResolved('');
      return;
    }
    if (!isLocalBlobUri(trimmed)) {
      setResolved(trimmed);
      return;
    }

    let cancelled = false;
    const cached = resolvedUrlCache.get(trimmed);
    if (cached) {
      retainLocalBlobUri(trimmed);
      setResolved(cached.objectUrl);
      return () => {
        releaseLocalBlobUri(trimmed);
      };
    }

    void resolveLocalBlobUrl(trimmed).then((url) => {
      if (cancelled) return;
      if (url) {
        retainLocalBlobUri(trimmed);
      }
      setResolved(url);
    });

    return () => {
      cancelled = true;
      releaseLocalBlobUri(trimmed);
    };
  }, [trimmed]);

  // Same-origin locations pass through; files on another server need the session to load.
  return useServerMediaSource(resolved) ?? '';
}

interface TauriLocalBlobPutResult {
  id: string;
  uri: string;
  sha256: string;
  mimeType: string;
  byteSize: number;
  filename: string;
}

async function putTauriLocalBlob(file: File, mimeType: string): Promise<UploadedMediaAsset | null> {
  if (!isDesktopTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await invoke<TauriLocalBlobPutResult>('local_blob_put', bytes, {
      headers: {
        'x-mime-type': mimeType,
        'x-filename': encodeURIComponent(file.name || 'upload.bin'),
      },
    });
    if (result && typeof result.uri === 'string' && result.uri.length > 0) {
      return {
        id: result.id,
        url: result.uri,
        filename: result.filename || file.name || 'upload.bin',
        mimeType: result.mimeType || mimeType,
        byteSize: result.byteSize ?? bytes.byteLength,
      };
    }
  } catch {
    // Fall through to IndexedDB storage if running in mocked desktop E2E or unavailable command
  }
  return null;
}

export interface UploadWorkspaceMediaOptions {
  workspaceId?: string | undefined;
  apiBaseUrl?: string | undefined;
}

/**
 * Unified persistent media upload router for ALL editor, cover/icon, database, and comment uploads:
 * 1. Connected self-hosted server -> `POST /internal/blobs`
 * 2. Desktop Local-Only (Tauri v2) -> `local_blob_put` (`yesson-blob://` / `http://yesson-blob.localhost/`)
 * 3. Web/PWA Local-Only -> IndexedDB `yesson-local-blobs-v1` (`local-blob://<sha256>`)
 */
export async function uploadWorkspaceMedia(
  file: File,
  options: UploadWorkspaceMediaOptions = {},
): Promise<UploadedMediaAsset> {
  const mimeType = inferMediaMimeType(file);
  const filename = file.name || 'upload.bin';
  const workspaceId = options.workspaceId?.trim();
  const apiBaseUrl = options.apiBaseUrl ?? '';

  if (workspaceId) {
    try {
      const endpoint = `${apiBaseUrl}/internal/blobs?workspace_id=${encodeURIComponent(workspaceId)}&filename=${encodeURIComponent(filename)}`;
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': mimeType,
          'x-workspace-id': workspaceId,
          'x-filename': encodeURIComponent(filename),
        },
        body: file,
      });
      if (res.ok) {
        const asset = await parseJsonResponse<{
          id: string;
          url: string;
          original_filename: string;
          mime_type: string;
          byte_size: number;
        }>(res);
        return {
          id: asset.id,
          url: `${apiBaseUrl}${asset.url}`,
          filename: asset.original_filename || filename,
          mimeType: asset.mime_type || mimeType,
          byteSize: asset.byte_size ?? file.size,
        };
      }
    } catch {
      // Offline / local-only fallback below
    }
  }

  const desktopAsset = await putTauriLocalBlob(file, mimeType);
  if (desktopAsset) {
    return desktopAsset;
  }

  return putIndexedDbBlob(file);
}
