import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import {
  createAtomDeleteShortcuts,
  createMediaBlockNodeView,
  sanitizeMediaUrl,
} from './image-block.js';

export type AudioProvider = 'upload' | 'embed';

export interface AudioBlockAttributes {
  src: string;
  assetId: string | null;
  title: string;
  caption: string;
  provider: AudioProvider;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    audioBlock: {
      insertAudioBlock: (attrs?: Partial<AudioBlockAttributes>) => ReturnType;
      updateAudioBlock: (pos: number, attrs: Partial<AudioBlockAttributes>) => ReturnType;
    };
  }
}

/**
 * Audio Block (`figure[data-type="audio-block"]`, SDD-01 §2.3):
 * Upload or embed URL, native player controls & caption.
 */
export const AudioBlockNode = Node.create({
  name: 'audioBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) =>
          el.getAttribute('data-src') ?? el.querySelector('audio')?.getAttribute('src') ?? '',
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
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-title') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-title': String(attrs['title'] ?? ''),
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
    return [{ tag: 'figure[data-type="audio-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const src = sanitizeMediaUrl(String(node.attrs['src'] ?? ''));
    const title = String(node.attrs['title'] ?? '');
    const caption = String(node.attrs['caption'] ?? '');

    const children: unknown[] = [];
    if (src) {
      if (title) {
        children.push(['div', { class: 'yesson-audio-title' }, `🎵 ${title}`]);
      }
      children.push([
        'audio',
        {
          src,
          controls: 'true',
          preload: 'metadata',
          class: 'yesson-audio-media',
        },
      ]);
    } else {
      children.push([
        'div',
        { class: 'yesson-media-placeholder' },
        '🎵 Add audio (upload or embed URL)',
      ]);
    }
    if (caption) {
      children.push(['figcaption', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'figure',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'audio-block',
        class: 'yesson-audio-block',
      }),
      ...children,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('audioBlock', 'figure');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('audioBlock'),

  addCommands() {
    return {
      insertAudioBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              src: sanitizeMediaUrl(attrs.src ?? ''),
              assetId: attrs.assetId ?? null,
              title: attrs.title ?? '',
              caption: attrs.caption ?? '',
              provider: attrs.provider ?? 'upload',
            },
          }),

      updateAudioBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.src !== undefined ? { src: sanitizeMediaUrl(attrs.src) } : {}),
          };
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
