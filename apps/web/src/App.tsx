import { useEffect, useMemo, useRef, useState } from 'react';
import { AppShellModals } from './components/AppShellModals';
import { AuthGateView, FirstRunBootstrapView } from './components/auth';
import { DesktopTabBar } from './components/DesktopTabBar';
import { HostingPortalView } from './components/hosting';
import { PageTreeSidebar } from './components/PageTreeSidebar';
import { PublicPageView } from './components/PublicPageView';
import { StandaloneFormView } from './components/StandaloneFormView';
import { StartupModePicker } from './components/StartupModePicker';
import { TopBar } from './components/TopBar';
import { WorkspaceCanvas } from './components/WorkspaceCanvas';
import { useAuthSession } from './hooks/useAuthSession';
import { useCollaborationController } from './hooks/useCollaborationController';
import { useDesktopIntegration } from './hooks/useDesktopIntegration';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { useGlobalShortcuts, useOverlayManager } from './hooks/useOverlayManager';
import { usePagesController } from './hooks/usePagesController';
import { useUserPreferences } from './hooks/useUserPreferences';
import { computeInitialWorkspaceBootstrap, useWorkspaceStore } from './hooks/useWorkspaceStore';
import { resolveClientEffectiveSecurityPolicy } from './lib/security';
import { DEFAULT_WORKSPACE_PEOPLE, type WorkspacePerson } from './types/inbox';
import type { ShellPrimaryView } from './types/workspace';

export function App() {
  const networkStatus = useNetworkStatus();
  const isOffline = !networkStatus.isOnline;
  const { prefs, resolvedTheme, updatePreferences, toggleThemeQuick, toggleSidebarCollapsed } =
    useUserPreferences();

  const initialBootstrap = useMemo(() => computeInitialWorkspaceBootstrap(), []);
  const initialGraphStressPreset = useMemo<'10k' | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('bench') === '10k' ? '10k' : null;
  }, []);

  const [currentUser, setCurrentUser] = useState<WorkspacePerson>(DEFAULT_WORKSPACE_PEOPLE[0]!);
  const reloadWorkspaceRef = useRef<(() => Promise<void>) | null>(null);

  const auth = useAuthSession({
    onAuthenticatedUser: (person) => setCurrentUser(person),
    onAuthUnlocked: () => {
      void reloadWorkspaceRef.current?.();
    },
  });

  const overlay = useOverlayManager({
    initialPageId: initialBootstrap.defaultPageId,
    prefs,
    updatePreferences,
    toggleSidebarCollapsed,
  });

  const workspace = useWorkspaceStore({
    initialBootstrap,
    isOnline: networkStatus.isOnline,
    authReady: auth.canHydrateWorkspace,
    activeView: overlay.activeView,
    activePageId: overlay.activePageId,
    currentUserId: currentUser.id,
    currentUserName: currentUser.name,
    onNavigate: overlay.nav.navigate,
    pushToast: overlay.pushToast,
    onAuthUnauthorized: auth.handleSessionInvalidated,
  });
  reloadWorkspaceRef.current = workspace.reloadWorkspaceAdapter;

  const resolvedActivePage =
    workspace.activePages.find((p) => p.id === overlay.activePageId) ?? workspace.activePages[0]!;
  const resolvedPeekPage =
    overlay.peekPageId && (overlay.peekMode === 'side' || overlay.peekMode === 'center')
      ? (workspace.activePages.find((p) => p.id === overlay.peekPageId) ?? null)
      : null;

  const collab = useCollaborationController({
    adapterRef: workspace.adapterRef,
    adapterMode: workspace.adapterMode,
    activeWorkspaceId: workspace.activeWorkspaceId,
    activeView: overlay.activeView,
    activePageId: overlay.activePageId,
    activePage: resolvedActivePage,
    peekPage: resolvedPeekPage,
    pages: workspace.pages,
    activePages: workspace.activePages,
    currentUser,
    setCurrentUser,
    notificationPrefs: prefs.notifications,
  });

  const pagesCtrl = usePagesController({
    adapterRef: workspace.adapterRef,
    adapterMode: workspace.adapterMode,
    isOnline: networkStatus.isOnline,
    workspaces: workspace.workspaces,
    activeWorkspaceId: workspace.activeWorkspaceId,
    activeWorkspaceIdRef: workspace.activeWorkspaceIdRef,
    teamspaces: workspace.teamspaces,
    pages: workspace.pages,
    setPages: workspace.setPages,
    activePages: workspace.activePages,
    activePagesRef: workspace.activePagesRef,
    getAncestorsForPage: workspace.getAncestorsForPage,
    offlinePins: workspace.offlinePins,
    setOfflinePins: workspace.setOfflinePins,
    activeWorkspaceSecurityPolicy: workspace.activeWorkspaceSecurityPolicy,
    setPublishedPages: workspace.setPublishedPages,
    activePageId: overlay.activePageId,
    peekPageId: overlay.peekPageId,
    peekMode: overlay.peekMode,
    secondaryPageId: overlay.secondaryPageId,
    currentUser,
    onNavigate: overlay.nav.navigate,
    pushToast: overlay.pushToast,
    setBulkExportState: overlay.setBulkExportState,
    recordPageActivity: collab.recordPageActivity,
  });

  const desktop = useDesktopIntegration({
    activeView: overlay.activeView,
    activePage: pagesCtrl.activePage,
    activePages: workspace.activePages,
    activeWorkspaceId: workspace.activeWorkspaceId,
    currentUserId: currentUser.id,
    navCurrent: overlay.nav.current,
    onNavigate: overlay.nav.navigate,
    getYDocForPage: pagesCtrl.getYDocForPage,
    onCreatePage: pagesCtrl.handleCreatePage,
    onJumpToPageAndBlock: pagesCtrl.handleJumpToPageAndBlock,
    setJumpBlockNonce: pagesCtrl.setJumpBlockNonce,
    setSearchOpen: overlay.setSearchOpen,
    setSearchInitialQuery: overlay.setSearchInitialQuery,
    workspaceNotifications: collab.workspaceNotifications,
    setNotifications: collab.setNotifications,
    loadStatus: workspace.loadStatus,
    reloadWorkspaceAdapter: workspace.reloadWorkspaceAdapter,
    refreshAuthSession: auth.refreshAuthSession,
    setHealth: workspace.setHealth,
    setMeta: workspace.setMeta,
    setStatusError: workspace.setStatusError,
    pushToast: overlay.pushToast,
  });

  useEffect(() => {
    pagesCtrl.setProtectedTabPageIds(desktop.openTabPageIds);
  }, [desktop.openTabPageIds, pagesCtrl]);

  useGlobalShortcuts(overlay, {
    activePageId: pagesCtrl.activePage.id,
    activePageParentId: pagesCtrl.activePage.parentId,
    activePageSection: pagesCtrl.activePage.section ?? 'private',
    activePageTeamspaceId: pagesCtrl.activePage.teamspaceId ?? null,
    serverPickerOpen: desktop.serverPickerOpen,
    quickCaptureOpen: desktop.quickCaptureOpen,
    primaryEditorHandleRef: pagesCtrl.primaryEditorHandleRef,
    secondaryEditorHandleRef: pagesCtrl.secondaryEditorHandleRef,
    peekEditorHandleRef: pagesCtrl.peekEditorHandleRef,
    onToggleTheme: toggleThemeQuick,
    onCreatePage: pagesCtrl.handleCreatePage,
    onDuplicatePage: pagesCtrl.handleDuplicatePage,
    onClearPendingComment: () => {
      collab.setPendingCommentTarget(null);
      collab.pendingInlineMarkApplierRef.current = null;
    },
  });

  if (overlay.hostingPortalOpen) {
    return (
      <HostingPortalView
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleThemeQuick}
        onExitPortal={overlay.handleExitHostingPortal}
        activeWorkspaceId={workspace.activeWorkspaceId}
      />
    );
  }

  if (overlay.publicRouteSlug) {
    return (
      <PublicPageView
        slug={overlay.publicRouteSlug}
        initialPageId={overlay.publicRoutePageId}
        resolvedTheme={resolvedTheme}
        pages={workspace.pages}
        getPagePlainText={pagesCtrl.getPagePlainText}
        getPageDatabaseHtml={pagesCtrl.getPageDatabaseHtml}
        preferServerFetch={workspace.adapterMode === 'server-api'}
        publishedPages={workspace.publishedPages}
        securityPoliciesByWorkspace={workspace.securityPoliciesByWorkspace}
        currentUserId={currentUser.id}
        activeWorkspaceId={workspace.activeWorkspaceId}
        restrictedPageIds={collab.restrictedPageIds}
        onDuplicateLocally={(sourcePageId) => {
          pagesCtrl.handleDuplicatePage(sourcePageId);
          return sourcePageId;
        }}
        onExitPublicView={overlay.handleExitPublicView}
      />
    );
  }

  if (overlay.standaloneFormSlug) {
    return (
      <StandaloneFormView
        slug={overlay.standaloneFormSlug}
        resolvedTheme={resolvedTheme}
        onBack={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('form');
          window.history.pushState({}, '', url.toString());
          overlay.setStandaloneFormSlug(null);
        }}
      />
    );
  }

  if (auth.gate === 'checking') {
    return (
      <div
        data-testid="auth-session-checking"
        data-theme={resolvedTheme}
        className="flex h-screen w-screen items-center justify-center text-xs"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          color: 'var(--yesson-text-muted)',
        }}
      >
        Loading workspace...
      </div>
    );
  }

  if (auth.gate === 'startup_picker') {
    return (
      <StartupModePicker
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleThemeQuick}
        isNativeApp={desktop.isNativeApp}
        desktopConfig={desktop.desktopConfig}
        unreachableServerUrl={auth.unreachableServerUrl}
        onConnectServer={auth.connectToServerOrigin}
        onSaveDesktopConfig={desktop.isNativeApp ? desktop.handleApplyDesktopConfig : undefined}
        onOpenHostingPortal={overlay.handleOpenHostingPortal}
        onContinueLocalOnly={auth.enterLocalOnlyMode}
      />
    );
  }

  if (auth.gate === 'bootstrap_required') {
    return (
      <FirstRunBootstrapView
        bootstrapStatus={auth.bootstrapStatus}
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleThemeQuick}
        onOpenHostingPortal={overlay.handleOpenHostingPortal}
        onBootstrapComplete={auth.handleBootstrapComplete}
        onAlreadyBootstrapped={auth.handleAlreadyBootstrapped}
      />
    );
  }

  if (auth.gate === 'auth_required' || auth.gate === 'mfa_challenge') {
    return (
      <AuthGateView
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleThemeQuick}
        onOpenHostingPortal={overlay.handleOpenHostingPortal}
        mfaRequired={auth.gate === 'mfa_challenge'}
        mfaStatus={auth.mfaStatus}
        pendingUser={auth.authenticatedUser}
        initialResetToken={auth.initialResetToken}
        onAuthSessionEstablished={auth.handleAuthSessionEstablished}
        onMfaVerified={auth.handleMfaVerified}
        onSignOut={auth.handleSignOut}
      />
    );
  }

  const activePage = pagesCtrl.activePage;
  const workspaceTeamspaces = workspace.teamspaces.filter(
    (t) => t.workspaceId === workspace.activeWorkspaceId,
  );
  const activePagePolicy = resolveClientEffectiveSecurityPolicy(
    workspace.activeWorkspaceSecurityPolicy,
    activePage.teamspaceId ?? null,
    activePage.teamspaceId
      ? workspace.teamspaces.find((t) => t.id === activePage.teamspaceId)?.securityPolicy
      : undefined,
  );

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      data-theme={resolvedTheme}
      data-theme-preference={prefs.theme}
      data-viewport-mode={overlay.viewport.isMobile ? 'mobile' : 'desktop'}
      data-viewport-tier={overlay.viewport.tier}
      data-adapter-mode={workspace.adapterMode}
      onPointerMove={pagesCtrl.isTyping ? () => pagesCtrl.setIsTyping(false) : undefined}
      onTouchStart={(e) => {
        if (!overlay.viewport.isMobile || overlay.mobileSidebarOpen) return;
        const t = e.touches[0];
        if (t && t.clientX <= 28)
          overlay.edgeSwipeStartRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = overlay.edgeSwipeStartRef.current;
        overlay.edgeSwipeStartRef.current = null;
        if (!start || !overlay.viewport.isMobile) return;
        const t = e.changedTouches[0];
        if (t && t.clientX - start.x > 56 && Math.abs(t.clientY - start.y) < 48) {
          overlay.handleMobileSidebarOpenChange(true);
        }
      }}
    >
      <a href="#yesson-main-content" className="yesson-skip-link">
        Skip to main content
      </a>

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
          sidebarCollapsed={prefs.sidebarCollapsed}
          onToggleSidebar={overlay.handleToggleSidebarCollapsed}
          onOpenInbox={() => overlay.nav.navigate({ view: 'inbox' })}
          inboxUnreadCount={collab.inboxUnreadCount}
          onQuickCreatePage={() => pagesCtrl.handleCreatePage(null)}
          canGoBack={desktop.desktopCanGoBack}
          canGoForward={desktop.desktopCanGoForward}
          onGoBack={desktop.goBackDesktopTab}
          onGoForward={desktop.goForwardDesktopTab}
        />
      )}

      <div
        className="flex min-h-0 flex-1 overflow-hidden"
        onAuxClick={desktop.handleMiddleClickAux}
      >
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
          offlineAvailablePageIds={pagesCtrl.effectiveOfflinePageIds}
          isDesktopShell={desktop.isDesktop}
          isMobile={overlay.viewport.isMobile}
          mobileDrawerOpen={overlay.mobileSidebarOpen}
          onMobileDrawerOpenChange={overlay.handleMobileSidebarOpenChange}
          onSignOut={auth.authenticatedUser ? () => void auth.handleSignOut() : undefined}
        />

        <div className="flex flex-1 min-w-0 flex-col">
          <TopBar
            isDesktopShell={desktop.isDesktop}
            isMobile={overlay.viewport.isMobile}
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
            activePageTitle={activePage.title}
            activePageUpdatedAt={activePage.updatedAt}
            workspaceId={workspace.activeWorkspaceId}
            activePageId={activePage.id}
            canManageConnections={
              collab.permissionLevel === 'full_access' || collab.permissionLevel === 'can_edit'
            }
            onOpenConnectionsSettings={() => {
              overlay.setSettingsInitialTab('connections');
              overlay.setSettingsOpen(true);
            }}
            pageSettings={activePage.settings}
            isLocked={activePage.isLocked}
            docStats={pagesCtrl.activeDocStats}
            onChangeSettings={(patch) =>
              pagesCtrl.updatePageRecord(activePage.id, (p) => ({
                ...p,
                settings: { ...p.settings, ...patch },
              }))
            }
            onToggleLock={() =>
              pagesCtrl.updatePageRecord(activePage.id, (p) => ({ ...p, isLocked: !p.isLocked }))
            }
            onCopyLink={() => pagesCtrl.primaryEditorHandleRef.current?.copyLink()}
            onCopyPageContents={() => pagesCtrl.primaryEditorHandleRef.current?.copyPageContents()}
            onDuplicatePage={() => pagesCtrl.handleDuplicatePage(activePage.id)}
            onDuplicatePageToWorkspace={
              workspace.workspaces.length > 1
                ? () => pagesCtrl.handleDuplicatePageToOtherWorkspace(activePage.id)
                : undefined
            }
            securityPolicy={activePagePolicy}
            onOpenMoveModal={() => overlay.setMoveModalPageId(activePage.id)}
            onOpenHistory={() => overlay.setHistoryOpen(true)}
            onExportMarkdown={() => pagesCtrl.primaryEditorHandleRef.current?.exportMarkdown()}
            onExportHtml={() => pagesCtrl.primaryEditorHandleRef.current?.exportHtml()}
            onExportPdf={() => void pagesCtrl.handleExportSinglePdf()}
            pdfExportAvailable={workspace.meta?.capabilities.pdf_export ?? true}
            pdfExportUnavailableReason={workspace.meta?.capabilities.pdf_export_reason ?? null}
            onOpenBulkExport={() =>
              overlay.setBulkExportState({
                open: true,
                scope: 'page',
                rootBlockId: activePage.id,
                rootPageTitle: activePage.title,
              })
            }
            onOpenImport={() => {
              overlay.setSettingsInitialTab('import');
              overlay.setSettingsOpen(true);
            }}
            onDeleteToTrash={() => pagesCtrl.handleTrashPage(activePage.id)}
            resolvedTheme={resolvedTheme}
            onToggleTheme={toggleThemeQuick}
            splitView={overlay.splitView}
            onToggleSplitView={() => {
              if (!overlay.splitView && overlay.secondaryPageId === activePage.id) {
                const other = workspace.activePages.find((p) => p.id !== activePage.id);
                if (other) overlay.setSecondaryPageId(other.id);
              }
              overlay.setSplitView((v) => !v);
            }}
            localGraphOpen={overlay.localGraphOpen}
            onToggleLocalGraph={() => overlay.setLocalGraphOpen((v) => !v)}
            collaborators={pagesCtrl.pageRealtime.collaborators}
            onJumpToCollaborator={pagesCtrl.handleJumpToCollaborator}
            currentUser={currentUser}
            people={workspace.workspacePeople}
            permissionLevel={collab.permissionLevel}
            suggestingMode={collab.suggestingMode}
            onToggleSuggestingMode={() => collab.setSuggestingMode((v) => !v)}
            commentsOpen={overlay.commentsOpen}
            openCommentCount={collab.activePageOpenCommentsCount}
            onToggleComments={() => overlay.setCommentsOpen((v) => !v)}
            updatesOpen={overlay.updatesOpen}
            onToggleUpdates={() => overlay.setUpdatesOpen((v) => !v)}
            onOpenUnifiedHistoryUpdates={() => overlay.setHistoryOpen((v) => !v)}
            isTyping={pagesCtrl.isTyping}
            onPointerActivity={() => pagesCtrl.setIsTyping(false)}
            shareState={collab.activePageShareState}
            groups={workspace.workspaceGroups}
            onShareInvite={collab.handleShareInvite}
            onShareUpdateEntryLevel={collab.handleShareUpdateEntryLevel}
            onShareRemoveEntry={collab.handleShareRemoveEntry}
            onShareUpdateGeneralAccess={collab.handleShareUpdateGeneralAccess}
            onShareToggleRestrictAccess={collab.handleShareToggleRestrictAccess}
            publishState={workspace.publishedPages[activePage.id] ?? null}
            onPublishUpdate={(patch) => pagesCtrl.handlePublishUpdate(activePage.id, patch)}
            onUnpublish={() => pagesCtrl.handleUnpublishPage(activePage.id)}
            onOpenPublicSlug={overlay.handleOpenPublicSlug}
            isPageVerified={Boolean(workspace.verificationsByPage[activePage.id])}
            onOpenVerifyPage={() => overlay.setVerifyPopoverOpen(true)}
            localPageViews={workspace.localViewsByPage[activePage.id] ?? 1}
            localPageEdits={collab.activePageActivities.filter((a) => a.category === 'edit').length}
            analyticsOpen={overlay.analyticsPopoverOpen}
            onAnalyticsOpenChange={overlay.setAnalyticsPopoverOpen}
            offlineSyncState={pagesCtrl.pageRealtime.syncState}
            pendingOfflineEdits={pagesCtrl.pageRealtime.pendingLocalUpdates}
            pinnedOfflineCount={pagesCtrl.effectiveOfflinePageIds.size}
            isAvailableOffline={Boolean(pagesCtrl.activePageOfflinePin)}
            includeSubpagesOffline={Boolean(pagesCtrl.activePageOfflinePin?.includeSubpages)}
            activePageSubpageCount={pagesCtrl.activePageSubpageCount}
            onToggleAvailableOffline={() => pagesCtrl.handleToggleAvailableOffline(activePage.id)}
            onToggleIncludeSubpagesOffline={() =>
              pagesCtrl.handleToggleIncludeSubpagesOffline(activePage.id)
            }
            isLocalOnlyMode={
              workspace.adapterMode === 'local-offline' &&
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
            onToggleTheme={toggleThemeQuick}
            workspaceTeamspaces={workspaceTeamspaces}
            initialGraphStressPreset={initialGraphStressPreset}
            onOpenPageInBackgroundTab={
              desktop.isDesktop ? desktop.handleOpenPageInBackgroundTab : undefined
            }
          />
        </div>

        <AppShellModals
          auth={auth}
          workspace={workspace}
          pagesCtrl={pagesCtrl}
          collab={collab}
          overlay={overlay}
          desktop={desktop}
          prefs={prefs}
          updatePreferences={updatePreferences}
          resolvedTheme={resolvedTheme}
          isOffline={isOffline}
          onToggleTheme={toggleThemeQuick}
          workspaceTeamspaces={workspaceTeamspaces}
          activePagePolicy={activePagePolicy}
        />
      </div>
    </div>
  );
}
