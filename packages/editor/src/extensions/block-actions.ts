import { Extension } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model';
import { type EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { BLOCK_ID_TYPES } from './block-id.js';
import { findTopLevelBlockById, type BlockMovePlacement } from './drag-handle.js';
import {
  COLORABLE_BLOCK_TYPES,
  type NotionBackgroundColor,
  type NotionColorHue,
} from './notion-color.js';

export type TurnIntoTarget =
  | 'paragraph'
  | 'heading_1'
  | 'heading_2'
  | 'heading_3'
  | 'heading_4'
  | 'toggle_heading_1'
  | 'toggle_heading_2'
  | 'toggle_heading_3'
  | 'toggle_heading_4'
  | 'todo'
  | 'bullet_list'
  | 'ordered_list'
  | 'toggle'
  | 'quote'
  | 'quote_large'
  | 'callout'
  | 'code_block'
  | 'synced_block';

export interface BlockLocation {
  blockId: string;
  pos: number;
  size: number;
  node: ProseMirrorNode;
}

const BLOCK_ID_TYPE_SET = new Set<string>(BLOCK_ID_TYPES);
const COLORABLE_TYPE_SET = new Set<string>(COLORABLE_BLOCK_TYPES);

/**
 * Finds any block (top-level or nested) by its stable UUIDv7 `blockId`.
 */
export function findBlockById(state: EditorState, blockId: string): BlockLocation | null {
  let found: BlockLocation | null = null;
  state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs['blockId'] === blockId) {
      found = { blockId, pos, size: node.nodeSize, node };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Recursively clones a ProseMirror node with fresh `blockId: null` so `BlockIdExtension`
 * stamps unique UUIDv7s on every duplicated block and nested child.
 */
export function cloneNodeWithoutBlockIds(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) {
    return node;
  }
  const nextChildren: ProseMirrorNode[] = [];
  node.content.forEach((child) => {
    nextChildren.push(cloneNodeWithoutBlockIds(child));
  });
  const attrs =
    BLOCK_ID_TYPE_SET.has(node.type.name) && 'blockId' in node.attrs
      ? { ...node.attrs, blockId: null }
      : node.attrs;
  return node.type.create(attrs, Fragment.fromArray(nextChildren), node.marks);
}

/**
 * Extracts the primary inline content (preserving inline marks like bold/italic/color)
 * and any nested child blocks from a block node so "Turn into" preserves both text and children.
 */
function extractBlockTextAndChildren(
  node: ProseMirrorNode,
  schema: Schema,
): {
  inlineContent: Fragment;
  plainText: string;
  childBlocks: ProseMirrorNode[];
} {
  const paragraphType = schema.nodes['paragraph']!;

  // Textblock nodes (paragraph, heading, codeBlock)
  if (node.isTextblock) {
    return {
      inlineContent: node.content,
      plainText: node.textContent,
      childBlocks: [],
    };
  }

  // Toggle or ToggleHeading: summary attr is primary text; inner children are nested blocks
  if (node.type.name === 'toggle' || node.type.name === 'toggleHeading') {
    const summary = String(node.attrs['summary'] ?? '').trim();
    const childBlocks: ProseMirrorNode[] = [];
    node.content.forEach((child) => childBlocks.push(child));
    const inlineContent =
      summary.length > 0 ? Fragment.from(schema.text(summary)) : Fragment.empty;
    return {
      inlineContent,
      plainText: summary,
      childBlocks,
    };
  }

  // List containers (bulletList, orderedList, taskList): unwrap first item
  if (
    node.type.name === 'bulletList' ||
    node.type.name === 'orderedList' ||
    node.type.name === 'taskList'
  ) {
    const firstItem = node.firstChild;
    if (firstItem && firstItem.childCount > 0) {
      const firstPara = firstItem.firstChild!;
      const rest: ProseMirrorNode[] = [];
      for (let i = 1; i < firstItem.childCount; i += 1) {
        rest.push(firstItem.child(i));
      }
      for (let i = 1; i < node.childCount; i += 1) {
        const extraItem = node.child(i);
        extraItem.content.forEach((c) => rest.push(c));
      }
      return {
        inlineContent: firstPara.isTextblock ? firstPara.content : Fragment.empty,
        plainText: firstPara.textContent,
        childBlocks: rest,
      };
    }
  }

  // Block containers (blockquote, callout, syncedBlock)
  if (
    node.type.name === 'blockquote' ||
    node.type.name === 'callout' ||
    node.type.name === 'syncedBlock'
  ) {
    const blocks: ProseMirrorNode[] = [];
    node.content.forEach((child) => blocks.push(child));
    const first = blocks[0];
    if (first && first.isTextblock) {
      return {
        inlineContent: first.content,
        plainText: first.textContent,
        childBlocks: blocks.slice(1),
      };
    }
    return {
      inlineContent:
        node.textContent.length > 0 ? Fragment.from(schema.text(node.textContent)) : Fragment.empty,
      plainText: node.textContent,
      childBlocks: blocks.length > 0 ? blocks : [paragraphType.create()],
    };
  }

  // Atom blocks (childPage, linkToPage, etc.)
  const titleAttr = typeof node.attrs['title'] === 'string' ? node.attrs['title'] : node.textContent;
  return {
    inlineContent: titleAttr.length > 0 ? Fragment.from(schema.text(titleAttr)) : Fragment.empty,
    plainText: titleAttr,
    childBlocks: [],
  };
}

/**
 * Converts a single ProseMirror block node into the target Notion block type while
 * preserving its text, inline marks, block colors, and nested children where valid.
 */
export function convertBlockNode(
  node: ProseMirrorNode,
  target: TurnIntoTarget,
  schema: Schema,
): ProseMirrorNode | null {
  const { inlineContent, plainText, childBlocks } = extractBlockTextAndChildren(node, schema);
  const blockId = (node.attrs['blockId'] as string | null) ?? createUuidV7();
  const blockTextColor = (node.attrs['blockTextColor'] as string | null) ?? null;
  const blockBackgroundColor = (node.attrs['blockBackgroundColor'] as string | null) ?? null;
  const paragraphType = schema.nodes['paragraph']!;

  const containerBlocks = (): ProseMirrorNode[] => {
    const primary = paragraphType.create(
      { blockId: null, blockTextColor, blockBackgroundColor },
      inlineContent,
    );
    return [primary, ...childBlocks];
  };

  switch (target) {
    case 'paragraph': {
      return paragraphType.create(
        { blockId, blockTextColor, blockBackgroundColor },
        inlineContent,
      );
    }
    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
    case 'heading_4': {
      const level = Number(target.slice(-1));
      const headingType = schema.nodes['heading'];
      if (!headingType) return null;
      return headingType.create(
        { blockId, level, blockTextColor, blockBackgroundColor },
        inlineContent,
      );
    }
    case 'toggle_heading_1':
    case 'toggle_heading_2':
    case 'toggle_heading_3':
    case 'toggle_heading_4': {
      const level = Number(target.slice(-1));
      const thType = schema.nodes['toggleHeading'];
      if (!thType) return null;
      const body = childBlocks.length > 0 ? childBlocks : [paragraphType.create()];
      return thType.create(
        {
          blockId,
          level,
          summary: plainText || `Toggle Heading ${level}`,
          open: true,
          blockTextColor,
          blockBackgroundColor,
        },
        body,
      );
    }
    case 'toggle': {
      const toggleType = schema.nodes['toggle'];
      if (!toggleType) return null;
      const body = childBlocks.length > 0 ? childBlocks : [paragraphType.create()];
      return toggleType.create(
        {
          blockId,
          summary: plainText || 'Toggle',
          open: true,
          blockTextColor,
          blockBackgroundColor,
        },
        body,
      );
    }
    case 'todo': {
      const taskListType = schema.nodes['taskList'];
      const taskItemType = schema.nodes['taskItem'];
      if (!taskListType || !taskItemType) return null;
      const item = taskItemType.create(
        { blockId: null, checked: false },
        containerBlocks(),
      );
      return taskListType.create({ blockId }, [item]);
    }
    case 'bullet_list': {
      const listType = schema.nodes['bulletList'];
      const itemType = schema.nodes['listItem'];
      if (!listType || !itemType) return null;
      const item = itemType.create({ blockId: null }, containerBlocks());
      return listType.create({ blockId }, [item]);
    }
    case 'ordered_list': {
      const listType = schema.nodes['orderedList'];
      const itemType = schema.nodes['listItem'];
      if (!listType || !itemType) return null;
      const item = itemType.create({ blockId: null }, containerBlocks());
      return listType.create({ blockId }, [item]);
    }
    case 'quote':
    case 'quote_large': {
      const quoteType = schema.nodes['blockquote'];
      if (!quoteType) return null;
      return quoteType.create(
        {
          blockId,
          size: target === 'quote_large' ? 'large' : 'standard',
          blockTextColor,
          blockBackgroundColor,
        },
        containerBlocks(),
      );
    }
    case 'callout': {
      const calloutType = schema.nodes['callout'];
      if (!calloutType) return null;
      return calloutType.create(
        {
          blockId,
          icon: '💡',
          color: 'gray',
          blockTextColor,
          blockBackgroundColor,
        },
        containerBlocks(),
      );
    }
    case 'code_block': {
      const codeType = schema.nodes['codeBlock'];
      if (!codeType) return null;
      const codeText = [plainText, ...childBlocks.map((b) => b.textContent)]
        .filter((s) => s.length > 0)
        .join('\n');
      return codeType.create(
        { blockId, language: 'plain' },
        codeText.length > 0 ? schema.text(codeText) : null,
      );
    }
    case 'synced_block': {
      const syncedType = schema.nodes['syncedBlock'];
      if (!syncedType) return null;
      return syncedType.create(
        {
          blockId: createUuidV7(),
          syncGroupId: createUuidV7(),
          isOriginal: true,
        },
        [cloneNodeWithoutBlockIds(node)],
      );
    }
    default:
      return null;
  }
}

/**
 * Atomically moves one or more top-level blocks before or after a target top-level block,
 * preserving their stable UUIDv7 `blockId`s and relative document order.
 */
export function createMoveBlocksTransaction(
  state: EditorState,
  sourceBlockIds: readonly string[],
  targetBlockId: string,
  placement: BlockMovePlacement = 'before',
): Transaction | null {
  const uniqueSources = new Set(sourceBlockIds);
  if (uniqueSources.size === 0 || uniqueSources.has(targetBlockId)) {
    return null;
  }

  const target = findTopLevelBlockById(state, targetBlockId);
  if (!target) return null;

  const movingLocations: Array<{ pos: number; size: number; node: ProseMirrorNode }> = [];
  let pos = 0;
  for (let i = 0; i < state.doc.childCount; i += 1) {
    const child = state.doc.child(i);
    const id = child.attrs['blockId'] as string | undefined;
    if (id && uniqueSources.has(id)) {
      movingLocations.push({ pos, size: child.nodeSize, node: child });
    }
    pos += child.nodeSize;
  }

  if (movingLocations.length === 0) return null;

  const tr = state.tr;
  // Delete from back to front so earlier positions remain valid
  for (let i = movingLocations.length - 1; i >= 0; i -= 1) {
    const loc = movingLocations[i]!;
    tr.delete(loc.pos, loc.pos + loc.size);
  }

  const rawInsertPos = placement === 'before' ? target.pos : target.pos + target.size;
  const mappedInsertPos = tr.mapping.map(rawInsertPos);
  tr.insert(
    mappedInsertPos,
    Fragment.fromArray(movingLocations.map((loc) => loc.node)),
  );
  return tr;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockActions: {
      insertBlockRelative: (targetBlockId: string, placement: 'before' | 'after') => ReturnType;
      deleteBlocksByIds: (blockIds: readonly string[]) => ReturnType;
      duplicateBlocksByIds: (blockIds: readonly string[]) => ReturnType;
      turnBlocksInto: (blockIds: readonly string[], target: TurnIntoTarget) => ReturnType;
      turnBlockIntoPage: (blockId: string, pageId?: string) => ReturnType;
      setBlocksColor: (
        blockIds: readonly string[],
        options: { textColor?: NotionColorHue; backgroundColor?: NotionBackgroundColor },
      ) => ReturnType;
      indentBlocksByIds: (blockIds: readonly string[]) => ReturnType;
      moveBlocksByIds: (
        sourceBlockIds: readonly string[],
        targetBlockId: string,
        placement?: BlockMovePlacement,
      ) => ReturnType;
    };
  }
}

/**
 * Atomic single-block & multi-block ergonomics commands (SDD-01 §3):
 * Insert above/below, Delete, Duplicate, Turn into (preserving text & children),
 * Turn into page, Color, Bulk Indent, and Multi-Block Reorder.
 */
export const BlockActionsExtension = Extension.create({
  name: 'blockActions',

  addCommands() {
    return {
      insertBlockRelative:
        (targetBlockId, placement) =>
        ({ state, dispatch }) => {
          const loc = findBlockById(state, targetBlockId);
          if (!loc) return false;
          const paragraphType = state.schema.nodes['paragraph'];
          if (!paragraphType) return false;

          const insertPos = placement === 'before' ? loc.pos : loc.pos + loc.size;
          const newPara = paragraphType.create({ blockId: createUuidV7() });
          if (dispatch) {
            const tr = state.tr.insert(insertPos, newPara);
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      deleteBlocksByIds:
        (blockIds) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const ranges: Array<{ from: number; to: number }> = [];
          state.doc.descendants((node, pos) => {
            const id = node.attrs['blockId'] as string | undefined;
            if (id && idSet.has(id)) {
              ranges.push({ from: pos, to: pos + node.nodeSize });
              return false;
            }
            return true;
          });
          if (ranges.length === 0) return false;

          if (dispatch) {
            const tr = state.tr;
            for (let i = ranges.length - 1; i >= 0; i -= 1) {
              const r = ranges[i]!;
              tr.delete(r.from, r.to);
            }
            // Ensure document always has at least one paragraph
            if (tr.doc.childCount === 0 && state.schema.nodes['paragraph']) {
              tr.insert(0, state.schema.nodes['paragraph'].create({ blockId: createUuidV7() }));
            }
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      duplicateBlocksByIds:
        (blockIds) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const matched: BlockLocation[] = [];
          state.doc.descendants((node, pos) => {
            const id = node.attrs['blockId'] as string | undefined;
            if (id && idSet.has(id)) {
              matched.push({ blockId: id, pos, size: node.nodeSize, node });
              return false;
            }
            return true;
          });
          if (matched.length === 0) return false;

          const last = matched[matched.length - 1]!;
          const insertPos = last.pos + last.size;
          const clones = matched.map((m) => cloneNodeWithoutBlockIds(m.node));

          if (dispatch) {
            const tr = state.tr.insert(insertPos, Fragment.fromArray(clones));
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      turnBlocksInto:
        (blockIds, target) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const matched: BlockLocation[] = [];
          state.doc.descendants((node, pos) => {
            const id = node.attrs['blockId'] as string | undefined;
            if (id && idSet.has(id)) {
              matched.push({ blockId: id, pos, size: node.nodeSize, node });
              return false;
            }
            return true;
          });
          if (matched.length === 0) return false;

          const tr = state.tr;
          let changed = false;
          for (let i = matched.length - 1; i >= 0; i -= 1) {
            const loc = matched[i]!;
            const converted = convertBlockNode(loc.node, target, state.schema);
            if (converted) {
              tr.replaceWith(loc.pos, loc.pos + loc.size, converted);
              changed = true;
            }
          }
          if (!changed) return false;
          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      turnBlockIntoPage:
        (blockId, pageId) =>
        ({ state, dispatch }) => {
          const loc = findBlockById(state, blockId);
          const childPageType = state.schema.nodes['childPage'];
          if (!loc || !childPageType) return false;
          const title = loc.node.textContent.trim() || 'Untitled Page';
          const nextPageNode = childPageType.create({
            blockId: loc.blockId,
            pageId: pageId ?? createUuidV7(),
            title,
            icon: '📄',
          });
          if (dispatch) {
            dispatch(state.tr.replaceWith(loc.pos, loc.pos + loc.size, nextPageNode));
          }
          return true;
        },

      setBlocksColor:
        (blockIds, options) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const tr = state.tr;
          let changed = false;

          state.doc.descendants((node, pos) => {
            const id = node.attrs['blockId'] as string | undefined;
            if (!id || !idSet.has(id)) {
              return true;
            }
            if (COLORABLE_TYPE_SET.has(node.type.name)) {
              const nextAttrs: Record<string, unknown> = { ...node.attrs };
              if (options.textColor !== undefined) {
                nextAttrs['blockTextColor'] =
                  options.textColor === 'default' ? null : options.textColor;
              }
              if (options.backgroundColor !== undefined) {
                nextAttrs['blockBackgroundColor'] =
                  options.backgroundColor === 'default_background'
                    ? null
                    : options.backgroundColor;
              }
              tr.setNodeMarkup(pos, undefined, nextAttrs);
              changed = true;
            }
            return false;
          });

          if (!changed) return false;
          if (dispatch) {
            dispatch(tr);
          }
          return true;
        },

      indentBlocksByIds:
        (blockIds) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const matched: BlockLocation[] = [];
          state.doc.descendants((node, pos) => {
            const id = node.attrs['blockId'] as string | undefined;
            if (id && idSet.has(id)) {
              matched.push({ blockId: id, pos, size: node.nodeSize, node });
              return false;
            }
            return true;
          });
          if (matched.length === 0) return false;

          const bulletListType = state.schema.nodes['bulletList'];
          const listItemType = state.schema.nodes['listItem'];
          const paragraphType = state.schema.nodes['paragraph'];
          if (!bulletListType || !listItemType || !paragraphType) return false;

          const tr = state.tr;
          // Wrap selected non-list blocks into indented bullet list items
          for (let i = matched.length - 1; i >= 0; i -= 1) {
            const loc = matched[i]!;
            if (loc.node.type.name === 'bulletList' || loc.node.type.name === 'orderedList') {
              continue;
            }
            const itemContent =
              loc.node.isTextblock
                ? [paragraphType.create({ blockId: null }, loc.node.content)]
                : [cloneNodeWithoutBlockIds(loc.node)];
            const wrapped = bulletListType.create({ blockId: loc.blockId }, [
              listItemType.create({ blockId: null }, itemContent),
            ]);
            tr.replaceWith(loc.pos, loc.pos + loc.size, wrapped);
          }
          if (!tr.docChanged) return false;
          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      moveBlocksByIds:
        (sourceBlockIds, targetBlockId, placement = 'before') =>
        ({ state, dispatch }) => {
          const moveTr = createMoveBlocksTransaction(
            state,
            sourceBlockIds,
            targetBlockId,
            placement,
          );
          if (!moveTr) return false;
          if (dispatch) {
            dispatch(moveTr.scrollIntoView());
          }
          return true;
        },
    };
  },
});
