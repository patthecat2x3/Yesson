import { useEffect, useMemo } from 'react';
import { DatabaseViewContainer } from '../features/databases/DatabaseViewContainer';
import { useDatabaseStore } from '../features/databases/store';
import type { CollaborationController } from '../hooks/useCollaborationController';
import type { OverlayManager } from '../hooks/useOverlayManager';
import type { PagesController } from '../hooks/usePagesController';
import type { WorkspaceStore } from '../hooks/useWorkspaceStore';
import { useI18n } from '../lib/i18n/I18nProvider';
import { getBacklinksForPage } from '../lib/link-graph';
import { getRealtimeWsUrl, usePageRealtime } from '../lib/realtime';
import { resolveClientEffectiveSecurityPolicy } from '../lib/security';
import { getConfiguredServerOrigin } from '../lib/server-config';
import type { ClientCommentThread } from '../types/collaboration';
import type {
  PageCover,
  PageIcon,
  PageSettingsState,
  PageSnapshotEntry,
  WorkspacePageRecord,
} from '../types/page';
import type { UserPreferences } from '../types/workspace';
import { PageEditor } from './PageEditor';
import { WikiVerificationPopover } from './WikiVerificationPopover';

const EMPTY_SNAPSHOTS: readonly PageSnapshotEntry[] = [];
const EMPTY_COMMENT_THREADS: readonly ClientCommentThread[] = [];

export interface PageEditorHostProps {
  page: WorkspacePageRecord;
  role: 'primary' | 'secondary' | 'peek';
  workspace: WorkspaceStore;
  pagesCtrl: PagesController;
  collab: CollaborationController;
  overlay: OverlayManager;
  prefs: UserPreferences;
  resolvedTheme: 'light' | 'dark';
  isOffline: boolean;
  onToggleTheme: () => void;
}

export function PageEditorHost({
  page,
  role,
  workspace,
  pagesCtrl,
  collab,
  overlay,
  prefs,
  resolvedTheme,
  isOffline,
  onToggleTheme,
}: PageEditorHostProps) {
  const { t } = useI18n();
  const dbStore = useDatabaseStore();

  const isPrimary = role === 'primary';
  const isPeek = role === 'peek';
  const paneYDoc = pagesCtrl.getOrInitYDocForRender(page.id);
  const attachPageYDoc = pagesCtrl.attachPageYDoc;
  useEffect(() => {
    attachPageYDoc(page.id, paneYDoc);
  }, [attachPageYDoc, page.id, paneYDoc]);

  const needsDedicatedPaneRealtime =
    !isPrimary && !page.databaseCollectionId && page.id !== pagesCtrl.activePage.id;
  const allowSameOriginWs = workspace.adapterMode === 'server-api';
  const dedicatedPaneRealtime = usePageRealtime({
    workspaceId: workspace.activeWorkspaceId,
    pageId: page.id,
    ydoc: paneYDoc,
    presenceUser: pagesCtrl.localPresenceUser,
    isOnline: !isOffline,
    allowSameOriginWs,
    enabled: needsDedicatedPaneRealtime,
    deferRemoteConnect: pagesCtrl.pendingCreatedPageIds.has(page.id),
  });
  const effectiveRealtime = needsDedicatedPaneRealtime
    ? dedicatedPaneRealtime
    : pagesCtrl.pageRealtime;
  const effectiveUseCollaborativeAwareness = needsDedicatedPaneRealtime
    ? dedicatedPaneRealtime.canConnectRemote ||
      dedicatedPaneRealtime.collaborators.length > 0 ||
      Boolean(getRealtimeWsUrl({ allowSameOriginFallback: allowSameOriginWs }))
    : pagesCtrl.useCollaborativeAwareness;

  const activeWorkspaceName = workspace.activeWorkspace.name;
  const activeWorkspaceIcon = workspace.activeWorkspace.icon;
  const getAncestorsForPage = workspace.getAncestorsForPage;
  const pageAncestors = useMemo(
    () => [
      {
        id: 'workspace',
        title: activeWorkspaceName,
        icon: activeWorkspaceIcon,
      },
      ...getAncestorsForPage(page.id),
    ],
    [activeWorkspaceIcon, activeWorkspaceName, getAncestorsForPage, page.id],
  );

  const pageTeamspace = page.teamspaceId
    ? workspace.teamspaces.find((t) => t.id === page.teamspaceId)
    : undefined;
  const pageEffectiveSecurityPolicy = resolveClientEffectiveSecurityPolicy(
    workspace.activeWorkspaceSecurityPolicy,
    page.teamspaceId ?? null,
    pageTeamspace?.securityPolicy,
  );

  const pageBacklinks = useMemo(
    () => getBacklinksForPage(page.id, workspace.activePages, pagesCtrl.workspaceLinkIndex.links),
    [page.id, pagesCtrl.workspaceLinkIndex.links, workspace.activePages],
  );

  if (page.databaseCollectionId) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden px-8 pt-6 pb-4">
        <DatabaseViewContainer
          workspaceId={workspace.activeWorkspaceId}
          collectionId={page.databaseCollectionId}
          mode="full-page"
          people={workspace.workspacePeople}
          startOfWeek={prefs.startOfWeek}
          permissionLevel={collab.permissionLevel}
          isOffline={isOffline}
          activePeekRowId={pagesCtrl.peekPage?.databaseRowMeta?.rowId ?? null}
          onClosePeek={() => overlay.nav.navigate({ peekPageId: null, peekMode: 'full' })}
          onOpenRowPage={pagesCtrl.handleOpenDatabaseRowPage}
          onOpenImportedDatabase={pagesCtrl.handleOpenImportedDatabase}
          apiBaseUrl={getConfiguredServerOrigin() ?? ''}
          securityPolicy={pageEffectiveSecurityPolicy}
        />
      </div>
    );
  }

  const testId =
    role === 'secondary'
      ? 'yesson-editor-secondary'
      : role === 'peek'
        ? 'yesson-editor-peek'
        : 'yesson-editor';

  return (
    <PageEditor
      key={`${role}-rev-${pagesCtrl.docRevisionByPage[page.id] ?? 0}`}
      pageId={page.id}
      apiBaseUrl={getConfiguredServerOrigin() ?? ''}
      pageTitle={page.title}
      onChangeTitle={(nextTitle) => pagesCtrl.handleRenamePage(page.id, nextTitle)}
      pageIcon={page.icon}
      onChangeIcon={(nextIcon: PageIcon | null) =>
        pagesCtrl.handleChangePageIcon(page.id, nextIcon)
      }
      pageCover={page.cover}
      onChangeCover={(nextCover: PageCover | null) => {
        pagesCtrl.updatePageRecord(page.id, (p) => ({ ...p, cover: nextCover }));
        if (page.databaseRowMeta) {
          dbStore.updateRow(page.databaseRowMeta.collectionId, page.databaseRowMeta.rowId, {
            cover: nextCover?.value ?? null,
            coverPosition: nextCover?.position ?? 50,
          });
        }
      }}
      pageSettings={page.settings}
      onChangeSettings={(patch: Partial<PageSettingsState>) =>
        pagesCtrl.updatePageRecord(page.id, (p) => ({
          ...p,
          settings: { ...p.settings, ...patch },
        }))
      }
      isLocked={page.isLocked}
      onToggleLock={() =>
        pagesCtrl.updatePageRecord(page.id, (p) => ({ ...p, isLocked: !p.isLocked }))
      }
      snapshots={pagesCtrl.snapshotsByPage[page.id] ?? EMPTY_SNAPSHOTS}
      onLoadSnapshots={() => void pagesCtrl.loadSnapshotsForPage(page.id)}
      onLoadSnapshotDetail={(snapshotId) => void pagesCtrl.loadSnapshotDetail(page.id, snapshotId)}
      onSaveSnapshot={(md, label) => pagesCtrl.handleSaveSnapshot(page.id, md, label)}
      onRestoreSnapshot={(snap) => void pagesCtrl.handleRestoreSnapshot(page.id, snap)}
      onDuplicatePage={() => pagesCtrl.handleDuplicatePage(page.id)}
      onCreateTranslatedCopy={(title, content) =>
        pagesCtrl.handleCreateTranslatedCopy(page.id, title, content)
      }
      onOpenMoveModal={() => overlay.setMoveModalPageId(page.id)}
      onDeleteToTrash={() => pagesCtrl.handleTrashPage(page.id)}
      ancestors={pageAncestors}
      pages={workspace.pageSummaries}
      onNavigatePage={(id) => {
        if (workspace.activePages.some((p) => p.id === id)) {
          if (role === 'secondary') overlay.setSecondaryPageId(id);
          else if (role === 'peek')
            overlay.nav.navigate({ peekPageId: id, peekMode: overlay.peekMode });
          else overlay.nav.navigate({ view: 'page', pageId: id });
        }
      }}
      onCreateChildPage={pagesCtrl.handleCreateChildPageFromEditor}
      onCreateFullPageDatabase={pagesCtrl.handleCreateFullPageDatabase}
      onOpenDatabaseRowPage={pagesCtrl.handleOpenDatabaseRowPage}
      activePeekRowId={pagesCtrl.peekPage?.databaseRowMeta?.rowId ?? null}
      onClosePeek={() => overlay.nav.navigate({ peekPageId: null, peekMode: 'full' })}
      onExpandFullPageDatabase={pagesCtrl.handleExpandDatabaseFullPage}
      databaseRowMeta={page.databaseRowMeta}
      startOfWeek={prefs.startOfWeek}
      onMoveBlocksToPage={pagesCtrl.handleMoveBlocksToPage}
      people={workspace.workspacePeople}
      onScheduleReminder={collab.handleScheduleReminder}
      onMentionPerson={collab.handleMentionPerson}
      highlightBlockUuid={
        isPrimary && pagesCtrl.highlightBlock?.pageId === page.id
          ? pagesCtrl.highlightBlock.blockUuid
          : null
      }
      jumpBlockNonce={isPrimary ? pagesCtrl.jumpBlockNonce : 0}
      ydoc={paneYDoc}
      isOffline={isOffline}
      deferEmptyContentSeed={
        effectiveRealtime.canConnectRemote ||
        !pagesCtrl.offlineYjsRef.current.get(workspace.activeWorkspaceId, page.id)?.synced
      }
      awareness={effectiveUseCollaborativeAwareness ? effectiveRealtime.awareness : null}
      presenceUser={pagesCtrl.localPresenceUser}
      syncedBlockRegistry={pagesCtrl.syncedRegistry}
      copiedSyncGroupId={pagesCtrl.copiedSyncGroupId}
      copiedSyncSourcePageId={pagesCtrl.copiedSyncSourcePageId}
      onCopyAndSync={(syncGroupId) => {
        pagesCtrl.setCopiedSyncGroupId(syncGroupId);
        pagesCtrl.setCopiedSyncSourcePageId(page.id);
      }}
      backlinks={pageBacklinks}
      onOpenBacklink={(targetId, blockUuid) =>
        pagesCtrl.handleJumpToPageAndBlock(targetId, blockUuid ?? null)
      }
      onOpenBacklinkPeek={(targetId) => overlay.handleOpenPageInPeek(targetId, 'side')}
      localGraphOpen={overlay.localGraphOpen}
      onToggleLocalGraph={() => overlay.setLocalGraphOpen((v) => !v)}
      onDocumentMutated={() => pagesCtrl.handleDocumentMutated(page.id, page.title)}
      permissionLevel={collab.permissionLevel}
      suggestingMode={collab.suggestingMode}
      onToggleSuggestingMode={() => collab.setSuggestingMode((v) => !v)}
      currentUser={collab.currentUser}
      commentThreads={collab.commentsByPage[page.id] ?? EMPTY_COMMENT_THREADS}
      onRequestInlineComment={(draft, applyMark) => {
        collab.pendingInlineMarkApplierRef.current = applyMark;
        collab.setPendingCommentTarget({ pageId: page.id, draft });
        overlay.setCommentsOpen(true);
      }}
      onCreatePageComment={(body, mentions, attachments) =>
        collab.handleCreateCommentThread(
          page.id,
          { anchorType: 'page' },
          body,
          mentions,
          attachments,
        )
      }
      onReplyComment={(threadId, body, mentions, attachments) =>
        collab.handleAddCommentReply(page.id, threadId, body, mentions, attachments)
      }
      onEditCommentMessage={(threadId, messageId, newBody) =>
        collab.handleEditCommentMessage(page.id, threadId, messageId, newBody)
      }
      onDeleteCommentMessage={(threadId, messageId) =>
        collab.handleDeleteCommentMessage(page.id, threadId, messageId)
      }
      onToggleCommentReaction={(threadId, messageId, emoji) =>
        collab.handleToggleCommentReaction(page.id, threadId, messageId, emoji)
      }
      onSetCommentThreadStatus={(threadId, status) =>
        collab.handleSetCommentThreadStatus(page.id, threadId, status)
      }
      commentsPanelOpen={overlay.commentsOpen}
      onSelectCommentThread={(threadId) => {
        collab.setActiveCommentThreadId(threadId);
        overlay.setCommentsOpen(true);
      }}
      onCommentProperty={(propertyId, propertyName) => {
        collab.setPendingCommentTarget({
          pageId: page.id,
          draft: {
            anchorType: 'property',
            propertyId,
            propertyName,
            quotedText: propertyName,
          },
        });
        overlay.setCommentsOpen(true);
      }}
      onSuggestionAction={(action, s) => {
        const snippet = [
          s.deletedText ? `-"${s.deletedText.slice(0, 40)}"` : '',
          s.insertedText ? `+"${s.insertedText.slice(0, 40)}"` : '',
        ]
          .filter(Boolean)
          .join(' → ');
        const summary =
          action === 'created'
            ? t('editor.suggestedEditValue', { value: snippet ? `: ${snippet}` : '' })
            : action === 'accepted'
              ? t('editor.acceptedSuggestedEditValue', { value: snippet ? `: ${snippet}` : '' })
              : t('editor.rejectedSuggestedEditValue', { value: snippet ? `: ${snippet}` : '' });
        collab.recordPageActivity(page.id, 'suggestion', `suggestion.${action}`, summary);
        collab.handleSuggestionEvent(page.id, action, s);
        collab.pushCollaborationNotification(
          'suggestion',
          action === 'created'
            ? t('editor.newSuggestedEditByAuthorName', { authorName: s.authorName })
            : action === 'accepted'
              ? t('editor.suggestedEditAcceptedByName', { name: collab.currentUser.name })
              : t('editor.suggestedEditRejectedByName', { name: collab.currentUser.name }),
          summary,
          page.id,
          s.blockId,
        );
      }}
      theme={resolvedTheme}
      onToggleTheme={onToggleTheme}
      compact={overlay.splitView || isPeek}
      deferEditorMount={isPeek}
      editorTestId={testId}
      hideTopChromeControls={isPrimary || isPeek}
      editorHandleRef={
        isPrimary
          ? pagesCtrl.primaryEditorHandleRef
          : isPeek
            ? pagesCtrl.peekEditorHandleRef
            : pagesCtrl.secondaryEditorHandleRef
      }
      scrollContainerRef={
        isPrimary ? pagesCtrl.mainScrollRef : isPeek ? pagesCtrl.peekScrollRef : undefined
      }
      initialViewState={
        isPrimary && pagesCtrl.pendingViewState?.pageId === page.id
          ? pagesCtrl.pendingViewState.state
          : null
      }
      onConsumeInitialViewState={pagesCtrl.consumePendingViewState}
      onStatsChange={isPrimary ? pagesCtrl.setActiveDocStats : undefined}
      onOpenTemplates={() => overlay.setTemplatesOpen(true)}
      onOpenImport={() => {
        overlay.setSettingsInitialTab('import');
        overlay.setSettingsOpen(true);
      }}
      onUserTyping={() => pagesCtrl.setIsTyping(true)}
      onOpenUpdates={() => overlay.setUpdatesOpen(true)}
      enterAddsNewline={prefs.enterAddsNewline}
      historyOpenControlled={isPrimary ? overlay.historyOpen : undefined}
      onHistoryOpenChange={isPrimary ? overlay.setHistoryOpen : undefined}
      historyLayoutMode={overlay.historyAutoOverlay ? 'overlay' : 'docked'}
      disableBuiltInHistoryDrawer={isPrimary}
      verificationSlot={
        isPrimary ? (
          <WikiVerificationPopover
            verification={workspace.verificationsByPage[page.id] ?? null}
            people={workspace.workspacePeople}
            currentUser={collab.currentUser}
            canEdit={
              collab.permissionLevel === 'full_access' || collab.permissionLevel === 'can_edit'
            }
            open={overlay.verifyPopoverOpen}
            onOpenChange={overlay.setVerifyPopoverOpen}
            onVerify={(input) => workspace.handleVerifyPage(page.id, input)}
            onUnverify={() => workspace.handleUnverifyPage(page.id)}
          />
        ) : undefined
      }
    />
  );
}
