import { Mark, mergeAttributes } from '@tiptap/core';

export interface CommentAnchorAttributes {
  commentId: string;
  resolved: boolean;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    commentAnchor: {
      setCommentAnchor: (commentId: string, range?: { from: number; to: number }) => ReturnType;
      unsetCommentAnchor: (commentId: string) => ReturnType;
      setCommentAnchorResolved: (commentId: string, resolved: boolean) => ReturnType;
    };
  }
}

/**
 * Inline comment anchor mark (`commentAnchor`).
 * Wraps highlighted text spans with `data-comment-id` and `data-comment-resolved`
 * so inline discussions stay anchored across collaborative edits and can be resolved/reopened.
 */
export const CommentAnchorMark = Mark.create({
  name: 'commentAnchor',
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['commentId'] ? { 'data-comment-id': String(attrs['commentId']) } : {},
      },
      resolved: {
        default: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-comment-resolved') === 'true',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-comment-resolved': attrs['resolved'] ? 'true' : 'false',
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-comment-id]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const isResolved = HTMLAttributes['data-comment-resolved'] === 'true';
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: isResolved
          ? 'yesson-comment-anchor yesson-comment-anchor-resolved'
          : 'yesson-comment-anchor',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setCommentAnchor:
        (commentId: string, range?: { from: number; to: number }) =>
        ({ state, tr, dispatch }) => {
          const markType = state.schema.marks[this.name];
          if (!markType) return false;
          const from = range?.from ?? state.selection.from;
          const to = range?.to ?? state.selection.to;
          if (from >= to) return false;
          if (dispatch) {
            tr.addMark(from, to, markType.create({ commentId, resolved: false }));
            dispatch(tr);
          }
          return true;
        },

      unsetCommentAnchor:
        (commentId: string) =>
        ({ state, tr, dispatch }) => {
          const markType = state.schema.marks[this.name];
          if (!markType) return false;
          let changed = false;
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const mark of node.marks) {
              if (mark.type === markType && mark.attrs['commentId'] === commentId) {
                tr.removeMark(pos, pos + node.nodeSize, mark);
                changed = true;
              }
            }
          });
          if (changed && dispatch) {
            dispatch(tr);
          }
          return changed;
        },

      setCommentAnchorResolved:
        (commentId: string, resolved: boolean) =>
        ({ state, tr, dispatch }) => {
          const markType = state.schema.marks[this.name];
          if (!markType) return false;
          let changed = false;
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const mark of node.marks) {
              if (mark.type === markType && mark.attrs['commentId'] === commentId) {
                tr.removeMark(pos, pos + node.nodeSize, mark);
                tr.addMark(pos, pos + node.nodeSize, markType.create({ commentId, resolved }));
                changed = true;
              }
            }
          });
          if (changed && dispatch) {
            dispatch(tr);
          }
          return changed;
        },
    };
  },
});
