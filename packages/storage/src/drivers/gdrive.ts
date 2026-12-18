import { hashBytesSha256, streamToBytes, validateBlobKey } from '../keys.js';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  type BlobMeta,
  type BlobRange,
  type BlobStore,
} from '../types.js';

export interface GDriveBlobStoreOptions {
  folderId?: string;
  accessToken?: string;
  getAccessToken?: () => Promise<string> | string;
  apiBaseUrl?: string;
  uploadBaseUrl?: string;
  fetchFn?: typeof fetch;
}

interface DriveFileResource {
  id: string;
  name?: string;
  mimeType?: string;
  size?: string;
  appProperties?: Record<string, string>;
}

interface DriveFileListResponse {
  files?: DriveFileResource[];
  nextPageToken?: string;
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  contentType: string,
  bytes: Uint8Array,
): { boundary: string; body: Uint8Array } {
  const boundary = 'yesson_gdrive_boundary_7f9a3c2e';
  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--\r\n`);

  const body = new Uint8Array(preamble.byteLength + bytes.byteLength + epilogue.byteLength);
  body.set(preamble, 0);
  body.set(bytes, preamble.byteLength);
  body.set(epilogue, preamble.byteLength + bytes.byteLength);
  return { boundary, body };
}

export class GDriveBlobStore implements BlobStore {
  private readonly folderId: string;
  private readonly accessToken?: string;
  private readonly getAccessTokenFn?: () => Promise<string> | string;
  private readonly apiBaseUrl: string;
  private readonly uploadBaseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: GDriveBlobStoreOptions) {
    this.folderId = options.folderId?.trim() || 'root';
    if (options.accessToken !== undefined) {
      this.accessToken = options.accessToken;
    }
    if (options.getAccessToken !== undefined) {
      this.getAccessTokenFn = options.getAccessToken;
    }
    this.apiBaseUrl = (options.apiBaseUrl ?? 'https://www.googleapis.com/drive/v3').replace(
      /\/+$/,
      '',
    );
    this.uploadBaseUrl = (
      options.uploadBaseUrl ?? 'https://www.googleapis.com/upload/drive/v3'
    ).replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private async resolveToken(): Promise<string> {
    if (this.getAccessTokenFn) {
      const token = await this.getAccessTokenFn();
      if (token) {
        return token;
      }
    }
    if (this.accessToken) {
      return this.accessToken;
    }
    throw new Error(
      'GDriveBlobStore requires an accessToken or getAccessToken callback (or BLOB_STORE_GDRIVE_ACCESS_TOKEN)',
    );
  }

  private async findFileByKey(safeKey: string): Promise<DriveFileResource | null> {
    const token = await this.resolveToken();
    const q = [
      `'${escapeDriveQueryLiteral(this.folderId)}' in parents`,
      'trashed = false',
      `appProperties has { key='yessonKey' and value='${escapeDriveQueryLiteral(safeKey)}' }`,
    ].join(' and ');

    const url = new URL(`${this.apiBaseUrl}/files`);
    url.searchParams.set('q', q);
    url.searchParams.set('fields', 'files(id,name,mimeType,size,appProperties)');
    url.searchParams.set('pageSize', '1');

    const res = await this.fetchFn(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Drive lookup failed (${res.status}): ${text}`);
    }
    const payload = (await res.json()) as DriveFileListResponse;
    return payload.files?.[0] ?? null;
  }

  async put(key: string, body: ReadableStream<Uint8Array>, meta: BlobMeta): Promise<void> {
    const safeKey = validateBlobKey(key);
    const bytes = await streamToBytes(body);
    const actualSha256 = hashBytesSha256(bytes);

    if (meta.sha256 && actualSha256 !== meta.sha256.toLowerCase()) {
      throw new BlobIntegrityError(
        `SHA-256 mismatch for "${key}": expected ${meta.sha256}, got ${actualSha256}`,
      );
    }
    if (bytes.byteLength !== meta.contentLength) {
      throw new BlobIntegrityError(
        `Content length mismatch for "${key}": expected ${meta.contentLength}, got ${bytes.byteLength}`,
      );
    }

    const token = await this.resolveToken();
    const existing = await this.findFileByKey(safeKey);

    const appProperties: Record<string, string> = {
      yessonKey: safeKey,
      sha256: actualSha256,
      contentLength: String(bytes.byteLength),
      ...(meta.originalFilename !== undefined ? { originalFilename: meta.originalFilename } : {}),
    };

    const metadata: Record<string, unknown> = existing
      ? {
          name: safeKey,
          mimeType: meta.contentType,
          appProperties,
        }
      : {
          name: safeKey,
          parents: [this.folderId],
          mimeType: meta.contentType,
          appProperties,
        };

    const { boundary, body: multipartBody } = buildMultipartRelatedBody(
      metadata,
      meta.contentType,
      bytes,
    );

    const endpoint = existing
      ? `${this.uploadBaseUrl}/files/${encodeURIComponent(existing.id)}?uploadType=multipart`
      : `${this.uploadBaseUrl}/files?uploadType=multipart`;

    const res = await this.fetchFn(endpoint, {
      method: existing ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.byteLength),
      },
      body: multipartBody,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Drive upload failed (${res.status}): ${text}`);
    }
  }

  async get(key: string, range?: BlobRange): Promise<ReadableStream<Uint8Array>> {
    const safeKey = validateBlobKey(key);
    const file = await this.findFileByKey(safeKey);
    if (!file) {
      throw new BlobNotFoundError(key);
    }

    const token = await this.resolveToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (range !== undefined) {
      headers['Range'] = `bytes=${range.start}-${range.end !== undefined ? range.end : ''}`;
    }

    const res = await this.fetchFn(
      `${this.apiBaseUrl}/files/${encodeURIComponent(file.id)}?alt=media`,
      {
        method: 'GET',
        headers,
      },
    );

    if (res.status === 404) {
      throw new BlobNotFoundError(key);
    }
    if (!res.ok && res.status !== 206) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Drive download failed (${res.status}): ${text}`);
    }

    if (res.body) {
      return res.body as ReadableStream<Uint8Array>;
    }

    const arrayBuf = await res.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
  }

  async head(key: string): Promise<BlobMeta | null> {
    const safeKey = validateBlobKey(key);
    const file = await this.findFileByKey(safeKey);
    if (!file) {
      return null;
    }

    const props = file.appProperties ?? {};
    const contentLength = Number(props['contentLength'] ?? file.size ?? 0);
    const originalFilename = props['originalFilename'];
    return {
      contentType: file.mimeType ?? 'application/octet-stream',
      contentLength: Number.isFinite(contentLength) ? contentLength : 0,
      sha256: props['sha256'] ?? '',
      ...(originalFilename !== undefined ? { originalFilename } : {}),
    };
  }

  async delete(key: string): Promise<void> {
    const safeKey = validateBlobKey(key);
    const file = await this.findFileByKey(safeKey);
    if (!file) {
      return;
    }

    const token = await this.resolveToken();
    const res = await this.fetchFn(`${this.apiBaseUrl}/files/${encodeURIComponent(file.id)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Drive delete failed (${res.status}): ${text}`);
    }
  }

  async *list(prefix: string): AsyncIterable<string> {
    const normalizedPrefix = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
    const token = await this.resolveToken();
    let pageToken: string | undefined;

    do {
      const url = new URL(`${this.apiBaseUrl}/files`);
      url.searchParams.set(
        'q',
        `'${escapeDriveQueryLiteral(this.folderId)}' in parents and trashed = false`,
      );
      url.searchParams.set('fields', 'nextPageToken,files(id,name,appProperties)');
      url.searchParams.set('pageSize', '1000');
      if (pageToken !== undefined) {
        url.searchParams.set('pageToken', pageToken);
      }

      const res = await this.fetchFn(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Google Drive list failed (${res.status}): ${text}`);
      }

      const payload = (await res.json()) as DriveFileListResponse;
      for (const file of payload.files ?? []) {
        const key = file.appProperties?.['yessonKey'] ?? file.name;
        if (key && (!normalizedPrefix || key.startsWith(normalizedPrefix))) {
          yield key;
        }
      }
      pageToken = payload.nextPageToken;
    } while (pageToken !== undefined);
  }
}
