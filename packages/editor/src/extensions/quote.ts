import { mergeAttributes, Node, wrappingInputRule } from '@tiptap/core';

export type QuoteSize = 'standard' | 'large';

export interface QuoteAttributes {
  size: QuoteSize;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    quote: {
      setBlockquote: () => ReturnType;
      toggleBlockquote: () => ReturnType;
      unsetBlockquote: () => ReturnType;
      setQuoteSize: (size: QuoteSize, pos?: number) => ReturnType;
      toggleQuoteSize: (pos?: number) => ReturnType;
    };
  }
}

const QUOTE_INPUT_RE = /^\s*>\s$/;

/**
 * Notion-style Quote block (`blockquote`) supporting `standard` and `large` sizes
 * plus nested child blocks (SDD-01 §2.1).
 */
export const QuoteNode = Node.create({
  name: 'blockquote',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      size: {
        default: 'standard',
        parseHTML: (element) =>
          element.getAttribute('data-size') === 'large' ? 'large' : 'standard',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-size': attributes['size'] === 'large' ? 'large' : 'standard',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'blockquote' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const size = node.attrs['size'] === 'large' ? 'large' : 'standard';
    return [
      'blockquote',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'quote',
        class: `yesson-quote yesson-quote-${size}`,
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setBlockquote:
        () =>
        ({ commands }) =>
          commands.wrapIn(this.name),
      toggleBlockquote:
        () =>
        ({ commands }) =>
          commands.toggleWrap(this.name),
      unsetBlockquote:
        () =>
        ({ commands }) =>
          commands.lift(this.name),
      setQuoteSize:
        (size: QuoteSize, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(state.tr.setNodeMarkup(targetPos, undefined, { ...node.attrs, size }));
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, size }));
              }
              return true;
            }
          }
          return false;
        },
      toggleQuoteSize:
        (targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            const nextSize: QuoteSize = node.attrs['size'] === 'large' ? 'standard' : 'large';
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, { ...node.attrs, size: nextSize }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              const nextSize: QuoteSize = node.attrs['size'] === 'large' ? 'standard' : 'large';
              if (dispatch) {
                dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, size: nextSize }));
              }
              return true;
            }
          }
          return false;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-b': () => this.editor.commands.toggleBlockquote(),
    };
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: QUOTE_INPUT_RE,
        type: this.type,
      }),
    ];
  },
});
