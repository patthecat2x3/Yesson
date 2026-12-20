import { Extension, type JSONContent } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model';
import { type EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { BLOCK_ID_TYPES } from './block-id.js';
import { rangeContainsPos, removeBlockByIdWithCleanup } from './columns.js';
import { findBlockLocationInDoc, type BlockMovePlacement } from './drag-handle.js';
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
  return findBlockLocationInDoc(state.doc, blockId);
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
 * and any nested child blocks from a block node so "Turn into" and "Turn into page"
 * preserve both text and children without data loss.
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

  // NestedBlock wrapper: primary block + nestedChildren
  if (
    node.type.name === 'nestedBlock' &&
    node.childCount >= 2 &&
    node.firstChild &&
    node.lastChild?.type.name === 'nestedChildren'
  ) {
    const primary = extractBlockTextAndChildren(node.firstChild, schema);
    const nested: ProseMirrorNode[] = [];
    node.lastChild.forEach((c) => nested.push(c));
    return {
      inlineContent: primary.inlineContent,
      plainText: primary.plainText,
      childBlocks: [...primary.childBlocks, ...nested],
    };
  }

  // Textblock nodes (paragraph, heading, codeBlock)
  if (node.isTextblock) {
    return {
      inlineContent: node.content,
      plainText: node.textContent,
      childBlocks: [],
    };
  }

  // Toggle or ToggleHeading: rich-text toggleSummary first child (or legacy attrs.summary)
  if (node.type.name === 'toggle' || node.type.name === 'toggleHeading') {
    if (node.firstChild?.type.name === 'toggleSummary') {
      const summaryNode = node.firstChild;
      const childBlocks: ProseMirrorNode[] = [];
      for (let i = 1; i < node.childCount; i += 1) {
        childBlocks.push(node.child(i));
      }
      return {
        inlineContent: summaryNode.content,
        plainText: summaryNode.textContent.trim(),
        childBlocks,
      };
    }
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
 * Extracts the title and any nested child blocks (as ProseMirror JSON) from a block
 * so `turnBlockIntoPage` can move all child blocks cleanly into the newly created sub-page.
 */
export function extractBlockChildrenForPage(
  state: EditorState,
  blockId: string,
): { title: string; childBlocks: JSONContent[] } {
  const loc = findBlockById(state, blockId);
  if (!loc) {
    return { title: 'Untitled Page', childBlocks: [] };
  }

  let targetNode = loc.node;
  const $pos = state.doc.resolve(loc.pos);
  if (
    $pos.depth >= 1 &&
    $pos.parent.type.name === 'nestedBlock' &&
    $pos.index() === 0
  ) {
    targetNode = $pos.parent;
  }

  const { plainText, childBlocks } = extractBlockTextAndChildren(targetNode, state.schema);
  const title = plainText.trim() || 'Untitled Page';
  const jsonChildren = childBlocks
    .filter((child) => child.textContent.trim().length > 0 || !child.isTextblock)
    .map((child) => child.toJSON() as JSONContent);

  return { title, childBlocks: jsonChildren };
}

/**
 * Converts a single ProseMirror block node into one or more target Notion block nodes while
 * preserving its text, inline marks, block colors, and nested children (including when
 * turning Toggle / ToggleHeading / Callout / Quote into Paragraph or Heading!).
 */
export function convertBlockNodeToNodes(
  node: ProseMirrorNode,
  target: TurnIntoTarget,
  schema: Schema,
): ProseMirrorNode[] | null {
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
      const primary = paragraphType.create(
        { blockId, blockTextColor, blockBackgroundColor },
        inlineContent,
      );
      return childBlocks.length > 0 ? [primary, ...childBlocks] : [primary];
    }
    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
    case 'heading_4': {
      const level = Number(target.slice(-1));
      const headingType = schema.nodes['heading'];
      if (!headingType) return null;
      const primary = headingType.create(
        { blockId, level, blockTextColor, blockBackgroundColor },
        inlineContent,
      );
      return childBlocks.length > 0 ? [primary, ...childBlocks] : [primary];
    }
    case 'toggle_heading_1':
    case 'toggle_heading_2':
    case 'toggle_heading_3':
    case 'toggle_heading_4': {
      const level = Number(target.slice(-1));
      const thType = schema.nodes['toggleHeading'];
      const summaryType = schema.nodes['toggleSummary'];
      if (!thType) return null;
      const children: ProseMirrorNode[] = summaryType
        ? [summaryType.create(null, inlineContent), ...childBlocks]
        : childBlocks.length > 0
          ? childBlocks
          : [paragraphType.create()];
      return [
        thType.create(
          {
            blockId,
            level,
            summary: plainText || `Toggle Heading ${level}`,
            open: true,
            blockTextColor,
            blockBackgroundColor,
          },
          children,
        ),
      ];
    }
    case 'toggle': {
      const toggleType = schema.nodes['toggle'];
      const summaryType = schema.nodes['toggleSummary'];
      if (!toggleType) return null;
      const children: ProseMirrorNode[] = summaryType
        ? [summaryType.create(null, inlineContent), ...childBlocks]
        : childBlocks.length > 0
          ? childBlocks
          : [paragraphType.create()];
      return [
        toggleType.create(
          {
            blockId,
            summary: plainText || 'Toggle',
            open: true,
            blockTextColor,
            blockBackgroundColor,
          },
          children,
        ),
      ];
    }
    case 'todo': {
      const taskListType = schema.nodes['taskList'];
      const taskItemType = schema.nodes['taskItem'];
      if (!taskListType || !taskItemType) return null;
      const item = taskItemType.create({ blockId: null, checked: false }, containerBlocks());
      return [taskListType.create({ blockId }, [item])];
    }
    case 'bullet_list': {
      const listType = schema.nodes['bulletList'];
      const itemType = schema.nodes['listItem'];
      if (!listType || !itemType) return null;
      const item = itemType.create({ blockId: null }, containerBlocks());
      return [listType.create({ blockId }, [item])];
    }
    case 'ordered_list': {
      const listType = schema.nodes['orderedList'];
      const itemType = schema.nodes['listItem'];
      if (!listType || !itemType) return null;
      const item = itemType.create({ blockId: null }, containerBlocks());
      return [listType.create({ blockId }, [item])];
    }
    case 'quote':
    case 'quote_large': {
      const quoteType = schema.nodes['blockquote'];
      if (!quoteType) return null;
      return [
        quoteType.create(
          {
            blockId,
            size: target === 'quote_large' ? 'large' : 'standard',
            blockTextColor,
            blockBackgroundColor,
          },
          containerBlocks(),
        ),
      ];
    }
    case 'callout': {
      const calloutType = schema.nodes['callout'];
      if (!calloutType) return null;
      return [
        calloutType.create(
          {
            blockId,
            icon: '💡',
            color: 'gray',
            blockTextColor,
            blockBackgroundColor,
          },
          containerBlocks(),
        ),
      ];
    }
    case 'code_block': {
      const codeType = schema.nodes['codeBlock'];
      if (!codeType) return null;
      const codeText = [plainText, ...childBlocks.map((b) => b.textContent)]
        .filter((s) => s.length > 0)
        .join('\n');
      return [
        codeType.create(
          { blockId, language: 'plain' },
          codeText.length > 0 ? schema.text(codeText) : null,
        ),
      ];
    }
    case 'synced_block': {
      const syncedType = schema.nodes['syncedBlock'];
      if (!syncedType) return null;
      return [
        syncedType.create(
          {
            blockId: createUuidV7(),
            syncGroupId: createUuidV7(),
            isOriginal: true,
          },
          [cloneNodeWithoutBlockIds(node)],
        ),
      ];
    }
    default:
      return null;
  }
}

/**
 * Backwards-compatible wrapper returning the primary converted node.
 */
export function convertBlockNode(
  node: ProseMirrorNode,
  target: TurnIntoTarget,
  schema: Schema,
): ProseMirrorNode | null {
  const nodes = convertBlockNodeToNodes(node, target, schema);
  return nodes?.[0] ?? null;
}

/**
 * Atomically moves one or more blocks (from top-level OR inside columns/toggles/callouts/quotes/nestedChildren)
 * before or after ANY target block in the document, preserving their stable UUIDv7 `blockId`s,
 * relative order, and automatically unwrapping any 2-column row left with a single column.
 */
export function createMoveBlocksTransaction(
  state: EditorState,
  sourceBlockIds: readonly string[],
  targetBlockId: string,
  placement: BlockMovePlacement = 'before',
): Transaction | null {
  const uniqueSources = Array.from(new Set(sourceBlockIds)).filter((id) => id !== targetBlockId);
  if (uniqueSources.length === 0) {
    return null;
  }

  const initialTarget = findBlockLocationInDoc(state.doc, targetBlockId);
  if (!initialTarget) return null;

  // Reject dropping a block onto one of its own descendants
  const orderedSources: Array<{ id: string; pos: number }> = [];
  for (const srcId of uniqueSources) {
    const loc = findBlockLocationInDoc(state.doc, srcId);
    if (!loc) continue;
    if (rangeContainsPos(loc.pos, loc.size, initialTarget.pos)) {
      return null;
    }
    orderedSources.push({ id: srcId, pos: loc.pos });
  }
  if (orderedSources.length === 0) return null;

  // Sort by original document order so dragged blocks preserve their relative order
  orderedSources.sort((a, b) => a.pos - b.pos);

  const tr = state.tr;
  const movingNodes: ProseMirrorNode[] = [];
  for (const src of orderedSources) {
    const removed = removeBlockByIdWithCleanup(tr, src.id, state.schema);
    if (removed) {
      movingNodes.push(removed);
    }
  }
  if (movingNodes.length === 0) return null;

  // Re-locate target cleanly on the updated transaction doc (handles post-unwrap positions!)
  const targetLoc = findBlockLocationInDoc(tr.doc, targetBlockId);
  if (!targetLoc) return null;

  let insertTargetPos = targetLoc.pos;
  let insertTargetSize = targetLoc.size;
  const $target = tr.doc.resolve(targetLoc.pos);
  if (
    $target.depth >= 1 &&
    $target.parent.type.name === 'nestedBlock' &&
    $target.index() === 0
  ) {
    insertTargetPos = $target.before($target.depth);
    insertTargetSize = $target.parent.nodeSize;
  }

  const insertPos = placement === 'before' ? insertTargetPos : insertTargetPos + insertTargetSize;
  tr.insert(insertPos, Fragment.fromArray(movingNodes));
  return tr;
}

interface RangePatch {
  from: number;
  to: number;
  content: Fragment;
}

/**
 * Computes the minimal child-slice patch between `oldKids` and `newKids` inside a container
 * whose content starts at `contentStartPos`, leaving every untouched sibling intact in Yjs.
 */
function computeMinimalRangePatch(
  oldKids: readonly ProseMirrorNode[],
  newKids: readonly ProseMirrorNode[],
  contentStartPos: number,
): RangePatch | null {
  let firstDiff = 0;
  while (
    firstDiff < oldKids.length &&
    firstDiff < newKids.length &&
    oldKids[firstDiff] === newKids[firstDiff]
  ) {
    firstDiff += 1;
  }
  if (firstDiff === oldKids.length && firstDiff === newKids.length) {
    return null;
  }

  let oldEnd = oldKids.length - 1;
  let newEnd = newKids.length - 1;
  while (
    oldEnd >= firstDiff &&
    newEnd >= firstDiff &&
    oldKids[oldEnd] === newKids[newEnd]
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  let from = contentStartPos;
  for (let i = 0; i < firstDiff; i += 1) {
    from += oldKids[i]!.nodeSize;
  }
  let to = from;
  for (let i = firstDiff; i <= oldEnd; i += 1) {
    to += oldKids[i]!.nodeSize;
  }

  const replacementSlice = newKids.slice(firstDiff, newEnd + 1);
  return {
    from,
    to,
    content: Fragment.fromArray(replacementSlice),
  };
}

/**
 * Restores a text cursor inside `blockId` at `parentOffset` after structural patching.
 */
function restoreCursorInBlock(
  tr: Transaction,
  blockId: string | null,
  parentOffset: number,
): void {
  if (!blockId) return;
  const loc = findBlockLocationInDoc(tr.doc, blockId);
  if (!loc) return;
  if (loc.node.isTextblock) {
    const safeOffset = Math.max(0, Math.min(parentOffset, loc.node.content.size));
    const pos = Math.min(tr.doc.content.size, loc.pos + 1 + safeOffset);
    try {
      tr.setSelection(TextSelection.create(tr.doc, pos));
    } catch {
      // ignore if position is not text-selectable
    }
  }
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
      outdentBlocksByIds: (blockIds: readonly string[]) => ReturnType;
      moveBlocksByIds: (
        sourceBlockIds: readonly string[],
        targetBlockId: string,
        placement?: BlockMovePlacement,
      ) => ReturnType;
    };
  }
}

/**
 * Atomic single-block & multi-block ergonomics commands (SDD-01 §3, SDD-06 §4):
 * Insert above/below, Delete (w/ column auto-unwrap), Duplicate, Turn into (preserving text & children),
 * Turn into page (moving nested children), Color, Range-Patched Indent/Outdent, and Recursive Reorder.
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

          let insertTargetPos = loc.pos;
          let insertTargetSize = loc.size;
          const $pos = state.doc.resolve(loc.pos);
          if (
            $pos.depth >= 1 &&
            $pos.parent.type.name === 'nestedBlock' &&
            $pos.index() === 0
          ) {
            insertTargetPos = $pos.before($pos.depth);
            insertTargetSize = $pos.parent.nodeSize;
          }

          const insertPos =
            placement === 'before' ? insertTargetPos : insertTargetPos + insertTargetSize;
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
          const uniqueIds = Array.from(new Set(blockIds));
          const tr = state.tr;
          let removedCount = 0;

          // Sort back-to-front by position so deleting children/siblings stays clean
          const located = uniqueIds
            .map((id) => ({ id, loc: findBlockLocationInDoc(state.doc, id) }))
            .filter((entry): entry is { id: string; loc: BlockLocation } => entry.loc !== null)
            .sort((a, b) => b.loc.pos - a.loc.pos);

          for (const entry of located) {
            const removed = removeBlockByIdWithCleanup(tr, entry.id, state.schema);
            if (removed) removedCount += 1;
          }
          if (removedCount === 0) return false;

          if (dispatch) {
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
          let insertPos = last.pos + last.size;
          const $last = state.doc.resolve(last.pos);
          if (
            $last.depth >= 1 &&
            $last.parent.type.name === 'nestedBlock' &&
            $last.index() === 0
          ) {
            insertPos = $last.before($last.depth) + $last.parent.nodeSize;
          }

          const clones = matched.map((m) => {
            const $m = state.doc.resolve(m.pos);
            const nodeToClone =
              $m.depth >= 1 && $m.parent.type.name === 'nestedBlock' && $m.index() === 0
                ? $m.parent
                : m.node;
            return cloneNodeWithoutBlockIds(nodeToClone);
          });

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
            const convertedNodes = convertBlockNodeToNodes(loc.node, target, state.schema);
            if (convertedNodes && convertedNodes.length > 0) {
              tr.replaceWith(
                loc.pos,
                loc.pos + loc.size,
                Fragment.fromArray(convertedNodes),
              );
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

          let replaceFrom = loc.pos;
          let replaceTo = loc.pos + loc.size;
          const $pos = state.doc.resolve(loc.pos);
          if (
            $pos.depth >= 1 &&
            $pos.parent.type.name === 'nestedBlock' &&
            $pos.index() === 0
          ) {
            replaceFrom = $pos.before($pos.depth);
            replaceTo = replaceFrom + $pos.parent.nodeSize;
          }

          const { title } = extractBlockChildrenForPage(state, blockId);
          const nextPageNode = childPageType.create({
            blockId: loc.blockId,
            pageId: pageId ?? createUuidV7(),
            title,
            icon: '📄',
          });
          if (dispatch) {
            dispatch(state.tr.replaceWith(replaceFrom, replaceTo, nextPageNode));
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
                if (node.type.name === 'callout') {
                  const bg = options.backgroundColor;
                  nextAttrs['color'] =
                    bg === 'default_background'
                      ? 'default'
                      : bg.endsWith('_background')
                        ? bg.slice(0, -'_background'.length)
                        : bg;
                  nextAttrs['blockBackgroundColor'] = null;
                } else {
                  nextAttrs['blockBackgroundColor'] =
                    options.backgroundColor === 'default_background'
                      ? null
                      : options.backgroundColor;
                }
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
          const nestedBlockType = state.schema.nodes['nestedBlock'];
          const nestedChildrenType = state.schema.nodes['nestedChildren'];
          if (!nestedBlockType || !nestedChildrenType) return false;

          // Preserve cursor offset when indenting from a text cursor
          const activeCursorOffset = state.selection.$from.parentOffset;
          const activeCursorBlockId =
            (state.selection.$from.parent.attrs['blockId'] as string | undefined) ??
            blockIds[0] ??
            null;

          const getDirectBlockId = (node: ProseMirrorNode): string | null => {
            if (node.type.name === 'nestedBlock') {
              const first = node.firstChild;
              const id = first?.attrs['blockId'];
              return typeof id === 'string' && id.length > 0 ? id : null;
            }
            const id = node.attrs['blockId'];
            return typeof id === 'string' && id.length > 0 ? id : null;
          };

          const DIRECT_CONTAINER_TYPES = new Set([
            'toggle',
            'toggleHeading',
            'callout',
            'blockquote',
          ]);
          const LIST_CONTAINER_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
          const RECURSABLE_CONTAINERS = new Set([
            'nestedChildren',
            'column',
            'toggle',
            'toggleHeading',
            'callout',
            'blockquote',
            'tabPanel',
          ]);

          const patches: RangePatch[] = [];

          const collectIndentPatches = (
            container: ProseMirrorNode,
            contentStartPos: number,
          ): void => {
            const kids: ProseMirrorNode[] = [];
            const kidPositions: number[] = [];
            let offset = contentStartPos;
            for (let i = 0; i < container.childCount; i += 1) {
              const child = container.child(i);
              kids.push(child);
              kidPositions.push(offset);
              offset += child.nodeSize;
            }

            // Collect direct child indices matching selected block IDs
            const selectedIndices: number[] = [];
            for (let i = 0; i < kids.length; i += 1) {
              const cid = getDirectBlockId(kids[i]!);
              if (cid && idSet.has(cid)) {
                selectedIndices.push(i);
              }
            }

            if (selectedIndices.length > 0) {
              // Group contiguous selected runs and nest each run under its preceding sibling
              const runs: Array<{ start: number; end: number }> = [];
              for (const idx of selectedIndices) {
                const prevRun = runs[runs.length - 1];
                if (prevRun && prevRun.end + 1 === idx) {
                  prevRun.end = idx;
                } else {
                  runs.push({ start: idx, end: idx });
                }
              }

              const nextKids = [...kids];
              let containerMutated = false;
              for (let r = runs.length - 1; r >= 0; r -= 1) {
                const run = runs[r]!;
                if (run.start === 0) {
                  // No preceding sibling to nest under (Notion parity: no-op)
                  continue;
                }
                const prev = nextKids[run.start - 1]!;
                const moving = nextKids.slice(run.start, run.end + 1);
                if (moving.length === 0) continue;

                let replacement: ProseMirrorNode | null = null;
                if (
                  prev.type.name === 'nestedBlock' &&
                  prev.childCount >= 2 &&
                  prev.lastChild?.type.name === 'nestedChildren'
                ) {
                  const parentBlock = prev.firstChild!;
                  const existingChildren = prev.lastChild;
                  const combined: ProseMirrorNode[] = [];
                  existingChildren.forEach((c) => combined.push(c));
                  combined.push(...moving);
                  replacement = nestedBlockType.create(prev.attrs, [
                    parentBlock,
                    nestedChildrenType.create(existingChildren.attrs, combined),
                  ]);
                } else if (DIRECT_CONTAINER_TYPES.has(prev.type.name)) {
                  const combined: ProseMirrorNode[] = [];
                  prev.forEach((c) => combined.push(c));
                  combined.push(...moving);
                  replacement = prev.type.create(prev.attrs, combined, prev.marks);
                } else if (
                  LIST_CONTAINER_TYPES.has(prev.type.name) &&
                  prev.lastChild &&
                  (prev.lastChild.type.name === 'listItem' ||
                    prev.lastChild.type.name === 'taskItem')
                ) {
                  const listItems: ProseMirrorNode[] = [];
                  prev.forEach((c) => listItems.push(c));
                  const lastItem = listItems[listItems.length - 1]!;
                  const itemChildren: ProseMirrorNode[] = [];
                  lastItem.forEach((c) => itemChildren.push(c));
                  itemChildren.push(...moving);
                  listItems[listItems.length - 1] = lastItem.type.create(
                    lastItem.attrs,
                    itemChildren,
                    lastItem.marks,
                  );
                  replacement = prev.type.create(prev.attrs, listItems, prev.marks);
                } else {
                  replacement = nestedBlockType.create(null, [
                    prev,
                    nestedChildrenType.create(null, moving),
                  ]);
                }

                if (replacement) {
                  nextKids.splice(run.start - 1, moving.length + 1, replacement);
                  containerMutated = true;
                }
              }

              if (containerMutated) {
                const patch = computeMinimalRangePatch(kids, nextKids, contentStartPos);
                if (patch) {
                  patches.push(patch);
                  return;
                }
              }
            }

            // Recurse into child containers to patch only the minimal range where targets live
            for (let i = 0; i < kids.length; i += 1) {
              const child = kids[i]!;
              const childPos = kidPositions[i]!;
              if (
                child.type.name === 'nestedBlock' &&
                child.childCount >= 2 &&
                child.lastChild?.type.name === 'nestedChildren'
              ) {
                const wrapPos = childPos + 1 + child.firstChild!.nodeSize;
                collectIndentPatches(child.lastChild, wrapPos + 1);
              } else if (child.type.name === 'columnList') {
                let colPos = childPos + 1;
                for (let c = 0; c < child.childCount; c += 1) {
                  const col = child.child(c);
                  collectIndentPatches(col, colPos + 1);
                  colPos += col.nodeSize;
                }
              } else if (RECURSABLE_CONTAINERS.has(child.type.name)) {
                collectIndentPatches(child, childPos + 1);
              }
            }
          };

          collectIndentPatches(state.doc, 0);
          if (patches.length === 0) return false;

          // Apply patches strictly from back to front so earlier document offsets stay exact
          patches.sort((a, b) => b.from - a.from);
          const tr = state.tr;
          for (const patch of patches) {
            tr.replaceWith(patch.from, patch.to, patch.content);
          }
          restoreCursorInBlock(tr, activeCursorBlockId, activeCursorOffset);

          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      outdentBlocksByIds:
        (blockIds) =>
        ({ state, dispatch }) => {
          if (blockIds.length === 0) return false;
          const idSet = new Set(blockIds);
          const nestedBlockType = state.schema.nodes['nestedBlock'];
          const nestedChildrenType = state.schema.nodes['nestedChildren'];
          const paragraphType = state.schema.nodes['paragraph'];
          if (!nestedBlockType || !nestedChildrenType || !paragraphType) return false;

          const activeCursorOffset = state.selection.$from.parentOffset;
          const activeCursorBlockId =
            (state.selection.$from.parent.attrs['blockId'] as string | undefined) ??
            blockIds[0] ??
            null;

          const getNodeBlockId = (node: ProseMirrorNode): string | null => {
            if (node.type.name === 'nestedBlock') {
              const id = node.firstChild?.attrs['blockId'];
              return typeof id === 'string' && id.length > 0 ? id : null;
            }
            const id = node.attrs['blockId'];
            return typeof id === 'string' && id.length > 0 ? id : null;
          };

          const DIRECT_CONTAINER_TYPES = new Set([
            'toggle',
            'toggleHeading',
            'callout',
            'blockquote',
          ]);

          const patches: RangePatch[] = [];

          const collectOutdentPatches = (
            container: ProseMirrorNode,
            contentStartPos: number,
          ): void => {
            const kids: ProseMirrorNode[] = [];
            const kidPositions: number[] = [];
            let offset = contentStartPos;
            for (let i = 0; i < container.childCount; i += 1) {
              const child = container.child(i);
              kids.push(child);
              kidPositions.push(offset);
              offset += child.nodeSize;
            }

            const outKids: ProseMirrorNode[] = [];
            let containerMutated = false;

            for (let i = 0; i < kids.length; i += 1) {
              const child = kids[i]!;
              const childPos = kidPositions[i]!;

              if (
                child.type.name === 'nestedBlock' &&
                child.childCount >= 2 &&
                child.lastChild?.type.name === 'nestedChildren'
              ) {
                const parentBlock = child.firstChild!;
                const rawChildren: ProseMirrorNode[] = [];
                child.lastChild.forEach((c) => rawChildren.push(c));

                const anyDirectSelected = rawChildren.some((c) => {
                  const cid = getNodeBlockId(c);
                  return Boolean(cid && idSet.has(cid));
                });

                if (anyDirectSelected) {
                  const firstSelectedIdx = rawChildren.findIndex((c) => {
                    const cid = getNodeBlockId(c);
                    return Boolean(cid && idSet.has(cid));
                  });
                  const leading = rawChildren.slice(0, firstSelectedIdx);
                  const remainder = rawChildren.slice(firstSelectedIdx);

                  if (leading.length > 0) {
                    outKids.push(
                      nestedBlockType.create(child.attrs, [
                        parentBlock,
                        nestedChildrenType.create(child.lastChild.attrs, leading),
                      ]),
                    );
                  } else {
                    outKids.push(parentBlock);
                  }

                  let currentPromoted: ProseMirrorNode | null = null;
                  let attachedChildren: ProseMirrorNode[] = [];
                  const flushPromoted = () => {
                    if (!currentPromoted) return;
                    if (attachedChildren.length === 0) {
                      outKids.push(currentPromoted);
                    } else if (
                      currentPromoted.type.name === 'nestedBlock' &&
                      currentPromoted.childCount >= 2 &&
                      currentPromoted.lastChild?.type.name === 'nestedChildren'
                    ) {
                      const prevKids: ProseMirrorNode[] = [];
                      currentPromoted.lastChild.forEach((c) => prevKids.push(c));
                      outKids.push(
                        nestedBlockType.create(currentPromoted.attrs, [
                          currentPromoted.firstChild!,
                          nestedChildrenType.create(currentPromoted.lastChild.attrs, [
                            ...prevKids,
                            ...attachedChildren,
                          ]),
                        ]),
                      );
                    } else if (DIRECT_CONTAINER_TYPES.has(currentPromoted.type.name)) {
                      const prevKids: ProseMirrorNode[] = [];
                      currentPromoted.forEach((c) => prevKids.push(c));
                      outKids.push(
                        currentPromoted.type.create(
                          currentPromoted.attrs,
                          [...prevKids, ...attachedChildren],
                          currentPromoted.marks,
                        ),
                      );
                    } else {
                      outKids.push(
                        nestedBlockType.create(null, [
                          currentPromoted,
                          nestedChildrenType.create(null, attachedChildren),
                        ]),
                      );
                    }
                    currentPromoted = null;
                    attachedChildren = [];
                  };

                  for (const node of remainder) {
                    const cid = getNodeBlockId(node);
                    if (cid && idSet.has(cid)) {
                      flushPromoted();
                      currentPromoted = node;
                    } else {
                      attachedChildren.push(node);
                    }
                  }
                  flushPromoted();
                  containerMutated = true;
                  continue;
                }

                // Recurse into nestedChildren to outdent deeper grandchildren without touching parent
                const wrapPos = childPos + 1 + parentBlock.nodeSize;
                collectOutdentPatches(child.lastChild, wrapPos + 1);
                outKids.push(child);
                continue;
              }

              if (DIRECT_CONTAINER_TYPES.has(child.type.name)) {
                const rawChildren: ProseMirrorNode[] = [];
                child.forEach((c) => rawChildren.push(c));
                const kept: ProseMirrorNode[] = [];
                const promoted: ProseMirrorNode[] = [];
                for (const inner of rawChildren) {
                  const cid = getNodeBlockId(inner);
                  if (cid && idSet.has(cid)) {
                    promoted.push(inner);
                  } else {
                    kept.push(inner);
                  }
                }
                if (promoted.length > 0) {
                  const safeKept = kept.length > 0 ? kept : [paragraphType.create()];
                  outKids.push(child.type.create(child.attrs, safeKept, child.marks));
                  outKids.push(...promoted);
                  containerMutated = true;
                  continue;
                }
                collectOutdentPatches(child, childPos + 1);
                outKids.push(child);
                continue;
              }

              if (child.type.name === 'columnList') {
                let colPos = childPos + 1;
                for (let c = 0; c < child.childCount; c += 1) {
                  const col = child.child(c);
                  collectOutdentPatches(col, colPos + 1);
                  colPos += col.nodeSize;
                }
                outKids.push(child);
                continue;
              }

              outKids.push(child);
            }

            if (containerMutated) {
              const patch = computeMinimalRangePatch(kids, outKids, contentStartPos);
              if (patch) {
                patches.push(patch);
              }
            }
          };

          collectOutdentPatches(state.doc, 0);
          if (patches.length === 0) return false;

          patches.sort((a, b) => b.from - a.from);
          const tr = state.tr;
          for (const patch of patches) {
            tr.replaceWith(patch.from, patch.to, patch.content);
          }
          restoreCursorInBlock(tr, activeCursorBlockId, activeCursorOffset);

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
