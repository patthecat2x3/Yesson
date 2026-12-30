import { HocuspocusProvider } from '@hocuspocus/provider';
import {
  DatabaseRoomEventSchema,
  type DatabaseRoomEvent,
  formatDatabaseRoomName,
  formatPageRoomName,
  isUuidV7,
} from '@yesson/contracts';
import {
  Awareness,
  type CollaboratorPresence,
  getCollaboratorsFromAwareness,
  type PresenceUser,
  type Y,
} from '@yesson/editor';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readNavigatorOnline } from '../hooks/useNetworkStatus';
import { isBroadcastOrigin, isIndexedDbOrigin } from './offline-yjs';
import {
  getDerivedWsUrl,
  getNativeSessionToken,
  getSameOriginWsUrl,
  normalizeWsUrl,
  subscribeNativeSessionToken,
} from './server-config';

/**
 * Resolves the Hocuspocus authentication token:
 * 1. Explicit caller override (`token`),
 * 2. Native Tauri Bearer session token (`getNativeSessionToken()`),
 * 3. Same-origin cookie fallback (`'cookie-session'`).
 */
export function resolveRealtimeAuthToken(explicitToken?: string): string {
  if (explicitToken && explicitToken.trim().length > 0) {
    return explicitToken.trim();
  }
  const nativeToken = getNativeSessionToken();
  if (nativeToken) {
    return nativeToken;
  }
  return 'cookie-session';
}

function useLiveNativeSessionToken(): string | null {
  const [nativeToken, setNativeToken] = useState<string | null>(() => getNativeSessionToken());
  useEffect(() => {
    setNativeToken(getNativeSessionToken());
    return subscribeNativeSessionToken(() => {
      setNativeToken(getNativeSessionToken());
    });
  }, []);
  return nativeToken;
}

export type OfflineSyncBadgeState = 'synced' | 'offline' | 'syncing';

export interface OfflineSyncStatusInput {
  isOnline: boolean;
  canConnectRemote: boolean;
  wsConnected: boolean;
  wsSynced: boolean;
  pendingLocalUpdates: number;
  reconnecting?: boolean;
}

/**
 * Pure helper computing the top-bar Offline / Syncing badge state from
 * browser connectivity, Hocuspocus WS connection/sync state, and queued local edits.
 */
export function computeOfflineSyncBadgeState(input: OfflineSyncStatusInput): OfflineSyncBadgeState {
  if (!input.isOnline) {
    return 'offline';
  }
  if (input.canConnectRemote) {
    if (
      !input.wsConnected ||
      !input.wsSynced ||
      input.pendingLocalUpdates > 0 ||
      input.reconnecting
    ) {
      return 'syncing';
    }
    return 'synced';
  }
  if (input.reconnecting || input.pendingLocalUpdates > 0) {
    return 'syncing';
  }
  return 'synced';
}

export function getRealtimeWsUrl(options?: { allowSameOriginFallback?: boolean }): string | null {
  if (typeof window !== 'undefined') {
    try {
      const param = new URLSearchParams(window.location.search).get('wsUrl');
      if (param) {
        return normalizeWsUrl(param);
      }
    } catch {
      // Ignore malformed query param
    }
  }
  const derived = getDerivedWsUrl();
  if (derived) return derived;
  if (options?.allowSameOriginFallback) {
    return getSameOriginWsUrl();
  }
  return null;
}

export interface UsePageRealtimeOptions {
  workspaceId: string;
  pageId: string;
  ydoc: Y.Doc;
  presenceUser: PresenceUser;
  token?: string;
  wsUrl?: string | null;
  isOnline?: boolean;
  allowSameOriginWs?: boolean;
  /** When false, suppresses remote Hocuspocus connection (e.g. when sharing another pane's room). */
  enabled?: boolean;
  /**
   * When true, keeps local Awareness stable (preventing editor teardown) while deferring
   * HocuspocusProvider connection until an optimistic `POST /internal/pages` finishes committing.
   */
  deferRemoteConnect?: boolean;
}

export interface PageRealtimeState {
  awareness: Awareness;
  collaborators: CollaboratorPresence[];
  connected: boolean;
  wsSynced: boolean;
  canConnectRemote: boolean;
  pendingLocalUpdates: number;
  syncState: OfflineSyncBadgeState;
}

/**
 * Connects a page's `Y.Doc` and `Awareness` to Hocuspocus when `VITE_WS_URL`
 * (or desktop server config / `?wsUrl=`) is configured, handles offline queueing
 * and immediate reconnect CRDT merge on network restoration, and falls back
 * seamlessly to a local `Awareness` instance in standalone frontend mode.
 */
export function usePageRealtime({
  workspaceId,
  pageId,
  ydoc,
  presenceUser,
  token,
  wsUrl,
  isOnline: isOnlineProp,
  allowSameOriginWs = false,
  enabled = true,
  deferRemoteConnect = false,
}: UsePageRealtimeOptions): PageRealtimeState {
  const isOnline = isOnlineProp ?? readNavigatorOnline();
  const liveNativeToken = useLiveNativeSessionToken();
  const effectiveToken = token ?? liveNativeToken ?? 'cookie-session';
  const resolvedWsUrl =
    wsUrl !== undefined ? wsUrl : getRealtimeWsUrl({ allowSameOriginFallback: allowSameOriginWs });
  const canConnectRemote =
    enabled &&
    !deferRemoteConnect &&
    Boolean(resolvedWsUrl) &&
    isUuidV7(workspaceId) &&
    isUuidV7(pageId);

  const localAwareness = useMemo(() => new Awareness(ydoc), [ydoc]);
  const [connected, setConnected] = useState(false);
  const [wsSynced, setWsSynced] = useState(false);
  const [collaborators, setCollaborators] = useState<CollaboratorPresence[]>([]);
  const [pendingLocalUpdates, setPendingLocalUpdates] = useState(0);
  const [standaloneSyncing, setStandaloneSyncing] = useState(false);

  const providerRef = useRef<HocuspocusProvider | null>(null);
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const prevOnlineRef = useRef(isOnline);
  const pendingLocalUpdatesRef = useRef(pendingLocalUpdates);
  pendingLocalUpdatesRef.current = pendingLocalUpdates;

  useEffect(() => {
    if (!enabled) {
      localAwareness.destroy();
      return undefined;
    }
    return () => {
      localAwareness.destroy();
    };
  }, [enabled, localAwareness]);

  // Reset per-page counters when switching pages
  useEffect(() => {
    setPendingLocalUpdates(0);
    setWsSynced(false);
    setStandaloneSyncing(false);
  }, [workspaceId, pageId]);

  // Track local Y.Doc mutations queued while offline / disconnected from Hocuspocus
  useEffect(() => {
    const handleUpdate = (_update: Uint8Array, origin: unknown) => {
      if (isIndexedDbOrigin(origin) || isBroadcastOrigin(origin)) return;
      if (providerRef.current && origin === providerRef.current) return;
      if (!isOnlineRef.current || (canConnectRemote && !connectedRef.current)) {
        setPendingLocalUpdates((n) => n + 1);
      }
    };
    ydoc.on('update', handleUpdate);
    return () => {
      ydoc.off('update', handleUpdate);
    };
  }, [canConnectRemote, ydoc]);

  // Standalone offline -> online brief syncing flush indicator
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!isOnline) {
      setStandaloneSyncing(false);
      return undefined;
    }
    if (!wasOnline && isOnline && !canConnectRemote) {
      if (pendingLocalUpdatesRef.current > 0) {
        setStandaloneSyncing(true);
        const timer = window.setTimeout(() => {
          setPendingLocalUpdates(0);
          setStandaloneSyncing(false);
        }, 450);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [canConnectRemote, isOnline]);

  // Bind HocuspocusProvider directly to the stable `localAwareness` instance so WS
  // connect/disconnect/offline/online cycles NEVER swap the Awareness object or tear down Tiptap (PERF-006).
  useEffect(() => {
    if (!canConnectRemote || !resolvedWsUrl) {
      providerRef.current = null;
      setConnected(false);
      setWsSynced(false);
      return;
    }

    const roomName = formatPageRoomName(workspaceId, pageId);
    const provider = new HocuspocusProvider({
      url: resolvedWsUrl,
      name: roomName,
      document: ydoc,
      awareness: localAwareness,
      connect: isOnlineRef.current,
      token: effectiveToken,
      onConnect() {
        setConnected(true);
        if (provider.isSynced) {
          setWsSynced(true);
          setPendingLocalUpdates(0);
        }
      },
      onStatus({ status }) {
        if (status === 'connected') {
          setConnected(true);
        } else if (status === 'disconnected') {
          setConnected(false);
          setWsSynced(false);
        }
      },
      onSynced({ state }) {
        if (state) {
          setConnected(true);
          setWsSynced(true);
          setPendingLocalUpdates(0);
        }
      },
      onDisconnect() {
        provider.isSynced = false;
        setConnected(false);
        setWsSynced(false);
      },
    });

    providerRef.current = provider;

    return () => {
      providerRef.current = null;
      // Detach our stable awareness from provider before destroy so Hocuspocus does not
      // prematurely destroy an awareness instance still owned by localAwareness's effect.
      provider.configuration.awareness = null;
      provider.destroy();
      setConnected(false);
      setWsSynced(false);
    };
  }, [canConnectRemote, effectiveToken, localAwareness, pageId, resolvedWsUrl, workspaceId, ydoc]);

  // Pause/resume WS transport on offline/online transitions without recreating provider or Awareness
  useEffect(() => {
    const provider = providerRef.current;
    if (!provider || !canConnectRemote) return;
    if (isOnline) {
      void provider.connect();
    } else {
      provider.isSynced = false;
      provider.disconnect();
      setConnected(false);
      setWsSynced(false);
    }
  }, [canConnectRemote, isOnline]);

  useEffect(() => {
    if (!enabled) {
      setCollaborators((prev) => (prev.length === 0 ? prev : []));
      return undefined;
    }
    localAwareness.setLocalStateField('user', {
      id: presenceUser.id,
      name: presenceUser.name,
      color: presenceUser.color,
      avatarUrl: presenceUser.avatarUrl ?? null,
    });

    const syncCollaborators = () => {
      setCollaborators(getCollaboratorsFromAwareness(localAwareness, { includeLocal: false }));
    };

    syncCollaborators();
    localAwareness.on('change', syncCollaborators);
    return () => {
      localAwareness.off('change', syncCollaborators);
    };
  }, [
    enabled,
    localAwareness,
    presenceUser.avatarUrl,
    presenceUser.color,
    presenceUser.id,
    presenceUser.name,
  ]);

  const syncState = computeOfflineSyncBadgeState({
    isOnline,
    canConnectRemote,
    wsConnected: connected,
    wsSynced,
    pendingLocalUpdates,
    reconnecting: standaloneSyncing,
  });

  return {
    awareness: localAwareness,
    collaborators,
    connected,
    wsSynced,
    canConnectRemote,
    pendingLocalUpdates,
    syncState,
  };
}

export interface UseDatabaseRealtimeOptions {
  workspaceId: string;
  collectionId: string;
  token?: string;
  wsUrl?: string | null;
  isOnline?: boolean;
  allowSameOriginWs?: boolean;
  onEvent: (event: DatabaseRoomEvent) => void;
}

/**
 * Subscribes an open Table/Board/Calendar/List/Gallery/Timeline database view
 * to live `DatabaseRoomEvent` stateless broadcasts on room `db:<workspaceId>:<collectionId>`.
 */
export function useDatabaseRealtime({
  workspaceId,
  collectionId,
  token,
  wsUrl,
  isOnline = true,
  allowSameOriginWs = false,
  onEvent,
}: UseDatabaseRealtimeOptions): { connected: boolean } {
  const liveNativeToken = useLiveNativeSessionToken();
  const effectiveToken = token ?? liveNativeToken ?? 'cookie-session';
  const resolvedWsUrl =
    wsUrl !== undefined ? wsUrl : getRealtimeWsUrl({ allowSameOriginFallback: allowSameOriginWs });
  const canConnectRemote =
    Boolean(resolvedWsUrl) && isUuidV7(workspaceId) && isUuidV7(collectionId) && isOnline;
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!canConnectRemote || !resolvedWsUrl) {
      setConnected(false);
      return;
    }

    const roomName = formatDatabaseRoomName(workspaceId, collectionId);
    const provider = new HocuspocusProvider({
      url: resolvedWsUrl,
      name: roomName,
      token: effectiveToken,
      onConnect() {
        setConnected(true);
      },
      onDisconnect() {
        setConnected(false);
      },
      onStateless({ payload }) {
        try {
          const parsedJson: unknown = JSON.parse(payload);
          const parsed = DatabaseRoomEventSchema.safeParse(parsedJson);
          if (parsed.success) {
            onEventRef.current(parsed.data);
          }
        } catch {
          // Ignore non-JSON stateless payloads
        }
      },
    });

    return () => {
      provider.destroy();
      setConnected(false);
    };
  }, [canConnectRemote, collectionId, effectiveToken, resolvedWsUrl, workspaceId]);

  return { connected };
}
