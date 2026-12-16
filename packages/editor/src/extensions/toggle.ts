import { mergeAttributes, Node } from '@tiptap/core';

export interface ToggleAttributes {
  summary: string;
  open: boolean;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toggle: {
      insertToggle: (attrs?: Partial<ToggleAttributes>) => ReturnType;
      toggleBlockOpen: (pos?: number) => ReturnType;
      setToggleSummary: (summary: string, pos?: number) => ReturnType;
    };
  }
}

/**
 * Custom Notion-style collapsible Toggle block node (`details[data-type="toggle"]`)
 * with collapsible child blocks (SDD-01 §2.1).
 */
export const ToggleNode = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: 'Toggle',
        parseHTML: (element) => element.getAttribute('data-summary') ?? 'Toggle',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-summary': String(attributes['summary'] ?? 'Toggle'),
        }),
      },
      open: {
        default: true,
        parseHTML: (element) => element.hasAttribute('open'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes['open'] ? { open: 'true' } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'details[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'details',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle',
        class: 'yesson-toggle',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertToggle:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              summary: attrs.summary ?? 'Toggle',
              open: attrs.open ?? true,
            },
            content: [{ type: 'paragraph' }],
          }),
      toggleBlockOpen:
        (targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  open: !node.attrs['open'],
                }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    open: !node.attrs['open'],
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
      setToggleSummary:
        (summary: string, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  summary,
                }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    summary,
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
    };
  },
});
