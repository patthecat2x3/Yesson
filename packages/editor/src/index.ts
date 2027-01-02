export const EDITOR_PACKAGE_VERSION = '0.4.0';

export { Editor } from '@tiptap/core';
export type { JSONContent } from '@tiptap/core';
export type { StarterKitOptions } from '@tiptap/starter-kit';
export { TextSelection } from '@tiptap/pm/state';
export * as Y from 'yjs';
export { IndexeddbPersistence } from 'y-indexeddb';
export { Awareness } from 'y-protocols/awareness';
export { yCursorPlugin, yCursorPluginKey, ySyncPluginKey } from 'y-prosemirror';
export { isUuidV7 } from '@yesson/contracts';

export {
  buildRemoteCursorElement,
  buildRemoteSelectionAttrs,
  COLLABORATOR_COLORS,
  createPresenceTrackingPlugin,
  findActiveBlockIdAtSelection,
  getCollaboratorsFromAwareness,
  hexToRgba,
  pickCollaboratorColor,
  presenceTrackingPluginKey,
} from './extensions/presence.js';
export type { CollaboratorPresence, PresenceUser } from './extensions/presence.js';

export { BLOCK_ID_TYPES, BlockIdExtension, blockIdPluginKey } from './extensions/block-id.js';
export type { BlockIdOptions } from './extensions/block-id.js';

export {
  BlockVirtualizationExtension,
  blockVirtualizeKey,
} from './extensions/block-virtualization.js';
export type {
  BlockVirtualizationOptions,
  BlockVirtualizationState,
} from './extensions/block-virtualization.js';

export {
  BlockActionsExtension,
  cloneNodeWithoutBlockIds,
  convertBlockNode,
  convertBlockNodeToNodes,
  createMoveBlocksTransaction,
  extractBlockChildrenForPage,
  findBlockById,
} from './extensions/block-actions.js';
export type { BlockLocation, TurnIntoTarget } from './extensions/block-actions.js';

export {
  applyTranslations,
  detachCopiedBlocks,
  extractTranslatableRuns,
  insertTranslationBelow,
  readTranslationTarget,
  replaceWithTranslation,
} from './text-translation.js';
export type { TranslatableRun, TranslationTarget } from './text-translation.js';

export {
  getMultiBlockSelectionState,
  MultiBlockSelectionExtension,
  multiBlockSelectionPluginKey,
} from './extensions/multi-block-selection.js';
export type { MultiBlockSelectionState } from './extensions/multi-block-selection.js';

export {
  BlockColorExtension,
  COLORABLE_BLOCK_TYPES,
  NOTION_BACKGROUND_COLORS,
  NOTION_COLOR_HUES,
  NOTION_COLOR_PALETTE,
  NotionColorMark,
} from './extensions/notion-color.js';
export type {
  NotionBackgroundColor,
  NotionColorEntry,
  NotionColorHue,
} from './extensions/notion-color.js';

export { CALLOUT_ICON_PICKER_EVENT, CalloutNode } from './extensions/callout.js';
export type { CalloutAttributes, CalloutIconPickerEventDetail } from './extensions/callout.js';
export { ButtonBlockNode } from './extensions/button-block.js';
export type { ButtonBlockAttributes } from './extensions/button-block.js';

export { NestedBlockNode, NestedChildrenNode } from './extensions/nested-blocks.js';

export {
  getToggleBodyChildCount,
  getToggleSummaryText,
  ToggleNode,
  ToggleSummaryNode,
  toggleSummaryMigrationPluginKey,
} from './extensions/toggle.js';
export type { ToggleAttributes } from './extensions/toggle.js';

export { TabPanelNode, TabsNode } from './extensions/tabs.js';
export type {
  InsertTabsOptions,
  TabPanelAttributes,
  TabsBlockAttributes,
} from './extensions/tabs.js';

export {
  HTML_BLOCK_IFRAME_REFERRER,
  HTML_BLOCK_IFRAME_SANDBOX,
  HTML_BLOCK_PRESETS,
  HtmlBlockNode,
} from './extensions/html-block.js';
export type {
  HtmlBlockAttributes,
  HtmlBlockPreset,
  HtmlBlockViewMode,
} from './extensions/html-block.js';

export { ToggleHeadingNode } from './extensions/toggle-heading.js';
export type { ToggleHeadingAttributes, ToggleHeadingLevel } from './extensions/toggle-heading.js';

export { TaskItemNode, TaskListNode } from './extensions/task-list.js';
export type { TaskItemAttributes } from './extensions/task-list.js';

export { QuoteNode } from './extensions/quote.js';
export type { QuoteAttributes, QuoteSize } from './extensions/quote.js';

export { ChildPageNode, LinkToPageNode } from './extensions/page-blocks.js';
export type { ChildPageAttributes, LinkToPageAttributes } from './extensions/page-blocks.js';

export { InlineDatabaseNode, LinkedDatabaseNode } from './extensions/database-blocks.js';
export type {
  InlineDatabaseAttributes,
  LinkedDatabaseAttributes,
} from './extensions/database-blocks.js';

export {
  CODE_BLOCK_LANGUAGES,
  codeHighlightPluginKey,
  CodeBlockNode,
} from './extensions/code-block.js';
export type {
  CodeBlockAttributes,
  CodeBlockLanguage,
  MermaidViewMode,
} from './extensions/code-block.js';

export { ColumnListNode, ColumnNode } from './extensions/columns.js';
export type { ColumnAttributes, ColumnSplitSide } from './extensions/columns.js';

export {
  SimpleTableCellNode,
  SimpleTableNode,
  SimpleTableRowNode,
} from './extensions/simple-table.js';
export type {
  SimpleTableAttributes,
  SimpleTableCellAttributes,
} from './extensions/simple-table.js';

export {
  escapeLatexFallbackHtml,
  InlineEquationNode,
  MAX_EQUATION_LATEX_LENGTH,
  renderLatexToHtml,
} from './extensions/inline-equation.js';
export type { InlineEquationAttributes } from './extensions/inline-equation.js';

export { BlockEquationNode } from './extensions/block-equation.js';
export type { BlockEquationAttributes } from './extensions/block-equation.js';

export {
  defaultSyncedBlockRegistry,
  SyncedBlockNode,
  syncedBlockPluginKey,
  SyncedBlockRegistry,
} from './extensions/synced-block.js';
export type { SyncedBlockAttributes } from './extensions/synced-block.js';

export { extractDocumentHeadings, TableOfContentsNode } from './extensions/table-of-contents.js';
export type { TocHeadingEntry } from './extensions/table-of-contents.js';

export { BreadcrumbNode } from './extensions/breadcrumb.js';
export type { BreadcrumbExtensionOptions, BreadcrumbSegment } from './extensions/breadcrumb.js';

export { ImageBlockNode, sanitizeMediaUrl } from './extensions/image-block.js';
export type { ImageBlockAttributes, MediaAlignment } from './extensions/image-block.js';

export { VideoBlockNode } from './extensions/video-block.js';
export type { VideoBlockAttributes, VideoProvider } from './extensions/video-block.js';

export { AudioBlockNode } from './extensions/audio-block.js';
export type { AudioBlockAttributes, AudioProvider } from './extensions/audio-block.js';

export { FileBlockNode, formatByteSize } from './extensions/file-block.js';
export type { FileBlockAttributes } from './extensions/file-block.js';

export { PdfBlockNode } from './extensions/pdf-block.js';
export type { PdfBlockAttributes } from './extensions/pdf-block.js';

export { BookmarkBlockNode } from './extensions/bookmark-block.js';
export type { BookmarkBlockAttributes } from './extensions/bookmark-block.js';

export {
  EMBED_IFRAME_SANDBOX,
  EMBED_PROVIDERS,
  EmbedBlockNode,
  resolveEmbedProvider,
} from './extensions/embed-block.js';
export type {
  EmbedBlockAttributes,
  EmbedProvider,
  ResolvedEmbed,
} from './extensions/embed-block.js';

export {
  inferFileMimeType,
  inspectCsvForSimpleTable,
  isNotionClipboardHtml,
  looksLikeMarkdown,
  MAX_SMART_PASTE_CSV_CELLS,
  MAX_SMART_PASTE_CSV_ROWS,
  parseCsvToSimpleTable,
  parseHtmlToBlocks,
  parseMarkdownToBlocks,
  SmartPasteExtension,
  smartPastePluginKey,
} from './extensions/smart-paste.js';
export type {
  CsvSimpleTableInspection,
  SmartPasteOptions,
  UploadedMediaAsset,
} from './extensions/smart-paste.js';

export {
  EMOJI_CATALOG,
  EmojiPickerExtension,
  emojiPickerPluginKey,
  filterEmoji,
  getEmojiPickerState,
} from './extensions/emoji-picker.js';
export type { EmojiItem, EmojiPickerOptions, EmojiPickerState } from './extensions/emoji-picker.js';

export {
  formatReminderLabel,
  getDateMentionPresets,
  getMentionSuggestionState,
  MentionNode,
  MentionSuggestionExtension,
  mentionSuggestionPluginKey,
} from './extensions/mention.js';
export type {
  DateMentionPreset,
  MentionAttributes,
  MentionKind,
  MentionSuggestionState,
  MentionTrigger,
} from './extensions/mention.js';

export {
  FindReplaceExtension,
  findReplacePluginKey,
  getFindReplaceState,
} from './extensions/find-replace.js';
export type { FindReplaceState, SearchMatchRange } from './extensions/find-replace.js';

export {
  computeGutterPosition,
  createMoveBlockTransaction,
  DragHandleExtension,
  dragHandlePluginKey,
  findBlockLocationInDoc,
  findTopLevelBlockById,
  snapToDevicePixel,
} from './extensions/drag-handle.js';
export type {
  AnyBlockLocation,
  BlockMovePlacement,
  DragHandleState,
  GutterPositionInput,
  GutterPositionResult,
  TopLevelBlockLocation,
} from './extensions/drag-handle.js';

export {
  filterSlashCommands,
  getSlashMenuState,
  SLASH_MENU_COMMANDS,
  SlashMenuExtension,
  slashMenuPluginKey,
} from './extensions/slash-menu.js';
export type {
  SlashCommandCategory,
  SlashCommandItem,
  SlashMenuState,
} from './extensions/slash-menu.js';

export {
  getCachedHydratedProseMirrorDoc,
  invalidateCachedHydratedProseMirrorDoc,
  setCachedHydratedProseMirrorDoc,
  stopYjsUndoCapturing,
  targetedYjsPluginKey,
  TargetedYjsSyncController,
  YESSON_YJS_INITIAL_SEED_ORIGIN,
  YESSON_YJS_LOCAL_ORIGIN,
  YESSON_YJS_RESTORE_ORIGIN,
  YjsBindingExtension,
  yUndoPlugin,
  yUndoPluginKey,
} from './extensions/yjs-binding.js';
export type { YjsBindingOptions } from './extensions/yjs-binding.js';

export {
  compareDocumentStructure,
  computeLineDiff,
  docToMarkdown,
  markdownToDoc,
  parseMarkdownWithFrontmatter,
} from './markdown.js';
export type {
  DiffLine,
  MarkdownSerializeOptions,
  PageFrontmatter,
  ParsedMarkdownDocument,
  RoundTripReport,
} from './markdown.js';

export { docToStandaloneHtml, sanitizeCssBackground } from './html-export.js';
export type { ExportedAssetRef, HtmlExportOptions, HtmlExportResult } from './html-export.js';

export { CommentAnchorMark } from './extensions/comment-anchor.js';
export type { CommentAnchorAttributes } from './extensions/comment-anchor.js';

export {
  extractSuggestionsFromDoc,
  SuggestedEditsExtension,
  suggestedEditsPluginKey,
  SuggestionDeletionMark,
  SuggestionInsertionMark,
} from './extensions/suggested-edits.js';
export type {
  SuggestedEditsOptions,
  SuggestedEditsStorage,
  SuggestionAuthor,
  SuggestionCardData,
} from './extensions/suggested-edits.js';

export {
  applyForwardCrdtRestoreToYDoc,
  createYessonExtensions,
  createYessonSchema,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  seedSyntheticDocument,
} from './factory.js';
export type { YessonEditorExtensionsOptions } from './factory.js';

export { setEditorLocalization } from './extensions/localization.js';
