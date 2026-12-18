import { GDriveBlobStore, type GDriveBlobStoreOptions } from './drivers/gdrive.js';
import { LocalFsBlobStore, type LocalFsBlobStoreOptions } from './drivers/local-fs.js';
import { S3BlobStore, type S3BlobStoreOptions } from './drivers/s3.js';
import type { BlobStore } from './types.js';

export * from './types.js';
export * from './keys.js';
export * from './drivers/local-fs.js';
export * from './drivers/s3.js';
export * from './drivers/gdrive.js';
export * from './uri.js';
export * from './migrate.js';

export type BlobStoreConfig =
  | ({ driver: 'local-fs' } & LocalFsBlobStoreOptions)
  | ({ driver: 's3' } & S3BlobStoreOptions)
  | ({ driver: 'gdrive' } & GDriveBlobStoreOptions);

export function createBlobStore(config: BlobStoreConfig): BlobStore {
  if (config.driver === 'local-fs') {
    return new LocalFsBlobStore({ rootDir: config.rootDir });
  }
  if (config.driver === 'gdrive') {
    return new GDriveBlobStore(config);
  }
  return new S3BlobStore(config);
}
