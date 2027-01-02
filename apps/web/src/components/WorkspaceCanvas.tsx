import { useI18n } from '../lib/i18n/I18nProvider';
import type { CollaborationController } from '../hooks/useCollaborationController';
import type { OverlayManager } from '../hooks/useOverlayManager';
import type { PagesController } from '../hooks/usePagesController';
import type { WorkspaceStore } from '../hooks/useWorkspaceStore';
import type { TeamspaceRecord, UserPreferences } from '../types/workspace';
import { GraphView } from './GraphView';
import { HomeView } from './HomeView';
import { InboxView } from './InboxView';
import { NewTabView } from './NewTabView';
import { PageEditorHost } from './PageEditorHost';

export interface WorkspaceCanvasProps {
  workspace: WorkspaceStore;
  pagesCtrl: PagesController;
  collab: CollaborationController;
  overlay: OverlayManager;
  prefs: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  resolvedTheme: 'light' | 'dark';
  isOffline: boolean;
  onToggleTheme: () => void;
  workspaceTeamspaces: readonly TeamspaceRecord[];
  initialGraphStressPreset: '10k' | null;
  onOpenPageInBackgroundTab?: ((pageId: string) => void) | undefined;
}

export function WorkspaceCanvas({
  workspace,
  pagesCtrl,
  collab,
  overlay,
  prefs,
  updatePreferences,
  resolvedTheme,
  isOffline,
  onToggleTheme,
  workspaceTeamspaces,
  initialGraphStressPreset,
  onOpenPageInBackgroundTab,
}: WorkspaceCanvasProps) {
  const { t } = useI18n();
  const activePage = pagesCtrl.activePage;
  const editorHostShared = {
    workspace,
    pagesCtrl,
    collab,
    overlay,
    prefs,
    resolvedTheme,
    isOffline,
    onToggleTheme,
  };

  return (
    <div
      id="yesson-main-content"
      ref={pagesCtrl.mainScrollRef}
      data-testid="main-scroll-container"
      className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden ${
        overlay.viewport.isMobile ? 'pb-[calc(64px+env(safe-area-inset-bottom,0px))]' : ''
      }`}
    >
      {overlay.activeView === 'new_tab' ? (
        <NewTabView
          pages={workspace.activePages}
          teamspaces={workspaceTeamspaces}
          getPagePlainText={pagesCtrl.getPagePlainText}
          onSelectPage={(pageId) => overlay.nav.navigate({ view: 'page', pageId })}
          onOpenPageInNewTab={onOpenPageInBackgroundTab}
          onCreatePage={(title) => {
            const createdId = pagesCtrl.handleCreatePage(null);
            if (title && createdId) {
              pagesCtrl.handleRenamePage(createdId, title);
            }
          }}
          onOpenTemplates={() => overlay.setTemplatesOpen(true)}
          onCopyPageLink={(pageId) => {
            const url = `${window.location.origin}${window.location.pathname}?p=${encodeURIComponent(pageId)}`;
            void navigator.clipboard?.writeText(url).catch(() => {});
            overlay.pushToast({ message: t('common.linkCopiedToClipboard') });
          }}
        />
      ) : overlay.activeView === 'home' ? (
        <HomeView
          pages={workspace.activePages}
          recentVisits={collab.recentVisits}
          reminders={collab.workspaceReminders}
          currentUserId={collab.currentUser.id}
          currentUserName={collab.currentUser.name}
          homeWidgets={prefs.homeWidgets}
          onUpdateHomeWidgets={(patch) =>
            updatePreferences({ homeWidgets: { ...prefs.homeWidgets, ...patch } })
          }
          onSelectPage={pagesCtrl.handleJumpToPageAndBlock}
          onOpenPeek={overlay.handleOpenPageInPeek}
          onCreatePage={() => pagesCtrl.handleCreatePage(null)}
          onOpenSearch={() => overlay.setSearchOpen(true)}
          onOpenTemplates={() => overlay.setTemplatesOpen(true)}
          onOpenDatabaseRow={pagesCtrl.handleOpenDatabaseRowPage}
          onDismissReminder={(remId) =>
            collab.setReminders((prev) =>
              prev.map((r) => (r.id === remId ? { ...r, status: 'dismissed' } : r)),
            )
          }
        />
      ) : overlay.activeView === 'inbox' ? (
        <InboxView
          notifications={collab.workspaceNotifications}
          pages={workspace.activePages}
          getPagePlainText={pagesCtrl.getPagePlainText}
          onToggleRead={(id, isRead) =>
            collab.setNotifications((p) => p.map((n) => (n.id === id ? { ...n, isRead } : n)))
          }
          onToggleArchive={(id, isArchived) =>
            collab.setNotifications((p) => p.map((n) => (n.id === id ? { ...n, isArchived } : n)))
          }
          onMarkAllRead={() =>
            collab.setNotifications((p) =>
              p.map((n) =>
                n.workspaceId === workspace.activeWorkspaceId && !n.isArchived
                  ? { ...n, isRead: true }
                  : n,
              ),
            )
          }
          onArchiveAll={() =>
            collab.setNotifications((p) =>
              p.map((n) =>
                n.workspaceId === workspace.activeWorkspaceId && !n.isArchived
                  ? { ...n, isArchived: true }
                  : n,
              ),
            )
          }
          onJumpToBlock={pagesCtrl.handleJumpToPageAndBlock}
          onOpenPeek={overlay.handleOpenPageInPeek}
        />
      ) : overlay.activeView === 'graph' ? (
        <main aria-label={t('graph.knowledgeGraph')} className="h-full w-full">
          <GraphView
            mode="global"
            pages={workspace.activePages}
            links={pagesCtrl.workspaceLinkIndex.links}
            snippetsByPage={pagesCtrl.workspaceLinkIndex.snippetsByPage}
            teamspaces={workspaceTeamspaces}
            theme={resolvedTheme}
            onOpenPage={(id) => overlay.nav.navigate({ view: 'page', pageId: id })}
            onOpenPagePeek={(id) => overlay.handleOpenPageInPeek(id, 'side')}
            initialStressPreset={initialGraphStressPreset}
          />
        </main>
      ) : overlay.splitView ? (
        <main
          aria-label={t('common.splitPageEditor')}
          ref={overlay.splitContainerRef}
          data-testid="split-view-container"
          className={`flex h-full min-h-0 w-full overflow-hidden ${
            overlay.viewport.isMobile ? 'flex-col' : 'flex-row'
          }`}
        >
          <div
            data-testid="split-pane-primary"
            className="min-w-0 min-h-0 overflow-y-auto overflow-x-hidden"
            style={
              overlay.viewport.isMobile
                ? { height: '50%', width: '100%' }
                : { height: '100%', width: `${overlay.splitRatio}%` }
            }
          >
            <PageEditorHost {...editorHostShared} page={activePage} role="primary" />
          </div>
          {!overlay.viewport.isMobile && (
            <div
              data-testid="split-view-resize-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('common.resizeSplitView')}
              onPointerDown={overlay.handleStartSplitResize}
              className={`relative w-1 shrink-0 cursor-col-resize transition-colors ${
                overlay.splitResizing ? 'bg-[#1868b7]/70' : 'hover:bg-[#1868b7]/40'
              }`}
              style={{
                backgroundColor: overlay.splitResizing ? undefined : 'var(--yesson-border)',
              }}
            />
          )}
          <div
            data-testid="split-pane-secondary"
            className={`min-w-0 min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
              overlay.viewport.isMobile ? 'border-t' : 'h-full'
            }`}
            style={overlay.viewport.isMobile ? { borderColor: 'var(--yesson-border)' } : undefined}
          >
            <PageEditorHost {...editorHostShared} page={pagesCtrl.secondaryPage} role="secondary" />
          </div>
        </main>
      ) : (
        <main aria-label={t('editor.pageEditor')}>
          <PageEditorHost {...editorHostShared} page={activePage} role="primary" />
        </main>
      )}
    </div>
  );
}
