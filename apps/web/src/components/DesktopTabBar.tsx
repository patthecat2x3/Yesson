import { FileText, Home, Inbox, Network, Plus, Server, X } from 'lucide-react';
import { useState } from 'react';
import type { DesktopTab } from '../hooks/useDesktopTabs';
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
}

function TabLeadingIcon({ tab }: { tab: DesktopTab }) {
  if (tab.location.view === 'home') {
    return <Home size={13} className="shrink-0 opacity-70" />;
  }
  if (tab.location.view === 'inbox') {
    return <Inbox size={13} className="shrink-0 opacity-70" />;
  }
  if (tab.location.view === 'graph') {
    return <Network size={13} className="shrink-0 opacity-70" />;
  }
  if (tab.icon && tab.icon.trim().length > 0) {
    return <span className="shrink-0 text-[13px] leading-none">{tab.icon}</span>;
  }
  return <FileText size={13} className="shrink-0 opacity-65" />;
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
}: DesktopTabBarProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const serverLabel = formatServerDisplayLabel(serverOrigin);

  return (
    <div
      data-testid="desktop-tab-bar"
      role="tablist"
      aria-label="Open tabs"
      className="flex h-9 shrink-0 items-center gap-1 overflow-hidden border-b px-1.5 sm:px-2 select-none"
      style={{
        backgroundColor: 'var(--yesson-bg-subtle)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Scrollable Tab Strip */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto yesson-scrollbar-hidden">
        {tabs.map((tab, idx) => {
          const isActive = tab.id === activeTabId;
          const isDropTarget = overIndex === idx && dragIndex !== null && dragIndex !== idx;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              data-testid={`desktop-tab-${idx}`}
              data-active={isActive ? 'true' : 'false'}
              draggable
              onDragStart={(e) => {
                setDragIndex(idx);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(idx));
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== idx) {
                  setOverIndex(idx);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== idx) {
                  onReorderTab(dragIndex, idx);
                }
                setDragIndex(null);
                setOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
              onClick={() => onActivateTab(tab.id)}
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
              title={`${tab.title || 'New page'} (Middle-click or Ctrl+W to close)`}
              className={`group flex h-7 min-w-[84px] sm:min-w-[110px] max-w-[160px] md:max-w-[210px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] sm:text-[12.5px] transition-colors cursor-pointer ${
                isActive ? 'font-medium shadow-xs' : 'opacity-75 hover:opacity-100 yesson-hover'
              } ${isDropTarget ? 'ring-2 ring-[#2383e2]' : ''}`}
              style={{
                backgroundColor: isActive ? 'var(--yesson-bg)' : 'transparent',
                border: isActive ? '1px solid var(--yesson-border)' : '1px solid transparent',
              }}
            >
              <TabLeadingIcon tab={tab} />
              <span className="min-w-0 flex-1 truncate">{tab.title || 'New page'}</span>
              <button
                type="button"
                data-testid={`desktop-tab-close-${idx}`}
                aria-label={`Close ${tab.title || 'tab'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] yesson-hover transition-opacity cursor-pointer ${
                  isActive ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover:opacity-65 hover:opacity-100'
                }`}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          data-testid="desktop-new-tab-btn"
          aria-label="New tab"
          title="New tab (Ctrl+T)"
          onClick={onNewTab}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Right-Aligned Self-Hosted Server Switcher Pill */}
      <button
        type="button"
        data-testid="desktop-server-pill"
        onClick={onOpenServerPicker}
        title={
          serverOrigin
            ? `Connected server: ${serverOrigin} (click to switch)`
            : 'Running in local mode (click to connect a self-hosted server)'
        }
        className="flex h-7 max-w-[110px] sm:max-w-[180px] md:max-w-[220px] shrink-0 items-center gap-1.5 rounded-[6px] border px-1.5 sm:px-2 text-[11.5px] font-medium yesson-hover cursor-pointer"
        style={{
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text-muted)',
        }}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            backgroundColor: serverOrigin
              ? serverConnected
                ? '#22c55e'
                : '#f59e0b'
              : '#9ca3af',
          }}
        />
        <Server size={12} className="shrink-0 opacity-75" />
        <span className="hidden sm:inline truncate">{serverLabel}</span>
      </button>
    </div>
  );
}
