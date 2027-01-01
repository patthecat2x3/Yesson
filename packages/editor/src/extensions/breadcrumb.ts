import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import { editorText } from './localization.js';

export interface BreadcrumbSegment {
  id: string;
  title: string;
  icon?: string;
}

export interface BreadcrumbExtensionOptions {
  getAncestors?: () => readonly BreadcrumbSegment[];
  onNavigate?: ((pageId: string) => void) | undefined;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    breadcrumb: {
      insertBreadcrumb: () => ReturnType;
    };
  }
}

/**
 * Live ancestor Breadcrumb block (`nav[data-type="breadcrumb"]`, SDD-01 §2.4).
 */
export const BreadcrumbNode = Node.create<BreadcrumbExtensionOptions>({
  name: 'breadcrumb',
  group: 'block',
  atom: true,
  selectable: true,

  addOptions() {
    return {
      getAncestors: () => [
        { id: 'workspace', title: 'Workspace', icon: '🏠' },
        { id: 'current', title: 'Untitled Page', icon: '📄' },
      ],
      onNavigate: undefined,
    };
  },

  parseHTML() {
    return [{ tag: 'nav[data-type="breadcrumb"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'nav',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'breadcrumb',
        'aria-label': 'Breadcrumb',
        class: 'yesson-breadcrumb',
      }),
      'Workspace / Page',
    ];
  },

  addNodeView() {
    const getAncestors = this.options.getAncestors;
    const onNavigate = this.options.onNavigate;

    return ({ editor, node }) => {
      const dom = document.createElement('nav');
      dom.setAttribute('data-type', 'breadcrumb');
      dom.setAttribute('aria-label', editorText('Breadcrumb'));
      dom.className = 'yesson-breadcrumb';

      const render = (currentNode?: typeof node) => {
        const target = currentNode ?? node;
        const blockId = target.attrs['blockId'] as string | null | undefined;
        if (blockId) dom.setAttribute('data-block-id', blockId);

        const segments = getAncestors?.() ?? [];
        dom.innerHTML = '';

        segments.forEach((seg, idx) => {
          if (idx > 0) {
            const sep = document.createElement('span');
            sep.className = 'yesson-breadcrumb-sep';
            sep.textContent = '/';
            dom.appendChild(sep);
          }

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'yesson-breadcrumb-item';
          btn.setAttribute('data-breadcrumb-id', seg.id);
          btn.textContent = seg.icon ? `${seg.icon} ${seg.title}` : seg.title;
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            onNavigate?.(seg.id);
          });
          dom.appendChild(btn);
        });
      };

      const onTx = () => render();
      editor.on('transaction', onTx);
      render(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'breadcrumb') return false;
          render(updatedNode);
          return true;
        },
        destroy() {
          editor.off('transaction', onTx);
        },
      };
    };
  },

  addCommands() {
    return {
      insertBreadcrumb:
        () =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { blockId: createUuidV7() },
          }),
    };
  },
});
