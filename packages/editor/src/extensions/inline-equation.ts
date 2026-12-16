import { InputRule, mergeAttributes, Node } from '@tiptap/core';

export interface InlineEquationAttributes {
  latex: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    inlineEquation: {
      insertInlineEquation: (latex?: string) => ReturnType;
      updateInlineEquation: (latex: string, pos?: number) => ReturnType;
    };
  }
}

const INLINE_EQUATION_INPUT_RE = /\$([^$\s][^$]*?)\$$/;

/**
 * Notion-style Inline Equation stub (`span[data-type="inline-equation"]`).
 * Full KaTeX renderer lands in P-M01-03; this provides the schema, `$math$` shortcut,
 * and editable LaTeX popover contract (SDD-01 §2.2).
 */
export const InlineEquationNode = Node.create({
  name: 'inlineEquation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: 'E = mc^2',
        parseHTML: (element) => element.getAttribute('data-latex') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-latex': String(attributes['latex'] ?? ''),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-equation"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const latex = String(node.attrs['latex'] ?? '');
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'inline-equation',
        class: 'yesson-inline-equation',
        title: `Inline equation: ${latex}`,
      }),
      latex.length > 0 ? latex : 'Equation',
    ];
  },

  addCommands() {
    return {
      insertInlineEquation:
        (latex?: string) =>
        ({ state, commands }) => {
          const { from, to } = state.selection;
          const selectedText = from < to ? state.doc.textBetween(from, to, ' ') : '';
          const expr = latex ?? (selectedText.trim().length > 0 ? selectedText.trim() : 'x^2');
          return commands.insertContent({
            type: this.name,
            attrs: { latex: expr },
          });
        },
      updateInlineEquation:
        (latex: string, targetPos?: number) =>
        ({ state, dispatch }) => {
          const pos = typeof targetPos === 'number' ? targetPos : state.selection.from;
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, latex }));
          }
          return true;
        },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: INLINE_EQUATION_INPUT_RE,
        handler: ({ state, range, match }) => {
          const latex = (match[1] ?? '').trim();
          if (latex.length === 0) return null;
          const eqType = state.schema.nodes[this.name];
          if (!eqType) return null;
          state.tr.replaceWith(range.from, range.to, eqType.create({ latex }));
        },
      }),
    ];
  },
});
