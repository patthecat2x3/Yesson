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
  enablePgBoss: boolean;
  enableHocuspocus: boolean;
  storageDriver: 'local-fs' | 's3';
  blobStoreLocalDir: string;
  blobStoreS3Endpoint?: string;
  blobStoreS3Region: string;
  blobStoreS3Bucket: string;
  blobStoreS3AccessKeyId?: string;
  blobStoreS3SecretAccessKey?: string;
  blobStoreS3ForcePathStyle: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const storageDriver = env['BLOB_STORE_DRIVER'] === 's3' ? 's3' : 'local-fs';
  const config: ServerConfig = {
    nodeEnv: env['NODE_ENV'] ?? 'development',
    host: env['HOST'] ?? '0.0.0.0',
    port: Number(env['PORT'] ?? '3001'),
    logLevel: env['LOG_LEVEL'] ?? 'info',
    version: env['APP_VERSION'] ?? '0.1.0',
    apiVersion: '2026-01-01',
    enablePgBoss: env['ENABLE_PG_BOSS'] === 'true',
    enableHocuspocus: env['ENABLE_HOCUSPOCUS'] === 'true',
    storageDriver,
    blobStoreLocalDir: path.resolve(env['BLOB_STORE_LOCAL_DIR'] ?? './.yesson-data/blobs'),
    blobStoreS3Region: env['BLOB_STORE_S3_REGION'] ?? 'us-east-1',
    blobStoreS3Bucket: env['BLOB_STORE_S3_BUCKET'] ?? 'yesson-blobs',
    blobStoreS3ForcePathStyle: env['BLOB_STORE_S3_FORCE_PATH_STYLE'] !== 'false',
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

  return config;
}
