import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';

export interface SuggestionAuthor {
  id: string;
  name: string;
}

export interface SuggestionCardData {
  id: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  insertedText: string;
  deletedText: string;
  from: number;
  to: number;
  blockId: string | null;
}

export interface SuggestedEditsOptions {
  initialSuggesting?: boolean;
  author?: SuggestionAuthor;
}

export interface SuggestedEditsStorage {
  suggesting: boolean;
  author: SuggestionAuthor;
}

export const suggestedEditsPluginKey = new PluginKey('yessonSuggestedEdits');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    suggestedEdits: {
      setSuggestingMode: (enabled: boolean) => ReturnType;
      toggleSuggestingMode: () => ReturnType;
      setSuggestionAuthor: (author: SuggestionAuthor) => ReturnType;
      acceptSuggestion: (suggestionId: string) => ReturnType;
      rejectSuggestion: (suggestionId: string) => ReturnType;
    };
  }
}

function buildSuggestionAttrs() {
  return {
    suggestionId: {
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-suggestion-id'),
      renderHTML: (attrs: Record<string, unknown>) =>
        attrs['suggestionId'] ? { 'data-suggestion-id': String(attrs['suggestionId']) } : {},
    },
    authorId: {
      default: 'local-user',
      parseHTML: (el: HTMLElement) => el.getAttribute('data-author-id') ?? 'local-user',
      renderHTML: (attrs: Record<string, unknown>) => ({
        'data-author-id': String(attrs['authorId'] ?? 'local-user'),
      }),
    },
    authorName: {
      default: 'Collaborator',
      parseHTML: (el: HTMLElement) => el.getAttribute('data-author-name') ?? 'Collaborator',
      renderHTML: (attrs: Record<string, unknown>) => ({
        'data-author-name': String(attrs['authorName'] ?? 'Collaborator'),
      }),
    },
    createdAt: {
      default: '',
      parseHTML: (el: HTMLElement) => el.getAttribute('data-created-at') ?? '',
      renderHTML: (attrs: Record<string, unknown>) => ({
        'data-created-at': String(attrs['createdAt'] ?? ''),
      }),
    },
  };
}

export const SuggestionInsertionMark = Mark.create({
  name: 'suggestionInsert',
  inclusive: false,
  excludes: 'suggestionDelete',

  addAttributes() {
    return buildSuggestionAttrs();
  },

  parseHTML() {
    return [{ tag: 'ins[data-suggestion-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'ins',
      mergeAttributes(HTMLAttributes, {
        'data-suggestion-kind': 'insert',
        class: 'yesson-suggestion-insert',
      }),
      0,
    ];
  },
});

export const SuggestionDeletionMark = Mark.create({
  name: 'suggestionDelete',
  inclusive: false,
  excludes: 'suggestionInsert',

  addAttributes() {
    return buildSuggestionAttrs();
  },

  parseHTML() {
    return [{ tag: 'del[data-suggestion-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'del',
      mergeAttributes(HTMLAttributes, {
        'data-suggestion-kind': 'delete',
        class: 'yesson-suggestion-delete',
      }),
      0,
    ];
  },
});

/**
 * Extracts grouped active suggested edits from a ProseMirror document for rendering
 * right-margin suggestion cards with 1-click Accept / Reject controls.
 */
export function extractSuggestionsFromDoc(doc: ProseMirrorNode): SuggestionCardData[] {
  const byId = new Map<string, SuggestionCardData>();

  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      if (mark.type.name !== 'suggestionInsert' && mark.type.name !== 'suggestionDelete') {
        continue;
      }
      const id = String(mark.attrs['suggestionId'] ?? '');
      if (!id) continue;

      const text = node.text ?? '';
      const from = pos;
      const to = pos + node.nodeSize;

      // Resolve enclosing blockId if available
      let blockId: string | null = null;
      const $pos = doc.resolve(pos);
      for (let depth = $pos.depth; depth >= 1; depth -= 1) {
        const candidate = $pos.node(depth).attrs['blockId'];
        if (typeof candidate === 'string' && candidate.length > 0) {
          blockId = candidate;
          break;
        }
      }

      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          id,
          authorId: String(mark.attrs['authorId'] ?? 'local-user'),
          authorName: String(mark.attrs['authorName'] ?? 'Collaborator'),
          createdAt: String(mark.attrs['createdAt'] ?? ''),
          insertedText: mark.type.name === 'suggestionInsert' ? text : '',
          deletedText: mark.type.name === 'suggestionDelete' ? text : '',
          from,
          to,
          blockId,
        });
      } else {
        if (mark.type.name === 'suggestionInsert') {
          existing.insertedText += text;
        } else {
          existing.deletedText += text;
        }
        if (from < existing.from) existing.from = from;
        if (to > existing.to) existing.to = to;
      }
    }
  });

  return Array.from(byId.values());
}

function findAdjacentSuggestionId(
  doc: ProseMirrorNode,
  pos: number,
  markName: 'suggestionInsert' | 'suggestionDelete',
  authorId: string,
): string | null {
  const probes = [pos - 1, pos];
  for (const p of probes) {
    if (p < 1 || p >= doc.content.size) continue;
    const $p = doc.resolve(p);
    const nodeBefore = $p.nodeBefore;
    const nodeAfter = $p.nodeAfter;
    for (const candidate of [nodeBefore, nodeAfter]) {
      if (!candidate || !candidate.isText) continue;
      for (const mark of candidate.marks) {
        if (mark.type.name === markName && mark.attrs['authorId'] === authorId) {
          const id = mark.attrs['suggestionId'];
          if (typeof id === 'string' && id.length > 0) return id;
        }
      }
    }
  }
  return null;
}

/**
 * Toggleable Suggesting mode (Track Changes) extension.
 * Wraps insertions with `suggestionInsert` and deletions with `suggestionDelete`
 * carrying author + timestamp metadata, with 1-click Accept / Reject commands.
 */
export const SuggestedEditsExtension = Extension.create<
  SuggestedEditsOptions,
  SuggestedEditsStorage
>({
  name: 'suggestedEdits',

  addOptions() {
    return {
      initialSuggesting: false,
      author: { id: 'local-user', name: 'Collaborator' },
    };
  },

  addStorage() {
    return {
      suggesting: this.options.initialSuggesting ?? false,
      author: this.options.author ?? { id: 'local-user', name: 'Collaborator' },
    };
  },

  addCommands() {
    return {
      setSuggestingMode:
        (enabled: boolean) =>
        ({ editor }) => {
          this.storage.suggesting = enabled;
          editor.view.dispatch(
            editor.state.tr.setMeta(suggestedEditsPluginKey, { suggesting: enabled }),
          );
          return true;
        },

      toggleSuggestingMode:
        () =>
        ({ commands }) => {
          return commands.setSuggestingMode(!this.storage.suggesting);
        },

      setSuggestionAuthor: (author: SuggestionAuthor) => () => {
        this.storage.author = author;
        return true;
      },

      acceptSuggestion:
        (suggestionId: string) =>
        ({ state, tr, dispatch }) => {
          const insertType = state.schema.marks['suggestionInsert'];
          const deleteType = state.schema.marks['suggestionDelete'];
          if (!insertType || !deleteType) return false;

          const rangesToDelete: Array<{ from: number; to: number }> = [];
          const rangesToUnmark: Array<{ from: number; to: number }> = [];

          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const mark of node.marks) {
              if (mark.attrs['suggestionId'] !== suggestionId) continue;
              if (mark.type === deleteType) {
                rangesToDelete.push({ from: pos, to: pos + node.nodeSize });
              } else if (mark.type === insertType) {
                rangesToUnmark.push({ from: pos, to: pos + node.nodeSize });
              }
            }
          });

          if (rangesToDelete.length === 0 && rangesToUnmark.length === 0) {
            return false;
          }

          if (dispatch) {
            for (const r of rangesToUnmark) {
              tr.removeMark(r.from, r.to, insertType);
            }
            // Delete in reverse document order so positions stay valid
            rangesToDelete.sort((a, b) => b.from - a.from);
            for (const r of rangesToDelete) {
              tr.delete(r.from, r.to);
            }
            dispatch(tr);
          }
          return true;
        },

      rejectSuggestion:
        (suggestionId: string) =>
        ({ state, tr, dispatch }) => {
          const insertType = state.schema.marks['suggestionInsert'];
          const deleteType = state.schema.marks['suggestionDelete'];
          if (!insertType || !deleteType) return false;

          const rangesToDelete: Array<{ from: number; to: number }> = [];
          const rangesToUnmark: Array<{ from: number; to: number }> = [];

          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const mark of node.marks) {
              if (mark.attrs['suggestionId'] !== suggestionId) continue;
              if (mark.type === insertType) {
                rangesToDelete.push({ from: pos, to: pos + node.nodeSize });
              } else if (mark.type === deleteType) {
                rangesToUnmark.push({ from: pos, to: pos + node.nodeSize });
              }
            }
          });

          if (rangesToDelete.length === 0 && rangesToUnmark.length === 0) {
            return false;
          }

          if (dispatch) {
            for (const r of rangesToUnmark) {
              tr.removeMark(r.from, r.to, deleteType);
            }
            rangesToDelete.sort((a, b) => b.from - a.from);
            for (const r of rangesToDelete) {
              tr.delete(r.from, r.to);
            }
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;

    return [
      new Plugin({
        key: suggestedEditsPluginKey,
        props: {
          handleTextInput(view, from, to, text) {
            if (!storage.suggesting) return false;

            const { state } = view;
            const insertType = state.schema.marks['suggestionInsert'];
            const deleteType = state.schema.marks['suggestionDelete'];
            if (!insertType || !deleteType) return false;

            const now = new Date().toISOString();
            const author = storage.author;

            if (from < to) {
              const suggestionId = createUuidV7();
              const tr = state.tr;
              const deleteMark = deleteType.create({
                suggestionId,
                authorId: author.id,
                authorName: author.name,
                createdAt: now,
              });
              const insertMark = insertType.create({
                suggestionId,
                authorId: author.id,
                authorName: author.name,
                createdAt: now,
              });
              tr.addMark(from, to, deleteMark);
              tr.insertText(text, to);
              tr.addMark(to, to + text.length, insertMark);
              tr.setSelection(TextSelection.create(tr.doc, to + text.length));
              view.dispatch(tr);
              return true;
            }

            const suggestionId =
              findAdjacentSuggestionId(state.doc, from, 'suggestionInsert', author.id) ??
              createUuidV7();
            const insertMark = insertType.create({
              suggestionId,
              authorId: author.id,
              authorName: author.name,
              createdAt: now,
            });
            const tr = state.tr;
            tr.insertText(text, from, from);
            tr.addMark(from, from + text.length, insertMark);
            tr.setSelection(TextSelection.create(tr.doc, from + text.length));
            view.dispatch(tr);
            return true;
          },

          handleKeyDown(view, event) {
            if (!storage.suggesting) return false;
            if (event.key !== 'Backspace' && event.key !== 'Delete') return false;

            const { state } = view;
            const insertType = state.schema.marks['suggestionInsert'];
            const deleteType = state.schema.marks['suggestionDelete'];
            if (!insertType || !deleteType) return false;

            const { from, to, empty } = state.selection;
            let delFrom = from;
            let delTo = to;

            if (empty) {
              if (event.key === 'Backspace') {
                const $from = state.doc.resolve(from);
                if ($from.parentOffset === 0) return false;
                delFrom = from - 1;
                delTo = from;
              } else {
                const $to = state.doc.resolve(to);
                if ($to.parentOffset >= $to.parent.content.size) return false;
                delFrom = to;
                delTo = to + 1;
              }
            }

            if (delFrom >= delTo) return false;

            const author = storage.author;

            // If the entire range is already an insertion by this same author, delete it cleanly
            let allOwnInsert = true;
            let sawText = false;
            state.doc.nodesBetween(delFrom, delTo, (node) => {
              if (!node.isText) return;
              sawText = true;
              const own = node.marks.some(
                (m) => m.type === insertType && m.attrs['authorId'] === author.id,
              );
              if (!own) allOwnInsert = false;
            });

            if (!sawText) return false;

            if (allOwnInsert) {
              const tr = state.tr.delete(delFrom, delTo);
              view.dispatch(tr);
              return true;
            }

            const suggestionId =
              findAdjacentSuggestionId(state.doc, delFrom, 'suggestionDelete', author.id) ??
              createUuidV7();
            const deleteMark = deleteType.create({
              suggestionId,
              authorId: author.id,
              authorName: author.name,
              createdAt: new Date().toISOString(),
            });

            const tr = state.tr.addMark(delFrom, delTo, deleteMark);
            const nextPos = event.key === 'Backspace' ? delFrom : delTo;
            tr.setSelection(TextSelection.create(tr.doc, nextPos));
            view.dispatch(tr);
            return true;
          },
        },
      }),
    ];
  },
});
