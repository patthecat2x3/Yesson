import { IconButton, pushEscapeHandler, Select, Tooltip } from '@yesson/ui';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  PanelLeft,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  diffIsoDays,
  formatShortDate,
  formatTime,
  formatWeekday,
  getTodayIso,
  getZonedDateParts,
} from '../lib/i18n/formatters';
import { type I18nContextValue, useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import {
  type BlockVisualDiff,
  computeBlockVisualDiffs,
  computeInlineTokenDiff,
  type InlineDiffToken,
} from '../lib/inline-diff';
import type { PageIcon, PageSnapshotEntry } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

type GroupIntervalKey = '1m' | '10m' | '1h' | '1d';

const GROUP_OPTIONS: ReadonlyArray<{ value: GroupIntervalKey; label: MessageKey; ms: number }> = [
  { value: '1m', label: 'history.groupBy1m', ms: 60_000 },
  { value: '10m', label: 'history.groupBy10m', ms: 600_000 },
  { value: '1h', label: 'history.groupBy1h', ms: 3_600_000 },
  { value: '1d', label: 'history.groupBy1d', ms: 86_400_000 },
];

function formatVersionTimestamp(
  iso: string,
  { formatPrefs, timezone, t }: I18nContextValue,
): string {
  const savedAt = new Date(iso);
  if (Number.isNaN(savedAt.getTime())) return iso;
  const time = formatTime(savedAt, formatPrefs, 'compact');
  const daysAgo = diffIsoDays(getZonedDateParts(savedAt, timezone).date, getTodayIso(timezone));
  if (daysAgo === 0) return t('time.todayAt', { time });
  if (daysAgo === 1) return t('time.yesterdayAt', { time });
  const date =
    daysAgo > 1 && daysAgo < 7
      ? formatWeekday(savedAt, formatPrefs)
      : formatShortDate(savedAt, formatPrefs);
  return t('time.dateAt', { date, time });
}

function InlineDiffText({ tokens }: { tokens: readonly InlineDiffToken[] }) {
  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.kind === 'removed') {
          return (
            <span
              key={idx}
              data-diff-kind="removed"
              className="rounded-[2px] line-through opacity-75"
              style={{
                color: 'var(--yesson-color-purple)',
                textDecorationColor: 'var(--yesson-color-purple)',
              }}
            >
              {tok.text}
            </span>
          );
        }
        if (tok.kind === 'added') {
          return (
            <span
              key={idx}
              data-diff-kind="added"
              className="rounded-[3px] px-0.5"
              style={{
                backgroundColor: 'var(--yesson-bg-purple)',
                color: 'var(--yesson-text)',
              }}
            >
              {tok.text}
            </span>
          );
        }
        return <span key={idx}>{tok.text}</span>;
      })}
    </>
  );
}

function renderFormattedBlock(block: BlockVisualDiff, showDiff: boolean) {
  const content = showDiff ? <InlineDiffText tokens={block.tokens} /> : block.rawText;
  switch (block.blockType) {
    case 'h1':
      return <h2 className="text-2xl font-bold leading-snug">{content}</h2>;
    case 'h2':
      return <h3 className="text-xl font-semibold leading-snug">{content}</h3>;
    case 'h3':
      return <h4 className="text-base font-semibold leading-snug">{content}</h4>;
    case 'quote':
      return (
        <blockquote
          className="border-l-2 pl-3.5 text-[15px] leading-relaxed"
          style={{ borderColor: 'var(--yesson-border-strong)' }}
        >
          {content}
        </blockquote>
      );
    case 'bullet':
      return (
        <div className="flex items-start gap-2.5 pl-1 text-[15px] leading-relaxed">
          <span
            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full opacity-70"
            style={{ backgroundColor: 'var(--yesson-text)' }}
          />
          <div className="min-w-0 flex-1">{content}</div>
        </div>
      );
    default:
      return <p className="text-[15px] leading-relaxed">{content}</p>;
  }
}

export interface VersionHistoryViewProps {
  pageTitle: string;
  pageIcon: PageIcon | null;
  authorName: string;
  snapshots: readonly PageSnapshotEntry[];
  currentMarkdown: string;
  isLocked: boolean;
  initialFocusSnapshotId?: string | null | undefined;
  onSelectSnapshot?: ((snapshot: PageSnapshotEntry) => void) | undefined;
  onSaveSnapshot: (label?: string) => void;
  onRestoreSnapshot: (snapshot: PageSnapshotEntry) => void;
  onClose: () => void;
}

/**
 * 1:1 Notion Desktop Full-Viewport Version History View:
 * - Left collapsible `#202020` timeline sidebar (`Group by 1m`, hover bookmark & `>`, author dot)
 * - Right full-width `#191919` formatted page preview with inline visual diff
 * - Top bar (`Timestamp` + `Current version` pill | solid blue `Begin restore` + `✕`)
 * - Bottom-center floating `1 / N changes  ∧  ∨` stepper scrolling smoothly to changed blocks
 */
export function VersionHistoryView({
  pageTitle,
  pageIcon,
  authorName,
  snapshots,
  currentMarkdown,
  isLocked,
  initialFocusSnapshotId = null,
  onSelectSnapshot,
  onSaveSnapshot,
  onRestoreSnapshot,
  onClose,
}: VersionHistoryViewProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [groupBy, setGroupBy] = useState<GroupIntervalKey>('1m');
  const [selectedId, setSelectedId] = useState<string | null>(
    initialFocusSnapshotId ?? snapshots[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff');
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [activeChangeIdx, setActiveChangeIdx] = useState(0);

  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSelectSnapshotRef = useRef(onSelectSnapshot);
  onSelectSnapshotRef.current = onSelectSnapshot;
  const changedBlockRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    return pushEscapeHandler(`version-history-view-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId]);

  useEffect(() => {
    if (initialFocusSnapshotId && snapshots.some((s) => s.id === initialFocusSnapshotId)) {
      setSelectedId(initialFocusSnapshotId);
    }
  }, [initialFocusSnapshotId, snapshots]);

  const groupedSnapshots = useMemo(() => {
    const windowMs = GROUP_OPTIONS.find((o) => o.value === groupBy)?.ms ?? 60_000;
    const out: PageSnapshotEntry[] = [];
    let lastBucket = -1;
    for (let i = 0; i < snapshots.length; i += 1) {
      const snap = snapshots[i]!;
      const ts = new Date(snap.createdAt).getTime();
      const bucket = Number.isNaN(ts) ? i : Math.floor(ts / windowMs);
      // Always keep newest, baseline oldest, and labeled checkpoints even inside the same bucket
      if (i === 0 || i === snapshots.length - 1 || Boolean(snap.label) || bucket !== lastBucket) {
        out.push(snap);
        lastBucket = bucket;
      }
    }
    return out;
  }, [snapshots, groupBy]);

  const selectedSnapshot =
    snapshots.find((s) => s.id === selectedId) ?? groupedSnapshots[0] ?? snapshots[0] ?? null;

  const isLatestSnapshot = Boolean(
    selectedSnapshot && snapshots[0] && selectedSnapshot.id === snapshots[0].id,
  );

  // True when the selected snapshot is the latest AND matches the live document verbatim
  const isExactCurrentVersion = Boolean(
    isLatestSnapshot &&
    selectedSnapshot &&
    !selectedSnapshot.pendingDetail &&
    selectedSnapshot.markdown === currentMarkdown &&
    (selectedSnapshot.title || t('common.untitled')) === (pageTitle || t('common.untitled')),
  );

  // Preceding revision so viewing the exact current version highlights what changed in it (Notion Screenshot 3 parity)
  const previousSnapshot = useMemo(() => {
    if (!selectedSnapshot) return null;
    const idx = snapshots.findIndex((s) => s.id === selectedSnapshot.id);
    if (idx < 0 || idx + 1 >= snapshots.length) return null;
    return snapshots[idx + 1] ?? null;
  }, [selectedSnapshot, snapshots]);

  useEffect(() => {
    if (selectedSnapshot?.pendingDetail) {
      onSelectSnapshotRef.current?.(selectedSnapshot);
    } else if (isExactCurrentVersion && previousSnapshot?.pendingDetail) {
      onSelectSnapshotRef.current?.(previousSnapshot);
    }
  }, [selectedSnapshot, isExactCurrentVersion, previousSnapshot]);

  const titleDiffTokens = useMemo(() => {
    if (!selectedSnapshot || selectedSnapshot.pendingDetail) return [];
    const snapTitle = selectedSnapshot.title || t('common.untitled');
    const curTitle = pageTitle || t('common.untitled');
    if (isExactCurrentVersion && previousSnapshot && !previousSnapshot.pendingDetail) {
      const prevTitle = previousSnapshot.title || t('common.untitled');
      if (prevTitle === snapTitle) return [{ kind: 'same' as const, text: snapTitle }];
      return computeInlineTokenDiff(prevTitle, snapTitle);
    }
    if (snapTitle === curTitle) return [{ kind: 'same' as const, text: snapTitle }];
    return computeInlineTokenDiff(snapTitle, curTitle);
  }, [selectedSnapshot, pageTitle, isExactCurrentVersion, previousSnapshot, t]);

  const titleHasDiff = useMemo(
    () => titleDiffTokens.some((t) => t.kind !== 'same'),
    [titleDiffTokens],
  );

  const blockDiffs = useMemo(() => {
    if (!selectedSnapshot || selectedSnapshot.pendingDetail) return [];
    // When viewing the exact current version, diff previous -> current so recent edits highlight cleanly (1:1 Notion).
    // When viewing an older version or unsaved live edits, diff selected -> current so users see what restore changes.
    if (isExactCurrentVersion && previousSnapshot && !previousSnapshot.pendingDetail) {
      return computeBlockVisualDiffs(previousSnapshot.markdown, selectedSnapshot.markdown);
    }
    return computeBlockVisualDiffs(selectedSnapshot.markdown, currentMarkdown);
  }, [selectedSnapshot, currentMarkdown, isExactCurrentVersion, previousSnapshot]);

  const previewBlocks = useMemo(() => {
    if (!selectedSnapshot || selectedSnapshot.pendingDetail) return [];
    return computeBlockVisualDiffs(selectedSnapshot.markdown, selectedSnapshot.markdown);
  }, [selectedSnapshot]);

  const changedIndices = useMemo(() => {
    const indices: number[] = [];
    if (titleHasDiff) indices.push(-1);
    for (const b of blockDiffs) {
      if (b.kind !== 'unchanged') {
        indices.push(b.blockIndex);
      }
    }
    return indices;
  }, [blockDiffs, titleHasDiff]);

  useEffect(() => {
    setActiveChangeIdx(0);
  }, [selectedSnapshot?.id, viewMode]);

  const focusedChangeBlockKey =
    changedIndices.length > 0
      ? changedIndices[Math.min(activeChangeIdx, changedIndices.length - 1)]
      : null;

  const stepToChange = (nextIdx: number) => {
    if (changedIndices.length === 0) return;
    const wrapped = (nextIdx + changedIndices.length) % changedIndices.length;
    setActiveChangeIdx(wrapped);
    const key = changedIndices[wrapped];
    if (key !== undefined) {
      const el = changedBlockRefs.current.get(key);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleSaveCheckpoint = () => {
    const trimmed = checkpointLabel.trim();
    onSaveSnapshot(trimmed.length > 0 ? trimmed : undefined);
    setCheckpointLabel('');
  };

  const activeBlocks = viewMode === 'diff' ? blockDiffs : previewBlocks;

  return (
    <div
      data-testid="page-history-drawer"
      data-view-mode="full-viewport"
      className="flex h-full min-h-0 flex-1 overflow-hidden"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Left Collapsible #202020 Version Timeline Sidebar */}
      {timelineOpen && (
        <aside
          data-testid="version-history-timeline"
          aria-label={t('history.versionHistoryTimeline')}
          className="flex w-[256px] shrink-0 flex-col border-r select-none"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          {/* Timeline Header */}
          <div className="flex items-start justify-between gap-2 px-3.5 pt-3 pb-2">
            <div className="min-w-0">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('common.versionHistory')}
              </div>
              <div
                className="mt-0.5 truncate text-[13.5px] font-semibold"
                style={{ color: 'var(--yesson-text)' }}
              >
                {pageTitle || t('common.untitled')}
              </div>
            </div>
            <Tooltip content={t('history.hideTimeline')} side="right" asChild>
              <IconButton
                data-testid="history-toggle-timeline"
                aria-label={t('history.hideVersionHistoryTimeline')}
                onClick={() => setTimelineOpen(false)}
              >
                <PanelLeft size={15} className="opacity-70" />
              </IconButton>
            </Tooltip>
          </div>

          {/* Grouping Dropdown + Compact Named Checkpoint Bar */}
          <div className="space-y-2 px-3 pb-2.5">
            <div className="w-[132px]">
              <Select
                aria-label={t('history.groupVersionsByInterval')}
                data-testid="history-group-by-select"
                size="sm"
                value={groupBy}
                onValueChange={(v) => setGroupBy(v as GroupIntervalKey)}
                options={GROUP_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={checkpointLabel}
                onChange={(e) => setCheckpointLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveCheckpoint();
                  }
                }}
                data-testid="history-checkpoint-label-input"
                aria-label={t('history.nameAVersionCheckpoint')}
                placeholder={t('history.saveCheckpoint')}
                maxLength={120}
                className="h-7 min-w-0 flex-1 rounded-[6px] border bg-transparent px-2 text-[12px] outline-none"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
              <Tooltip content={t('history.saveNamedCheckpoint')} side="bottom" asChild>
                <button
                  type="button"
                  data-testid="history-save-snapshot-btn"
                  aria-label={t('history.saveCheckpoint2')}
                  onClick={handleSaveCheckpoint}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium yesson-hover cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <Plus size={12} />
                  <span>{t('common.save')}</span>
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Chronological Revision List */}
          <div
            className="flex-1 overflow-y-auto border-t"
            style={{ borderColor: 'var(--yesson-border-subtle)' }}
          >
            {groupedSnapshots.length === 0 ? (
              <div
                className="px-4 py-6 text-center text-xs leading-relaxed"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('history.noVersionsCapturedYetEditsAre')}
              </div>
            ) : (
              <div className="divide-y divide-[var(--yesson-border-subtle)]">
                {groupedSnapshots.map((snap) => {
                  const active = selectedSnapshot?.id === snap.id;
                  const sourceLabel = snap.source === 'server' ? `${authorName}` : authorName;
                  return (
                    <button
                      key={snap.id}
                      type="button"
                      data-testid={`history-snapshot-${snap.version}`}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => {
                        setSelectedId(snap.id);
                        if (snap.pendingDetail) {
                          onSelectSnapshot?.(snap);
                        }
                      }}
                      className="group flex w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors yesson-hover cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--yesson-bg-active)' : undefined,
                        borderColor: 'var(--yesson-border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-[12.5px] font-medium"
                          style={{ color: 'var(--yesson-text)' }}
                        >
                          {formatVersionTimestamp(snap.createdAt, i18n)}
                        </span>
                        <span
                          className={`flex shrink-0 items-center gap-1 transition-opacity ${
                            active ? 'opacity-80' : 'opacity-0 group-hover:opacity-75'
                          }`}
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <Bookmark size={12.5} />
                          <ChevronRight size={13} />
                        </span>
                      </div>

                      {snap.label && (
                        <div
                          className="truncate text-[11.5px] font-medium"
                          style={{ color: 'var(--yesson-accent)' }}
                        >
                          {snap.label}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 text-[11.5px]">
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: 'var(--yesson-color-purple)' }}
                        />
                        <span className="truncate" style={{ color: 'var(--yesson-text-muted)' }}>
                          {sourceLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Right Full-Width #191919 Preview & Inline Visual Diff Canvas */}
      <div
        data-testid="version-history-preview"
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--yesson-bg)' }}
      >
        {/* Top 44px Version Action Bar */}
        <header
          className="flex h-[var(--yesson-topbar-height)] shrink-0 items-center justify-between gap-3 px-4 select-none"
          style={{ backgroundColor: 'var(--yesson-bg)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            {!timelineOpen && (
              <Tooltip content={t('history.showTimeline')} side="bottom" asChild>
                <IconButton
                  data-testid="history-toggle-timeline"
                  aria-label={t('history.showVersionHistoryTimeline')}
                  onClick={() => setTimelineOpen(true)}
                >
                  <PanelLeft size={15} className="opacity-75" />
                </IconButton>
              </Tooltip>
            )}

            <span className="truncate text-[13.5px] font-medium">
              {selectedSnapshot
                ? formatVersionTimestamp(selectedSnapshot.createdAt, i18n)
                : t('history.currentVersion')}
            </span>

            {(isLatestSnapshot || !selectedSnapshot) && (
              <span
                data-testid="history-current-version-badge"
                className="shrink-0 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--yesson-bg-active)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {t('history.currentVersion')}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Subtle Diff / Preview switch */}
            <div
              className="flex items-center gap-0.5 rounded-[6px] border p-0.5 text-[11.5px]"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <button
                type="button"
                data-testid="history-mode-diff"
                aria-pressed={viewMode === 'diff'}
                onClick={() => setViewMode('diff')}
                className="rounded-[4px] px-2 py-0.5 font-medium cursor-pointer"
                style={
                  viewMode === 'diff'
                    ? {
                        backgroundColor: 'var(--yesson-bg-active)',
                        color: 'var(--yesson-text)',
                      }
                    : { color: 'var(--yesson-text-muted)' }
                }
              >
                {t('history.diff')}
              </button>
              <button
                type="button"
                data-testid="history-mode-preview"
                aria-pressed={viewMode === 'preview'}
                onClick={() => setViewMode('preview')}
                className="rounded-[4px] px-2 py-0.5 font-medium cursor-pointer"
                style={
                  viewMode === 'preview'
                    ? {
                        backgroundColor: 'var(--yesson-bg-active)',
                        color: 'var(--yesson-text)',
                      }
                    : { color: 'var(--yesson-text-muted)' }
                }
              >
                {t('history.preview')}
              </button>
            </div>

            <Tooltip
              content={
                isLocked
                  ? t('history.unlockPageToRestoreAVersion')
                  : isExactCurrentVersion
                    ? t('history.alreadyOnTheCurrentVersion')
                    : !selectedSnapshot
                      ? t('history.selectASavedVersionToRestore')
                      : t('history.restoreThisVersionUndoableWithCtrl')
              }
              side="bottom"
            >
              <button
                type="button"
                data-testid="history-restore-btn"
                disabled={
                  isLocked ||
                  isExactCurrentVersion ||
                  !selectedSnapshot ||
                  Boolean(selectedSnapshot.pendingDetail)
                }
                onClick={() => {
                  if (selectedSnapshot) onRestoreSnapshot(selectedSnapshot);
                }}
                className="flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-3 text-[12.5px] font-medium disabled:opacity-45 cursor-pointer transition-opacity"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                <RotateCcw size={13} />
                <span>{t('history.beginRestore')}</span>
              </button>
            </Tooltip>

            <Tooltip content={t('history.closeVersionHistory2')} side="bottom" asChild>
              <IconButton
                data-testid="history-close-btn"
                aria-label={t('history.closeVersionHistory')}
                onClick={onClose}
              >
                <X size={16} className="opacity-75" />
              </IconButton>
            </Tooltip>
          </div>
        </header>

        {/* Full-Width Formatted Page Preview with Inline Visual Diff */}
        <div className="flex-1 overflow-y-auto px-8 pt-10 pb-24">
          {selectedSnapshot?.pendingDetail ? (
            <div
              data-testid="history-loading-detail"
              className="mx-auto flex max-w-[760px] items-center justify-center py-20 text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('history.loadingVersionSnapshot')}
            </div>
          ) : (
            <article
              data-testid={viewMode === 'diff' ? 'history-diff-view' : 'history-rendered-preview'}
              className="mx-auto max-w-[760px] space-y-4"
            >
              {pageIcon && (
                <div className="mb-2 text-5xl leading-none">
                  <PageIconDisplay icon={pageIcon} size="xl" />
                </div>
              )}

              {/* Page Title with optional inline diff + blue focus border */}
              <div
                ref={(el) => {
                  if (el) changedBlockRefs.current.set(-1, el);
                  else changedBlockRefs.current.delete(-1);
                }}
                data-change-focused={focusedChangeBlockKey === -1 ? 'true' : 'false'}
                className="rounded-[4px] px-2 py-1.5 -mx-2 transition-colors"
                style={
                  viewMode === 'diff' && titleHasDiff && focusedChangeBlockKey === -1
                    ? { border: '1.5px solid var(--yesson-accent-bg)' }
                    : undefined
                }
              >
                <h1 className="text-[36px] font-bold leading-[1.2] tracking-[-0.02em]">
                  {viewMode === 'diff' && titleHasDiff ? (
                    <InlineDiffText tokens={titleDiffTokens} />
                  ) : (
                    selectedSnapshot?.title || pageTitle || t('common.untitled')
                  )}
                </h1>
              </div>

              {/* Formatted Blocks */}
              {activeBlocks.length === 0 ? (
                <p className="text-sm italic" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('history.emptyPageContentInThisVersion')}
                </p>
              ) : (
                <div className="space-y-2.5 pt-2">
                  {activeBlocks.map((block) => {
                    const isChanged = viewMode === 'diff' && block.kind !== 'unchanged';
                    const isFocused = isChanged && focusedChangeBlockKey === block.blockIndex;
                    return (
                      <div
                        key={block.blockIndex}
                        ref={(el) => {
                          if (el && isChanged) {
                            changedBlockRefs.current.set(block.blockIndex, el);
                          } else {
                            changedBlockRefs.current.delete(block.blockIndex);
                          }
                        }}
                        data-diff-kind={block.kind}
                        data-change-focused={isFocused ? 'true' : 'false'}
                        className="rounded-[4px] px-2 py-1 -mx-2 transition-colors"
                        style={
                          isFocused ? { border: '1.5px solid var(--yesson-accent-bg)' } : undefined
                        }
                      >
                        {renderFormattedBlock(block, viewMode === 'diff')}
                      </div>
                    );
                  })}
                </div>
              )}
            </article>
          )}
        </div>

        {/* Bottom-Center Floating Change Stepper: 1 / N changes ∧ ∨ */}
        {viewMode === 'diff' && changedIndices.length > 0 && (
          <div
            data-testid="version-history-stepper"
            className="pointer-events-auto absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-[8px] border px-3 py-1.5 text-[12.5px] shadow-lg select-none"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text)',
            }}
          >
            <span className="tabular-nums font-medium">
              {t('history.minCountCount', {
                count: changedIndices.length,
                min: Math.min(activeChangeIdx + 1, changedIndices.length),
              })}
            </span>
            <div className="flex items-center gap-0.5">
              <Tooltip content={t('history.previousChange')} side="top" asChild>
                <button
                  type="button"
                  data-testid="version-history-prev-change"
                  aria-label={t('history.previousChange')}
                  onClick={() => stepToChange(activeChangeIdx - 1)}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                >
                  <ChevronUp size={14} />
                </button>
              </Tooltip>
              <Tooltip content={t('history.nextChange')} side="top" asChild>
                <button
                  type="button"
                  data-testid="version-history-next-change"
                  aria-label={t('history.nextChange')}
                  onClick={() => stepToChange(activeChangeIdx + 1)}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                >
                  <ChevronDown size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
