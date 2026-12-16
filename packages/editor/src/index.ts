export const EDITOR_PACKAGE_VERSION = '0.1.0';

export { Editor } from '@tiptap/core';
export { TextSelection } from '@tiptap/pm/state';
export * as Y from 'yjs';
export { ySyncPluginKey } from 'y-prosemirror';
export { isUuidV7 } from '@yesson/contracts';

export { BLOCK_ID_TYPES, BlockIdExtension, blockIdPluginKey } from './extensions/block-id.js';
export type { BlockIdOptions } from './extensions/block-id.js';

export { CalloutNode } from './extensions/callout.js';
export type { CalloutAttributes } from './extensions/callout.js';

export { ToggleNode } from './extensions/toggle.js';
export type { ToggleAttributes } from './extensions/toggle.js';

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
