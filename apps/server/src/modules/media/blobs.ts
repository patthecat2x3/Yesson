import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  type BlobAsset,
  BlobAssetSchema,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import {
  buildContentAddressedKey,
  type BlobRange,
  type BlobStore,
} from '@yesson/storage';
import type { Kysely } from 'kysely';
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
]);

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

export function isUntrustedActiveContent(mimeType: string, filename: string): boolean {
  const normalizedMime = normalizeMimeType(mimeType);
  if (UNTRUSTED_ACTIVE_MIME_TYPES.has(normalizedMime)) {
    return true;
  }
  if (normalizedMime.includes('svg') || normalizedMime.includes('html') || normalizedMime.includes('javascript')) {
    return true;
  }
  const ext = path.extname(filename).toLowerCase();
  if (UNTRUSTED_ACTIVE_EXTENSIONS.has(ext)) {
    return true;
  }
  return false;
}

export function buildSafeServeHeaders(
  asset: Pick<BlobAsset, 'mime_type' | 'original_filename' | 'sha256'>,
  options: { forceDownload?: boolean } = {},
): Record<string, string> {
  const safeName = sanitizeFilename(asset.original_filename);
  const mime = normalizeMimeType(asset.mime_type);
  const untrusted = isUntrustedActiveContent(mime, safeName);

  const canRenderInline =
    !options.forceDownload &&
    !untrusted &&
    (SAFE_INLINE_MIME_TYPES.has(mime) ||
      SAFE_INLINE_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)));

  const disposition = canRenderInline
    ? `inline; filename="${safeName}"`
    : `attachment; filename="${safeName}"`;

  const csp = untrusted
    ? "default-src 'none'; sandbox"
    : "default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; object-src 'self'";

  return {
    'Content-Type': mime,
    'Content-Disposition': disposition,
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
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

function toBlobAsset(row: BlobAssetRow, deduplicated?: boolean): BlobAsset {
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
    url: `/internal/blobs/${row.id}`,
    ...(deduplicated !== undefined ? { deduplicated } : {}),
  });
}

export interface StreamUploadInput {
  workspaceId: string;
  originalFilename: string;
  mimeType: string;
  createdBy?: string | null;
  stream: NodeJS.ReadableStream;
}

export class BlobAssetService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly blobStore: BlobStore,
  ) {}

  /**
   * Streams an arbitrarily large upload to a temporary file while computing its SHA-256
   * digest and exact byte length (no artificial size cap per R1), deduplicates in BlobStore
   * via content-addressed SHA-256 keys, and persists workspace-scoped ownership in `blob_asset`.
   */
  async uploadStream(input: StreamUploadInput): Promise<BlobAsset> {
    if (!isUuidV7(input.workspaceId)) {
      throw new HttpError(400, 'validation_error', 'workspace_id must be a valid UUIDv7');
    }
    if (input.createdBy && !isUuidV7(input.createdBy)) {
      throw new HttpError(400, 'validation_error', 'created_by must be a valid UUIDv7');
    }

    const safeFilename = sanitizeFilename(input.originalFilename);
    const mimeType = normalizeMimeType(input.mimeType);

    const tmpPath = path.join(os.tmpdir(), `yesson-upload-${randomUUID()}.tmp`);
    const hash = createHash('sha256');
    let byteSize = 0;

    try {
      const writer = createWriteStream(tmpPath);

      await new Promise<void>((resolve, reject) => {
        input.stream.on('data', (chunk: Buffer | Uint8Array | string) => {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
          hash.update(buf);
          byteSize += buf.byteLength;
        });

        input.stream.on('error', (err) => {
          writer.destroy();
          reject(err);
        });
        writer.on('error', reject);
        writer.on('finish', resolve);

        input.stream.pipe(writer);
      });

      const sha256 = hash.digest('hex');
      const storageKey = buildContentAddressedKey(sha256);

      const existingMeta = await this.blobStore.head(storageKey);
      const deduplicated = existingMeta !== null;

      if (!deduplicated) {
        const readStream = Readable.toWeb(createReadStream(tmpPath)) as ReadableStream<Uint8Array>;
        await this.blobStore.put(storageKey, readStream, {
          contentType: mimeType,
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
          mime_type: mimeType,
          byte_size: byteSize,
          created_by: input.createdBy ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return toBlobAsset(inserted, deduplicated);
    } finally {
      await rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  async getAssetById(assetId: string, workspaceId?: string): Promise<BlobAsset | null> {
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
    return row ? toBlobAsset(row) : null;
  }

  async openAssetStream(
    asset: BlobAsset,
    range?: BlobRange,
  ): Promise<ReadableStream<Uint8Array>> {
    return this.blobStore.get(asset.storage_key, range);
  }
}
