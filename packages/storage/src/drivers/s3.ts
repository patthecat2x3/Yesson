import { createHash } from 'node:crypto';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { validateBlobKey } from '../keys.js';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  type BlobMeta,
  type BlobRange,
  type BlobStore,
} from '../types.js';

const DEFAULT_S3_MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MiB
const DEFAULT_S3_MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface S3BlobStoreOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  multipartThresholdBytes?: number;
  multipartPartSizeBytes?: number;
  client?: S3Client;
  signUrl?: (client: S3Client, command: GetObjectCommand, ttlSec: number) => Promise<string>;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

export class S3BlobStore implements BlobStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly multipartThresholdBytes: number;
  private readonly multipartPartSizeBytes: number;
  private readonly signUrlFn: (
    client: S3Client,
    command: GetObjectCommand,
    ttlSec: number,
  ) => Promise<string>;

  constructor(options: S3BlobStoreOptions) {
    this.bucket = options.bucket;
    this.multipartThresholdBytes = Math.max(
      1,
      options.multipartThresholdBytes ?? DEFAULT_S3_MULTIPART_THRESHOLD_BYTES,
    );
    this.multipartPartSizeBytes = Math.max(
      1,
      options.multipartPartSizeBytes ?? DEFAULT_S3_MULTIPART_PART_SIZE_BYTES,
    );
    this.signUrlFn =
      options.signUrl ??
      ((client, command, ttlSec) => getSignedUrl(client, command, { expiresIn: ttlSec }));

    if (options.client) {
      this.client = options.client;
    } else {
      const config: S3ClientConfig = {
        region: options.region,
        forcePathStyle: options.forcePathStyle ?? true,
      };
      if (options.endpoint !== undefined) {
        config.endpoint = options.endpoint;
      }
      if (options.accessKeyId !== undefined && options.secretAccessKey !== undefined) {
        config.credentials = {
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
        };
      }
      this.client = new S3Client(config);
    }
  }

  async put(key: string, body: ReadableStream<Uint8Array>, meta: BlobMeta): Promise<void> {
    const safeKey = validateBlobKey(key);

    if (meta.contentLength > this.multipartThresholdBytes) {
      await this.putMultipart(safeKey, key, body, meta);
      return;
    }

    // Small-object path: bounded by `multipartThresholdBytes` (default 5 MiB) and `meta.contentLength`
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

    const metadata: Record<string, string> = {
      sha256: actualSha256,
    };
    if (meta.originalFilename !== undefined) {
      metadata['original-filename'] = meta.originalFilename;
    }

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        Body: bytes,
        ContentType: meta.contentType,
        ContentLength: bytes.byteLength,
        Metadata: metadata,
      }),
    );
  }

  /**
   * Streams large blobs via S3 Multipart Upload with O(partSize) peak memory and
   * running SHA-256 + length integrity verification (BUG-034).
   */
  private async putMultipart(
    safeKey: string,
    rawKey: string,
    body: ReadableStream<Uint8Array>,
    meta: BlobMeta,
  ): Promise<void> {
    const metadata: Record<string, string> = {};
    if (meta.sha256) {
      metadata['sha256'] = meta.sha256.toLowerCase();
    }
    if (meta.originalFilename !== undefined) {
      metadata['original-filename'] = meta.originalFilename;
    }

    const created = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: safeKey,
        ContentType: meta.contentType,
        Metadata: metadata,
      }),
    );
    const uploadId = created.UploadId;
    if (!uploadId) {
      throw new Error(`S3 CreateMultipartUpload did not return UploadId for "${rawKey}"`);
    }

    const reader = body.getReader();
    const hash = createHash('sha256');
    const completedParts: Array<{ ETag: string; PartNumber: number }> = [];
    let partNumber = 1;
    let totalBytes = 0;
    let pendingChunks: Uint8Array[] = [];
    let pendingLen = 0;

    const flushPart = async (partBytes: Uint8Array): Promise<void> => {
      const currentPart = partNumber;
      partNumber += 1;
      const uploaded = await this.client.send(
        new UploadPartCommand({
          Bucket: this.bucket,
          Key: safeKey,
          UploadId: uploadId,
          PartNumber: currentPart,
          Body: partBytes,
          ContentLength: partBytes.byteLength,
        }),
      );
      if (!uploaded.ETag) {
        throw new Error(`S3 UploadPart ${currentPart} did not return ETag for "${rawKey}"`);
      }
      completedParts.push({ ETag: uploaded.ETag, PartNumber: currentPart });
    };

    const concatPending = (takeBytes: number): Uint8Array => {
      const out = new Uint8Array(takeBytes);
      let written = 0;
      while (written < takeBytes && pendingChunks.length > 0) {
        const head = pendingChunks[0]!;
        const needed = takeBytes - written;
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
      pendingLen -= takeBytes;
      return out;
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > meta.contentLength) {
          throw new BlobIntegrityError(
            `Content length mismatch for "${rawKey}": expected ${meta.contentLength}, stream exceeded limit`,
          );
        }
        hash.update(value);
        pendingChunks.push(value);
        pendingLen += value.byteLength;

        while (pendingLen >= this.multipartPartSizeBytes) {
          const partBuf = concatPending(this.multipartPartSizeBytes);
          await flushPart(partBuf);
        }
      }

      if (pendingLen > 0) {
        const finalBuf = concatPending(pendingLen);
        await flushPart(finalBuf);
      }

      const actualSha256 = hash.digest('hex');
      if (meta.sha256 && actualSha256 !== meta.sha256.toLowerCase()) {
        throw new BlobIntegrityError(
          `SHA-256 mismatch for "${rawKey}": expected ${meta.sha256}, got ${actualSha256}`,
        );
      }
      if (totalBytes !== meta.contentLength) {
        throw new BlobIntegrityError(
          `Content length mismatch for "${rawKey}": expected ${meta.contentLength}, got ${totalBytes}`,
        );
      }

      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: safeKey,
          UploadId: uploadId,
          MultipartUpload: { Parts: completedParts },
        }),
      );
    } catch (err) {
      pendingChunks = [];
      await this.client
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.bucket,
            Key: safeKey,
            UploadId: uploadId,
          }),
        )
        .catch(() => undefined);
      throw err;
    } finally {
      reader.releaseLock();
    }
  }

  async get(key: string, range?: BlobRange): Promise<ReadableStream<Uint8Array>> {
    const safeKey = validateBlobKey(key);
    const rangeHeader =
      range !== undefined
        ? `bytes=${range.start}-${range.end !== undefined ? range.end : ''}`
        : undefined;

    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
          ...(rangeHeader !== undefined ? { Range: rangeHeader } : {}),
        }),
      );

      if (!response.Body) {
        throw new BlobNotFoundError(key);
      }

      if (typeof response.Body.transformToWebStream === 'function') {
        return response.Body.transformToWebStream() as ReadableStream<Uint8Array>;
      }

      const bytes = await response.Body.transformToByteArray();
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
    } catch (err) {
      if (isNotFoundError(err)) {
        throw new BlobNotFoundError(key);
      }
      throw err;
    }
  }

  async head(key: string): Promise<BlobMeta | null> {
    const safeKey = validateBlobKey(key);
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
      const originalFilename = response.Metadata?.['original-filename'];
      return {
        contentType: response.ContentType ?? 'application/octet-stream',
        contentLength: response.ContentLength ?? 0,
        sha256: response.Metadata?.['sha256'] ?? '',
        ...(originalFilename !== undefined ? { originalFilename } : {}),
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const safeKey = validateBlobKey(key);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      }),
    );
  }

  async *list(prefix: string): AsyncIterable<string> {
    const normalizedPrefix = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: normalizedPrefix,
          ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
        }),
      );

      for (const item of response.Contents ?? []) {
        if (item.Key) {
          yield item.Key;
        }
      }

      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken !== undefined);
  }

  async signedUrl(key: string, ttlSec: number): Promise<string> {
    const safeKey = validateBlobKey(key);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: safeKey,
    });
    return this.signUrlFn(this.client, command, ttlSec);
  }
}
