import path from 'node:path';
import type { BlobStoreConfig } from './index.js';
import { createBlobStore } from './index.js';
import type { BlobStore } from './types.js';

const SENSITIVE_QUERY_KEYS = new Set([
  'accesskeyid',
  'secretaccesskey',
  'accesstoken',
  'token',
  'password',
  'clientsecret',
  'refreshtoken',
]);

function decodeLocalFsPath(rawRest: string): string {
  // Strip query string if present
  const withoutQuery = rawRest.split('?')[0] ?? '';
  const decoded = decodeURIComponent(withoutQuery);
  if (!decoded) {
    throw new Error('local-fs URI requires a directory path (e.g. local-fs:///data/blobs)');
  }
  // Handle Windows drive paths like `/D:/data/blobs` -> `D:/data/blobs`
  if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) {
    return path.resolve(decoded.slice(1));
  }
  return path.resolve(decoded);
}

export function parseBlobStoreUri(
  uri: string,
  env: NodeJS.ProcessEnv = process.env,
): BlobStoreConfig {
  const trimmed = uri.trim();
  if (!trimmed) {
    throw new Error('Storage URI cannot be empty');
  }

  if (trimmed.startsWith('local-fs://')) {
    const rootDir = decodeLocalFsPath(trimmed.slice('local-fs://'.length));
    return { driver: 'local-fs', rootDir };
  }

  if (trimmed.startsWith('file://')) {
    const rootDir = decodeLocalFsPath(trimmed.slice('file://'.length));
    return { driver: 'local-fs', rootDir };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid storage driver URI "${uri}". Expected local-fs://<path>, s3://<bucket>?endpoint=..., or gdrive://<folderId>`,
    );
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();

  if (scheme === 's3') {
    const bucket = decodeURIComponent(
      parsed.hostname || parsed.pathname.replace(/^\/+/, '').split('/')[0] || '',
    );
    if (!bucket) {
      throw new Error(`s3:// URI must specify a bucket name: "${uri}"`);
    }
    const endpoint = parsed.searchParams.get('endpoint') ?? env['BLOB_STORE_S3_ENDPOINT'];
    const region = parsed.searchParams.get('region') ?? env['BLOB_STORE_S3_REGION'] ?? 'us-east-1';
    const accessKeyId =
      parsed.searchParams.get('accessKeyId') ?? env['BLOB_STORE_S3_ACCESS_KEY_ID'];
    const secretAccessKey =
      parsed.searchParams.get('secretAccessKey') ?? env['BLOB_STORE_S3_SECRET_ACCESS_KEY'];
    const forcePathStyleParam = parsed.searchParams.get('forcePathStyle');
    const forcePathStyle =
      forcePathStyleParam !== null
        ? forcePathStyleParam !== 'false'
        : env['BLOB_STORE_S3_FORCE_PATH_STYLE'] !== 'false';

    return {
      driver: 's3',
      bucket,
      region,
      forcePathStyle,
      ...(endpoint !== undefined && endpoint !== '' ? { endpoint } : {}),
      ...(accessKeyId !== undefined && accessKeyId !== '' ? { accessKeyId } : {}),
      ...(secretAccessKey !== undefined && secretAccessKey !== '' ? { secretAccessKey } : {}),
    };
  }

  if (scheme === 'gdrive') {
    const folderId =
      decodeURIComponent(parsed.hostname || parsed.pathname.replace(/^\/+/, '')) ||
      env['BLOB_STORE_GDRIVE_FOLDER_ID'] ||
      'root';
    const accessToken =
      parsed.searchParams.get('accessToken') ?? env['BLOB_STORE_GDRIVE_ACCESS_TOKEN'];
    const clientId = parsed.searchParams.get('clientId') ?? env['BLOB_STORE_GDRIVE_CLIENT_ID'];
    const clientSecret =
      parsed.searchParams.get('clientSecret') ?? env['BLOB_STORE_GDRIVE_CLIENT_SECRET'];
    const refreshToken =
      parsed.searchParams.get('refreshToken') ?? env['BLOB_STORE_GDRIVE_REFRESH_TOKEN'];
    const tokenUrl = parsed.searchParams.get('tokenUrl') ?? env['BLOB_STORE_GDRIVE_TOKEN_URL'];
    const apiBaseUrl =
      parsed.searchParams.get('apiBaseUrl') ?? env['BLOB_STORE_GDRIVE_API_BASE_URL'];
    const uploadBaseUrl =
      parsed.searchParams.get('uploadBaseUrl') ?? env['BLOB_STORE_GDRIVE_UPLOAD_BASE_URL'];

    const oauth =
      clientId && clientSecret && refreshToken
        ? {
            clientId,
            clientSecret,
            refreshToken,
            ...(tokenUrl !== undefined && tokenUrl !== '' ? { tokenUrl } : {}),
          }
        : undefined;

    return {
      driver: 'gdrive',
      folderId,
      ...(accessToken !== undefined && accessToken !== '' ? { accessToken } : {}),
      ...(oauth !== undefined ? { oauth } : {}),
      ...(apiBaseUrl !== undefined && apiBaseUrl !== '' ? { apiBaseUrl } : {}),
      ...(uploadBaseUrl !== undefined && uploadBaseUrl !== '' ? { uploadBaseUrl } : {}),
    };
  }

  throw new Error(
    `Unsupported storage driver scheme "${scheme}" in "${uri}". Supported schemes: local-fs://, s3://, gdrive://`,
  );
}

export function createBlobStoreFromUri(
  uri: string,
  env: NodeJS.ProcessEnv = process.env,
): BlobStore {
  return createBlobStore(parseBlobStoreUri(uri, env));
}

export function redactBlobStoreUri(uri: string): string {
  const trimmed = uri.trim();
  if (trimmed.startsWith('local-fs://') || trimmed.startsWith('file://')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '***');
      }
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}
