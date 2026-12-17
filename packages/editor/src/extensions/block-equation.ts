import { InputRule, mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import { renderLatexToHtml } from './inline-equation.js';

export interface BlockEquationAttributes {
  latex: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockEquation: {
      insertBlockEquation: (latex?: string) => ReturnType;
      updateBlockEquation: (pos: number, latex: string) => ReturnType;
    };
  }
}

const BLOCK_EQUATION_INPUT_RE = /^\$\$\s$/;

/**
 * Centered KaTeX display-math Block Equation (`div[data-type="block-equation"]`, SDD-01 §2.4).
 */
export const BlockEquationNode = Node.create({
  name: 'blockEquation',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}',
        parseHTML: (el) => el.getAttribute('data-latex') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-latex': String(attrs['latex'] ?? ''),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="block-equation"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const latex = String(node.attrs['latex'] ?? '');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'block-equation',
        class: 'yesson-block-equation',
      }),
      latex || 'Add a TeX equation',
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'block-equation');
      dom.className = 'yesson-block-equation';

      const apply = (currentNode: typeof node) => {
        const latex = String(currentNode.attrs['latex'] ?? '');
        const blockId = currentNode.attrs['blockId'] as string | null | undefined;
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
        }
        dom.setAttribute('data-latex', latex);
        const textColor = currentNode.attrs['blockTextColor'] as string | null | undefined;
        const bgColor = currentNode.attrs['blockBackgroundColor'] as string | null | undefined;
        if (textColor) dom.setAttribute('data-block-text-color', textColor);
        else dom.removeAttribute('data-block-text-color');
        if (bgColor) dom.setAttribute('data-block-bg-color', bgColor);
        else dom.removeAttribute('data-block-bg-color');

        dom.innerHTML =
          latex.trim().length > 0
            ? renderLatexToHtml(latex, true)
            : '<span class="opacity-50 text-sm">Add a TeX equation</span>';
      };

      apply(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'blockEquation') return false;
          apply(updatedNode);
          return true;
        },
      };
    };
  },

  addCommands() {
    return {
      insertBlockEquation:
        (latex = 'E = mc^2') =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              latex,
            },
          }),

      updateBlockEquation:
        (pos, latex) =>
        ({ state, dispatch }) => {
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
        find: BLOCK_EQUATION_INPUT_RE,
        handler: ({ state, range }) => {
          const eqType = state.schema.nodes[this.name];
          if (!eqType) return null;
          state.tr.replaceWith(
            range.from,
            range.to,
            eqType.create({ blockId: createUuidV7(), latex: 'E = mc^2' }),
          );
        },
      }),
    ];
  },
});
