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

export function getRealtimeWsUrl(): string | null {
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.[
    'VITE_WS_URL'
  ];
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim();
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
}

export interface PageRealtimeState {
  awareness: Awareness;
  collaborators: CollaboratorPresence[];
  connected: boolean;
}

/**
 * Connects a page's `Y.Doc` and `Awareness` to Hocuspocus when `VITE_WS_URL`
 * (or `wsUrl`) is configured, and falls back seamlessly to a local `Awareness`
 * instance when running in standalone frontend mode.
 */
export function usePageRealtime({
  workspaceId,
  pageId,
  ydoc,
  presenceUser,
  token,
  wsUrl,
}: UsePageRealtimeOptions): PageRealtimeState {
  const resolvedWsUrl = wsUrl !== undefined ? wsUrl : getRealtimeWsUrl();
  const canConnectRemote =
    Boolean(resolvedWsUrl) && isUuidV7(workspaceId) && isUuidV7(pageId);

  const localAwareness = useMemo(() => new Awareness(ydoc), [ydoc]);
  const [activeAwareness, setActiveAwareness] = useState<Awareness>(localAwareness);
  const [collaborators, setCollaborators] = useState<CollaboratorPresence[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    setActiveAwareness(localAwareness);
  }, [localAwareness]);

  useEffect(() => {
    if (!canConnectRemote || !resolvedWsUrl) {
      setConnected(false);
      return;
    }

    const roomName = formatPageRoomName(workspaceId, pageId);
    const provider = new HocuspocusProvider({
      url: resolvedWsUrl,
      name: roomName,
      document: ydoc,
      ...(token ? { token } : {}),
      onConnect() {
        setConnected(true);
      },
      onDisconnect() {
        setConnected(false);
      },
    });

    const providerAwareness = provider.awareness ?? localAwareness;
    setActiveAwareness(providerAwareness);

    return () => {
      provider.destroy();
      setConnected(false);
      setActiveAwareness(localAwareness);
    };
  }, [canConnectRemote, localAwareness, pageId, resolvedWsUrl, token, workspaceId, ydoc]);

  useEffect(() => {
    activeAwareness.setLocalStateField('user', {
      id: presenceUser.id,
      name: presenceUser.name,
      color: presenceUser.color,
      avatarUrl: presenceUser.avatarUrl ?? null,
    });

    const syncCollaborators = () => {
      setCollaborators(getCollaboratorsFromAwareness(activeAwareness, { includeLocal: false }));
    };

    syncCollaborators();
    activeAwareness.on('change', syncCollaborators);
    return () => {
      activeAwareness.off('change', syncCollaborators);
    };
  }, [
    activeAwareness,
    presenceUser.avatarUrl,
    presenceUser.color,
    presenceUser.id,
    presenceUser.name,
  ]);

  return {
    awareness: activeAwareness,
    collaborators,
    connected,
  };
}

export interface UseDatabaseRealtimeOptions {
  workspaceId: string;
  collectionId: string;
  token?: string;
  wsUrl?: string | null;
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
  onEvent,
}: UseDatabaseRealtimeOptions): { connected: boolean } {
  const resolvedWsUrl = wsUrl !== undefined ? wsUrl : getRealtimeWsUrl();
  const canConnectRemote =
    Boolean(resolvedWsUrl) && isUuidV7(workspaceId) && isUuidV7(collectionId);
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
      ...(token ? { token } : {}),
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
  }, [canConnectRemote, collectionId, resolvedWsUrl, token, workspaceId]);

  return { connected };
}
