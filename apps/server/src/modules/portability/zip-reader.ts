import { createInflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  isDirectory: boolean;
  data: Buffer;
}

export interface ZipReadLimits {
  /** Maximum number of entries allowed in the archive (default 10,000). */
  maxEntries: number;
  /** Maximum uncompressed byte size for a single entry (default 50 MiB). */
  maxEntryUncompressedBytes: number;
  /** Maximum cumulative uncompressed byte size across the entire archive (default 250 MiB). */
  maxTotalUncompressedBytes: number;
  /** Maximum allowed uncompressed/compressed ratio for entries above 10 KiB (default 100). */
  maxCompressionRatio: number;
}

export const DEFAULT_ZIP_READ_LIMITS: ZipReadLimits = {
  maxEntries: 10_000,
  maxEntryUncompressedBytes: 50 * 1024 * 1024,
  maxTotalUncompressedBytes: 250 * 1024 * 1024,
  maxCompressionRatio: 100,
};

const RATIO_ENFORCEMENT_MIN_UNCOMPRESSED_BYTES = 10 * 1024;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

function sanitizeZipPath(rawName: string): string {
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((seg) => seg !== '' && seg !== '.' && seg !== '..');
  return parts.join('/');
}

interface ParsedZipEntryHeader {
  safeName: string;
  isDirectory: boolean;
  compressionMethod: number;
  compressedSize: number;
  declaredUncompressedSize: number;
  localHeaderOffset: number;
  dataStart: number;
  dataEnd: number;
}

function parseAndValidateZipDirectory(
  zipBuffer: Buffer,
  limits: ZipReadLimits,
): ParsedZipEntryHeader[] {
  if (zipBuffer.length < 22) {
    throw new Error('Invalid ZIP archive: buffer too small');
  }

  // Locate End of Central Directory (EOCD) record (search backwards up to 65KB comment)
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > limits.maxEntries) {
    throw new Error(
      `ZIP archive exceeds maximum entry limit (${totalEntries} > ${limits.maxEntries})`,
    );
  }

  if (centralDirOffset > eocdOffset || centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory bounds exceed archive size');
  }

  const parsedHeaders: ParsedZipEntryHeader[] = [];
  const occupiedRanges: Array<{ start: number; end: number; name: string }> = [];
  let cursor = centralDirOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > eocdOffset || zipBuffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`Invalid ZIP central directory entry at index ${idx}`);
    }

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const declaredUncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    if (cursor + 46 + fileNameLen + extraLen + commentLen > eocdOffset) {
      throw new Error(`Invalid ZIP central directory entry bounds at index ${idx}`);
    }

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8');
    cursor += 46 + fileNameLen + extraLen + commentLen;

    const isDirectory = rawName.endsWith('/');
    const safeName = sanitizeZipPath(rawName);
    if (!safeName || safeName.startsWith('__MACOSX/')) {
      continue;
    }

    if (isDirectory) {
      parsedHeaders.push({
        safeName,
        isDirectory: true,
        compressionMethod,
        compressedSize: 0,
        declaredUncompressedSize: 0,
        localHeaderOffset,
        dataStart: localHeaderOffset,
        dataEnd: localHeaderOffset,
      });
      continue;
    }

    if (
      localHeaderOffset + 30 > centralDirOffset ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_SIGNATURE
    ) {
      throw new Error(`Invalid ZIP local file header for "${safeName}"`);
    }

    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataStart > centralDirOffset || dataEnd > centralDirOffset || dataEnd < dataStart) {
      throw new Error(`Invalid ZIP entry slice bounds for "${safeName}"`);
    }

    if (declaredUncompressedSize > limits.maxEntryUncompressedBytes) {
      throw new Error(
        `ZIP entry "${safeName}" exceeds max uncompressed size (${declaredUncompressedSize} > ${limits.maxEntryUncompressedBytes})`,
      );
    }

    occupiedRanges.push({ start: localHeaderOffset, end: dataEnd, name: safeName });
    parsedHeaders.push({
      safeName,
      isDirectory: false,
      compressionMethod,
      compressedSize,
      declaredUncompressedSize,
      localHeaderOffset,
      dataStart,
      dataEnd,
    });
  }

  // Overlap bomb protection: verify local entry byte ranges are strictly disjoint (BUG-033)
  occupiedRanges.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < occupiedRanges.length; i += 1) {
    const prev = occupiedRanges[i - 1]!;
    const curr = occupiedRanges[i]!;
    if (curr.start < prev.end) {
      throw new Error(
        `Invalid ZIP archive: overlapping entry data detected between "${prev.name}" and "${curr.name}"`,
      );
    }
  }

  return parsedHeaders;
}

function assertRatioWithinLimits(
  entryName: string,
  compressedSize: number,
  uncompressedSize: number,
  limits: ZipReadLimits,
): void {
  if (uncompressedSize <= RATIO_ENFORCEMENT_MIN_UNCOMPRESSED_BYTES) {
    return;
  }
  const effectiveCompressed = Math.max(1, compressedSize);
  const ratio = uncompressedSize / effectiveCompressed;
  if (ratio > limits.maxCompressionRatio) {
    throw new Error(
      `ZIP entry "${entryName}" exceeds max compression ratio (${ratio.toFixed(1)}x > ${limits.maxCompressionRatio}x)`,
    );
  }
}

function inflateRawBoundedStream(
  compressedSlice: Buffer,
  entryName: string,
  maxBytes: number,
  maxCompressionRatio: number,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const inflater = createInflateRaw();
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      inflater.destroy();
      reject(err);
    };

    inflater.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        fail(
          new Error(
            `ZIP entry "${entryName}" exceeds uncompressed size cap (${total} > ${maxBytes} bytes)`,
          ),
        );
        return;
      }
      if (total > RATIO_ENFORCEMENT_MIN_UNCOMPRESSED_BYTES) {
        const ratio = total / Math.max(1, compressedSlice.byteLength);
        if (ratio > maxCompressionRatio) {
          fail(
            new Error(
              `ZIP entry "${entryName}" exceeds max compression ratio (${ratio.toFixed(1)}x > ${maxCompressionRatio}x)`,
            ),
          );
          return;
        }
      }
      chunks.push(chunk);
    });

    inflater.on('error', (err) => fail(err));
    inflater.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });

    inflater.end(compressedSlice);
  });
}

/**
 * Streaming, ZIP-bomb-hardened archive reader supporting Stored (0) and Deflate (8)
 * via `node:zlib` `createInflateRaw`. Enforces entry-count, per-entry uncompressed size,
 * cumulative uncompressed size, compression ratio, slice bounds, and overlap caps (BUG-033).
 */
export async function readZipEntriesStream(
  zipBuffer: Buffer,
  limitsOverride: Partial<ZipReadLimits> = {},
): Promise<ZipEntry[]> {
  const limits: ZipReadLimits = { ...DEFAULT_ZIP_READ_LIMITS, ...limitsOverride };
  const headers = parseAndValidateZipDirectory(zipBuffer, limits);

  const entries: ZipEntry[] = [];
  let cumulativeUncompressed = 0;

  for (const h of headers) {
    if (h.isDirectory) {
      entries.push({ name: h.safeName, isDirectory: true, data: Buffer.alloc(0) });
      continue;
    }

    const remainingBudget = limits.maxTotalUncompressedBytes - cumulativeUncompressed;
    const entryBudget = Math.min(limits.maxEntryUncompressedBytes, remainingBudget);
    if (entryBudget < 0) {
      throw new Error(
        `ZIP archive exceeds total uncompressed size cap (${limits.maxTotalUncompressedBytes} bytes)`,
      );
    }

    const compressedSlice = zipBuffer.subarray(h.dataStart, h.dataEnd);
    let data: Buffer;
    if (h.compressionMethod === 0) {
      if (compressedSlice.byteLength > entryBudget) {
        throw new Error(
          `ZIP entry "${h.safeName}" exceeds uncompressed size cap (${compressedSlice.byteLength} > ${entryBudget} bytes)`,
        );
      }
      data = Buffer.from(compressedSlice);
    } else if (h.compressionMethod === 8) {
      data = await inflateRawBoundedStream(
        compressedSlice,
        h.safeName,
        entryBudget,
        limits.maxCompressionRatio,
      );
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${h.compressionMethod} for "${h.safeName}"`,
      );
    }

    assertRatioWithinLimits(h.safeName, h.compressedSize, data.byteLength, limits);
    cumulativeUncompressed += data.byteLength;
    if (cumulativeUncompressed > limits.maxTotalUncompressedBytes) {
      throw new Error(
        `ZIP archive exceeds total uncompressed size cap (${cumulativeUncompressed} > ${limits.maxTotalUncompressedBytes} bytes)`,
      );
    }

    entries.push({ name: h.safeName, isDirectory: false, data });
  }

  return entries;
}

/**
 * Synchronous bounded ZIP archive reader (used by synchronous test assertions).
 * Enforces identical entry-count, per-entry `maxOutputLength`, cumulative total,
 * compression-ratio, slice-bounds, and overlap-bomb caps as `readZipEntriesStream`.
 */
export function readZipEntries(
  zipBuffer: Buffer,
  limitsOverride: Partial<ZipReadLimits> = {},
): ZipEntry[] {
  const limits: ZipReadLimits = { ...DEFAULT_ZIP_READ_LIMITS, ...limitsOverride };
  const headers = parseAndValidateZipDirectory(zipBuffer, limits);

  const entries: ZipEntry[] = [];
  let cumulativeUncompressed = 0;

  for (const h of headers) {
    if (h.isDirectory) {
      entries.push({ name: h.safeName, isDirectory: true, data: Buffer.alloc(0) });
      continue;
    }

    const remainingBudget = limits.maxTotalUncompressedBytes - cumulativeUncompressed;
    const entryBudget = Math.min(limits.maxEntryUncompressedBytes, remainingBudget);
    const compressedSlice = zipBuffer.subarray(h.dataStart, h.dataEnd);

    let data: Buffer;
    if (h.compressionMethod === 0) {
      if (compressedSlice.byteLength > entryBudget) {
        throw new Error(
          `ZIP entry "${h.safeName}" exceeds uncompressed size cap (${compressedSlice.byteLength} > ${entryBudget} bytes)`,
        );
      }
      data = Buffer.from(compressedSlice);
    } else if (h.compressionMethod === 8) {
      try {
        // Node's `inflateRawSync` requires `maxOutputLength >= 1`; when `entryBudget === 0`
        // (archive reached exact cumulative cap and next entry is a 0-byte deflated file),
        // inflate with maxOutputLength=1 and reject any non-empty output.
        data = inflateRawSync(compressedSlice, { maxOutputLength: Math.max(1, entryBudget) });
        if (data.byteLength > entryBudget) {
          throw new Error(
            `ZIP entry "${h.safeName}" exceeds uncompressed size cap (${data.byteLength} > ${entryBudget} bytes)`,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `ZIP entry "${h.safeName}" decompression failed or exceeded uncompressed size cap (${entryBudget} bytes): ${msg}`,
        );
      }
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${h.compressionMethod} for "${h.safeName}"`,
      );
    }

    assertRatioWithinLimits(h.safeName, h.compressedSize, data.byteLength, limits);
    cumulativeUncompressed += data.byteLength;
    if (cumulativeUncompressed > limits.maxTotalUncompressedBytes) {
      throw new Error(
        `ZIP archive exceeds total uncompressed size cap (${cumulativeUncompressed} > ${limits.maxTotalUncompressedBytes} bytes)`,
      );
    }

    entries.push({ name: h.safeName, isDirectory: false, data });
  }

  return entries;
}

// Standard CRC-32 table for creating valid ZIP archives in tests/exports
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal zero-dependency ZIP archive writer (Deflate compression) used for
 * deterministic Notion export fixture tests and portability round-trips.
 */
export function buildZipBuffer(
  files: ReadonlyArray<{ name: string; content: string | Buffer }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name.replace(/\\/g, '/'), 'utf8');
    const rawData = Buffer.isBuffer(file.content)
      ? file.content
      : Buffer.from(file.content, 'utf8');
    const compressed = deflateRawSync(rawData);
    const checksum = crc32(rawData);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}
