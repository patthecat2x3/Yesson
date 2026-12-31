import { type Editor, mergeAttributes, Node } from '@tiptap/core';
import { DOMSerializer, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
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

/**
 * Shared NodeView factory for all 7 Media & Embed atom blocks.
 * Renders a semantic static fallback inside `.yesson-media-static` (for headless DOM tests)
 * alongside `.yesson-media-portal-host` (taken over seamlessly by `MediaBlockPortals` in web),
 * while allowing ProseMirror `NodeSelection` + `Backspace`/`Delete` keyboard deletion.
 */
export function createMediaBlockNodeView(nodeTypeName: string, outerTag: 'figure' | 'div') {
  return ({ node }: { node: ProseMirrorNode }) => {
    const dom = document.createElement(outerTag);
    const fallbackPortalId = `media:${String(node.attrs['blockId'] || createUuidV7())}`;
    dom.setAttribute('data-media-portal-id', fallbackPortalId);
    dom.setAttribute('data-media-kind', nodeTypeName);
    dom.contentEditable = 'false';

    const staticHost = document.createElement('div');
    staticHost.className = 'yesson-media-static';

    const portalHost = document.createElement('div');
    portalHost.className = 'yesson-media-portal-host';

    dom.appendChild(staticHost);
    dom.appendChild(portalHost);

    const syncDom = (n: ProseMirrorNode) => {
      const blockId = n.attrs['blockId'] as string | null | undefined;
      if (blockId) {
        dom.setAttribute('data-block-id', blockId);
        dom.setAttribute('data-media-portal-id', `media:${blockId}`);
      }
      const toDOM = n.type.spec.toDOM;
      if (toDOM) {
        const rendered = DOMSerializer.renderSpec(document, toDOM(n));
        const renderedEl = rendered.dom as HTMLElement;
        // Copy top-level data-* and class attributes onto outer dom for selectors & styling
        dom.className = `${renderedEl.className} yesson-media-nodeview`.trim();
        for (const attr of Array.from(renderedEl.attributes)) {
          if (attr.name.startsWith('data-')) {
            dom.setAttribute(attr.name, attr.value);
          }
        }
        staticHost.innerHTML = '';
        while (renderedEl.firstChild) {
          staticHost.appendChild(renderedEl.firstChild);
        }
        // Prevent Chromium from logging ERR_UNKNOWN_URL_SCHEME on hidden static fallback nodes
        // whose `local-blob://` URI is resolved by MediaBlockPortals inside `.yesson-media-portal-host`.
        for (const el of Array.from(staticHost.querySelectorAll('[src^="local-blob://"]'))) {
          const rawSrc = el.getAttribute('src');
          if (rawSrc) {
            el.setAttribute('data-local-src', rawSrc);
            el.removeAttribute('src');
          }
        }
      }
    };

    syncDom(node);

    return {
      dom,
      update(updatedNode: ProseMirrorNode) {
        if (updatedNode.type.name !== nodeTypeName) return false;
        syncDom(updatedNode);
        return true;
      },
      stopEvent(event: Event) {
        const target = event.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return true;
        }
        if (event instanceof KeyboardEvent) {
          if (
            event.key === 'Backspace' ||
            event.key === 'Delete' ||
            event.key === 'ArrowUp' ||
            event.key === 'ArrowDown'
          ) {
            return false;
          }
        }
        if (
          target &&
          (target.closest('button') ||
            target.closest('a') ||
            target.closest('[data-media-interactive]'))
        ) {
          return true;
        }
        return false;
      },
      ignoreMutation: () => true,
    };
  };
}

/**
 * Shared keyboard deletion helper for atom Media/Embed blocks.
 */
export function createAtomDeleteShortcuts(nodeTypeName: string) {
  return function (this: { editor: Editor }) {
    const deleteSelected = () => {
      const { state, view } = this.editor;
      const { selection } = state;
      if (selection instanceof NodeSelection && selection.node.type.name === nodeTypeName) {
        view.dispatch(state.tr.deleteSelection().scrollIntoView());
        return true;
      }
      return false;
    };
    return {
      Backspace: deleteSelected,
      Delete: deleteSelected,
    };
  };
}

export function sanitizeMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  if (/^local-blob:\/\/[0-9a-f]{64}$/.test(trimmed)) {
    return trimmed;
  }
  if (/^yesson-blob:\/\/localhost\/[0-9a-f]{64}$/.test(trimmed)) {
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
      children.push([
        'div',
        { class: 'yesson-media-placeholder' },
        '🖼️ Add an image (upload or embed URL)',
      ]);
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

  addNodeView() {
    return createMediaBlockNodeView('imageBlock', 'figure');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('imageBlock'),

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
