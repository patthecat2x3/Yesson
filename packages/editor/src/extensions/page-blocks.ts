import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';

export interface ChildPageAttributes {
  pageId: string;
  title: string;
  icon: string;
  blockId?: string | null;
}

export interface LinkToPageAttributes {
  targetPageId: string;
  title: string;
  icon: string;
  targetType: 'page' | 'database';
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    childPage: {
      insertChildPage: (attrs?: Partial<ChildPageAttributes>) => ReturnType;
      updateChildPage: (attrs: Partial<ChildPageAttributes>, pos?: number) => ReturnType;
    };
    linkToPage: {
      insertLinkToPage: (attrs?: Partial<LinkToPageAttributes>) => ReturnType;
      updateLinkToPage: (attrs: Partial<LinkToPageAttributes>, pos?: number) => ReturnType;
    };
  }
}

/**
 * Notion-style Child Page block (`div[data-type="child-page"]`) representing an
 * inline nested sub-page (SDD-01 §2.1).
 */
export const ChildPageNode = Node.create({
  name: 'childPage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      pageId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-page-id') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-page-id': String(attributes['pageId'] ?? ''),
        }),
      },
      title: {
        default: 'Untitled',
        parseHTML: (element) => element.getAttribute('data-title') ?? 'Untitled',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-title': String(attributes['title'] ?? 'Untitled'),
        }),
      },
      icon: {
        default: '📄',
        parseHTML: (element) => element.getAttribute('data-icon') ?? '📄',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-icon': String(attributes['icon'] ?? '📄'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="child-page"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const icon = String(node.attrs['icon'] ?? '📄');
    const title = String(node.attrs['title'] ?? 'Untitled');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'child-page',
        class: 'yesson-child-page',
      }),
      ['span', { class: 'yesson-page-block-icon' }, icon],
      ['span', { class: 'yesson-page-block-title' }, title],
    ];
  },

  addCommands() {
    return {
      insertChildPage:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent([
            {
              type: this.name,
              attrs: {
                pageId: attrs.pageId ?? createUuidV7(),
                title: attrs.title ?? 'Untitled',
                icon: attrs.icon ?? '📄',
              },
            },
            { type: 'paragraph' },
          ]),
      updateChildPage:
        (attrs: Partial<ChildPageAttributes>, targetPos?: number) =>
        ({ state, dispatch }) => {
          const pos = typeof targetPos === 'number' ? targetPos : state.selection.from;
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
          }
          return true;
        },
    };
  },
});

/**
 * Notion-style Link to Page block (`div[data-type="link-to-page"]`) referencing
 * an existing page or database (SDD-01 §2.1).
 */
export const LinkToPageNode = Node.create({
  name: 'linkToPage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      targetPageId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-target-page-id') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-target-page-id': String(attributes['targetPageId'] ?? ''),
        }),
      },
      title: {
        default: 'Linked Page',
        parseHTML: (element) => element.getAttribute('data-title') ?? 'Linked Page',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-title': String(attributes['title'] ?? 'Linked Page'),
        }),
      },
      icon: {
        default: '↗',
        parseHTML: (element) => element.getAttribute('data-icon') ?? '↗',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-icon': String(attributes['icon'] ?? '↗'),
        }),
      },
      targetType: {
        default: 'page',
        parseHTML: (element) =>
          element.getAttribute('data-target-type') === 'database' ? 'database' : 'page',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-target-type': attributes['targetType'] === 'database' ? 'database' : 'page',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="link-to-page"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const icon = String(node.attrs['icon'] ?? '↗');
    const title = String(node.attrs['title'] ?? 'Linked Page');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'link-to-page',
        class: 'yesson-link-to-page',
      }),
      ['span', { class: 'yesson-page-block-icon' }, icon],
      ['span', { class: 'yesson-page-block-title' }, title],
      ['span', { class: 'yesson-page-block-badge' }, '↗'],
    ];
  },

  addCommands() {
    return {
      insertLinkToPage:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent([
            {
              type: this.name,
              attrs: {
                targetPageId: attrs.targetPageId ?? createUuidV7(),
                title: attrs.title ?? 'Linked Page',
                icon: attrs.icon ?? '📄',
                targetType: attrs.targetType ?? 'page',
              },
            },
            { type: 'paragraph' },
          ]),
      updateLinkToPage:
        (attrs: Partial<LinkToPageAttributes>, targetPos?: number) =>
        ({ state, dispatch }) => {
          const pos = typeof targetPos === 'number' ? targetPos : state.selection.from;
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
          }
          return true;
        },
    };
  },
});
