import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import type { InboxNotification, Reminder } from '@yesson/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../lib/collaboration-api';
import { enqueueRequest } from '../lib/request-queue';
import type {
  LocalInboxNotification,
  LocalNotificationKind,
  LocalReminder,
  WorkspacePerson,
} from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import type { NotificationPreferences } from '../types/workspace';

const POLL_INTERVAL_MS = 30_000;
/** The server delivers due reminders every 15 seconds. */
const DELIVERY_GRACE_MS = 16_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const ARCHIVE_BATCH_SIZE = 10;

export interface UseInboxSyncOptions {
  /** True when signed in to a server that stores the Inbox; otherwise it stays on this device. */
  serverSync: boolean;
  workspaceId: string;
  pages: readonly WorkspacePageRecord[];
  people: readonly WorkspacePerson[];
  currentUser: WorkspacePerson;
  notificationPrefs?: NotificationPreferences | undefined;
  pushToast: (input: { message: string }) => void;
}

function toNotification(item: InboxNotification): LocalInboxNotification {
  return {
    id: item.id,
    workspaceId: item.workspace_id,
    userId: item.user_id,
    kind: item.kind,
    title: item.title,
    body: item.body,
    pageId: item.page_id,
    blockUuid: item.block_uuid,
    actorId: item.actor_id,
    reminderId: item.reminder_id,
    isRead: item.is_read,
    isArchived: item.is_archived,
    createdAt: item.created_at,
  };
}

function toReminder(item: Reminder): LocalReminder {
  return {
    id: item.id,
    workspaceId: item.workspace_id,
    userId: item.user_id,
    pageId: item.page_id,
    pageTitle: '',
    blockUuid: item.block_uuid,
    title: item.title,
    remindAt: item.remind_at,
    status: item.status,
    deliveredAt: item.delivered_at,
    createdAt: item.created_at,
  };
}

function isVisibleWithPrefs(
  kind: LocalNotificationKind,
  prefs: NotificationPreferences | undefined,
): boolean {
  if (!prefs) return true;
  if (kind === 'mention') return prefs.mentions;
  if (kind === 'comment_reply') return prefs.replies;
  if (kind === 'reminder') return prefs.reminders;
  if (kind === 'page_update') return prefs.pageUpdates ?? true;
  return true;
}

export function useInboxSync({
  serverSync,
  workspaceId,
  pages,
  people,
  currentUser,
  notificationPrefs,
  pushToast,
}: UseInboxSyncOptions) {
  const [reminders, setReminders] = useState<LocalReminder[]>([]);
  const [notifications, setNotifications] = useState<LocalInboxNotification[]>([]);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const remindersRef = useRef(reminders);
  remindersRef.current = reminders;
  const stored = serverSync && isUuidV7(workspaceId);

  /** Counts changes made here, to drop lists that were read before the latest one. */
  const revisionRef = useRef(0);
  const savingRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!stored || savingRef.current > 0) return;
    const revision = revisionRef.current;
    try {
      const [current, archived, serverReminders] = await Promise.all([
        api.listInbox(workspaceId, 'all'),
        api.listInbox(workspaceId, 'archived'),
        api.listReminders(workspaceId),
      ]);
      if (revisionRef.current !== revision) return;
      // An item archived between the two reads is in both lists.
      const byId = new Map([...current, ...archived].map((n) => [n.id, toNotification(n)]));
      const items = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setNotifications((prev) => [...prev.filter((n) => n.workspaceId !== workspaceId), ...items]);
      setReminders((prev) => [
        ...prev.filter((r) => r.workspaceId !== workspaceId),
        ...serverReminders.map(toReminder),
      ]);
    } catch {
      // Offline or signed out: keep what is shown and try again on the next round.
    }
  }, [stored, workspaceId]);

  useEffect(() => {
    if (!stored) return;
    const refreshIfVisible = () => {
      if (document.visibilityState !== 'hidden') void refresh();
    };
    void refresh();
    const timer = window.setInterval(refreshIfVisible, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [refresh, stored]);

  /** Runs `send` for a change that is already shown, and takes it back if the server refuses. */
  const save = useCallback(
    (send: () => Promise<unknown>, undo: () => void, failure: string) => {
      revisionRef.current += 1;
      savingRef.current += 1;
      void enqueueRequest(`inbox:${workspaceId}`, send)
        .catch(() => {
          undo();
          pushToast({ message: failure });
        })
        .finally(() => {
          savingRef.current -= 1;
          revisionRef.current += 1;
          void refresh();
        });
    },
    [pushToast, refresh, workspaceId],
  );

  // On this device, due reminders are delivered here. On a server it delivers them, so this only
  // looks for them shortly after they are due.
  useEffect(() => {
    const scheduledTimes = reminders
      .filter((r) => r.status === 'scheduled' && (!stored || r.workspaceId === workspaceId))
      .map((r) => new Date(r.remindAt).getTime())
      .filter((time) => Number.isFinite(time));

    if (stored) {
      const next = Math.min(
        ...scheduledTimes.map((time) => time + DELIVERY_GRACE_MS).filter((t) => t > Date.now()),
      );
      if (!Number.isFinite(next)) return;
      const timer = window.setTimeout(
        () => void refresh(),
        Math.min(next - Date.now(), MAX_TIMEOUT_MS),
      );
      return () => window.clearTimeout(timer);
    }

    if (scheduledTimes.length === 0) return;
    const deliverDue = () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const isDue = (r: LocalReminder) =>
        r.status === 'scheduled' && new Date(r.remindAt).getTime() <= nowMs;
      setReminders((prev) => {
        const due = prev.filter(isDue);
        if (due.length === 0) return prev;
        setNotifications((prevNotifs) => {
          const delivered = new Set(prevNotifs.map((n) => n.reminderId).filter(Boolean));
          const fresh = due
            .filter((rem) => !delivered.has(rem.id))
            .map((rem) => reminderNotification(rem, nowIso));
          return fresh.length > 0 ? [...fresh, ...prevNotifs] : prevNotifs;
        });
        return prev.map((r) => (isDue(r) ? { ...r, status: 'delivered', deliveredAt: nowIso } : r));
      });
    };
    const delayMs = Math.min(...scheduledTimes) - Date.now();
    if (delayMs <= 0) {
      deliverDue();
      return;
    }
    const timer = window.setTimeout(deliverDue, Math.min(delayMs, MAX_TIMEOUT_MS));
    return () => window.clearTimeout(timer);
  }, [refresh, reminders, stored, workspaceId]);

  const handleScheduleReminder = useCallback(
    (input: {
      pageId: string;
      title: string;
      remindAtIso: string;
      blockUuid: string | null;
    }): { id: string } => {
      const id = createUuidV7();
      const nowIso = new Date().toISOString();
      const isAlreadyDue = !stored && new Date(input.remindAtIso).getTime() <= Date.now();
      const reminder: LocalReminder = {
        id,
        workspaceId,
        userId: currentUser.id,
        pageId: input.pageId,
        pageTitle: pages.find((p) => p.id === input.pageId)?.title || 'Untitled',
        blockUuid: input.blockUuid,
        title: input.title,
        remindAt: input.remindAtIso,
        status: isAlreadyDue ? 'delivered' : 'scheduled',
        deliveredAt: isAlreadyDue ? nowIso : null,
        createdAt: nowIso,
      };
      setReminders((prev) => [reminder, ...prev]);
      if (isAlreadyDue) {
        setNotifications((prev) => [reminderNotification(reminder, nowIso), ...prev]);
      }
      if (stored) {
        save(
          () =>
            api.createReminder({
              id,
              workspace_id: workspaceId,
              user_id: currentUser.id,
              page_id: input.pageId,
              block_uuid: input.blockUuid && isUuidV7(input.blockUuid) ? input.blockUuid : null,
              title: input.title,
              remind_at: new Date(input.remindAtIso).toISOString(),
            }),
          () => setReminders((prev) => prev.filter((r) => r.id !== id)),
          'Could not save this reminder',
        );
      }
      return { id };
    },
    [currentUser.id, pages, save, stored, workspaceId],
  );

  const handleDismissReminder = useCallback(
    (reminderId: string) => {
      const previous = remindersRef.current.find((r) => r.id === reminderId);
      if (!previous) return;
      const setStatus = (status: LocalReminder['status']) =>
        setReminders((prev) => prev.map((r) => (r.id === reminderId ? { ...r, status } : r)));
      setStatus('dismissed');
      if (!stored) return;
      save(
        () => api.setReminderStatus(workspaceId, reminderId, 'dismissed'),
        () => setStatus(previous.status),
        'Could not save this reminder',
      );
    },
    [save, stored, workspaceId],
  );

  const changeNotifications = useCallback(
    (
      ids: readonly string[],
      patch: Partial<Pick<LocalInboxNotification, 'isRead' | 'isArchived'>>,
      send: () => Promise<unknown>,
    ) => {
      if (ids.length === 0) return;
      const changed = new Set(ids);
      const previous = new Map(
        notificationsRef.current.filter((n) => changed.has(n.id)).map((n) => [n.id, n]),
      );
      setNotifications((prev) => prev.map((n) => (changed.has(n.id) ? { ...n, ...patch } : n)));
      if (!stored) return;
      save(
        send,
        () => setNotifications((prev) => prev.map((n) => previous.get(n.id) ?? n)),
        'Could not update your Inbox',
      );
    },
    [save, stored],
  );

  const handleSetNotificationRead = useCallback(
    (id: string, isRead: boolean) =>
      changeNotifications([id], { isRead }, () =>
        api.updateInboxItem(workspaceId, id, { is_read: isRead }),
      ),
    [changeNotifications, workspaceId],
  );

  const handleSetNotificationArchived = useCallback(
    (id: string, isArchived: boolean) =>
      changeNotifications([id], { isArchived }, () =>
        api.updateInboxItem(workspaceId, id, { is_archived: isArchived }),
      ),
    [changeNotifications, workspaceId],
  );

  const currentIds = useCallback(
    (wanted: (n: LocalInboxNotification) => boolean) =>
      notificationsRef.current
        .filter((n) => n.workspaceId === workspaceId && !n.isArchived && wanted(n))
        .map((n) => n.id),
    [workspaceId],
  );

  const handleMarkAllNotificationsRead = useCallback(
    () =>
      changeNotifications(
        currentIds((n) => !n.isRead),
        { isRead: true },
        () => api.markInboxRead(workspaceId),
      ),
    [changeNotifications, currentIds, workspaceId],
  );

  const handleArchiveAllNotifications = useCallback(() => {
    const ids = currentIds(() => true);
    changeNotifications(ids, { isArchived: true }, async () => {
      for (let i = 0; i < ids.length; i += ARCHIVE_BATCH_SIZE) {
        await Promise.all(
          ids
            .slice(i, i + ARCHIVE_BATCH_SIZE)
            .map((id) => api.updateInboxItem(workspaceId, id, { is_archived: true })),
        );
      }
    });
  }, [changeNotifications, currentIds, workspaceId]);

  const pageTitles = useMemo(() => new Map(pages.map((p) => [p.id, p.title])), [pages]);

  const workspaceReminders = useMemo(
    () =>
      reminders
        .filter((r) => r.workspaceId === workspaceId)
        .map((r) =>
          r.pageTitle ? r : { ...r, pageTitle: pageTitles.get(r.pageId) || 'Untitled' },
        ),
    [pageTitles, reminders, workspaceId],
  );

  const workspaceNotifications = useMemo(
    () =>
      notifications
        .filter(
          (n) => n.workspaceId === workspaceId && isVisibleWithPrefs(n.kind, notificationPrefs),
        )
        .map((n) => {
          if (!stored) return n;
          const pageTitle = n.pageId ? pageTitles.get(n.pageId) || 'Untitled' : '';
          return {
            ...n,
            pageTitle,
            actorName: people.find((p) => p.id === n.actorId)?.name ?? null,
            body: n.kind === 'reminder' && pageTitle ? `Due on “${pageTitle}”` : n.body,
          };
        }),
    [notificationPrefs, notifications, pageTitles, people, stored, workspaceId],
  );

  const inboxUnreadCount = useMemo(
    () => workspaceNotifications.filter((n) => !n.isArchived && !n.isRead).length,
    [workspaceNotifications],
  );

  return {
    reminders,
    workspaceReminders,
    notifications,
    setNotifications,
    workspaceNotifications,
    inboxUnreadCount,
    handleScheduleReminder,
    handleDismissReminder,
    handleSetNotificationRead,
    handleSetNotificationArchived,
    handleMarkAllNotificationsRead,
    handleArchiveAllNotifications,
  };
}

function reminderNotification(reminder: LocalReminder, createdAt: string): LocalInboxNotification {
  return {
    id: createUuidV7(),
    workspaceId: reminder.workspaceId,
    userId: reminder.userId,
    kind: 'reminder',
    title: `Reminder: ${reminder.title}`,
    body: `Due on “${reminder.pageTitle}”`,
    pageId: reminder.pageId,
    pageTitle: reminder.pageTitle,
    blockUuid: reminder.blockUuid,
    reminderId: reminder.id,
    isRead: false,
    isArchived: false,
    createdAt,
  };
}
