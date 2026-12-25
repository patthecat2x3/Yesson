import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import {
  createAtomDeleteShortcuts,
  createMediaBlockNodeView,
  sanitizeMediaUrl,
} from './image-block.js';

export type VideoProvider = 'upload' | 'embed';

export interface VideoBlockAttributes {
  src: string;
  assetId: string | null;
  caption: string;
  width: number;
  poster: string;
  provider: VideoProvider;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    videoBlock: {
      insertVideoBlock: (attrs?: Partial<VideoBlockAttributes>) => ReturnType;
      updateVideoBlock: (pos: number, attrs: Partial<VideoBlockAttributes>) => ReturnType;
    };
  }
}

/**
 * Video Block (`figure[data-type="video-block"]`, SDD-01 §2.3):
 * Upload or embed URL, native player controls, caption & resize width (%).
 */
export const VideoBlockNode = Node.create({
  name: 'videoBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('data-src') ?? el.querySelector('video')?.getAttribute('src') ?? '',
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
          return Number.isFinite(raw) && raw >= 25 && raw <= 100 ? Math.round(raw) : 100;
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-width': String(attrs['width'] ?? 100),
        }),
      },
      poster: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-poster') ?? '',
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['poster'] ? { 'data-poster': String(attrs['poster']) } : {},
      },
      provider: {
        default: 'upload',
        parseHTML: (el) => (el.getAttribute('data-provider') === 'embed' ? 'embed' : 'upload'),
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-provider': String(attrs['provider'] ?? 'upload'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-type="video-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const src = sanitizeMediaUrl(String(node.attrs['src'] ?? ''));
    const caption = String(node.attrs['caption'] ?? '');
    const width = Number(node.attrs['width'] ?? 100);
    const poster = sanitizeMediaUrl(String(node.attrs['poster'] ?? ''));

    const children: unknown[] = [];
    if (src) {
      children.push([
        'video',
        {
          src,
          controls: 'true',
          preload: 'metadata',
          ...(poster ? { poster } : {}),
          class: 'yesson-video-media',
          style: `width: ${width}%;`,
        },
      ]);
    } else {
      children.push([
        'div',
        { class: 'yesson-media-placeholder' },
        '🎬 Add a video (upload or embed URL)',
      ]);
    }
    if (caption) {
      children.push(['figcaption', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'figure',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'video-block',
        class: 'yesson-video-block',
      }),
      ...children,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('videoBlock', 'figure');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('videoBlock'),

  addCommands() {
    return {
      insertVideoBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              src: sanitizeMediaUrl(attrs.src ?? ''),
              assetId: attrs.assetId ?? null,
              caption: attrs.caption ?? '',
              width: Math.min(100, Math.max(25, Math.round(attrs.width ?? 100))),
              poster: sanitizeMediaUrl(attrs.poster ?? ''),
              provider: attrs.provider ?? 'upload',
            },
          }),

      updateVideoBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.src !== undefined ? { src: sanitizeMediaUrl(attrs.src) } : {}),
            ...(attrs.poster !== undefined ? { poster: sanitizeMediaUrl(attrs.poster) } : {}),
            ...(attrs.width !== undefined
              ? { width: Math.min(100, Math.max(25, Math.round(attrs.width))) }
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
