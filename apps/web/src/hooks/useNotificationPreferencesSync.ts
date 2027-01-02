import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences as ServerPreferences,
  type NotificationPreferencesPatch,
  isUuidV7,
} from '@yesson/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../lib/collaboration-api';
import { enqueueRequest } from '../lib/request-queue';
import type { NotificationPreferences, UserPreferences } from '../types/workspace';

export type SyncedNotificationPreferences = Omit<
  ServerPreferences,
  'workspace_id' | 'user_id' | 'updated_at'
>;

export interface UseNotificationPreferencesSyncOptions {
  serverSync: boolean;
  workspaceId: string;
  prefs: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  pushToast: (input: { message: string }) => void;
}

function toLocal(prefs: SyncedNotificationPreferences): NotificationPreferences {
  return {
    mentions: prefs.mentions,
    replies: prefs.comments,
    reminders: prefs.reminders,
    pageUpdates: prefs.page_updates,
  };
}

function pick(res: ServerPreferences): SyncedNotificationPreferences {
  const { workspace_id: _workspace, user_id: _user, updated_at: _updated, ...prefs } = res;
  return prefs;
}

/**
 * Keeps notification preferences on the server while signed in to one. The copy in this browser's
 * preferences is what the Inbox filters by, and what stays in use offline and in Local-Only mode.
 *
 * `serverPrefs` is `null` whenever choices only apply to this device.
 */
export function useNotificationPreferencesSync({
  serverSync,
  workspaceId,
  prefs,
  updatePreferences,
  pushToast,
}: UseNotificationPreferencesSyncOptions) {
  const stored = serverSync && isUuidV7(workspaceId);
  const [serverPrefs, setServerPrefs] = useState<SyncedNotificationPreferences | null>(null);
  const shownRef = useRef<SyncedNotificationPreferences | null>(null);
  const confirmedRef = useRef<SyncedNotificationPreferences | null>(null);
  const revisionRef = useRef(0);

  const show = useCallback(
    (next: SyncedNotificationPreferences) => {
      shownRef.current = next;
      setServerPrefs(next);
      updatePreferences({ notifications: toLocal(next) });
    },
    [updatePreferences],
  );

  useEffect(() => {
    shownRef.current = null;
    confirmedRef.current = null;
    setServerPrefs(null);
    if (!stored) return;
    const revision = ++revisionRef.current;
    void api
      .getNotificationPreferences(workspaceId)
      .then((res) => {
        if (revisionRef.current !== revision) return;
        confirmedRef.current = pick(res);
        show(confirmedRef.current);
      })
      .catch(() => {
        // Keep using this browser's copy until the server answers.
      });
    return () => {
      revisionRef.current += 1;
    };
  }, [show, stored, workspaceId]);

  const updateNotificationPreferences = useCallback(
    (patch: NotificationPreferencesPatch) => {
      const current: SyncedNotificationPreferences = shownRef.current ?? {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        mentions: prefs.notifications?.mentions ?? true,
        comments: prefs.notifications?.replies ?? true,
        reminders: prefs.notifications?.reminders ?? true,
        page_updates: prefs.notifications?.pageUpdates ?? true,
      };
      const next = { ...current, ...patch } as SyncedNotificationPreferences;
      if (!stored) {
        updatePreferences({ notifications: toLocal(next) });
        return;
      }
      const revision = ++revisionRef.current;
      const before = confirmedRef.current ?? current;
      show(next);
      void enqueueRequest(`notification-preferences:${workspaceId}`, () =>
        api.updateNotificationPreferences(workspaceId, patch),
      ).then(
        (res) => {
          confirmedRef.current = pick(res);
          if (revisionRef.current === revision) show(confirmedRef.current);
        },
        () => {
          pushToast({ message: 'Could not save notification preferences' });
          if (revisionRef.current === revision) show(confirmedRef.current ?? before);
        },
      );
    },
    [prefs.notifications, pushToast, show, stored, updatePreferences, workspaceId],
  );

  return { serverPrefs, updateNotificationPreferences };
}

export type NotificationPreferencesController = ReturnType<typeof useNotificationPreferencesSync>;
