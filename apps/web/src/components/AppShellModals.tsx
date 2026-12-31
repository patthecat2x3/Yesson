import { type EffectiveSecurityPolicy, type SearchQueryInput, isUuidV7 } from '@yesson/contracts';
import { useCallback, useMemo } from 'react';
import type { AuthSessionController } from '../hooks/useAuthSession';
import type { CollaborationController } from '../hooks/useCollaborationController';
import type { DesktopIntegration } from '../hooks/useDesktopIntegration';
import type { OverlayManager } from '../hooks/useOverlayManager';
import type { PagesController } from '../hooks/usePagesController';
import type { WorkspaceStore } from '../hooks/useWorkspaceStore';
import { resolveClientEffectiveSecurityPolicy } from '../lib/security';
import { getConfiguredServerOrigin } from '../lib/server-config';
import { canCommentWithLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { TeamspaceRecord, UserPreferences } from '../types/workspace';
import { AppUpdateBanner } from './AppUpdateBanner';
import { BulkExportModal } from './BulkExportModal';
import { CommentsSidebarPanel } from './CommentsPanel';
import { MobileBottomNav } from './MobileBottomNav';
import { PageEditorHost } from './PageEditorHost';
import { PeekOverlay } from './PeekOverlay';
import { PwaInstallBanner } from './PwaInstallBanner';
import { QuickCaptureModal } from './QuickCaptureModal';
import { QuickSearchModal } from './QuickSearchModal';
import { ServerPickerModal } from './ServerPickerModal';
import { SettingsModal } from './SettingsModal';
import { ShareMenu } from './ShareMenu';
import { TemplatesModal } from './ShellViews';
import { ShortcutsModal } from './ShortcutsModal';
import { UpdatesDrawer } from './UpdatesDrawer';

export interface AppShellModalsProps {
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
}

export function AppShellModals({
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
}: AppShellModalsProps) {
  const activePage = pagesCtrl.activePage;
  const peekPage = pagesCtrl.peekPage;

  const quickSearchPeople = useMemo<readonly WorkspacePerson[]>(() => {
    if (workspace.adapterMode !== 'server-api') {
      return workspace.workspacePeople;
    }
    const byId = new Map<string, WorkspacePerson>();
    for (const person of workspace.workspacePeople) {
      byId.set(person.id, person);
    }
    if (auth.authenticatedUser && isUuidV7(auth.authenticatedUser.id)) {
      byId.set(auth.authenticatedUser.id, {
        id: auth.authenticatedUser.id,
        name: auth.authenticatedUser.name || auth.authenticatedUser.email,
        handle: `@${auth.authenticatedUser.email.split('@')[0] ?? 'user'}`,
        avatar: '👤',
      });
    }
    const actorId = workspace.adapterRef.current.actorId;
    if (actorId && isUuidV7(actorId) && !byId.has(actorId)) {
      byId.set(actorId, {
        id: actorId,
        name: collab.currentUser.name || 'Workspace member',
        handle: collab.currentUser.handle || '@member',
        avatar: collab.currentUser.avatar || '👤',
      });
    }
    for (const p of workspace.activePages) {
      if (p.createdBy && isUuidV7(p.createdBy) && !byId.has(p.createdBy)) {
        byId.set(p.createdBy, {
          id: p.createdBy,
          name: `Member ${p.createdBy.slice(-6)}`,
          handle: `@member-${p.createdBy.slice(-6)}`,
          avatar: '👤',
        });
      }
    }
    return Array.from(byId.values());
  }, [
    workspace.adapterMode,
    workspace.workspacePeople,
    workspace.adapterRef,
    workspace.activePages,
    auth.authenticatedUser,
    collab.currentUser,
  ]);

  const handleServerSearch = useCallback(
    async (query: Omit<SearchQueryInput, 'workspace_id'>) => {
      if (workspace.adapterMode !== 'server-api' || isOffline) return null;
      return workspace.adapterRef.current.searchWorkspace(workspace.activeWorkspaceId, query);
    },
    [workspace.adapterMode, workspace.adapterRef, workspace.activeWorkspaceId, isOffline],
  );

  return (
    <>
      {peekPage && (overlay.peekMode === 'side' || overlay.peekMode === 'center') && (
        <PeekOverlay
          page={peekPage}
          mode={overlay.peekMode}
          width={prefs.peekWidth}
          layoutMode={overlay.peekAutoOverlay ? 'overlay' : 'docked'}
          isFavorite={Boolean(peekPage.settings.isFavorite)}
          onToggleFavorite={() => pagesCtrl.handleToggleFavorite(peekPage.id)}
          onCopyLink={() => {
            void navigator.clipboard?.writeText(window.location.href).catch(() => {});
            overlay.pushToast({ message: 'Link copied' });
          }}
          sharePopoverContent={
            collab.peekPageShareState ? (
              <ShareMenu
                embedded
                pageTitle={peekPage.title}
                shareState={collab.peekPageShareState}
                canShare={collab.permissionLevel === 'full_access'}
                people={workspace.workspacePeople}
                groups={workspace.workspaceGroups}
                onInvite={(payload) => collab.handleShareInviteForPage(peekPage.id, payload)}
                onUpdateEntryLevel={(st, sid, lvl) =>
                  collab.handleShareUpdateEntryLevelForPage(
                    peekPage.id,
                    collab.peekPageShareState!.entries,
                    st,
                    sid,
                    lvl,
                  )
                }
                onRemoveEntry={(st, sid) =>
                  collab.handleShareRemoveEntryForPage(
                    peekPage.id,
                    collab.peekPageShareState!.entries,
                    st,
                    sid,
                  )
                }
                onUpdateGeneralAccess={(m, lvl) =>
                  collab.handleShareUpdateGeneralAccessForPage(peekPage.id, m, lvl)
                }
                onToggleRestrictAccess={(restrict) =>
                  collab.handleShareToggleRestrictAccessForPage(peekPage.id, restrict)
                }
                onCopyLink={() => {
                  void navigator.clipboard?.writeText(window.location.href).catch(() => {});
                  overlay.pushToast({ message: 'Link copied' });
                }}
                securityPolicy={resolveClientEffectiveSecurityPolicy(
                  workspace.activeWorkspaceSecurityPolicy,
                  peekPage.teamspaceId ?? null,
                  peekPage.teamspaceId
                    ? workspace.teamspaces.find((t) => t.id === peekPage.teamspaceId)
                        ?.securityPolicy
                    : undefined,
                )}
                publishState={workspace.publishedPages[peekPage.id] ?? null}
                onPublishUpdate={(patch) => pagesCtrl.handlePublishUpdate(peekPage.id, patch)}
                onUnpublish={() => pagesCtrl.handleUnpublishPage(peekPage.id)}
                onOpenPublicSlug={overlay.handleOpenPublicSlug}
              />
            ) : undefined
          }
          onToggleLock={() =>
            pagesCtrl.updatePageRecord(peekPage.id, (p) => ({ ...p, isLocked: !p.isLocked }))
          }
          onDuplicatePage={() => pagesCtrl.handleDuplicatePage(peekPage.id)}
          onDeletePage={() => pagesCtrl.handleTrashPage(peekPage.id)}
          onResizeWidth={(w) => updatePreferences({ peekWidth: w })}
          onChangeMode={pagesCtrl.handleChangePeekMode}
          onClose={() => overlay.nav.navigate({ peekPageId: null, peekMode: 'full' })}
          scrollContainerRef={pagesCtrl.peekScrollRef}
        >
          <PageEditorHost
            workspace={workspace}
            pagesCtrl={pagesCtrl}
            collab={collab}
            overlay={overlay}
            prefs={prefs}
            resolvedTheme={resolvedTheme}
            isOffline={isOffline}
            onToggleTheme={onToggleTheme}
            page={peekPage}
            role="peek"
          />
        </PeekOverlay>
      )}

      {overlay.commentsOpen && (
        <CommentsSidebarPanel
          threads={collab.activePageComments}
          activeThreadId={collab.activeCommentThreadId}
          pendingDraft={collab.pendingCommentTarget?.draft ?? null}
          currentUserId={collab.currentUser.id}
          canComment={canCommentWithLevel(collab.permissionLevel)}
          people={workspace.workspacePeople}
          workspaceId={workspace.activeWorkspaceId}
          apiBaseUrl={getConfiguredServerOrigin() ?? ''}
          enterAddsNewline={prefs.enterAddsNewline}
          layoutMode={overlay.commentsAutoOverlay ? 'overlay' : 'docked'}
          onClose={() => {
            overlay.setCommentsOpen(false);
            collab.setPendingCommentTarget(null);
            collab.pendingInlineMarkApplierRef.current = null;
          }}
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

      {overlay.updatesOpen && (
        <UpdatesDrawer
          pageTitle={activePage.title}
          isFollowing={collab.isFollowingActivePage}
          layoutMode={overlay.updatesAutoOverlay ? 'overlay' : 'docked'}
          onToggleFollow={() =>
            collab.setFollowedPageIds((prev) => ({
              ...prev,
              [activePage.id]: !prev[activePage.id],
            }))
          }
          activities={collab.activePageActivities}
          onSwitchToHistory={() => overlay.setHistoryOpen(true)}
          onClose={() => overlay.setUpdatesOpen(false)}
        />
      )}

      {overlay.settingsOpen && (
        <SettingsModal
          open={true}
          onClose={() => overlay.setSettingsOpen(false)}
          initialTab={overlay.settingsInitialTab}
          prefs={prefs}
          onUpdatePrefs={updatePreferences}
          activeWorkspace={workspace.activeWorkspace}
          teamspaces={workspaceTeamspaces}
          onRenameWorkspace={workspace.handleRenameWorkspace}
          health={workspace.health}
          meta={workspace.meta}
          statusError={workspace.statusError}
          statusLoading={workspace.statusLoading}
          onRefreshStatus={() => void workspace.loadStatus()}
          currentUser={collab.currentUser}
          people={workspace.workspacePeople}
          permissionLevel={collab.permissionLevel}
          onChangeActorAndPermission={collab.handleChangeActorAndPermission}
          workspaceSecurityPolicy={workspace.activeWorkspaceSecurityPolicy}
          onWorkspaceSecurityPolicyChange={(pol) =>
            workspace.setSecurityPoliciesByWorkspace((prev) => ({
              ...prev,
              [workspace.activeWorkspaceId]: pol,
            }))
          }
          onUpdateTeamspaceSecurityPolicy={workspace.handleUpdateTeamspaceSecurityPolicy}
          onUpdateTeamspaceGovernance={workspace.handleUpdateTeamspace}
          localPageCount={workspace.activePages.length}
          localVerifiedCount={
            Object.values(workspace.verificationsByPage).filter((v) => v.status === 'verified')
              .length
          }
          publishedPages={Object.values(workspace.publishedPages)}
          onOpenPublicSlug={overlay.handleOpenPublicSlug}
          onUnpublishPage={pagesCtrl.handleUnpublishPage}
          onOpenWorkspaceExport={() => {
            overlay.setSettingsOpen(false);
            overlay.setBulkExportState({ open: true, scope: 'workspace', rootBlockId: null });
          }}
          desktopConfig={desktop.isDesktop ? desktop.desktopConfig : undefined}
          onOpenServerPicker={
            desktop.isDesktop ? () => desktop.setServerPickerOpen(true) : undefined
          }
          onSaveDesktopConfig={desktop.isDesktop ? desktop.handleApplyDesktopConfig : undefined}
          onUpdateDesktopShortcuts={
            desktop.isDesktop ? desktop.handleUpdateDesktopShortcuts : undefined
          }
          appPlatformInfo={desktop.platformInfo}
          appUpdateInfo={desktop.updateInfo}
          appUpdateChecking={desktop.updateChecking}
          appUpdateInstalling={desktop.updateInstalling}
          appUpdateProgress={desktop.updateProgress}
          appUpdateError={desktop.updateError}
          isLocalOnlyUpdatesSuppressed={desktop.isLocalOnlyUpdatesSuppressed}
          autoCheckUpdates={desktop.desktopConfig.autoCheckUpdates}
          onToggleAutoCheckUpdates={
            desktop.isNativeApp ? desktop.handleToggleAutoCheckUpdates : undefined
          }
          onCheckForUpdates={
            desktop.isNativeApp ? () => desktop.handleCheckForUpdates() : undefined
          }
          onInstallDesktopUpdate={
            desktop.isDesktop ? desktop.handleInstallDesktopUpdate : undefined
          }
          onDownloadUpdateApk={desktop.isNativeApp ? desktop.handleDownloadUpdateApk : undefined}
          authenticatedUser={auth.authenticatedUser}
          serverOnline={auth.serverOnline}
          isLocalOnlyMode={
            workspace.adapterMode === 'local-offline' &&
            (auth.localOnlyOptIn || desktop.isNativeApp || Boolean(import.meta.env.PROD))
          }
          onConnectServer={auth.openStartupModePicker}
          onSessionRevoked={() => {
            overlay.setSettingsOpen(false);
            auth.handleSessionInvalidated();
          }}
          onRequestSignIn={() => {
            overlay.setSettingsOpen(false);
            auth.openSignInPrompt();
          }}
        />
      )}

      {overlay.bulkExportState.open && (
        <BulkExportModal
          open={true}
          onClose={() => overlay.setBulkExportState((prev) => ({ ...prev, open: false }))}
          workspaceId={workspace.activeWorkspaceId}
          workspaceName={workspace.activeWorkspace.name}
          scope={overlay.bulkExportState.scope}
          rootBlockId={overlay.bulkExportState.rootBlockId}
          {...(overlay.bulkExportState.rootPageTitle
            ? { rootPageTitle: overlay.bulkExportState.rootPageTitle }
            : {})}
          pageCount={workspace.activePages.length}
          actorId={collab.currentUser.id}
          exportDisabled={Boolean(activePagePolicy.disable_export)}
          pdfExportAvailable={workspace.meta?.capabilities.pdf_export ?? true}
          pdfExportUnavailableReason={workspace.meta?.capabilities.pdf_export_reason ?? null}
          onJobCompleted={(job) => {
            overlay.pushToast({
              message: `Export ready (${job.archive_filename ?? 'archive.zip'})`,
            });
          }}
        />
      )}

      {overlay.searchOpen && (
        <QuickSearchModal
          open={true}
          initialQuery={overlay.searchInitialQuery}
          onClose={() => {
            overlay.setSearchOpen(false);
            overlay.setSearchInitialQuery(undefined);
          }}
          pages={workspace.activePages}
          teamspaces={workspaceTeamspaces}
          people={quickSearchPeople}
          recentVisits={collab.recentVisits}
          getPagePlainText={pagesCtrl.getPagePlainText}
          onSelectPage={pagesCtrl.handleJumpToPageAndBlock}
          onOpenPeek={overlay.handleOpenPageInPeek}
          onOpenDatabaseRow={pagesCtrl.handleOpenDatabaseRowPage}
          {...(workspace.adapterMode === 'server-api' && !isOffline
            ? { onServerSearch: handleServerSearch }
            : {})}
          onCreatePage={() => pagesCtrl.handleCreatePage(null)}
          onToggleTheme={onToggleTheme}
          onOpenSettings={() => {
            overlay.setSettingsInitialTab('preferences');
            overlay.setSettingsOpen(true);
          }}
          onOpenTrash={() => overlay.setTrashOpen(true)}
        />
      )}

      {overlay.templatesOpen && (
        <TemplatesModal
          open={true}
          onClose={() => overlay.setTemplatesOpen(false)}
          onInstallTemplate={pagesCtrl.handleInstallSystemTemplate}
        />
      )}

      {overlay.shortcutsOpen && (
        <ShortcutsModal open={true} onClose={() => overlay.setShortcutsOpen(false)} />
      )}

      {overlay.viewport.isMobile && !overlay.viewport.isKeyboardOpen && (
        <MobileBottomNav
          activeView={overlay.activeView}
          inboxUnreadCount={collab.inboxUnreadCount}
          onSelectHome={() => {
            overlay.setMobileSidebarOpen(false);
            overlay.nav.navigate({ view: 'home' });
          }}
          onOpenSearch={() => {
            overlay.setMobileSidebarOpen(false);
            overlay.setSearchOpen(true);
          }}
          onSelectInbox={() => {
            overlay.setMobileSidebarOpen(false);
            overlay.nav.navigate({ view: 'inbox' });
          }}
          onCreatePage={() => {
            overlay.setMobileSidebarOpen(false);
            pagesCtrl.handleCreatePage(null, { section: 'private' });
          }}
        />
      )}

      {desktop.showUpdateBanner && (
        <AppUpdateBanner
          platform={desktop.platformInfo.platform}
          canAutoUpdate={desktop.platformInfo.canAutoUpdate}
          updateInfo={desktop.updateInfo}
          progress={desktop.updateProgress}
          installing={desktop.updateInstalling}
          error={desktop.updateError}
          isMobile={overlay.viewport.isMobile}
          onInstallDesktopUpdate={() => void desktop.handleInstallDesktopUpdate()}
          onDownloadApk={desktop.handleDownloadUpdateApk}
          onDismiss={desktop.handleDismissUpdateBanner}
        />
      )}

      {overlay.pwaInstall.shouldShowBanner && !desktop.showUpdateBanner && (
        <PwaInstallBanner
          canPromptInstall={overlay.pwaInstall.canPromptInstall}
          isIosInstallHint={overlay.pwaInstall.isIosInstallHint}
          isMobile={overlay.viewport.isMobile}
          onInstall={() => {
            void overlay.pwaInstall.promptInstall().then((outcome) => {
              if (outcome === 'accepted') {
                overlay.pushToast({ message: 'Yesson installed for offline app access' });
              }
            });
          }}
          onDismiss={overlay.pwaInstall.dismissBanner}
        />
      )}

      {desktop.isNativeApp && (
        <ServerPickerModal
          open={desktop.serverPickerOpen}
          isFirstLaunch={!desktop.desktopConfig.onboardingCompleted}
          config={desktop.desktopConfig}
          onClose={() => desktop.setServerPickerOpen(false)}
          onApplyServer={desktop.handleApplyDesktopConfig}
          onOpenHostingPortal={overlay.handleOpenHostingPortal}
        />
      )}

      {desktop.isDesktop && (
        <QuickCaptureModal
          open={desktop.quickCaptureOpen}
          initialTitle={desktop.quickCaptureDraft.title}
          initialBody={desktop.quickCaptureDraft.body}
          pages={workspace.activePages}
          onClose={() => desktop.setQuickCaptureOpen(false)}
          onCapture={desktop.handleQuickCaptureSubmit}
        />
      )}
    </>
  );
}
