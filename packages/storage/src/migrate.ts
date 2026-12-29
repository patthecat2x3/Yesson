import { createHash } from 'node:crypto';
import { BlobIntegrityError, type BlobMeta, type BlobStore } from './types.js';

const CONTENT_ADDRESSED_KEY_REGEX =
  /^blobs\/(?:ws\/[0-9a-f-]{36}\/)?sha256\/[0-9a-f]{2}\/[0-9a-f]{2}\/([0-9a-f]{64})$/i;

export interface MigrateBlobProgressEvent {
  key: string;
  action: 'migrated' | 'skipped' | 'verified' | 'failed';
  bytes?: number;
  error?: string;
}

export interface MigrateBlobsOptions {
  from: BlobStore;
  to: BlobStore;
  prefix?: string;
  verify?: boolean;
  dryRun?: boolean;
  concurrency?: number;
  onScanComplete?: (info: { totalKeys: number }) => void;
  onProgress?: (event: MigrateBlobProgressEvent) => void;
}

export interface MigrateBlobsFailure {
  key: string;
  error: string;
}

export interface MigrateBlobsResult {
  prefix: string;
  dryRun: boolean;
  verify: boolean;
  totalScanned: number;
  migrated: number;
  skipped: number;
  verified: number;
  failed: number;
  bytesTransferred: number;
  durationMs: number;
  failures: MigrateBlobsFailure[];
}

export async function hashStreamSha256(
  stream: ReadableStream<Uint8Array>,
): Promise<{ sha256: string; byteLength: number }> {
  const hash = createHash('sha256');
  const reader = stream.getReader();
  let byteLength = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      hash.update(value);
      byteLength += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return {
    sha256: hash.digest('hex'),
    byteLength,
  };
}

function extractKeySha256(key: string): string | null {
  const match = CONTENT_ADDRESSED_KEY_REGEX.exec(key);
  return match?.[1]?.toLowerCase() ?? null;
}

export async function migrateBlobs(options: MigrateBlobsOptions): Promise<MigrateBlobsResult> {
  const startedAt = Date.now();
  const prefix = options.prefix ?? 'blobs/';
  const verify = options.verify ?? false;
  const dryRun = options.dryRun ?? false;
  const concurrency = Math.max(1, Math.min(32, Math.floor(options.concurrency ?? 4)));

  const keys: string[] = [];
  for await (const key of options.from.list(prefix)) {
    keys.push(key);
  }
  options.onScanComplete?.({ totalKeys: keys.length });

  let migrated = 0;
  let skipped = 0;
  let verified = 0;
  let failed = 0;
  let bytesTransferred = 0;
  const failures: MigrateBlobsFailure[] = [];

  let cursor = 0;

  const processKey = async (key: string): Promise<void> => {
    try {
      const keySha256 = extractKeySha256(key);
      let srcMeta = await options.from.head(key);

      if (!srcMeta || !srcMeta.sha256 || srcMeta.contentLength < 0) {
        // Compute authoritative SHA-256 and length by streaming source once
        const computed = await hashStreamSha256(await options.from.get(key));
        srcMeta = {
          contentType: srcMeta?.contentType ?? 'application/octet-stream',
          contentLength: computed.byteLength,
          sha256: computed.sha256,
          ...(srcMeta?.originalFilename !== undefined
            ? { originalFilename: srcMeta.originalFilename }
            : {}),
        };
      }

      const expectedSha256 = srcMeta.sha256.toLowerCase();
      if (keySha256 && expectedSha256 !== keySha256) {
        throw new BlobIntegrityError(
          `Source blob metadata SHA-256 mismatch for "${key}": key=${keySha256}, meta=${expectedSha256}`,
        );
      }

      const destMeta = await options.to.head(key);
      const alreadyPresent =
        destMeta !== null &&
        destMeta.sha256.toLowerCase() === expectedSha256 &&
        destMeta.contentLength === srcMeta.contentLength;

      if (alreadyPresent) {
        skipped += 1;
        options.onProgress?.({ key, action: 'skipped', bytes: srcMeta.contentLength });
      } else {
        if (!dryRun) {
          const srcStream = await options.from.get(key);
          const putMeta: BlobMeta = {
            contentType: srcMeta.contentType,
            contentLength: srcMeta.contentLength,
            sha256: expectedSha256,
            ...(srcMeta.originalFilename !== undefined
              ? { originalFilename: srcMeta.originalFilename }
              : {}),
          };
          await options.to.put(key, srcStream, putMeta);
        }
        migrated += 1;
        bytesTransferred += srcMeta.contentLength;
        options.onProgress?.({ key, action: 'migrated', bytes: srcMeta.contentLength });
      }

      if (verify && !dryRun) {
        const destStream = await options.to.get(key);
        const destCheck = await hashStreamSha256(destStream);
        if (destCheck.sha256 !== expectedSha256) {
          throw new BlobIntegrityError(
            `Destination SHA-256 verification failed for "${key}": expected ${expectedSha256}, got ${destCheck.sha256}`,
          );
        }
        if (destCheck.byteLength !== srcMeta.contentLength) {
          throw new BlobIntegrityError(
            `Destination size verification failed for "${key}": expected ${srcMeta.contentLength}, got ${destCheck.byteLength}`,
          );
        }
        verified += 1;
        options.onProgress?.({ key, action: 'verified', bytes: destCheck.byteLength });
      }
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ key, error: message });
      options.onProgress?.({ key, action: 'failed', error: message });
    }
  };

  const workers: Promise<void>[] = [];
  const workerCount = Math.min(concurrency, Math.max(1, keys.length));
  for (let w = 0; w < workerCount; w += 1) {
    workers.push(
      (async () => {
        for (;;) {
          const idx = cursor;
          cursor += 1;
          if (idx >= keys.length) {
            break;
          }
          const key = keys[idx];
          if (key !== undefined) {
            await processKey(key);
          }
        }
      })(),
    );
  }

  await Promise.all(workers);

  return {
    prefix,
    dryRun,
    verify,
    totalScanned: keys.length,
    migrated,
    skipped,
    verified,
    failed,
    bytesTransferred,
    durationMs: Date.now() - startedAt,
    failures,
  };
}
