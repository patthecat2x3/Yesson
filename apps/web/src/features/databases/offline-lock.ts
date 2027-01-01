/**
 * Database mutations require server connectivity only when the workspace is
 * connected to a remote server (`server-api` mode). In local-only mode
 * (`local-offline`), all database state lives in-browser and IndexedDB, so
 * browser offline status must not lock databases read-only.
 */
export function isDatabaseOfflineReadOnly(isOffline: boolean, isServerConnected: boolean): boolean {
  return isOffline && isServerConnected;
}

/**
 * Persist database view slices into IndexedDB whenever the database is editable
 * (online in any mode, or offline in local-only mode). When offline in
 * `server-api` mode, preserve the last online snapshot untouched.
 */
export function shouldPersistDatabaseSliceCache(
  isOffline: boolean,
  isServerConnected: boolean,
): boolean {
  return !isDatabaseOfflineReadOnly(isOffline, isServerConnected);
}
