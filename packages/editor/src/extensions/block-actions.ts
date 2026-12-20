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
          const nestedBlockType = state.schema.nodes['nestedBlock'];
          const nestedChildrenType = state.schema.nodes['nestedChildren'];
          if (!nestedBlockType || !nestedChildrenType) return false;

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

          let changed = false;
          const indentChildren = (container: ProseMirrorNode): ProseMirrorNode => {
            const kids: ProseMirrorNode[] = [];
            for (let i = 0; i < container.childCount; i += 1) {
              kids.push(container.child(i));
            }

            // Collect direct child indices matching selected block IDs
            const selectedIndices: number[] = [];
            for (let i = 0; i < kids.length; i += 1) {
              const cid = getDirectBlockId(kids[i]!);
              if (cid && idSet.has(cid)) {
                selectedIndices.push(i);
              }
            }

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
            for (let r = runs.length - 1; r >= 0; r -= 1) {
              const run = runs[r]!;
              if (run.start === 0) {
                // No preceding sibling to nest under (Notion parity: no-op instead of wrapping in <ul>)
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
                (prev.lastChild.type.name === 'listItem' || prev.lastChild.type.name === 'taskItem')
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
                changed = true;
              }
            }

            // Recurse into containers to support indenting blocks already nested inside children
            const recursed = nextKids.map((child) => {
              if (child.type.name === 'nestedBlock' && child.childCount >= 2) {
                const parentBlock = child.firstChild!;
                const childrenWrap = child.lastChild!;
                const nextWrap =
                  childrenWrap.type.name === 'nestedChildren'
                    ? indentChildren(childrenWrap)
                    : childrenWrap;
                if (nextWrap !== childrenWrap) {
                  return nestedBlockType.create(child.attrs, [parentBlock, nextWrap], child.marks);
                }
                return child;
              }
              if (
                child.type.name === 'nestedChildren' ||
                DIRECT_CONTAINER_TYPES.has(child.type.name)
              ) {
                return indentChildren(child);
              }
              return child;
            });

            const same =
              recursed.length === kids.length && recursed.every((n, idx) => n === kids[idx]);
            return same ? container : container.copy(Fragment.fromArray(recursed));
          };

          const nextDoc = indentChildren(state.doc);
          if (!changed || nextDoc === state.doc) return false;
          const tr = state.tr.replaceWith(0, state.doc.content.size, nextDoc.content);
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

          let changed = false;

          // Returns list of replacement sibling nodes at `container`'s level after processing children
          const outdentInside = (container: ProseMirrorNode): ProseMirrorNode => {
            const kids: ProseMirrorNode[] = [];
            container.forEach((c) => kids.push(c));

            const outKids: ProseMirrorNode[] = [];
            for (const child of kids) {
              // First check deeper nestedBlock wrappers inside this child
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
                  // Promote selected children to siblings right after `parentBlock`, while keeping
                  // leading unselected items under `parentBlock` and trailing unselected items
                  // attached to the preceding promoted block to strictly preserve document order.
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

                  // Partition remainder into selected blocks and trailing unselected blocks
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
                  changed = true;
                  continue;
                }

                // Recurse into nestedChildren to outdent deeper grandchildren
                const nextWrap = outdentInside(child.lastChild);
                if (nextWrap !== child.lastChild) {
                  outKids.push(
                    nestedBlockType.create(child.attrs, [parentBlock, nextWrap], child.marks),
                  );
                } else {
                  outKids.push(child);
                }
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
                  changed = true;
                  continue;
                }
                outKids.push(outdentInside(child));
                continue;
              }

              outKids.push(child);
            }

            const same =
              outKids.length === kids.length && outKids.every((n, idx) => n === kids[idx]);
            return same ? container : container.copy(Fragment.fromArray(outKids));
          };

          const nextDoc = outdentInside(state.doc);
          if (!changed || nextDoc === state.doc) return false;
          const tr = state.tr.replaceWith(0, state.doc.content.size, nextDoc.content);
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
