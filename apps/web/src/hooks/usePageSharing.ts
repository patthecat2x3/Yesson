import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import type { ShareSnapshot } from '@yesson/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShareInvitePayload } from '../components/ShareMenu';
import * as api from '../lib/collaboration-api';
import { IdentityApiError, revokeGuestInvite } from '../lib/identity-api';
import { enqueueRequest } from '../lib/request-queue';
import {
  type ClientGeneralAccessMode,
  type ClientShareConfigMap,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  EMPTY_SHARE_CONFIG,
  personEmail,
  removeShareRuleFromConfig,
  type ResolvedPageShareState,
  resolvePageShareState,
  shareSnapshotToState,
  upsertShareRuleInConfig,
  withoutShareEntry,
  withShareEntry,
} from '../lib/sharing';
import {
  type ClientPageActivityCategory,
  type ClientPermissionLevel,
  PERMISSION_LEVEL_LABELS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';

export interface UsePageSharingOptions {
  /** True when signed in to a server that stores sharing; otherwise it stays on this device. */
  serverSync: boolean;
  workspaceId: string;
  activePageId: string;
  peekPageId: string | null;
  activePages: readonly WorkspacePageRecord[];
  people: readonly WorkspacePerson[];
  groups: readonly ClientWorkspaceGroup[];
  currentUser: WorkspacePerson;
  recordPageActivity: (
    pageId: string,
    category: ClientPageActivityCategory,
    eventType: string,
    summary: string,
  ) => void;
  pushToast: (input: { message: string }) => void;
}

type SnapshotMap = Record<string, ShareSnapshot>;
type StateMap = Record<string, ResolvedPageShareState>;

function shareErrorMessage(err: unknown): string {
  if (err instanceof IdentityApiError) {
    if (err.status === 409) return 'Give someone else full access before you give up your own';
    if (err.status === 403) return 'You do not have permission to change sharing for this page';
  }
  return 'Could not save sharing changes';
}

export function usePageSharing({
  serverSync,
  workspaceId,
  activePageId,
  peekPageId,
  activePages,
  people,
  groups,
  currentUser,
  recordPageActivity,
  pushToast,
}: UsePageSharingOptions) {
  const [shareConfigs, setShareConfigs] = useState<ClientShareConfigMap>({});
  /** What the server last confirmed, per page. */
  const [snapshots, setSnapshots] = useState<SnapshotMap>({});
  /** What to show while changes to a page are still being saved. */
  const [drafts, setDrafts] = useState<StateMap>({});
  const snapshotsRef = useRef(snapshots);
  snapshotsRef.current = snapshots;
  const visiblePageIdsRef = useRef<string[]>([]);
  visiblePageIdsRef.current = [activePageId, peekPageId ?? ''].filter(Boolean);
  const pendingRef = useRef(new Map<string, number>());
  /** Counts changes per page, to recognize answers that were read before the latest one. */
  const revisionRef = useRef(new Map<string, number>());
  /** Pages changed since their snapshot was read, whose stored IDs may be gone. */
  const outdatedRef = useRef(new Set<string>());

  const isStored = useCallback(
    (pageId: string) => serverSync && isUuidV7(workspaceId) && isUuidV7(pageId),
    [serverSync, workspaceId],
  );

  const storeSnapshot = useCallback((snapshot: ShareSnapshot) => {
    outdatedRef.current.delete(snapshot.block_id);
    snapshotsRef.current = { ...snapshotsRef.current, [snapshot.block_id]: snapshot };
    setSnapshots(snapshotsRef.current);
  }, []);

  const refreshShare = useCallback(
    async (pageId: string) => {
      if (!isStored(pageId)) return;
      const revision = revisionRef.current.get(pageId);
      const snapshot = await api.getShareSnapshot(workspaceId, pageId);
      // A change made in the meantime is newer than this answer and refreshes when it is saved.
      if (!pendingRef.current.get(pageId) && revisionRef.current.get(pageId) === revision) {
        storeSnapshot(snapshot);
      }
    },
    [isStored, storeSnapshot, workspaceId],
  );

  useEffect(() => {
    for (const pageId of new Set([activePageId, peekPageId])) {
      if (!pageId) continue;
      void refreshShare(pageId).catch(() => {
        // Without an answer the menu keeps what it last knew.
      });
    }
  }, [activePageId, peekPageId, refreshShare]);

  const stateFor = useCallback(
    (pageId: string): ResolvedPageShareState => {
      if (!isStored(pageId)) return resolvePageShareState(pageId, activePages, shareConfigs);
      const snapshot = snapshots[pageId];
      return (
        drafts[pageId] ??
        (snapshot
          ? shareSnapshotToState(snapshot, people, groups)
          : resolvePageShareState(pageId, activePages, {}))
      );
    },
    [activePages, drafts, groups, isStored, people, shareConfigs, snapshots],
  );
  const stateForRef = useRef(stateFor);
  stateForRef.current = stateFor;

  /** Shows a change at once, saves it, then shows what the server really stored. */
  const save = useCallback(
    (
      pageId: string,
      change: (state: ResolvedPageShareState) => ResolvedPageShareState,
      send: () => Promise<unknown>,
      activity: { eventType: string; summary: string },
    ) => {
      const pending = pendingRef.current;
      const revision = (revisionRef.current.get(pageId) ?? 0) + 1;
      revisionRef.current.set(pageId, revision);
      pending.set(pageId, (pending.get(pageId) ?? 0) + 1);
      setDrafts((prev) => ({
        ...prev,
        [pageId]: change(prev[pageId] ?? stateForRef.current(pageId)),
      }));

      const settle = async (saved: boolean) => {
        const left = (pending.get(pageId) ?? 1) - 1;
        pending.set(pageId, left);
        if (left > 0) return; // The last change reads the result of all of them.
        const snapshot = await api.getShareSnapshot(workspaceId, pageId).catch(() => null);
        if (revisionRef.current.get(pageId) !== revision) return;
        if (snapshot) storeSnapshot(snapshot);
        // Saved, but it could not be read back: keep showing it.
        else if (saved) return;
        setDrafts((prev) => {
          const { [pageId]: _done, ...rest } = prev;
          return rest;
        });
        // Another page on screen may inherit from this one.
        for (const other of visiblePageIdsRef.current) {
          if (other !== pageId) void refreshShare(other).catch(() => {});
        }
      };

      const request = enqueueRequest(`share:${pageId}`, async () => {
        try {
          await send();
        } finally {
          outdatedRef.current.add(pageId);
        }
      });
      void request.then(
        () => {
          recordPageActivity(pageId, 'permission', activity.eventType, activity.summary);
          return settle(true);
        },
        (err: unknown) => {
          pushToast({ message: shareErrorMessage(err) });
          return settle(false);
        },
      );
    },
    [pushToast, recordPageActivity, refreshShare, storeSnapshot, workspaceId],
  );

  /** ID of the rule or invite stored on this page for a subject, read from the server if unknown. */
  const findStored = useCallback(
    async (pageId: string, subjectType: ClientShareSubjectType, subjectId: string) => {
      const find = (snapshot: ShareSnapshot | undefined) =>
        snapshot
          ? shareSnapshotToState(snapshot, [], []).entries.find(
              (e) => !e.inherited && e.subjectType === subjectType && e.subjectId === subjectId,
            )
          : undefined;
      const known = outdatedRef.current.has(pageId)
        ? undefined
        : find(snapshotsRef.current[pageId]);
      return known ?? find(await api.getShareSnapshot(workspaceId, pageId));
    },
    [workspaceId],
  );

  const handleShareInviteForPage = useCallback(
    (targetPageId: string, payload: ShareInvitePayload) => {
      const rule = {
        id: createUuidV7(),
        subjectType: payload.subjectType,
        subjectId: payload.subjectId,
        displayName: payload.displayName,
        email: payload.email,
        avatar: payload.avatar,
        level: payload.level,
        ...(payload.pending ? { pending: true } : {}),
      };
      const activity = {
        eventType: 'permission_rule.upserted',
        summary: `Shared with ${payload.displayName} (${PERMISSION_LEVEL_LABELS[payload.level]})`,
      };
      if (isStored(targetPageId)) {
        if (payload.pending) {
          const email = payload.email ?? payload.displayName;
          save(
            targetPageId,
            (state) => withShareEntry(state, rule),
            () => api.inviteToPageByEmail(workspaceId, targetPageId, email, payload.level),
            activity,
          );
          return;
        }
        // Guests are stored as guests, so the same person never gets two entries.
        const isGuest =
          payload.subjectType === 'user' && people.find((p) => p.id === payload.subjectId)?.isGuest;
        const subjectType = isGuest ? 'guest' : payload.subjectType;
        save(
          targetPageId,
          (state) => withShareEntry(state, { ...rule, subjectType }),
          () =>
            api.setShareRule(
              workspaceId,
              targetPageId,
              { type: subjectType, id: payload.subjectId },
              payload.level,
            ),
          activity,
        );
        return;
      }
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: upsertShareRuleInConfig(prev[targetPageId], rule),
      }));
      recordPageActivity(targetPageId, 'permission', activity.eventType, activity.summary);
    },
    [isStored, people, recordPageActivity, save, workspaceId],
  );

  const handleShareUpdateEntryLevelForPage = useCallback(
    (
      targetPageId: string,
      resolvedEntries: ResolvedPageShareState['entries'],
      subjectType: ClientShareSubjectType,
      subjectId: string,
      level: ClientPermissionLevel,
    ) => {
      const existingEntry = resolvedEntries.find(
        (e) => e.subjectType === subjectType && e.subjectId === subjectId,
      );
      const displayName = existingEntry?.displayName ?? subjectId;
      const rule = {
        id: existingEntry?.id ?? createUuidV7(),
        subjectType,
        subjectId,
        displayName,
        email: existingEntry?.email ?? null,
        avatar: existingEntry?.avatar ?? '👤',
        level,
        ...(existingEntry?.pending ? { pending: true } : {}),
      };
      const activity = {
        eventType: 'permission_rule.upserted',
        summary: `Updated ${displayName} access to ${PERMISSION_LEVEL_LABELS[level]}`,
      };
      if (isStored(targetPageId)) {
        const email = existingEntry?.email;
        save(
          targetPageId,
          (state) => withShareEntry(state, rule),
          existingEntry?.pending && email
            ? async () => {
                // An invite cannot be edited, so it is replaced, the new one first.
                const old = await findStored(targetPageId, subjectType, subjectId);
                await api.inviteToPageByEmail(workspaceId, targetPageId, email, level);
                if (old) await revokeGuestInvite(workspaceId, old.id);
              }
            : () =>
                api.setShareRule(
                  workspaceId,
                  targetPageId,
                  { type: subjectType, id: subjectId },
                  level,
                ),
          activity,
        );
        return;
      }
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: upsertShareRuleInConfig(prev[targetPageId], rule),
      }));
      recordPageActivity(targetPageId, 'permission', activity.eventType, activity.summary);
    },
    [findStored, isStored, recordPageActivity, save, workspaceId],
  );

  const handleShareRemoveEntryForPage = useCallback(
    (
      targetPageId: string,
      resolvedEntries: ResolvedPageShareState['entries'],
      subjectType: ClientShareSubjectType,
      subjectId: string,
    ) => {
      const existingEntry = resolvedEntries.find(
        (e) => e.subjectType === subjectType && e.subjectId === subjectId,
      );
      const activity = {
        eventType: 'permission_rule.deleted',
        summary: `Removed access for ${existingEntry?.displayName ?? subjectId}`,
      };
      if (isStored(targetPageId)) {
        save(
          targetPageId,
          (state) => withoutShareEntry(state, subjectType, subjectId),
          async () => {
            const stored = await findStored(targetPageId, subjectType, subjectId);
            if (!stored) return; // Someone else already removed it.
            if (stored.pending) await revokeGuestInvite(workspaceId, stored.id);
            else await api.deleteShareRule(workspaceId, stored.id);
          },
          activity,
        );
        return;
      }
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: removeShareRuleFromConfig(prev[targetPageId], subjectType, subjectId),
      }));
      recordPageActivity(targetPageId, 'permission', activity.eventType, activity.summary);
    },
    [findStored, isStored, recordPageActivity, save, workspaceId],
  );

  const handleShareUpdateGeneralAccessForPage = useCallback(
    (targetPageId: string, mode: ClientGeneralAccessMode, level: ClientPermissionLevel | null) => {
      const nextLevel = mode === 'private' ? null : (level ?? 'can_view');
      const label =
        mode === 'private'
          ? 'Private'
          : mode === 'workspace'
            ? `Anyone in workspace (${PERMISSION_LEVEL_LABELS[level ?? 'can_view']})`
            : `Anyone with link (${PERMISSION_LEVEL_LABELS[level ?? 'can_view']})`;
      const activity = {
        eventType: 'share.general_access_updated',
        summary: `Changed General Access to ${label}`,
      };
      if (isStored(targetPageId)) {
        save(
          targetPageId,
          (state) => ({
            ...state,
            generalAccess: {
              mode,
              level: nextLevel,
              source: 'explicit',
              inheritedFromPageId: null,
              inheritedFromTitle: null,
            },
          }),
          () => api.setGeneralAccess(workspaceId, targetPageId, mode, nextLevel),
          activity,
        );
        return;
      }
      setShareConfigs((prev) => {
        const base = prev[targetPageId] ?? EMPTY_SHARE_CONFIG;
        return { ...prev, [targetPageId]: { ...base, generalAccess: { mode, level: nextLevel } } };
      });
      recordPageActivity(targetPageId, 'permission', activity.eventType, activity.summary);
    },
    [isStored, recordPageActivity, save, workspaceId],
  );

  const handleShareToggleRestrictAccessForPage = useCallback(
    (targetPageId: string, restrict: boolean) => {
      const activity = {
        eventType: 'block.restrict_access_updated',
        summary: restrict
          ? 'Enabled Restrict access (broke inheritance)'
          : 'Disabled Restrict access',
      };
      const ownRule = {
        id: createUuidV7(),
        subjectType: 'user' as const,
        subjectId: currentUser.id,
        displayName: currentUser.name,
        email: personEmail(currentUser),
        avatar: currentUser.avatar,
        level: 'full_access' as const,
      };
      if (isStored(targetPageId)) {
        save(
          targetPageId,
          (state) => ({ ...state, restrictAccess: restrict }),
          () => api.setRestrictAccess(workspaceId, targetPageId, restrict),
          activity,
        );
        return;
      }
      setShareConfigs((prev) => {
        const base = prev[targetPageId] ?? EMPTY_SHARE_CONFIG;
        const next = { ...base, restrictAccess: restrict };
        return {
          ...prev,
          [targetPageId]: restrict ? upsertShareRuleInConfig(next, ownRule) : next,
        };
      });
      recordPageActivity(targetPageId, 'permission', activity.eventType, activity.summary);
    },
    [currentUser, isStored, recordPageActivity, save, workspaceId],
  );

  const restrictedPageIds = useMemo(() => {
    const set = new Set<string>();
    for (const [pageId, cfg] of Object.entries(shareConfigs)) {
      if (cfg.restrictAccess) set.add(pageId);
    }
    for (const snapshot of Object.values(snapshots)) {
      if (snapshot.restrict_access) set.add(snapshot.block_id);
    }
    return set;
  }, [shareConfigs, snapshots]);

  const activePageShareState = useMemo(() => stateFor(activePageId), [activePageId, stateFor]);
  const peekPageShareState = useMemo(
    () => (peekPageId ? stateFor(peekPageId) : null),
    [peekPageId, stateFor],
  );

  return {
    shareConfigs,
    activePageShareState,
    peekPageShareState,
    restrictedPageIds,
    refreshShare,
    handleShareInviteForPage,
    handleShareUpdateEntryLevelForPage,
    handleShareRemoveEntryForPage,
    handleShareUpdateGeneralAccessForPage,
    handleShareToggleRestrictAccessForPage,
  };
}
