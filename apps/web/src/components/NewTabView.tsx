import { Tooltip } from '@yesson/ui';
import {
  ArrowDownUp,
  CornerDownLeft,
  FilePlus2,
  FileText,
  LayoutTemplate,
  PanelRight,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { iconToShortString, type WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord } from '../types/workspace';

export interface NewTabViewProps {
  pages: readonly WorkspacePageRecord[];
  teamspaces: readonly TeamspaceRecord[];
  getPagePlainText: (pageId: string) => string;
  onSelectPage: (pageId: string) => void;
  onOpenPageInNewTab?: ((pageId: string) => void) | undefined;
  onCreatePage: (title?: string) => void;
  onOpenTemplates: () => void;
  onCopyPageLink?: ((pageId: string) => void) | undefined;
}

type SortMode = 'recent' | 'title';

interface NewTabListItem {
  id: string;
  kind: 'new_page' | 'templates' | 'page';
  group: 'actions' | 'today' | 'past_week' | 'older';
  title: string;
  subtitle: string;
  icon: string | null;
  page?: WorkspacePageRecord;
}

function buildBreadcrumbPath(
  page: WorkspacePageRecord,
  byId: Map<string, WorkspacePageRecord>,
  teamspaceNameById: Map<string, string>,
): string {
  const parts: string[] = [];
  if (page.teamspaceId) {
    const ts = teamspaceNameById.get(page.teamspaceId);
    if (ts) parts.push(ts);
  }
  const ancestors: string[] = [];
  let cur = page.parentId ? byId.get(page.parentId) : undefined;
  let guard = 0;
  while (cur && guard < 8) {
    ancestors.unshift(cur.title || 'New page');
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    guard += 1;
  }
  parts.push(...ancestors);
  if (parts.length === 0) {
    return page.settings.isFavorite
      ? 'Favorites'
      : page.section === 'shared'
        ? 'Shared'
        : 'Private';
  }
  return parts.join(' / ');
}

function classifyRecencyGroup(updatedAt: string): 'today' | 'past_week' | 'older' {
  const ms = Date.parse(updatedAt);
  if (Number.isNaN(ms)) return 'older';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= startOfToday) return 'today';
  if (ms >= startOfToday - 7 * 24 * 60 * 60 * 1000) return 'past_week';
  return 'older';
}

export function NewTabView({
  pages,
  teamspaces,
  getPagePlainText,
  onSelectPage,
  onOpenPageInNewTab,
  onCreatePage,
  onOpenTemplates,
  onCopyPageLink,
}: NewTabViewProps) {
  const [query, setQuery] = useState('');
  const [titleOnly, setTitleOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [showPreview, setShowPreview] = useState(true);
  const [selectedTeamspaceId, setSelectedTeamspaceId] = useState<string>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const activePages = useMemo(() => pages.filter((p) => !p.deletedAt), [pages]);

  const byId = useMemo(() => {
    const map = new Map<string, WorkspacePageRecord>();
    for (const p of activePages) map.set(p.id, p);
    return map;
  }, [activePages]);

  const teamspaceNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ts of teamspaces) map.set(ts.id, ts.name);
    return map;
  }, [teamspaces]);

  const items = useMemo<NewTabListItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: NewTabListItem[] = [
      {
        id: '__new_page__',
        kind: 'new_page',
        group: 'actions',
        title: q ? `Create "${query.trim()}"` : 'New page',
        subtitle: 'Create a blank page in this workspace',
        icon: null,
      },
      {
        id: '__templates__',
        kind: 'templates',
        group: 'actions',
        title: 'Templates',
        subtitle: 'Start from a workspace template',
        icon: null,
      },
    ];

    const filtered = activePages.filter((p) => {
      if (selectedTeamspaceId !== 'all') {
        if (selectedTeamspaceId === 'private' && p.teamspaceId) return false;
        if (selectedTeamspaceId !== 'private' && p.teamspaceId !== selectedTeamspaceId) {
          return false;
        }
      }
      if (!q) return true;
      const titleMatch = (p.title || 'New page').toLowerCase().includes(q);
      if (titleMatch) return true;
      if (titleOnly) return false;
      return getPagePlainText(p.id).toLowerCase().includes(q);
    });

    const sorted = filtered.slice().sort((a, b) => {
      if (sortMode === 'title') {
        return (a.title || 'New page').localeCompare(b.title || 'New page');
      }
      return Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? '');
    });

    for (const page of sorted.slice(0, 60)) {
      list.push({
        id: page.id,
        kind: 'page',
        group: classifyRecencyGroup(page.updatedAt ?? ''),
        title: page.title || 'New page',
        subtitle: buildBreadcrumbPath(page, byId, teamspaceNameById),
        icon: iconToShortString(page.icon) || null,
        page,
      });
    }

    return list;
  }, [
    activePages,
    byId,
    getPagePlainText,
    query,
    selectedTeamspaceId,
    sortMode,
    teamspaceNameById,
    titleOnly,
  ]);

  const clampedIndex = Math.max(0, Math.min(selectedIndex, Math.max(0, items.length - 1)));
  const selectedItem = items[clampedIndex] ?? items[0];

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, titleOnly, selectedTeamspaceId, sortMode]);

  const activateItem = (item: NewTabListItem | undefined, openInBackgroundTab = false) => {
    if (!item) return;
    if (item.kind === 'new_page') {
      onCreatePage(query.trim() || undefined);
      return;
    }
    if (item.kind === 'templates') {
      onOpenTemplates();
      return;
    }
    if (item.page) {
      if (openInBackgroundTab && onOpenPageInNewTab) {
        onOpenPageInNewTab(item.page.id);
      } else {
        onSelectPage(item.page.id);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        items.length === 0 ? 0 : (prev - 1 + items.length) % items.length,
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      activateItem(selectedItem, e.ctrlKey || e.metaKey);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && selectedItem?.page) {
      e.preventDefault();
      onCopyPageLink?.(selectedItem.page.id);
      return;
    }
    if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
    }
  };

  const selectedPreviewText = useMemo(() => {
    if (!selectedItem?.page) return '';
    return getPagePlainText(selectedItem.page.id).slice(0, 600);
  }, [getPagePlainText, selectedItem]);

  const sections: Array<{ key: NewTabListItem['group']; label: string | null }> = [
    { key: 'actions', label: null },
    { key: 'today', label: 'Today' },
    { key: 'past_week', label: 'Past week' },
    { key: 'older', label: 'Older' },
  ];

  const cycleScope = () => {
    const scopeIds = [
      'all',
      'private',
      ...teamspaces.filter((t) => !t.archivedAt).map((t) => t.id),
    ];
    const curIdx = scopeIds.indexOf(selectedTeamspaceId);
    const next = scopeIds[(curIdx + 1) % scopeIds.length] ?? 'all';
    setSelectedTeamspaceId(next);
  };

  const scopeLabel =
    selectedTeamspaceId === 'all'
      ? 'In: Anywhere'
      : selectedTeamspaceId === 'private'
        ? 'In: Private'
        : `In: ${teamspaceNameById.get(selectedTeamspaceId) ?? 'Teamspace'}`;

  return (
    <main
      aria-label="New tab"
      data-testid="desktop-new-tab-view"
      onKeyDown={handleKeyDown}
      className="flex h-full min-h-[480px] w-full items-start justify-center px-4 py-8 sm:py-12"
      style={{ backgroundColor: 'var(--yesson-bg)', color: 'var(--yesson-text)' }}
    >
      <div
        className="yesson-animate-dialog-in flex w-full max-w-[780px] flex-col overflow-hidden rounded-[12px] border"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
          maxHeight: 'min(580px, calc(100vh - var(--yesson-tabbar-height) - 96px))',
        }}
      >
        {/* Clean Borderless Header Search Input */}
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: 'var(--yesson-border-subtle)' }}
        >
          <Search size={17} className="shrink-0 opacity-55" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Open in new tab..."
            data-testid="new-tab-search-input"
            aria-label="Search pages or create a new page"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:opacity-45"
            style={{ color: 'var(--yesson-text)' }}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="flex h-6 w-6 items-center justify-center rounded-md opacity-60 hover:opacity-100 yesson-hover cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
          <Tooltip content={showPreview ? 'Hide preview pane' : 'Show preview pane'} asChild>
            <button
              type="button"
              data-testid="new-tab-toggle-preview"
              aria-label={showPreview ? 'Hide preview pane' : 'Show preview pane'}
              aria-pressed={showPreview}
              onClick={() => setShowPreview((v) => !v)}
              className="flex h-7 w-7 items-center justify-center rounded-md yesson-hover cursor-pointer transition-colors"
              style={{
                backgroundColor: showPreview ? 'var(--yesson-accent-subtle)' : 'transparent',
                color: showPreview ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
              }}
            >
              <PanelRight size={15} />
            </button>
          </Tooltip>
          <Tooltip
            content={sortMode === 'recent' ? 'Sorted by recently edited' : 'Sorted alphabetically'}
            asChild
          >
            <button
              type="button"
              data-testid="new-tab-toggle-sort"
              aria-label="Toggle sort order"
              onClick={() => setSortMode((m) => (m === 'recent' ? 'title' : 'recent'))}
              className="flex h-7 w-7 items-center justify-center rounded-md yesson-hover cursor-pointer transition-colors"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <ArrowDownUp size={14.5} />
            </button>
          </Tooltip>
        </div>

        {/* Borderless Inline Filter Pills Row (Notion 2026 parity) */}
        <div className="flex flex-wrap items-center gap-1 px-3 py-2 text-[12px]">
          <button
            type="button"
            data-testid="new-tab-filter-title-only"
            aria-pressed={titleOnly}
            onClick={() => setTitleOnly((v) => !v)}
            className="flex items-center gap-1.5 rounded-[6px] px-2 py-1 yesson-hover cursor-pointer transition-colors"
            style={{
              backgroundColor: titleOnly ? 'var(--yesson-accent-subtle)' : 'transparent',
              color: titleOnly ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
            }}
          >
            <span className="font-medium">Aa</span>
            <span>Title only</span>
          </button>

          <button
            type="button"
            data-testid="new-tab-filter-scope"
            onClick={cycleScope}
            className="flex items-center gap-1 rounded-[6px] px-2 py-1 yesson-hover cursor-pointer transition-colors"
            style={{
              backgroundColor:
                selectedTeamspaceId !== 'all' ? 'var(--yesson-accent-subtle)' : 'transparent',
              color:
                selectedTeamspaceId !== 'all' ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
            }}
          >
            <span>{scopeLabel}</span>
          </button>
        </div>

        {/* Split Two-Pane Body: Results List + Live Preview Card */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {sections.map((section) => {
              const sectionItems = items.filter((item) => item.group === section.key);
              if (sectionItems.length === 0) return null;
              return (
                <div key={section.key} className="mb-2">
                  {section.label && (
                    <div
                      className="px-2.5 pb-1 pt-2 text-[11px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {section.label}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {sectionItems.map((item) => {
                      const flatIdx = items.indexOf(item);
                      const isSelected = flatIdx === clampedIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`new-tab-item-${item.kind === 'page' ? item.id : item.kind}`}
                          onMouseEnter={() => setSelectedIndex(flatIdx)}
                          onClick={(e) => activateItem(item, e.ctrlKey || e.metaKey)}
                          className="flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13.5px] transition-colors cursor-pointer"
                          style={{
                            backgroundColor: isSelected ? 'var(--yesson-bg-hover)' : 'transparent',
                            color: 'var(--yesson-text)',
                          }}
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-75">
                            {item.kind === 'new_page' ? (
                              <FilePlus2 size={15} />
                            ) : item.kind === 'templates' ? (
                              <LayoutTemplate size={15} />
                            ) : item.icon ? (
                              <span className="text-[14px] leading-none">{item.icon}</span>
                            ) : (
                              <FileText size={14.5} />
                            )}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-medium">{item.title}</span>
                            {item.kind === 'page' && item.subtitle && (
                              <span
                                className="ml-1.5 text-[12px] font-normal"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                — {item.subtitle}
                              </span>
                            )}
                          </span>
                          {isSelected && (
                            <CornerDownLeft size={13} className="shrink-0 opacity-45" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {showPreview && selectedItem && (
            <aside
              aria-label="Selection preview"
              data-testid="new-tab-preview-pane"
              className="hidden sm:flex w-[275px] shrink-0 flex-col border-l p-3"
              style={{ borderColor: 'var(--yesson-border-subtle)' }}
            >
              <div
                className="flex flex-1 flex-col overflow-hidden rounded-[10px] border"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-subtle)',
                }}
              >
                <div
                  className="flex h-20 items-end px-4 pb-3"
                  style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg text-[20px]">
                    {selectedItem.kind === 'new_page' ? (
                      <FilePlus2 size={22} className="opacity-80" />
                    ) : selectedItem.kind === 'templates' ? (
                      <LayoutTemplate size={22} className="opacity-80" />
                    ) : selectedItem.icon ? (
                      selectedItem.icon
                    ) : (
                      <FileText size={22} className="opacity-70" />
                    )}
                  </span>
                </div>
                <div className="flex flex-1 flex-col gap-1.5 overflow-hidden p-4">
                  <div
                    className="truncate text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {selectedItem.kind === 'new_page'
                      ? 'Workspace / Create new page'
                      : selectedItem.kind === 'templates'
                        ? 'Workspace / Templates'
                        : selectedItem.subtitle}
                  </div>
                  <div className="text-[16px] font-semibold leading-snug">
                    {selectedItem.kind === 'new_page'
                      ? 'Create a new page'
                      : selectedItem.kind === 'templates'
                        ? 'Browse templates'
                        : selectedItem.title}
                  </div>
                  <p
                    className="mt-1 line-clamp-6 text-[12.5px] leading-relaxed"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {selectedItem.kind === 'new_page'
                      ? 'Start writing in a fresh page right inside this tab.'
                      : selectedItem.kind === 'templates'
                        ? 'Pick from starter workspace templates for docs, tasks, wikis, and projects.'
                        : selectedPreviewText ||
                          'Empty page — press Enter to open and start writing.'}
                  </p>
                </div>
              </div>
            </aside>
          )}
        </div>

        {/* Quiet Keyboard Shortcut Footer */}
        <div
          className="flex items-center justify-between gap-3 border-t px-4 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-border-subtle)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span>
              <kbd className="font-sans opacity-80">Ctrl+↵</kbd> Open in new tab
            </span>
            <span>
              <kbd className="font-sans opacity-80">Ctrl+L</kbd> Copy link
            </span>
            <span>
              <kbd className="font-sans opacity-80">↑↓</kbd> Navigate
            </span>
          </div>
          <span className="hidden sm:inline opacity-70">{activePages.length} pages</span>
        </div>
      </div>
    </main>
  );
}
