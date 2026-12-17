import type { PeekMode } from '@yesson/ui';
import { Home, Inbox, LayoutTemplate, Network, PanelRight, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export interface HomeShellViewProps {
  pages: readonly WorkspacePageRecord[];
  onSelectPage: (pageId: string) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onCreatePage: () => void;
}

export function HomeShellView({
  pages,
  onSelectPage,
  onOpenPeek,
  onCreatePage,
}: HomeShellViewProps) {
  return (
    <main data-testid="view-home" className="mx-auto max-w-4xl px-10 py-10 space-y-8">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Home size={20} className="opacity-70" />
          <h1 className="text-2xl font-semibold tracking-tight">Home</h1>
        </div>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={onCreatePage}
        >
          <Plus size={14} />
          New page
        </button>
      </header>

      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider opacity-60">
          Recently visited
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {pages.slice(0, 6).map((p) => (
            <div
              key={p.id}
              className="group flex flex-col justify-between rounded-xl border p-3.5 transition-colors hover:bg-neutral-500/5"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <button
                type="button"
                className="flex items-center gap-2 text-left cursor-pointer"
                onClick={() => onSelectPage(p.id)}
              >
                <PageIconDisplay icon={p.icon} size="md" />
                <span className="truncate text-sm font-medium">{p.title || 'Untitled'}</span>
              </button>
              <div className="mt-3 flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100">
                <button
                  type="button"
                  title="Open in Side Peek"
                  className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] hover:bg-neutral-500/15 cursor-pointer"
                  onClick={() => onOpenPeek(p.id, 'side')}
                >
                  <PanelRight size={12} />
                  Peek
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

export function InboxShellView() {
  return (
    <main data-testid="view-inbox" className="mx-auto max-w-3xl px-10 py-10 space-y-4">
      <div className="flex items-center gap-2.5">
        <Inbox size={20} className="opacity-70" />
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
      </div>
      <div
        className="rounded-xl border p-8 text-center text-sm opacity-70"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        All caught up. Mentions, reminders, and page update notifications will appear here in P-M02-02.
      </div>
    </main>
  );
}

export function GraphShellView({ pageCount }: { pageCount: number }) {
  return (
    <main data-testid="view-graph" className="mx-auto max-w-3xl px-10 py-10 space-y-4">
      <div className="flex items-center gap-2.5">
        <Network size={20} className="opacity-70" />
        <h1 className="text-2xl font-semibold tracking-tight">Graph View</h1>
        <span
          className="rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider opacity-60"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          Extra
        </span>
      </div>
      <div
        className="rounded-xl border p-8 text-center text-sm opacity-70 space-y-2"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <p>
          Obsidian-style WebGL Knowledge Graph ({pageCount} active pages indexed).
        </p>
        <p className="text-xs opacity-75">
          Interactive 10k-node Sigma.js + ForceAtlas2 canvas lands in P-M02-03.
        </p>
      </div>
    </main>
  );
}

export interface QuickSearchModalProps {
  open: boolean;
  onClose: () => void;
  pages: readonly WorkspacePageRecord[];
  onSelectPage: (pageId: string) => void;
  onOpenPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
}

export function QuickSearchModal({
  open,
  onClose,
  pages,
  onSelectPage,
  onOpenPeek,
}: QuickSearchModalProps) {
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pages.filter((p) => !q || p.title.toLowerCase().includes(q));
  }, [pages, query]);

  if (!open) return null;

  return (
    <div
      data-testid="quick-search-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 border-b px-3 py-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <Search size={15} className="opacity-55" />
          <input
            type="text"
            data-testid="quick-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages in workspace…"
            autoFocus
            className="flex-1 bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto p-2 space-y-0.5 text-xs">
          {matches.length === 0 ? (
            <p className="py-8 text-center opacity-60">No matching pages.</p>
          ) : (
            matches.map((p) => (
              <div
                key={p.id}
                className="group flex items-center justify-between rounded-md px-2.5 py-2 hover:bg-neutral-500/10"
              >
                <button
                  type="button"
                  className="flex flex-1 items-center gap-2 text-left min-w-0 cursor-pointer"
                  onClick={() => {
                    onSelectPage(p.id);
                    onClose();
                  }}
                >
                  <PageIconDisplay icon={p.icon} size="sm" />
                  <span className="truncate font-medium">{p.title || 'Untitled'}</span>
                </button>
                <button
                  type="button"
                  title="Open in Side Peek"
                  className="rounded px-1.5 py-0.5 text-[11px] opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                  onClick={() => {
                    onOpenPeek(p.id, 'side');
                    onClose();
                  }}
                >
                  Side Peek
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

const STARTER_TEMPLATES = [
  { id: 'meeting-notes', title: 'Meeting Notes', icon: '🗓️', description: 'Agenda, attendees, and action items.' },
  { id: 'project-brief', title: 'Project Brief', icon: '🧭', description: 'Goals, milestones, and owners.' },
  { id: 'weekly-journal', title: 'Weekly Journal', icon: '📓', description: 'Highlights, blockers, and next steps.' },
] as const;

export function TemplatesModal({
  open,
  onClose,
  onUseTemplate,
}: {
  open: boolean;
  onClose: () => void;
  onUseTemplate: (title: string, icon: string) => void;
}) {
  if (!open) return null;

  return (
    <div
      data-testid="templates-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <LayoutTemplate size={15} />
            Templates
          </h3>
          <button
            type="button"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="grid gap-2">
          {STARTER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              data-testid={`template-item-${tpl.id}`}
              className="flex items-center justify-between rounded-lg border p-3 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => {
                onUseTemplate(tpl.title, tpl.icon);
                onClose();
              }}
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg">{tpl.icon}</span>
                <div>
                  <div className="font-medium">{tpl.title}</div>
                  <div className="opacity-65">{tpl.description}</div>
                </div>
              </div>
              <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium">Use</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
