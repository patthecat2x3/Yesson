import { type Extensions, getSchema, type JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { Node as ProseMirrorNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { createUuidV7 } from '@yesson/contracts';
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import type * as Y from 'yjs';
import { BlockIdExtension } from './extensions/block-id.js';
import { CalloutNode } from './extensions/callout.js';
import { DragHandleExtension } from './extensions/drag-handle.js';
import { SlashMenuExtension } from './extensions/slash-menu.js';
import { ToggleNode } from './extensions/toggle.js';
import { YjsBindingExtension } from './extensions/yjs-binding.js';

export interface YessonEditorExtensionsOptions {
  ydoc?: Y.Doc | null;
  field?: string;
  enableUndo?: boolean;
  fastPathInlineEdits?: boolean;
  yjsSyncMode?: 'targeted' | 'stock';
}

/**
 * Builds the canonical Yesson Tiptap/ProseMirror extension set with:
 * - StarterKit (undoRedo & trailingNode disabled when Yjs CRDT binding is active)
 * - Stable UUIDv7 `blockId` on all structural blocks
 * - Custom `callout` and `toggle` block nodes
 * - `DragHandleExtension` (O(1) active-block decoration + atomic reorder)
 * - `SlashMenuExtension` (O(1) cursor-local command filter, zero AI items)
 * - `YjsBindingExtension` (O(1) UUID-indexed block-scoped sync + `y-prosemirror`)
 */
export function createYessonExtensions(options: YessonEditorExtensionsOptions = {}): Extensions {
  const hasYjs = Boolean(options.ydoc);
  const extensions: Extensions = [
    StarterKit.configure({
      undoRedo: hasYjs ? false : {},
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4] },
    }),
    BlockIdExtension.configure({
      fastPathInlineEdits: options.fastPathInlineEdits ?? true,
    }),
    CalloutNode,
    ToggleNode,
    DragHandleExtension,
    SlashMenuExtension,
  ];

  if (options.ydoc) {
    extensions.push(
      YjsBindingExtension.configure({
        document: options.ydoc,
        field: options.field ?? 'prosemirror',
        enableUndo: options.enableUndo ?? true,
        syncMode: options.yjsSyncMode ?? 'targeted',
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
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: [{ type: 'text', text: `Collapsible body content for toggle block ${i + 1}.` }],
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
