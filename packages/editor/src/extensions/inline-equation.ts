import { InputRule, mergeAttributes, Node } from '@tiptap/core';
import katex from 'katex';

export interface InlineEquationAttributes {
  latex: string;
}

export const MAX_EQUATION_LATEX_LENGTH = 4096;

export function escapeLatexFallbackHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderLatexToHtml(latex: string, displayMode: boolean): string {
  const bounded = (latex || 'E = mc^2').slice(0, MAX_EQUATION_LATEX_LENGTH);
  try {
    return katex.renderToString(bounded, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      maxExpand: 1000,
      maxSize: 100,
      output: 'htmlAndMathml',
    });
  } catch {
    return `<span class="yesson-equation-fallback">${escapeLatexFallbackHtml(bounded)}</span>`;
  }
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
 * Notion-style Inline Equation (`span[data-type="inline-equation"]`) rendered with KaTeX.
 * Supports `$math$` Markdown input rule and click-to-edit live preview popover (SDD-01 §2.2, §2.4).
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

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.setAttribute('data-type', 'inline-equation');
      dom.className = 'yesson-inline-equation';

      const apply = (currentNode: typeof node) => {
        const latex = String(currentNode.attrs['latex'] ?? '');
        dom.setAttribute('data-latex', latex);
        dom.title = `Inline equation: ${latex}`;
        dom.innerHTML = renderLatexToHtml(latex, false);
      };

      apply(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'inlineEquation') return false;
          apply(updatedNode);
          return true;
        },
      };
    };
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
