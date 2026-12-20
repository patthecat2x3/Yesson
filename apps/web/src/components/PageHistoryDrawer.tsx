import { computeLineDiff } from '@yesson/editor';
import { Clock, History, PlusCircle, RotateCcw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PageSnapshotEntry } from '../types/page';

export interface PageHistoryDrawerProps {
  snapshots: readonly PageSnapshotEntry[];
  currentMarkdown: string;
  isLocked: boolean;
  onSaveSnapshot: () => void;
  onRestoreSnapshot: (snapshot: PageSnapshotEntry) => void;
  onSwitchToUpdates?: (() => void) | undefined;
  onClose: () => void;
}

export function PageHistoryDrawer({
  snapshots,
  currentMarkdown,
  isLocked,
  onSaveSnapshot,
  onRestoreSnapshot,
  onSwitchToUpdates,
  onClose,
}: PageHistoryDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(snapshots[0]?.id ?? null);

  const selectedSnapshot =
    snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;

  const diffLines = useMemo(() => {
    if (!selectedSnapshot) return [];
    return computeLineDiff(selectedSnapshot.markdown, currentMarkdown);
  }, [selectedSnapshot, currentMarkdown]);

  return (
    <div
      data-testid="page-history-drawer"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l shadow-2xl"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2">
          <History size={15} className="opacity-75" />
          <h2 className="text-sm font-semibold">Version history</h2>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-mono"
            style={{ backgroundColor: 'var(--yesson-bg-active)', color: 'var(--yesson-text-muted)' }}
          >
            {snapshots.length}
          </span>
          {onSwitchToUpdates && (
            <button
              type="button"
              data-testid="history-switch-to-updates"
              onClick={onSwitchToUpdates}
              className="ml-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Updates
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="history-save-snapshot-btn"
            className="flex items-center gap-1 rounded border px-2.5 py-1 text-xs hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onSaveSnapshot}
          >
            <PlusCircle size={13} />
            Save snapshot
          </button>
          <button
            type="button"
            data-testid="history-close-btn"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Body: Left Snapshot Timeline + Right Diff Preview */}
      <div className="flex flex-1 min-h-0">
        <div
          className="w-52 shrink-0 overflow-y-auto border-r p-2 space-y-1"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {snapshots.length === 0 ? (
            <p className="p-3 text-xs opacity-60">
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
                    active
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 font-medium'
                      : 'hover:bg-neutral-500/10'
                  }`}
                  onClick={() => setSelectedId(snap.id)}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono">v{snap.version}</span>
                    <Clock size={11} className="opacity-55" />
                  </div>
                  <div className="truncate font-medium mt-0.5">{snap.title || 'Untitled'}</div>
                  <div className="text-[10px] opacity-60 mt-0.5">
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
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">
                    Diff: Snapshot v{selectedSnapshot.version} → Current
                  </div>
                  <div className="text-[11px] opacity-60">
                    Green = added since snapshot · Red = in snapshot (will be restored)
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="history-restore-btn"
                  disabled={isLocked}
                  title={isLocked ? 'Unlock page to restore a snapshot' : 'Restore this version'}
                  className="flex shrink-0 items-center gap-1 rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                  onClick={() => onRestoreSnapshot(selectedSnapshot)}
                >
                  <RotateCcw size={13} />
                  Restore version
                </button>
              </div>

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
                      line.kind === 'added'
                        ? 'bg-green-500/15 text-green-700 dark:text-green-300'
                        : line.kind === 'removed'
                          ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                          : 'opacity-75'
                    }`}
                  >
                    {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
                    {line.text || ' '}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs opacity-60">
              Select a snapshot to inspect its diff and restore.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
