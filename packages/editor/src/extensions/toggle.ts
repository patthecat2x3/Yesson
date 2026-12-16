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
    };
  }
}

/**
 * Custom Notion-style collapsible Toggle block node (`data-type="toggle"`).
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
    };
  },
});
