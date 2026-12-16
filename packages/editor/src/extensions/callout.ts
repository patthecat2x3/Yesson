import { mergeAttributes, Node } from '@tiptap/core';

export interface CalloutAttributes {
  icon: string;
  color: string;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (attrs?: Partial<CalloutAttributes>) => ReturnType;
    };
  }
}

/**
 * Custom Notion-style Callout block node (`data-type="callout"`).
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
    };
  },
});
