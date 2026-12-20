import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface MultiBlockSelectionState {
  selectedBlockIds: readonly string[];
  anchorBlockId: string | null;
  focusBlockId: string | null;
}

export const multiBlockSelectionPluginKey = new PluginKey<MultiBlockSelectionState>(
  'yessonMultiBlockSelection',
);

const EMPTY_STATE: MultiBlockSelectionState = {
  selectedBlockIds: [],
  anchorBlockId: null,
  focusBlockId: null,
};

export function getMultiBlockSelectionState(state: EditorState): MultiBlockSelectionState {
  return multiBlockSelectionPluginKey.getState(state) ?? EMPTY_STATE;
}

function getNodeSelectableId(node: ProseMirrorNode): string | null {
  if (node.type.name === 'nestedBlock') {
    const first = node.firstChild;
    const id = first?.attrs['blockId'];
    return typeof id === 'string' && id.length > 0 ? id : null;
  }
  const id = node.attrs['blockId'];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

function getAllSelectableBlockIds(state: EditorState): string[] {
  const ids: string[] = [];
  const collect = (parent: ProseMirrorNode) => {
    for (let i = 0; i < parent.childCount; i += 1) {
      const child = parent.child(i);
      const id = getNodeSelectableId(child);
      if (id) {
        ids.push(id);
      }
      if (
        child.type.name === 'nestedBlock' &&
        child.childCount >= 2 &&
        child.lastChild?.type.name === 'nestedChildren'
      ) {
        collect(child.lastChild);
      } else if (
        child.type.name === 'toggle' ||
        child.type.name === 'toggleHeading' ||
        child.type.name === 'callout' ||
        child.type.name === 'blockquote'
      ) {
        collect(child);
      }
    }
  };
  collect(state.doc);
  return ids;
}

function getSiblingBlockIdsAtNode(state: EditorState, targetId: string | null): string[] {
  if (!targetId) return getAllSelectableBlockIds(state);
  let found: string[] | null = null;
  const search = (parent: ProseMirrorNode) => {
    if (found) return;
    const ids: string[] = [];
    for (let i = 0; i < parent.childCount; i += 1) {
      const id = getNodeSelectableId(parent.child(i));
      if (id) ids.push(id);
    }
    if (ids.includes(targetId)) {
      found = ids;
      return;
    }
    for (let i = 0; i < parent.childCount; i += 1) {
      const child = parent.child(i);
      if (
        child.type.name === 'nestedBlock' &&
        child.childCount >= 2 &&
        child.lastChild?.type.name === 'nestedChildren'
      ) {
        search(child.lastChild);
      } else if (
        child.type.name === 'toggle' ||
        child.type.name === 'toggleHeading' ||
        child.type.name === 'callout' ||
        child.type.name === 'blockquote'
      ) {
        search(child);
      }
    }
  };
  search(state.doc);
  return found ?? getAllSelectableBlockIds(state);
}

function getCurrentTopLevelBlockId(state: EditorState): string | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const node = $from.node(d);
    if (node.type.name === 'nestedBlock' || node.type.name === 'nestedChildren') {
      continue;
    }
    const id = node.attrs['blockId'];
    if (typeof id === 'string' && id.length > 0) {
      return id;
    }
  }
  return null;
}

function computeRangeIds(
  allIds: readonly string[],
  anchorId: string,
  focusId: string,
): string[] {
  const aIdx = allIds.indexOf(anchorId);
  const fIdx = allIds.indexOf(focusId);
  if (aIdx === -1 || fIdx === -1) return [];
  const start = Math.min(aIdx, fIdx);
  const end = Math.max(aIdx, fIdx);
  return allIds.slice(start, end + 1);
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    multiBlockSelection: {
      setSelectedBlockIds: (
        ids: readonly string[],
        anchorId?: string | null,
        focusId?: string | null,
      ) => ReturnType;
      clearBlockSelection: () => ReturnType;
      selectBlockRange: (anchorId: string, focusId: string) => ReturnType;
      extendBlockSelection: (direction: 'up' | 'down') => ReturnType;
    };
  }
}

/**
 * Multi-block selection extension supporting marquee drag selection and
 * `Shift+ArrowUp` / `Shift+ArrowDown` keyboard extension (SDD-01 §3).
 */
export const MultiBlockSelectionExtension = Extension.create({
  name: 'multiBlockSelection',

  addCommands() {
    return {
      setSelectedBlockIds:
        (ids, anchorId, focusId) =>
        ({ tr, dispatch }) => {
          const unique = Array.from(new Set(ids));
          const nextState: MultiBlockSelectionState = {
            selectedBlockIds: unique,
            anchorBlockId: anchorId !== undefined ? anchorId : (unique[0] ?? null),
            focusBlockId: focusId !== undefined ? focusId : (unique[unique.length - 1] ?? null),
          };
          if (dispatch) {
            dispatch(tr.setMeta(multiBlockSelectionPluginKey, nextState));
          }
          return true;
        },

      clearBlockSelection:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(multiBlockSelectionPluginKey, EMPTY_STATE));
          }
          return true;
        },

      selectBlockRange:
        (anchorId, focusId) =>
        ({ state, tr, dispatch }) => {
          const allIds = getSiblingBlockIdsAtNode(state, anchorId);
          const range = computeRangeIds(allIds, anchorId, focusId);
          if (range.length === 0) return false;
          if (dispatch) {
            dispatch(
              tr.setMeta(multiBlockSelectionPluginKey, {
                selectedBlockIds: range,
                anchorBlockId: anchorId,
                focusBlockId: focusId,
              } satisfies MultiBlockSelectionState),
            );
          }
          return true;
        },

      extendBlockSelection:
        (direction) =>
        ({ state, tr, dispatch }) => {
          const current = getMultiBlockSelectionState(state);
          const anchor = current.anchorBlockId ?? getCurrentTopLevelBlockId(state);
          if (!anchor) return false;
          const allIds = getSiblingBlockIdsAtNode(state, anchor);
          if (allIds.length === 0) return false;

          const currentFocus = current.focusBlockId ?? anchor;
          const focusIdx = allIds.indexOf(currentFocus);
          if (focusIdx === -1) return false;

          const nextIdx =
            direction === 'down'
              ? Math.min(allIds.length - 1, focusIdx + 1)
              : Math.max(0, focusIdx - 1);
          const nextFocus = allIds[nextIdx]!;
          const range = computeRangeIds(allIds, anchor, nextFocus);

          if (dispatch) {
            dispatch(
              tr.setMeta(multiBlockSelectionPluginKey, {
                selectedBlockIds: range,
                anchorBlockId: anchor,
                focusBlockId: nextFocus,
              } satisfies MultiBlockSelectionState),
            );
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Escape: () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          return this.editor.commands.clearBlockSelection();
        }
        const currentBlockId = getCurrentTopLevelBlockId(this.editor.state);
        if (currentBlockId) {
          return this.editor.commands.setSelectedBlockIds([currentBlockId], currentBlockId, currentBlockId);
        }
        return false;
      },
      'Shift-ArrowDown': () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          return this.editor.commands.extendBlockSelection('down');
        }
        return false;
      },
      'Shift-ArrowUp': () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          return this.editor.commands.extendBlockSelection('up');
        }
        return false;
      },
      'Mod-d': () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          return this.editor.commands.duplicateBlocksByIds(current.selectedBlockIds);
        }
        const currentBlockId = getCurrentTopLevelBlockId(this.editor.state);
        if (currentBlockId) {
          return this.editor.commands.duplicateBlocksByIds([currentBlockId]);
        }
        return false;
      },
      Backspace: () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          const ids = [...current.selectedBlockIds];
          this.editor.commands.clearBlockSelection();
          return this.editor.commands.deleteBlocksByIds(ids);
        }
        return false;
      },
      Delete: () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          const ids = [...current.selectedBlockIds];
          this.editor.commands.clearBlockSelection();
          return this.editor.commands.deleteBlocksByIds(ids);
        }
        return false;
      },
      Tab: () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          this.editor.commands.indentBlocksByIds(current.selectedBlockIds);
          return true;
        }
        return false;
      },
      'Shift-Tab': () => {
        const current = getMultiBlockSelectionState(this.editor.state);
        if (current.selectedBlockIds.length > 0) {
          this.editor.commands.outdentBlocksByIds(current.selectedBlockIds);
          return true;
        }
        return false;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<MultiBlockSelectionState>({
        key: multiBlockSelectionPluginKey,
        state: {
          init: () => EMPTY_STATE,
          apply(tr, prev, _oldState, newState): MultiBlockSelectionState {
            const meta = tr.getMeta(multiBlockSelectionPluginKey) as
              | MultiBlockSelectionState
              | undefined;
            if (meta !== undefined) {
              return meta;
            }
            if (prev.selectedBlockIds.length === 0) {
              return prev;
            }
            // Clear selection on direct typing or cursor clicks unless doc just changed structurally
            if (tr.selectionSet && !tr.docChanged) {
              return EMPTY_STATE;
            }
            if (tr.docChanged) {
              const existingIds = new Set(getAllSelectableBlockIds(newState));
              const surviving = prev.selectedBlockIds.filter((id) => existingIds.has(id));
              if (surviving.length === 0) {
                return EMPTY_STATE;
              }
              return {
                selectedBlockIds: surviving,
                anchorBlockId:
                  prev.anchorBlockId && existingIds.has(prev.anchorBlockId)
                    ? prev.anchorBlockId
                    : (surviving[0] ?? null),
                focusBlockId:
                  prev.focusBlockId && existingIds.has(prev.focusBlockId)
                    ? prev.focusBlockId
                    : (surviving[surviving.length - 1] ?? null),
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = multiBlockSelectionPluginKey.getState(state);
            if (!pluginState || pluginState.selectedBlockIds.length === 0) {
              return DecorationSet.empty;
            }
            const idSet = new Set(pluginState.selectedBlockIds);
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              const id = node.attrs['blockId'] as string | undefined;
              if (id && idSet.has(id)) {
                decos.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: 'yesson-block-selected',
                    'data-block-selected': 'true',
                  }),
                );
              }
              return true;
            });
            return decos.length > 0 ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
