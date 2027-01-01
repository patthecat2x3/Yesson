import { describe, expect, it } from 'vitest';
import { isDatabaseOfflineReadOnly, shouldPersistDatabaseSliceCache } from './offline-lock';

describe('database offline read-only lock', () => {
  it.each([
    { isOffline: false, isServerConnected: false, expectedLocked: false, expectedCache: true },
    { isOffline: true, isServerConnected: false, expectedLocked: false, expectedCache: true },
    { isOffline: false, isServerConnected: true, expectedLocked: false, expectedCache: true },
    { isOffline: true, isServerConnected: true, expectedLocked: true, expectedCache: false },
  ])(
    'isOffline=$isOffline, isServerConnected=$isServerConnected -> locked=$expectedLocked, cache=$expectedCache',
    ({ isOffline, isServerConnected, expectedLocked, expectedCache }) => {
      expect(isDatabaseOfflineReadOnly(isOffline, isServerConnected)).toBe(expectedLocked);
      expect(shouldPersistDatabaseSliceCache(isOffline, isServerConnected)).toBe(expectedCache);
    },
  );
});
