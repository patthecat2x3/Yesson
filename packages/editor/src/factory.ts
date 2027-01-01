import { type Extensions, getSchema, type JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { Node as ProseMirrorNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { createUuidV7 } from '@yesson/contracts';
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { AudioBlockNode } from './extensions/audio-block.js';
import { BlockActionsExtension } from './extensions/block-actions.js';
import { BlockEquationNode } from './extensions/block-equation.js';
import { BlockIdExtension } from './extensions/block-id.js';
import { BlockVirtualizationExtension } from './extensions/block-virtualization.js';
import { BookmarkBlockNode } from './extensions/bookmark-block.js';
import { BreadcrumbNode, type BreadcrumbSegment } from './extensions/breadcrumb.js';
import { ButtonBlockNode } from './extensions/button-block.js';
import { CalloutNode } from './extensions/callout.js';
import { CodeBlockNode } from './extensions/code-block.js';
import { CommentAnchorMark } from './extensions/comment-anchor.js';
import { ColumnListNode, ColumnNode } from './extensions/columns.js';
import { InlineDatabaseNode, LinkedDatabaseNode } from './extensions/database-blocks.js';
import { DragHandleExtension } from './extensions/drag-handle.js';
import { EmbedBlockNode } from './extensions/embed-block.js';
import { type EmojiItem, EmojiPickerExtension } from './extensions/emoji-picker.js';
import { FileBlockNode } from './extensions/file-block.js';
import { FindReplaceExtension } from './extensions/find-replace.js';
import { HtmlBlockNode } from './extensions/html-block.js';
import { ImageBlockNode } from './extensions/image-block.js';
import { InlineEquationNode } from './extensions/inline-equation.js';
import { MentionNode, MentionSuggestionExtension } from './extensions/mention.js';
import { MultiBlockSelectionExtension } from './extensions/multi-block-selection.js';
import { NestedBlockNode, NestedChildrenNode } from './extensions/nested-blocks.js';
import { BlockColorExtension, NotionColorMark } from './extensions/notion-color.js';
import { ChildPageNode, LinkToPageNode } from './extensions/page-blocks.js';
import { PdfBlockNode } from './extensions/pdf-block.js';
import { QuoteNode } from './extensions/quote.js';
import {
  SimpleTableCellNode,
  SimpleTableNode,
  SimpleTableRowNode,
} from './extensions/simple-table.js';
import { SlashMenuExtension } from './extensions/slash-menu.js';
import { SmartPasteExtension, type UploadedMediaAsset } from './extensions/smart-paste.js';
import {
  type SuggestionAuthor,
  SuggestedEditsExtension,
  SuggestionDeletionMark,
  SuggestionInsertionMark,
} from './extensions/suggested-edits.js';
import {
  defaultSyncedBlockRegistry,
  SyncedBlockNode,
  type SyncedBlockRegistry,
} from './extensions/synced-block.js';
import { TableOfContentsNode } from './extensions/table-of-contents.js';
import { TabPanelNode, TabsNode } from './extensions/tabs.js';
import { TaskItemNode, TaskListNode } from './extensions/task-list.js';
import { ToggleHeadingNode } from './extensions/toggle-heading.js';
import { ToggleNode, ToggleSummaryNode } from './extensions/toggle.js';
import { VideoBlockNode } from './extensions/video-block.js';
import type { PresenceUser } from './extensions/presence.js';
import {
  invalidateCachedHydratedProseMirrorDoc,
  YESSON_YJS_RESTORE_ORIGIN,
  YjsBindingExtension,
} from './extensions/yjs-binding.js';

export interface YessonEditorExtensionsOptions {
  ydoc?: Y.Doc | null;
  awareness?: Awareness | null;
  presenceUser?: PresenceUser | null;
  field?: string;
  enableUndo?: boolean;
  fastPathInlineEdits?: boolean;
  yjsSyncMode?: 'targeted' | 'stock';
  undoCaptureTimeout?: number;
  customEmojis?: readonly EmojiItem[];
  syncedBlockRegistry?: SyncedBlockRegistry;
  getBreadcrumbAncestors?: () => readonly BreadcrumbSegment[];
  onBreadcrumbNavigate?: (pageId: string) => void;
  onUploadFile?: (file: File) => Promise<UploadedMediaAsset>;
  onPasteNotice?: (message: string) => void;
  initialSuggesting?: boolean;
  suggestionAuthor?: SuggestionAuthor;
}

/**
 * Builds the canonical Yesson Tiptap/ProseMirror extension set (SDD-01 §1–§3):
 * - StarterKit (H1–H4, Bold, Italic, Underline, Strike, Code, Link w/ paste-over-selection,
 *   Bullet/Ordered lists, Divider; undoRedo disabled when Yjs CRDT binding is active)
 * - Stable UUIDv7 `blockId` on all top-level & nested structural blocks (regenerated on split/paste)
 * - Basic Blocks: Quote (standard/large), To-do list, Toggle list, Toggle Headings 1–4,
 *   Callout, Child Page, Link to Page
 * - Advanced Blocks: Multi-Column Layout, Simple Table, Lowlight Code Block + Mermaid,
 *   KaTeX Inline & Block Equations, Synced Block (live Yjs sub-doc), Table of Contents, Breadcrumb
 * - Block Ergonomics: DragHandle, BlockActions, MultiBlockSelection, Categorized Fuzzy SlashMenu (0 AI),
 *   Inline `:emoji:` picker, `Ctrl+F` Find & Replace, Yjs CRDT binding with per-user undo/redo
 */
export function createYessonExtensions(options: YessonEditorExtensionsOptions = {}): Extensions {
  const hasYjs = Boolean(options.ydoc);
  const extensions: Extensions = [
    StarterKit.configure({
      undoRedo: hasYjs ? false : {},
      trailingNode: false,
      blockquote: false,
      codeBlock: false,
      heading: { levels: [1, 2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
          class: 'yesson-link',
        },
      },
    }),
    BlockIdExtension.configure({
      fastPathInlineEdits: options.fastPathInlineEdits ?? true,
    }),
    BlockVirtualizationExtension,
    NotionColorMark,
    BlockColorExtension,
    CommentAnchorMark,
    SuggestionInsertionMark,
    SuggestionDeletionMark,
    SuggestedEditsExtension.configure({
      initialSuggesting: options.initialSuggesting ?? false,
      ...(options.suggestionAuthor ? { author: options.suggestionAuthor } : {}),
    }),
    QuoteNode,
    TaskListNode,
    TaskItemNode,
    CalloutNode,
    ToggleSummaryNode,
    ToggleNode,
    ToggleHeadingNode,
    NestedBlockNode,
    NestedChildrenNode,
    ChildPageNode,
    LinkToPageNode,
    CodeBlockNode,
    ColumnListNode,
    ColumnNode,
    SimpleTableNode,
    SimpleTableRowNode,
    SimpleTableCellNode,
    InlineEquationNode,
    BlockEquationNode,
    SyncedBlockNode.configure({
      registry: options.syncedBlockRegistry ?? defaultSyncedBlockRegistry,
    }),
    TableOfContentsNode,
    BreadcrumbNode.configure({
      ...(options.getBreadcrumbAncestors ? { getAncestors: options.getBreadcrumbAncestors } : {}),
      ...(options.onBreadcrumbNavigate ? { onNavigate: options.onBreadcrumbNavigate } : {}),
    }),
    ImageBlockNode,
    VideoBlockNode,
    AudioBlockNode,
    FileBlockNode,
    PdfBlockNode,
    BookmarkBlockNode,
    EmbedBlockNode,
    InlineDatabaseNode,
    LinkedDatabaseNode,
    ButtonBlockNode,
    TabsNode,
    TabPanelNode,
    HtmlBlockNode,
    SmartPasteExtension.configure({
      ...(options.onUploadFile ? { onUploadFile: options.onUploadFile } : {}),
      ...(options.onPasteNotice ? { onPasteNotice: options.onPasteNotice } : {}),
    }),
    EmojiPickerExtension.configure({
      customEmojis: options.customEmojis ?? [],
    }),
    MentionNode,
    MentionSuggestionExtension,
    FindReplaceExtension,
    DragHandleExtension,
    BlockActionsExtension,
    MultiBlockSelectionExtension,
    SlashMenuExtension,
  ];

  if (options.ydoc) {
    extensions.push(
      YjsBindingExtension.configure({
        document: options.ydoc,
        awareness: options.awareness ?? null,
        presenceUser: options.presenceUser ?? null,
        field: options.field ?? 'prosemirror',
        enableUndo: options.enableUndo ?? true,
        syncMode: options.yjsSyncMode ?? 'targeted',
        undoCaptureTimeout: options.undoCaptureTimeout ?? 500,
      }),
    );
  }

  return extensions;
}

export function createYessonSchema(): Schema {
  return getSchema(createYessonExtensions());
}

/**
 * Populates a Yjs document's `Y.XmlFragment` from a ProseMirror/Tiptap JSON document
 * using `y-prosemirror`.
 */
export function populateYDocFromJson(
  ydoc: Y.Doc,
  schema: Schema,
  json: JSONContent,
  field = 'prosemirror',
): ProseMirrorNode {
  const pmNode = ProseMirrorNode.fromJSON(schema, json);
  const fragment = ydoc.getXmlFragment(field);
  ydoc.transact(() => {
    prosemirrorToYXmlFragment(pmNode, fragment);
  });
  return pmNode;
}

/**
 * Hydrates a ProseMirror root `Node` from a Yjs `Y.XmlFragment`.
 */
export function readProseMirrorDocFromYDoc(
  ydoc: Y.Doc,
  schema: Schema,
  field = 'prosemirror',
): ProseMirrorNode {
  const fragment = ydoc.getXmlFragment(field);
  return yXmlFragmentToProseMirrorRootNode(fragment, schema);
}

/**
 * Multiplayer-safe forward CRDT restore: decodes historical `targetStateBytes` into an isolated
 * `Y.Doc`, reads its ProseMirror tree, and replaces `liveDoc`'s `Y.XmlFragment` inside a single
 * forward transaction with origin `YESSON_YJS_RESTORE_ORIGIN`.
 *
 * Because this mutates the live `Y.Doc` with fresh Lamport clocks instead of swapping `Y.Doc`
 * instances, Hocuspocus peers converge cleanly (never overwriting the restore with newer clocks)
 * and `Y.UndoManager` captures the restore as a single `Ctrl+Z`-undoable step.
 */
export function applyForwardCrdtRestoreToYDoc(
  liveDoc: Y.Doc,
  targetStateBytes: Uint8Array,
  schema: Schema,
  field = 'prosemirror',
): ProseMirrorNode {
  const tempDoc = new Y.Doc();
  let targetPmNode: ProseMirrorNode;
  try {
    if (targetStateBytes.byteLength > 0) {
      Y.applyUpdate(tempDoc, targetStateBytes);
    }
    const targetFrag = tempDoc.getXmlFragment(field);
    targetPmNode =
      targetFrag.length > 0
        ? yXmlFragmentToProseMirrorRootNode(targetFrag, schema)
        : ProseMirrorNode.fromJSON(schema, {
            type: 'doc',
            content: [{ type: 'paragraph' }],
          });
  } finally {
    tempDoc.destroy();
  }

  const liveFragment = liveDoc.getXmlFragment(field);
  liveDoc.transact(() => {
    if (liveFragment.length > 0) {
      liveFragment.delete(0, liveFragment.length);
    }
    prosemirrorToYXmlFragment(targetPmNode, liveFragment);
  }, YESSON_YJS_RESTORE_ORIGIN);
  invalidateCachedHydratedProseMirrorDoc(liveDoc);

  return targetPmNode;
}

/**
 * Generates a deterministic mixed-block synthetic document (`blockCount` top-level blocks)
 * exercising headings, inline-marked paragraphs, bullet lists, ordered lists, toggles,
 * fenced code blocks, and callouts — every block stamped with a stable UUIDv7.
 */
export function seedSyntheticDocument(blockCount: number): JSONContent {
  const content: JSONContent[] = [];

  for (let i = 0; i < blockCount; i += 1) {
    const kind = i % 7;
    if (kind === 0) {
      const level = (i % 3) + 1;
      content.push({
        type: 'heading',
        attrs: { blockId: createUuidV7(), level },
        content: [{ type: 'text', text: `Section ${i + 1}: Architecture & Parity Milestone` }],
      });
    } else if (kind === 1) {
      content.push({
        type: 'paragraph',
        attrs: { blockId: createUuidV7() },
        content: [
          { type: 'text', text: `Block ${i + 1} mixes ` },
          { type: 'text', text: 'bold emphasis', marks: [{ type: 'bold' }] },
          { type: 'text', text: ', ' },
          { type: 'text', text: 'italic nuance', marks: [{ type: 'italic' }] },
          { type: 'text', text: ', and ' },
          { type: 'text', text: `yesson_node_${i}`, marks: [{ type: 'code' }] },
          { type: 'text', text: ' inline tokens.' },
        ],
      });
    } else if (kind === 2) {
      content.push({
        type: 'bulletList',
        attrs: { blockId: createUuidV7() },
        content: [
          {
            type: 'listItem',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: [{ type: 'text', text: `Bullet item A for block ${i + 1}` }],
              },
            ],
          },
          {
            type: 'listItem',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: [{ type: 'text', text: `Bullet item B for block ${i + 1}` }],
              },
            ],
          },
        ],
      });
    } else if (kind === 3) {
      content.push({
        type: 'orderedList',
        attrs: { blockId: createUuidV7() },
        content: [
          {
            type: 'listItem',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: [{ type: 'text', text: `Step one in sequence ${i + 1}` }],
              },
            ],
          },
          {
            type: 'listItem',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: [{ type: 'text', text: `Step two in sequence ${i + 1}` }],
              },
            ],
          },
        ],
      });
    } else if (kind === 4) {
      content.push({
        type: 'toggle',
        attrs: { blockId: createUuidV7(), summary: `Toggle details #${i + 1}`, open: i % 2 === 0 },
        content: [
          {
            type: 'toggleSummary',
            content: [{ type: 'text', text: `Toggle details #${i + 1}` }],
          },
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: [
              { type: 'text', text: `Collapsible body content for toggle block ${i + 1}.` },
            ],
          },
        ],
      });
    } else if (kind === 5) {
      content.push({
        type: 'codeBlock',
        attrs: { blockId: createUuidV7(), language: 'typescript' },
        content: [
          {
            type: 'text',
            text: `export const block_${i} = { index: ${i}, stable: true };`,
          },
        ],
      });
    } else {
      content.push({
        type: 'callout',
        attrs: { blockId: createUuidV7(), icon: '⚡', color: 'blue' },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: [{ type: 'text', text: `Callout insight #${i + 1} bound to Yjs CRDT.` }],
          },
        ],
      });
    }
  }

  return { type: 'doc', content };
}
