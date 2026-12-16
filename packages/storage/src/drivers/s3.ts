import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { hashBytesSha256, streamToBytes, validateBlobKey } from '../keys.js';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  type BlobMeta,
  type BlobRange,
  type BlobStore,
} from '../types.js';

export interface S3BlobStoreOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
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
  private readonly signUrlFn: (
    client: S3Client,
    command: GetObjectCommand,
    ttlSec: number,
  ) => Promise<string>;

  constructor(options: S3BlobStoreOptions) {
    this.bucket = options.bucket;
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
