import { InputRule, mergeAttributes, Node } from '@tiptap/core';

export type ToggleHeadingLevel = 1 | 2 | 3 | 4;

export interface ToggleHeadingAttributes {
  level: ToggleHeadingLevel;
  summary: string;
  open: boolean;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toggleHeading: {
      insertToggleHeading: (attrs?: Partial<ToggleHeadingAttributes>) => ReturnType;
      toggleHeadingOpen: (pos?: number) => ReturnType;
      setToggleHeadingLevel: (level: ToggleHeadingLevel, pos?: number) => ReturnType;
      setToggleHeadingSummary: (summary: string, pos?: number) => ReturnType;
    };
  }
}

const TOGGLE_HEADING_INPUT_RE = /^>(#{1,4})\s$/;

/**
 * Notion-style collapsible Toggle Heading 1–4 block (`details[data-type="toggle-heading"]`).
 * Supports Markdown shortcuts `># `, `>## `, `>### `, `>#### `.
 */
export const ToggleHeadingNode = Node.create({
  name: 'toggleHeading',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      level: {
        default: 1,
        parseHTML: (element) => {
          const raw = Number(element.getAttribute('data-level') ?? '1');
          return raw >= 1 && raw <= 4 ? raw : 1;
        },
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-level': String(attributes['level'] ?? 1),
        }),
      },
      summary: {
        default: 'Toggle heading',
        parseHTML: (element) => element.getAttribute('data-summary') ?? 'Toggle heading',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-summary': String(attributes['summary'] ?? 'Toggle heading'),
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
    return [{ tag: 'details[data-type="toggle-heading"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const level = Number(node.attrs['level'] ?? 1);
    return [
      'details',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle-heading',
        class: `yesson-toggle-heading yesson-toggle-heading-${level}`,
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertToggleHeading:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              level: attrs.level ?? 1,
              summary: attrs.summary ?? `Toggle Heading ${attrs.level ?? 1}`,
              open: attrs.open ?? true,
            },
            content: [{ type: 'paragraph' }],
          }),
      toggleHeadingOpen:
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
      setToggleHeadingLevel:
        (level: ToggleHeadingLevel, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  level,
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
                    level,
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
      setToggleHeadingSummary:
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

  addInputRules() {
    return [
      new InputRule({
        find: TOGGLE_HEADING_INPUT_RE,
        handler: ({ state, range, match }) => {
          const level = Math.min(4, Math.max(1, (match[1] ?? '#').length)) as ToggleHeadingLevel;
          const toggleHeadingType = state.schema.nodes[this.name];
          const paragraphType = state.schema.nodes['paragraph'];
          if (!toggleHeadingType || !paragraphType) {
            return null;
          }
          const $start = state.doc.resolve(range.from);
          if ($start.parent.type.name !== 'paragraph') {
            return null;
          }
          const blockPos = $start.before($start.depth);
          const blockEnd = $start.after($start.depth);
          const remainingContent = $start.parent.content.cut(
            Math.max(0, range.to - $start.start($start.depth)),
          );
          const node = toggleHeadingType.create(
            { level, summary: `Toggle Heading ${level}`, open: true },
            [paragraphType.create(null, remainingContent)],
          );
          state.tr.replaceWith(blockPos, blockEnd, node);
        },
      }),
    ];
  },
});
