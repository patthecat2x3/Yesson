import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import {
  createAtomDeleteShortcuts,
  createMediaBlockNodeView,
  sanitizeMediaUrl,
} from './image-block.js';

export interface BookmarkBlockAttributes {
  url: string;
  title: string;
  description: string;
  siteName: string;
  faviconUrl: string;
  imageUrl: string;
  caption: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bookmarkBlock: {
      insertBookmarkBlock: (attrs?: Partial<BookmarkBlockAttributes>) => ReturnType;
      updateBookmarkBlock: (pos: number, attrs: Partial<BookmarkBlockAttributes>) => ReturnType;
    };
  }
}

/**
 * Web Bookmark Block (`div[data-type="bookmark-block"]`, SDD-01 §2.3):
 * Rich link preview card displaying title, description, favicon, domain & OG image.
 */
export const BookmarkBlockNode = Node.create({
  name: 'bookmarkBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      url: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-url') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-url': String(attrs['url'] ?? ''),
        }),
      },
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-title') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-title': String(attrs['title'] ?? ''),
        }),
      },
      description: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-description') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-description': String(attrs['description'] ?? ''),
        }),
      },
      siteName: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-site-name') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-site-name': String(attrs['siteName'] ?? ''),
        }),
      },
      faviconUrl: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-favicon-url') ?? '',
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['faviconUrl'] ? { 'data-favicon-url': String(attrs['faviconUrl']) } : {},
      },
      imageUrl: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-image-url') ?? '',
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['imageUrl'] ? { 'data-image-url': String(attrs['imageUrl']) } : {},
      },
      caption: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-caption') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-caption': String(attrs['caption'] ?? ''),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="bookmark-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const url = sanitizeMediaUrl(String(node.attrs['url'] ?? ''));
    const title = String(node.attrs['title'] ?? '') || url || 'Web Bookmark';
    const description = String(node.attrs['description'] ?? '');
    const siteName = String(node.attrs['siteName'] ?? '');
    const faviconUrl = sanitizeMediaUrl(String(node.attrs['faviconUrl'] ?? ''));
    const imageUrl = sanitizeMediaUrl(String(node.attrs['imageUrl'] ?? ''));
    const caption = String(node.attrs['caption'] ?? '');

    const children: unknown[] = [];

    if (url) {
      const metaChildren: unknown[] = [
        ['div', { class: 'yesson-bookmark-title' }, title],
      ];
      if (description) {
        metaChildren.push(['div', { class: 'yesson-bookmark-description' }, description]);
      }

      const footerChildren: unknown[] = [];
      if (faviconUrl) {
        footerChildren.push([
          'img',
          { src: faviconUrl, alt: '', class: 'yesson-bookmark-favicon' },
        ]);
      }
      footerChildren.push([
        'span',
        { class: 'yesson-bookmark-url' },
        siteName || url,
      ]);
      metaChildren.push(['div', { class: 'yesson-bookmark-footer' }, ...footerChildren]);

      const cardChildren: unknown[] = [['div', { class: 'yesson-bookmark-body' }, ...metaChildren]];
      if (imageUrl) {
        cardChildren.push([
          'div',
          { class: 'yesson-bookmark-cover' },
          ['img', { src: imageUrl, alt: title, loading: 'lazy' }],
        ]);
      }

      children.push([
        'a',
        {
          href: url,
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
          class: 'yesson-bookmark-card',
        },
        ...cardChildren,
      ]);
    } else {
      children.push(['div', { class: 'yesson-media-placeholder' }, '🔖 Create a web bookmark (paste URL)']);
    }

    if (caption) {
      children.push(['div', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'bookmark-block',
        class: 'yesson-bookmark-block',
      }),
      ...children,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('bookmarkBlock', 'div');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('bookmarkBlock'),

  addCommands() {
    return {
      insertBookmarkBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              url: sanitizeMediaUrl(attrs.url ?? ''),
              title: attrs.title ?? '',
              description: attrs.description ?? '',
              siteName: attrs.siteName ?? '',
              faviconUrl: sanitizeMediaUrl(attrs.faviconUrl ?? ''),
              imageUrl: sanitizeMediaUrl(attrs.imageUrl ?? ''),
              caption: attrs.caption ?? '',
            },
          }),

      updateBookmarkBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.url !== undefined ? { url: sanitizeMediaUrl(attrs.url) } : {}),
            ...(attrs.faviconUrl !== undefined
              ? { faviconUrl: sanitizeMediaUrl(attrs.faviconUrl) }
              : {}),
            ...(attrs.imageUrl !== undefined ? { imageUrl: sanitizeMediaUrl(attrs.imageUrl) } : {}),
          };
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
