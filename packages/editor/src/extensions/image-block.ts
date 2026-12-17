import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';

export type MediaAlignment = 'left' | 'center' | 'right';

export interface ImageBlockAttributes {
  src: string;
  assetId: string | null;
  alt: string;
  caption: string;
  width: number;
  alignment: MediaAlignment;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    imageBlock: {
      insertImageBlock: (attrs?: Partial<ImageBlockAttributes>) => ReturnType;
      updateImageBlock: (pos: number, attrs: Partial<ImageBlockAttributes>) => ReturnType;
    };
  }
}

export function sanitizeMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Image Block (`figure[data-type="image-block"]`, SDD-01 §2.3):
 * Upload / embed URL, drag-resize width (%), left/center/right alignment,
 * caption, lightbox zoom, replace & download.
 */
export const ImageBlockNode = Node.create({
  name: 'imageBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('data-src') ?? el.querySelector('img')?.getAttribute('src') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-src': String(attrs['src'] ?? ''),
        }),
      },
      assetId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-asset-id'),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['assetId'] ? { 'data-asset-id': String(attrs['assetId']) } : {},
      },
      alt: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('data-alt') ?? el.querySelector('img')?.getAttribute('alt') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-alt': String(attrs['alt'] ?? ''),
        }),
      },
      caption: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('data-caption') ?? el.querySelector('figcaption')?.textContent ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-caption': String(attrs['caption'] ?? ''),
        }),
      },
      width: {
        default: 100,
        parseHTML: (el) => {
          const raw = Number(el.getAttribute('data-width'));
          return Number.isFinite(raw) && raw >= 15 && raw <= 100 ? Math.round(raw) : 100;
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-width': String(attrs['width'] ?? 100),
        }),
      },
      alignment: {
        default: 'center',
        parseHTML: (el) => {
          const align = el.getAttribute('data-alignment');
          return align === 'left' || align === 'right' || align === 'center' ? align : 'center';
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-alignment': String(attrs['alignment'] ?? 'center'),
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'figure[data-type="image-block"]' },
      {
        tag: 'img[src]',
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const src = sanitizeMediaUrl(el.getAttribute('src') ?? '');
          if (!src) return false;
          return {
            src,
            alt: el.getAttribute('alt') ?? '',
            caption: el.getAttribute('title') ?? '',
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes, node }) {
    const src = sanitizeMediaUrl(String(node.attrs['src'] ?? ''));
    const alt = String(node.attrs['alt'] ?? '');
    const caption = String(node.attrs['caption'] ?? '');
    const width = Number(node.attrs['width'] ?? 100);
    const alignment = String(node.attrs['alignment'] ?? 'center');

    const children: unknown[] = [];
    if (src) {
      children.push([
        'img',
        {
          src,
          alt,
          class: 'yesson-image-media',
          style: `width: ${width}%;`,
        },
      ]);
    } else {
      children.push(['div', { class: 'yesson-media-placeholder' }, '🖼️ Add an image (upload or embed URL)']);
    }
    if (caption) {
      children.push(['figcaption', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'figure',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'image-block',
        'data-alignment': alignment,
        class: `yesson-image-block yesson-media-align-${alignment}`,
      }),
      ...children,
    ];
  },

  addCommands() {
    return {
      insertImageBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              src: sanitizeMediaUrl(attrs.src ?? ''),
              assetId: attrs.assetId ?? null,
              alt: attrs.alt ?? '',
              caption: attrs.caption ?? '',
              width: Math.min(100, Math.max(15, Math.round(attrs.width ?? 100))),
              alignment: attrs.alignment ?? 'center',
            },
          }),

      updateImageBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.src !== undefined ? { src: sanitizeMediaUrl(attrs.src) } : {}),
            ...(attrs.width !== undefined
              ? { width: Math.min(100, Math.max(15, Math.round(attrs.width))) }
              : {}),
          };
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
