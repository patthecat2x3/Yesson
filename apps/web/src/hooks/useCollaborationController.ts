import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShareInvitePayload } from '../components/ShareMenu';
import { recordSuggestionEvent } from '../lib/collaboration-api';
import type {
  ClientGeneralAccessMode,
  ClientShareSubjectType,
  ClientWorkspaceGroup,
} from '../lib/sharing';
import type { WorkspaceDataAdapter } from '../lib/workspace-adapter';
import {
  type ClientCommentAttachment,
  type ClientCommentThread,
  type ClientPermissionLevel,
  type PendingCommentDraft,
  PERMISSION_LEVEL_LABELS,
} from '../types/collaboration';
import type { LocalNotificationKind, RecentVisitEntry, WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import type { NotificationPreferences, ShellPrimaryView } from '../types/workspace';
import { useInboxSync } from './useInboxSync';
import { usePageSharing } from './usePageSharing';
import { usePageUpdates } from './usePageUpdates';

export interface UseCollaborationControllerOptions {
  adapterRef: React.RefObject<WorkspaceDataAdapter>;
  adapterMode: 'server-api' | 'local-offline';
  activeWorkspaceId: string;
  activeView: ShellPrimaryView;
  activePageId: string;
  activePage: WorkspacePageRecord;
  peekPage: WorkspacePageRecord | null;
  pages: readonly WorkspacePageRecord[];
  activePages: readonly WorkspacePageRecord[];
  currentUser: WorkspacePerson;
  setCurrentUser: React.Dispatch<React.SetStateAction<WorkspacePerson>>;
  notificationPrefs?: NotificationPreferences | undefined;
  people: readonly WorkspacePerson[];
  groups: readonly ClientWorkspaceGroup[];
  /** True when signed in to a server that stores sharing, the Inbox and page updates. */
  serverSync: boolean;
  pushToast: (input: { message: string }) => void;
}

export function useCollaborationController({
  adapterRef,
  adapterMode,
  activeWorkspaceId,
  activeView,
  activePageId,
  activePage,
  peekPage,
  pages,
  activePages,
  currentUser,
  setCurrentUser,
  notificationPrefs,
  people,
  groups,
  serverSync,
  pushToast,
}: UseCollaborationControllerOptions) {
  const [permissionLevel, setPermissionLevel] = useState<ClientPermissionLevel>('full_access');
  const [suggestingMode, setSuggestingMode] = useState(false);

  const [commentsByPage, setCommentsByPage] = useState<Record<string, ClientCommentThread[]>>({});
  const [activeCommentThreadId, setActiveCommentThreadId] = useState<string | null>(null);
  const [pendingCommentTarget, setPendingCommentTarget] = useState<{
    pageId: string;
    draft: PendingCommentDraft;
  } | null>(null);
  const pendingInlineMarkApplierRef = useRef<((threadId: string) => void) | null>(null);
  const pendingThreadsRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const resolvedThreadIdsRef = useRef<Map<string, string>>(new Map());
  const resolvedMessageIdsRef = useRef<Map<string, string>>(new Map());

  const {
    activitiesByPage,
    followedPageIds,
    recordPageActivity,
    refreshPageUpdates,
    handleToggleFollow,
  } = usePageUpdates({
    serverSync,
    workspaceId: activeWorkspaceId,
    activePageId: activePage.id,
    people,
    currentUser,
    pushToast,
  });

  const {
    setNotifications,
    handleScheduleReminder,
    workspaceReminders,
    workspaceNotifications,
    inboxUnreadCount,
    ...inbox
  } = useInboxSync({
    serverSync,
    workspaceId: activeWorkspaceId,
    pages,
    people,
    currentUser,
    notificationPrefs,
    pushToast,
  });

  const {
    activePageShareState,
    handleShareInviteForPage,
    handleShareUpdateEntryLevelForPage,
    handleShareRemoveEntryForPage,
    handleShareUpdateGeneralAccessForPage,
    handleShareToggleRestrictAccessForPage,
    ...sharing
  } = usePageSharing({
    serverSync,
    workspaceId: activeWorkspaceId,
    activePageId: activePage.id,
    peekPageId: peekPage?.id ?? null,
    activePages,
    people,
    groups,
    currentUser,
    recordPageActivity,
    pushToast,
  });

  const [recentVisits, setRecentVisits] = useState<RecentVisitEntry[]>([
    { pageId: activePageId || 'page-1', visitedAt: new Date().toISOString() },
  ]);

  const activeCommentsPageId = pendingCommentTarget?.pageId ?? peekPage?.id ?? activePage.id;

  // Hydrate server comments for active / peeked page when connected to live apps/server
  useEffect(() => {
    if (adapterMode !== 'server-api') return;
    if (!isUuidV7(activeWorkspaceId) || !isUuidV7(activeCommentsPageId)) return;
    let cancelled = false;
    void adapterRef.current
      .listComments(activeWorkspaceId, activeCommentsPageId)
      .then((threads) => {
        if (cancelled) return;
        setCommentsByPage((prev) => ({
          ...prev,
          [activeCommentsPageId]: threads,
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCommentsPageId, activeWorkspaceId, adapterMode, adapterRef]);

  // Track recently visited pages whenever active page changes
  useEffect(() => {
    if (activeView !== 'page' || !activePageId) return;
    const nowIso = new Date().toISOString();
    setRecentVisits((prev) => [
      { pageId: activePageId, visitedAt: nowIso },
      ...prev.filter((entry) => entry.pageId !== activePageId).slice(0, 19),
    ]);
  }, [activeView, activePageId]);

  const handleMentionPerson = useCallback(
    (person: WorkspacePerson, pageId: string, blockUuid: string | null) => {
      if (serverSync) return; // An Inbox on a server only holds what the server delivers.
      const pageTitle = pages.find((p) => p.id === pageId)?.title || 'Untitled';
      setNotifications((prev) => [
        {
          id: createUuidV7(),
          workspaceId: activeWorkspaceId,
          userId: currentUser.id,
          kind: 'mention',
          title: `Mentioned ${person.name}`,
          body: `Referenced @${person.handle} in “${pageTitle}”`,
          pageId,
          pageTitle,
          blockUuid,
          actorName: person.name,
          reminderId: null,
          isRead: false,
          isArchived: false,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [activeWorkspaceId, currentUser.id, pages, serverSync, setNotifications],
  );

  const pushCollaborationNotification = useCallback(
    (
      kind: LocalNotificationKind,
      title: string,
      body: string,
      pageId: string,
      blockUuid: string | null = null,
    ) => {
      if (serverSync) return; // The server notifies the people concerned.
      const targetPage = pages.find((p) => p.id === pageId);
      setNotifications((prev) => [
        {
          id: createUuidV7(),
          workspaceId: activeWorkspaceId,
          userId: currentUser.id,
          kind,
          title,
          body,
          pageId,
          pageTitle: targetPage?.title || 'Untitled',
          blockUuid,
          actorName: currentUser.name,
          reminderId: null,
          isRead: false,
          isArchived: false,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [activeWorkspaceId, currentUser.id, currentUser.name, pages, serverSync, setNotifications],
  );

  const handleCreateCommentThread = useCallback(
    (
      pageId: string,
      draft: PendingCommentDraft,
      body: string,
      mentions: string[],
      attachments: ClientCommentAttachment[],
    ) => {
      const threadId = createUuidV7();
      const tempMsgId = createUuidV7();
      const now = new Date().toISOString();
      const inlineMarkId = draft.anchorType === 'inline' ? threadId : (draft.inlineMarkId ?? null);

      if (draft.anchorType === 'inline' && pendingInlineMarkApplierRef.current) {
        pendingInlineMarkApplierRef.current(threadId);
        pendingInlineMarkApplierRef.current = null;
      }

      const newThread: ClientCommentThread = {
        id: threadId,
        pageId,
        anchorType: draft.anchorType,
        blockId: draft.blockId ?? null,
        inlineMarkId,
        propertyId: draft.propertyId ?? null,
        propertyName: draft.propertyName ?? null,
        quotedText: draft.quotedText ?? '',
        status: 'open',
        createdBy: currentUser.id,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: tempMsgId,
            threadId,
            authorId: currentUser.id,
            authorName: currentUser.name,
            authorAvatar: currentUser.avatar,
            body,
            mentions,
            attachments,
            reactions: [],
            createdAt: now,
            editedAt: null,
          },
        ],
      };

      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: [newThread, ...(prev[pageId] ?? [])],
      }));
      setActiveCommentThreadId(threadId);
      setPendingCommentTarget(null);

      if (
        adapterRef.current.mode === 'server-api' &&
        isUuidV7(activeWorkspaceId) &&
        isUuidV7(pageId)
      ) {
        const persistPromise = adapterRef.current
          .createCommentThread(pageId, {
            workspaceId: activeWorkspaceId,
            anchorType: draft.anchorType,
            blockId: draft.blockId ?? null,
            inlineMarkId,
            propertyId: draft.propertyId ?? null,
            quotedText: draft.quotedText ?? '',
            body,
            mentions,
            authorName: currentUser.name,
          })
          .then((saved) => {
            resolvedThreadIdsRef.current.set(threadId, saved.id);
            if (saved.messages[0]) {
              resolvedMessageIdsRef.current.set(tempMsgId, saved.messages[0].id);
            }
            setCommentsByPage((prev) => ({
              ...prev,
              [pageId]: (prev[pageId] ?? []).map((t) => {
                if (t.id !== threadId) return t;
                // Keep any replies added optimistically while creation was in flight
                const extraReplies = t.messages.slice(1);
                return {
                  ...saved,
                  messages: [...saved.messages, ...extraReplies],
                };
              }),
            }));
            setActiveCommentThreadId((cur) => (cur === threadId ? saved.id : cur));
            return saved.id;
          })
          .catch(() => null)
          .finally(() => {
            pendingThreadsRef.current.delete(threadId);
          });
        pendingThreadsRef.current.set(threadId, persistPromise);
      }

      recordPageActivity(
        pageId,
        'comment',
        'comment.created',
        draft.quotedText
          ? `Commented on "${draft.quotedText.slice(0, 50)}": ${body.slice(0, 100)}`
          : draft.propertyName
            ? `Commented on property "${draft.propertyName}": ${body.slice(0, 100)}`
            : `Added comment: ${body.slice(0, 120)}`,
      );

      if (mentions.length > 0) {
        pushCollaborationNotification(
          'mention',
          `${currentUser.name} mentioned you in a comment`,
          body.slice(0, 200),
          pageId,
          draft.blockId ?? null,
        );
      } else if (followedPageIds[pageId]) {
        pushCollaborationNotification(
          'comment_reply',
          `New comment by ${currentUser.name}`,
          body.slice(0, 200),
          pageId,
          draft.blockId ?? null,
        );
      }
    },
    [
      activeWorkspaceId,
      adapterRef,
      currentUser,
      followedPageIds,
      pushCollaborationNotification,
      recordPageActivity,
    ],
  );

  const handleAddCommentReply = useCallback(
    (
      pageId: string,
      threadId: string,
      body: string,
      mentions: string[],
      attachments: ClientCommentAttachment[],
    ) => {
      const now = new Date().toISOString();
      const tempMsgId = createUuidV7();
      const msg = {
        id: tempMsgId,
        threadId,
        authorId: currentUser.id,
        authorName: currentUser.name,
        authorAvatar: currentUser.avatar,
        body,
        mentions,
        attachments,
        reactions: [],
        createdAt: now,
        editedAt: null,
      };
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId ? { ...t, updatedAt: now, messages: [...t.messages, msg] } : t,
        ),
      }));

      if (adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceId)) {
        const pending = pendingThreadsRef.current.get(threadId);
        const persistReply = (resolvedId: string | null) => {
          const targetThreadId =
            resolvedId ?? resolvedThreadIdsRef.current.get(threadId) ?? threadId;
          if (!isUuidV7(targetThreadId)) return;
          void adapterRef.current
            .addCommentReply(targetThreadId, {
              workspaceId: activeWorkspaceId,
              body,
              mentions,
              authorName: currentUser.name,
            })
            .then((savedMsg) => {
              resolvedMessageIdsRef.current.set(tempMsgId, savedMsg.id);
              setCommentsByPage((prev) => ({
                ...prev,
                [pageId]: (prev[pageId] ?? []).map((t) =>
                  t.id === targetThreadId || t.id === threadId
                    ? {
                        ...t,
                        messages: t.messages.map((m) => (m.id === tempMsgId ? savedMsg : m)),
                      }
                    : t,
                ),
              }));
            })
            .catch(() => {});
        };
        if (pending) {
          void pending.then(persistReply);
        } else {
          persistReply(null);
        }
      }

      recordPageActivity(
        pageId,
        'comment',
        'comment.replied',
        `Replied to comment: ${body.slice(0, 120)}`,
      );
      pushCollaborationNotification(
        mentions.length > 0 ? 'mention' : 'comment_reply',
        mentions.length > 0
          ? `${currentUser.name} mentioned you in a reply`
          : `New comment reply from ${currentUser.name}`,
        body.slice(0, 200),
        pageId,
        null,
      );
    },
    [activeWorkspaceId, adapterRef, currentUser, pushCollaborationNotification, recordPageActivity],
  );

  const handleToggleCommentReaction = useCallback(
    (pageId: string, threadId: string, messageId: string, emoji: string) => {
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) => {
          if (t.id !== threadId) return t;
          return {
            ...t,
            messages: t.messages.map((m) => {
              if (m.id !== messageId) return m;
              const existing = m.reactions.find((r) => r.emoji === emoji);
              let nextReactions = m.reactions;
              if (existing) {
                const hasMe = existing.userIds.includes(currentUser.id);
                const nextUsers = hasMe
                  ? existing.userIds.filter((id) => id !== currentUser.id)
                  : [...existing.userIds, currentUser.id];
                nextReactions =
                  nextUsers.length === 0
                    ? m.reactions.filter((r) => r.emoji !== emoji)
                    : m.reactions.map((r) =>
                        r.emoji === emoji
                          ? { ...r, userIds: nextUsers, count: nextUsers.length }
                          : r,
                      );
              } else {
                nextReactions = [...m.reactions, { emoji, userIds: [currentUser.id], count: 1 }];
              }
              return { ...m, reactions: nextReactions };
            }),
          };
        }),
      }));
      if (adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceId)) {
        const serverMsgId = resolvedMessageIdsRef.current.get(messageId) ?? messageId;
        if (isUuidV7(serverMsgId)) {
          void adapterRef.current
            .toggleCommentReaction(activeWorkspaceId, serverMsgId, emoji)
            .catch(() => {});
        }
      }
    },
    [activeWorkspaceId, adapterRef, currentUser.id],
  );

  const handleSetCommentThreadStatus = useCallback(
    (pageId: string, threadId: string, status: 'open' | 'resolved') => {
      const now = new Date().toISOString();
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId
            ? {
                ...t,
                status,
                resolvedBy: status === 'resolved' ? currentUser.id : null,
                resolvedAt: status === 'resolved' ? now : null,
                updatedAt: now,
              }
            : t,
        ),
      }));
      if (adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceId)) {
        const targetId = resolvedThreadIdsRef.current.get(threadId) ?? threadId;
        if (isUuidV7(targetId)) {
          void adapterRef.current
            .setCommentThreadStatus(activeWorkspaceId, targetId, status)
            .catch(() => {});
        }
      }
      recordPageActivity(
        pageId,
        'comment',
        status === 'resolved' ? 'comment.resolved' : 'comment.reopened',
        status === 'resolved' ? 'Resolved a comment thread' : 'Reopened a comment thread',
      );
    },
    [activeWorkspaceId, adapterRef, currentUser.id, recordPageActivity],
  );

  const handleEditCommentMessage = useCallback(
    (pageId: string, threadId: string, messageId: string, newBody: string) => {
      const now = new Date().toISOString();
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId
            ? {
                ...t,
                updatedAt: now,
                messages: t.messages.map((m) =>
                  m.id === messageId ? { ...m, body: newBody, editedAt: now } : m,
                ),
              }
            : t,
        ),
      }));
      if (adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceId)) {
        const serverMsgId = resolvedMessageIdsRef.current.get(messageId) ?? messageId;
        if (isUuidV7(serverMsgId)) {
          void adapterRef.current
            .updateCommentMessage(activeWorkspaceId, serverMsgId, newBody)
            .catch(() => {});
        }
      }
    },
    [activeWorkspaceId, adapterRef],
  );

  const handleDeleteCommentMessage = useCallback(
    (pageId: string, threadId: string, messageId: string) => {
      setCommentsByPage((prev) => {
        const updatedThreads = (prev[pageId] ?? [])
          .map((t) =>
            t.id === threadId
              ? { ...t, messages: t.messages.filter((m) => m.id !== messageId) }
              : t,
          )
          .filter((t) => t.messages.length > 0);
        return { ...prev, [pageId]: updatedThreads };
      });
      if (adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceId)) {
        const serverMsgId = resolvedMessageIdsRef.current.get(messageId) ?? messageId;
        if (isUuidV7(serverMsgId)) {
          void adapterRef.current
            .deleteCommentMessage(activeWorkspaceId, serverMsgId)
            .catch(() => {});
        }
      }
    },
    [activeWorkspaceId, adapterRef],
  );

  const handleChangeActorAndPermission = useCallback(
    (user: WorkspacePerson, level: ClientPermissionLevel) => {
      setCurrentUser(user);
      setPermissionLevel(level);
      if (level === 'can_view') {
        setSuggestingMode(false);
      }
      recordPageActivity(
        activePage.id,
        'permission',
        'permission_rule.upserted',
        `Switched active role for ${user.name} to ${PERMISSION_LEVEL_LABELS[level]}`,
      );
      if (followedPageIds[activePage.id]) {
        pushCollaborationNotification(
          'page_update',
          `Permissions updated on "${activePage.title || 'Untitled'}"`,
          `${user.name} set to ${PERMISSION_LEVEL_LABELS[level]}`,
          activePage.id,
          null,
        );
      }
    },
    [
      activePage.id,
      activePage.title,
      followedPageIds,
      pushCollaborationNotification,
      recordPageActivity,
      setCurrentUser,
    ],
  );

  const handleSuggestionEvent = useCallback(
    (
      pageId: string,
      action: 'created' | 'accepted' | 'rejected',
      suggestion: {
        id: string;
        authorId?: string | undefined;
        blockId: string | null;
        insertedText: string;
        deletedText: string;
      },
    ) => {
      if (!serverSync || !isUuidV7(activeWorkspaceId) || !isUuidV7(pageId)) return;
      void recordSuggestionEvent(pageId, {
        workspace_id: activeWorkspaceId,
        suggestion_id: suggestion.id,
        action,
        ...(suggestion.authorId ? { author_id: suggestion.authorId } : {}),
        inserted_text: suggestion.insertedText.slice(0, 2000),
        deleted_text: suggestion.deletedText.slice(0, 2000),
        block_uuid: suggestion.blockId && isUuidV7(suggestion.blockId) ? suggestion.blockId : null,
      }).catch(() => {
        // The suggestion itself is saved with the page; only its feed entry is missing.
      });
    },
    [activeWorkspaceId, serverSync],
  );

  const handleShareInvite = useCallback(
    (payload: ShareInvitePayload) => handleShareInviteForPage(activePage.id, payload),
    [activePage.id, handleShareInviteForPage],
  );

  const handleShareUpdateEntryLevel = useCallback(
    (subjectType: ClientShareSubjectType, subjectId: string, level: ClientPermissionLevel) =>
      handleShareUpdateEntryLevelForPage(
        activePage.id,
        activePageShareState.entries,
        subjectType,
        subjectId,
        level,
      ),
    [activePage.id, activePageShareState.entries, handleShareUpdateEntryLevelForPage],
  );

  const handleShareRemoveEntry = useCallback(
    (subjectType: ClientShareSubjectType, subjectId: string) =>
      handleShareRemoveEntryForPage(
        activePage.id,
        activePageShareState.entries,
        subjectType,
        subjectId,
      ),
    [activePage.id, activePageShareState.entries, handleShareRemoveEntryForPage],
  );

  const handleShareUpdateGeneralAccess = useCallback(
    (mode: ClientGeneralAccessMode, level: ClientPermissionLevel | null) =>
      handleShareUpdateGeneralAccessForPage(activePage.id, mode, level),
    [activePage.id, handleShareUpdateGeneralAccessForPage],
  );

  const handleShareToggleRestrictAccess = useCallback(
    (restrict: boolean) => handleShareToggleRestrictAccessForPage(activePage.id, restrict),
    [activePage.id, handleShareToggleRestrictAccessForPage],
  );

  const activePageComments = commentsByPage[activeCommentsPageId] ?? [];
  const activePageOpenCommentsCount = (commentsByPage[activePage.id] ?? []).filter(
    (t) => t.status === 'open',
  ).length;
  const activePageActivities = activitiesByPage[activePage.id] ?? [];
  const isFollowingActivePage = Boolean(followedPageIds[activePage.id]);

  return {
    currentUser,
    permissionLevel,
    suggestingMode,
    setSuggestingMode,
    commentsByPage,
    activeCommentsPageId,
    activePageComments,
    activePageOpenCommentsCount,
    activeCommentThreadId,
    setActiveCommentThreadId,
    pendingCommentTarget,
    setPendingCommentTarget,
    pendingInlineMarkApplierRef,
    activitiesByPage,
    activePageActivities,
    followedPageIds,
    handleToggleFollow,
    refreshPageUpdates,
    isFollowingActivePage,
    ...sharing,
    activePageShareState,
    recentVisits,
    ...inbox,
    workspaceReminders,
    setNotifications,
    workspaceNotifications,
    inboxUnreadCount,
    handleScheduleReminder,
    handleMentionPerson,
    pushCollaborationNotification,
    recordPageActivity,
    handleSuggestionEvent,
    handleCreateCommentThread,
    handleAddCommentReply,
    handleToggleCommentReaction,
    handleSetCommentThreadStatus,
    handleEditCommentMessage,
    handleDeleteCommentMessage,
    handleChangeActorAndPermission,
    handleShareInviteForPage,
    handleShareUpdateEntryLevelForPage,
    handleShareRemoveEntryForPage,
    handleShareUpdateGeneralAccessForPage,
    handleShareToggleRestrictAccessForPage,
    handleShareInvite,
    handleShareUpdateEntryLevel,
    handleShareRemoveEntry,
    handleShareUpdateGeneralAccess,
    handleShareToggleRestrictAccess,
  };
}

export type CollaborationController = ReturnType<typeof useCollaborationController>;
