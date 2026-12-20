import { InputRule, mergeAttributes, Node } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { createToggleLikeNodeView } from './toggle.js';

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
 * Notion-style collapsible Toggle Heading 1–4 block (`details[data-type="toggle-heading"]`)
 * with inline rich-text `toggleSummary` header and rotating 120ms SVG caret.
 * Supports Markdown shortcuts `># `, `>## `, `>### `, `>#### `.
 */
export const ToggleHeadingNode = Node.create({
  name: 'toggleHeading',
  group: 'block',
  content: 'toggleSummary? block*',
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
        parseHTML: (element) => {
          const dataOpen = element.getAttribute('data-open');
          if (dataOpen === 'false') return false;
          if (dataOpen === 'true') return true;
          return element.hasAttribute('open');
        },
        renderHTML: (attributes: Record<string, unknown>) => ({
          open: 'true',
          'data-open': attributes['open'] === false ? 'false' : 'true',
        }),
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

  addNodeView() {
    return createToggleLikeNodeView('toggleHeading');
  },

  addCommands() {
    return {
      insertToggleHeading:
        (attrs = {}) =>
        ({ commands }) => {
          const level = attrs.level ?? 1;
          const summaryText = attrs.summary ?? '';
          return commands.insertContent({
            type: this.name,
            attrs: {
              level,
              summary: summaryText || `Toggle Heading ${level}`,
              open: attrs.open ?? true,
            },
            content: [
              {
                type: 'toggleSummary',
                content: summaryText ? [{ type: 'text', text: summaryText }] : [],
              },
            ],
          });
        },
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
          let resolvedPos: number | null = null;
          let targetNode: ProseMirrorNode | null = null;
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (node && node.type.name === this.name) {
              resolvedPos = targetPos;
              targetNode = node;
            }
          } else {
            const { $from } = state.selection;
            for (let d = $from.depth; d >= 1; d -= 1) {
              const node = $from.node(d);
              if (node.type.name === this.name) {
                resolvedPos = $from.before(d);
                targetNode = node;
                break;
              }
            }
          }
          if (resolvedPos === null || !targetNode) return false;
          if (dispatch) {
            const tr = state.tr;
            const summaryType = state.schema.nodes['toggleSummary'];
            if (summaryType && targetNode.firstChild?.type.name === 'toggleSummary') {
              const summaryStart = resolvedPos + 1;
              const summaryEnd = summaryStart + targetNode.firstChild.nodeSize;
              const nextSummaryNode = summaryType.create(
                null,
                summary.length > 0 ? state.schema.text(summary) : Fragment.empty,
              );
              tr.replaceWith(summaryStart, summaryEnd, nextSummaryNode);
            }
            tr.setNodeMarkup(resolvedPos, undefined, {
              ...targetNode.attrs,
              summary,
            });
            dispatch(tr);
          }
          return true;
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
          const summaryType = state.schema.nodes['toggleSummary'];
          if (!toggleHeadingType || !summaryType) {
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
          const summaryText = remainingContent.textBetween(0, remainingContent.size, '');
          const node = toggleHeadingType.create(
            {
              blockId: $start.parent.attrs['blockId'] ?? createUuidV7(),
              level,
              summary: summaryText || `Toggle Heading ${level}`,
              open: true,
            },
            [summaryType.create(null, remainingContent)],
          );
          state.tr.replaceWith(blockPos, blockEnd, node);
          state.tr.setSelection(TextSelection.create(state.tr.doc, blockPos + 2));
        },
      }),
    ];
  },
});
