import type { Editor } from '@yesson/editor';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, Tooltip } from '@yesson/ui';
import {
  ArrowLeft,
  ArrowRight,
  CopyPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Smile,
  Trash2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalloutIconPopover } from './CalloutIconPopover';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';

interface TabDescriptor {
  tabId: string;
  label: string;
  icon: string;
  index: number;
}

interface SingleTabsBarProps {
  editor: Editor;
  blockId: string;
  headerSlot: HTMLElement;
}

function SingleTabsBar({ editor, blockId, headerSlot }: SingleTabsBarProps) {
  const { t } = useI18n();
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [menuTabId, setMenuTabId] = useState<string | null>(null);
  const [iconPickerState, setIconPickerState] = useState<{
    tabId: string;
    icon: string;
    anchorRect: { top: number; left: number; width: number; height: number };
  } | null>(null);
  const menuAnchorRef = useRef<HTMLButtonElement | null>(null);

  const loc = findBlockPosById(editor, 'tabsBlock', blockId);
  if (!loc) return null;

  const tabs: TabDescriptor[] = [];
  loc.node.forEach((child, _offset, idx) => {
    if (child.type.name === 'tabPanel') {
      tabs.push({
        tabId: String(child.attrs['tabId'] ?? `tab-${idx}`),
        label: String(child.attrs['label'] ?? `Tab ${idx + 1}`),
        icon: String(child.attrs['icon'] ?? ''),
        index: idx,
      });
    }
  });

  const requestedActive = String(loc.node.attrs['activeTabId'] ?? '');
  const activeTabId = tabs.some((t) => t.tabId === requestedActive)
    ? requestedActive
    : (tabs[0]?.tabId ?? '');

  const getLatestPos = () => findBlockPosById(editor, 'tabsBlock', blockId)?.pos ?? null;

  const commitRename = (tabId: string) => {
    const pos = getLatestPos();
    if (pos !== null && renameDraft.trim().length > 0) {
      editor.commands.renameTabPanel(pos, tabId, renameDraft.trim());
    }
    setRenamingTabId(null);
  };

  const activeMenuTab = tabs.find((t) => t.tabId === menuTabId) ?? null;

  return (
    <>
      {createPortal(
        <div
          data-testid="tabs-bar"
          role="tablist"
          className="group/tabs flex flex-wrap items-center gap-1 border-b px-2.5 py-2"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {tabs.map((tab) => {
            const isActive = tab.tabId === activeTabId;
            const isRenaming = renamingTabId === tab.tabId;

            return (
              <div
                key={tab.tabId}
                role="tab"
                aria-selected={isActive}
                data-testid={`tab-pill-${tab.index}`}
                data-tab-active={isActive ? 'true' : 'false'}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenuTabId(tab.tabId);
                }}
                className={`group/tab inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${isRenaming ? 'yesson-input-shell' : ''}`}
                style={
                  isActive
                    ? {
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                        border: '1px solid var(--yesson-border)',
                      }
                    : {
                        color: 'var(--yesson-text-muted)',
                        border: '1px solid transparent',
                      }
                }
              >
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => commitRename(tab.tabId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(tab.tabId);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingTabId(null);
                      }
                    }}
                    data-testid={`tab-rename-input-${tab.index}`}
                    className="w-24 bg-transparent text-xs font-medium outline-none"
                    style={{ color: 'var(--yesson-text)' }}
                  />
                ) : (
                  <button
                    type="button"
                    data-testid={`tab-btn-${tab.index}`}
                    onClick={() => {
                      const pos = getLatestPos();
                      if (pos !== null) editor.commands.setActiveTab(pos, tab.tabId);
                    }}
                    onDoubleClick={() => {
                      setRenameDraft(tab.label);
                      setRenamingTabId(tab.tabId);
                    }}
                    className="inline-flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0 text-inherit"
                  >
                    {tab.icon && <span className="text-[13px] leading-none">{tab.icon}</span>}
                    <span>{tab.label}</span>
                  </button>
                )}

                <button
                  ref={menuTabId === tab.tabId ? menuAnchorRef : undefined}
                  type="button"
                  data-testid={`tab-menu-btn-${tab.index}`}
                  aria-label={t('editor.optionsForLabel', { label: tab.label })}
                  onClick={(e) => {
                    e.stopPropagation();
                    menuAnchorRef.current = e.currentTarget;
                    setMenuTabId((prev) => (prev === tab.tabId ? null : tab.tabId));
                  }}
                  className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full opacity-0 transition-opacity group-hover/tab:opacity-100 focus-visible:opacity-100 yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <MoreHorizontal className="h-3 w-3" />
                </button>
              </div>
            );
          })}

          <Tooltip content={t('editor.addTab')} side="top">
            <button
              type="button"
              data-testid="tabs-add-btn"
              aria-label={t('editor.addTab')}
              onClick={() => {
                const pos = getLatestPos();
                if (pos !== null) editor.commands.addTabPanel(pos);
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full opacity-0 transition-opacity group-hover/tabs:opacity-100 focus-visible:opacity-100 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </Tooltip>

          <DropdownMenu
            open={activeMenuTab !== null}
            onOpenChange={(open) => {
              if (!open) setMenuTabId(null);
            }}
            anchorRef={menuAnchorRef}
            side="bottom"
            align="start"
            data-testid="tab-context-menu"
            ariaLabel={t('editor.tabOptions')}
          >
            {activeMenuTab && (
              <>
                <DropdownMenuItem
                  icon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setRenameDraft(activeMenuTab.label);
                    setRenamingTabId(activeMenuTab.tabId);
                    setMenuTabId(null);
                  }}
                >
                  {t('databases.rename')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<Smile className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const rect = menuAnchorRef.current?.getBoundingClientRect();
                    if (rect) {
                      setIconPickerState({
                        tabId: activeMenuTab.tabId,
                        icon: activeMenuTab.icon,
                        anchorRect: {
                          top: rect.top,
                          left: rect.left,
                          width: rect.width,
                          height: rect.height,
                        },
                      });
                    }
                    setMenuTabId(null);
                  }}
                >
                  {activeMenuTab.icon ? t('page.changeIcon') : t('page.addIcon')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<CopyPlus className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const pos = getLatestPos();
                    if (pos !== null) editor.commands.duplicateTabPanel(pos, activeMenuTab.tabId);
                    setMenuTabId(null);
                  }}
                >
                  {t('common.duplicate')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={activeMenuTab.index <= 0}
                  icon={<ArrowLeft className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const pos = getLatestPos();
                    if (pos !== null) {
                      editor.commands.reorderTabPanel(
                        pos,
                        activeMenuTab.index,
                        activeMenuTab.index - 1,
                      );
                    }
                    setMenuTabId(null);
                  }}
                >
                  {t('editor.moveLeft')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={activeMenuTab.index >= tabs.length - 1}
                  icon={<ArrowRight className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const pos = getLatestPos();
                    if (pos !== null) {
                      editor.commands.reorderTabPanel(
                        pos,
                        activeMenuTab.index,
                        activeMenuTab.index + 1,
                      );
                    }
                    setMenuTabId(null);
                  }}
                >
                  {t('editor.moveRight')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const pos = getLatestPos();
                    if (pos !== null) editor.commands.deleteTabPanel(pos, activeMenuTab.tabId);
                    setMenuTabId(null);
                  }}
                >
                  {t('editor.deleteTab')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenu>
        </div>,
        headerSlot,
        `tabs-bar-${blockId}`,
      )}

      <CalloutIconPopover
        open={iconPickerState !== null}
        onOpenChange={(open) => {
          if (!open) setIconPickerState(null);
        }}
        anchorRect={iconPickerState?.anchorRect ?? null}
        currentIcon={iconPickerState?.icon ?? ''}
        allowClear
        onSelect={(icon) => {
          if (!iconPickerState) return;
          const pos = getLatestPos();
          if (pos !== null) {
            editor.commands.setTabPanelIcon(pos, iconPickerState.tabId, icon);
          }
          setIconPickerState(null);
        }}
      />
    </>
  );
}

export interface TabsBlockPortalsProps {
  editor: Editor;
}

export function TabsBlockPortals({ editor }: TabsBlockPortalsProps) {
  const { hosts } = useBlockPortalHosts(editor, 'data-tabs-portal-id', '.yesson-tabs-header-slot');

  return (
    <>
      {hosts.map((host) => (
        <SingleTabsBar
          key={host.portalId}
          editor={editor}
          blockId={host.blockId}
          headerSlot={host.target}
        />
      ))}
    </>
  );
}
