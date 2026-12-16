import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface SearchMatchRange {
  from: number;
  to: number;
}

export interface FindReplaceState {
  query: string;
  caseSensitive: boolean;
  matches: readonly SearchMatchRange[];
  activeIndex: number;
}

export const findReplacePluginKey = new PluginKey<FindReplaceState>('yessonFindReplace');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      setSearchQuery: (query: string, options?: { caseSensitive?: boolean }) => ReturnType;
      nextSearchMatch: () => ReturnType;
      prevSearchMatch: () => ReturnType;
      replaceCurrentMatch: (replacement: string) => ReturnType;
      replaceAllMatches: (replacement: string) => ReturnType;
      clearSearch: () => ReturnType;
    };
  }
}

interface FindReplaceMeta {
  type: 'setQuery' | 'setActiveIndex' | 'clear';
  query?: string;
  caseSensitive?: boolean;
  activeIndex?: number;
}

function findMatchesInDoc(
  doc: ProseMirrorNode,
  query: string,
  caseSensitive: boolean,
): SearchMatchRange[] {
  if (query.length === 0) {
    return [];
  }
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: SearchMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) {
      return true;
    }
    const haystack = caseSensitive ? node.text : node.text.toLowerCase();
    let idx = haystack.indexOf(needle);
    while (idx !== -1) {
      matches.push({
        from: pos + idx,
        to: pos + idx + query.length,
      });
      idx = haystack.indexOf(needle, idx + Math.max(1, needle.length));
    }
    return true;
  });

  return matches;
}

export function getFindReplaceState(state: EditorState): FindReplaceState {
  return (
    findReplacePluginKey.getState(state) ?? {
      query: '',
      caseSensitive: false,
      matches: [],
      activeIndex: -1,
    }
  );
}

/**
 * In-page Find & Replace ProseMirror extension with live match highlighting,
 * next/prev navigation, Replace, and Replace All (SDD-01 §3).
 */
export const FindReplaceExtension = Extension.create({
  name: 'findReplace',

  addCommands() {
    return {
      setSearchQuery:
        (query: string, options?: { caseSensitive?: boolean }) =>
        ({ state, dispatch }) => {
          const prev = getFindReplaceState(state);
          const caseSensitive = options?.caseSensitive ?? prev.caseSensitive;
          const meta: FindReplaceMeta = { type: 'setQuery', query, caseSensitive };
          if (dispatch) {
            dispatch(state.tr.setMeta(findReplacePluginKey, meta));
          }
          return true;
        },

      nextSearchMatch:
        () =>
        ({ state, dispatch }) => {
          const current = getFindReplaceState(state);
          if (current.matches.length === 0) return false;
          const nextIdx = (current.activeIndex + 1) % current.matches.length;
          const target = current.matches[nextIdx];
          if (dispatch && target) {
            const tr = state.tr
              .setMeta(findReplacePluginKey, {
                type: 'setActiveIndex',
                activeIndex: nextIdx,
              } satisfies FindReplaceMeta)
              .setSelection(TextSelection.create(state.doc, target.from, target.to))
              .scrollIntoView();
            dispatch(tr);
          }
          return true;
        },

      prevSearchMatch:
        () =>
        ({ state, dispatch }) => {
          const current = getFindReplaceState(state);
          if (current.matches.length === 0) return false;
          const prevIdx =
            (current.activeIndex - 1 + current.matches.length) % current.matches.length;
          const target = current.matches[prevIdx];
          if (dispatch && target) {
            const tr = state.tr
              .setMeta(findReplacePluginKey, {
                type: 'setActiveIndex',
                activeIndex: prevIdx,
              } satisfies FindReplaceMeta)
              .setSelection(TextSelection.create(state.doc, target.from, target.to))
              .scrollIntoView();
            dispatch(tr);
          }
          return true;
        },

      replaceCurrentMatch:
        (replacement: string) =>
        ({ state, dispatch }) => {
          const current = getFindReplaceState(state);
          if (current.matches.length === 0 || current.activeIndex < 0) return false;
          const target = current.matches[current.activeIndex];
          if (!target) return false;
          if (dispatch) {
            dispatch(state.tr.insertText(replacement, target.from, target.to));
          }
          return true;
        },

      replaceAllMatches:
        (replacement: string) =>
        ({ state, dispatch }) => {
          const current = getFindReplaceState(state);
          if (current.matches.length === 0) return false;
          if (dispatch) {
            let tr = state.tr;
            // Replace in reverse order so earlier positions stay valid
            for (let i = current.matches.length - 1; i >= 0; i -= 1) {
              const match = current.matches[i];
              if (match) {
                tr = tr.insertText(replacement, match.from, match.to);
              }
            }
            dispatch(tr);
          }
          return true;
        },

      clearSearch:
        () =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(
              state.tr.setMeta(findReplacePluginKey, {
                type: 'clear',
              } satisfies FindReplaceMeta),
            );
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FindReplaceState>({
        key: findReplacePluginKey,
        state: {
          init: () => ({
            query: '',
            caseSensitive: false,
            matches: [],
            activeIndex: -1,
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(findReplacePluginKey) as FindReplaceMeta | undefined;
            if (meta?.type === 'clear') {
              return { query: '', caseSensitive: false, matches: [], activeIndex: -1 };
            }
            if (meta?.type === 'setQuery') {
              const query = meta.query ?? '';
              const caseSensitive = meta.caseSensitive ?? prev.caseSensitive;
              const matches = findMatchesInDoc(newState.doc, query, caseSensitive);
              return {
                query,
                caseSensitive,
                matches,
                activeIndex: matches.length > 0 ? 0 : -1,
              };
            }
            if (meta?.type === 'setActiveIndex') {
              return {
                ...prev,
                activeIndex: meta.activeIndex ?? prev.activeIndex,
              };
            }
            if (tr.docChanged && prev.query.length > 0) {
              const matches = findMatchesInDoc(newState.doc, prev.query, prev.caseSensitive);
              const activeIndex =
                matches.length === 0
                  ? -1
                  : Math.min(Math.max(0, prev.activeIndex), matches.length - 1);
              return {
                ...prev,
                matches,
                activeIndex,
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = findReplacePluginKey.getState(state);
            if (!pluginState || pluginState.matches.length === 0) {
              return DecorationSet.empty;
            }
            const decos = pluginState.matches.map((match, idx) =>
              Decoration.inline(match.from, match.to, {
                class:
                  idx === pluginState.activeIndex
                    ? 'yesson-search-match yesson-search-match-active'
                    : 'yesson-search-match',
              }),
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});
