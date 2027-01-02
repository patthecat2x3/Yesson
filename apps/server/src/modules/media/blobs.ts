import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { type BlobAsset, BlobAssetSchema, createUuidV7, isUuidV7 } from '@yesson/contracts';
import { buildWorkspaceContentAddressedKey, type BlobRange, type BlobStore } from '@yesson/storage';
import { type Kysely, sql } from 'kysely';
import type { BlobAssetRow, Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';

const UNTRUSTED_ACTIVE_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/ecmascript',
  'text/xml',
  'application/xml',
  'text/xsl',
  'application/x-shockwave-flash',
  'application/vnd.microsoft.portable-executable',
  'application/x-dosexec',
  'application/x-msdownload',
  'application/x-elf',
  'application/x-mach-binary',
  'application/x-executable',
  'application/x-shellscript',
  'application/x-sh',
  'application/wasm',
  'application/java-archive',
]);

const UNTRUSTED_ACTIVE_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.xml',
  '.xsl',
  '.swf',
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.ps1',
  '.sh',
  '.elf',
  '.dmg',
  '.jar',
  '.wasm',
  '.vbs',
  '.scr',
  '.hta',
]);

const SNIFF_HEADER_MAX_BYTES = 4096;

export type SniffedContentCategory =
  'untrusted_active' | 'untrusted_executable' | 'safe_media' | 'archive';

export interface SniffedMagicResult {
  mimeType: string;
  category: SniffedContentCategory;
}

function startsWithBytes(buf: Buffer, bytes: readonly number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function decodeHeaderPrefixForTextSniff(header: Buffer): string {
  // Handle UTF-16 LE/BE BOMs so obfuscated HTML/SVG cannot evade UTF-8 checks
  if (header.length >= 2 && header[0] === 0xff && header[1] === 0xfe) {
    return header.subarray(2).toString('utf16le');
  }
  if (header.length >= 2 && header[0] === 0xfe && header[1] === 0xff) {
    const swapped = Buffer.alloc(header.length - 2);
    for (let i = 2; i + 1 < header.length; i += 2) {
      swapped[i - 2] = header[i + 1]!;
      swapped[i - 1] = header[i]!;
    }
    return swapped.toString('utf16le');
  }
  const withoutUtf8Bom =
    header.length >= 3 && header[0] === 0xef && header[1] === 0xbb && header[2] === 0xbf
      ? header.subarray(3)
      : header;
  return withoutUtf8Bom.toString('utf8');
}

/**
 * Inspects leading magic bytes of an upload stream header to detect disguised
 * HTML, SVG, XML, executables (PE/ELF/Mach-O/WASM/shebang), Flash SWF, and
 * standard binary media signatures without buffering large payloads in RAM.
 */
export function sniffMagicBytes(header: Buffer): SniffedMagicResult | null {
  if (header.length === 0) return null;

  // 1. Executables & active binary formats (untrusted)
  if (startsWithBytes(header, [0x4d, 0x5a])) {
    return {
      mimeType: 'application/vnd.microsoft.portable-executable',
      category: 'untrusted_executable',
    };
  }
  if (startsWithBytes(header, [0x7f, 0x45, 0x4c, 0x46])) {
    return { mimeType: 'application/x-elf', category: 'untrusted_executable' };
  }
  if (
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(header, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(header, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(header, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return { mimeType: 'application/x-mach-binary', category: 'untrusted_executable' };
  }
  if (startsWithBytes(header, [0x00, 0x61, 0x73, 0x6d])) {
    return { mimeType: 'application/wasm', category: 'untrusted_executable' };
  }
  if (startsWithBytes(header, [0x23, 0x21])) {
    return { mimeType: 'application/x-shellscript', category: 'untrusted_executable' };
  }
  if (
    startsWithBytes(header, [0x46, 0x57, 0x53]) ||
    startsWithBytes(header, [0x43, 0x57, 0x53]) ||
    startsWithBytes(header, [0x5a, 0x57, 0x53])
  ) {
    return { mimeType: 'application/x-shockwave-flash', category: 'untrusted_active' };
  }

  // 2. Known safe binary media & archive formats
  if (startsWithBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0xff, 0xd8, 0xff])) {
    return { mimeType: 'image/jpeg', category: 'safe_media' };
  }
  if (
    startsWithBytes(header, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(header, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return { mimeType: 'image/gif', category: 'safe_media' };
  }
  if (
    header.length >= 12 &&
    startsWithBytes(header, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(header, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { mimeType: 'image/webp', category: 'safe_media' };
  }
  if (
    header.length >= 12 &&
    startsWithBytes(header, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(header, [0x57, 0x41, 0x56, 0x45], 8)
  ) {
    return { mimeType: 'audio/wav', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mimeType: 'application/pdf', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x42, 0x4d])) {
    return { mimeType: 'image/bmp', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x00, 0x00, 0x01, 0x00])) {
    return { mimeType: 'image/x-icon', category: 'safe_media' };
  }
  if (header.length >= 12 && startsWithBytes(header, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = header.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand === 'avif' || brand === 'avis') {
      return { mimeType: 'image/avif', category: 'safe_media' };
    }
    return { mimeType: 'video/mp4', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { mimeType: 'video/webm', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x4f, 0x67, 0x67, 0x53])) {
    return { mimeType: 'audio/ogg', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x66, 0x4c, 0x61, 0x43])) {
    return { mimeType: 'audio/flac', category: 'safe_media' };
  }
  if (
    startsWithBytes(header, [0x49, 0x44, 0x33]) ||
    startsWithBytes(header, [0xff, 0xfb]) ||
    startsWithBytes(header, [0xff, 0xf3]) ||
    startsWithBytes(header, [0xff, 0xf2])
  ) {
    return { mimeType: 'audio/mpeg', category: 'safe_media' };
  }
  if (startsWithBytes(header, [0x50, 0x4b, 0x03, 0x04])) {
    return { mimeType: 'application/zip', category: 'archive' };
  }
  if (startsWithBytes(header, [0x1f, 0x8b])) {
    return { mimeType: 'application/gzip', category: 'archive' };
  }

  // 3. Text-based active web/XML signatures (HTML, SVG, XML)
  const decoded = decodeHeaderPrefixForTextSniff(header)
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (decoded.length === 0) return null;
  const lower = decoded.toLowerCase();

  if (lower.startsWith('<svg') || (/^<\?xml\b/.test(lower) && /<svg[\s>]/i.test(lower))) {
    return { mimeType: 'image/svg+xml', category: 'untrusted_active' };
  }

  if (
    /^<!doctype\s+html\b/.test(lower) ||
    /^<(html|head|body|script|iframe|object|embed|style|meta|title|form|frameset|base|link)\b/.test(
      lower,
    ) ||
    (lower.startsWith('<!--') && /<(html|script|svg|iframe|body|head|object|embed)\b/i.test(lower))
  ) {
    return { mimeType: 'text/html', category: 'untrusted_active' };
  }

  if (/^<\?xml\b/.test(lower) || /^<!(doctype|entity|element)\b/.test(lower)) {
    return { mimeType: 'application/xml', category: 'untrusted_active' };
  }

  return null;
}

function isSafeInlineMime(mime: string): boolean {
  const normalized = normalizeMimeType(mime);
  return (
    SAFE_INLINE_MIME_TYPES.has(normalized) ||
    SAFE_INLINE_MIME_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

const SAFE_INLINE_MIME_PREFIXES = ['video/', 'audio/'];
const SAFE_INLINE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'application/pdf',
  'text/plain',
]);

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw.trim() || 'upload.bin');
  const cleaned = base
    .replace(/[\r\n\0"\\]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 255) : 'upload.bin';
}

export function normalizeMimeType(raw: string | undefined): string {
  if (!raw) {
    return 'application/octet-stream';
  }
  const base = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  return base || 'application/octet-stream';
}

export function isUntrustedActiveContent(
  mimeType: string,
  filename: string,
  sniffedMimeType?: string | null,
): boolean {
  const candidates = [normalizeMimeType(mimeType)];
  if (sniffedMimeType) {
    candidates.push(normalizeMimeType(sniffedMimeType));
  }
  for (const normalizedMime of candidates) {
    if (UNTRUSTED_ACTIVE_MIME_TYPES.has(normalizedMime)) {
      return true;
    }
    if (
      normalizedMime.includes('svg') ||
      normalizedMime.includes('html') ||
      normalizedMime.includes('javascript') ||
      normalizedMime.includes('executable') ||
      normalizedMime.includes('shellscript')
    ) {
      return true;
    }
  }
  const ext = path.extname(filename).toLowerCase();
  if (UNTRUSTED_ACTIVE_EXTENSIONS.has(ext)) {
    return true;
  }
  return false;
}

export function buildSafeServeHeaders(
  asset: Pick<BlobAsset, 'mime_type' | 'original_filename' | 'sha256'>,
  options: {
    forceDownload?: boolean;
    sniffedMimeType?: string | null;
    usercontentOrigin?: string;
  } = {},
): Record<string, string> {
  const safeName = sanitizeFilename(asset.original_filename);
  const mime = normalizeMimeType(asset.mime_type);
  const untrusted = isUntrustedActiveContent(mime, safeName, options.sniffedMimeType);
  const isPdfWithoutIsolatedOrigin = mime === 'application/pdf' && !options.usercontentOrigin;

  const canRenderInline =
    !options.forceDownload &&
    !untrusted &&
    !isPdfWithoutIsolatedOrigin &&
    (SAFE_INLINE_MIME_TYPES.has(mime) ||
      SAFE_INLINE_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)));

  const disposition = canRenderInline
    ? `inline; filename="${safeName}"`
    : `attachment; filename="${safeName}"`;

  const csp =
    untrusted || isPdfWithoutIsolatedOrigin
      ? "default-src 'none'; sandbox"
      : mime === 'application/pdf'
        ? "default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; object-src 'self'"
        : "default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; object-src 'none'";

  return {
    'Content-Type': mime,
    'Content-Disposition': disposition,
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...(options.usercontentOrigin ? { 'Cross-Origin-Resource-Policy': 'cross-origin' } : {}),
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: `"sha256-${asset.sha256}"`,
    'Accept-Ranges': 'bytes',
  };
}

export interface ParsedByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single HTTP `Range: bytes=...` header per RFC 9110 §14.1.2.
 * Returns `null` if no Range header is present, `'unsatisfiable'` if invalid/out of bounds,
 * or `{ start, end }` (inclusive) for a valid byte range.
 */
export function parseByteRangeHeader(
  rangeHeader: string | undefined,
  totalSize: number,
): ParsedByteRange | 'unsatisfiable' | null {
  if (!rangeHeader) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return 'unsatisfiable';
  }
  if (totalSize <= 0) {
    return 'unsatisfiable';
  }

  const startStr = match[1] ?? '';
  const endStr = match[2] ?? '';

  if (startStr === '' && endStr === '') {
    return 'unsatisfiable';
  }

  if (startStr === '') {
    // Suffix byte range: bytes=-N (last N bytes)
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return 'unsatisfiable';
    }
    const start = Math.max(0, totalSize - suffixLength);
    return { start, end: totalSize - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return 'unsatisfiable';
  }

  if (endStr === '') {
    return { start, end: totalSize - 1 };
  }

  const end = Math.min(Number(endStr), totalSize - 1);
  if (!Number.isSafeInteger(end) || end < start) {
    return 'unsatisfiable';
  }

  return { start, end };
}

export interface BlobUrlBuilderOptions {
  usercontentOrigin?: string;
  authSecret?: string;
  signedUrlTtlSeconds?: number;
  nowMs?: number;
  /** Operational temp-disk ceiling per upload stream (default 5 GiB; prevents runaway /tmp exhaustion). */
  maxUploadBytes?: number;
}

function toBlobAsset(
  row: BlobAssetRow,
  deduplicated?: boolean,
  urlOptions?: BlobUrlBuilderOptions,
): BlobAsset {
  const url =
    urlOptions?.usercontentOrigin && urlOptions?.authSecret
      ? buildSignedBlobUrl(
          {
            blobId: row.id,
            workspaceId: row.workspace_id,
            usercontentOrigin: urlOptions.usercontentOrigin,
            ...(urlOptions.signedUrlTtlSeconds !== undefined
              ? { expiresInSeconds: urlOptions.signedUrlTtlSeconds }
              : {}),
            ...(urlOptions.nowMs !== undefined ? { nowMs: urlOptions.nowMs } : {}),
          },
          urlOptions.authSecret,
        )
      : `/internal/blobs/${row.id}`;

  return BlobAssetSchema.parse({
    id: row.id,
    workspace_id: row.workspace_id,
    sha256: row.sha256,
    storage_key: row.storage_key,
    original_filename: row.original_filename,
    mime_type: row.mime_type,
    byte_size: Number(row.byte_size),
    created_by: row.created_by,
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    url,
    ...(deduplicated !== undefined ? { deduplicated } : {}),
  });
}

const BLOB_TOKEN_DOMAIN = 'yesson:blob-token:v1';
const DEFAULT_BLOB_TOKEN_TTL_SECONDS = 3600;
const BLOB_URL_SIG_DOMAIN = 'yesson:blob-url:v1';
const DEFAULT_BLOB_SIGNED_URL_TTL_SECONDS = 900;

export interface SignedBlobUrlParams {
  exp: string;
  sig: string;
}

/**
 * Generates short-lived HMAC-SHA256 `?exp=...&sig=...` query parameters bound to
 * `(blobId, workspaceId, exp)` for serving blobs from an isolated `USERCONTENT_ORIGIN`.
 */
export function signBlobUrlParams(
  input: { blobId: string; workspaceId: string; expiresInSeconds?: number; nowMs?: number },
  secret: string,
): SignedBlobUrlParams {
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const ttl = Math.max(
    1,
    Math.floor(input.expiresInSeconds ?? DEFAULT_BLOB_SIGNED_URL_TTL_SECONDS),
  );
  const exp = String(nowSec + ttl);
  const sig = createHmac('sha256', secret)
    .update(`${BLOB_URL_SIG_DOMAIN}:${input.blobId}:${input.workspaceId}:${exp}`)
    .digest('base64url');
  return { exp, sig };
}

/**
 * Constant-time verification of `?exp=...&sig=...` signed blob URL parameters.
 */
export function verifyBlobUrlSignature(
  input: { blobId: string; workspaceId: string; exp: string; sig: string; nowMs?: number },
  secret: string,
): boolean {
  if (!secret || !input.exp || !input.sig || !/^\d+$/.test(input.exp)) {
    return false;
  }
  const expSec = Number(input.exp);
  if (!Number.isSafeInteger(expSec)) {
    return false;
  }
  const expectedSig = createHmac('sha256', secret)
    .update(`${BLOB_URL_SIG_DOMAIN}:${input.blobId}:${input.workspaceId}:${input.exp}`)
    .digest('base64url');

  const providedBuf = Buffer.from(input.sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return false;
  }

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  return expSec > nowSec;
}

/**
 * Builds an HMAC-signed blob URL (`<USERCONTENT_ORIGIN?>/internal/blobs/<id>?exp=...&sig=...`).
 */
export function buildSignedBlobUrl(
  input: {
    blobId: string;
    workspaceId: string;
    usercontentOrigin?: string;
    expiresInSeconds?: number;
    nowMs?: number;
  },
  secret: string,
): string {
  const { exp, sig } = signBlobUrlParams(input, secret);
  const originPrefix = input.usercontentOrigin ? input.usercontentOrigin.replace(/\/+$/, '') : '';
  return `${originPrefix}/internal/blobs/${input.blobId}?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`;
}

export interface BlobAccessTokenPayload {
  bid: string;
  wid: string;
  exp: number;
}

/**
 * Generates an HMAC-SHA256 signed, time-limited access token scoped to a single
 * `(blobId, workspaceId)` pair so published pages and external viewers can load
 * specific authorized media without exposing private workspace blobs.
 */
export function signBlobAccessToken(
  input: { blobId: string; workspaceId: string; expiresInSeconds?: number; nowMs?: number },
  secret: string,
): string {
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const ttl = Math.max(1, Math.floor(input.expiresInSeconds ?? DEFAULT_BLOB_TOKEN_TTL_SECONDS));
  const payload: BlobAccessTokenPayload = {
    bid: input.blobId,
    wid: input.workspaceId,
    exp: nowSec + ttl,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(`${BLOB_TOKEN_DOMAIN}:${encodedPayload}`)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies a signed blob access token in constant time and confirms it matches
 * the requested `(blobId, workspaceId)` and has not expired.
 */
export function verifyBlobAccessToken(
  token: string,
  expected: { blobId: string; workspaceId: string; nowMs?: number },
  secret: string,
): boolean {
  if (!token || !secret) {
    return false;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf('.')) {
    return false;
  }
  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig) {
    return false;
  }

  const expectedSig = createHmac('sha256', secret)
    .update(`${BLOB_TOKEN_DOMAIN}:${encodedPayload}`)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<BlobAccessTokenPayload>;
    if (
      decoded.bid !== expected.blobId ||
      decoded.wid !== expected.workspaceId ||
      typeof decoded.exp !== 'number' ||
      !Number.isFinite(decoded.exp)
    ) {
      return false;
    }
    const nowSec = Math.floor((expected.nowMs ?? Date.now()) / 1000);
    return decoded.exp > nowSec;
  } catch {
    return false;
  }
}

const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB operational /tmp safety ceiling

export interface StreamUploadInput {
  workspaceId: string;
  originalFilename: string;
  mimeType: string;
  createdBy?: string | null;
  blockId?: string | null;
  maxUploadBytes?: number;
  stream: NodeJS.ReadableStream;
}

export class BlobAssetService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly blobStore: BlobStore,
    private readonly urlOptions: BlobUrlBuilderOptions = {},
  ) {}

  /**
   * Streams an upload to a temporary file while computing its SHA-256 digest,
   * exact byte length, operational temp-disk safety guard, and sniffing leading
   * magic bytes so disguised HTML/SVG/XML/executables cannot bypass
   * `isUntrustedActiveContent`. Deduplication is strictly scoped per workspace
   * (`workspaces/<workspaceId>/blobs/sha256/...`) to prevent cross-tenant oracles.
   */
  async uploadStream(input: StreamUploadInput): Promise<BlobAsset> {
    if (!isUuidV7(input.workspaceId)) {
      throw new HttpError(400, 'validation_error', 'workspace_id must be a valid UUIDv7');
    }
    if (input.createdBy && !isUuidV7(input.createdBy)) {
      throw new HttpError(400, 'validation_error', 'created_by must be a valid UUIDv7');
    }
    if (input.blockId && !isUuidV7(input.blockId)) {
      throw new HttpError(400, 'validation_error', 'block_id must be a valid UUIDv7');
    }

    const maxUploadBytes =
      input.maxUploadBytes ?? this.urlOptions.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
    const safeFilename = sanitizeFilename(input.originalFilename);
    const declaredMimeType = normalizeMimeType(input.mimeType);

    const tmpPath = path.join(os.tmpdir(), `yesson-upload-${randomUUID()}.tmp`);
    const hash = createHash('sha256');
    const sniffChunks: Buffer[] = [];
    let sniffBytesCollected = 0;
    let byteSize = 0;
    let writer: ReturnType<typeof createWriteStream> | null = null;
    let writerClosed: Promise<void> = Promise.resolve();

    try {
      const writeStream = createWriteStream(tmpPath);
      writer = writeStream;
      writerClosed = new Promise<void>((resolve) => {
        if (writeStream.closed) {
          resolve();
          return;
        }
        const done = (): void => resolve();
        writeStream.once('close', done);
        writeStream.once('error', done);
      });

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (err: unknown): void => {
          if (settled) return;
          settled = true;
          const unpipeable = input.stream as unknown as {
            unpipe?: (dest?: NodeJS.WritableStream) => void;
            pause?: () => void;
          };
          if (typeof unpipeable.unpipe === 'function') {
            unpipeable.unpipe(writeStream);
          }
          if (typeof unpipeable.pause === 'function') {
            unpipeable.pause();
          }
          writeStream.destroy();
          reject(err);
        };

        input.stream.on('data', (chunk: Buffer | Uint8Array | string) => {
          if (settled) return;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
          byteSize += buf.byteLength;
          if (byteSize > maxUploadBytes) {
            fail(
              new HttpError(
                413,
                'validation_error',
                `Upload exceeds maximum allowed size (${maxUploadBytes} bytes)`,
                { reason: 'payload_too_large', max_upload_bytes: maxUploadBytes },
              ),
            );
            return;
          }
          hash.update(buf);
          if (sniffBytesCollected < SNIFF_HEADER_MAX_BYTES) {
            const take = Math.min(buf.byteLength, SNIFF_HEADER_MAX_BYTES - sniffBytesCollected);
            if (take > 0) {
              sniffChunks.push(buf.subarray(0, take));
              sniffBytesCollected += take;
            }
          }
        });

        input.stream.on('error', fail);
        writeStream.on('error', fail);
        writeStream.on('finish', () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });

        input.stream.pipe(writeStream);
      });

      const headerBuf =
        sniffChunks.length > 0 ? Buffer.concat(sniffChunks, sniffBytesCollected) : Buffer.alloc(0);
      const sniffed = sniffMagicBytes(headerBuf);
      let effectiveMimeType = declaredMimeType;

      if (
        sniffed &&
        (sniffed.category === 'untrusted_active' || sniffed.category === 'untrusted_executable')
      ) {
        const declaredClaimsSafeInline =
          !isUntrustedActiveContent(declaredMimeType, safeFilename) &&
          isSafeInlineMime(declaredMimeType);
        if (declaredClaimsSafeInline) {
          throw new HttpError(
            415,
            'validation_error',
            `Uploaded content signature (${sniffed.mimeType}) does not match declared inline media type (${declaredMimeType})`,
            {
              reason: 'spoofed_magic_bytes',
              declared_mime: declaredMimeType,
              sniffed_mime: sniffed.mimeType,
            },
          );
        }
        effectiveMimeType = sniffed.mimeType;
      }

      const sha256 = hash.digest('hex');
      const storageKey = buildWorkspaceContentAddressedKey(input.workspaceId, sha256);

      // Workspace-scoped deduplication only (zero cross-tenant existence oracle)
      const [existingInWorkspace, existingMeta] = await Promise.all([
        this.db
          .selectFrom('blob_asset')
          .select('id')
          .where('workspace_id', '=', input.workspaceId)
          .where('sha256', '=', sha256)
          .where('storage_key', '=', storageKey)
          .limit(1)
          .executeTakeFirst(),
        this.blobStore.head(storageKey),
      ]);
      const deduplicated = existingInWorkspace !== undefined && existingMeta !== null;

      if (existingMeta === null) {
        const readStream = Readable.toWeb(createReadStream(tmpPath)) as ReadableStream<Uint8Array>;
        await this.blobStore.put(storageKey, readStream, {
          contentType: effectiveMimeType,
          contentLength: byteSize,
          sha256,
          originalFilename: safeFilename,
        });
      }

      const assetId = createUuidV7();
      const inserted = await this.db
        .insertInto('blob_asset')
        .values({
          id: assetId,
          workspace_id: input.workspaceId,
          sha256,
          storage_key: storageKey,
          original_filename: safeFilename,
          mime_type: effectiveMimeType,
          byte_size: byteSize,
          created_by: input.createdBy ?? null,
          block_id: input.blockId ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return toBlobAsset(inserted, deduplicated, this.urlOptions);
    } finally {
      if (writer && !writer.closed) {
        writer.destroy();
      }
      await Promise.race([writerClosed, new Promise<void>((resolve) => setTimeout(resolve, 1000))]);
      await rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  async getAssetById(assetId: string, workspaceId?: string): Promise<BlobAsset | null> {
    const record = await this.getAssetRecordById(assetId, workspaceId);
    return record ? record.asset : null;
  }

  async getAssetRecordById(
    assetId: string,
    workspaceId?: string,
  ): Promise<{ asset: BlobAsset; blockId: string | null } | null> {
    if (!isUuidV7(assetId)) {
      return null;
    }
    let query = this.db.selectFrom('blob_asset').selectAll().where('id', '=', assetId);
    if (workspaceId) {
      if (!isUuidV7(workspaceId)) {
        return null;
      }
      query = query.where('workspace_id', '=', workspaceId);
    }
    const row = await query.executeTakeFirst();
    if (!row) return null;
    return {
      asset: toBlobAsset(row, undefined, this.urlOptions),
      blockId: row.block_id ?? null,
    };
  }

  async isBlockActive(workspaceId: string, blockId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('block')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }

  async findExportJobForArchiveBlob(
    workspaceId: string,
    blobId: string,
  ): Promise<{ id: string; created_by: string | null } | null> {
    const row = await this.db
      .selectFrom('export_job')
      .select(['id', 'created_by'])
      .where('workspace_id', '=', workspaceId)
      .where('archive_blob_id', '=', blobId)
      .limit(1)
      .executeTakeFirst();
    return row ?? null;
  }

  /**
   * Verifies that `blobId` is directly owned by or referenced inside `targetBlockId`
   * (via `blob_asset.block_id`, `block.icon_cover`, `block.properties`, `yjs_doc`,
   * `yjs_update`, or `comment_message` attachments on that block).
   */
  async isBlobReferencedByBlock(
    workspaceId: string,
    blobId: string,
    targetBlockId: string,
    ownerBlockId: string | null,
  ): Promise<boolean> {
    if (ownerBlockId && ownerBlockId === targetBlockId) {
      const exists = await this.db
        .selectFrom('block')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', targetBlockId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();
      if (exists) return true;
    }

    const pattern = `%${blobId}%`;

    const blockMetaHit = await sql<{ id: string }>`
      SELECT id
      FROM block
      WHERE workspace_id = ${workspaceId}::uuid
        AND id = ${targetBlockId}::uuid
        AND deleted_at IS NULL
        AND (
          icon_cover::text ILIKE ${pattern}
          OR properties::text ILIKE ${pattern}
        )
      LIMIT 1
    `.execute(this.db);
    if (blockMetaHit.rows.length > 0) return true;

    const yjsDocHit = await sql<{ block_id: string }>`
      SELECT y.block_id
      FROM yjs_doc y
      INNER JOIN block b ON b.id = y.block_id AND b.workspace_id = y.workspace_id
      WHERE y.workspace_id = ${workspaceId}::uuid
        AND y.block_id = ${targetBlockId}::uuid
        AND b.deleted_at IS NULL
        AND position(convert_to(${blobId}, 'UTF8') in y.snapshot) > 0
      LIMIT 1
    `.execute(this.db);
    if (yjsDocHit.rows.length > 0) return true;

    const yjsUpdateHit = await sql<{ block_id: string }>`
      SELECT u.block_id
      FROM yjs_update u
      INNER JOIN block b ON b.id = u.block_id AND b.workspace_id = u.workspace_id
      WHERE u.workspace_id = ${workspaceId}::uuid
        AND u.block_id = ${targetBlockId}::uuid
        AND b.deleted_at IS NULL
        AND position(convert_to(${blobId}, 'UTF8') in u.update_blob) > 0
      LIMIT 1
    `.execute(this.db);
    if (yjsUpdateHit.rows.length > 0) return true;

    const commentHit = await sql<{ block_id: string }>`
      SELECT t.block_id
      FROM comment_message m
      INNER JOIN comment_thread t ON t.id = m.thread_id AND t.workspace_id = m.workspace_id
      INNER JOIN block b ON b.id = t.block_id AND b.workspace_id = t.workspace_id
      WHERE m.workspace_id = ${workspaceId}::uuid
        AND t.block_id = ${targetBlockId}::uuid
        AND b.deleted_at IS NULL
        AND m.attachments::text ILIKE ${pattern}
      LIMIT 1
    `.execute(this.db);
    return commentHit.rows.length > 0;
  }

  /**
   * True when `asset` is its uploader's current profile picture and `viewerId` shares an active
   * workspace with them. Requiring the uploader to be the profile owner means pointing a profile
   * at someone else's private blob grants nobody access to it.
   */
  async isAvatarVisibleTo(asset: BlobAsset, viewerId: string): Promise<boolean> {
    if (!asset.created_by) return false;
    const path = `/internal/blobs/${asset.id}`;
    const row = await this.db
      .selectFrom('user as owner')
      .innerJoin('workspace_member as owner_m', 'owner_m.user_id', 'owner.id')
      .innerJoin('workspace_member as viewer_m', 'viewer_m.workspace_id', 'owner_m.workspace_id')
      .select('owner.id')
      .where('owner.id', '=', asset.created_by)
      .where(sql<string>`split_part(owner.avatar_url, '?', 1)`, '=', path)
      .where('owner_m.status', '=', 'active')
      .where('viewer_m.user_id', '=', viewerId)
      .where('viewer_m.status', '=', 'active')
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  /** True while `asset` is registered as a custom emoji of its own workspace. */
  async isCustomEmoji(asset: BlobAsset): Promise<boolean> {
    const row = await this.db
      .selectFrom('workspace_custom_emojis')
      .select('id')
      .where('workspace_id', '=', asset.workspace_id)
      .where('media_url', '=', `/internal/blobs/${asset.id}`)
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * Finds all active (non-deleted) block IDs in `workspaceId` that own or
   * reference `blobId` (used to enforce page-level ACLs when `block_id` is omitted).
   */
  async findReferencingBlockIds(
    workspaceId: string,
    blobId: string,
    ownerBlockId: string | null,
  ): Promise<Set<string>> {
    const ids = new Set<string>();
    const pattern = `%${blobId}%`;

    const [ownerRow, blockMetaRes, yjsDocRes, yjsUpdateRes, commentRes] = await Promise.all([
      ownerBlockId
        ? this.db
            .selectFrom('block')
            .select('id')
            .where('workspace_id', '=', workspaceId)
            .where('id', '=', ownerBlockId)
            .where('deleted_at', 'is', null)
            .executeTakeFirst()
        : Promise.resolve(undefined),
      sql<{ id: string }>`
        SELECT id
        FROM block
        WHERE workspace_id = ${workspaceId}::uuid
          AND deleted_at IS NULL
          AND (
            icon_cover::text ILIKE ${pattern}
            OR properties::text ILIKE ${pattern}
          )
      `.execute(this.db),
      sql<{ block_id: string }>`
        SELECT y.block_id
        FROM yjs_doc y
        INNER JOIN block b ON b.id = y.block_id AND b.workspace_id = y.workspace_id
        WHERE y.workspace_id = ${workspaceId}::uuid
          AND b.deleted_at IS NULL
          AND position(convert_to(${blobId}, 'UTF8') in y.snapshot) > 0
      `.execute(this.db),
      sql<{ block_id: string }>`
        SELECT DISTINCT u.block_id
        FROM yjs_update u
        INNER JOIN block b ON b.id = u.block_id AND b.workspace_id = u.workspace_id
        WHERE u.workspace_id = ${workspaceId}::uuid
          AND b.deleted_at IS NULL
          AND position(convert_to(${blobId}, 'UTF8') in u.update_blob) > 0
      `.execute(this.db),
      sql<{ block_id: string }>`
        SELECT DISTINCT t.block_id
        FROM comment_message m
        INNER JOIN comment_thread t ON t.id = m.thread_id AND t.workspace_id = m.workspace_id
        INNER JOIN block b ON b.id = t.block_id AND b.workspace_id = t.workspace_id
        WHERE m.workspace_id = ${workspaceId}::uuid
          AND b.deleted_at IS NULL
          AND m.attachments::text ILIKE ${pattern}
      `.execute(this.db),
    ]);

    if (ownerRow) ids.add(ownerRow.id);
    for (const r of blockMetaRes.rows) ids.add(r.id);
    for (const r of yjsDocRes.rows) ids.add(r.block_id);
    for (const r of yjsUpdateRes.rows) ids.add(r.block_id);
    for (const r of commentRes.rows) ids.add(r.block_id);

    return ids;
  }

  async openAssetStream(asset: BlobAsset, range?: BlobRange): Promise<ReadableStream<Uint8Array>> {
    return this.blobStore.get(asset.storage_key, range);
  }
}
