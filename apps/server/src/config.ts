import path from 'node:path';

export interface ServerConfig {
  nodeEnv: string;
  host: string;
  port: number;
  logLevel: string;
  version: string;
  apiVersion: string;
  databaseUrl?: string;
  valkeyUrl?: string;
  valkeyPrefix: string;
  enablePgBoss: boolean;
  enableHocuspocus: boolean;
  hocuspocusPort: number;
  storageDriver: 'local-fs' | 's3' | 'gdrive';
  blobStoreLocalDir: string;
  blobStoreS3Endpoint?: string;
  blobStoreS3Region: string;
  blobStoreS3Bucket: string;
  blobStoreS3AccessKeyId?: string;
  blobStoreS3SecretAccessKey?: string;
  blobStoreS3ForcePathStyle: boolean;
  blobStoreGdriveFolderId: string;
  blobStoreGdriveAccessToken?: string;
  blobStoreGdriveApiBaseUrl?: string;
  blobStoreGdriveUploadBaseUrl?: string;
  authSecret: string;
  authBaseUrl: string;
  bootstrapToken?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  requireAuth: boolean;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom: string;
  exportMirrorEnabled: boolean;
  exportMirrorWorkspaceId?: string;
  exportMirrorOutDir?: string;
  exportMirrorSchedule: string;
  publicApiRateLimitMax: number;
  publicApiRateLimitWindowMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawDriver = env['BLOB_STORE_DRIVER'];
  const storageDriver: 'local-fs' | 's3' | 'gdrive' =
    rawDriver === 's3' ? 's3' : rawDriver === 'gdrive' ? 'gdrive' : 'local-fs';
  const config: ServerConfig = {
    nodeEnv: env['NODE_ENV'] ?? 'development',
    host: env['HOST'] ?? '0.0.0.0',
    port: Number(env['PORT'] ?? '3001'),
    logLevel: env['LOG_LEVEL'] ?? 'info',
    version: env['APP_VERSION'] ?? '0.1.0',
    apiVersion: '2026-01-01',
    enablePgBoss: env['ENABLE_PG_BOSS'] === 'true',
    enableHocuspocus: env['ENABLE_HOCUSPOCUS'] === 'true',
    hocuspocusPort: Number(env['HOCUSPOCUS_PORT'] ?? '1234'),
    valkeyPrefix: env['VALKEY_PREFIX'] ?? 'yesson:hp',
    storageDriver,
    blobStoreLocalDir: path.resolve(env['BLOB_STORE_LOCAL_DIR'] ?? './.yesson-data/blobs'),
    blobStoreS3Region: env['BLOB_STORE_S3_REGION'] ?? 'us-east-1',
    blobStoreS3Bucket: env['BLOB_STORE_S3_BUCKET'] ?? 'yesson-blobs',
    blobStoreS3ForcePathStyle: env['BLOB_STORE_S3_FORCE_PATH_STYLE'] !== 'false',
    blobStoreGdriveFolderId: env['BLOB_STORE_GDRIVE_FOLDER_ID'] ?? 'root',
    authSecret:
      env['AUTH_SECRET'] ?? 'yesson-dev-auth-secret-please-override-in-production-32bytes',
    authBaseUrl: env['AUTH_BASE_URL'] ?? `http://localhost:${Number(env['PORT'] ?? '3001')}`,
    requireAuth: env['REQUIRE_AUTH'] === 'true',
    smtpPort: Number(env['SMTP_PORT'] ?? '587'),
    smtpSecure: env['SMTP_SECURE'] === 'true',
    smtpFrom: env['SMTP_FROM'] ?? 'noreply@yesson.local',
    exportMirrorEnabled: env['EXPORT_MIRROR_ENABLED'] === 'true',
    exportMirrorSchedule: env['EXPORT_MIRROR_SCHEDULE'] ?? '0 2 * * *',
    publicApiRateLimitMax: Number(env['PUBLIC_API_RATE_LIMIT_MAX'] ?? '180'),
    publicApiRateLimitWindowMs: Number(env['PUBLIC_API_RATE_LIMIT_WINDOW_MS'] ?? '60000'),
  };

  if (env['DATABASE_URL']) {
    config.databaseUrl = env['DATABASE_URL'];
  }
  if (env['VALKEY_URL']) {
    config.valkeyUrl = env['VALKEY_URL'];
  }
  if (env['BLOB_STORE_S3_ENDPOINT']) {
    config.blobStoreS3Endpoint = env['BLOB_STORE_S3_ENDPOINT'];
  }
  if (env['BLOB_STORE_S3_ACCESS_KEY_ID']) {
    config.blobStoreS3AccessKeyId = env['BLOB_STORE_S3_ACCESS_KEY_ID'];
  }
  if (env['BLOB_STORE_S3_SECRET_ACCESS_KEY']) {
    config.blobStoreS3SecretAccessKey = env['BLOB_STORE_S3_SECRET_ACCESS_KEY'];
  }
  if (env['BLOB_STORE_GDRIVE_ACCESS_TOKEN']) {
    config.blobStoreGdriveAccessToken = env['BLOB_STORE_GDRIVE_ACCESS_TOKEN'];
  }
  if (env['BLOB_STORE_GDRIVE_API_BASE_URL']) {
    config.blobStoreGdriveApiBaseUrl = env['BLOB_STORE_GDRIVE_API_BASE_URL'];
  }
  if (env['BLOB_STORE_GDRIVE_UPLOAD_BASE_URL']) {
    config.blobStoreGdriveUploadBaseUrl = env['BLOB_STORE_GDRIVE_UPLOAD_BASE_URL'];
  }
  if (env['BOOTSTRAP_TOKEN'] && env['BOOTSTRAP_TOKEN'].trim().length > 0) {
    config.bootstrapToken = env['BOOTSTRAP_TOKEN'].trim();
  }
  if (env['GOOGLE_CLIENT_ID']) {
    config.googleClientId = env['GOOGLE_CLIENT_ID'];
  }
  if (env['GOOGLE_CLIENT_SECRET']) {
    config.googleClientSecret = env['GOOGLE_CLIENT_SECRET'];
  }
  if (env['SMTP_HOST']) {
    config.smtpHost = env['SMTP_HOST'];
  }
  if (env['SMTP_USER']) {
    config.smtpUser = env['SMTP_USER'];
  }
  if (env['SMTP_PASS']) {
    config.smtpPass = env['SMTP_PASS'];
  }
  if (env['EXPORT_MIRROR_WORKSPACE_ID']) {
    config.exportMirrorWorkspaceId = env['EXPORT_MIRROR_WORKSPACE_ID'];
  }
  if (env['EXPORT_MIRROR_OUT_DIR']) {
    config.exportMirrorOutDir = path.resolve(env['EXPORT_MIRROR_OUT_DIR']);
  }

  return config;
}
