import { createHash } from 'node:crypto';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
const WORKSPACE_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildContentAddressedKey(sha256: string): string {
  const normalized = sha256.trim().toLowerCase();
  if (!SHA256_HEX_REGEX.test(normalized)) {
    throw new Error(`Invalid SHA-256 hex digest: "${sha256}"`);
  }
  return `blobs/sha256/${normalized.slice(0, 2)}/${normalized.slice(2, 4)}/${normalized}`;
}

/**
 * Workspace-scoped content-addressed storage key so deduplication never shares
 * physical objects or existence signals across tenant workspaces (BUG-034).
 */
export function buildWorkspaceContentAddressedKey(workspaceId: string, sha256: string): string {
  const ws = workspaceId.trim().toLowerCase();
  if (!WORKSPACE_ID_REGEX.test(ws)) {
    throw new Error(`Invalid workspace ID for storage key: "${workspaceId}"`);
  }
  const normalized = sha256.trim().toLowerCase();
  if (!SHA256_HEX_REGEX.test(normalized)) {
    throw new Error(`Invalid SHA-256 hex digest: "${sha256}"`);
  }
  return `blobs/ws/${ws}/sha256/${normalized.slice(0, 2)}/${normalized.slice(2, 4)}/${normalized}`;
}

export function validateBlobKey(key: string): string {
  const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error(`Invalid blob key: "${key}"`);
  }
  return normalized;
}

export function hashBytesSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function bytesToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

export async function streamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      totalLength += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}
