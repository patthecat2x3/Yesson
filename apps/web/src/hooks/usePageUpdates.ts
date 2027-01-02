import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import type { PageActivityItem } from '@yesson/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../lib/collaboration-api';
import { enqueueRequest } from '../lib/request-queue';
import type { ClientPageActivityCategory, ClientPageActivityItem } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';

/** The server writes edits and sharing changes to the feed every 5 seconds. */
const FEED_DELAY_MS = 6_500;
const SAME_EVENT_WINDOW_MS = 15_000;

export type ActivityExtras = Partial<
  Pick<
    ClientPageActivityItem,
    'pageTitle' | 'pageIcon' | 'breadcrumbPath' | 'titleDiff' | 'propertyDiff' | 'snapshotId'
  >
>;

export interface UsePageUpdatesOptions {
  /** True when signed in to a server that stores updates; otherwise they stay on this device. */
  serverSync: boolean;
  workspaceId: string;
  activePageId: string;
  people: readonly WorkspacePerson[];
  currentUser: WorkspacePerson;
  pushToast: (input: { message: string }) => void;
}

/**
 * Combines the server's feed with what was just done here. An event from both keeps the server's
 * record and the before and after details only this device knows. Quick successive edits are saved
 * once, so one server edit stands for all of them.
 */
export function mergePageActivities(
  serverItems: readonly PageActivityItem[],
  localItems: readonly ClientPageActivityItem[],
  people: readonly WorkspacePerson[],
  currentUser: WorkspacePerson,
): ClientPageActivityItem[] {
  const unmatched = [...localItems];
  const merged = serverItems.map((item): ClientPageActivityItem => {
    const time = Date.parse(item.created_at);
    const isSame = (local: ClientPageActivityItem) =>
      local.category === item.category &&
      local.actorId === item.actor_id &&
      (item.category === 'edit' || local.eventType === item.event_type) &&
      Math.abs(Date.parse(local.createdAt) - time) <= SAME_EVENT_WINDOW_MS;
    let details: ClientPageActivityItem | undefined;
    for (;;) {
      const index = unmatched.findIndex(isSame);
      if (index < 0) break;
      const [local] = unmatched.splice(index, 1);
      details ??= local;
      if (item.category !== 'edit') break;
    }
    const person =
      item.actor_id === currentUser.id ? currentUser : people.find((p) => p.id === item.actor_id);
    return {
      ...details,
      id: item.id,
      pageId: item.page_id,
      category: item.category,
      eventType: item.event_type,
      actorId: item.actor_id ?? '',
      actorName: person?.name ?? '',
      actorAvatar: person?.avatar ?? '👤',
      summary: item.summary,
      createdAt: item.created_at,
    };
  });
  return [...merged, ...unmatched].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

export function usePageUpdates({
  serverSync,
  workspaceId,
  activePageId,
  people,
  currentUser,
  pushToast,
}: UsePageUpdatesOptions) {
  const [localActivities, setLocalActivities] = useState<Record<string, ClientPageActivityItem[]>>(
    {},
  );
  const [serverActivities, setServerActivities] = useState<Record<string, PageActivityItem[]>>({});
  const [followedPageIds, setFollowedPageIds] = useState<Record<string, boolean>>({});
  const followedRef = useRef(followedPageIds);
  followedRef.current = followedPageIds;
  const followRevisionRef = useRef(0);
  const feedTimersRef = useRef(new Map<string, number>());

  const isStored = useCallback(
    (pageId: string) => serverSync && isUuidV7(workspaceId) && isUuidV7(pageId),
    [serverSync, workspaceId],
  );

  const refreshPageUpdates = useCallback(
    async (pageId: string) => {
      if (!isStored(pageId)) return;
      const revision = followRevisionRef.current;
      try {
        const res = await api.getPageUpdates(workspaceId, pageId);
        setServerActivities((prev) => ({ ...prev, [pageId]: res.items }));
        if (followRevisionRef.current === revision) {
          setFollowedPageIds((prev) => ({ ...prev, [pageId]: res.is_following }));
        }
      } catch {
        // The page may not be saved yet, or the server is out of reach.
      }
    },
    [isStored, workspaceId],
  );

  useEffect(() => {
    if (activePageId) void refreshPageUpdates(activePageId);
  }, [activePageId, refreshPageUpdates]);

  useEffect(() => {
    const timers = feedTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const recordPageActivity = useCallback(
    (
      pageId: string,
      category: ClientPageActivityCategory,
      eventType: string,
      summary: string,
      extras?: ActivityExtras,
    ) => {
      const item: ClientPageActivityItem = {
        id: createUuidV7(),
        pageId,
        category,
        eventType,
        actorId: currentUser.id,
        actorName: currentUser.name,
        actorAvatar: currentUser.avatar,
        summary,
        createdAt: new Date().toISOString(),
        ...extras,
      };
      setLocalActivities((prev) => ({ ...prev, [pageId]: [item, ...(prev[pageId] ?? [])] }));
      if (!isStored(pageId)) return;
      const timers = feedTimersRef.current;
      window.clearTimeout(timers.get(pageId));
      timers.set(
        pageId,
        window.setTimeout(() => {
          timers.delete(pageId);
          void refreshPageUpdates(pageId);
        }, FEED_DELAY_MS),
      );
    },
    [currentUser, isStored, refreshPageUpdates],
  );

  const handleToggleFollow = useCallback(
    (pageId: string) => {
      const following = !followedRef.current[pageId];
      const show = (value: boolean) => {
        followedRef.current = { ...followedRef.current, [pageId]: value };
        setFollowedPageIds(followedRef.current);
      };
      show(following);
      if (!isStored(pageId)) return;
      const revision = ++followRevisionRef.current;
      void enqueueRequest(`follow:${pageId}`, () =>
        api.setPageFollow(workspaceId, pageId, following),
      ).catch(() => {
        if (followRevisionRef.current !== revision) return;
        show(!following);
        pushToast({ message: 'Could not update page notifications' });
      });
    },
    [isStored, pushToast, workspaceId],
  );

  const activitiesByPage = useMemo(() => {
    const pageIds = new Set([...Object.keys(localActivities), ...Object.keys(serverActivities)]);
    return Object.fromEntries(
      [...pageIds].map((pageId) => [
        pageId,
        mergePageActivities(
          serverActivities[pageId] ?? [],
          localActivities[pageId] ?? [],
          people,
          currentUser,
        ),
      ]),
    );
  }, [currentUser, localActivities, people, serverActivities]);

  return {
    activitiesByPage,
    followedPageIds,
    recordPageActivity,
    refreshPageUpdates,
    handleToggleFollow,
  };
}
