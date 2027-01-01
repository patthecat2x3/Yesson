import { computeLineDiff } from '@yesson/editor';
import { pushEscapeHandler, Tooltip } from '@yesson/ui';
import { Clock, PlusCircle, RotateCcw, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PageSnapshotEntry } from '../types/page';

export interface PageHistoryDrawerProps {
  snapshots: readonly PageSnapshotEntry[];
  currentMarkdown: string;
  isLocked: boolean;
  onSaveSnapshot: () => void;
  onRestoreSnapshot: (snapshot: PageSnapshotEntry) => void;
  onSwitchToUpdates?: (() => void) | undefined;
  layoutMode?: 'docked' | 'overlay';
  onClose: () => void;
}

function RenderedSnapshotPreview({ markdown }: { markdown: string }) {
  const lines = markdown.split('\n');
  if (!markdown.trim()) {
    return (
      <p className="text-xs italic" style={{ color: 'var(--yesson-text-muted)' }}>
        Empty page snapshot.
      </p>
    );
  }
  return (
    <div data-testid="history-rendered-preview" className="space-y-2 text-xs leading-relaxed">
      {lines.map((raw, idx) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={idx} className="h-1.5" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-sm font-semibold pt-1">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-[15px] font-semibold pt-1.5">
              {line.slice(3)}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={idx} className="text-base font-bold pt-1.5">
              {line.slice(2)}
            </h2>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <blockquote
              key={idx}
              className="border-l-2 pl-2.5 italic opacity-85"
              style={{ borderColor: 'var(--yesson-border-strong)' }}
            >
              {line.slice(2)}
            </blockquote>
          );
        }
        if (/^[-*+]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="opacity-55">•</span>
              <span>{line.replace(/^[-*+]\s+/, '')}</span>
            </div>
          );
        }
        if (/^```/.test(line)) {
          return null;
        }
        return <p key={idx}>{line}</p>;
      })}
    </div>
  );
}

export function PageHistoryDrawer({
  snapshots,
  currentMarkdown,
  isLocked,
  onSaveSnapshot,
  onRestoreSnapshot,
  onSwitchToUpdates,
  layoutMode = 'overlay',
  onClose,
}: PageHistoryDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(snapshots[0]?.id ?? null);
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff');
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    return pushEscapeHandler(`history-drawer-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId]);

  const selectedSnapshot = snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;

  const diffLines = useMemo(() => {
    if (!selectedSnapshot) return [];
    return computeLineDiff(selectedSnapshot.markdown, currentMarkdown);
  }, [selectedSnapshot, currentMarkdown]);

  const isOverlay = layoutMode === 'overlay';

  return (
    <div
      data-testid="page-history-drawer"
      data-panel-layout={layoutMode}
      className={`yesson-animate-drawer-right-in fixed right-0 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height))] bottom-0 flex w-[min(576px,100vw)] max-w-full flex-col border-l ${
        isOverlay
          ? 'z-[var(--yesson-z-drawer,40)] shadow-2xl'
          : 'z-[var(--yesson-z-sidebar,30)] shadow-lg'
      }`}
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Unified Tabbed Header: Updates | Version history */}
      <div
        className="flex items-center justify-between border-b px-4 pt-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div
          role="tablist"
          aria-label="Page updates and history"
          className="flex items-center gap-4"
        >
          {onSwitchToUpdates && (
            <button
              type="button"
              role="tab"
              aria-selected="false"
              data-testid="history-switch-to-updates"
              onClick={onSwitchToUpdates}
              className="border-b-2 border-transparent pb-2 text-xs font-medium opacity-60 hover:opacity-100 cursor-pointer"
            >
              Updates
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected="true"
            data-testid="drawer-tab-history"
            className="flex items-center gap-1.5 border-b-2 pb-2 text-xs font-semibold cursor-pointer"
            style={{ borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }}
          >
            <span>Version history</span>
            <span
              className="rounded-full px-1.5 py-0.2 text-[10px] font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg-active)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              {snapshots.length}
            </span>
          </button>
        </div>

        <div className="mb-1.5 flex items-center gap-1.5">
          <button
            type="button"
            data-testid="history-save-snapshot-btn"
            className="flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onSaveSnapshot}
          >
            <PlusCircle size={12} />
            Save snapshot
          </button>
          <button
            type="button"
            data-testid="history-close-btn"
            aria-label="Close Version history"
            className="rounded p-1 yesson-hover cursor-pointer"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Body: Left Snapshot Timeline + Right Preview / Diff (stacks vertically on narrow viewports) */}
      <div className="flex flex-1 min-h-0 flex-col sm:flex-row">
        <div
          className="w-full sm:w-48 max-h-40 sm:max-h-none shrink-0 overflow-y-auto border-b sm:border-b-0 sm:border-r p-2 space-y-1"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {snapshots.length === 0 ? (
            <p className="p-3 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              No snapshots yet. Click &ldquo;Save snapshot&rdquo; to capture a checkpoint.
            </p>
          ) : (
            snapshots.map((snap) => {
              const active = selectedSnapshot?.id === snap.id;
              return (
                <button
                  key={snap.id}
                  type="button"
                  data-testid={`history-snapshot-${snap.version}`}
                  className={`w-full rounded-md px-2.5 py-2 text-left text-xs cursor-pointer ${
                    active ? 'font-medium' : 'yesson-hover'
                  }`}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--yesson-accent-subtle)',
                          color: 'var(--yesson-accent)',
                        }
                      : undefined
                  }
                  onClick={() => setSelectedId(snap.id)}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono">v{snap.version}</span>
                    <Clock size={11} className="opacity-55" />
                  </div>
                  <div className="truncate font-medium mt-0.5">{snap.title || 'Untitled'}</div>
                  <div className="text-[10px] opacity-65 mt-0.5">
                    {new Date(snap.createdAt).toLocaleTimeString()}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-1 flex-col min-w-0 p-3">
          {selectedSnapshot ? (
            <>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div
                  className="flex items-center gap-1 rounded-md border p-0.5 text-[11px]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <button
                    type="button"
                    data-testid="history-mode-preview"
                    aria-pressed={viewMode === 'preview'}
                    onClick={() => setViewMode('preview')}
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      viewMode === 'preview'
                        ? 'yesson-active font-semibold'
                        : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    data-testid="history-mode-diff"
                    aria-pressed={viewMode === 'diff'}
                    onClick={() => setViewMode('diff')}
                    className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                      viewMode === 'diff'
                        ? 'yesson-active font-semibold'
                        : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    Diff
                  </button>
                </div>

                <Tooltip
                  content={isLocked ? 'Unlock page to restore a snapshot' : 'Restore this version'}
                  side="bottom"
                >
                  <button
                    type="button"
                    data-testid="history-restore-btn"
                    disabled={isLocked}
                    className="flex shrink-0 items-center gap-1 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--yesson-accent-bg)',
                      color: 'var(--yesson-accent-fg)',
                    }}
                    onClick={() => onRestoreSnapshot(selectedSnapshot)}
                  >
                    <RotateCcw size={13} />
                    Restore version
                  </button>
                </Tooltip>
              </div>

              {viewMode === 'preview' ? (
                <div
                  className="flex-1 overflow-y-auto rounded-lg border p-4"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <h3 className="mb-3 text-base font-bold">
                    {selectedSnapshot.title || 'Untitled'}
                  </h3>
                  <RenderedSnapshotPreview markdown={selectedSnapshot.markdown} />
                </div>
              ) : (
                <div
                  data-testid="history-diff-view"
                  className="flex-1 overflow-y-auto rounded-lg border p-2 font-mono text-[11px] leading-relaxed"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  {diffLines.map((line, idx) => (
                    <div
                      key={idx}
                      data-diff-kind={line.kind}
                      className={`px-1.5 whitespace-pre-wrap break-words ${
                        line.kind === 'added' || line.kind === 'removed' ? '' : 'opacity-75'
                      }`}
                      style={
                        line.kind === 'added'
                          ? {
                              backgroundColor: 'var(--yesson-status-ok-bg)',
                              color: 'var(--yesson-status-ok-fg)',
                            }
                          : line.kind === 'removed'
                            ? {
                                backgroundColor: 'var(--yesson-status-critical-bg)',
                                color: 'var(--yesson-status-critical-fg)',
                              }
                            : undefined
                      }
                    >
                      {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
                      {line.text || ' '}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div
              className="flex flex-1 items-center justify-center text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Select a snapshot to preview or restore.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
