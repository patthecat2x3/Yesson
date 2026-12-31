import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  __resetLocalBlobStoreForTests,
  computeSha256Hex,
  deleteIndexedDbBlob,
  extractLocalBlobSha256,
  getIndexedDbBlob,
  inferMediaMimeType,
  isLocalBlobUri,
  putIndexedDbBlob,
  resolveLocalBlobUrl,
  uploadWorkspaceMedia,
} from './local-blob-store';

describe('local-blob-store (P-M22-03)', () => {
  afterEach(() => {
    __resetLocalBlobStoreForTests();
  });

  it('infers reliable MIME types from filename extensions when OS supplies empty type', () => {
    expect(inferMediaMimeType({ name: 'clip.mkv', type: '' })).toBe('video/x-matroska');
    expect(inferMediaMimeType({ name: 'demo.mov', type: '' })).toBe('video/quicktime');
    expect(inferMediaMimeType({ name: 'photo.webp', type: '' })).toBe('image/webp');
    expect(inferMediaMimeType({ name: 'hero.avif', type: 'application/octet-stream' })).toBe(
      'image/avif',
    );
    expect(inferMediaMimeType({ name: 'song.flac', type: '' })).toBe('audio/flac');
    expect(inferMediaMimeType({ name: 'spec.pdf', type: '' })).toBe('application/pdf');
    expect(inferMediaMimeType({ name: 'notes.png', type: 'image/png' })).toBe('image/png');
    expect(inferMediaMimeType({ name: 'archive.unknownext', type: '' })).toBe(
      'application/octet-stream',
    );
  });

  it('computes NIST SHA-256 digests and validates local-blob:// URIs', async () => {
    const encoder = new TextEncoder();
    const buf = encoder.encode('abc').buffer;
    const digest = await computeSha256Hex(buf);
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const uri = `local-blob://${digest}`;
    expect(isLocalBlobUri(uri)).toBe(true);
    expect(extractLocalBlobSha256(uri)).toBe(digest);
    expect(extractLocalBlobSha256('local-blob://../escape')).toBeNull();
    expect(isLocalBlobUri('https://example.com/a.png')).toBe(false);
  });

  it('persists blobs into IndexedDB across cache resets and resolves them back to runtime URLs', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const file = new File([bytes], 'screenshot.png', { type: '' });

    const asset = await uploadWorkspaceMedia(file);
    expect(asset.url).toMatch(/^local-blob:\/\/[0-9a-f]{64}$/);
    expect(asset.mimeType).toBe('image/png');
    expect(asset.filename).toBe('screenshot.png');
    expect(asset.byteSize).toBe(bytes.byteLength);

    const sha = extractLocalBlobSha256(asset.url)!;
    // Simulate a full page reload by clearing all in-memory URL caches
    __resetLocalBlobStoreForTests();

    const persisted = await getIndexedDbBlob(sha);
    expect(persisted).not.toBeNull();
    expect(persisted?.mimeType).toBe('image/png');
    expect(persisted?.byteSize).toBe(bytes.byteLength);

    const resolved = await resolveLocalBlobUrl(asset.url);
    expect(resolved.startsWith('blob:')).toBe(true);

    // Content-addressed deduplication: re-uploading identical bytes yields identical URI
    const dup = await putIndexedDbBlob(new File([bytes], 'copy.png', { type: 'image/png' }));
    expect(dup.url).toBe(asset.url);

    await deleteIndexedDbBlob(sha);
    expect(await getIndexedDbBlob(sha)).toBeNull();
  });
});
