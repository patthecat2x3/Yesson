import type { BacklinksDisplayMode } from '@yesson/contracts';
import {
  Copy,
  Download,
  FileCode2,
  FolderInput,
  History,
  Link2,
  Lock,
  MoreHorizontal,
  Network,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useState } from 'react';
import type { PageFont, PageSettingsState } from '../types/page';

export interface PageMenuProps {
  settings: PageSettingsState;
  isLocked: boolean;
  wordCount: number;
  charCount: number;
  blockCount: number;
  onChangeSettings: (patch: Partial<PageSettingsState>) => void;
  onToggleLock: () => void;
  onCopyLink: () => void;
  onDuplicate: () => void;
  onMoveTo: () => void;
  onOpenHistory: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onDeleteToTrash: () => void;
  localGraphOpen?: boolean | undefined;
  onToggleLocalGraph?: (() => void) | undefined;
}

const BACKLINKS_MODE_OPTIONS: ReadonlyArray<{ id: BacklinksDisplayMode; label: string }> = [
  { id: 'expanded', label: 'Expanded' },
  { id: 'popover', label: 'Popover' },
  { id: 'off', label: 'Off' },
];

const FONT_OPTIONS: ReadonlyArray<{ id: PageFont; label: string; sampleClass: string }> = [
  { id: 'default', label: 'Default', sampleClass: 'font-sans' },
  { id: 'serif', label: 'Serif', sampleClass: 'font-serif' },
  { id: 'mono', label: 'Mono', sampleClass: 'font-mono' },
];

export function PageMenu({
  settings,
  isLocked,
  wordCount,
  charCount,
  blockCount,
  onChangeSettings,
  onToggleLock,
  onCopyLink,
  onDuplicate,
  onMoveTo,
  onOpenHistory,
  onExportMarkdown,
  onExportHtml,
  onDeleteToTrash,
  localGraphOpen = false,
  onToggleLocalGraph,
}: PageMenuProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="page-menu-trigger"
        title="Page settings & actions"
        className="flex h-7 w-7 items-center justify-center rounded border hover:bg-neutral-500/10 cursor-pointer"
        style={{ borderColor: 'var(--yesson-border)' }}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={15} />
      </button>

      {open && (
        <div
          data-testid="page-menu-popover"
          className="absolute right-0 top-8 z-50 w-64 rounded-xl border p-2 shadow-2xl text-xs space-y-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
          {/* Font Family Selector */}
          <div>
            <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
              Style
            </div>
            <div className="grid grid-cols-3 gap-1">
              {FONT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`page-font-${opt.id}`}
                  disabled={isLocked}
                  className={`flex flex-col items-center rounded-md border py-1.5 cursor-pointer disabled:opacity-45 ${
                    settings.font === opt.id
                      ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                      : 'hover:bg-neutral-500/10'
                  }`}
                  style={settings.font === opt.id ? undefined : { borderColor: 'var(--yesson-border)' }}
                  onClick={() => onChangeSettings({ font: opt.id })}
                >
                  <span className={`text-base font-semibold ${opt.sampleClass}`}>Ag</span>
                  <span className="text-[10px]">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Toggles: Small text, Full width, Lock page */}
          <div className="space-y-0.5 border-t pt-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
            <button
              type="button"
              data-testid="page-toggle-small-text"
              role="switch"
              aria-checked={settings.smallText}
              disabled={isLocked}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 hover:bg-neutral-500/10 cursor-pointer disabled:opacity-45"
              onClick={() => onChangeSettings({ smallText: !settings.smallText })}
            >
              <span>Small text</span>
              <span
                className={`h-4 w-7 rounded-full transition-colors flex items-center px-0.5 ${
                  settings.smallText ? 'bg-blue-600 justify-end' : 'bg-neutral-400/50 justify-start'
                }`}
              >
                <span className="h-3 w-3 rounded-full bg-white" />
              </span>
            </button>

            <button
              type="button"
              data-testid="page-toggle-full-width"
              role="switch"
              aria-checked={settings.fullWidth}
              disabled={isLocked}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 hover:bg-neutral-500/10 cursor-pointer disabled:opacity-45"
              onClick={() => onChangeSettings({ fullWidth: !settings.fullWidth })}
            >
              <span>Full width</span>
              <span
                className={`h-4 w-7 rounded-full transition-colors flex items-center px-0.5 ${
                  settings.fullWidth ? 'bg-blue-600 justify-end' : 'bg-neutral-400/50 justify-start'
                }`}
              >
                <span className="h-3 w-3 rounded-full bg-white" />
              </span>
            </button>

            <button
              type="button"
              data-testid="page-toggle-lock"
              role="switch"
              aria-checked={isLocked}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onToggleLock();
                setOpen(false);
              }}
            >
              <span className="flex items-center gap-1.5">
                {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
                Lock page
              </span>
              <span
                className={`h-4 w-7 rounded-full transition-colors flex items-center px-0.5 ${
                  isLocked ? 'bg-blue-600 justify-end' : 'bg-neutral-400/50 justify-start'
                }`}
              >
                <span className="h-3 w-3 rounded-full bg-white" />
              </span>
            </button>
          </div>

          {/* Customize page: Backlinks display mode & Local Graph toggle */}
          <div className="space-y-1.5 border-t pt-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
              Customize page
            </div>
            <div className="px-1 space-y-1">
              <div className="text-[11px] opacity-75">Backlinks</div>
              <div className="grid grid-cols-3 gap-1">
                {BACKLINKS_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`page-backlinks-mode-${opt.id}`}
                    className={`rounded-md border py-1 text-[10px] font-medium cursor-pointer ${
                      (settings.backlinksMode ?? 'popover') === opt.id
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'hover:bg-neutral-500/10'
                    }`}
                    style={
                      (settings.backlinksMode ?? 'popover') === opt.id
                        ? undefined
                        : { borderColor: 'var(--yesson-border)' }
                    }
                    onClick={() => onChangeSettings({ backlinksMode: opt.id })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            {onToggleLocalGraph && (
              <button
                type="button"
                data-testid="page-action-local-graph"
                className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer ${
                  localGraphOpen ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' : ''
                }`}
                onClick={() => {
                  onToggleLocalGraph();
                  setOpen(false);
                }}
              >
                <span className="flex items-center gap-2">
                  <Network size={13} />
                  Local Graph
                </span>
                <span className="rounded border px-1 py-0.5 text-[9px] uppercase opacity-70" style={{ borderColor: 'var(--yesson-border)' }}>
                  {localGraphOpen ? 'On' : 'Extra'}
                </span>
              </button>
            )}
          </div>

          {/* Actions: Copy link, Duplicate, Move to, Page history, Export, Delete */}
          <div className="space-y-0.5 border-t pt-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
            <button
              type="button"
              data-testid="page-action-copy-link"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onCopyLink();
                setOpen(false);
              }}
            >
              <Link2 size={13} />
              Copy link
            </button>
            <button
              type="button"
              data-testid="page-action-duplicate"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onDuplicate();
                setOpen(false);
              }}
            >
              <Copy size={13} />
              Duplicate
            </button>
            <button
              type="button"
              data-testid="page-action-move"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onMoveTo();
                setOpen(false);
              }}
            >
              <FolderInput size={13} />
              Move to…
            </button>
            <button
              type="button"
              data-testid="page-action-history"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onOpenHistory();
                setOpen(false);
              }}
            >
              <History size={13} />
              Page history
            </button>
            <button
              type="button"
              data-testid="page-action-export-md"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onExportMarkdown();
                setOpen(false);
              }}
            >
              <Download size={13} />
              Export Markdown
            </button>
            <button
              type="button"
              data-testid="page-action-export-html"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
              onClick={() => {
                onExportHtml();
                setOpen(false);
              }}
            >
              <FileCode2 size={13} />
              Export HTML
            </button>
            <button
              type="button"
              data-testid="page-action-delete"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
              onClick={() => {
                onDeleteToTrash();
                setOpen(false);
              }}
            >
              <Trash2 size={13} />
              Delete
            </button>
          </div>

          {/* Word count footer */}
          <div
            data-testid="page-word-count"
            className="border-t px-2 pt-2 text-[11px] opacity-65"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            Word count: <strong className="font-mono">{wordCount}</strong> words ·{' '}
            <span className="font-mono">{charCount}</span> chars ·{' '}
            <span className="font-mono">{blockCount}</span> blocks
          </div>
        </div>
      )}
    </div>
  );
}
