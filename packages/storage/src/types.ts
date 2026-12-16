export interface BlobMeta {
  contentType: string;
  contentLength: number;
  sha256: string;
  originalFilename?: string;
}

export interface BlobRange {
  start: number;
  end?: number;
}

export interface BlobStore {
  put(key: string, body: ReadableStream<Uint8Array>, meta: BlobMeta): Promise<void>;
  get(key: string, range?: BlobRange): Promise<ReadableStream<Uint8Array>>;
  head(key: string): Promise<BlobMeta | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): AsyncIterable<string>;
  signedUrl?(key: string, ttlSec: number): Promise<string>;
}

export class BlobNotFoundError extends Error {
  public readonly key: string;

  constructor(key: string) {
    super(`Blob not found: ${key}`);
    this.name = 'BlobNotFoundError';
    this.key = key;
  }
}

export class BlobIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlobIntegrityError';
  }
}
