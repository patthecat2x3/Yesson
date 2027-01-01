import { createHash } from 'node:crypto';
import { validateBlobKey } from '../keys.js';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  type BlobMeta,
  type BlobRange,
  type BlobStore,
} from '../types.js';

export interface GDriveOAuthCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenUrl?: string;
}

const DEFAULT_GDRIVE_RESUMABLE_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MiB
const DEFAULT_GDRIVE_RESUMABLE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB (multiple of 256 KiB)

export interface GDriveBlobStoreOptions {
  folderId?: string;
  accessToken?: string;
  oauth?: GDriveOAuthCredentials;
  getAccessToken?: () => Promise<string> | string;
  apiBaseUrl?: string;
  uploadBaseUrl?: string;
  resumableThresholdBytes?: number;
  resumableChunkSizeBytes?: number;
  fetchFn?: typeof fetch;
}

export interface GDriveQuotaSummary {
  limitBytes: number | null;
  usageBytes: number | null;
  usageInDriveBytes: number | null;
  usageInDriveTrashBytes: number | null;
  freeBytes: number | null;
  usedPercent: number | null;
}

export interface GDriveConnectivityProbeResult {
  ok: boolean;
  latencyMs: number;
  accountEmail: string | null;
  accountDisplayName: string | null;
  folderId: string;
  folderName: string | null;
  folderWritable: boolean | null;
  quota: GDriveQuotaSummary | null;
  detail: string;
}

interface GoogleOAuthTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface DriveAboutResponse {
  user?: {
    emailAddress?: string;
    displayName?: string;
  };
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  };
}

interface DriveFolderProbeResponse {
  id?: string;
  name?: string;
  mimeType?: string;
  trashed?: boolean;
  capabilities?: {
    canAddChildren?: boolean;
  };
}

function parseOptionalInt(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * Exchanges a user-owned (BYO) Google Cloud OAuth 2.0 refresh token for a short-lived
 * access token. Uses zero centralized Yesson OAuth client credentials ($0 CASA fees).
 */
export async function exchangeGoogleRefreshToken(
  oauth: GDriveOAuthCredentials,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ accessToken: string; expiresInSeconds: number }> {
  const tokenUrl = (oauth.tokenUrl ?? 'https://oauth2.googleapis.com/token').trim();
  const body = new URLSearchParams({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    refresh_token: oauth.refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetchFn(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const payload = (await res.json().catch(() => ({}))) as GoogleOAuthTokenResponse;
  if (!res.ok || !payload.access_token) {
    const errCode = payload.error ?? `HTTP ${res.status}`;
    const errDesc = payload.error_description ? `: ${payload.error_description}` : '';
    throw new Error(`Google OAuth refresh token exchange failed (${errCode}${errDesc})`);
  }

  const expiresInSeconds =
    typeof payload.expires_in === 'number' &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? Math.floor(payload.expires_in)
      : 3600;

  return {
    accessToken: payload.access_token,
    expiresInSeconds,
  };
}

function stripTrailingSlashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}

export async function probeGoogleDriveConnectivity(
  options: GDriveBlobStoreOptions,
): Promise<GDriveConnectivityProbeResult> {
  const started = Date.now();
  const folderId = options.folderId?.trim() || 'root';
  const apiBaseUrl = stripTrailingSlashes(
    options.apiBaseUrl ?? 'https://www.googleapis.com/drive/v3',
  );
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  let accessToken = options.accessToken;
  if (!accessToken && options.getAccessToken) {
    accessToken = await options.getAccessToken();
  }
  if (!accessToken && options.oauth) {
    const exchanged = await exchangeGoogleRefreshToken(options.oauth, fetchFn);
    accessToken = exchanged.accessToken;
  }
  if (!accessToken) {
    return {
      ok: false,
      latencyMs: Math.max(1, Date.now() - started),
      accountEmail: null,
      accountDisplayName: null,
      folderId,
      folderName: null,
      folderWritable: null,
      quota: null,
      detail:
        'Missing Google Drive credentials: provide BYO OAuth client_id + client_secret + refresh_token or an access_token.',
    };
  }

  // 1. Query /about for connected account identity and Drive storage quota
  const aboutUrl = new URL(`${apiBaseUrl}/about`);
  aboutUrl.searchParams.set(
    'fields',
    'user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
  );

  const aboutRes = await fetchFn(aboutUrl.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!aboutRes.ok) {
    const text = await aboutRes.text().catch(() => '');
    return {
      ok: false,
      latencyMs: Math.max(1, Date.now() - started),
      accountEmail: null,
      accountDisplayName: null,
      folderId,
      folderName: null,
      folderWritable: null,
      quota: null,
      detail: `Google Drive /about probe failed (HTTP ${aboutRes.status}): ${text.slice(0, 240)}`,
    };
  }

  const aboutPayload = (await aboutRes.json()) as DriveAboutResponse;
  const accountEmail = aboutPayload.user?.emailAddress ?? null;
  const accountDisplayName = aboutPayload.user?.displayName ?? null;
  const limitBytes = parseOptionalInt(aboutPayload.storageQuota?.limit);
  const usageBytes = parseOptionalInt(aboutPayload.storageQuota?.usage);
  const usageInDriveBytes = parseOptionalInt(aboutPayload.storageQuota?.usageInDrive);
  const usageInDriveTrashBytes = parseOptionalInt(aboutPayload.storageQuota?.usageInDriveTrash);
  const freeBytes =
    limitBytes !== null && usageBytes !== null ? Math.max(0, limitBytes - usageBytes) : null;
  const usedPercent =
    limitBytes !== null && limitBytes > 0 && usageBytes !== null
      ? Number(Math.min(100, (usageBytes / limitBytes) * 100).toFixed(2))
      : null;

  const quota: GDriveQuotaSummary = {
    limitBytes,
    usageBytes,
    usageInDriveBytes,
    usageInDriveTrashBytes,
    freeBytes,
    usedPercent,
  };

  // 2. Verify target folder existence & writeability
  const folderUrl = new URL(`${apiBaseUrl}/files/${encodeURIComponent(folderId)}`);
  folderUrl.searchParams.set('fields', 'id,name,mimeType,trashed,capabilities(canAddChildren)');

  const folderRes = await fetchFn(folderUrl.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!folderRes.ok) {
    const text = await folderRes.text().catch(() => '');
    return {
      ok: false,
      latencyMs: Math.max(1, Date.now() - started),
      accountEmail,
      accountDisplayName,
      folderId,
      folderName: null,
      folderWritable: false,
      quota,
      detail: `Google Drive folder "${folderId}" lookup failed (HTTP ${folderRes.status}): ${text.slice(0, 240)}`,
    };
  }

  const folderPayload = (await folderRes.json()) as DriveFolderProbeResponse;
  const folderName = folderPayload.name ?? (folderId === 'root' ? 'My Drive' : folderId);
  const isFolder =
    folderId === 'root' ||
    !folderPayload.mimeType ||
    folderPayload.mimeType === 'application/vnd.google-apps.folder';
  const isTrashed = Boolean(folderPayload.trashed);
  const canAddChildren = folderPayload.capabilities?.canAddChildren ?? true;

  if (!isFolder || isTrashed || !canAddChildren) {
    const reason = isTrashed
      ? `Target folder "${folderName}" is in Google Drive Trash.`
      : !isFolder
        ? `Target id "${folderId}" is not a Google Drive folder (${folderPayload.mimeType}).`
        : `Target folder "${folderName}" does not grant write access (canAddChildren=false).`;
    return {
      ok: false,
      latencyMs: Math.max(1, Date.now() - started),
      accountEmail,
      accountDisplayName,
      folderId,
      folderName,
      folderWritable: false,
      quota,
      detail: reason,
    };
  }

  const latencyMs = Math.max(1, Date.now() - started);
  const quotaText =
    limitBytes !== null && freeBytes !== null
      ? `${(freeBytes / (1024 * 1024 * 1024)).toFixed(2)} GiB free of ${(limitBytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
      : 'quota verified';

  return {
    ok: true,
    latencyMs,
    accountEmail,
    accountDisplayName,
    folderId,
    folderName,
    folderWritable: true,
    quota,
    detail: `Connected to Google Drive${accountEmail ? ` (${accountEmail})` : ''}, folder "${folderName}" writable (${quotaText}) in ${latencyMs} ms.`,
  };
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
  private readonly oauth?: GDriveOAuthCredentials;
  private readonly getAccessTokenFn?: () => Promise<string> | string;
  private readonly apiBaseUrl: string;
  private readonly uploadBaseUrl: string;
  private readonly resumableThresholdBytes: number;
  private readonly resumableChunkSizeBytes: number;
  private readonly fetchFn: typeof fetch;
  private cachedOAuthToken: { token: string; expiresAtMs: number } | null = null;

  constructor(options: GDriveBlobStoreOptions) {
    this.folderId = options.folderId?.trim() || 'root';
    if (options.accessToken !== undefined) {
      this.accessToken = options.accessToken;
    }
    if (options.oauth !== undefined) {
      this.oauth = options.oauth;
    }
    if (options.getAccessToken !== undefined) {
      this.getAccessTokenFn = options.getAccessToken;
    }
    this.apiBaseUrl = stripTrailingSlashes(
      options.apiBaseUrl ?? 'https://www.googleapis.com/drive/v3',
    );
    this.uploadBaseUrl = stripTrailingSlashes(
      options.uploadBaseUrl ?? 'https://www.googleapis.com/upload/drive/v3',
    );
    this.resumableThresholdBytes = Math.max(
      1,
      options.resumableThresholdBytes ?? DEFAULT_GDRIVE_RESUMABLE_THRESHOLD_BYTES,
    );
    this.resumableChunkSizeBytes = Math.max(
      1,
      options.resumableChunkSizeBytes ?? DEFAULT_GDRIVE_RESUMABLE_CHUNK_BYTES,
    );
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
    if (this.oauth) {
      const now = Date.now();
      if (this.cachedOAuthToken && now < this.cachedOAuthToken.expiresAtMs - 60_000) {
        return this.cachedOAuthToken.token;
      }
      const exchanged = await exchangeGoogleRefreshToken(this.oauth, this.fetchFn);
      this.cachedOAuthToken = {
        token: exchanged.accessToken,
        expiresAtMs: now + exchanged.expiresInSeconds * 1000,
      };
      return exchanged.accessToken;
    }
    throw new Error(
      'GDriveBlobStore requires an accessToken, BYO oauth credentials, or getAccessToken callback (or BLOB_STORE_GDRIVE_ACCESS_TOKEN / BLOB_STORE_GDRIVE_REFRESH_TOKEN)',
    );
  }

  async probeConnectivity(): Promise<GDriveConnectivityProbeResult> {
    return probeGoogleDriveConnectivity({
      folderId: this.folderId,
      getAccessToken: () => this.resolveToken(),
      apiBaseUrl: this.apiBaseUrl,
      uploadBaseUrl: this.uploadBaseUrl,
      fetchFn: this.fetchFn,
    });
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

    if (meta.contentLength > this.resumableThresholdBytes) {
      await this.putResumable(safeKey, key, body, meta);
      return;
    }

    // Small-file path: bounded by `resumableThresholdBytes` and `meta.contentLength`
    const reader = body.getReader();
    const hash = createHash('sha256');
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > meta.contentLength) {
          throw new BlobIntegrityError(
            `Content length mismatch for "${key}": expected ${meta.contentLength}, stream exceeded limit`,
          );
        }
        hash.update(value);
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const actualSha256 = hash.digest('hex');
    if (meta.sha256 && actualSha256 !== meta.sha256.toLowerCase()) {
      throw new BlobIntegrityError(
        `SHA-256 mismatch for "${key}": expected ${meta.sha256}, got ${actualSha256}`,
      );
    }
    if (totalBytes !== meta.contentLength) {
      throw new BlobIntegrityError(
        `Content length mismatch for "${key}": expected ${meta.contentLength}, got ${totalBytes}`,
      );
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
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

  /**
   * Streams large blobs via Google Drive v3 Resumable Upload (`uploadType=resumable`)
   * in bounded chunks with running SHA-256 + byte-length verification (BUG-034).
   */
  private async putResumable(
    safeKey: string,
    rawKey: string,
    body: ReadableStream<Uint8Array>,
    meta: BlobMeta,
  ): Promise<void> {
    const token = await this.resolveToken();
    const existing = await this.findFileByKey(safeKey);

    const appProperties: Record<string, string> = {
      yessonKey: safeKey,
      ...(meta.sha256 ? { sha256: meta.sha256.toLowerCase() } : {}),
      contentLength: String(meta.contentLength),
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

    const initEndpoint = existing
      ? `${this.uploadBaseUrl}/files/${encodeURIComponent(existing.id)}?uploadType=resumable`
      : `${this.uploadBaseUrl}/files?uploadType=resumable`;

    const initRes = await this.fetchFn(initEndpoint, {
      method: existing ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': meta.contentType,
        'X-Upload-Content-Length': String(meta.contentLength),
      },
      body: JSON.stringify(metadata),
    });

    if (!initRes.ok) {
      const text = await initRes.text().catch(() => '');
      throw new Error(`Google Drive resumable init failed (${initRes.status}): ${text}`);
    }

    const sessionUri = initRes.headers.get('location');
    if (!sessionUri) {
      throw new Error('Google Drive resumable upload did not return a Location session URI');
    }

    const reader = body.getReader();
    const hash = createHash('sha256');
    let totalRead = 0;
    let uploadedOffset = 0;
    let pendingChunks: Uint8Array[] = [];
    let pendingLen = 0;

    const takePending = (count: number): Uint8Array => {
      const out = new Uint8Array(count);
      let written = 0;
      while (written < count && pendingChunks.length > 0) {
        const head = pendingChunks[0]!;
        const needed = count - written;
        if (head.byteLength <= needed) {
          out.set(head, written);
          written += head.byteLength;
          pendingChunks.shift();
        } else {
          out.set(head.subarray(0, needed), written);
          written += needed;
          pendingChunks[0] = head.subarray(needed);
        }
      }
      pendingLen -= count;
      return out;
    };

    const sendRangeChunk = async (chunkBytes: Uint8Array, isFinal: boolean): Promise<void> => {
      const start = uploadedOffset;
      const end = start + chunkBytes.byteLength - 1;
      const res = await this.fetchFn(sessionUri, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': meta.contentType,
          'Content-Length': String(chunkBytes.byteLength),
          'Content-Range': `bytes ${start}-${end}/${meta.contentLength}`,
        },
        body: chunkBytes,
      });

      if (isFinal) {
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`Google Drive resumable final chunk failed (${res.status}): ${text}`);
        }
      } else if (res.status !== 308 && !res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Google Drive resumable chunk failed (${res.status}): ${text}`);
      }
      uploadedOffset = end + 1;
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        totalRead += value.byteLength;
        if (totalRead > meta.contentLength) {
          throw new BlobIntegrityError(
            `Content length mismatch for "${rawKey}": expected ${meta.contentLength}, stream exceeded limit`,
          );
        }
        hash.update(value);
        pendingChunks.push(value);
        pendingLen += value.byteLength;

        // Flush full chunks ONLY when strictly more bytes remain so the final chunk
        // is verified against SHA-256 before committing the resumable upload.
        while (
          pendingLen >= this.resumableChunkSizeBytes &&
          uploadedOffset + this.resumableChunkSizeBytes < meta.contentLength
        ) {
          const chunkBuf = takePending(this.resumableChunkSizeBytes);
          await sendRangeChunk(chunkBuf, false);
        }
      }

      const actualSha256 = hash.digest('hex');
      if (meta.sha256 && actualSha256 !== meta.sha256.toLowerCase()) {
        throw new BlobIntegrityError(
          `SHA-256 mismatch for "${rawKey}": expected ${meta.sha256}, got ${actualSha256}`,
        );
      }
      if (totalRead !== meta.contentLength) {
        throw new BlobIntegrityError(
          `Content length mismatch for "${rawKey}": expected ${meta.contentLength}, got ${totalRead}`,
        );
      }

      if (pendingLen > 0) {
        const finalBuf = takePending(pendingLen);
        await sendRangeChunk(finalBuf, true);
      }
    } catch (err) {
      pendingChunks = [];
      await this.fetchFn(sessionUri, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      throw err;
    } finally {
      reader.releaseLock();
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
