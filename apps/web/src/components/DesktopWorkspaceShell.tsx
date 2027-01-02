import type { EffectiveSecurityPolicy } from '@yesson/contracts';
import { useEffect, useMemo } from 'react';
import type { AuthSessionController } from '../hooks/useAuthSession';
import type { CollaborationController } from '../hooks/useCollaborationController';
import type { DesktopIntegration } from '../hooks/useDesktopIntegration';
import type { OverlayManager } from '../hooks/useOverlayManager';
import type { PagesController } from '../hooks/usePagesController';
import type { WorkspaceStore } from '../hooks/useWorkspaceStore';
import { useI18n } from '../lib/i18n/I18nProvider';
import { getConfiguredServerOrigin } from '../lib/server-config';
import { useTranslationConfig } from '../lib/translation';
import { canCommentWithLevel } from '../types/collaboration';
import { iconToShortString } from '../types/page';
import type { ShellPrimaryView, TeamspaceRecord, UserPreferences } from '../types/workspace';
import { CommentsSidebarPanel } from './CommentsPanel';
import { DesktopTabBar } from './DesktopTabBar';
import { DockedRightPanel } from './DockedRightPanel';
import { GraphView } from './GraphView';
import type { PageHeaderActionsProps } from './PageHeaderActions';
import { PageTreeSidebar } from './PageTreeSidebar';
import { TopBar } from './TopBar';
import { UpdatesDrawer } from './UpdatesDrawer';
import { VersionHistoryView } from './VersionHistoryView';
import { WorkspaceCanvas } from './WorkspaceCanvas';

export interface DesktopWorkspaceShellProps {
  auth: AuthSessionController;
  workspace: WorkspaceStore;
  pagesCtrl: PagesController;
  collab: CollaborationController;
  overlay: OverlayManager;
  desktop: DesktopIntegration;
  prefs: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  resolvedTheme: 'light' | 'dark';
  isOffline: boolean;
  onToggleTheme: () => void;
  workspaceTeamspaces: readonly TeamspaceRecord[];
  activePagePolicy: EffectiveSecurityPolicy;
  initialGraphStressPreset: '10k' | null;
}

/**
 * 1:1 Notion Desktop 3-Column Flex Shell:
 * - Column 1: Left Sidebar (`#202020`, `y = 0..100vh`) with integrated 38px top header & resizable border
 * - Column 2: Right Workspace Column (`#191919`)
 *   - Top 38px Window Tab Bar (`DesktopTabBar`)
 *   - Full-Viewport `VersionHistoryView` (when active) OR Split Row `[TopBar + WorkspaceCanvas | DockedRightPanel]`
 */
export function DesktopWorkspaceShell({
  auth,
  workspace,
  pagesCtrl,
  collab,
  overlay,
  desktop,
  prefs,
  updatePreferences,
  resolvedTheme,
  isOffline,
  onToggleTheme,
  workspaceTeamspaces,
  activePagePolicy,
  initialGraphStressPreset,
}: DesktopWorkspaceShellProps) {
  const { t } = useI18n();
  const activePage = pagesCtrl.activePage;
  const isLocalOnlyMode = workspace.adapterMode === 'local-offline';
  const isConnectedToServer = workspace.adapterMode === 'server-api';

  // Ensure snapshots hydrate from IndexedDB / server immediately whenever Version History opens
  const loadSnapshotsForPage = pagesCtrl.loadSnapshotsForPage;
  useEffect(() => {
    if (overlay.historyOpen) {
      void loadSnapshotsForPage(activePage.id);
    }
  }, [overlay.historyOpen, activePage.id, loadSnapshotsForPage]);

  // Load what other people did when the Updates drawer opens and while it stays open
  const refreshPageUpdates = collab.refreshPageUpdates;
  useEffect(() => {
    if (!overlay.updatesOpen) return;
    void refreshPageUpdates(activePage.id);
    const timer = window.setInterval(() => void refreshPageUpdates(activePage.id), 10_000);
    return () => window.clearInterval(timer);
  }, [overlay.updatesOpen, activePage.id, refreshPageUpdates]);

  const rightPanelOpen =
    !overlay.historyOpen && (overlay.updatesOpen || overlay.commentsOpen || overlay.localGraphOpen);

  const activeBreadcrumbPath = useMemo(() => {
    const parents = pagesCtrl.activeBreadcrumbs
      .slice(0, -1)
      .map((b) => b.title || t('common.untitled'));
    return [workspace.activeWorkspace.name, ...parents].join(' / ');
  }, [pagesCtrl.activeBreadcrumbs, workspace.activeWorkspace.name, t]);

  const activePageSnapshots = pagesCtrl.snapshotsByPage[activePage.id] ?? [];

  const translationConfig = useTranslationConfig();
  const sharedHeaderActionsProps: Omit<PageHeaderActionsProps, 'inRightPanel'> = {
    isMobile: overlay.viewport.isMobile,
    activePageTitle: activePage.title,
    activePageUpdatedAt: activePage.updatedAt,
    workspaceId: workspace.activeWorkspaceId,
    activePageId: activePage.id,
    canManageConnections:
      collab.permissionLevel === 'full_access' || collab.permissionLevel === 'can_edit',
    isLocalOnlyMode,
    onOpenConnectionsSettings: () => {
      overlay.setSettingsInitialTab('connections');
      overlay.setSettingsOpen(true);
    },
    pageSettings: activePage.settings,
    isLocked: activePage.isLocked,
    docStats: pagesCtrl.activeDocStats,
    onChangeSettings: (patch) =>
      pagesCtrl.updatePageRecord(activePage.id, (p) => ({
        ...p,
        settings: { ...p.settings, ...patch },
      })),
    onToggleLock: () =>
      pagesCtrl.updatePageRecord(activePage.id, (p) => ({ ...p, isLocked: !p.isLocked })),
    onCopyLink: () => pagesCtrl.primaryEditorHandleRef.current?.copyLink(),
    onCopyPageContents: () => pagesCtrl.primaryEditorHandleRef.current?.copyPageContents(),
    onDuplicatePage: () => pagesCtrl.handleDuplicatePage(activePage.id),
    onDuplicatePageToWorkspace:
      workspace.workspaces.length > 1
        ? () => pagesCtrl.handleDuplicatePageToOtherWorkspace(activePage.id)
        : undefined,
    onTranslatePage:
      translationConfig?.enabled && !activePage.databaseCollectionId
        ? () => pagesCtrl.primaryEditorHandleRef.current?.translatePage()
        : undefined,
    onOpenMoveModal: () => overlay.setMoveModalPageId(activePage.id),
    onOpenHistory: () => overlay.openVersionHistoryAt(null),
    onOpenAnalytics: overlay.openRightPanelAnalytics,
    onExportMarkdown: () => pagesCtrl.primaryEditorHandleRef.current?.exportMarkdown(),
    onExportHtml: () => pagesCtrl.primaryEditorHandleRef.current?.exportHtml(),
    onExportPdf: () => void pagesCtrl.handleExportSinglePdf(),
    pdfExportAvailable: workspace.meta?.capabilities.pdf_export ?? true,
    pdfExportUnavailableReason: workspace.meta?.capabilities.pdf_export_reason ?? null,
    onOpenBulkExport: () =>
      overlay.setBulkExportState({
        open: true,
        scope: 'page',
        rootBlockId: activePage.id,
        rootPageTitle: activePage.title,
      }),
    onOpenImport: () => {
      overlay.setSettingsInitialTab('import');
      overlay.setSettingsOpen(true);
    },
    onDeleteToTrash: () => pagesCtrl.handleTrashPage(activePage.id),
    splitView: overlay.splitView,
    onToggleSplitView: () => {
      if (!overlay.splitView && overlay.secondaryPageId === activePage.id) {
        const other = workspace.activePages.find((p) => p.id !== activePage.id);
        if (other) overlay.setSecondaryPageId(other.id);
      }
      overlay.setSplitView((v) => !v);
    },
    localGraphOpen: overlay.localGraphOpen,
    onToggleLocalGraph: () => overlay.setLocalGraphOpen((v) => !v),
    currentUser: collab.currentUser,
    people: workspace.workspacePeople,
    permissionLevel: collab.permissionLevel,
    suggestingMode: collab.suggestingMode,
    onToggleSuggestingMode: () => collab.setSuggestingMode((v) => !v),
    commentsOpen: overlay.commentsOpen,
    openCommentCount: collab.activePageOpenCommentsCount,
    onToggleComments: () => overlay.setCommentsOpen((v) => !v),
    updatesOpen: overlay.updatesOpen,
    onToggleUpdates: () => {
      if (overlay.updatesOpen) {
        overlay.setUpdatesOpen(false);
      } else {
        overlay.openRightPanelUpdates();
      }
    },
    shareState: collab.activePageShareState,
    groups: workspace.workspaceGroups,
    onShareOpen: () => void collab.refreshShare(activePage.id).catch(() => {}),
    onShareInvite: collab.handleShareInvite,
    onShareUpdateEntryLevel: collab.handleShareUpdateEntryLevel,
    onShareRemoveEntry: collab.handleShareRemoveEntry,
    onShareUpdateGeneralAccess: collab.handleShareUpdateGeneralAccess,
    onShareToggleRestrictAccess: collab.handleShareToggleRestrictAccess,
    securityPolicy: activePagePolicy,
    isPageVerified: Boolean(workspace.verificationsByPage[activePage.id]),
    onOpenVerifyPage: () => overlay.setVerifyPopoverOpen(true),
    publishState: workspace.publishedPages[activePage.id] ?? null,
    onPublishUpdate: (patch) => pagesCtrl.handlePublishUpdate(activePage.id, patch),
    onUnpublish: () => pagesCtrl.handleUnpublishPage(activePage.id),
    onOpenPublicSlug: overlay.handleOpenPublicSlug,
    isAvailableOffline: Boolean(pagesCtrl.activePageOfflinePin),
    includeSubpagesOffline: Boolean(pagesCtrl.activePageOfflinePin?.includeSubpages),
    activePageSubpageCount: pagesCtrl.activePageSubpageCount,
    onToggleAvailableOffline: () => pagesCtrl.handleToggleAvailableOffline(activePage.id),
    onToggleIncludeSubpagesOffline: () =>
      pagesCtrl.handleToggleIncludeSubpagesOffline(activePage.id),
  };

  const closeActiveRightPanel = () => {
    if (overlay.commentsOpen) {
      collab.setPendingCommentTarget(null);
      collab.pendingInlineMarkApplierRef.current = null;
    }
    overlay.setActiveRightDrawer('none');
  };

  const rightPanelAriaLabel = overlay.commentsOpen
    ? t('nav.commentsPanel')
    : overlay.localGraphOpen
      ? t('nav.localGraphPanel')
      : t('nav.updatesAndAnalyticsPanel');

  const creatorPerson = workspace.workspacePeople.find((p) => p.id === activePage.createdBy);

  return (
    <div
      data-testid="desktop-workspace-shell"
      className="flex min-h-0 flex-1 overflow-hidden"
      onAuxClick={desktop.handleMiddleClickAux}
    >
      {/* Column 1: Full-Height #202020 Left Sidebar reaching y = 0 */}
      {!overlay.historyOpen && (
        <PageTreeSidebar
          workspaces={workspace.workspaces}
          activeWorkspaceId={workspace.activeWorkspaceId}
          onSelectWorkspace={workspace.handleSelectWorkspace}
          onCreateWorkspace={workspace.handleCreateWorkspace}
          teamspaces={workspace.teamspaces}
          pages={workspace.pages}
          activeView={overlay.activeView}
          activePageId={activePage.id}
          sidebarWidth={prefs.sidebarWidth}
          sidebarCollapsed={prefs.sidebarCollapsed}
          sidebarSections={prefs.sidebarSections}
          hoverPeekOpen={overlay.hoverPeekOpen}
          onHoverPeekChange={overlay.setHoverPeekOpen}
          onResizeSidebar={(w) => updatePreferences({ sidebarWidth: w })}
          onToggleCollapse={overlay.handleToggleSidebarCollapsed}
          onSelectPrimaryView={(v: ShellPrimaryView) => overlay.nav.navigate({ view: v })}
          onOpenSearch={() => overlay.setSearchOpen(true)}
          onOpenSettings={() => {
            overlay.setSettingsInitialTab('preferences');
            overlay.setSettingsOpen(true);
          }}
          onOpenTemplates={() => overlay.setTemplatesOpen(true)}
          onOpenShortcuts={() => overlay.setShortcutsOpen(true)}
          onOpenHostingPortal={overlay.handleOpenHostingPortal}
          onSelectPage={(id) => overlay.nav.navigate({ view: 'page', pageId: id })}
          onOpenPageInPeek={overlay.handleOpenPageInPeek}
          onOpenPageInBackgroundTab={
            desktop.isDesktop ? desktop.handleOpenPageInBackgroundTab : undefined
          }
          onCreatePage={(parentId, opts) => pagesCtrl.handleCreatePage(parentId, opts)}
          onToggleFavorite={pagesCtrl.handleToggleFavorite}
          onDuplicatePage={pagesCtrl.handleDuplicatePage}
          onMovePage={pagesCtrl.handleMovePage}
          onTrashPage={pagesCtrl.handleTrashPage}
          onRestorePage={pagesCtrl.handleRestorePage}
          onPermanentDeletePage={pagesCtrl.handlePermanentDeletePage}
          onCreateTeamspace={workspace.handleCreateTeamspace}
          onUpdateTeamspace={workspace.handleUpdateTeamspace}
          onArchiveTeamspace={workspace.handleArchiveTeamspace}
          onRestoreTeamspace={workspace.handleRestoreTeamspace}
          moveModalPageId={overlay.moveModalPageId}
          onOpenMoveModal={overlay.setMoveModalPageId}
          trashOpen={overlay.trashOpen}
          onTrashOpenChange={overlay.setTrashOpen}
          teamspaceModalOpen={overlay.teamspaceModalOpen}
          onTeamspaceModalOpenChange={overlay.setTeamspaceModalOpen}
          inboxUnreadCount={collab.inboxUnreadCount}
          recentVisits={collab.recentVisits}
          offlineAvailablePageIds={pagesCtrl.effectiveOfflinePageIds}
          isDesktopShell={desktop.isDesktop}
          isMobile={overlay.viewport.isMobile}
          mobileDrawerOpen={overlay.mobileSidebarOpen}
          onMobileDrawerOpenChange={overlay.handleMobileSidebarOpenChange}
          onSignOut={auth.authenticatedUser ? () => void auth.handleSignOut() : undefined}
        />
      )}

      {/* Column 2: Right Workspace Column (38px DesktopTabBar + Split Row / Full-Viewport Version History) */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {desktop.isDesktop && (
          <DesktopTabBar
            tabs={desktop.desktopTabList}
            activeTabId={desktop.desktopActiveTabId}
            onActivateTab={desktop.activateDesktopTab}
            onCloseTab={(tabId) => desktop.closeDesktopTab(tabId)}
            onNewTab={() => desktop.openDesktopNewTab()}
            onReorderTab={desktop.reorderDesktopTab}
            serverOrigin={desktop.desktopConfig.activeServerUrl}
            serverConnected={Boolean(
              desktop.desktopConfig.activeServerUrl && workspace.health && !workspace.statusError,
            )}
            onOpenServerPicker={() => desktop.setServerPickerOpen(true)}
            sidebarCollapsed={prefs.sidebarCollapsed || overlay.historyOpen}
            onToggleSidebar={overlay.handleToggleSidebarCollapsed}
            onOpenInbox={() => {
              if (overlay.historyOpen) overlay.setHistoryOpen(false);
              overlay.nav.navigate({ view: 'inbox' });
            }}
            inboxUnreadCount={collab.inboxUnreadCount}
            onQuickCreatePage={() => {
              if (overlay.historyOpen) overlay.setHistoryOpen(false);
              pagesCtrl.handleCreatePage(null);
            }}
            canGoBack={desktop.desktopCanGoBack}
            canGoForward={desktop.desktopCanGoForward}
            onGoBack={desktop.goBackDesktopTab}
            onGoForward={desktop.goForwardDesktopTab}
          />
        )}

        {/* Full-Viewport Version History View (replaces workspace split row below tab bar) */}
        {overlay.historyOpen && (
          <VersionHistoryView
            pageTitle={activePage.title}
            pageIcon={activePage.icon}
            authorName={collab.currentUser.name || t('common.you')}
            snapshots={activePageSnapshots}
            currentMarkdown={pagesCtrl.primaryEditorHandleRef.current?.getCurrentMarkdown() ?? ''}
            isLocked={activePage.isLocked}
            initialFocusSnapshotId={overlay.historyFocusSnapshotId}
            onSelectSnapshot={(snap) => {
              if (snap.pendingDetail) {
                void pagesCtrl.loadSnapshotDetail(activePage.id, snap.id);
              }
            }}
            onSaveSnapshot={(label) => {
              const md = pagesCtrl.primaryEditorHandleRef.current?.getCurrentMarkdown() ?? '';
              pagesCtrl.handleSaveSnapshot(activePage.id, md, label);
            }}
            onRestoreSnapshot={(snap) => {
              pagesCtrl.primaryEditorHandleRef.current?.stopUndoCapturing();
              void pagesCtrl.handleRestoreSnapshot(activePage.id, snap);
              overlay.setHistoryOpen(false);
              overlay.pushToast({
                message: t('nav.restoredVersionVVersion', { version: snap.version }),
              });
            }}
            onClose={() => overlay.setHistoryOpen(false)}
          />
        )}

        {/* Normal Workspace Split Row: [TopBar + Main Canvas] | [DockedRightPanel] */}
        <div
          className={
            overlay.historyOpen ? 'hidden' : 'relative flex min-h-0 min-w-0 flex-1 overflow-hidden'
          }
        >
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <TopBar
              {...sharedHeaderActionsProps}
              isDesktopShell={desktop.isDesktop}
              rightPanelOpen={rightPanelOpen}
              onOpenMobileSidebar={() => overlay.handleMobileSidebarOpenChange(true)}
              sidebarCollapsed={prefs.sidebarCollapsed}
              onExpandSidebar={overlay.handleExpandSidebarFromTopBar}
              onHoverSidebarTrigger={overlay.setHoverPeekOpen}
              canGoBack={desktop.isDesktop ? desktop.desktopCanGoBack : overlay.nav.canGoBack}
              canGoForward={
                desktop.isDesktop ? desktop.desktopCanGoForward : overlay.nav.canGoForward
              }
              onGoBack={desktop.isDesktop ? desktop.goBackDesktopTab : overlay.nav.goBack}
              onGoForward={desktop.isDesktop ? desktop.goForwardDesktopTab : overlay.nav.goForward}
              activeView={overlay.activeView}
              breadcrumbs={pagesCtrl.activeBreadcrumbs}
              onNavigateBreadcrumb={(id) => overlay.nav.navigate({ view: 'page', pageId: id })}
              onOpenPageInBackgroundTab={
                desktop.isDesktop ? desktop.handleOpenPageInBackgroundTab : undefined
              }
              resolvedTheme={resolvedTheme}
              onToggleTheme={onToggleTheme}
              collaborators={pagesCtrl.pageRealtime.collaborators}
              onJumpToCollaborator={pagesCtrl.handleJumpToCollaborator}
              isTyping={pagesCtrl.isTyping}
              onPointerActivity={() => pagesCtrl.setIsTyping(false)}
              offlineSyncState={pagesCtrl.pageRealtime.syncState}
              pendingOfflineEdits={pagesCtrl.pageRealtime.pendingLocalUpdates}
              pinnedOfflineCount={pagesCtrl.effectiveOfflinePageIds.size}
              isLocalOnlyMode={
                isLocalOnlyMode &&
                (auth.localOnlyOptIn || desktop.isNativeApp || Boolean(import.meta.env.PROD))
              }
              onConnectServer={auth.openStartupModePicker}
            />

            <WorkspaceCanvas
              workspace={workspace}
              pagesCtrl={pagesCtrl}
              collab={collab}
              overlay={overlay}
              prefs={prefs}
              updatePreferences={updatePreferences}
              resolvedTheme={resolvedTheme}
              isOffline={isOffline}
              onToggleTheme={onToggleTheme}
              workspaceTeamspaces={workspaceTeamspaces}
              initialGraphStressPreset={initialGraphStressPreset}
              onOpenPageInBackgroundTab={
                desktop.isDesktop ? desktop.handleOpenPageInBackgroundTab : undefined
              }
            />
          </div>

          {/* 1:1 Notion Docked & Resizable Right Panel */}
          {rightPanelOpen && (
            <DockedRightPanel
              width={prefs.rightPanelWidth}
              onResizeWidth={(w) => updatePreferences({ rightPanelWidth: w })}
              layoutMode={overlay.rightPanelAutoOverlay ? 'overlay' : 'docked'}
              onClose={closeActiveRightPanel}
              ariaLabel={rightPanelAriaLabel}
              headerActionsProps={
                overlay.activeView === 'page' ? sharedHeaderActionsProps : undefined
              }
            >
              {overlay.updatesOpen && (
                <UpdatesDrawer
                  embedded={true}
                  workspaceId={workspace.activeWorkspaceId}
                  pageId={activePage.id}
                  pageTitle={activePage.title}
                  pageIcon={activePage.icon ? iconToShortString(activePage.icon) : undefined}
                  breadcrumbPath={activeBreadcrumbPath}
                  activeTab={overlay.updatesTab}
                  onTabChange={overlay.setUpdatesTab}
                  isFollowing={collab.isFollowingActivePage}
                  layoutMode={overlay.rightPanelAutoOverlay ? 'overlay' : 'docked'}
                  onToggleFollow={() => collab.handleToggleFollow(activePage.id)}
                  activities={collab.activePageActivities}
                  onSwitchToHistory={(snapshotId) => overlay.openVersionHistoryAt(snapshotId)}
                  onClose={closeActiveRightPanel}
                  actorId={collab.currentUser.id}
                  isConnectedToServer={isConnectedToServer}
                  currentUser={collab.currentUser}
                  localViewCount={workspace.localViewsByPage[activePage.id] ?? 1}
                  localEditCount={
                    collab.activePageActivities.filter((a) => a.category === 'edit').length
                  }
                  createdAt={activePage.createdAt}
                  createdByName={creatorPerson?.name || collab.currentUser.name}
                  createdByAvatar={creatorPerson?.avatar ?? collab.currentUser.avatar}
                  lastEditedAt={activePage.updatedAt}
                  lastEditedByName={collab.currentUser.name}
                  lastEditedByAvatar={collab.currentUser.avatar}
                />
              )}

              {overlay.commentsOpen && (
                <CommentsSidebarPanel
                  embedded={true}
                  threads={collab.activePageComments}
                  activeThreadId={collab.activeCommentThreadId}
                  pendingDraft={collab.pendingCommentTarget?.draft ?? null}
                  currentUserId={collab.currentUser.id}
                  canComment={canCommentWithLevel(collab.permissionLevel)}
                  people={workspace.workspacePeople}
                  workspaceId={workspace.activeWorkspaceId}
                  apiBaseUrl={getConfiguredServerOrigin() ?? ''}
                  enterAddsNewline={prefs.enterAddsNewline}
                  layoutMode={overlay.rightPanelAutoOverlay ? 'overlay' : 'docked'}
                  onClose={closeActiveRightPanel}
                  onCancelDraft={() => {
                    collab.setPendingCommentTarget(null);
                    collab.pendingInlineMarkApplierRef.current = null;
                  }}
                  onSubmitDraft={(draft, body, mentions, attachments) =>
                    collab.handleCreateCommentThread(
                      collab.activeCommentsPageId,
                      draft,
                      body,
                      mentions,
                      attachments,
                    )
                  }
                  onSelectThread={(tid) => collab.setActiveCommentThreadId(tid)}
                  onReply={(tid, body, mentions, attachments) =>
                    collab.handleAddCommentReply(
                      collab.activeCommentsPageId,
                      tid,
                      body,
                      mentions,
                      attachments,
                    )
                  }
                  onEditMessage={(tid, mid, newBody) =>
                    collab.handleEditCommentMessage(collab.activeCommentsPageId, tid, mid, newBody)
                  }
                  onDeleteMessage={(tid, mid) =>
                    collab.handleDeleteCommentMessage(collab.activeCommentsPageId, tid, mid)
                  }
                  onToggleReaction={(tid, mid, emoji) =>
                    collab.handleToggleCommentReaction(collab.activeCommentsPageId, tid, mid, emoji)
                  }
                  onSetStatus={(tid, status) =>
                    collab.handleSetCommentThreadStatus(collab.activeCommentsPageId, tid, status)
                  }
                />
              )}

              {overlay.localGraphOpen && (
                <GraphView
                  mode="local"
                  pages={workspace.activePages}
                  links={pagesCtrl.workspaceLinkIndex.links}
                  snippetsByPage={pagesCtrl.workspaceLinkIndex.snippetsByPage}
                  teamspaces={workspaceTeamspaces}
                  centerPageId={activePage.id}
                  theme={resolvedTheme}
                  onOpenPage={(id) => overlay.nav.navigate({ view: 'page', pageId: id })}
                  onOpenPagePeek={(id) => overlay.handleOpenPageInPeek(id, 'side')}
                  onClose={closeActiveRightPanel}
                  onExpandToGlobal={() => {
                    overlay.setLocalGraphOpen(false);
                    overlay.nav.navigate({ view: 'graph' });
                  }}
                />
              )}
            </DockedRightPanel>
          )}
        </div>
      </div>
    </div>
  );
}
