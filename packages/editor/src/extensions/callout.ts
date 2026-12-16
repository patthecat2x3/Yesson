import { mergeAttributes, Node } from '@tiptap/core';
import type { NotionColorHue } from './notion-color.js';

export interface CalloutAttributes {
  icon: string;
  color: string;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (attrs?: Partial<CalloutAttributes>) => ReturnType;
      setCalloutIcon: (icon: string, pos?: number) => ReturnType;
      setCalloutColor: (color: NotionColorHue, pos?: number) => ReturnType;
    };
  }
}

/**
 * Custom Notion-style Callout block node (`div[data-type="callout"]`) with
 * selectable emoji/icon, color tint, and nested child blocks (SDD-01 §2.1).
 */
export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      icon: {
        default: '💡',
        parseHTML: (element) => element.getAttribute('data-icon') ?? '💡',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-icon': String(attributes['icon'] ?? '💡'),
        }),
      },
      color: {
        default: 'default',
        parseHTML: (element) => element.getAttribute('data-color') ?? 'default',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-color': String(attributes['color'] ?? 'default'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'callout',
        class: 'yesson-callout',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertCallout:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              icon: attrs.icon ?? '💡',
              color: attrs.color ?? 'default',
            },
            content: [{ type: 'paragraph' }],
          }),
      setCalloutIcon:
        (icon: string, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(state.tr.setNodeMarkup(targetPos, undefined, { ...node.attrs, icon }));
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, icon }));
              }
              return true;
            }
          }
          return false;
        },
      setCalloutColor:
        (color: NotionColorHue, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(state.tr.setNodeMarkup(targetPos, undefined, { ...node.attrs, color }));
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, color }));
              }
              return true;
            }
          }
          return false;
        },
    };
  },
});
