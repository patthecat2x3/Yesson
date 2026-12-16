import { z } from 'zod';

const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let lastTimestampMs = 0;
let lastSeq = 0;

/**
 * Generates an RFC 9562 monotonic UUIDv7 string (48-bit Unix ms timestamp +
 * 12-bit monotonic sequence + 62-bit cryptographic randomness).
 */
export function createUuidV7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  let ts = Math.trunc(nowMs);
  if (ts <= lastTimestampMs) {
    lastSeq += 1;
    if (lastSeq > 0x0fff) {
      ts = lastTimestampMs + 1;
      lastSeq = 0;
    } else {
      ts = lastTimestampMs;
    }
  } else {
    lastSeq = ((bytes[6]! & 0x0f) << 8) | bytes[7]!;
  }
  lastTimestampMs = ts;

  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = Math.floor(ts / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(ts / 0x100000000) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;

  // Version 7 (0111) + 12-bit sequence
  bytes[6] = 0x70 | ((lastSeq >>> 8) & 0x0f);
  bytes[7] = lastSeq & 0xff;

  // Variant 10xx
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isUuidV7(value: string): boolean {
  return UUID_V7_REGEX.test(value);
}

export function extractUuidV7Timestamp(value: string): number {
  if (!isUuidV7(value)) {
    throw new Error(`Invalid UUIDv7: "${value}"`);
  }
  const hex = value.replace(/-/g, '').slice(0, 12);
  return Number.parseInt(hex, 16);
}

export const uuidV7Schema = z
  .string()
  .regex(UUID_V7_REGEX, 'Must be a valid RFC 9562 UUIDv7');

export type UuidV7 = z.infer<typeof uuidV7Schema>;
