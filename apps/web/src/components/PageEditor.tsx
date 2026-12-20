import {
  type Awareness,
  type BreadcrumbSegment,
  createYessonExtensions,
  defaultSyncedBlockRegistry,
  docToMarkdown,
  docToStandaloneHtml,
  Editor,
  type EmojiPickerState,
  extractSuggestionsFromDoc,
  type FindReplaceState,
  getEmojiPickerState,
  getFindReplaceState,
  getMentionSuggestionState,
  getMultiBlockSelectionState,
  getSlashMenuState,
  type JSONContent,
  type MentionSuggestionState,
  type MultiBlockSelectionState,
  type PresenceUser,
  seedSyntheticDocument,
  type SlashMenuState,
  type SuggestionCardData,
  type SyncedBlockRegistry,
  TextSelection,
  type TurnIntoTarget,
  type UploadedMediaAsset,
  Y,
} from '@yesson/editor';
import { Lock, Star } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClientBacklinkItem } from '../lib/link-graph';
import { loadLastUsedColor } from '../lib/shortcuts';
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
import { AdvancedBlockControls, EquationEditorModal } from './AdvancedBlockControls';
import { BacklinksBar } from './BacklinksBar';
import { PageDiscussionsSection } from './CommentsPanel';
import { SuggestionsMargin } from './SuggestionsMargin';
import {
  BLOCK_TURN_INTO_OPTIONS,
  BlockActionMenu,
  type WorkspacePageSummary,
} from './BlockActionMenu';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { FindReplaceBar } from './FindReplaceBar';
import { MediaBlockControls } from './MediaBlockControls';
import { buildMentionOptions, MentionPopover } from './MentionPopover';
import { PageChrome } from './PageChrome';
import { PageHistoryDrawer } from './PageHistoryDrawer';
import { PageMenu } from './PageMenu';
import { SelectionToolbar } from './SelectionToolbar';
import { SlashMenuPopover } from './SlashMenuPopover';
import { DatabaseBlockPortals } from '../features/databases/DatabaseBlockPortals';
import { ButtonBlockPortals } from './ButtonBlockPortals';
import {
  EmptyRowTemplatePicker,
  RowPropertyStack,
} from '../features/databases/RowPropertyStack';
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
  onSaveSnapshot?: (markdown: string) => void;
  onRestoreSnapshot?: (snapshot: PageSnapshotEntry) => void;
  onDuplicatePage?: () => void;
  onOpenMoveModal?: () => void;
  onDeleteToTrash?: () => void;
  ancestors?: readonly BreadcrumbSegment[];
  pages?: readonly WorkspacePageSummary[];
  onNavigatePage?: (pageId: string) => void;
  onCreateChildPage?: (title: string) => string;
  onCreateFullPageDatabase?: (title: string) => { pageId: string; collectionId: string };
  onOpenDatabaseRowPage?: (
    collectionId: string,
    rowId: string,
    rowTitle: string,
    peekPreference: DatabasePeekPreference,
  ) => void;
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
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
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
  onCommentProperty?: (propertyId: string, propertyName: string) => void;
  onSuggestionAction?: (
    action: 'created' | 'accepted' | 'rejected',
    suggestion: SuggestionCardData,
  ) => void;
}

const CALLOUT_ICONS = ['💡', '⚡', '📌', '⚠️', '✅', '🔥', '📝', '🚀'] as const;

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
  if (
    first.marks?.some(
      (m) => m.type === 'suggestionInsertion' || m.type === 'suggestionDeletion',
    )
  ) {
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
  onChangeSettings,
  isLocked: controlledLocked,
  onToggleLock,
  snapshots = [],
  onSaveSnapshot,
  onRestoreSnapshot,
  onDuplicatePage,
  onOpenMoveModal,
  onDeleteToTrash,
  ancestors,
  pages = [{ id: 'page-default', title: 'Untitled Page', icon: '📄' }],
  onNavigatePage,
  onCreateChildPage,
  onCreateFullPageDatabase,
  onOpenDatabaseRowPage,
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
  localGraphOpen = false,
  onToggleLocalGraph,
  onDocumentMutated,
  theme,
  onToggleTheme,
  compact = false,
  editorTestId = 'yesson-editor',
  hideTopChromeControls = false,
  editorHandleRef,
  scrollContainerRef,
  initialViewState = null,
  onConsumeInitialViewState,
  onStatsChange,
  permissionLevel = 'full_access',
  suggestingMode = false,
  currentUser,
  commentThreads = [],
  onRequestInlineComment,
  onCreatePageComment,
  onReplyComment,
  onToggleCommentReaction,
  onSetCommentThreadStatus,
  onSelectCommentThread,
  onCommentProperty,
  onSuggestionAction,
}: PageEditorProps) {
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const dbStore = useDatabaseStore();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [, setTick] = useState(0);
  const [localTitle, setLocalTitle] = useState('Untitled Page');
  const [localIcon, setLocalIcon] = useState<PageIcon | null>(null);
  const [localCover, setLocalCover] = useState<PageCover | null>(null);
  const [localSettings, setLocalSettings] = useState<PageSettingsState>(DEFAULT_PAGE_SETTINGS);
  const [localLocked, setLocalLocked] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const pageTitle = controlledTitle ?? localTitle;
  const setPageTitle = onChangeTitle ?? setLocalTitle;
  const pageIcon = controlledIcon !== undefined ? controlledIcon : localIcon;
  const setPageIcon = onChangeIcon ?? setLocalIcon;
  const pageCover = controlledCover !== undefined ? controlledCover : localCover;
  const setPageCover = onChangeCover ?? setLocalCover;
  const pageSettings = controlledSettings ?? localSettings;
  const updateSettings = useCallback(
    (patch: Partial<PageSettingsState>) => {
      if (onChangeSettings) {
        onChangeSettings(patch);
      } else {
        setLocalSettings((prev) => ({ ...prev, ...patch }));
      }
    },
    [onChangeSettings],
  );
  const isLocked = controlledLocked !== undefined ? controlledLocked : localLocked;
  const effectiveReadOnly = isLocked || !canEdit;
  const toggleLock = useCallback(() => {
    if (onToggleLock) {
      onToggleLock();
    } else {
      setLocalLocked((prev) => !prev);
    }
  }, [onToggleLock]);

  const [findOpen, setFindOpen] = useState(false);
  const [openLinkTrigger, setOpenLinkTrigger] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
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

  const [slashState, setSlashState] = useState<SlashMenuState>({
    active: false,
    query: '',
    from: 0,
    to: 0,
    items: [],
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
  const [multiTurnIntoOpen, setMultiTurnIntoOpen] = useState(false);

  // Gutter hover, drag-and-drop, and block action menu
  const [hoveredBlock, setHoveredBlock] = useState<HoveredBlockInfo | null>(null);
  const [actionMenu, setActionMenu] = useState<{
    blockIds: readonly string[];
    position: { top: number; left: number };
  } | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [columnDividers, setColumnDividers] = useState<ColumnDividerHandle[]>([]);

  // Equation editor modal
  const [equationModal, setEquationModal] = useState<{
    pos: number;
    latex: string;
    displayMode: boolean;
  } | null>(null);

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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2200);
  }, []);

  const uploadMediaFile = useCallback(
    async (file: File): Promise<UploadedMediaAsset> => {
      if (workspaceId) {
        try {
          const endpoint = `${apiBaseUrl}/internal/blobs?workspace_id=${encodeURIComponent(workspaceId)}&filename=${encodeURIComponent(file.name || 'upload.bin')}`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'x-workspace-id': workspaceId,
              'x-filename': encodeURIComponent(file.name || 'upload.bin'),
            },
            body: file,
          });
          if (res.ok) {
            const asset = (await res.json()) as {
              id: string;
              url: string;
              original_filename: string;
              mime_type: string;
              byte_size: number;
            };
            return {
              id: asset.id,
              url: `${apiBaseUrl}${asset.url}`,
              filename: asset.original_filename,
              mimeType: asset.mime_type,
              byteSize: asset.byte_size,
            };
          }
        } catch {
          // Fall back to local object URL in standalone/offline mode
        }
      }
      return {
        id: `local-${Date.now()}`,
        url: URL.createObjectURL(file),
        filename: file.name || 'upload.bin',
        mimeType: file.type || 'application/octet-stream',
        byteSize: file.size || 0,
      };
    },
    [apiBaseUrl, workspaceId],
  );

  const unfurlExternalUrl = useCallback(
    async (url: string) => {
      const res = await fetch(`${apiBaseUrl}/internal/unfurl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!res.ok) {
        throw new Error(`Unfurl failed (${res.status})`);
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
    [apiBaseUrl],
  );

  const refreshColumnDividers = useCallback((ed: Editor) => {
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
            nextHandles.push({
              columnListPos: pos,
              leftColIndex: i,
              top: leftColRect.top - containerRect.top,
              left: leftColRect.right - containerRect.left,
              height: Math.max(24, leftColRect.height),
              listWidth: Math.max(100, listRect.width),
              widths,
            });
          }
        }
        return false;
      }
      return true;
    });
    setColumnDividers(nextHandles);
  }, []);

  const syncUiFromEditor = useCallback(
    (ed: Editor, transaction?: Editor['state']['tr']) => {
      const pureInlineTyping = Boolean(
        transaction && !suggestingModeRef.current && isPureInlineTypingTransaction(transaction),
      );
      if (!pureInlineTyping) {
        setTick((n) => n + 1);
      }

      // Selection bubble toolbar position
      const { from, to, empty } = ed.state.selection;
      if (!empty) {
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
      setEmojiState((prev) =>
        !prev.active && !nextEmoji.active
          ? prev
          : nextEmoji,
      );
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
      setSlashState((prev) =>
        !prev.active && !nextSlash.active
          ? prev
          : nextSlash,
      );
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
      setMentionState((prev) =>
        !prev.active && !nextMention.active
          ? prev
          : nextMention,
      );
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
        const nextSuggestions = extractSuggestionsFromDoc(ed.state.doc);
        setSuggestions(nextSuggestions);
        for (const s of nextSuggestions) {
          if (!knownSuggestionIdsRef.current.has(s.id)) {
            knownSuggestionIdsRef.current.add(s.id);
            onSuggestionActionRef.current?.('created', s);
          }
        }
        refreshColumnDividers(ed);
      }
    },
    [refreshColumnDividers],
  );

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const ownsYdoc = !externalYdoc;
    const ydoc = externalYdoc ?? new Y.Doc();
    const hasInitialContent = ydoc.getXmlFragment('prosemirror').length > 0;

    const instance = new Editor({
      element: el,
      extensions: createYessonExtensions({
        ydoc,
        awareness,
        presenceUser,
        undoCaptureTimeout: 150,
        syncedBlockRegistry,
        getBreadcrumbAncestors: () => ancestorsRef.current,
        onBreadcrumbNavigate: (targetId) => onNavigateRef.current?.(targetId),
        onUploadFile: uploadMediaFile,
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
        syncUiFromEditor(ed, transaction);
        if (transaction.docChanged) {
          onDocumentMutatedRef.current?.();
        }
      },
    });

    // Expose live browser 5k-block typing FPS benchmark hook (BUG-004, analogous to __YESSON_GRAPH_BENCH__)
    window.__YESSON_EDITOR_BENCH__ = {
      loadSyntheticBlocks: (count: number) => {
        const t0 = performance.now();
        const synthetic = seedSyntheticDocument(count);
        instance.commands.setContent(synthetic, { emitUpdate: false });
        const hydrateMs = Number((performance.now() - t0).toFixed(2));
        return { blockCount: instance.state.doc.childCount, hydrateMs };
      },
      getBlockCount: () => instance.state.doc.childCount,
      focusMiddleBlock: () => {
        const startIdx = Math.floor(instance.state.doc.childCount / 2);
        let pos = 0;
        let chosenIdx = 0;
        let chosenPos = 1;
        for (let i = 0; i < instance.state.doc.childCount; i += 1) {
          const child = instance.state.doc.child(i);
          if (i >= startIdx && child.type.name === 'heading') {
            chosenIdx = i;
            chosenPos = pos + Math.max(1, child.content.size);
            break;
          }
          pos += child.nodeSize;
        }
        instance.view.dispatch(
          instance.state.tr
            .setSelection(TextSelection.create(instance.state.doc, chosenPos))
            .scrollIntoView(),
        );
        instance.view.focus();
        return { blockIndex: chosenIdx, pos: chosenPos };
      },
      getTextAtMiddle: () => {
        const startIdx = Math.floor(instance.state.doc.childCount / 2);
        for (let i = startIdx; i < instance.state.doc.childCount; i += 1) {
          const child = instance.state.doc.child(i);
          if (child.type.name === 'heading') {
            return child.textContent;
          }
        }
        return '';
      },
      typeCharViaEditor: (ch: string) => {
        const from = instance.state.selection.from;
        instance.view.dispatch(instance.state.tr.insertText(ch, from));
      },
    };

    setEditor(instance);
    syncUiFromEditor(instance);

    return () => {
      delete window.__YESSON_EDITOR_BENCH__;
      instance.destroy();
      if (ownsYdoc) {
        ydoc.destroy();
      }
      setEditor(null);
    };
  }, [awareness, externalYdoc, presenceUser, syncedBlockRegistry, syncUiFromEditor, uploadMediaFile]);

  // Enforce client-side Lock Page & Permission Level + Suggesting Mode on ProseMirror/Tiptap
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const allowTyping = !isLocked && (canEdit || (canComment && suggestingMode));
    editor.setEditable(allowTyping);
    editor.commands.setSuggestingMode(suggestingMode && canComment && !isLocked);
    if (currentUser) {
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
    const el = mountRef.current.querySelector(
      `[data-block-id="${highlightBlockUuid}"]`,
    ) as HTMLElement | null;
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

  // Live word / character counts & current Canonical Markdown snapshot
  const docStats = useMemo(() => {
    if (!editor) {
      return { words: 0, chars: pageTitle.length, blocks: 0 };
    }
    const bodyText = editor.state.doc.textBetween(0, editor.state.doc.content.size, ' ', ' ').trim();
    const combined = `${pageTitle} ${bodyText}`.trim();
    const words = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
    return {
      words,
      chars: bodyText.length,
      blocks: editor.state.doc.childCount,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, editor?.state.doc, pageTitle]);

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
    const slug = (pageTitle || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
    (window as unknown as Record<string, unknown>)['__yessonLastExport'] = {
      format: 'markdown',
      filename: `${slug}.md`,
      content: md,
    };
    triggerDownload(`${slug}.md`, md, 'text/markdown;charset=utf-8');
    showToast(`Exported ${slug}.md`);
  }, [editor, getCurrentMarkdown, pageTitle, showToast]);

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
    const slug = (pageTitle || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
    (window as unknown as Record<string, unknown>)['__yessonLastExport'] = {
      format: 'html',
      filename: `${slug}.html`,
      content: result.html,
      assets: result.assets,
    };
    triggerDownload(`${slug}.html`, result.html, 'text/html;charset=utf-8');
    showToast(`Exported ${slug}.html`);
  }, [editor, pageCover, pageIcon, pageSettings, pageTitle, showToast, theme]);

  const handleCopyPageLink = useCallback(() => {
    const url = `${window.location.origin}${window.location.pathname}?page=${encodeURIComponent(pageId)}`;
    void navigator.clipboard?.writeText(url);
    showToast('Copied page link');
  }, [pageId, showToast]);

  // Global Ctrl+F / Cmd+F handler for in-page Find & Replace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keyboard navigation for Slash Menu & :emoji: picker
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!editor) return;

    if (slashState.active) {
      const count = slashState.items.length;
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
        const chosen = slashState.items[slashIdx] ?? slashState.items[0];
        if (chosen) {
          if (chosen.id === 'database_full_page' && onCreateFullPageDatabase) {
            const created = onCreateFullPageDatabase('Untitled Database');
            editor.chain().focus().deleteRange({ from: slashState.from, to: slashState.to }).insertChildPage({
              pageId: created.pageId,
              title: 'Untitled Database',
              icon: '▦',
            }).run();
            onNavigatePage?.(created.pageId);
            return;
          }
          editor.commands.executeSlashCommand(chosen.id);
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
      const opts = buildMentionOptions(mentionState, pages, people);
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
        setEmojiState((prev) => ({ ...prev, active: false }));
      }
    }
  };

  // Track hovered top-level block for `+` and `⋮⋮` gutter handle
  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dropIndicator || marquee || actionMenu) return;
    const mount = mountRef.current;
    const container = containerRef.current;
    if (!mount || !container) return;

    const pmEl = mount.querySelector('.ProseMirror');
    if (!pmEl) return;

    const topBlocks = Array.from(pmEl.children).filter((child) =>
      child.hasAttribute('data-block-id'),
    ) as HTMLElement[];

    const containerRect = container.getBoundingClientRect();
    let matched: HTMLElement | null = null;
    for (const blockEl of topBlocks) {
      const rect = blockEl.getBoundingClientRect();
      if (e.clientY >= rect.top - 4 && e.clientY <= rect.bottom + 4) {
        matched = blockEl;
        break;
      }
    }

    if (matched) {
      const blockId = matched.getAttribute('data-block-id');
      if (blockId) {
        const rect = matched.getBoundingClientRect();
        setHoveredBlock({
          blockId,
          top: rect.top - containerRect.top + 2,
          left: Math.max(0, rect.left - containerRect.left - 46),
        });
      }
    }
  };

  // Drag-and-drop via `⋮⋮` handle (click opens menu; drag reorders or creates columns)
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

    let isDragging = false;
    let latestDrop: DropIndicator | null = null;

    const computeDropTarget = (clientX: number, clientY: number): DropIndicator | null => {
      const mount = mountRef.current;
      const container = containerRef.current;
      if (!mount || !container) return null;
      const pmEl = mount.querySelector('.ProseMirror');
      if (!pmEl) return null;
      const containerRect = container.getBoundingClientRect();

      const topBlocks = Array.from(pmEl.children).filter((child) =>
        child.hasAttribute('data-block-id'),
      ) as HTMLElement[];

      for (const el of topBlocks) {
        const targetId = el.getAttribute('data-block-id');
        if (!targetId || activeIds.includes(targetId)) continue;
        const rect = el.getBoundingClientRect();
        if (clientY >= rect.top - 6 && clientY <= rect.bottom + 6) {
          const edgeZone = Math.min(84, rect.width * 0.22);
          if (clientX <= rect.left + edgeZone) {
            return {
              kind: 'vertical',
              targetBlockId: targetId,
              side: 'left',
              top: rect.top - containerRect.top,
              left: rect.left - containerRect.left - 3,
              height: Math.max(24, rect.height),
            };
          }
          if (clientX >= rect.right - edgeZone) {
            return {
              kind: 'vertical',
              targetBlockId: targetId,
              side: 'right',
              top: rect.top - containerRect.top,
              left: rect.right - containerRect.left + 1,
              height: Math.max(24, rect.height),
            };
          }
          const placement = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          return {
            kind: 'horizontal',
            targetBlockId: targetId,
            placement,
            top: (placement === 'before' ? rect.top : rect.bottom) - containerRect.top,
            left: rect.left - containerRect.left,
            width: rect.width,
          };
        }
      }
      return null;
    };

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!isDragging && Math.hypot(dx, dy) > 5) {
        isDragging = true;
        editor.commands.setActiveDragBlock(draggedBlockId);
      }
      if (isDragging) {
        latestDrop = computeDropTarget(moveEvent.clientX, moveEvent.clientY);
        setDropIndicator(latestDrop);
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      editor.commands.setActiveDragBlock(null);
      setDropIndicator(null);

      if (!isDragging) {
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
    // Start marquee when dragging from the outer canvas container or margin zone (not inside editable text)
    if (
      target !== containerRef.current &&
      !target.hasAttribute('data-marquee-zone')
    ) {
      return;
    }

    const container = containerRef.current;
    const mount = mountRef.current;
    if (!container || !mount) return;
    const containerRect = container.getBoundingClientRect();

    const startX = e.clientX - containerRect.left;
    const startY = e.clientY - containerRect.top;
    setActionMenu(null);

    const onMove = (moveEvent: PointerEvent) => {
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

  // Column divider resize drag handler
  const handleColumnDividerPointerDown = (
    divider: ColumnDividerHandle,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!editor) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const baseWidths = [...divider.widths];
    const leftIdx = divider.leftColIndex;
    const rightIdx = leftIdx + 1;

    const onMove = (moveEvent: PointerEvent) => {
      const deltaPercent = ((moveEvent.clientX - startX) / divider.listWidth) * 100;
      const nextWidths = [...baseWidths];
      const combined = (baseWidths[leftIdx] ?? 50) + (baseWidths[rightIdx] ?? 50);
      const nextLeft = Math.max(15, Math.min(combined - 15, (baseWidths[leftIdx] ?? 50) + deltaPercent));
      nextWidths[leftIdx] = Number(nextLeft.toFixed(2));
      nextWidths[rightIdx] = Number((combined - nextLeft).toFixed(2));
      editor.commands.setColumnWidths(divider.columnListPos, nextWidths);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Interactive block click delegation (checkbox, toggle caret, callout icon, equations)
  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    setActionMenu(null);
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Inline comment anchor click -> select thread in sidebar
    const commentEl = target.closest('span[data-comment-id]') as HTMLElement | null;
    if (commentEl) {
      const commentId = commentEl.getAttribute('data-comment-id');
      if (commentId) {
        onSelectCommentThread?.(commentId);
      }
    }

    // Inline mention click -> navigate to linked page
    const mentionEl = target.closest('span[data-yesson-mention]') as HTMLElement | null;
    if (mentionEl) {
      const kind = mentionEl.getAttribute('data-mention-kind');
      const targetId = mentionEl.getAttribute('data-target-id');
      if (kind === 'page' && targetId) {
        e.preventDefault();
        onNavigatePage?.(targetId);
        return;
      }
    }

    // Inline equation click -> open live KaTeX editor modal
    const inlineEq = target.closest('span[data-type="inline-equation"]') as HTMLElement | null;
    if (inlineEq) {
      const pos = editor.view.posAtDOM(inlineEq, 0);
      const node = editor.state.doc.nodeAt(pos) ?? editor.state.doc.nodeAt(Math.max(0, pos - 1));
      const actualPos =
        editor.state.doc.nodeAt(pos)?.type.name === 'inlineEquation' ? pos : Math.max(0, pos - 1);
      if (node && node.type.name === 'inlineEquation') {
        setEquationModal({
          pos: actualPos,
          latex: String(node.attrs['latex'] ?? ''),
          displayMode: false,
        });
        return;
      }
    }

    // Block equation click -> open live KaTeX editor modal
    const blockEq = target.closest('div[data-type="block-equation"]') as HTMLElement | null;
    if (blockEq) {
      const pos = editor.view.posAtDOM(blockEq, 0);
      const direct = editor.state.doc.nodeAt(pos);
      const prev = editor.state.doc.nodeAt(Math.max(0, pos - 1));
      const actualPos = direct?.type.name === 'blockEquation' ? pos : Math.max(0, pos - 1);
      const node = direct?.type.name === 'blockEquation' ? direct : prev;
      if (node && node.type.name === 'blockEquation') {
        setEquationModal({
          pos: actualPos,
          latex: String(node.attrs['latex'] ?? ''),
          displayMode: true,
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

    // Toggle / Toggle Heading caret click
    const detailsEl = target.closest(
      'details[data-type="toggle"], details[data-type="toggle-heading"]',
    ) as HTMLElement | null;
    if (detailsEl) {
      const rect = detailsEl.getBoundingClientRect();
      if (e.clientY - rect.top <= 36) {
        e.preventDefault();
        const pos = editor.view.posAtDOM(detailsEl, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          const name = resolved.node(d).type.name;
          if (name === 'toggle') {
            editor.commands.toggleBlockOpen(resolved.before(d));
            return;
          }
          if (name === 'toggleHeading') {
            editor.commands.toggleHeadingOpen(resolved.before(d));
            return;
          }
        }
      }
    }

    // Callout icon click cycles icon
    const calloutEl = target.closest('div[data-type="callout"]') as HTMLElement | null;
    if (calloutEl) {
      const rect = calloutEl.getBoundingClientRect();
      if (e.clientX - rect.left <= 40 && e.clientY - rect.top <= 42) {
        const pos = editor.view.posAtDOM(calloutEl, 0);
        const resolved = editor.state.doc.resolve(pos);
        for (let d = resolved.depth; d >= 1; d -= 1) {
          const node = resolved.node(d);
          if (node.type.name === 'callout') {
            const currentIcon = String(node.attrs['icon'] ?? '💡');
            const nextIdx =
              (CALLOUT_ICONS.indexOf(currentIcon as (typeof CALLOUT_ICONS)[number]) + 1) %
              CALLOUT_ICONS.length;
            const nextIcon = CALLOUT_ICONS[nextIdx] ?? '💡';
            editor.commands.setCalloutIcon(nextIcon, resolved.before(d));
            return;
          }
        }
      }
    }
  };

  const handleTurnIntoPage = (blockId: string) => {
    if (!editor) return;
    let blockTitle = 'Untitled Page';
    editor.state.doc.descendants((node) => {
      if (node.attrs['blockId'] === blockId) {
        blockTitle = node.textContent.trim() || 'Untitled Page';
        return false;
      }
      return true;
    });
    const newPageId = onCreateChildPage?.(blockTitle);
    editor.commands.turnBlockIntoPage(blockId, newPageId);
    showToast(`Turned into page "${blockTitle}"`);
  };

  const handleMoveBlocksToPage = (blockIds: readonly string[], targetPageId: string) => {
    if (!editor) return;
    const idSet = new Set(blockIds);
    const extracted: JSONContent[] = [];
    editor.state.doc.forEach((child) => {
      const id = child.attrs['blockId'] as string | undefined;
      if (id && idSet.has(id)) {
        extracted.push(child.toJSON() as JSONContent);
      }
    });
    if (extracted.length > 0) {
      onMoveBlocksToPage?.(targetPageId, extracted);
      editor.commands.deleteBlocksByIds(blockIds);
      editor.commands.clearBlockSelection();
      showToast(`Moved ${extracted.length} block${extracted.length > 1 ? 's' : ''} to page`);
    }
  };

  const handleCopyBlockLink = (blockId: string) => {
    const url = `${window.location.origin}${window.location.pathname}#block-${blockId}`;
    void navigator.clipboard?.writeText(url);
    showToast(`Copied link to block`);
  };

  useEffect(() => {
    onStatsChange?.(docStats);
  }, [docStats, onStatsChange]);

  useEffect(() => {
    if (!editorHandleRef) return;
    editorHandleRef.current = {
      getStats: () => docStats,
      openHistory: () => setHistoryOpen(true),
      exportMarkdown: handleExportMarkdown,
      exportHtml: handleExportHtml,
      copyLink: handleCopyPageLink,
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
          let blockTitle = 'Untitled Page';
          editor.state.doc.descendants((node) => {
            if (node.attrs['blockId'] === firstId) {
              const txt = node.textContent.trim();
              if (txt.length > 0) blockTitle = txt;
              return false;
            }
            return true;
          });
          const newPageId = onCreateChildPage?.(blockTitle);
          editor.commands.turnBlockIntoPage(firstId, newPageId);
          showToast(`Turned into page "${blockTitle}"`);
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
          showToast(blockIds.length > 1 ? `Duplicated ${blockIds.length} blocks` : 'Duplicated block');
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
          showToast(`Applied last color (${last.value.replace('_background', ' highlight')})`);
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
        showToast(`Applied last color (${last.value.replace('_background', ' highlight')})`);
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
        showToast(nextOpen ? 'Expanded all toggles' : 'Collapsed all toggles');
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
        if (emojiState.active) {
          setEmojiState((prev) => ({ ...prev, active: false }));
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
            actionMenu ||
            equationModal ||
            historyOpen,
        ),
      openFindReplace: () => {
        setFindOpen(true);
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
    docStats,
    editor,
    editorHandleRef,
    emojiState.active,
    equationModal,
    findOpen,
    handleCopyPageLink,
    handleExportHtml,
    handleExportMarkdown,
    historyOpen,
    isLocked,
    mentionState.active,
    multiSel.selectedBlockIds,
    onCreateChildPage,
    scrollContainerRef,
    showToast,
    slashState.active,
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

  return (
    <div
      ref={containerRef}
      data-marquee-zone="true"
      data-page-font={pageSettings.font}
      data-small-text={pageSettings.smallText ? 'true' : 'false'}
      data-full-width={pageSettings.fullWidth ? 'true' : 'false'}
      data-page-locked={isLocked ? 'true' : 'false'}
      className={`relative mx-auto ${
        compact
          ? 'px-10 py-4'
          : pageSettings.fullWidth
            ? 'max-w-full px-12 py-6'
            : 'max-w-4xl px-14 py-8'
      }`}
      onMouseMove={handleCanvasMouseMove}
      onPointerDown={handleCanvasPointerDown}
    >
      {/* Toast feedback */}
      {toast && (
        <div
          data-testid="editor-toast"
          className="fixed bottom-4 right-4 z-50 rounded-lg bg-neutral-900 px-3 py-1.5 text-xs text-white shadow-lg"
        >
          {toast}
        </div>
      )}

      {/* Top minimal page bar */}
      <div
        className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="editor-undo"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor?.commands.yjsUndo()}
            title="Undo (Ctrl+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            data-testid="editor-redo"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor?.commands.yjsRedo()}
            title="Redo (Ctrl+Shift+Z)"
          >
            Redo
          </button>
          <button
            type="button"
            data-testid="editor-find-btn"
            className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => setFindOpen((v) => !v)}
            title="Find & Replace (Ctrl+F)"
          >
            Find (Ctrl+F)
          </button>
          {copiedSyncGroupId && (
            <button
              type="button"
              data-testid="paste-synced-copy-btn"
              className="rounded border border-red-400/60 bg-red-500/10 px-2 py-1 text-red-600 dark:text-red-400 hover:bg-red-500/20 cursor-pointer"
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
                showToast('Inserted synced block copy');
              }}
            >
              ⇄ Paste synced copy
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isLocked && (
            <button
              type="button"
              data-testid="page-locked-badge"
              className="flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-amber-700 dark:text-amber-300 cursor-pointer"
              onClick={toggleLock}
              title="Click to unlock page"
            >
              <Lock size={12} />
              Locked
            </button>
          )}
          <span className="opacity-60 font-mono" data-testid="editor-block-count">
            {editor ? `${editor.state.doc.childCount} blocks` : '0 blocks'}
          </span>
          {!hideTopChromeControls && (
            <>
              <button
                type="button"
                data-testid="page-favorite-toggle"
                title={pageSettings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                className="flex h-7 w-7 items-center justify-center rounded border hover:bg-neutral-500/10 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => updateSettings({ isFavorite: !pageSettings.isFavorite })}
              >
                <Star
                  size={14}
                  className={pageSettings.isFavorite ? 'fill-amber-400 text-amber-400' : 'opacity-65'}
                />
              </button>
              <button
                type="button"
                data-testid="theme-toggle"
                className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={onToggleTheme}
              >
                {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
              </button>
              <PageMenu
                settings={pageSettings}
                isLocked={isLocked}
                wordCount={docStats.words}
                charCount={docStats.chars}
                blockCount={docStats.blocks}
                onChangeSettings={updateSettings}
                onToggleLock={toggleLock}
                onCopyLink={handleCopyPageLink}
                onDuplicate={() => onDuplicatePage?.()}
                onMoveTo={() => onOpenMoveModal?.()}
                onOpenHistory={() => setHistoryOpen(true)}
                onExportMarkdown={handleExportMarkdown}
                onExportHtml={handleExportHtml}
                onDeleteToTrash={() => onDeleteToTrash?.()}
                localGraphOpen={localGraphOpen}
                onToggleLocalGraph={onToggleLocalGraph}
              />
            </>
          )}
        </div>
      </div>

      {/* Quick Block insert strip (zero AI) */}
      <div
        data-testid="quick-insert-bar"
        className="mb-5 flex flex-wrap items-center gap-1 text-[11px]"
      >
        <span className="mr-1 opacity-60">Insert:</span>
        <button
          type="button"
          data-testid="insert-todo"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
        >
          To-do
        </button>
        <button
          type="button"
          data-testid="insert-toggle"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertToggle({ summary: 'Toggle details' }).run()}
        >
          Toggle
        </button>
        <button
          type="button"
          data-testid="insert-toggle-h1"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor
              ?.chain()
              .focus()
              .insertToggleHeading({ level: 1, summary: 'Toggle Heading 1' })
              .run()
          }
        >
          Toggle H1
        </button>
        <button
          type="button"
          data-testid="insert-quote-large"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().setBlockquote().setQuoteSize('large').run()}
        >
          Large Quote
        </button>
        <button
          type="button"
          data-testid="insert-callout"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor?.chain().focus().insertCallout({ icon: '💡', color: 'blue' }).run()
          }
        >
          Callout
        </button>
        <button
          type="button"
          data-testid="insert-divider"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
        >
          Divider
        </button>
        <button
          type="button"
          data-testid="insert-child-page"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertChildPage({ title: 'Sub-page' }).run()}
        >
          Child Page
        </button>
        <button
          type="button"
          data-testid="insert-link-to-page"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor?.chain().focus().insertLinkToPage({ title: 'Architecture Spec' }).run()
          }
        >
          Link to Page
        </button>
        <button
          type="button"
          data-testid="insert-table"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertSimpleTable({ rows: 3, cols: 3 }).run()}
        >
          Table
        </button>
        <button
          type="button"
          data-testid="insert-columns"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertColumns(2).run()}
        >
          2 Cols
        </button>
        <button
          type="button"
          data-testid="insert-mermaid"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor
              ?.chain()
              .focus()
              .insertMermaidBlock('graph LR\n  A[Edit] --> B[Preview]')
              .run()
          }
        >
          Mermaid
        </button>
        <button
          type="button"
          data-testid="insert-block-equation"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor
              ?.chain()
              .focus()
              .insertBlockEquation('\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}')
              .run()
          }
        >
          Equation
        </button>
        <button
          type="button"
          data-testid="insert-synced-block"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() =>
            editor?.chain().focus().insertSyncedBlock({ sourcePageId: pageId }).run()
          }
        >
          Synced
        </button>
        <button
          type="button"
          data-testid="insert-toc"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertTableOfContents().run()}
        >
          TOC
        </button>
        <button
          type="button"
          data-testid="insert-breadcrumb"
          className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={() => editor?.chain().focus().insertBreadcrumb().run()}
        >
          Breadcrumb
        </button>
      </div>

      {/* Multi-Block Bulk Action Bar */}
      {editor && multiSel.selectedBlockIds.length > 0 && (
        <div
          data-testid="multi-block-toolbar"
          className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-1.5 text-xs"
        >
          <span className="font-semibold text-blue-600 dark:text-blue-400">
            {multiSel.selectedBlockIds.length} block
            {multiSel.selectedBlockIds.length === 1 ? '' : 's'} selected
          </span>

          <div className="relative">
            <button
              type="button"
              data-testid="multi-turn-into-btn"
              className="rounded border px-2 py-0.5 hover:bg-blue-500/15 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => setMultiTurnIntoOpen((v) => !v)}
            >
              Turn into ▾
            </button>
            {multiTurnIntoOpen && (
              <div
                data-testid="multi-turn-into-menu"
                className="absolute left-0 top-7 z-50 w-44 max-h-60 overflow-y-auto rounded-lg border p-1 shadow-xl"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                {BLOCK_TURN_INTO_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`multi-turn-into-${opt.id}`}
                    className="w-full rounded px-2 py-1 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
                    onClick={() => {
                      editor.commands.turnBlocksInto(
                        multiSel.selectedBlockIds,
                        opt.id as TurnIntoTarget,
                      );
                      setMultiTurnIntoOpen(false);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="multi-color-blue"
            className="rounded border px-2 py-0.5 hover:bg-blue-500/15 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() =>
              editor.commands.setBlocksColor(multiSel.selectedBlockIds, {
                backgroundColor: 'blue_background',
              })
            }
          >
            Highlight Blue
          </button>

          <button
            type="button"
            data-testid="multi-indent-btn"
            className="rounded border px-2 py-0.5 hover:bg-blue-500/15 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor.commands.indentBlocksByIds(multiSel.selectedBlockIds)}
          >
            Indent
          </button>

          <button
            type="button"
            data-testid="multi-outdent-btn"
            className="rounded border px-2 py-0.5 hover:bg-blue-500/15 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor.commands.outdentBlocksByIds(multiSel.selectedBlockIds)}
          >
            Outdent
          </button>

          <button
            type="button"
            data-testid="multi-duplicate-btn"
            className="rounded border px-2 py-0.5 hover:bg-blue-500/15 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => editor.commands.duplicateBlocksByIds(multiSel.selectedBlockIds)}
          >
            Duplicate
          </button>

          <button
            type="button"
            data-testid="multi-delete-btn"
            className="rounded border border-red-400/60 px-2 py-0.5 text-red-600 dark:text-red-400 hover:bg-red-500/15 cursor-pointer"
            onClick={() => {
              editor.commands.deleteBlocksByIds(multiSel.selectedBlockIds);
              editor.commands.clearBlockSelection();
            }}
          >
            Delete
          </button>

          <button
            type="button"
            data-testid="multi-clear-btn"
            className="ml-auto opacity-70 hover:opacity-100 cursor-pointer"
            onClick={() => editor.commands.clearBlockSelection()}
          >
            Clear
          </button>
        </div>
      )}

      {/* Page Chrome: Cover Banner + Icon Picker + Add Icon/Cover controls */}
      <PageChrome
        icon={pageIcon}
        cover={pageCover}
        isLocked={isLocked}
        onChangeIcon={setPageIcon}
        onChangeCover={setPageCover}
        onUploadFile={uploadMediaFile}
      />

      {/* Editable Page Title */}
      <input
        type="text"
        data-testid="page-title-input"
        value={pageTitle}
        disabled={effectiveReadOnly}
        onChange={(e) => setPageTitle(e.target.value)}
        placeholder="Untitled"
        className="mb-2 w-full bg-transparent text-4xl font-bold tracking-tight outline-none disabled:opacity-80"
      />

      {/* Suggesting mode banner */}
      {suggestingMode && canComment && !isLocked && (
        <div
          data-testid="suggesting-mode-banner"
          className="mb-3 flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          <span>
            <strong>Suggesting mode active</strong> — edits are tracked as suggestions for review.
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
            isLocked={effectiveReadOnly}
            canComment={canComment}
            propertyCommentCounts={commentThreads.reduce<Record<string, number>>((acc, t) => {
              if (t.anchorType === 'property' && t.propertyId && t.status === 'open') {
                acc[t.propertyId] = (acc[t.propertyId] ?? 0) + 1;
              }
              return acc;
            }, {})}
            onCommentProperty={onCommentProperty}
          />
          {editor &&
            !isLocked &&
            editor.state.doc.textContent.trim().length === 0 && (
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

      {/* Gutter `+` (insert below; Alt+click above) and `⋮⋮` Drag Handle */}
      {editor && hoveredBlock && !isLocked && (
        <div
          data-testid="block-gutter"
          data-block-target={hoveredBlock.blockId}
          className="absolute z-30 flex items-center gap-0.5 select-none"
          style={{
            top: hoveredBlock.top,
            left: hoveredBlock.left,
          }}
        >
          <button
            type="button"
            data-testid="block-gutter-plus"
            title="Click to add below · Alt+click to add above"
            className="flex h-6 w-5 items-center justify-center rounded text-sm opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              editor
                .chain()
                .focus()
                .insertBlockRelative(hoveredBlock.blockId, e.altKey ? 'before' : 'after')
                .run();
            }}
          >
            +
          </button>
          <button
            type="button"
            data-testid="block-gutter-drag"
            title="Drag to move or create columns · Click to open menu"
            className="flex h-6 w-5 items-center justify-center rounded text-xs tracking-tighter opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-grab active:cursor-grabbing"
            onPointerDown={handleDragHandlePointerDown}
          >
            ⋮⋮
          </button>
        </div>
      )}

      {/* Live Horizontal / Vertical Drop Indicator */}
      {dropIndicator && dropIndicator.kind === 'horizontal' && (
        <div
          data-testid="drop-indicator-horizontal"
          className="pointer-events-none absolute z-40 h-0.5 rounded bg-blue-500 shadow"
          style={{
            top: dropIndicator.top,
            left: dropIndicator.left,
            width: dropIndicator.width,
          }}
        />
      )}
      {dropIndicator && dropIndicator.kind === 'vertical' && (
        <div
          data-testid="drop-indicator-vertical"
          className="pointer-events-none absolute z-40 w-1 rounded bg-blue-500 shadow"
          style={{
            top: dropIndicator.top,
            left: dropIndicator.left,
            height: dropIndicator.height,
          }}
        />
      )}

      {/* Draggable Multi-Column Resize Dividers */}
      {columnDividers.map((div, idx) => (
        <div
          key={`col-div-${div.columnListPos}-${div.leftColIndex}-${idx}`}
          data-testid={`column-resize-divider-${idx}`}
          title="Drag to resize columns"
          className="absolute z-30 w-2 -ml-1 cursor-col-resize hover:bg-blue-500/35 rounded transition-colors"
          style={{
            top: div.top,
            left: div.left,
            height: div.height,
          }}
          onPointerDown={(e) => handleColumnDividerPointerDown(div, e)}
        />
      ))}

      {/* Marquee Selection Box */}
      {marquee && (
        <div
          data-testid="marquee-selection-box"
          className="pointer-events-none absolute z-40 rounded border border-blue-500 bg-blue-500/15"
          style={{
            left: Math.min(marquee.startX, marquee.currentX),
            top: Math.min(marquee.startY, marquee.currentY),
            width: Math.abs(marquee.currentX - marquee.startX),
            height: Math.abs(marquee.currentY - marquee.startY),
          }}
        />
      )}

      {/* Page Top Discussions (P-M04-03) */}
      {!compact && onCreatePageComment && onReplyComment && onToggleCommentReaction && onSetCommentThreadStatus && (
        <PageDiscussionsSection
          threads={commentThreads}
          currentUserId={currentUser?.id ?? 'person-alex'}
          canComment={canComment}
          people={people}
          onCreatePageComment={onCreatePageComment}
          onReply={onReplyComment}
          onToggleReaction={onToggleCommentReaction}
          onSetStatus={onSetCommentThreadStatus}
        />
      )}

      {/* ProseMirror / Tiptap Editor Canvas + Right-Margin Suggestion Cards */}
      <div className="flex items-start gap-4">
        <div
          ref={mountRef}
          data-testid={editorTestId}
          className="yesson-editor min-w-0 flex-1"
          onKeyDownCapture={handleEditorKeyDown}
          onClick={handleEditorClick}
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
          onAccept={(s) => {
            if (!editor || !canAcceptSuggestions) return;
            editor.commands.acceptSuggestion(s.id);
            knownSuggestionIdsRef.current.delete(s.id);
            onSuggestionAction?.('accepted', s);
            showToast('Accepted suggested edit');
          }}
          onReject={(s) => {
            if (!editor || !canAcceptSuggestions) return;
            editor.commands.rejectSuggestion(s.id);
            knownSuggestionIdsRef.current.delete(s.id);
            onSuggestionAction?.('rejected', s);
            showToast('Rejected suggested edit');
          }}
        />
      </div>

      {/* Advanced Block Controls (Simple Tables, Code/Mermaid, Synced Blocks) */}
      {editor && (
        <AdvancedBlockControls
          editor={editor}
          theme={theme}
          registry={syncedBlockRegistry}
          onCopyAndSync={(gid) => {
            onCopyAndSync?.(gid);
            showToast('Copied synced block reference — switch page to paste');
          }}
          onToast={showToast}
        />
      )}

      {/* Media & Embed Block Controls (Image, Video, Audio, File, PDF, Bookmark, Embed) */}
      {editor && (
        <MediaBlockControls
          editor={editor}
          onUploadFile={uploadMediaFile}
          onUnfurlUrl={unfurlExternalUrl}
          onToast={showToast}
        />
      )}

      {/* Live Inline & Linked Database Portals (P-M03-04) */}
      {editor && (
        <DatabaseBlockPortals
          editor={editor}
          people={people}
          startOfWeek={startOfWeek}
          onOpenRowPage={onOpenDatabaseRowPage}
        />
      )}

      {/* Live /button Block Portals (P-M06-03) */}
      {editor && (
        <ButtonBlockPortals
          editor={editor}
          onOpenPage={onNavigatePage}
          onOpenRowPage={onOpenDatabaseRowPage}
        />
      )}

      {/* Floating Selection Bubble Toolbar */}
      {editor && selectionPos && (canEdit || canComment) && (
        <SelectionToolbar
          editor={editor}
          position={selectionPos}
          theme={theme}
          openLinkTrigger={openLinkTrigger}
          canComment={canComment}
          readOnlyCanComment={!canEdit && canComment}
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

      {/* Categorized Fuzzy `/` Slash Menu Popover */}
      {editor && slashState.active && (
        <SlashMenuPopover
          editor={editor}
          menuState={slashState}
          position={slashPos}
          selectedIndex={slashIdx}
          onSelectIndex={setSlashIdx}
          onExecuteCommand={(commandId) => {
            if (commandId === 'database_full_page' && onCreateFullPageDatabase) {
              const created = onCreateFullPageDatabase('Untitled Database');
              editor
                .chain()
                .focus()
                .deleteRange({ from: slashState.from, to: slashState.to })
                .insertChildPage({
                  pageId: created.pageId,
                  title: 'Untitled Database',
                  icon: '▦',
                })
                .run();
              onNavigatePage?.(created.pageId);
              return true;
            }
            return false;
          }}
        />
      )}

      {/* Block Action Menu (`⋮⋮` click) */}
      {editor && actionMenu && (
        <BlockActionMenu
          editor={editor}
          blockIds={actionMenu.blockIds}
          position={actionMenu.position}
          theme={theme}
          pages={pages}
          currentPageId={pageId}
          onClose={() => setActionMenu(null)}
          onTurnIntoPage={handleTurnIntoPage}
          onMoveToPage={handleMoveBlocksToPage}
          onCopyLink={handleCopyBlockLink}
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
          onCreateAndLinkPage={(title) => {
            const newId = onCreateChildPage?.(title) ?? `page-${Date.now()}`;
            showToast(`Created and linked “${title}”`);
            return { id: newId, title, icon: '📄' };
          }}
          onScheduleReminder={({ title, remindAtIso, blockUuid }) => {
            const created = onScheduleReminder?.({
              pageId,
              title,
              remindAtIso,
              blockUuid,
            }) ?? { id: `rem-${Date.now()}` };
            showToast(`Reminder scheduled: ${title}`);
            return created;
          }}
          onMentionPerson={(person, blockUuid) => {
            onMentionPerson?.(person, pageId, blockUuid);
          }}
        />
      )}

      {/* KaTeX Equation Live Preview Editor Modal */}
      {editor && equationModal && (
        <EquationEditorModal
          initialLatex={equationModal.latex}
          displayMode={equationModal.displayMode}
          onSave={(nextLatex) => {
            if (equationModal.displayMode) {
              editor.commands.updateBlockEquation(equationModal.pos, nextLatex);
            } else {
              editor.commands.updateInlineEquation(nextLatex, equationModal.pos);
            }
          }}
          onClose={() => setEquationModal(null)}
        />
      )}

      {/* In-page Ctrl+F Find & Replace Bar */}
      {editor && findOpen && (
        <FindReplaceBar
          editor={editor}
          findState={findState}
          onClose={() => setFindOpen(false)}
        />
      )}

      {/* Unlimited Page History Drawer with Snapshot Diff & 1-Click Restore */}
      {historyOpen && (
        <PageHistoryDrawer
          snapshots={snapshots}
          currentMarkdown={editor ? docToMarkdown(editor.getJSON()) : ''}
          isLocked={isLocked}
          onSaveSnapshot={() => {
            if (!editor) return;
            onSaveSnapshot?.(docToMarkdown(editor.getJSON()));
            showToast('Saved page snapshot');
          }}
          onRestoreSnapshot={(snap) => {
            onRestoreSnapshot?.(snap);
            setHistoryOpen(false);
            showToast(`Restored snapshot v${snap.version}`);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}
