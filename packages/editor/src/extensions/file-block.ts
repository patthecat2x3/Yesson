import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import {
  createAtomDeleteShortcuts,
  createMediaBlockNodeView,
  sanitizeMediaUrl,
} from './image-block.js';

export interface FileBlockAttributes {
  src: string;
  assetId: string | null;
  filename: string;
  mimeType: string;
  byteSize: number;
  caption: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fileBlock: {
      insertFileBlock: (attrs?: Partial<FileBlockAttributes>) => ReturnType;
      updateFileBlock: (pos: number, attrs: Partial<FileBlockAttributes>) => ReturnType;
    };
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

/**
 * File Attachment Block (`div[data-type="file-block"]`, SDD-01 §2.3):
 * Downloadable attachment card with filename, MIME type, formatted size & caption.
 */
export const FileBlockNode = Node.create({
  name: 'fileBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-src') ?? '',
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
      filename: {
        default: 'Untitled file',
        parseHTML: (el) => el.getAttribute('data-filename') ?? 'Untitled file',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-filename': String(attrs['filename'] ?? 'Untitled file'),
        }),
      },
      mimeType: {
        default: 'application/octet-stream',
        parseHTML: (el) => el.getAttribute('data-mime-type') ?? 'application/octet-stream',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-mime-type': String(attrs['mimeType'] ?? 'application/octet-stream'),
        }),
      },
      byteSize: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-byte-size') ?? 0) || 0,
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-byte-size': String(attrs['byteSize'] ?? 0),
        }),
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
    return [{ tag: 'div[data-type="file-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const src = sanitizeMediaUrl(String(node.attrs['src'] ?? ''));
    const filename = String(node.attrs['filename'] ?? 'Untitled file');
    const byteSize = Number(node.attrs['byteSize'] ?? 0);
    const caption = String(node.attrs['caption'] ?? '');

    const cardChildren: unknown[] = [
      ['span', { class: 'yesson-file-icon', 'aria-hidden': 'true' }, '📎'],
      ['span', { class: 'yesson-file-name' }, filename],
      ['span', { class: 'yesson-file-size' }, formatByteSize(byteSize)],
    ];

    if (src) {
      const downloadUrl = src.includes('?') ? `${src}&download=1` : `${src}?download=1`;
      cardChildren.push([
        'a',
        {
          href: downloadUrl,
          download: filename,
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'yesson-file-download',
        },
        'Download',
      ]);
    }

    const wrapperChildren: unknown[] = [['div', { class: 'yesson-file-card' }, ...cardChildren]];
    if (caption) {
      wrapperChildren.push(['div', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'file-block',
        class: 'yesson-file-block',
      }),
      ...wrapperChildren,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('fileBlock', 'div');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('fileBlock'),

  addCommands() {
    return {
      insertFileBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              src: sanitizeMediaUrl(attrs.src ?? ''),
              assetId: attrs.assetId ?? null,
              filename: attrs.filename ?? 'Untitled file',
              mimeType: attrs.mimeType ?? 'application/octet-stream',
              byteSize: Math.max(0, Math.round(attrs.byteSize ?? 0)),
              caption: attrs.caption ?? '',
            },
          }),

      updateFileBlock:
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
