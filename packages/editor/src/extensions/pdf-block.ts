import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import {
  createAtomDeleteShortcuts,
  createMediaBlockNodeView,
  sanitizeMediaUrl,
} from './image-block.js';

export interface PdfBlockAttributes {
  src: string;
  assetId: string | null;
  filename: string;
  height: number;
  caption: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pdfBlock: {
      insertPdfBlock: (attrs?: Partial<PdfBlockAttributes>) => ReturnType;
      updatePdfBlock: (pos: number, attrs: Partial<PdfBlockAttributes>) => ReturnType;
    };
  }
}

/**
 * PDF Viewer Block (`div[data-type="pdf-block"]`, SDD-01 §2.3):
 * Inline scrollable PDF preview + "Open original" action link.
 */
export const PdfBlockNode = Node.create({
  name: 'pdfBlock',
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
        default: 'Document.pdf',
        parseHTML: (el) => el.getAttribute('data-filename') ?? 'Document.pdf',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-filename': String(attrs['filename'] ?? 'Document.pdf'),
        }),
      },
      height: {
        default: 560,
        parseHTML: (el) => {
          const raw = Number(el.getAttribute('data-height'));
          return Number.isFinite(raw) && raw >= 240 && raw <= 1400 ? Math.round(raw) : 560;
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-height': String(attrs['height'] ?? 560),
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
    return [{ tag: 'div[data-type="pdf-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const src = sanitizeMediaUrl(String(node.attrs['src'] ?? ''));
    const filename = String(node.attrs['filename'] ?? 'Document.pdf');
    const height = Number(node.attrs['height'] ?? 560);
    const caption = String(node.attrs['caption'] ?? '');

    const children: unknown[] = [];
    if (src) {
      children.push([
        'div',
        { class: 'yesson-pdf-header' },
        ['span', { class: 'yesson-pdf-title' }, `📄 ${filename}`],
        [
          'a',
          {
            href: src,
            target: '_blank',
            rel: 'noopener noreferrer',
            class: 'yesson-pdf-open-link',
          },
          'Open original ↗',
        ],
      ]);
      children.push([
        'div',
        { class: 'yesson-pdf-viewport', style: `height: ${height}px;` },
        [
          'iframe',
          {
            src: `${src}#toolbar=1&navpanes=0`,
            title: filename,
            class: 'yesson-pdf-iframe',
            loading: 'lazy',
          },
        ],
      ]);
    } else {
      children.push(['div', { class: 'yesson-media-placeholder' }, '📄 Embed or upload a PDF']);
    }

    if (caption) {
      children.push(['div', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'pdf-block',
        class: 'yesson-pdf-block',
      }),
      ...children,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('pdfBlock', 'div');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('pdfBlock'),

  addCommands() {
    return {
      insertPdfBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              src: sanitizeMediaUrl(attrs.src ?? ''),
              assetId: attrs.assetId ?? null,
              filename: attrs.filename ?? 'Document.pdf',
              height: Math.min(1400, Math.max(240, Math.round(attrs.height ?? 560))),
              caption: attrs.caption ?? '',
            },
          }),

      updatePdfBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.src !== undefined ? { src: sanitizeMediaUrl(attrs.src) } : {}),
            ...(attrs.height !== undefined
              ? { height: Math.min(1400, Math.max(240, Math.round(attrs.height))) }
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
