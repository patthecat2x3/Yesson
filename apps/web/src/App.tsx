import { Button } from '@yesson/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AppShellModals } from './components/AppShellModals';
import { AuthGateView, FirstRunBootstrapView } from './components/auth';
import { DesktopWorkspaceShell } from './components/DesktopWorkspaceShell';
import { HostingPortalView } from './components/hosting';
import { PublicPageView } from './components/PublicPageView';
import { StandaloneFormView } from './components/StandaloneFormView';
import { StartupModePicker } from './components/StartupModePicker';
import { useAuthSession } from './hooks/useAuthSession';
import { useCollaborationController } from './hooks/useCollaborationController';
import { useNotificationPreferencesSync } from './hooks/useNotificationPreferencesSync';
import { useCustomEmojiSync } from './lib/custom-emoji';
import { useTranslationConfigSync } from './lib/translation';
import { useDesktopIntegration } from './hooks/useDesktopIntegration';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { useGuestInviteAcceptance } from './hooks/useGuestInviteAcceptance';
import { useGlobalShortcuts, useOverlayManager } from './hooks/useOverlayManager';
import { usePagesController } from './hooks/usePagesController';
import { useUserPreferences } from './hooks/useUserPreferences';
import { computeInitialWorkspaceBootstrap, useWorkspaceStore } from './hooks/useWorkspaceStore';
import { useI18n } from './lib/i18n/I18nProvider';
import { recordLocalPageView } from './lib/local-analytics';
import { readLocalUserProfile, subscribeLocalUserProfile } from './lib/local-profile';
import { resolveClientEffectiveSecurityPolicy } from './lib/security';
import { writeLastVisitedPageId } from './lib/start-page';
import { writeStoredActiveWorkspaceId } from './lib/workspace-adapter';
import type { WorkspacePerson } from './types/inbox';

export function App() {
  const { t } = useI18n();
  const networkStatus = useNetworkStatus();
  const isOffline = !networkStatus.isOnline;
  const { prefs, resolvedTheme, updatePreferences, toggleThemeQuick, toggleSidebarCollapsed } =
    useUserPreferences();

  const initialBootstrap = useMemo(() => computeInitialWorkspaceBootstrap(), []);
  const initialGraphStressPreset = useMemo<'10k' | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('bench') === '10k' ? '10k' : null;
  }, []);

  const [currentUser, setCurrentUser] = useState<WorkspacePerson>(() => readLocalUserProfile());
  const reloadWorkspaceRef = useRef<(() => Promise<void>) | null>(null);

  const auth = useAuthSession({
    onAuthenticatedUser: (person) => setCurrentUser(person),
    onAuthUnlocked: () => {
      void reloadWorkspaceRef.current?.();
    },
  });

  // Keep Local-Only user display name/avatar synced with profile changes in Settings
  useEffect(() => {
    if (auth.authenticatedUser) return;
    return subscribeLocalUserProfile((profile) => setCurrentUser(profile));
  }, [auth.authenticatedUser]);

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
    location: overlay.nav.current,
    currentUserId: currentUser.id,
    currentUserName: currentUser.name,
    onNavigate: overlay.nav.navigate,
    pushToast: overlay.pushToast,
    onAuthUnauthorized: auth.handleSessionInvalidated,
  });
  reloadWorkspaceRef.current = workspace.reloadWorkspaceAdapter;

  useGuestInviteAcceptance({
    gate: auth.gate,
    onSignInRequired: auth.openSignInPrompt,
    onAccepted: async (invite) => {
      writeStoredActiveWorkspaceId(invite.workspace_id);
      await workspace.reloadWorkspaceAdapter();
      overlay.nav.navigate({ view: 'page', pageId: invite.block_id });
      overlay.pushToast({ message: t('people.inviteAccepted') });
    },
    onFailed: (message) => overlay.pushToast({ message }),
  });

  // Record daily local analytics views for Local-Only mode (opt-in viewer history respected)
  useEffect(() => {
    if (workspace.adapterMode !== 'local-offline') return;
    if (overlay.activeView !== 'page' || !overlay.activePageId) return;
    recordLocalPageView(workspace.activeWorkspaceId, overlay.activePageId, {
      id: currentUser.id,
      name: currentUser.name,
      avatar: currentUser.avatar,
    });
  }, [
    workspace.adapterMode,
    workspace.activeWorkspaceId,
    overlay.activeView,
    overlay.activePageId,
    currentUser.id,
    currentUser.name,
    currentUser.avatar,
  ]);

  // Remember the open page for the "Last visited page" start option. Pages that only share the
  // address bar with the app (public pages, forms, hosting) do not count as visits.
  const isWorkspaceVisible =
    auth.canHydrateWorkspace &&
    !overlay.hostingPortalOpen &&
    !overlay.publicRouteSlug &&
    !overlay.standaloneFormSlug;
  const visitedPageId =
    isWorkspaceVisible &&
    overlay.activeView === 'page' &&
    workspace.activePages.some((p) => p.id === overlay.activePageId)
      ? overlay.activePageId
      : null;
  useEffect(() => {
    if (visitedPageId) writeLastVisitedPageId(visitedPageId);
  }, [visitedPageId]);

  const resolvedActivePage =
    workspace.activePages.find((p) => p.id === overlay.activePageId) ?? workspace.activePages[0]!;
  const resolvedPeekPage =
    overlay.peekPageId && (overlay.peekMode === 'side' || overlay.peekMode === 'center')
      ? (workspace.activePages.find((p) => p.id === overlay.peekPageId) ?? null)
      : null;

  // A server without sign-in has no person to store these for, so they stay on this device.
  const serverSync =
    workspace.adapterMode === 'server-api' &&
    auth.authenticatedUser !== null &&
    auth.authenticatedUser.id === currentUser.id;

  const notificationPreferences = useNotificationPreferencesSync({
    serverSync,
    workspaceId: workspace.activeWorkspaceId,
    prefs,
    updatePreferences,
    pushToast: overlay.pushToast,
  });
  useCustomEmojiSync(workspace.activeWorkspaceId, serverSync);
  useTranslationConfigSync(workspace.activeWorkspaceId, serverSync);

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
    people: workspace.workspacePeople,
    groups: workspace.workspaceGroups,
    serverSync,
    pushToast: overlay.pushToast,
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
    navCurrent: overlay.nav.current,
    onNavigate: overlay.nav.navigate,
    getYDocForPage: pagesCtrl.getYDocForPage,
    onCreatePage: pagesCtrl.handleCreatePage,
    onJumpToPageAndBlock: pagesCtrl.handleJumpToPageAndBlock,
    setJumpBlockNonce: pagesCtrl.setJumpBlockNonce,
    setSearchOpen: overlay.setSearchOpen,
    setSearchInitialQuery: overlay.setSearchInitialQuery,
    workspaceNotifications: collab.workspaceNotifications,
    desktopNotificationsEnabled: notificationPreferences.serverPrefs?.desktop_enabled,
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

  // Until the workspace has loaded, the store holds placeholders; pages made in it would be lost.
  const isWorkspaceLoaded = auth.canHydrateWorkspace && workspace.serverHydrated;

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
    onCreatePage: (parentId, options) => {
      if (isWorkspaceLoaded) pagesCtrl.handleCreatePage(parentId, options);
    },
    onDuplicatePage: (pageId) => {
      if (isWorkspaceLoaded) pagesCtrl.handleDuplicatePage(pageId);
    },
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

  const renderLoadingScreen = (testId: string, content: ReactNode) => (
    <div
      data-testid={testId}
      data-theme={resolvedTheme}
      className="flex h-screen w-screen flex-col items-center justify-center gap-4 px-6 text-center text-xs"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text-muted)',
      }}
    >
      {content}
    </div>
  );

  if (auth.gate === 'checking') {
    return renderLoadingScreen('auth-session-checking', t('common.loadingWorkspace'));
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

  if (!isWorkspaceLoaded) {
    if (!workspace.workspaceLoadFailed) {
      return renderLoadingScreen('workspace-loading', t('common.loadingWorkspace'));
    }
    return renderLoadingScreen(
      'workspace-load-failed',
      <>
        <p role="alert">{t('common.workspaceLoadFailed')}</p>
        <div className="flex gap-2">
          <Button
            variant="primary"
            data-testid="workspace-load-retry-btn"
            onClick={() => void workspace.reloadWorkspaceAdapter()}
          >
            {t('common.tryAgain')}
          </Button>
          <Button
            variant="secondary"
            data-testid="workspace-load-switch-server-btn"
            onClick={auth.openStartupModePicker}
          >
            {t('startup.switchServer')}
          </Button>
        </div>
      </>,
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
        {t('nav.skipToMainContent')}
      </a>

      <DesktopWorkspaceShell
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
        initialGraphStressPreset={initialGraphStressPreset}
      />

      <AppShellModals
        auth={auth}
        workspace={workspace}
        pagesCtrl={pagesCtrl}
        collab={collab}
        overlay={overlay}
        desktop={desktop}
        prefs={prefs}
        updatePreferences={updatePreferences}
        notificationPreferences={notificationPreferences}
        resolvedTheme={resolvedTheme}
        isOffline={isOffline}
        onToggleTheme={toggleThemeQuick}
        workspaceTeamspaces={workspaceTeamspaces}
        activePagePolicy={activePagePolicy}
      />
    </div>
  );
}
