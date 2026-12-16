export const EDITOR_PACKAGE_VERSION = '0.2.0';

export { Editor } from '@tiptap/core';
export type { StarterKitOptions } from '@tiptap/starter-kit';
export { TextSelection } from '@tiptap/pm/state';
export * as Y from 'yjs';
export { ySyncPluginKey } from 'y-prosemirror';
export { isUuidV7 } from '@yesson/contracts';

export { BLOCK_ID_TYPES, BlockIdExtension, blockIdPluginKey } from './extensions/block-id.js';
export type { BlockIdOptions } from './extensions/block-id.js';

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

export { CalloutNode } from './extensions/callout.js';
export type { CalloutAttributes } from './extensions/callout.js';

export { ToggleNode } from './extensions/toggle.js';
export type { ToggleAttributes } from './extensions/toggle.js';

export { ToggleHeadingNode } from './extensions/toggle-heading.js';
export type { ToggleHeadingAttributes, ToggleHeadingLevel } from './extensions/toggle-heading.js';

export { TaskItemNode, TaskListNode } from './extensions/task-list.js';
export type { TaskItemAttributes } from './extensions/task-list.js';

export { QuoteNode } from './extensions/quote.js';
export type { QuoteAttributes, QuoteSize } from './extensions/quote.js';

export { ChildPageNode, LinkToPageNode } from './extensions/page-blocks.js';
export type { ChildPageAttributes, LinkToPageAttributes } from './extensions/page-blocks.js';

export { InlineEquationNode } from './extensions/inline-equation.js';
export type { InlineEquationAttributes } from './extensions/inline-equation.js';

export {
  EMOJI_CATALOG,
  EmojiPickerExtension,
  emojiPickerPluginKey,
  filterEmoji,
  getEmojiPickerState,
} from './extensions/emoji-picker.js';
export type { EmojiItem, EmojiPickerOptions, EmojiPickerState } from './extensions/emoji-picker.js';

export {
  FindReplaceExtension,
  findReplacePluginKey,
  getFindReplaceState,
} from './extensions/find-replace.js';
export type { FindReplaceState, SearchMatchRange } from './extensions/find-replace.js';

export {
  createMoveBlockTransaction,
  DragHandleExtension,
  dragHandlePluginKey,
  findTopLevelBlockById,
} from './extensions/drag-handle.js';
export type {
  BlockMovePlacement,
  DragHandleState,
  TopLevelBlockLocation,
} from './extensions/drag-handle.js';

export {
  filterSlashCommands,
  getSlashMenuState,
  SLASH_MENU_COMMANDS,
  SlashMenuExtension,
  slashMenuPluginKey,
} from './extensions/slash-menu.js';
export type { SlashCommandItem, SlashMenuState } from './extensions/slash-menu.js';

export {
  targetedYjsPluginKey,
  TargetedYjsSyncController,
  YESSON_YJS_LOCAL_ORIGIN,
  YjsBindingExtension,
  yUndoPlugin,
  yUndoPluginKey,
} from './extensions/yjs-binding.js';
export type { YjsBindingOptions } from './extensions/yjs-binding.js';

export { compareDocumentStructure, docToMarkdown, markdownToDoc } from './markdown.js';
export type { RoundTripReport } from './markdown.js';

export {
  createYessonExtensions,
  createYessonSchema,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  seedSyntheticDocument,
} from './factory.js';
export type { YessonEditorExtensionsOptions } from './factory.js';
