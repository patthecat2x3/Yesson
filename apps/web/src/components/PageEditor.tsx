import type { CollectionViewType } from '@yesson/contracts';
import {
  type Awareness,
  type BreadcrumbSegment,
  CALLOUT_ICON_PICKER_EVENT,
  type CalloutIconPickerEventDetail,
  computeGutterPosition,
  createYessonExtensions,
  defaultSyncedBlockRegistry,
  docToMarkdown,
  docToStandaloneHtml,
  Editor,
  type EmojiPickerState,
  extractBlockChildrenForPage,
  extractSuggestionsFromDoc,
  findBlockById,
  type FindReplaceState,
  getEmojiPickerState,
  getFindReplaceState,
  getMentionSuggestionState,
  getMultiBlockSelectionState,
  getSlashMenuState,
  SLASH_MENU_COMMANDS,
  setEditorLocalization,
  type JSONContent,
  type MentionKind,
  type MentionSuggestionState,
  type MultiBlockSelectionState,
  type NotionBackgroundColor,
  type NotionColorHue,
  type PresenceUser,
  seedSyntheticDocument,
  type SlashMenuState,
  stopYjsUndoCapturing,
  type SuggestionCardData,
  type SyncedBlockRegistry,
  TextSelection,
  type UploadedMediaAsset,
  Y,
} from '@yesson/editor';
import { Tooltip, useToast } from '@yesson/ui';
import { Database, GripVertical, LayoutTemplate, Plus, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_PAGE_TITLE_LENGTH } from '../hooks/usePagesController';
import { usePageTranslation } from '../hooks/usePageTranslation';
import { apiFetch } from '../lib/api-fetch';
import { useI18n } from '../lib/i18n/I18nProvider';
import { uploadWorkspaceMedia } from '../lib/local-blob-store';
import { areTestHooksEnabled } from '../lib/test-hooks';
import type { ClientBacklinkItem } from '../lib/link-graph';
import { loadLastUsedColor, saveLastUsedColor } from '../lib/shortcuts';
import {
  canAcceptSuggestionsWithLevel,
  canCommentWithLevel,
  canEditWithLevel,
  type ClientCommentAttachment,
  type ClientCommentThread,
  type ClientPermissionLevel,
  type PendingCommentDraft,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import {
  DEFAULT_PAGE_SETTINGS,
  type PageCover,
  type PageIcon,
  type PageSettingsState,
  type PageSnapshotEntry,
} from '../types/page';
import type { EditorViewSnapshot, PageEditorHandle } from '../types/workspace';
import { BacklinksBar } from './BacklinksBar';
import { CalloutIconPopover } from './blocks/CalloutIconPopover';
import { CodeBlockPortals } from './blocks/CodeBlockPortal';
import { type EquationAnchorRect, EquationPopover } from './blocks/EquationPopover';
import { HtmlBlockPortals } from './blocks/HtmlBlockPortal';
import { MediaBlockPortals } from './blocks/MediaBlockPortals';
import { SimpleTablePortals } from './blocks/SimpleTablePortal';
import { SyncedBlockPortals } from './blocks/SyncedBlockPortal';
import { TabsBlockPortals } from './blocks/TabsBlockPortal';
import {
  getInlineThreads,
  InlineCommentsMargin,
  PageDiscussionsSection,
  resolveInlineCommentsLayout,
} from './CommentsPanel';
import { PageTableOfContents } from './PageTableOfContents';
import { SuggestionsMargin } from './SuggestionsMargin';
import { BlockActionMenu, type WorkspacePageSummary } from './BlockActionMenu';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { FindReplaceBar } from './FindReplaceBar';
import { LinkToPagePickerPopover } from './LinkToPagePickerPopover';
import { buildMentionOptions, MentionDateEditPopover, MentionPopover } from './MentionPopover';
import { PageChrome } from './PageChrome';
import { PageHistoryDrawer } from './PageHistoryDrawer';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { SelectionToolbar } from './SelectionToolbar';
import { usePageCanvasSize } from '../hooks/usePageCanvasSize';
import { useResponsiveViewport } from '../hooks/useResponsiveViewport';
import { getSlashItemText, orderSlashItemsByCategory, SlashMenuPopover } from './SlashMenuPopover';
import { DatabaseBlockPortals } from '../features/databases/DatabaseBlockPortals';
import { ButtonBlockPortals } from './ButtonBlockPortals';
import { EmptyRowTemplatePicker, RowPropertyStack } from '../features/databases/RowPropertyStack';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';

export interface PageEditorProps {
  workspaceId?: string;
  apiBaseUrl?: string;
  pageId?: string;
  pageTitle?: string;
  onChangeTitle?: (title: string) => void;
  pageIcon?: PageIcon | null;
  onChangeIcon?: (icon: PageIcon | null) => void;
  pageCover?: PageCover | null;
  onChangeCover?: (cover: PageCover | null) => void;
  pageSettings?: PageSettingsState;
  onChangeSettings?: (patch: Partial<PageSettingsState>) => void;
  isLocked?: boolean;
  onToggleLock?: () => void;
  snapshots?: readonly PageSnapshotEntry[];
  onLoadSnapshots?: (() => void) | undefined;
  onLoadSnapshotDetail?: ((snapshotId: string) => void) | undefined;
  onSaveSnapshot?: (markdown: string, label?: string | null) => void;
  onRestoreSnapshot?: (snapshot: PageSnapshotEntry) => void;
  onDuplicatePage?: () => void;
  onCreateTranslatedCopy?: ((title: string, content: JSONContent[]) => void) | undefined;
  onOpenMoveModal?: () => void;
  onDeleteToTrash?: () => void;
  ancestors?: readonly BreadcrumbSegment[];
  pages?: readonly WorkspacePageSummary[];
  onNavigatePage?: (pageId: string) => void;
  onCreateChildPage?: (title: string, initialBlocks?: JSONContent[]) => string;
  onCreateFullPageDatabase?: (title: string) => { pageId: string; collectionId: string };
  onOpenDatabaseRowPage?: (
    collectionId: string,
    rowId: string,
    rowTitle: string,
    peekPreference: DatabasePeekPreference,
  ) => void;
  activePeekRowId?: string | null;
  onClosePeek?: (() => void) | undefined;
  onExpandFullPageDatabase?: ((collectionId: string) => void) | undefined;
  hideChrome?: boolean;
  databaseRowMeta?: { collectionId: string; rowId: string } | null | undefined;
  startOfWeek?: 'monday' | 'sunday' | undefined;
  onMoveBlocksToPage?: (targetPageId: string, blocks: JSONContent[]) => void;
  people?: readonly WorkspacePerson[];
  onScheduleReminder?: (input: {
    pageId: string;
    title: string;
    remindAtIso: string;
    blockUuid: string | null;
  }) => { id: string };
  onMentionPerson?: (person: WorkspacePerson, pageId: string, blockUuid: string | null) => void;
  highlightBlockUuid?: string | null;
  jumpBlockNonce?: number;
  ydoc?: Y.Doc;
  awareness?: Awareness | null;
  presenceUser?: PresenceUser | null;
  syncedBlockRegistry?: SyncedBlockRegistry;
  copiedSyncGroupId?: string | null;
  copiedSyncSourcePageId?: string | null;
  onCopyAndSync?: (syncGroupId: string) => void;
  backlinks?: readonly ClientBacklinkItem[];
  onOpenBacklink?: (pageId: string, blockUuid?: string | null) => void;
  onOpenBacklinkPeek?: (pageId: string) => void;
  localGraphOpen?: boolean;
  onToggleLocalGraph?: () => void;
  onDocumentMutated?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  compact?: boolean;
  editorTestId?: string;
  hideTopChromeControls?: boolean;
  editorHandleRef?: React.RefObject<PageEditorHandle | null> | undefined;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null> | undefined;
  initialViewState?: EditorViewSnapshot | null | undefined;
  onConsumeInitialViewState?: (() => void) | undefined;
  onStatsChange?: ((stats: { words: number; chars: number; blocks: number }) => void) | undefined;
  permissionLevel?: ClientPermissionLevel;
  suggestingMode?: boolean;
  onToggleSuggestingMode?: (() => void) | undefined;
  currentUser?: WorkspacePerson;
  commentThreads?: readonly ClientCommentThread[];
  onRequestInlineComment?: (
    draft: PendingCommentDraft,
    applyMark: (threadId: string) => void,
  ) => void;
  onCreatePageComment?: (
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onReplyComment?: (
    threadId: string,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onToggleCommentReaction?: (threadId: string, messageId: string, emoji: string) => void;
  onSetCommentThreadStatus?: (threadId: string, status: 'open' | 'resolved') => void;
  onSelectCommentThread?: (threadId: string) => void;
  /** The Comments panel already lists every thread, so the page margin does not repeat them. */
  commentsPanelOpen?: boolean;
  onCommentProperty?: (propertyId: string, propertyName: string) => void;
  onSuggestionAction?: (
    action: 'created' | 'accepted' | 'rejected',
    suggestion: SuggestionCardData,
  ) => void;
  onOpenTemplates?: (() => void) | undefined;
  onOpenImport?: (() => void) | undefined;
  onUserTyping?: (() => void) | undefined;
  onOpenUpdates?: (() => void) | undefined;
  enterAddsNewline?: boolean | undefined;
  onEditCommentMessage?:
    ((threadId: string, messageId: string, newBody: string) => void) | undefined;
  onDeleteCommentMessage?: ((threadId: string, messageId: string) => void) | undefined;
  historyOpenControlled?: boolean | undefined;
  onHistoryOpenChange?: ((open: boolean) => void) | undefined;
  historyLayoutMode?: 'docked' | 'overlay' | undefined;
  /** When true, host shell renders full-viewport VersionHistoryView instead of built-in drawer. */
  disableBuiltInHistoryDrawer?: boolean | undefined;
  verificationSlot?: React.ReactNode;
  isOffline?: boolean | undefined;
  deferEmptyContentSeed?: boolean | undefined;
  /** Defers Tiptap `new Editor(...)` by one animation frame so Side Peek shell renders immediately without a >50ms frame spike (PERF-003). */
  deferEditorMount?: boolean | undefined;
}

interface HoveredBlockInfo {
  blockId: string;
  top: number;
  left: number;
}

type DropIndicator =
  | {
      kind: 'horizontal';
      targetBlockId: string;
      placement: 'before' | 'after';
      top: number;
      left: number;
      width: number;
    }
  | {
      kind: 'vertical';
      targetBlockId: string;
      side: 'left' | 'right';
      top: number;
      left: number;
      height: number;
    };

interface MarqueeRect {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface ColumnDividerHandle {
  columnListPos: number;
  leftColIndex: number;
  top: number;
  left: number;
  height: number;
  listWidth: number;
  widths: number[];
}

const LAYOUT_WRAPPER_TYPES = new Set(['column-list', 'column', 'nested-block', 'nested-children']);

/**
 * O(1) native browser hit-test locating the deepest hoverable/draggable `[data-block-id]`
 * element recursively across top-level blocks, multi-column rows (col 1..6), toggles,
 * callouts, quotes, tabs, and `nestedChildren` — without scanning 5,000 blocks.
 */
function resolveBlockElementFromStack(
  pmEl: Element,
  stack: readonly Element[],
): HTMLElement | null {
  for (const el of stack) {
    if (!pmEl.contains(el) || el === pmEl) continue;
    const candidate = el.closest<HTMLElement>('[data-block-id]');
    if (!candidate || !pmEl.contains(candidate)) continue;

    // Skip pure layout wrappers so inner blocks inside columns / nestedChildren win
    const dataType = candidate.getAttribute('data-type') ?? '';
    if (LAYOUT_WRAPPER_TYPES.has(dataType)) continue;

    // For paragraphs inside list items, target the enclosing list item/list cleanly
    if (
      candidate.tagName === 'P' &&
      candidate.parentElement?.tagName === 'LI' &&
      candidate.parentElement.hasAttribute('data-block-id')
    ) {
      const parentList = candidate.closest<HTMLElement>('ul[data-block-id], ol[data-block-id]');
      if (parentList && pmEl.contains(parentList)) return parentList;
      return candidate.parentElement as HTMLElement;
    }

    // For paragraphs inside SimpleTable cells, target the table block itself
    const enclosingTable = candidate.closest<HTMLElement>(
      'table[data-type="simple-table"][data-block-id]',
    );
    if (enclosingTable && pmEl.contains(enclosingTable)) {
      return enclosingTable;
    }

    return candidate;
  }
  return null;
}

function findRecursiveBlockElementAtPoint(
  pmEl: Element,
  clientX: number,
  clientY: number,
  probeRightForGutter = true,
): HTMLElement | null {
  if (typeof document.elementsFromPoint !== 'function') return null;

  const direct = resolveBlockElementFromStack(pmEl, document.elementsFromPoint(clientX, clientY));
  if (direct) return direct;

  if (probeRightForGutter) {
    // Probe right into the block when hovering in the left margin OR the 48px gap between columns
    for (const dx of [24, 48, 64]) {
      const probed = resolveBlockElementFromStack(
        pmEl,
        document.elementsFromPoint(clientX + dx, clientY),
      );
      if (probed) return probed;
    }
  }
  return null;
}

function isPureInlineTypingTransaction(tr: Editor['state']['tr']): boolean {
  if (!tr.docChanged || tr.steps.length !== 1) return false;
  const stepJson = tr.steps[0]?.toJSON() as
    | {
        stepType?: string;
        slice?: {
          openStart?: number;
          openEnd?: number;
          content?: Array<{ type?: string; marks?: Array<{ type?: string }> }>;
        };
      }
    | undefined;
  if (!stepJson || stepJson.stepType !== 'replace') return false;
  const slice = stepJson.slice;
  if (!slice || slice.openStart || slice.openEnd) return false;
  if (!slice.content || slice.content.length !== 1) return false;
  const first = slice.content[0];
  if (!first || first.type !== 'text') return false;
  if (first.marks?.some((m) => m.type === 'suggestionInsert' || m.type === 'suggestionDelete')) {
    return false;
  }
  return true;
}

declare global {
  interface Window {
    __YESSON_EDITOR_BENCH__?: {
      loadSyntheticBlocks: (count: number) => { blockCount: number; hydrateMs: number };
      getBlockCount: () => number;
      focusMiddleBlock: () => { blockIndex: number; pos: number };
      getTextAtMiddle: () => string;
      typeCharViaEditor: (ch: string) => void;
    };
  }
}

export function PageEditor({
  workspaceId,
  apiBaseUrl = '',
  pageId = 'page-default',
  pageTitle: controlledTitle,
  onChangeTitle,
  pageIcon: controlledIcon,
  onChangeIcon,
  pageCover: controlledCover,
  onChangeCover,
  pageSettings: controlledSettings,
  isLocked: controlledLocked,
  snapshots = [],
  onLoadSnapshots,
  onLoadSnapshotDetail,
  onSaveSnapshot,
  onRestoreSnapshot,
  ancestors,
  pages = [{ id: 'page-default', title: 'New page', icon: '📄' }],
  onNavigatePage,
  onCreateChildPage,
  onCreateFullPageDatabase,
  onOpenDatabaseRowPage,
  activePeekRowId = null,
  onClosePeek,
  onExpandFullPageDatabase,
  hideChrome = false,
  databaseRowMeta = null,
  startOfWeek = 'monday',
  onMoveBlocksToPage,
  people = [],
  onScheduleReminder,
  onMentionPerson,
  highlightBlockUuid = null,
  jumpBlockNonce = 0,
  ydoc: externalYdoc,
  awareness = null,
  presenceUser = null,
  syncedBlockRegistry = defaultSyncedBlockRegistry,
  copiedSyncGroupId = null,
  copiedSyncSourcePageId = null,
  onCopyAndSync,
  backlinks = [],
  onOpenBacklink,
  onOpenBacklinkPeek,
  onDocumentMutated,
  theme = 'light',
  compact = false,
  editorTestId = 'yesson-editor',
  editorHandleRef,
  scrollContainerRef,
  initialViewState = null,
  onConsumeInitialViewState,
  onStatsChange,
  permissionLevel = 'full_access',
  suggestingMode = false,
  onToggleSuggestingMode,
  currentUser,
  commentThreads = [],
  onRequestInlineComment,
  onCreatePageComment,
  onReplyComment,
  onToggleCommentReaction,
  onSetCommentThreadStatus,
  onSelectCommentThread,
  commentsPanelOpen = false,
  onCommentProperty,
  onSuggestionAction,
  onCreateTranslatedCopy,
  onOpenTemplates,
  onOpenImport,
  onUserTyping,
  onOpenUpdates,
  enterAddsNewline = false,
  onEditCommentMessage,
  onDeleteCommentMessage,
  historyOpenControlled,
  onHistoryOpenChange,
  historyLayoutMode = 'overlay',
  disableBuiltInHistoryDrawer = false,
  verificationSlot,
  isOffline = false,
  deferEmptyContentSeed = false,
  deferEditorMount = false,
}: PageEditorProps) {
  const { formatPrefs, t, tSource } = useI18n();
  // Read by the mount/load effect, which must not rerun when the language changes
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    setEditorLocalization({
      translateText: tSource,
      commandLabels: new Map(
        SLASH_MENU_COMMANDS.map((c) => [c.id, getSlashItemText(c, t, tSource).label]),
      ),
    });
  }, [t, tSource]);
  const canEdit = canEditWithLevel(permissionLevel);
  const canComment = canCommentWithLevel(permissionLevel);
  const canAcceptSuggestions = canAcceptSuggestionsWithLevel(permissionLevel);
  const [suggestions, setSuggestions] = useState<SuggestionCardData[]>([]);
  const [readOnlySelection, setReadOnlySelection] = useState<{
    from: number;
    to: number;
    text: string;
  } | null>(null);
  const knownSuggestionIdsRef = useRef<Set<string>>(new Set());
  const onSuggestionActionRef = useRef(onSuggestionAction);
  onSuggestionActionRef.current = onSuggestionAction;
  const deferEmptyContentSeedRef = useRef(deferEmptyContentSeed);
  deferEmptyContentSeedRef.current = deferEmptyContentSeed;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasSize = usePageCanvasSize(containerRef);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const { pushToast } = useToast();
  const dbStore = useDatabaseStore();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [, setTick] = useState(0);
  const [localTitle, setLocalTitle] = useState('');
  const [localIcon, setLocalIcon] = useState<PageIcon | null>(null);
  const [localCover, setLocalCover] = useState<PageCover | null>(null);
  const [localHistoryOpen, setLocalHistoryOpen] = useState(false);
  const historyOpen =
    historyOpenControlled !== undefined ? historyOpenControlled : localHistoryOpen;
  const setHistoryOpen = useCallback(
    (next: boolean) => {
      if (onHistoryOpenChange) {
        onHistoryOpenChange(next);
      } else {
        setLocalHistoryOpen(next);
      }
    },
    [onHistoryOpenChange],
  );
  const [discussionsRevealed, setDiscussionsRevealed] = useState(false);

  // Automatic periodic snapshots (every 5 minutes when markdown content changed).
  // Never runs synchronous `docToMarkdown(editor.getJSON())` on mount/page-switch (PERF-003).
  const lastAutoSnapshotMdRef = useRef<string | null>(null);
  const dirtySinceAutoSnapshotRef = useRef(false);
  const onSaveSnapshotRef = useRef(onSaveSnapshot);
  onSaveSnapshotRef.current = onSaveSnapshot;
  const onLoadSnapshotsRef = useRef(onLoadSnapshots);
  onLoadSnapshotsRef.current = onLoadSnapshots;

  useEffect(() => {
    if (historyOpen) {
      onLoadSnapshotsRef.current?.();
    }
  }, [historyOpen, pageId]);

  useEffect(() => {
    lastAutoSnapshotMdRef.current = snapshots[0]?.markdown ?? null;
    dirtySinceAutoSnapshotRef.current = false;
  }, [pageId, snapshots]);

  useEffect(() => {
    if (!editor || compact || !onSaveSnapshotRef.current) return;
    const timer = window.setInterval(
      () => {
        if (!editor || editor.isDestroyed || !onSaveSnapshotRef.current) return;
        if (!dirtySinceAutoSnapshotRef.current) return;
        const currentMd = docToMarkdown(editor.getJSON());
        dirtySinceAutoSnapshotRef.current = false;
        if (currentMd.trim().length > 0 && currentMd !== lastAutoSnapshotMdRef.current) {
          lastAutoSnapshotMdRef.current = currentMd;
          onSaveSnapshotRef.current(currentMd);
        }
      },
      5 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [editor, compact, pageId]);

  const pageTitle = controlledTitle ?? localTitle;
  const setPageTitle = onChangeTitle ?? setLocalTitle;
  const setPageTitleRef = useRef(setPageTitle);
  setPageTitleRef.current = setPageTitle;
  const pageIcon = controlledIcon !== undefined ? controlledIcon : localIcon;
  const setPageIcon = onChangeIcon ?? setLocalIcon;
  const pageCover = controlledCover !== undefined ? controlledCover : localCover;
  const setPageCover = onChangeCover ?? setLocalCover;
  const pageSettings = controlledSettings ?? DEFAULT_PAGE_SETTINGS;
  const isLocked = controlledLocked ?? false;
  const effectiveReadOnly = isLocked || !canEdit;

  // Local title draft + debounced commit eliminates per-keystroke App root re-renders
  // and full-workspace Y.Doc/link-index walks while preserving immediate local feedback (PERF-006).
  const [titleDraftState, setTitleDraftState] = useState<{ pageId: string; value: string }>(() => ({
    pageId,
    value: pageTitle,
  }));
  const titleDraft = titleDraftState.pageId === pageId ? titleDraftState.value : pageTitle;
  const titleDraftRef = useRef(titleDraft);
  titleDraftRef.current = titleDraft;
  const titleCommitTimerRef = useRef<number | null>(null);
  const titlePendingCommitRef = useRef<{ value: string; commit: (next: string) => void } | null>(
    null,
  );
  const lastTitlePageIdRef = useRef(pageId);

  const flushTitleCommit = useCallback(() => {
    if (titleCommitTimerRef.current !== null) {
      window.clearTimeout(titleCommitTimerRef.current);
      titleCommitTimerRef.current = null;
    }
    if (titlePendingCommitRef.current !== null) {
      const pending = titlePendingCommitRef.current;
      titlePendingCommitRef.current = null;
      pending.commit(pending.value);
    }
  }, []);

  const handleTitleDraftChange = useCallback(
    (nextRaw: string) => {
      const cleaned = nextRaw.replace(/\r?\n/g, '').slice(0, MAX_PAGE_TITLE_LENGTH);
      setTitleDraftState({ pageId, value: cleaned });
      titlePendingCommitRef.current = { value: cleaned, commit: setPageTitleRef.current };
      if (titleCommitTimerRef.current !== null) {
        window.clearTimeout(titleCommitTimerRef.current);
      }
      titleCommitTimerRef.current = window.setTimeout(() => {
        titleCommitTimerRef.current = null;
        const pending = titlePendingCommitRef.current;
        titlePendingCommitRef.current = null;
        if (pending !== null) {
          pending.commit(pending.value);
        }
      }, 100);
    },
    [pageId],
  );

  useEffect(() => {
    if (lastTitlePageIdRef.current !== pageId) {
      if (titlePendingCommitRef.current !== null) {
        flushTitleCommit();
      }
      lastTitlePageIdRef.current = pageId;
      return;
    }
    // Only pull external updates on the same page when no local keystroke commit is pending
    if (titlePendingCommitRef.current === null && pageTitle !== titleDraftRef.current) {
      setTitleDraftState({ pageId, value: pageTitle });
    }
  }, [flushTitleCommit, pageId, pageTitle]);

  useEffect(() => {
    return () => {
      flushTitleCommit();
    };
  }, [flushTitleCommit]);

  useEffect(() => {
    setDiscussionsRevealed(false);
  }, [pageId]);

  const MAX_TITLE_TEXTAREA_HEIGHT_PX = 240;
  const lastMeasuredTitleLenRef = useRef<number>(titleDraft.length);
  const titleHeightRafRef = useRef<number | null>(null);
  const titleHeightNeedsShrinkRef = useRef(false);

  // Reflow-free auto-grow for title textarea: size once on page/layout change and
  // coalesce height adjustments in a single rAF so keystrokes NEVER trigger synchronous
  // layout/reflow (PERF-006).
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    let innerRafId: number | null = null;
    const syncHeight = () => {
      if (!el.isConnected) return;
      if (el.style.height) {
        el.style.height = 'auto';
      }
      const sh = el.scrollHeight;
      if (sh > el.clientHeight || el.style.height) {
        const nextHeight = Math.min(sh, MAX_TITLE_TEXTAREA_HEIGHT_PX);
        el.style.height = `${nextHeight}px`;
        el.style.overflowY = sh > MAX_TITLE_TEXTAREA_HEIGHT_PX ? 'auto' : 'hidden';
      }
      lastMeasuredTitleLenRef.current = el.value.length;
    };
    const outerRafId = window.requestAnimationFrame(() => {
      if (deferEditorMountRef.current) {
        innerRafId = window.requestAnimationFrame(syncHeight);
      } else {
        syncHeight();
      }
    });
    return () => {
      window.cancelAnimationFrame(outerRafId);
      if (innerRafId !== null) window.cancelAnimationFrame(innerRafId);
    };
  }, [pageId, pageSettings.fullWidth, compact]);

  useEffect(() => {
    return () => {
      if (titleHeightRafRef.current !== null) {
        window.cancelAnimationFrame(titleHeightRafRef.current);
        titleHeightRafRef.current = null;
      }
    };
  }, []);

  const scheduleTitleHeightSync = useCallback((el: HTMLTextAreaElement, nextLen: number) => {
    const shrank = nextLen < lastMeasuredTitleLenRef.current;
    lastMeasuredTitleLenRef.current = nextLen;
    if (shrank) {
      titleHeightNeedsShrinkRef.current = true;
    }
    if (titleHeightRafRef.current !== null) return;
    titleHeightRafRef.current = window.requestAnimationFrame(() => {
      titleHeightRafRef.current = null;
      const shouldShrink = titleHeightNeedsShrinkRef.current;
      titleHeightNeedsShrinkRef.current = false;
      if (!el.isConnected) return;
      if (!shouldShrink && el.scrollHeight <= el.clientHeight) {
        return;
      }
      if (shouldShrink) {
        el.style.height = 'auto';
      }
      const sh = el.scrollHeight;
      const nextHeight = Math.min(sh, MAX_TITLE_TEXTAREA_HEIGHT_PX);
      el.style.height = `${nextHeight}px`;
      el.style.overflowY = sh > MAX_TITLE_TEXTAREA_HEIGHT_PX ? 'auto' : 'hidden';
    });
  }, []);

  const [findOpen, setFindOpen] = useState(false);
  const [openLinkTrigger, setOpenLinkTrigger] = useState(0);
  const [selectionPos, setSelectionPos] = useState<{ top: number; left: number } | null>(null);
  const [emojiState, setEmojiState] = useState<EmojiPickerState>({
    active: false,
    query: '',
    from: 0,
    to: 0,
    items: [],
  });
  const [emojiPos, setEmojiPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [emojiIdx, setEmojiIdx] = useState(0);

  const [mentionState, setMentionState] = useState<MentionSuggestionState>({
    active: false,
    trigger: null,
    query: '',
    from: 0,
    to: 0,
    isRemindMode: false,
    dismissedAtPos: null,
  });
  const [mentionPos, setMentionPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [mentionIdx, setMentionIdx] = useState(0);
  const [openRemindNonce, setOpenRemindNonce] = useState(0);

  const [slashState, setSlashState] = useState<SlashMenuState>({
    active: false,
    query: '',
    from: 0,
    to: 0,
    items: [],
    forcedFrom: null,
    focused: false,
  });
  const [slashPos, setSlashPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [slashIdx, setSlashIdx] = useState(0);

  const [findState, setFindState] = useState<FindReplaceState>({
    query: '',
    caseSensitive: false,
    matches: [],
    activeIndex: -1,
  });

  const [multiSel, setMultiSel] = useState<MultiBlockSelectionState>({
    selectedBlockIds: [],
    anchorBlockId: null,
    focusBlockId: null,
  });

  // Gutter hover (rAF-throttled + equality deduplicated), drag-and-drop, and block action menu
  const [hoveredBlock, setHoveredBlock] = useState<HoveredBlockInfo | null>(null);
  const hoveredBlockRef = useRef<HoveredBlockInfo | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);
  const marqueeDraggedRef = useRef(false);
  const [fileDropIndicator, setFileDropIndicator] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const fileDragDepthRef = useRef(0);

  const [actionMenu, setActionMenu] = useState<{
    blockIds: readonly string[];
    position: { top: number; left: number };
  } | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [columnDividers, setColumnDividers] = useState<ColumnDividerHandle[]>([]);
  const [resizingDividerIdx, setResizingDividerIdx] = useState<number | null>(null);
  const [editorFocused, setEditorFocused] = useState(false);
  const viewport = useResponsiveViewport();
  const isMobileRef = useRef(viewport.isMobile);
  isMobileRef.current = viewport.isMobile;

  // Real internal /link_to_page picker & click-to-edit @date/@remind popover
  const [linkToPagePicker, setLinkToPagePicker] = useState<{
    position: { top: number; left: number };
  } | null>(null);
  const [editingMention, setEditingMention] = useState<{
    pos: number;
    kind: MentionKind;
    dateIso: string | null;
    remindAt: string | null;
    position: { top: number; left: number };
  } | null>(null);

  // Anchored inline KaTeX Equation popover
  const [equationModal, setEquationModal] = useState<{
    pos: number;
    latex: string;
    displayMode: boolean;
    anchorRect: EquationAnchorRect;
  } | null>(null);

  // Anchored Callout Icon Picker popover (triggered by CalloutNode interactive icon button)
  const [calloutIconPicker, setCalloutIconPicker] = useState<CalloutIconPickerEventDetail | null>(
    null,
  );

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const onOpenCalloutPicker = (event: Event) => {
      const detail = (event as CustomEvent<CalloutIconPickerEventDetail>).detail;
      if (!detail) return;
      setCalloutIconPicker(detail);
    };
    mount.addEventListener(CALLOUT_ICON_PICKER_EVENT, onOpenCalloutPicker);
    return () => {
      mount.removeEventListener(CALLOUT_ICON_PICKER_EVENT, onOpenCalloutPicker);
    };
  }, []);

  const ancestorsRef = useRef<readonly BreadcrumbSegment[]>(
    ancestors ?? [
      { id: 'workspace', title: 'Yesson Workspace', icon: '🏠' },
      { id: pageId, title: pageTitle, icon: '📄' },
    ],
  );
  ancestorsRef.current = ancestors ?? [
    { id: 'workspace', title: 'Yesson Workspace', icon: '🏠' },
    { id: pageId, title: pageTitle, icon: '📄' },
  ];

  const onNavigateRef = useRef(onNavigatePage);
  onNavigateRef.current = onNavigatePage;

  const onDocumentMutatedRef = useRef(onDocumentMutated);
  onDocumentMutatedRef.current = onDocumentMutated;

  const suggestingModeRef = useRef(suggestingMode);
  suggestingModeRef.current = suggestingMode;

  const canCommentRef = useRef(canComment);
  canCommentRef.current = canComment;

  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const deferEditorMountRef = useRef(deferEditorMount);
  deferEditorMountRef.current = deferEditorMount;

  const showToast = useCallback(
    (msg: string) => {
      pushToast({ message: msg });
    },
    [pushToast],
  );
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  // Track fallback local blob: ObjectURLs per page so replaced/deleted media blocks and
  // editor unmount always call URL.revokeObjectURL (PERF-004).
  const createdObjectUrlsByPageRef = useRef<Map<string, Set<string>>>(new Map());
  const pageIdRef = useRef(pageId);
  pageIdRef.current = pageId;

  const pruneUnusedObjectUrlsForPage = useCallback((ed: Editor, targetPageId: string) => {
    const urls = createdObjectUrlsByPageRef.current.get(targetPageId);
    if (!urls || urls.size === 0) return;
    const referenced = new Set<string>();
    ed.state.doc.descendants((node) => {
      const src = node.attrs?.['src'];
      if (typeof src === 'string' && src.startsWith('blob:')) {
        referenced.add(src);
      }
      return true;
    });
    for (const url of urls) {
      if (!referenced.has(url)) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore revoke failures in non-browser environments
        }
        urls.delete(url);
      }
    }
    if (urls.size === 0) {
      createdObjectUrlsByPageRef.current.delete(targetPageId);
    }
  }, []);

  useEffect(() => {
    const urlsByPage = createdObjectUrlsByPageRef.current;
    return () => {
      for (const urls of urlsByPage.values()) {
        for (const url of urls) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore revoke failures
          }
        }
        urls.clear();
      }
      urlsByPage.clear();
    };
  }, []);

  const uploadMediaFile = useCallback(
    async (file: File): Promise<UploadedMediaAsset> => {
      return uploadWorkspaceMedia(file, { workspaceId, apiBaseUrl });
    },
    [apiBaseUrl, workspaceId],
  );
  const uploadMediaFileRef = useRef(uploadMediaFile);
  uploadMediaFileRef.current = uploadMediaFile;

  const unfurlExternalUrl = useCallback(
    async (url: string) => {
      const res = await apiFetch(`${apiBaseUrl}/internal/unfurl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!res.ok) {
        throw new Error(t('editor.unfurlFailedStatus', { status: String(res.status) }));
      }
      return (await res.json()) as {
        url: string;
        title: string | null;
        description: string | null;
        site_name: string | null;
        favicon_url: string | null;
        image_url: string | null;
        oembed: { embed_url?: string | null; title?: string | null; height?: number | null } | null;
      };
    },
    [apiBaseUrl, t],
  );

  const refreshColumnDividers = useCallback((ed: Editor) => {
    // Fast-path bailout: if the document contains zero multi-column blocks, avoid
    // calling `getBoundingClientRect()` and preserve the prior empty `[]` reference (PERF-006).
    let hasColumns = false;
    ed.state.doc.descendants((node) => {
      if (node.type.name === 'columnList' && node.childCount >= 2) {
        hasColumns = true;
        return false;
      }
      return !hasColumns;
    });
    if (!hasColumns) {
      setColumnDividers((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const container = containerRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const nextHandles: ColumnDividerHandle[] = [];

    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'columnList' && node.childCount >= 2) {
        const listDom = ed.view.nodeDOM(pos) as HTMLElement | null;
        if (listDom && listDom instanceof HTMLElement) {
          const listRect = listDom.getBoundingClientRect();
          const widths: number[] = [];
          const colEls = Array.from(listDom.children).filter(
            (c) => (c as HTMLElement).getAttribute('data-type') === 'column',
          ) as HTMLElement[];
          node.forEach((col) => widths.push(Number(col.attrs['width'] ?? 100 / node.childCount)));

          for (let i = 0; i < colEls.length - 1; i += 1) {
            const leftColRect = colEls[i]!.getBoundingClientRect();
            const rightColRect = colEls[i + 1]!.getBoundingClientRect();
            const gapCenter = (leftColRect.right + rightColRect.left) / 2;
            nextHandles.push({
              columnListPos: pos,
              leftColIndex: i,
              top: Math.min(leftColRect.top, rightColRect.top) - containerRect.top,
              left: gapCenter - containerRect.left,
              height: Math.max(28, leftColRect.height, rightColRect.height),
              listWidth: Math.max(100, listRect.width),
              widths,
            });
          }
        }
        return false;
      }
      return true;
    });
    setColumnDividers((prev) => {
      if (prev.length === 0 && nextHandles.length === 0) return prev;
      if (
        prev.length === nextHandles.length &&
        prev.every(
          (p, i) =>
            p.columnListPos === nextHandles[i]!.columnListPos &&
            p.leftColIndex === nextHandles[i]!.leftColIndex &&
            Math.abs(p.top - nextHandles[i]!.top) < 0.5 &&
            Math.abs(p.left - nextHandles[i]!.left) < 0.5 &&
            Math.abs(p.height - nextHandles[i]!.height) < 0.5 &&
            Math.abs(p.listWidth - nextHandles[i]!.listWidth) < 0.5,
        )
      ) {
        return prev;
      }
      return nextHandles;
    });
  }, []);

  const deferredLayoutScanTimerRef = useRef<number | null>(null);

  const syncUiFromEditor = useCallback(
    (ed: Editor, transaction?: Editor['state']['tr']) => {
      const pureInlineTyping = Boolean(
        transaction && !suggestingModeRef.current && isPureInlineTypingTransaction(transaction),
      );
      if (!pureInlineTyping) {
        setTick((n) => n + 1);
      }

      // Selection bubble toolbar position (only for non-empty text selections, never atom NodeSelections)
      const { from, to, empty } = ed.state.selection;
      if (!empty && ed.state.selection instanceof TextSelection) {
        try {
          const startCoords = ed.view.coordsAtPos(from);
          const endCoords = ed.view.coordsAtPos(to);
          setSelectionPos({
            top: Math.min(startCoords.top, endCoords.top),
            left: Math.min(startCoords.left, endCoords.left),
          });
        } catch {
          setSelectionPos((prev) => (prev === null ? prev : null));
        }
      } else {
        setSelectionPos((prev) => (prev === null ? prev : null));
      }

      // Inline :emoji: picker state
      const nextEmoji = getEmojiPickerState(ed.state);
      setEmojiState((prev) => (!prev.active && !nextEmoji.active ? prev : nextEmoji));
      if (nextEmoji.active) {
        setEmojiIdx((prev) => Math.min(prev, Math.max(0, nextEmoji.items.length - 1)));
        try {
          const coords = ed.view.coordsAtPos(nextEmoji.to);
          setEmojiPos({ top: coords.top, left: coords.left });
        } catch {
          // ignore
        }
      } else {
        setEmojiIdx((prev) => (prev === 0 ? prev : 0));
      }

      // Categorized fuzzy `/` Slash Menu state
      const nextSlash = getSlashMenuState(ed.state);
      setSlashState((prev) => (!prev.active && !nextSlash.active ? prev : nextSlash));
      if (nextSlash.active) {
        setSlashIdx((prev) => Math.min(prev, Math.max(0, nextSlash.items.length - 1)));
        try {
          const coords = ed.view.coordsAtPos(nextSlash.to);
          setSlashPos({ top: coords.top, left: coords.left });
        } catch {
          // ignore
        }
      } else {
        setSlashIdx((prev) => (prev === 0 ? prev : 0));
      }

      // Inline @ and [[ mention suggestion state
      const nextMention = getMentionSuggestionState(ed.state);
      setMentionState((prev) => (!prev.active && !nextMention.active ? prev : nextMention));
      if (nextMention.active) {
        try {
          const coords = ed.view.coordsAtPos(nextMention.to);
          setMentionPos({ top: coords.top, left: coords.left });
        } catch {
          // ignore
        }
      } else {
        setMentionIdx((prev) => (prev === 0 ? prev : 0));
      }

      // Find & Replace + Multi-block selection + Suggested Edits state
      const nextFind = getFindReplaceState(ed.state);
      setFindState((prev) =>
        prev.query === '' &&
        nextFind.query === '' &&
        prev.matches.length === 0 &&
        nextFind.matches.length === 0 &&
        prev.activeIndex === nextFind.activeIndex
          ? prev
          : nextFind,
      );
      const nextMultiSel = getMultiBlockSelectionState(ed.state);
      setMultiSel((prev) =>
        prev.selectedBlockIds.length === 0 && nextMultiSel.selectedBlockIds.length === 0
          ? prev
          : nextMultiSel,
      );
      if (!pureInlineTyping) {
        const isLargeHydrate =
          ed.state.doc.childCount >= 200 && Boolean(transaction?.getMeta('yjsInitialHydrate'));
        const runHeavyScans = () => {
          if (ed.isDestroyed) return;
          const nextSuggestions = extractSuggestionsFromDoc(ed.state.doc);
          setSuggestions((prev) =>
            prev.length === 0 && nextSuggestions.length === 0 ? prev : nextSuggestions,
          );
          for (const s of nextSuggestions) {
            if (!knownSuggestionIdsRef.current.has(s.id)) {
              knownSuggestionIdsRef.current.add(s.id);
              onSuggestionActionRef.current?.('created', s);
            }
          }
          refreshColumnDividers(ed);
          if (transaction?.docChanged) {
            pruneUnusedObjectUrlsForPage(ed, pageIdRef.current);
          }
        };
        if (isLargeHydrate) {
          if (deferredLayoutScanTimerRef.current !== null) {
            window.clearTimeout(deferredLayoutScanTimerRef.current);
          }
          deferredLayoutScanTimerRef.current = window.setTimeout(() => {
            deferredLayoutScanTimerRef.current = null;
            runHeavyScans();
          }, 120);
        } else {
          runHeavyScans();
        }
      }
    },
    [pruneUnusedObjectUrlsForPage, refreshColumnDividers],
  );
  const syncUiFromEditorRef = useRef(syncUiFromEditor);
  syncUiFromEditorRef.current = syncUiFromEditor;

  const presenceUserRef = useRef(presenceUser);
  presenceUserRef.current = presenceUser;
  const externalYdocRef = useRef(externalYdoc);
  externalYdocRef.current = externalYdoc;
  const editorTestIdRef = useRef(editorTestId);
  editorTestIdRef.current = editorTestId;

  const hasCollaborativeAwareness = Boolean(awareness);
  // In solo/targeted mode (`!hasCollaborativeAwareness`), keep the mounted Tiptap `Editor` instance
  // alive across page switches and swap Yjs documents in-place via `rebindYjsDocument` (PERF-003).
  // In collaborative awareness mode, recreate cleanly when `awareness` or `externalYdoc` changes.
  const editorMountYdocDep = hasCollaborativeAwareness ? externalYdoc : null;

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let cancelled = false;
    let mountRafId: number | null = null;
    let postMountRafId: number | null = null;
    let instance: Editor | null = null;
    let ownsYdoc = false;
    let ownedYdoc: Y.Doc | null = null;
    let handleFocus: (() => void) | null = null;
    let handleBlur: (() => void) | null = null;
    const isPrimaryBenchEditor = editorTestIdRef.current === 'yesson-editor';

    const mountEditorNow = () => {
      if (cancelled) return;
      const initialYdocProp = externalYdocRef.current;
      ownsYdoc = !initialYdocProp;
      const ydoc = initialYdocProp ?? new Y.Doc();
      if (ownsYdoc) {
        ownedYdoc = ydoc;
      }
      const hasInitialContent =
        deferEmptyContentSeedRef.current || ydoc.getXmlFragment('prosemirror').length > 0;
      const initUser = currentUserRef.current;

      const created = new Editor({
        element: el,
        editorProps: {
          attributes: {
            'aria-label': tRef.current('databases.pageContent'),
            'aria-multiline': 'true',
          },
        },
        extensions: createYessonExtensions({
          ydoc,
          awareness,
          presenceUser: presenceUserRef.current,
          undoCaptureTimeout: 150,
          syncedBlockRegistry,
          getBreadcrumbAncestors: () => ancestorsRef.current,
          onBreadcrumbNavigate: (targetId) => onNavigateRef.current?.(targetId),
          onUploadFile: (file) => uploadMediaFileRef.current(file),
          onPasteNotice: (msg) => showToastRef.current(msg),
          initialSuggesting:
            suggestingModeRef.current && canCommentRef.current && !isLockedRef.current,
          ...(initUser ? { suggestionAuthor: { id: initUser.id, name: initUser.name } } : {}),
        }),
        ...(hasInitialContent
          ? {}
          : {
              content: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [] }],
              },
            }),
        onTransaction: ({ editor: ed, transaction }) => {
          syncUiFromEditorRef.current(ed, transaction);
          if (transaction.docChanged && !transaction.getMeta('yjsInitialHydrate')) {
            dirtySinceAutoSnapshotRef.current = true;
            onDocumentMutatedRef.current?.();
          }
        },
      });
      instance = created;

      // Expose live browser 5k-block typing FPS benchmark hook only for the primary editor
      // and strictly behind DEV / VITE_ENABLE_TEST_HOOKS / VITE_ENABLE_BENCH (BUG-004, BUG-042).
      if (isPrimaryBenchEditor && areTestHooksEnabled()) {
        window.__YESSON_EDITOR_BENCH__ = {
          loadSyntheticBlocks: (count: number) => {
            const t0 = performance.now();
            const synthetic = seedSyntheticDocument(count);
            created.commands.setContent(synthetic, { emitUpdate: false });
            const hydrateMs = Number((performance.now() - t0).toFixed(2));
            return { blockCount: created.state.doc.childCount, hydrateMs };
          },
          getBlockCount: () => created.state.doc.childCount,
          focusMiddleBlock: () => {
            const startIdx = Math.floor(created.state.doc.childCount / 2);
            let pos = 0;
            let chosenIdx = 0;
            let chosenPos = 1;
            for (let i = 0; i < created.state.doc.childCount; i += 1) {
              const child = created.state.doc.child(i);
              if (i >= startIdx && child.type.name === 'heading') {
                chosenIdx = i;
                chosenPos = pos + Math.max(1, child.content.size);
                break;
              }
              pos += child.nodeSize;
            }
            created.view.dispatch(
              created.state.tr
                .setSelection(TextSelection.create(created.state.doc, chosenPos))
                .scrollIntoView(),
            );
            created.view.focus();
            return { blockIndex: chosenIdx, pos: chosenPos };
          },
          getTextAtMiddle: () => {
            const startIdx = Math.floor(created.state.doc.childCount / 2);
            for (let i = startIdx; i < created.state.doc.childCount; i += 1) {
              const child = created.state.doc.child(i);
              if (child.type.name === 'heading') {
                return child.textContent;
              }
            }
            return '';
          },
          typeCharViaEditor: (ch: string) => {
            const from = created.state.selection.from;
            created.view.dispatch(created.state.tr.insertText(ch, from));
          },
        };
      }

      if (deferEditorMountRef.current && typeof window.requestAnimationFrame === 'function') {
        postMountRafId = window.requestAnimationFrame(() => {
          postMountRafId = null;
          if (!cancelled && !created.isDestroyed) {
            setEditor(created);
          }
        });
      } else {
        setEditor(created);
      }

      handleFocus = () => {
        if (isMobileRef.current) setEditorFocused(true);
      };
      handleBlur = () => {
        setEditorFocused((prev) => (prev ? false : prev));
      };
      created.on('focus', handleFocus);
      created.on('blur', handleBlur);
    };

    if (deferEditorMountRef.current && typeof window.requestAnimationFrame === 'function') {
      mountRafId = window.requestAnimationFrame(() => {
        mountRafId = null;
        mountEditorNow();
      });
    } else {
      mountEditorNow();
    }

    return () => {
      cancelled = true;
      if (mountRafId !== null) {
        window.cancelAnimationFrame(mountRafId);
        mountRafId = null;
      }
      if (postMountRafId !== null) {
        window.cancelAnimationFrame(postMountRafId);
        postMountRafId = null;
      }
      if (deferredLayoutScanTimerRef.current !== null) {
        window.clearTimeout(deferredLayoutScanTimerRef.current);
        deferredLayoutScanTimerRef.current = null;
      }
      if (instance) {
        if (handleFocus) instance.off('focus', handleFocus);
        if (handleBlur) instance.off('blur', handleBlur);
        if (isPrimaryBenchEditor && areTestHooksEnabled()) {
          delete window.__YESSON_EDITOR_BENCH__;
        }
        instance.destroy();
      }
      if (ownsYdoc && ownedYdoc) {
        ownedYdoc.destroy();
      }
      setEditor(null);
      setEditorFocused(false);
    };
  }, [awareness, editorMountYdocDep, syncedBlockRegistry]);

  // Fast in-place page switch in targeted mode (PERF-003): swap the bound `Y.Doc` without
  // unmounting `<PageEditor>` or recreating the Tiptap schema / 45 extensions.
  const prevBoundPageIdRef = useRef(pageId);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (prevBoundPageIdRef.current !== pageId) {
      prevBoundPageIdRef.current = pageId;
      setFindOpen(false);
      setActionMenu(null);
      setSelectionPos(null);
      setHoveredBlock(null);
      hoveredBlockRef.current = null;
      setEquationModal(null);
      setCalloutIconPicker(null);
      setLinkToPagePicker(null);
      setEditingMention(null);
      setLocalHistoryOpen(false);
      setReadOnlySelection(null);
      knownSuggestionIdsRef.current.clear();
      lastReportedStatsRef.current = null;
      dirtySinceAutoSnapshotRef.current = false;
      if (getFindReplaceState(editor.state).query !== '') {
        editor.commands.clearSearch();
      }
      if (getMultiBlockSelectionState(editor.state).selectedBlockIds.length > 0) {
        editor.commands.clearBlockSelection();
      }
      if (getSlashMenuState(editor.state).active) {
        editor.commands.dismissSlashMenu();
      }
      if (!initialViewState && scrollContainerRef?.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    }
    if (!hasCollaborativeAwareness && externalYdoc) {
      editor.commands.rebindYjsDocument(externalYdoc, {
        deferEmptySeed: deferEmptyContentSeedRef.current,
      });
    }
  }, [
    editor,
    externalYdoc,
    hasCollaborativeAwareness,
    initialViewState,
    pageId,
    scrollContainerRef,
  ]);

  // Enforce client-side Lock Page & Permission Level + Suggesting Mode on ProseMirror/Tiptap
  // (guarded so initial mount never dispatches 3 redundant transactions / re-renders, PERF-003)
  const lastAppliedSuggestingRef = useRef<boolean | null>(null);
  const lastAppliedAuthorRef = useRef<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const allowTyping = !isLocked && (canEdit || (canComment && suggestingMode));
    if (editor.isEditable !== allowTyping) {
      editor.setEditable(allowTyping);
    }
    const nextSuggesting = suggestingMode && canComment && !isLocked;
    if (lastAppliedSuggestingRef.current !== nextSuggesting) {
      lastAppliedSuggestingRef.current = nextSuggesting;
      editor.commands.setSuggestingMode(nextSuggesting);
    }
    if (
      currentUser &&
      (lastAppliedAuthorRef.current?.id !== currentUser.id ||
        lastAppliedAuthorRef.current?.name !== currentUser.name)
    ) {
      lastAppliedAuthorRef.current = { id: currentUser.id, name: currentUser.name };
      editor.commands.setSuggestionAuthor({
        id: currentUser.id,
        name: currentUser.name,
      });
    }
  }, [editor, isLocked, canEdit, canComment, suggestingMode, currentUser]);

  // Keep inline comment anchor resolved states synchronized with thread statuses
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    for (const thread of commentThreads) {
      if (thread.anchorType === 'inline' && thread.inlineMarkId) {
        editor.commands.setCommentAnchorResolved(thread.inlineMarkId, thread.status === 'resolved');
      }
    }
  }, [editor, commentThreads]);

  // Jump-to-block highlight when navigating from Inbox / Search / Presence Avatar Stack
  useEffect(() => {
    if (!highlightBlockUuid || !mountRef.current) return;
    const escapedUuid =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(highlightBlockUuid)
        : highlightBlockUuid.replace(/["\\\]\n\r]/g, '\\$&');
    let el: HTMLElement | null = null;
    try {
      el = mountRef.current.querySelector(`[data-block-id="${escapedUuid}"]`) as HTMLElement | null;
    } catch {
      return;
    }
    if (!el) return;
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    el.classList.add('yesson-block-jump-highlight');
    const timer = window.setTimeout(() => {
      el.classList.remove('yesson-block-jump-highlight');
    }, 2400);
    return () => {
      window.clearTimeout(timer);
      el.classList.remove('yesson-block-jump-highlight');
    };
  }, [highlightBlockUuid, jumpBlockNonce, editor]);

  // Live word / character counts (consistent body+title counting so words and chars never contradict)
  const computeDocStats = useCallback(() => {
    let words = 0;
    let chars = 0;
    const countWords = (text: string) => {
      let inWord = false;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        const isSpace = code <= 32;
        if (!isSpace) {
          if (!inWord) {
            words += 1;
            inWord = true;
          }
        } else {
          inWord = false;
        }
      }
    };
    const trimmedTitle = pageTitle.trim();
    if (trimmedTitle.length > 0) {
      chars += trimmedTitle.length;
      countWords(trimmedTitle);
    }
    if (!editor || editor.isDestroyed) {
      return { words, chars, blocks: 0 };
    }
    editor.state.doc.descendants((node) => {
      if (node.isText && node.text) {
        chars += node.text.length;
        countWords(node.text);
      }
      return true;
    });
    return {
      words,
      chars,
      blocks: editor.state.doc.childCount,
    };
  }, [editor, pageTitle]);

  const lastReportedStatsRef = useRef<{ words: number; chars: number; blocks: number } | null>(
    null,
  );
  const statsTimerRef = useRef<number | null>(null);
  const statsIdleRef = useRef<number | null>(null);
  const onStatsChangeRef = useRef(onStatsChange);
  onStatsChangeRef.current = onStatsChange;

  const scheduleStatsReport = useCallback(
    (immediate = false) => {
      if (!onStatsChangeRef.current) return;
      const emit = () => {
        statsTimerRef.current = null;
        statsIdleRef.current = null;
        const next = computeDocStats();
        const prev = lastReportedStatsRef.current;
        if (
          prev &&
          prev.words === next.words &&
          prev.chars === next.chars &&
          prev.blocks === next.blocks
        ) {
          return;
        }
        lastReportedStatsRef.current = next;
        onStatsChangeRef.current?.(next);
      };

      if (statsTimerRef.current !== null) {
        window.clearTimeout(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      if (statsIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(statsIdleRef.current);
        statsIdleRef.current = null;
      }

      const blockCount = editor && !editor.isDestroyed ? editor.state.doc.childCount : 0;
      if (immediate && blockCount <= 250) {
        emit();
      } else if (blockCount > 250 && typeof window.requestIdleCallback === 'function') {
        statsTimerRef.current = window.setTimeout(() => {
          statsTimerRef.current = null;
          statsIdleRef.current = window.requestIdleCallback(() => emit(), { timeout: 2000 });
        }, 1200);
      } else {
        statsTimerRef.current = window.setTimeout(emit, blockCount > 250 ? 1200 : 120);
      }
    },
    [computeDocStats, editor],
  );

  useEffect(() => {
    scheduleStatsReport(true);
    if (!editor || editor.isDestroyed) return;
    const onUpdate = () => scheduleStatsReport(false);
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
      if (statsTimerRef.current !== null) {
        window.clearTimeout(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      if (statsIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(statsIdleRef.current);
        statsIdleRef.current = null;
      }
    };
  }, [editor, scheduleStatsReport]);

  const getCurrentMarkdown = useCallback((): string => {
    if (!editor) return '';
    return docToMarkdown(editor.getJSON(), {
      frontmatter: {
        id: pageId,
        title: pageTitle,
        font: pageSettings.font,
        small_text: pageSettings.smallText,
        full_width: pageSettings.fullWidth,
        is_locked: isLocked,
      },
      includeBlockIds: true,
    });
  }, [editor, isLocked, pageId, pageSettings, pageTitle]);

  const triggerDownload = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportMarkdown = useCallback(() => {
    if (!editor) return;
    const md = getCurrentMarkdown();
    const slug =
      (pageTitle || 'untitled')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'page';
    if (areTestHooksEnabled()) {
      (window as unknown as Record<string, unknown>)['__yessonLastExport'] = {
        format: 'markdown',
        filename: `${slug}.md`,
        content: md,
      };
    }
    triggerDownload(`${slug}.md`, md, 'text/markdown;charset=utf-8');
    showToast(t('editor.exportedSlugMd', { slug }));
  }, [editor, getCurrentMarkdown, pageTitle, showToast, t]);

  const handleExportHtml = useCallback(() => {
    if (!editor) return;
    const result = docToStandaloneHtml(editor.getJSON(), {
      title: pageTitle,
      icon: pageIcon,
      cover: pageCover,
      font: pageSettings.font,
      smallText: pageSettings.smallText,
      fullWidth: pageSettings.fullWidth,
      theme,
      assetMode: 'linked',
    });
    const slug =
      (pageTitle || 'untitled')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'page';
    if (areTestHooksEnabled()) {
      (window as unknown as Record<string, unknown>)['__yessonLastExport'] = {
        format: 'html',
        filename: `${slug}.html`,
        content: result.html,
        assets: result.assets,
      };
    }
    triggerDownload(`${slug}.html`, result.html, 'text/html;charset=utf-8');
    showToast(t('editor.exportedSlugHtml', { slug }));
  }, [editor, pageCover, pageIcon, pageSettings, pageTitle, showToast, theme, t]);

  const handleCopyPageLink = useCallback(() => {
    const url = `${window.location.origin}${window.location.pathname}?page=${encodeURIComponent(pageId)}`;
    void navigator.clipboard?.writeText(url);
    showToast(t('editor.copiedPageLink'));
  }, [pageId, showToast, t]);

  const handleCopyPageContents = useCallback(() => {
    if (!editor) return;
    const md = docToMarkdown(editor.getJSON());
    void navigator.clipboard?.writeText(md);
    showToast(t('editor.copiedPageContents'));
  }, [editor, showToast, t]);

  // Local Ctrl+F fallback ONLY when PageEditor is mounted standalone without App-managed editorHandleRef (BUG-023)
  useEffect(() => {
    if (editorHandleRef) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        const active = document.activeElement;
        if (containerRef.current && active && containerRef.current.contains(active)) {
          e.preventDefault();
          setFindOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editorHandleRef]);

  // Clean up any scheduled rAF hover frame on unmount
  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null) {
        window.cancelAnimationFrame(hoverRafRef.current);
      }
    };
  }, []);

  // Safe clamped Slash command executor shared by Enter key & mouse clicks (zero RangeError!)
  const handleSlashExecute = useCallback(
    (commandId: string): boolean => {
      if (!editor || editor.isDestroyed) return false;

      const deleteActiveSlashRange = () => {
        const live = getSlashMenuState(editor.state);
        const docMax = editor.state.doc.content.size;
        const delFrom = Math.max(0, Math.min(live.from, docMax));
        const delTo = Math.max(delFrom, Math.min(live.to, docMax));
        if (live.active && delFrom < delTo) {
          editor.commands.deleteRange({ from: delFrom, to: delTo });
        }
        editor.commands.dismissSlashMenu();
      };

      if (commandId === 'child_page') {
        deleteActiveSlashRange();
        const newId = onCreateChildPage?.('Untitled');
        editor
          .chain()
          .focus()
          .insertChildPage({
            ...(newId ? { pageId: newId } : {}),
            title: 'Untitled',
            icon: '📄',
          })
          .run();
        showToast(t('editor.createdSubPage'));
        return true;
      }

      if (commandId === 'link_to_page') {
        const pos = { top: slashPos.top, left: slashPos.left };
        deleteActiveSlashRange();
        setLinkToPagePicker({ position: pos });
        return true;
      }

      if (commandId === 'database_full_page' && onCreateFullPageDatabase) {
        deleteActiveSlashRange();
        const created = onCreateFullPageDatabase('Untitled Database');
        editor
          .chain()
          .focus()
          .insertChildPage({
            pageId: created.pageId,
            title: 'Untitled Database',
            icon: '▦',
          })
          .run();
        onNavigatePage?.(created.pageId);
        return true;
      }

      if (commandId.startsWith('db_view_')) {
        const viewSlug = commandId.slice('db_view_'.length);
        const supportedViews = new Set<string>([
          'table',
          'board',
          'gallery',
          'list',
          'calendar',
          'timeline',
          'chart',
          'feed',
          'map',
          'form',
          'dashboard',
          'custom',
        ]);
        const niceLabel = `${viewSlug.charAt(0).toUpperCase()}${viewSlug.slice(1)}`;
        const initialViewType: CollectionViewType = supportedViews.has(viewSlug)
          ? (viewSlug as CollectionViewType)
          : 'table';
        const col = dbStore.createCollection({
          title: t('editor.niceLabelDatabase', { niceLabel }),
          isInline: true,
          initialViewType,
        });
        deleteActiveSlashRange();
        editor
          .chain()
          .focus()
          .insertInlineDatabase({
            collectionId: col.id,
            title: col.title,
          })
          .run();
        return true;
      }

      if (commandId.startsWith('color_')) {
        const hue = commandId.slice('color_'.length) as NotionColorHue;
        saveLastUsedColor({ kind: 'text', value: hue });
        editor.commands.executeSlashCommand(commandId);
        return true;
      }

      if (commandId.startsWith('bg_')) {
        const hue = commandId.slice('bg_'.length);
        const bg = `${hue}_background` as NotionBackgroundColor;
        saveLastUsedColor({ kind: 'background', value: bg });
        editor.commands.executeSlashCommand(commandId);
        return true;
      }

      return editor.commands.executeSlashCommand(commandId);
    },
    [
      dbStore,
      editor,
      onCreateChildPage,
      onCreateFullPageDatabase,
      onNavigatePage,
      showToast,
      slashPos.left,
      slashPos.top,
      t,
    ],
  );

  // Keyboard navigation for Slash Menu, Mention/Emoji pickers, Multi-select copy/cut, Title <-> Body flow & typing fade
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!editor) return;

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      onUserTyping?.();
    }

    // Multi-block Ctrl+C / Ctrl+X clipboard copy & cut
    if (
      (e.ctrlKey || e.metaKey) &&
      (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'x') &&
      multiSel.selectedBlockIds.length > 0
    ) {
      e.preventDefault();
      const blocksJson: JSONContent[] = [];
      for (const bid of multiSel.selectedBlockIds) {
        const loc = findBlockById(editor.state, bid);
        if (loc) blocksJson.push(loc.node.toJSON() as JSONContent);
      }
      if (blocksJson.length > 0) {
        const md = docToMarkdown({ type: 'doc', content: blocksJson });
        void navigator.clipboard?.writeText(md);
        if (e.key.toLowerCase() === 'x' && !effectiveReadOnly) {
          editor.commands.deleteBlocksByIds(multiSel.selectedBlockIds);
          editor.commands.clearBlockSelection();
          showToast(t('editor.count2', { count: blocksJson.length }));
        } else {
          showToast(t('editor.count3', { count: blocksJson.length }));
        }
      }
      return;
    }

    // Backspace / ArrowUp at start of Block 1 -> move focus to end of Page Title
    if (
      !slashState.active &&
      !mentionState.active &&
      !emojiState.active &&
      (e.key === 'Backspace' || e.key === 'ArrowUp') &&
      editor.state.selection.empty &&
      editor.state.selection.$from.pos === 1
    ) {
      const firstBlock = editor.state.doc.firstChild;
      const shouldMoveToTitle =
        e.key === 'ArrowUp' ||
        (e.key === 'Backspace' &&
          firstBlock?.type.name === 'paragraph' &&
          firstBlock.textContent.length === 0);
      if (shouldMoveToTitle && titleRef.current && !effectiveReadOnly) {
        e.preventDefault();
        const len = titleRef.current.value.length;
        titleRef.current.focus();
        titleRef.current.setSelectionRange(len, len);
        return;
      }
    }

    if (slashState.active) {
      const ordered = orderSlashItemsByCategory(slashState.items, slashState.query);
      const count = ordered.length;
      if (e.key === 'ArrowDown' && count > 0) {
        e.preventDefault();
        setSlashIdx((prev) => (prev + 1) % count);
        return;
      }
      if (e.key === 'ArrowUp' && count > 0) {
        e.preventDefault();
        setSlashIdx((prev) => (prev - 1 + count) % count);
        return;
      }
      if (e.key === 'Enter' && count > 0) {
        e.preventDefault();
        const chosen = ordered[slashIdx] ?? ordered[0];
        if (chosen) {
          handleSlashExecute(chosen.id);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        editor.commands.dismissSlashMenu();
        return;
      }
    }

    if (mentionState.active && !mentionState.isRemindMode) {
      const opts = buildMentionOptions(mentionState, pages, people, formatPrefs);
      if (opts.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setMentionIdx((prev) => (prev + 1) % opts.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setMentionIdx((prev) => (prev - 1 + opts.length) % opts.length);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const chosen = opts[mentionIdx] ?? opts[0];
          if (chosen) {
            if (chosen.kind === 'page') {
              editor
                .chain()
                .focus()
                .insertMention({
                  kind: 'page',
                  label: chosen.page.title || 'Untitled',
                  targetId: chosen.page.id,
                  icon: chosen.page.icon,
                  trigger: mentionState.trigger ?? '@',
                })
                .run();
            } else if (chosen.kind === 'create_page') {
              const newId = onCreateChildPage?.(chosen.title) ?? `page-${Date.now()}`;
              editor
                .chain()
                .focus()
                .insertMention({
                  kind: 'page',
                  label: chosen.title,
                  targetId: newId,
                  icon: '📄',
                  trigger: '[[',
                })
                .run();
            } else if (chosen.kind === 'person') {
              editor
                .chain()
                .focus()
                .insertMention({
                  kind: 'person',
                  label: chosen.person.name,
                  targetId: chosen.person.id,
                  icon: chosen.person.avatar,
                  trigger: '@',
                })
                .run();
              onMentionPerson?.(chosen.person, pageId, null);
            } else if (chosen.kind === 'date') {
              editor
                .chain()
                .focus()
                .insertMention({
                  kind: 'date',
                  label: `${chosen.label} (${chosen.display})`,
                  targetId: chosen.dateIso,
                  trigger: '@',
                })
                .run();
            } else if (chosen.kind === 'remind_trigger') {
              setOpenRemindNonce((n) => n + 1);
            }
          }
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        editor.commands.dismissMentionSuggestion();
        return;
      }
    }

    if (emojiState.active && emojiState.items.length > 0) {
      const maxItems = Math.min(10, emojiState.items.length);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setEmojiIdx((prev) => (prev + 1) % maxItems);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setEmojiIdx((prev) => (prev - 1 + maxItems) % maxItems);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = emojiState.items[emojiIdx];
        if (chosen) {
          editor.chain().focus().insertEmoji(chosen.emoji).run();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        editor.commands.dismissEmojiPicker();
      }
    }
  };

  const computeHoveredBlockGeometry = useCallback(
    (container: HTMLElement, matched: HTMLElement, blockId: string): HoveredBlockInfo => {
      const containerRect = container.getBoundingClientRect();
      const rect = matched.getBoundingClientRect();
      const cs = window.getComputedStyle(matched);
      const parsedPaddingTop = Number.parseFloat(cs.paddingTop);
      const paddingTop = Number.isFinite(parsedPaddingTop) ? parsedPaddingTop : 0;
      let firstLineHeight: number | null = null;
      const parsedLineHeight = Number.parseFloat(cs.lineHeight);
      if (Number.isFinite(parsedLineHeight) && parsedLineHeight > 0) {
        firstLineHeight = parsedLineHeight;
      } else {
        const parsedFontSize = Number.parseFloat(cs.fontSize);
        if (Number.isFinite(parsedFontSize) && parsedFontSize > 0) {
          firstLineHeight = parsedFontSize * 1.4;
        }
      }
      const { top, left } = computeGutterPosition({
        blockRect: rect,
        containerRect,
        firstLineHeight,
        paddingTop,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      return { blockId, top, left };
    },
    [],
  );

  // Re-align active `+ ⋮⋮` gutter immediately on container resize or zoom/DPR changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const realign = () => {
      const current = hoveredBlockRef.current;
      const mount = mountRef.current;
      if (!current || !mount) return;
      const pmEl = mount.querySelector('.ProseMirror');
      const matched = pmEl?.querySelector<HTMLElement>(`[data-block-id="${current.blockId}"]`);
      if (!matched) return;
      const next = computeHoveredBlockGeometry(container, matched, current.blockId);
      if (next.top !== current.top || next.left !== current.left) {
        hoveredBlockRef.current = next;
        setHoveredBlock(next);
      }
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(realign) : null;
    ro?.observe(container);
    window.addEventListener('resize', realign, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', realign);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', realign);
      vv?.removeEventListener('resize', realign);
    };
  }, [computeHoveredBlockGeometry]);

  // rAF-throttled + equality-deduplicated recursive block hover detection (0 mousemove re-render storm!)
  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dropIndicator || marquee || actionMenu) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-testid="block-gutter"]')) return;

    pendingPointerRef.current = { x: e.clientX, y: e.clientY };
    if (hoverRafRef.current !== null) return;

    hoverRafRef.current = window.requestAnimationFrame(() => {
      hoverRafRef.current = null;
      const pointer = pendingPointerRef.current;
      const mount = mountRef.current;
      const container = containerRef.current;
      if (!pointer || !mount || !container) return;

      const pmEl = mount.querySelector('.ProseMirror');
      if (!pmEl) return;

      const matched = findRecursiveBlockElementAtPoint(pmEl, pointer.x, pointer.y, true);
      if (!matched) {
        if (hoveredBlockRef.current !== null) {
          hoveredBlockRef.current = null;
          setHoveredBlock(null);
        }
        return;
      }

      const blockId = matched.getAttribute('data-block-id');
      if (!blockId) {
        if (hoveredBlockRef.current !== null) {
          hoveredBlockRef.current = null;
          setHoveredBlock(null);
        }
        return;
      }

      const next = computeHoveredBlockGeometry(container, matched, blockId);
      const prev = hoveredBlockRef.current;
      if (
        prev &&
        prev.blockId === next.blockId &&
        prev.top === next.top &&
        prev.left === next.left
      ) {
        return;
      }

      hoveredBlockRef.current = next;
      setHoveredBlock(next);
    });
  };

  const handleCanvasMouseLeave = () => {
    if (actionMenu || dropIndicator || marquee) return;
    if (hoverRafRef.current !== null) {
      window.cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    if (hoveredBlockRef.current !== null) {
      hoveredBlockRef.current = null;
      setHoveredBlock(null);
    }
  };

  const hasDraggedOsFiles = (dt: DataTransfer | null): boolean =>
    Boolean(dt && (dt.files.length > 0 || Array.from(dt.types ?? []).includes('Files')));

  const handleCanvasDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (effectiveReadOnly || !hasDraggedOsFiles(e.dataTransfer)) return;
    fileDragDepthRef.current += 1;
  };

  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (effectiveReadOnly || !hasDraggedOsFiles(e.dataTransfer)) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-media-dropzone="true"]')) {
      if (fileDropIndicator !== null) setFileDropIndicator(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';

    const container = containerRef.current;
    const mount = mountRef.current;
    const pmEl = mount?.querySelector('.ProseMirror') as HTMLElement | null;
    if (!container || !pmEl) return;

    const cRect = container.getBoundingClientRect();
    const pmRect = pmEl.getBoundingClientRect();
    const matched = findRecursiveBlockElementAtPoint(pmEl, e.clientX, e.clientY, true);
    let top: number;
    if (matched) {
      const mRect = matched.getBoundingClientRect();
      top =
        e.clientY < mRect.top + mRect.height / 2
          ? mRect.top - cRect.top - 2
          : mRect.bottom - cRect.top - 2;
    } else {
      const lastChild = pmEl.lastElementChild as HTMLElement | null;
      const anchorBottom = lastChild ? lastChild.getBoundingClientRect().bottom : pmRect.top + 24;
      top = anchorBottom - cRect.top + 4;
    }

    const left = Math.max(0, pmRect.left - cRect.left);
    const width = Math.max(120, pmRect.width);
    setFileDropIndicator((prev) =>
      prev && Math.abs(prev.top - top) < 2 && Math.abs(prev.left - left) < 2
        ? prev
        : { top, left, width },
    );
  };

  const handleCanvasDragLeave = () => {
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    if (fileDragDepthRef.current === 0) {
      setFileDropIndicator(null);
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    fileDragDepthRef.current = 0;
    setFileDropIndicator(null);
    if (effectiveReadOnly || !editor) return;
    const target = e.target as HTMLElement | null;
    // MediaBlockPortals handles drops directly inside [data-media-dropzone="true"]
    if (target?.closest('[data-media-dropzone="true"]')) return;
    // ProseMirror SmartPasteExtension handles drops inside .ProseMirror
    if (target?.closest('.ProseMirror')) return;
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length === 0) return;

    e.preventDefault();
    // Dropped on outer canvas/padding below blocks: delegate cleanly to ProseMirror SmartPaste handler
    const syntheticDrop = {
      dataTransfer: e.dataTransfer,
      clientX: e.clientX,
      clientY: e.clientY,
      target: mountRef.current?.querySelector('.ProseMirror') ?? target,
      preventDefault: () => {},
    } as unknown as DragEvent;
    editor.view.someProp('handleDrop', (fn) =>
      fn(editor.view, syntheticDrop, null as never, false),
    );
  };

  // Recursive drag-and-drop via `⋮⋮` handle (click opens menu; drag shows ghost + 4px #2383E2 drop line)
  const handleDragHandlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!editor || !hoveredBlock) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const draggedBlockId = hoveredBlock.blockId;
    const activeIds = multiSel.selectedBlockIds.includes(draggedBlockId)
      ? [...multiSel.selectedBlockIds]
      : [draggedBlockId];

    const firstLoc = findBlockById(editor.state, activeIds[0]!);
    const rawPreviewText =
      firstLoc?.node.textContent.trim() || firstLoc?.node.type.name || t('comments.block');
    const ghostLabel =
      activeIds.length > 1
        ? t('editor.countBlocks', { count: activeIds.length })
        : rawPreviewText.length > 36
          ? `${rawPreviewText.slice(0, 36)}…`
          : rawPreviewText;

    let isDragging = false;
    let latestDrop: DropIndicator | null = null;

    const computeDropTarget = (clientX: number, clientY: number): DropIndicator | null => {
      const mount = mountRef.current;
      const container = containerRef.current;
      if (!mount || !container) return null;
      const pmEl = mount.querySelector('.ProseMirror');
      if (!pmEl) return null;
      const containerRect = container.getBoundingClientRect();

      let el = findRecursiveBlockElementAtPoint(pmEl, clientX, clientY, true);
      if (!el) {
        // Fallback: if dragging in empty space below/above blocks, check direct top-level children vertically
        const topBlocks = Array.from(pmEl.children).filter((child) =>
          child.hasAttribute('data-block-id'),
        ) as HTMLElement[];
        for (const candidate of topBlocks) {
          const r = candidate.getBoundingClientRect();
          if (clientY >= r.top - 10 && clientY <= r.bottom + 10) {
            el = candidate;
            break;
          }
        }
        if (!el && topBlocks.length > 0) {
          const lastEl = topBlocks[topBlocks.length - 1]!;
          if (clientY > lastEl.getBoundingClientRect().bottom) {
            el = lastEl;
          }
        }
      }
      if (!el) return null;

      const targetId = el.getAttribute('data-block-id');
      if (!targetId || activeIds.includes(targetId)) return null;

      // Reject dropping onto a descendant of any dragged block
      for (const draggedId of activeIds) {
        const draggedEl = pmEl.querySelector(`[data-block-id="${draggedId}"]`);
        if (draggedEl && draggedEl.contains(el)) return null;
      }

      const rect = el.getBoundingClientRect();
      const edgeZone = Math.min(72, Math.max(28, rect.width * 0.22));
      const inVerticalBand = clientY >= rect.top - 8 && clientY <= rect.bottom + 8;

      if (inVerticalBand && clientX <= rect.left + edgeZone) {
        return {
          kind: 'vertical',
          targetBlockId: targetId,
          side: 'left',
          top: rect.top - containerRect.top,
          left: rect.left - containerRect.left - 4,
          height: Math.max(24, rect.height),
        };
      }
      if (inVerticalBand && clientX >= rect.right - edgeZone) {
        return {
          kind: 'vertical',
          targetBlockId: targetId,
          side: 'right',
          top: rect.top - containerRect.top,
          left: rect.right - containerRect.left,
          height: Math.max(24, rect.height),
        };
      }

      const placement = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      return {
        kind: 'horizontal',
        targetBlockId: targetId,
        placement,
        top: (placement === 'before' ? rect.top : rect.bottom) - containerRect.top - 2,
        left: rect.left - containerRect.left,
        width: rect.width,
      };
    };

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!isDragging && Math.hypot(dx, dy) > 5) {
        isDragging = true;
        editor.commands.setActiveDragBlock(draggedBlockId);
      }
      if (isDragging) {
        setDragGhost({ x: moveEvent.clientX + 12, y: moveEvent.clientY + 12, label: ghostLabel });
        latestDrop = computeDropTarget(moveEvent.clientX, moveEvent.clientY);
        setDropIndicator(latestDrop);
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      editor.commands.setActiveDragBlock(null);
      setDropIndicator(null);
      setDragGhost(null);

      if (!isDragging) {
        editor.commands.setSelectedBlockIds(activeIds);
        setActionMenu({
          blockIds: activeIds,
          position: { top: upEvent.clientY + 6, left: upEvent.clientX + 6 },
        });
        return;
      }

      if (latestDrop) {
        if (latestDrop.kind === 'horizontal') {
          editor.commands.moveBlocksByIds(
            activeIds,
            latestDrop.targetBlockId,
            latestDrop.placement,
          );
        } else {
          editor.commands.splitBlockIntoColumns(
            activeIds,
            latestDrop.targetBlockId,
            latestDrop.side,
          );
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Marquee multi-block drag selection from the left gutter / empty canvas margin
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editor || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target !== containerRef.current && !target.hasAttribute('data-marquee-zone')) {
      return;
    }

    const container = containerRef.current;
    const mount = mountRef.current;
    if (!container || !mount) return;
    const containerRect = container.getBoundingClientRect();

    const startX = e.clientX - containerRect.left;
    const startY = e.clientY - containerRect.top;
    marqueeDraggedRef.current = false;
    setActionMenu(null);

    const onMove = (moveEvent: PointerEvent) => {
      if (Math.hypot(moveEvent.clientX - e.clientX, moveEvent.clientY - e.clientY) > 4) {
        marqueeDraggedRef.current = true;
      }
      const currentX = moveEvent.clientX - containerRect.left;
      const currentY = moveEvent.clientY - containerRect.top;
      setMarquee({ startX, startY, currentX, currentY });

      const selTop = Math.min(e.clientY, moveEvent.clientY);
      const selBottom = Math.max(e.clientY, moveEvent.clientY);
      const pmEl = mount.querySelector('.ProseMirror');
      if (!pmEl) return;

      const hitIds: string[] = [];
      for (const child of Array.from(pmEl.children)) {
        const id = child.getAttribute('data-block-id');
        if (!id) continue;
        const rect = child.getBoundingClientRect();
        if (rect.bottom >= selTop && rect.top <= selBottom) {
          hitIds.push(id);
        }
      }
      editor.commands.setSelectedBlockIds(hitIds);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setMarquee(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Clicking empty canvas space below ANY last block (Divider/Button/Image/DB/etc.) appends or focuses trailing paragraph
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || effectiveReadOnly || marqueeDraggedRef.current) {
      marqueeDraggedRef.current = false;
      return;
    }
    const target = e.target as HTMLElement | null;
    const mount = mountRef.current;
    if (!target || !mount) return;

    const pmEl = mount.querySelector('.ProseMirror');
    if (!pmEl) return;

    const clickedEmptyZone =
      target === containerRef.current ||
      target === mount ||
      target === pmEl ||
      target.hasAttribute('data-marquee-zone');
    if (!clickedEmptyZone) return;

    const lastChildEl = pmEl.lastElementChild as HTMLElement | null;
    if (!lastChildEl) return;
    const lastRect = lastChildEl.getBoundingClientRect();
    if (e.clientY < lastRect.bottom - 2) return;

    const lastNode = editor.state.doc.lastChild;
    if (lastNode && lastNode.type.name === 'paragraph' && lastNode.content.size === 0) {
      editor.commands.focus('end');
      return;
    }
    const paragraphType = editor.state.schema.nodes['paragraph'];
    if (!paragraphType) return;
    const endPos = editor.state.doc.content.size;
    const tr = editor.state.tr.insert(endPos, paragraphType.create());
    tr.setSelection(TextSelection.create(tr.doc, endPos + 1));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  };

  // Right-click context menu on any block opens searchable BlockActionMenu
  const handleEditorContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || effectiveReadOnly) return;
    const mount = mountRef.current;
    if (!mount) return;
    const pmEl = mount.querySelector('.ProseMirror');
    if (!pmEl) return;

    const matched = findRecursiveBlockElementAtPoint(pmEl, e.clientX, e.clientY, true);
    const blockId = matched?.getAttribute('data-block-id');
    if (!blockId) return;

    // If user has an active text selection inside a block not in multiSel, keep native text context menu
    if (!editor.state.selection.empty && !multiSel.selectedBlockIds.includes(blockId)) {
      return;
    }

    e.preventDefault();
    editor.commands.dismissSlashMenu();
    editor.commands.dismissMentionSuggestion();

    const activeIds = multiSel.selectedBlockIds.includes(blockId)
      ? [...multiSel.selectedBlockIds]
      : [blockId];
    editor.commands.setSelectedBlockIds(activeIds);
    setActionMenu({
      blockIds: activeIds,
      position: { top: e.clientY + 4, left: e.clientX + 4 },
    });
  };

  // Column divider resize drag handler
  const handleColumnDividerPointerDown = (
    divider: ColumnDividerHandle,
    dividerIdx: number,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!editor) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const baseWidths = [...divider.widths];
    const leftIdx = divider.leftColIndex;
    const rightIdx = leftIdx + 1;
    setResizingDividerIdx(dividerIdx);

    const onMove = (moveEvent: PointerEvent) => {
      const deltaPercent = ((moveEvent.clientX - startX) / divider.listWidth) * 100;
      const nextWidths = [...baseWidths];
      const combined = (baseWidths[leftIdx] ?? 50) + (baseWidths[rightIdx] ?? 50);
      const nextLeft = Math.max(
        15,
        Math.min(combined - 15, (baseWidths[leftIdx] ?? 50) + deltaPercent),
      );
      nextWidths[leftIdx] = Number(nextLeft.toFixed(2));
      nextWidths[rightIdx] = Number((combined - nextLeft).toFixed(2));
      editor.commands.setColumnWidths(divider.columnListPos, nextWidths);
    };

    const onUp = () => {
      setResizingDividerIdx(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Interactive block click delegation (pages, links, mentions, checkbox, toggle caret, callout icon, equations)
  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    setActionMenu(null);
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Child Page block click -> navigate into real sub-page
    const childPageEl = target.closest('div[data-type="child-page"]') as HTMLElement | null;
    if (childPageEl) {
      const targetPageId = childPageEl.getAttribute('data-page-id');
      if (targetPageId) {
        e.preventDefault();
        onNavigatePage?.(targetPageId);
        return;
      }
    }

    // Link to Page block click -> navigate into linked page
    const linkPageEl = target.closest('div[data-type="link-to-page"]') as HTMLElement | null;
    if (linkPageEl) {
      const targetPageId = linkPageEl.getAttribute('data-target-page-id');
      if (targetPageId) {
        e.preventDefault();
        onNavigatePage?.(targetPageId);
        return;
      }
    }

    // Internal `?page=<id>` inline link click -> navigate cleanly inside workspace
    const anchorEl = target.closest('a.yesson-link') as HTMLAnchorElement | null;
    if (anchorEl) {
      const href = anchorEl.getAttribute('href') ?? '';
      if (href.startsWith('?page=')) {
        const targetPageId = decodeURIComponent(href.slice('?page='.length));
        if (targetPageId) {
          e.preventDefault();
          onNavigatePage?.(targetPageId);
          return;
        }
      }
    }

    // Inline comment anchor click -> select thread in sidebar
    const commentEl = target.closest('span[data-comment-id]') as HTMLElement | null;
    if (commentEl) {
      const commentId = commentEl.getAttribute('data-comment-id');
      if (commentId) {
        onSelectCommentThread?.(commentId);
      }
    }

    // Inline mention click -> navigate to linked page OR click-to-edit @date / @remind
    const mentionEl = target.closest('span[data-yesson-mention]') as HTMLElement | null;
    if (mentionEl) {
      const kind = mentionEl.getAttribute('data-mention-kind') as MentionKind | null;
      const targetId = mentionEl.getAttribute('data-target-id');
      if (kind === 'page' && targetId) {
        e.preventDefault();
        onNavigatePage?.(targetId);
        return;
      }
      if ((kind === 'date' || kind === 'reminder') && !effectiveReadOnly) {
        e.preventDefault();
        try {
          const rawPos = editor.view.posAtDOM(mentionEl, 0);
          const direct = editor.state.doc.nodeAt(rawPos);
          const prev = editor.state.doc.nodeAt(Math.max(0, rawPos - 1));
          const actualPos = direct?.type.name === 'mention' ? rawPos : Math.max(0, rawPos - 1);
          const node = direct?.type.name === 'mention' ? direct : prev;
          if (node && node.type.name === 'mention') {
            const rect = mentionEl.getBoundingClientRect();
            setEditingMention({
              pos: actualPos,
              kind,
              dateIso: typeof node.attrs['targetId'] === 'string' ? node.attrs['targetId'] : null,
              remindAt: typeof node.attrs['remindAt'] === 'string' ? node.attrs['remindAt'] : null,
              position: { top: rect.top, left: rect.left },
            });
            return;
          }
        } catch {
          // ignore unmapped DOM pos
        }
      }
    }

    // Inline equation click -> open anchored KaTeX popover directly below
    const inlineEq = target.closest('span[data-type="inline-equation"]') as HTMLElement | null;
    if (inlineEq) {
      const pos = editor.view.posAtDOM(inlineEq, 0);
      const node = editor.state.doc.nodeAt(pos) ?? editor.state.doc.nodeAt(Math.max(0, pos - 1));
      const actualPos =
        editor.state.doc.nodeAt(pos)?.type.name === 'inlineEquation' ? pos : Math.max(0, pos - 1);
      if (node && node.type.name === 'inlineEquation') {
        const rect = inlineEq.getBoundingClientRect();
        setEquationModal({
          pos: actualPos,
          latex: String(node.attrs['latex'] ?? ''),
          displayMode: false,
          anchorRect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          },
        });
        return;
      }
    }

    // Block equation click -> open anchored KaTeX popover directly below
    const blockEq = target.closest('div[data-type="block-equation"]') as HTMLElement | null;
    if (blockEq) {
      const pos = editor.view.posAtDOM(blockEq, 0);
      const direct = editor.state.doc.nodeAt(pos);
      const prev = editor.state.doc.nodeAt(Math.max(0, pos - 1));
      const actualPos = direct?.type.name === 'blockEquation' ? pos : Math.max(0, pos - 1);
      const node = direct?.type.name === 'blockEquation' ? direct : prev;
      if (node && node.type.name === 'blockEquation') {
        const rect = blockEq.getBoundingClientRect();
        setEquationModal({
          pos: actualPos,
          latex: String(node.attrs['latex'] ?? ''),
          displayMode: true,
          anchorRect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          },
        });
        return;
      }
    }

    // To-do checkbox click
    const taskLi = target.closest('li[data-type="task-item"]') as HTMLElement | null;
    if (taskLi) {
      const rect = taskLi.getBoundingClientRect();
      if (e.clientX - rect.left <= 28) {
        const pos = editor.view.posAtDOM(taskLi, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          if (resolved.node(d).type.name === 'taskItem') {
            editor.commands.toggleTaskItemChecked(resolved.before(d));
            return;
          }
        }
      }
    }
  };

  const handleTurnIntoPage = (blockId: string) => {
    if (!editor) return;
    const { title, childBlocks } = extractBlockChildrenForPage(editor.state, blockId);
    const newPageId = onCreateChildPage?.(title, childBlocks);
    editor.commands.turnBlockIntoPage(blockId, newPageId);
    showToast(t('editor.turnedIntoPageTitle', { title }));
  };

  const handleMoveBlocksToPage = (blockIds: readonly string[], targetPageId: string) => {
    if (!editor) return;
    const extracted: JSONContent[] = [];
    for (const bid of blockIds) {
      const loc = findBlockById(editor.state, bid);
      if (loc) {
        extracted.push(loc.node.toJSON() as JSONContent);
      }
    }
    if (extracted.length > 0) {
      onMoveBlocksToPage?.(targetPageId, extracted);
      editor.commands.deleteBlocksByIds(blockIds);
      editor.commands.clearBlockSelection();
      showToast(t('editor.count4', { count: extracted.length }));
    }
  };

  const handleCopyBlockLink = (blockId: string) => {
    const url = `${window.location.origin}${window.location.pathname}#block-${blockId}`;
    void navigator.clipboard?.writeText(url);
    showToast(t('editor.copiedLinkToBlock'));
  };

  const translation = usePageTranslation({
    editor,
    pageId,
    title: titleDraft,
    canApply: !effectiveReadOnly && !suggestingMode,
    onCreateTranslatedCopy: canEdit ? onCreateTranslatedCopy : undefined,
    showToast,
  });
  const { translatePage } = translation;

  useEffect(() => {
    if (!editorHandleRef) return;
    editorHandleRef.current = {
      getStats: () => computeDocStats(),
      openHistory: () => setHistoryOpen(true),
      exportMarkdown: handleExportMarkdown,
      exportHtml: handleExportHtml,
      copyLink: handleCopyPageLink,
      copyPageContents: handleCopyPageContents,
      translatePage,
      captureViewState: () => {
        const scrollTop = scrollContainerRef?.current?.scrollTop ?? 0;
        const selectionFrom = editor?.state.selection.from ?? 1;
        const selectionTo = editor?.state.selection.to ?? 1;
        const hadFocus = Boolean(editor?.isFocused);
        return { scrollTop, selectionFrom, selectionTo, hadFocus };
      },
      restoreViewState: (state) => {
        if (scrollContainerRef?.current) {
          scrollContainerRef.current.scrollTop = state.scrollTop;
        }
        if (editor && !editor.isDestroyed) {
          const maxPos = Math.max(1, editor.state.doc.content.size);
          const from = Math.min(Math.max(1, state.selectionFrom), maxPos);
          const to = Math.min(Math.max(1, state.selectionTo), maxPos);
          const chain = editor.chain();
          if (state.hadFocus) chain.focus();
          chain.setTextSelection({ from, to }).run();
        }
      },
      turnActiveBlockInto: (target) => {
        if (!editor || editor.isDestroyed || isLocked) return false;
        const selectedIds = multiSel.selectedBlockIds;
        let blockIds: string[] = [...selectedIds];
        if (blockIds.length === 0) {
          const { $from } = editor.state.selection;
          if ($from.depth >= 1) {
            const topNode = $from.node(1);
            const id = topNode.attrs['blockId'];
            if (typeof id === 'string' && id.length > 0) {
              blockIds = [id];
            }
          }
        }
        if (blockIds.length === 0) return false;

        if (target === 'turn_into_page') {
          const firstId = blockIds[0]!;
          const { title: blockTitle, childBlocks } = extractBlockChildrenForPage(
            editor.state,
            firstId,
          );
          const newPageId = onCreateChildPage?.(blockTitle, childBlocks);
          editor.commands.turnBlockIntoPage(firstId, newPageId);
          showToast(t('editor.turnedIntoPageBlockTitle', { blockTitle }));
          return true;
        }

        const ok = editor.commands.turnBlocksInto(blockIds, target);
        if (ok) {
          editor.commands.focus();
        }
        return ok;
      },
      duplicateActiveBlock: () => {
        if (!editor || editor.isDestroyed || isLocked) return false;
        let blockIds: string[] = [...multiSel.selectedBlockIds];
        if (blockIds.length === 0) {
          const { $from } = editor.state.selection;
          if ($from.depth >= 1) {
            const id = $from.node(1).attrs['blockId'];
            if (typeof id === 'string' && id.length > 0) {
              blockIds = [id];
            }
          }
        }
        if (blockIds.length === 0) return false;
        const ok = editor.commands.duplicateBlocksByIds(blockIds);
        if (ok) {
          showToast(
            blockIds.length > 1
              ? t('editor.duplicatedCountBlocks', { count: blockIds.length })
              : t('editor.duplicatedBlock'),
          );
        }
        return ok;
      },
      applyLastColor: () => {
        if (!editor || editor.isDestroyed || isLocked) return false;
        const last = loadLastUsedColor();
        if (!editor.state.selection.empty) {
          if (last.kind === 'text') {
            editor.chain().focus().setTextColor(last.value).run();
          } else {
            editor.chain().focus().setBackgroundColor(last.value).run();
          }
          showToast(
            t('editor.appliedLastColorValue', {
              value: last.value.replace('_background', ' highlight'),
            }),
          );
          return true;
        }

        let blockIds: string[] = [...multiSel.selectedBlockIds];
        if (blockIds.length === 0) {
          const { $from } = editor.state.selection;
          if ($from.depth >= 1) {
            const id = $from.node(1).attrs['blockId'];
            if (typeof id === 'string' && id.length > 0) {
              blockIds = [id];
            }
          }
        }
        if (blockIds.length === 0) return false;

        if (last.kind === 'text') {
          editor.commands.setBlocksColor(blockIds, { textColor: last.value });
        } else {
          editor.commands.setBlocksColor(blockIds, { backgroundColor: last.value });
        }
        showToast(
          t('editor.appliedLastColorValue', {
            value: last.value.replace('_background', ' highlight'),
          }),
        );
        return true;
      },
      toggleAllToggles: () => {
        if (!editor || editor.isDestroyed) return false;
        const positions: Array<{ pos: number; attrs: Record<string, unknown>; open: boolean }> = [];
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'toggle' || node.type.name === 'toggleHeading') {
            positions.push({
              pos,
              attrs: node.attrs as Record<string, unknown>,
              open: Boolean(node.attrs['open']),
            });
          }
        });
        if (positions.length === 0) return false;
        const nextOpen = positions.some((item) => !item.open);
        const tr = editor.state.tr;
        for (const item of positions) {
          tr.setNodeMarkup(item.pos, undefined, { ...item.attrs, open: nextOpen });
        }
        editor.view.dispatch(tr);
        showToast(nextOpen ? t('editor.expandedAllToggles') : t('editor.collapsedAllToggles'));
        return true;
      },
      dismissTopOverlay: () => {
        if (slashState.active && editor) {
          editor.commands.dismissSlashMenu();
          return true;
        }
        if (mentionState.active && editor) {
          editor.commands.dismissMentionSuggestion();
          return true;
        }
        if (emojiState.active && editor) {
          editor.commands.dismissEmojiPicker();
          return true;
        }
        if (linkToPagePicker) {
          setLinkToPagePicker(null);
          return true;
        }
        if (editingMention) {
          setEditingMention(null);
          return true;
        }
        if (actionMenu) {
          setActionMenu(null);
          return true;
        }
        if (equationModal) {
          setEquationModal(null);
          return true;
        }
        if (historyOpen) {
          setHistoryOpen(false);
          return true;
        }
        if (findOpen) {
          setFindOpen(false);
          return true;
        }
        if (multiSel.selectedBlockIds.length > 0 && editor) {
          editor.commands.setSelectedBlockIds([]);
          return true;
        }
        return false;
      },
      hasOpenMenu: () =>
        Boolean(
          slashState.active ||
          mentionState.active ||
          emojiState.active ||
          linkToPagePicker ||
          editingMention ||
          actionMenu ||
          equationModal ||
          historyOpen,
        ),
      openFindReplace: () => {
        setFindOpen(true);
      },
      getCurrentMarkdown: () => {
        if (!editor || editor.isDestroyed) return '';
        return docToMarkdown(editor.getJSON());
      },
      stopUndoCapturing: () => {
        if (editor && !editor.isDestroyed) {
          stopYjsUndoCapturing(editor.state);
        }
      },
      openInlineLinkPrompt: () => {
        if (!editor || editor.isDestroyed || editor.state.selection.empty) return false;
        setOpenLinkTrigger((n) => n + 1);
        return true;
      },
    };
    return () => {
      if (editorHandleRef.current) {
        editorHandleRef.current = null;
      }
    };
  }, [
    actionMenu,
    computeDocStats,
    editingMention,
    editor,
    editorHandleRef,
    emojiState.active,
    equationModal,
    findOpen,
    handleCopyPageContents,
    handleCopyPageLink,
    handleExportHtml,
    handleExportMarkdown,
    historyOpen,
    isLocked,
    linkToPagePicker,
    mentionState.active,
    multiSel.selectedBlockIds,
    onCreateChildPage,
    scrollContainerRef,
    setHistoryOpen,
    showToast,
    slashState.active,
    t,
    translatePage,
  ]);

  useEffect(() => {
    if (!initialViewState || !editor || editor.isDestroyed) return;
    const raf = window.requestAnimationFrame(() => {
      if (scrollContainerRef?.current) {
        scrollContainerRef.current.scrollTop = initialViewState.scrollTop;
      }
      if (!editor.isDestroyed) {
        const maxPos = Math.max(1, editor.state.doc.content.size);
        const from = Math.min(Math.max(1, initialViewState.selectionFrom), maxPos);
        const to = Math.min(Math.max(1, initialViewState.selectionTo), maxPos);
        const chain = editor.chain();
        if (initialViewState.hadFocus) chain.focus();
        chain.setTextSelection({ from, to }).run();
      }
      onConsumeInitialViewState?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [editor, initialViewState, onConsumeInitialViewState, scrollContainerRef]);

  const isBodyEmpty =
    Boolean(editor) &&
    editor!.state.doc.childCount <= 1 &&
    (editor!.state.doc.childCount === 0 ||
      editor!.state.doc.firstChild?.type.name === 'paragraph') &&
    editor!.state.doc.textContent.trim().length === 0;

  const inlineCommentsLayout = resolveInlineCommentsLayout(
    pageSettings.inlineCommentsMode,
    canvasSize === 'wide',
  );
  const showInlineComments =
    inlineCommentsLayout !== 'none' &&
    !commentsPanelOpen &&
    getInlineThreads(commentThreads).length > 0;
  const hasCommentCards = showInlineComments && inlineCommentsLayout === 'cards';
  const pillsInsideEdge = canvasSize === 'phone';

  const contentColumnClass = compact
    ? 'mx-auto w-full max-w-full px-4 sm:px-12'
    : pageSettings.fullWidth
      ? 'mx-auto w-full max-w-full px-4 sm:px-12 lg:px-20'
      : 'mx-auto w-full max-w-[812px] px-4 sm:px-12 md:px-[52px]';

  return (
    <div
      ref={containerRef}
      data-marquee-zone="true"
      data-page-font={pageSettings.font}
      data-small-text={pageSettings.smallText ? 'true' : 'false'}
      data-full-width={pageSettings.fullWidth ? 'true' : 'false'}
      data-page-locked={isLocked ? 'true' : 'false'}
      data-comment-cards={hasCommentCards ? 'true' : undefined}
      className="relative min-h-full w-full pb-24"
      onMouseMove={handleCanvasMouseMove}
      onMouseLeave={handleCanvasMouseLeave}
      onDragEnter={handleCanvasDragEnter}
      onDragOver={handleCanvasDragOver}
      onDragLeave={handleCanvasDragLeave}
      onDrop={handleCanvasDrop}
      onPointerDown={handleCanvasPointerDown}
      onClick={handleCanvasClick}
    >
      {pageSettings.showTableOfContents && (
        <PageTableOfContents
          editor={editor}
          variant={canvasSize === 'medium' || canvasSize === 'wide' ? 'rail' : 'pill'}
        />
      )}

      {/* Full-Bleed Page Header: Cover Banner, Overlapping 78x78 Icon, Hover Action Strip & Multi-Line 40px Title */}
      {!hideChrome && (
        <PageChrome
          icon={pageIcon}
          cover={pageCover}
          isLocked={isLocked}
          compact={compact}
          fullWidth={pageSettings.fullWidth}
          canComment={canComment && Boolean(onCreatePageComment)}
          onChangeIcon={setPageIcon}
          onChangeCover={setPageCover}
          onRequestAddComment={() => setDiscussionsRevealed(true)}
          onUploadFile={uploadMediaFile}
          verificationSlot={verificationSlot}
        >
          <textarea
            ref={titleRef}
            rows={1}
            maxLength={MAX_PAGE_TITLE_LENGTH}
            aria-label={t('editor.pageTitle')}
            data-testid="page-title-input"
            value={titleDraft}
            disabled={effectiveReadOnly}
            onChange={(e) => {
              const nextVal = e.target.value;
              handleTitleDraftChange(nextVal);
              scheduleTitleHeightSync(e.currentTarget, nextVal.length);
              onUserTyping?.();
            }}
            onBlur={() => flushTitleCommit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                flushTitleCommit();
                editor?.commands.focus('start');
                return;
              }
              if (e.key === 'ArrowDown') {
                const el = e.currentTarget;
                const atEnd =
                  el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
                if (atEnd || el.value.length === 0) {
                  e.preventDefault();
                  flushTitleCommit();
                  editor?.commands.focus('start');
                }
              }
            }}
            placeholder={t('common.newPage')}
            className="yesson-title-input mb-2 block w-full resize-none overflow-hidden bg-transparent text-[28px] sm:text-[40px] font-bold leading-[1.2] tracking-[-0.02em] outline-none disabled:opacity-80"
          />
        </PageChrome>
      )}

      {/* Aligned Page Content Column */}
      <div data-marquee-zone="true" className={`yesson-page-column ${contentColumnClass}`}>
        {/* Synced block paste bar (shown strictly when a synced block reference is on clipboard) */}
        {copiedSyncGroupId && !effectiveReadOnly && (
          <div className="mb-3 flex items-center">
            <button
              type="button"
              data-testid="paste-synced-copy-btn"
              className="rounded-[6px] border border-[#eb5757]/40 bg-[#eb5757]/10 px-2.5 py-1 text-xs font-medium text-[#eb5757] hover:bg-[#eb5757]/15 cursor-pointer"
              onClick={() => {
                editor
                  ?.chain()
                  .focus()
                  .insertSyncedBlock({
                    syncGroupId: copiedSyncGroupId,
                    isOriginal: false,
                    sourcePageId: copiedSyncSourcePageId ?? null,
                  })
                  .run();
                showToast(t('editor.insertedSyncedBlockCopy'));
              }}
            >
              {t('editor.pasteSyncedBlock')}
            </button>
          </div>
        )}

        {/* Suggesting mode banner */}
        {suggestingMode && canComment && !isLocked && (
          <div
            data-testid="suggesting-mode-banner"
            className="mb-3 flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs"
            style={{
              borderColor: 'var(--yesson-status-ok-border)',
              backgroundColor: 'var(--yesson-status-ok-bg)',
              color: 'var(--yesson-status-ok-fg)',
            }}
          >
            <span>
              <strong>{t('editor.suggestingModeActive')}</strong>{' '}
              {t('editor.editsAreTrackedAsSuggestionsFor')}
            </span>
          </div>
        )}

        {/* Notion Backlinks Bar (Expanded / Popover / Off via Customize Page) */}
        <BacklinksBar
          mode={pageSettings.backlinksMode ?? 'popover'}
          backlinks={backlinks}
          onOpenPage={(targetId, blockUuid) => {
            if (onOpenBacklink) {
              onOpenBacklink(targetId, blockUuid);
            } else {
              onNavigatePage?.(targetId);
            }
          }}
          onOpenPagePeek={(targetId) => {
            if (onOpenBacklinkPeek) {
              onOpenBacklinkPeek(targetId);
            } else {
              onNavigatePage?.(targetId);
            }
          }}
        />

        {/* Database Row Property Stack & Empty-Row Template Picker (P-M03-05) */}
        {databaseRowMeta && (
          <>
            <RowPropertyStack
              collectionId={databaseRowMeta.collectionId}
              rowId={databaseRowMeta.rowId}
              people={people}
              startOfWeek={startOfWeek}
              workspaceId={workspaceId ?? ''}
              apiBaseUrl={apiBaseUrl}
              isLocked={effectiveReadOnly}
              isOffline={isOffline}
              canComment={canComment}
              propertyCommentCounts={commentThreads.reduce<Record<string, number>>((acc, t) => {
                if (t.anchorType === 'property' && t.propertyId && t.status === 'open') {
                  acc[t.propertyId] = (acc[t.propertyId] ?? 0) + 1;
                }
                return acc;
              }, {})}
              onCommentProperty={onCommentProperty}
              backlinks={backlinks}
              onOpenBacklink={(targetId, blockUuid) => {
                if (onOpenBacklink) onOpenBacklink(targetId, blockUuid);
                else onNavigatePage?.(targetId);
              }}
              onOpenRelatedRow={(cid, rid, title) =>
                onOpenDatabaseRowPage?.(cid, rid, title, 'side')
              }
            />
            {editor && !isLocked && editor.state.doc.textContent.trim().length === 0 && (
              <EmptyRowTemplatePicker
                templates={dbStore.getCollection(databaseRowMeta.collectionId)?.templates ?? []}
                onApplyTemplate={(tmpl) => {
                  dbStore.applyTemplateToRow(
                    databaseRowMeta.collectionId,
                    databaseRowMeta.rowId,
                    tmpl.id,
                  );
                  if (!pageTitle || pageTitle === 'Untitled') {
                    setPageTitle(tmpl.name);
                  }
                  if (tmpl.icon && !pageIcon) {
                    setPageIcon({ type: 'emoji', value: tmpl.icon });
                  }
                  if (tmpl.bodyBlocks.length > 0) {
                    editor.commands.setContent({
                      type: 'doc',
                      content: tmpl.bodyBlocks,
                    });
                  }
                }}
              />
            )}
          </>
        )}

        {/* Recursive Gutter `+` (insert below + open `/`; Alt+click above) and `⋮⋮` Drag Handle */}
        {editor && hoveredBlock && !isLocked && (
          <div
            data-testid="block-gutter"
            data-block-target={hoveredBlock.blockId}
            className="absolute z-30 flex items-center gap-0.5 select-none transition-[top,left,opacity] duration-[110ms] ease-out"
            style={{
              top: hoveredBlock.top,
              left: hoveredBlock.left,
            }}
          >
            <Tooltip content={t('editor.clickToAddBelowAltClick')} side="bottom">
              <button
                type="button"
                data-testid="block-gutter-plus"
                aria-label={t('editor.addBlock')}
                className="flex h-6 w-5 items-center justify-center rounded-[4px] opacity-55 yesson-hover hover:opacity-100 cursor-pointer transition-opacity"
                style={{ color: 'var(--yesson-text-muted)' }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  editor
                    .chain()
                    .focus()
                    .insertBlockRelative(hoveredBlock.blockId, e.altKey ? 'before' : 'after')
                    .openSlashMenu()
                    .run();
                }}
              >
                <Plus size={15} strokeWidth={1.85} />
              </button>
            </Tooltip>
            <Tooltip content={t('editor.dragToMoveOrCreateColumns')} side="bottom">
              <button
                type="button"
                data-testid="block-gutter-drag"
                aria-label={t('editor.dragBlockOrOpenMenu')}
                className="flex h-6 w-5 items-center justify-center rounded-[4px] opacity-55 yesson-hover hover:opacity-100 cursor-grab active:cursor-grabbing transition-opacity"
                style={{ color: 'var(--yesson-text-muted)' }}
                onPointerDown={handleDragHandlePointerDown}
              >
                <GripVertical size={14} strokeWidth={1.85} />
              </button>
            </Tooltip>
          </div>
        )}

        {/* Floating Drag Ghost */}
        {dragGhost && (
          <div
            data-testid="block-drag-ghost"
            className="pointer-events-none fixed z-[var(--yesson-z-tooltip,75)] max-w-[260px] truncate rounded-[8px] border px-2.5 py-1.5 text-xs font-medium opacity-90"
            style={{
              top: dragGhost.y,
              left: dragGhost.x,
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border-strong)',
              color: 'var(--yesson-text)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            {dragGhost.label}
          </div>
        )}

        {/* Crisp 4px #2383E2 Horizontal / Vertical Drop Indicator */}
        {fileDropIndicator && !dropIndicator && (
          <div
            data-testid="file-drop-indicator"
            className="pointer-events-none absolute z-40 flex items-center"
            style={{
              top: fileDropIndicator.top,
              left: fileDropIndicator.left,
              width: fileDropIndicator.width,
            }}
          >
            <div className="h-[4px] flex-1 rounded-full" style={{ backgroundColor: '#2383E2' }} />
            <span
              className="ml-2 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium shadow-sm"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              {t('editor.dropFileToInsert')}
            </span>
          </div>
        )}
        {dropIndicator && dropIndicator.kind === 'horizontal' && (
          <div
            data-testid="drop-indicator-horizontal"
            className="pointer-events-none absolute z-40 h-[4px] rounded-full"
            style={{
              top: dropIndicator.top,
              left: dropIndicator.left,
              width: dropIndicator.width,
              backgroundColor: '#2383E2',
            }}
          />
        )}
        {dropIndicator && dropIndicator.kind === 'vertical' && (
          <div
            data-testid="drop-indicator-vertical"
            className="pointer-events-none absolute z-40 w-[4px] rounded-full"
            style={{
              top: dropIndicator.top,
              left: dropIndicator.left,
              height: dropIndicator.height,
              backgroundColor: '#2383E2',
            }}
          />
        )}

        {/* Invisible Hover-Only Multi-Column Resize Dividers */}
        {columnDividers.map((div, idx) => (
          <div
            key={`col-div-${div.columnListPos}-${div.leftColIndex}-${idx}`}
            data-testid={`column-resize-divider-${idx}`}
            data-resizing={resizingDividerIdx === idx ? 'true' : 'false'}
            title={t('editor.dragToResizeColumns')}
            className="yesson-column-divider"
            style={{
              top: div.top,
              left: div.left,
              height: div.height,
            }}
            onPointerDown={(e) => handleColumnDividerPointerDown(div, idx, e)}
          />
        ))}

        {/* Marquee Selection Box */}
        {marquee && (
          <div
            data-testid="marquee-selection-box"
            className="pointer-events-none absolute z-40 rounded border"
            style={{
              left: Math.min(marquee.startX, marquee.currentX),
              top: Math.min(marquee.startY, marquee.currentY),
              width: Math.abs(marquee.currentX - marquee.startX),
              height: Math.abs(marquee.currentY - marquee.startY),
              borderColor: 'var(--yesson-accent)',
              backgroundColor: 'var(--yesson-accent-subtle)',
            }}
          />
        )}

        {/* Page Top Discussions (hidden by default when 0 comments unless revealed via hover Add comment or PageMenu) */}
        {!compact &&
          onCreatePageComment &&
          onReplyComment &&
          onToggleCommentReaction &&
          onSetCommentThreadStatus && (
            <PageDiscussionsSection
              threads={commentThreads}
              currentUserId={currentUser?.id ?? 'local-user'}
              canComment={canComment}
              people={people}
              workspaceId={workspaceId}
              apiBaseUrl={apiBaseUrl}
              enterAddsNewline={enterAddsNewline}
              forceVisible={discussionsRevealed || Boolean(pageSettings.showPageDiscussions)}
              autoFocusComposer={discussionsRevealed}
              onCreatePageComment={onCreatePageComment}
              onReply={onReplyComment}
              onEditMessage={onEditCommentMessage}
              onDeleteMessage={onDeleteCommentMessage}
              onToggleReaction={onToggleCommentReaction}
              onSetStatus={onSetCommentThreadStatus}
            />
          )}

        {/* ProseMirror / Tiptap Editor Canvas + Right-Margin Suggestion & Comment Cards */}
        <div
          className={`relative flex items-start gap-4 ${
            showInlineComments && pillsInsideEdge ? 'pr-6' : ''
          }`}
        >
          <div
            ref={mountRef}
            data-testid={editorTestId}
            data-empty-body={isBodyEmpty ? 'true' : 'false'}
            className="yesson-editor min-w-0 flex-1"
            onKeyDownCapture={handleEditorKeyDown}
            onClick={handleEditorClick}
            onContextMenu={handleEditorContextMenu}
            onMouseUp={() => {
              if (!editor || editor.isEditable || !canComment) return;
              const sel = window.getSelection();
              if (!sel || sel.isCollapsed || !sel.rangeCount || !mountRef.current) {
                setReadOnlySelection(null);
                setSelectionPos(null);
                return;
              }
              const range = sel.getRangeAt(0);
              if (!mountRef.current.contains(range.commonAncestorContainer)) return;
              const text = sel.toString().trim();
              if (!text) {
                setReadOnlySelection(null);
                setSelectionPos(null);
                return;
              }
              try {
                const p1 = editor.view.posAtDOM(range.startContainer, range.startOffset);
                const p2 = editor.view.posAtDOM(range.endContainer, range.endOffset);
                const from = Math.min(p1, p2);
                const to = Math.max(p1, p2);
                if (from < to) {
                  const rect = range.getBoundingClientRect();
                  setReadOnlySelection({ from, to, text });
                  setSelectionPos({ top: rect.top, left: rect.left });
                }
              } catch {
                // ignore unmapped DOM selection
              }
            }}
          />

          <SuggestionsMargin
            suggestions={suggestions}
            canAcceptReject={canAcceptSuggestions && !isLocked}
            editorContainerRef={mountRef}
            onAccept={(s) => {
              if (!editor || !canAcceptSuggestions) return;
              editor.commands.acceptSuggestion(s.id);
              knownSuggestionIdsRef.current.delete(s.id);
              onSuggestionAction?.('accepted', s);
              showToast(t('editor.acceptedSuggestedEdit'));
            }}
            onReject={(s) => {
              if (!editor || !canAcceptSuggestions) return;
              editor.commands.rejectSuggestion(s.id);
              knownSuggestionIdsRef.current.delete(s.id);
              onSuggestionAction?.('rejected', s);
              showToast(t('editor.rejectedSuggestedEdit'));
            }}
          />

          {showInlineComments &&
            onReplyComment &&
            onToggleCommentReaction &&
            onSetCommentThreadStatus && (
              <InlineCommentsMargin
                layout={inlineCommentsLayout}
                insideEdge={pillsInsideEdge}
                threads={commentThreads}
                editor={editor}
                editorContainerRef={mountRef}
                currentUserId={currentUser?.id ?? 'local-user'}
                canComment={canComment}
                people={people}
                workspaceId={workspaceId}
                apiBaseUrl={apiBaseUrl}
                enterAddsNewline={enterAddsNewline}
                onOpenThread={(threadId) => onSelectCommentThread?.(threadId)}
                onReply={onReplyComment}
                onEditMessage={onEditCommentMessage}
                onDeleteMessage={onDeleteCommentMessage}
                onToggleReaction={onToggleCommentReaction}
                onSetStatus={onSetCommentThreadStatus}
              />
            )}
        </div>

        {/* Inline/Hover Block NodeView Portals (P-M07-03 — zero detached bottom piles) */}
        {editor && (
          <>
            <CodeBlockPortals editor={editor} theme={theme} onToast={showToast} />
            <SimpleTablePortals editor={editor} />
            <SyncedBlockPortals
              editor={editor}
              registry={syncedBlockRegistry}
              onCopyAndSync={(gid) => {
                onCopyAndSync?.(gid);
                showToast(t('editor.copiedSyncedBlockReferenceSwitchPage'));
              }}
              onToast={showToast}
            />
            <MediaBlockPortals
              editor={editor}
              onUploadFile={uploadMediaFile}
              onUnfurlUrl={unfurlExternalUrl}
              onToast={showToast}
            />
            <TabsBlockPortals editor={editor} />
            <HtmlBlockPortals editor={editor} onToast={showToast} />
          </>
        )}

        {/* Live Inline & Linked Database Portals (P-M03-04) */}
        {editor && (
          <DatabaseBlockPortals
            editor={editor}
            people={people}
            startOfWeek={startOfWeek}
            workspaceId={workspaceId ?? ''}
            apiBaseUrl={apiBaseUrl}
            permissionLevel={permissionLevel}
            isOffline={isOffline}
            activePeekRowId={activePeekRowId}
            onClosePeek={onClosePeek}
            onExpandFullPage={onExpandFullPageDatabase}
            onOpenRowPage={onOpenDatabaseRowPage}
          />
        )}

        {/* Live /button Block Portals (P-M06-03, P-M07-03) */}
        {editor && (
          <ButtonBlockPortals
            editor={editor}
            pageId={pageId}
            pages={pages}
            onOpenPage={onNavigatePage}
            onOpenRowPage={onOpenDatabaseRowPage}
          />
        )}

        {/* Subtle Bottom Empty-Page Quick Chips (Database, Templates, Import — zero AI per R1) */}
        {!compact && !effectiveReadOnly && !databaseRowMeta && isBodyEmpty && (
          <>
            <div data-testid="empty-page-quick-chips" className="mt-4 select-none space-y-2 pt-2">
              <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('editor.getStartedWith')}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onCreateFullPageDatabase && (
                  <button
                    type="button"
                    data-testid="empty-chip-database"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yesson-radius-sm,6px)] border px-3 text-[13px] yesson-hover cursor-pointer transition-colors"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                    onClick={() => {
                      const created = onCreateFullPageDatabase('Untitled Database');
                      onNavigatePage?.(created.pageId);
                    }}
                  >
                    <Database size={14} className="opacity-75" />
                    <span>{t('common.database')}</span>
                  </button>
                )}
                {onOpenTemplates && (
                  <button
                    type="button"
                    data-testid="empty-chip-templates"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yesson-radius-sm,6px)] border px-3 text-[13px] yesson-hover cursor-pointer transition-colors"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                    onClick={onOpenTemplates}
                  >
                    <LayoutTemplate size={14} className="opacity-75" />
                    <span>{t('nav.templates')}</span>
                  </button>
                )}
                {onOpenImport && (
                  <button
                    type="button"
                    data-testid="empty-chip-import"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yesson-radius-sm,6px)] border px-3 text-[13px] yesson-hover cursor-pointer transition-colors"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                    onClick={onOpenImport}
                  >
                    <Upload size={14} className="opacity-75" />
                    <span>{t('common.import')}</span>
                  </button>
                )}
              </div>
            </div>
            <div
              aria-hidden="true"
              className="min-h-[260px] cursor-text"
              onClick={() => editor?.commands.focus('end')}
            />
          </>
        )}
      </div>

      {/* Floating Mobile Editor Formatting Bar Above Virtual Keyboard (`<= 768px`) */}
      {editor && viewport.isMobile && editorFocused && !effectiveReadOnly && (
        <MobileEditorToolbar
          editor={editor}
          keyboardInset={viewport.keyboardInset}
          bottomNavVisible={!viewport.isKeyboardOpen}
          onDismiss={() => setEditorFocused(false)}
        />
      )}

      {/* Floating 2026 Stacked Selection Toolbar */}
      {editor && selectionPos && (canEdit || canComment) && (
        <SelectionToolbar
          editor={editor}
          position={selectionPos}
          theme={theme}
          pages={pages}
          openLinkTrigger={openLinkTrigger}
          canComment={canComment}
          readOnlyCanComment={!canEdit && canComment}
          suggestingMode={suggestingMode}
          onToggleSuggestingMode={onToggleSuggestingMode}
          onTranslate={
            translation.enabled
              ? () => {
                  translation.translateRange(readOnlySelection ?? editor.state.selection);
                  setReadOnlySelection(null);
                  setSelectionPos(null);
                }
              : undefined
          }
          onStartInlineComment={
            canComment && onRequestInlineComment
              ? () => {
                  const range =
                    readOnlySelection && readOnlySelection.from < readOnlySelection.to
                      ? { from: readOnlySelection.from, to: readOnlySelection.to }
                      : { from: editor.state.selection.from, to: editor.state.selection.to };
                  if (range.from >= range.to) return;
                  const quotedText =
                    readOnlySelection?.text ||
                    editor.state.doc.textBetween(range.from, range.to, ' ').trim();
                  let blockId: string | null = null;
                  try {
                    const $from = editor.state.doc.resolve(range.from);
                    for (let d = $from.depth; d >= 1; d -= 1) {
                      const candidate = $from.node(d).attrs['blockId'];
                      if (typeof candidate === 'string' && candidate.length > 0) {
                        blockId = candidate;
                        break;
                      }
                    }
                  } catch {
                    // ignore
                  }
                  onRequestInlineComment(
                    {
                      anchorType: 'inline',
                      blockId,
                      quotedText,
                      selectionRange: range,
                      anchorTop: selectionPos?.top ?? null,
                    },
                    (threadId) => {
                      editor.commands.setCommentAnchor(threadId, range);
                    },
                  );
                  setReadOnlySelection(null);
                  setSelectionPos(null);
                }
              : undefined
          }
        />
      )}

      {/* 2026 Categorized Fuzzy `/` Slash Menu Popover */}
      {editor && slashState.active && (
        <SlashMenuPopover
          editor={editor}
          menuState={slashState}
          position={slashPos}
          selectedIndex={slashIdx}
          theme={theme}
          onSelectIndex={setSlashIdx}
          onExecuteCommand={handleSlashExecute}
        />
      )}

      {/* Real Internal Page Picker Popover for `/link_to_page` */}
      {editor && linkToPagePicker && (
        <LinkToPagePickerPopover
          position={linkToPagePicker.position}
          pages={pages}
          currentPageId={pageId}
          onSelectPage={(chosen) => {
            editor
              .chain()
              .focus()
              .insertLinkToPage({
                targetPageId: chosen.id,
                title: chosen.title || 'Untitled',
                icon: chosen.icon || '📄',
                targetType: 'page',
              })
              .run();
            setLinkToPagePicker(null);
          }}
          onClose={() => setLinkToPagePicker(null)}
        />
      )}

      {/* Searchable 2026 Block Action Menu (`⋮⋮` click or right-click) */}
      {editor && actionMenu && (
        <BlockActionMenu
          editor={editor}
          blockIds={actionMenu.blockIds}
          position={actionMenu.position}
          theme={theme}
          pages={pages}
          currentPageId={pageId}
          canComment={canComment}
          suggestingMode={suggestingMode}
          onClose={() => setActionMenu(null)}
          onTurnIntoPage={handleTurnIntoPage}
          onMoveToPage={handleMoveBlocksToPage}
          onCopyLink={handleCopyBlockLink}
          onCommentBlock={
            canComment && onRequestInlineComment
              ? (blockId) => {
                  const loc = findBlockById(editor.state, blockId);
                  const quotedText =
                    loc?.node.textContent.trim().slice(0, 120) || t('comments.block');
                  onRequestInlineComment(
                    {
                      anchorType: 'block',
                      blockId,
                      quotedText,
                    },
                    () => {},
                  );
                }
              : undefined
          }
          onToggleSuggestingMode={onToggleSuggestingMode}
          onTranslateBlocks={translation.enabled ? translation.translateBlocks : undefined}
        />
      )}

      {translation.modal}

      {/* Click-to-edit `@date` / `@remind` Mention Popover */}
      {editor && editingMention && (
        <MentionDateEditPopover
          editor={editor}
          targetPos={editingMention.pos}
          kind={editingMention.kind}
          initialDateIso={editingMention.dateIso}
          initialRemindAt={editingMention.remindAt}
          position={editingMention.position}
          onScheduleReminder={({ title, remindAtIso, blockUuid }) => {
            const created = onScheduleReminder?.({
              pageId,
              title,
              remindAtIso,
              blockUuid,
            }) ?? { id: `rem-${Date.now()}` };
            showToast(t('editor.reminderUpdatedTitle', { title }));
            return created;
          }}
          onClose={() => setEditingMention(null)}
        />
      )}

      {/* Inline :emoji: Picker Popover */}
      {editor && emojiState.active && (
        <EmojiPickerPopover
          editor={editor}
          pickerState={emojiState}
          position={emojiPos}
          selectedIndex={emojiIdx}
          onSelectIndex={setEmojiIdx}
        />
      )}

      {/* Inline @ and [[ Mention + @remind Popover */}
      {editor && mentionState.active && (
        <MentionPopover
          editor={editor}
          mentionState={mentionState}
          position={mentionPos}
          pages={pages}
          people={people}
          selectedIndex={mentionIdx}
          onSelectIndex={setMentionIdx}
          openRemindNonce={openRemindNonce}
          onCreateAndLinkPage={(title) => {
            const newId = onCreateChildPage?.(title) ?? `page-${Date.now()}`;
            showToast(t('editor.createdAndLinkedTitle', { title }));
            return { id: newId, title, icon: '📄' };
          }}
          onScheduleReminder={({ title, remindAtIso, blockUuid }) => {
            const created = onScheduleReminder?.({
              pageId,
              title,
              remindAtIso,
              blockUuid,
            }) ?? { id: `rem-${Date.now()}` };
            showToast(t('editor.reminderScheduledTitle', { title }));
            return created;
          }}
          onMentionPerson={(person, blockUuid) => {
            onMentionPerson?.(person, pageId, blockUuid);
          }}
        />
      )}

      {/* Anchored inline KaTeX Equation Popover */}
      {editor && equationModal && (
        <EquationPopover
          open
          initialLatex={equationModal.latex}
          displayMode={equationModal.displayMode}
          anchorRect={equationModal.anchorRect}
          onSave={(nextLatex) => {
            if (equationModal.displayMode) {
              editor.commands.updateBlockEquation(equationModal.pos, nextLatex);
            } else {
              editor.commands.updateInlineEquation(nextLatex, equationModal.pos);
            }
            setEquationModal(null);
          }}
          onClose={() => setEquationModal(null)}
        />
      )}

      {/* Anchored Callout Icon Picker Popover */}
      {editor && calloutIconPicker && (
        <CalloutIconPopover
          open
          onOpenChange={(open) => {
            if (!open) setCalloutIconPicker(null);
          }}
          anchorRect={calloutIconPicker.anchorRect}
          currentIcon={calloutIconPicker.icon}
          onSelect={(icon) => {
            editor.commands.setCalloutIcon(icon, calloutIconPicker.pos);
            setCalloutIconPicker(null);
          }}
        />
      )}

      {/* In-page Ctrl+F Find & Replace Bar */}
      {editor && findOpen && (
        <FindReplaceBar editor={editor} findState={findState} onClose={() => setFindOpen(false)} />
      )}

      {/* Page History Drawer with Snapshot Preview, Diff & 1-Click Restore (non-primary panes) */}
      {historyOpen && !disableBuiltInHistoryDrawer && (
        <PageHistoryDrawer
          snapshots={snapshots}
          currentMarkdown={editor ? docToMarkdown(editor.getJSON()) : ''}
          isLocked={isLocked}
          layoutMode={historyLayoutMode}
          onSelectSnapshot={(snap) => {
            if (snap.pendingDetail) {
              onLoadSnapshotDetail?.(snap.id);
            }
          }}
          onSaveSnapshot={(label) => {
            if (!editor) return;
            onSaveSnapshot?.(docToMarkdown(editor.getJSON()), label);
            showToast(
              label ? t('editor.savedCheckpointLabel', { label }) : t('editor.savedPageSnapshot'),
            );
          }}
          onRestoreSnapshot={(snap) => {
            if (editor && !editor.isDestroyed) {
              stopYjsUndoCapturing(editor.state);
            }
            onRestoreSnapshot?.(snap);
            setHistoryOpen(false);
            showToast(t('editor.restoredSnapshotVVersion', { version: snap.version }));
          }}
          onSwitchToUpdates={
            onOpenUpdates
              ? () => {
                  setHistoryOpen(false);
                  onOpenUpdates();
                }
              : undefined
          }
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}
