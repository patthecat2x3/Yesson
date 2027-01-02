import { Tooltip } from '@yesson/ui';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  FileText,
  Home,
  Inbox,
  Minus,
  Network,
  PanelLeft,
  Plus,
  Search,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesktopTab } from '../hooks/useDesktopTabs';
import {
  desktopWindowClose,
  desktopWindowIsMaximized,
  desktopWindowMinimize,
  desktopWindowToggleMaximize,
  listenDesktopWindowResized,
} from '../lib/desktop-bridge';
import { useI18n } from '../lib/i18n/I18nProvider';
import { formatServerDisplayLabel } from '../lib/server-config';

export interface DesktopTabBarProps {
  tabs: readonly DesktopTab[];
  activeTabId: string;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onReorderTab: (fromIndex: number, toIndex: number) => void;
  serverOrigin: string | null;
  serverConnected: boolean;
  onOpenServerPicker: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenInbox?: () => void;
  inboxUnreadCount?: number;
  onQuickCreatePage?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
}

interface PointerDragState {
  tabId: string;
  fromIndex: number;
  currentTargetIndex: number;
  startX: number;
  deltaX: number;
  tabWidth: number;
  active: boolean;
}

const DRAG_THRESHOLD_PX = 5;

function TabLeadingIcon({ tab }: { tab: DesktopTab }) {
  if (tab.location.view === 'new_tab') {
    return <Search size={12.5} className="shrink-0 opacity-65" />;
  }
  if (tab.location.view === 'home') {
    return <Home size={12.5} className="shrink-0 opacity-70" />;
  }
  if (tab.location.view === 'inbox') {
    return <Inbox size={12.5} className="shrink-0 opacity-70" />;
  }
  if (tab.location.view === 'graph') {
    return <Network size={12.5} className="shrink-0 opacity-70" />;
  }
  if (tab.icon && tab.icon.trim().length > 0) {
    return <span className="shrink-0 text-[13px] leading-none">{tab.icon}</span>;
  }
  return <FileText size={12.5} className="shrink-0 opacity-65" />;
}

export function DesktopTabBar({
  tabs,
  activeTabId,
  onActivateTab,
  onCloseTab,
  onNewTab,
  onReorderTab,
  serverOrigin,
  serverConnected,
  onOpenServerPicker,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenInbox,
  inboxUnreadCount = 0,
  onQuickCreatePage,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
}: DesktopTabBarProps) {
  const { t, tSource } = useI18n();
  const [dragState, setDragState] = useState<PointerDragState | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragStateRef = useRef<PointerDragState | null>(null);
  const suppressNextClickRef = useRef(false);

  dragStateRef.current = dragState;

  useEffect(() => {
    let mounted = true;
    void desktopWindowIsMaximized().then((max) => {
      if (mounted) setIsMaximized(max);
    });
    let unlisten: (() => void) | null = null;
    void listenDesktopWindowResized((max) => {
      if (mounted) setIsMaximized(max);
    }).then((fn) => {
      if (mounted) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  const handleTabPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, tab: DesktopTab, idx: number) => {
      // Only initiate drag on primary button and never on the close button
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-tab-close="true"]')) return;

      const el = tabRefs.current.get(tab.id);
      const rect = el?.getBoundingClientRect();
      const tabWidth = rect?.width ?? 160;

      const initial: PointerDragState = {
        tabId: tab.id,
        fromIndex: idx,
        currentTargetIndex: idx,
        startX: e.clientX,
        deltaX: 0,
        tabWidth,
        active: false,
      };
      dragStateRef.current = initial;

      const onPointerMove = (moveEv: PointerEvent) => {
        const cur = dragStateRef.current;
        if (!cur) return;
        const deltaX = moveEv.clientX - cur.startX;
        const isActive = cur.active || Math.abs(deltaX) >= DRAG_THRESHOLD_PX;
        if (!isActive) return;

        // Compute target index based on dragged center vs sibling tab centers
        const shiftSlots = Math.round(deltaX / Math.max(88, cur.tabWidth));
        const nextTarget = Math.max(0, Math.min(tabs.length - 1, cur.fromIndex + shiftSlots));
        const nextState: PointerDragState = {
          ...cur,
          deltaX,
          active: true,
          currentTargetIndex: nextTarget,
        };
        dragStateRef.current = nextState;
        setDragState(nextState);
      };

      const finishDrag = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        const final = dragStateRef.current;
        dragStateRef.current = null;
        setDragState(null);
        if (final?.active) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 0);
          if (final.fromIndex !== final.currentTargetIndex) {
            onReorderTab(final.fromIndex, final.currentTargetIndex);
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
    },
    [onReorderTab, tabs.length],
  );

  // Page titles are user content; only the built-in views have app-written titles.
  const tabTitle = (tab: DesktopTab) =>
    tab.location.view === 'page' ? tab.title : tSource(tab.title);

  const serverLabel = serverOrigin ? formatServerDisplayLabel(serverOrigin) : t('common.local');
  const serverTooltip = serverOrigin
    ? t('desktop.valueServerOriginClickToSwitch', {
        value: serverConnected ? t('connections.connected') : t('desktop.reconnecting'),
        serverOrigin,
      })
    : t('desktop.localOnlyModeClickToConnect');

  return (
    <div
      data-testid="desktop-tab-bar"
      className="flex h-[38px] shrink-0 items-center select-none overflow-hidden border-b pl-2"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-border-subtle)',
        color: 'var(--yesson-text)',
      }}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, [role="tab"]')) return;
        void desktopWindowToggleMaximize().then(setIsMaximized);
      }}
    >
      {/* Left Desktop Utility Cluster: folds into tab bar only when Left Sidebar is collapsed */}
      <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
        {sidebarCollapsed && (
          <>
            <span
              aria-hidden="true"
              data-tauri-drag-region
              className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[11px] font-bold tracking-tight"
              style={{
                backgroundColor: 'var(--yesson-bg-active)',
                color: 'var(--yesson-text)',
              }}
            >
              Y
            </span>

            {onToggleSidebar && (
              <Tooltip content={t('topbar.openSidebar')} shortcut="Ctrl+\" asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-sidebar-toggle"
                  aria-label={t('topbar.openSidebar')}
                  onClick={onToggleSidebar}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <PanelLeft size={14.5} />
                </button>
              </Tooltip>
            )}

            {onOpenInbox && (
              <Tooltip content={t('common.inbox')} asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-inbox-btn"
                  aria-label={t('nav.openInbox')}
                  onClick={onOpenInbox}
                  className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <Inbox size={14.5} />
                  {inboxUnreadCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--yesson-accent-bg)' }}
                    />
                  )}
                </button>
              </Tooltip>
            )}

            {onQuickCreatePage && (
              <Tooltip content={t('common.newPage')} shortcut="Ctrl+N" asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-new-page-btn"
                  aria-label={t('nav.createNewPage')}
                  onClick={onQuickCreatePage}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <SquarePen size={14} />
                </button>
              </Tooltip>
            )}
          </>
        )}

        {onGoBack && onGoForward && (
          <div className="ml-0.5 flex items-center gap-0.5">
            <Tooltip content={t('topbar.back')} shortcut="Ctrl+[" disabled={!canGoBack} asChild>
              <button
                type="button"
                data-testid="desktop-titlebar-back-btn"
                aria-label={t('topbar.goBack')}
                disabled={!canGoBack}
                onClick={onGoBack}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 disabled:opacity-25 disabled:pointer-events-none yesson-hover cursor-pointer transition-colors"
              >
                <ArrowLeft size={14} />
              </button>
            </Tooltip>
            <Tooltip
              content={t('topbar.forward')}
              shortcut="Ctrl+]"
              disabled={!canGoForward}
              asChild
            >
              <button
                type="button"
                data-testid="desktop-titlebar-forward-btn"
                aria-label={t('topbar.goForward')}
                disabled={!canGoForward}
                onClick={onGoForward}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 disabled:opacity-25 disabled:pointer-events-none yesson-hover cursor-pointer transition-colors"
              >
                <ArrowRight size={14} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {/* Scrollable Pointer-Reorderable Tab Strip */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto yesson-scrollbar-hidden pr-2"
      >
        <div
          role="navigation"
          aria-label={t('desktop.openTabs')}
          className="flex items-center gap-0.5"
        >
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const isDraggingThis = Boolean(dragState?.active && dragState.tabId === tab.id);

            let translateX = 0;
            if (dragState?.active) {
              if (isDraggingThis) {
                translateX = dragState.deltaX;
              } else if (
                dragState.fromIndex < dragState.currentTargetIndex &&
                idx > dragState.fromIndex &&
                idx <= dragState.currentTargetIndex
              ) {
                translateX = -dragState.tabWidth;
              } else if (
                dragState.fromIndex > dragState.currentTargetIndex &&
                idx < dragState.fromIndex &&
                idx >= dragState.currentTargetIndex
              ) {
                translateX = dragState.tabWidth;
              }
            }

            const nextTab = tabs[idx + 1];
            const showTrailingDivider =
              !isActive && Boolean(nextTab && nextTab.id !== activeTabId) && !dragState?.active;

            return (
              <div
                key={tab.id}
                ref={(el) => {
                  if (el) {
                    tabRefs.current.set(tab.id, el);
                  } else {
                    tabRefs.current.delete(tab.id);
                  }
                }}
                data-testid={`desktop-tab-${idx}`}
                data-active={isActive ? 'true' : 'false'}
                data-dragging={isDraggingThis ? 'true' : 'false'}
                onPointerDown={(e) => handleTabPointerDown(e, tab, idx)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                className={`group relative flex h-[30px] min-w-[96px] sm:min-w-[120px] max-w-[210px] shrink-0 items-center gap-1 rounded-[7px] pl-2.5 pr-1.5 text-[12.5px] ${
                  isActive ? 'font-medium' : 'yesson-hover'
                }`}
                style={{
                  backgroundColor: isActive ? 'var(--yesson-bg-active)' : 'transparent',
                  color: isActive ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                  boxShadow: isActive ? '0 0 0 1px var(--yesson-border-subtle)' : undefined,
                  transform: translateX !== 0 ? `translate3d(${translateX}px, 0, 0)` : undefined,
                  transition: isDraggingThis
                    ? 'none'
                    : 'transform 150ms cubic-bezier(0.16, 1, 0.3, 1), background-color 120ms ease, color 120ms ease',
                  zIndex: isDraggingThis ? 20 : isActive ? 5 : 1,
                  touchAction: 'none',
                }}
              >
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
                    onActivateTab(tab.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer bg-transparent border-0 p-0 outline-none"
                  style={{ color: 'inherit' }}
                >
                  <TabLeadingIcon tab={tab} />
                  <span className="min-w-0 flex-1 truncate">
                    {tabTitle(tab) || t('common.newTab')}
                  </span>
                </button>
                <button
                  type="button"
                  data-tab-close="true"
                  data-testid={`desktop-tab-close-${idx}`}
                  aria-label={t('desktop.closeTitle', { title: tabTitle(tab) || t('desktop.tab') })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] yesson-hover transition-opacity cursor-pointer ${
                    isActive
                      ? 'opacity-70 hover:opacity-100'
                      : 'opacity-0 group-hover:opacity-70 hover:!opacity-100'
                  }`}
                >
                  <X size={11} />
                </button>
                {showTrailingDivider && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-[-2px] top-1/2 h-3.5 w-px -translate-y-1/2 group-hover:opacity-0 transition-opacity"
                    style={{ backgroundColor: 'var(--yesson-border)' }}
                  />
                )}
              </div>
            );
          })}
        </div>

        <Tooltip content={t('desktop.newTabCtrlT')} asChild>
          <button
            type="button"
            data-testid="desktop-new-tab-btn"
            aria-label={t('common.newTab')}
            onClick={onNewTab}
            className="ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
          >
            <Plus size={15} />
          </button>
        </Tooltip>

        {/* Flexible drag spacer to grab & move the frameless window */}
        <div data-tauri-drag-region className="h-full min-w-[24px] flex-1" />
      </div>

      {/* Right Cluster: Quiet Server Status Indicator + Native-Style Frameless Window Controls */}
      <div className="flex h-full shrink-0 items-center">
        <Tooltip content={serverTooltip} asChild>
          <button
            type="button"
            data-testid="desktop-server-pill"
            aria-label={serverTooltip}
            onClick={onOpenServerPicker}
            className="mr-1 flex h-7 max-w-[140px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[11.5px] yesson-hover cursor-pointer transition-colors"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor: serverOrigin
                  ? serverConnected
                    ? '#22c55e'
                    : '#f59e0b'
                  : 'var(--yesson-text-faint)',
              }}
            />
            <span className="hidden md:inline truncate">{serverLabel}</span>
          </button>
        </Tooltip>

        <div className="flex h-full shrink-0 items-center">
          <button
            type="button"
            data-testid="desktop-window-minimize"
            aria-label={t('desktop.minimizeWindow')}
            onClick={() => void desktopWindowMinimize()}
            className="flex h-full w-11 items-center justify-center opacity-75 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            data-testid="desktop-window-maximize"
            aria-label={isMaximized ? t('desktop.restoreWindow') : t('desktop.maximizeWindow')}
            onClick={() => void desktopWindowToggleMaximize().then(setIsMaximized)}
            className="flex h-full w-11 items-center justify-center opacity-75 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
          >
            {isMaximized ? <Copy size={11.5} /> : <Square size={11.5} />}
          </button>
          <button
            type="button"
            data-testid="desktop-window-close"
            aria-label={t('desktop.closeWindow')}
            onClick={() => void desktopWindowClose()}
            className="flex h-full w-11 items-center justify-center opacity-75 hover:opacity-100 hover:bg-[var(--yesson-danger)] hover:text-[var(--yesson-accent-fg)] cursor-pointer transition-colors"
          >
            <X size={13.5} />
          </button>
        </div>
      </div>
    </div>
  );
}
