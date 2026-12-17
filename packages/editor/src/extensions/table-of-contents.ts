import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';

export interface TocHeadingEntry {
  blockId: string;
  level: number;
  text: string;
  pos: number;
}

/**
 * Extracts all H1–H4 and Toggle Heading 1–4 entries from a ProseMirror document in reading order.
 */
export function extractDocumentHeadings(doc: ProseMirrorNode): TocHeadingEntry[] {
  const entries: TocHeadingEntry[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const level = Number(node.attrs['level'] ?? 1);
      const text = node.textContent.trim();
      const blockId = String(node.attrs['blockId'] ?? '');
      if (text.length > 0) {
        entries.push({ blockId, level, text, pos });
      }
      return false;
    }
    if (node.type.name === 'toggleHeading') {
      const level = Number(node.attrs['level'] ?? 1);
      const text = String(node.attrs['summary'] ?? '').trim();
      const blockId = String(node.attrs['blockId'] ?? '');
      if (text.length > 0) {
        entries.push({ blockId, level, text, pos });
      }
      return true;
    }
    return true;
  });
  return entries;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tableOfContents: {
      insertTableOfContents: () => ReturnType;
    };
  }
}

/**
 * Auto-generated live Table of Contents block (`nav[data-type="table-of-contents"]`, SDD-01 §2.4).
 * Renders an indented outline of page headings (H1–H4) with smooth scroll jump.
 */
export const TableOfContentsNode = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'nav[data-type="table-of-contents"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'nav',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'table-of-contents',
        'aria-label': 'Table of contents',
        class: 'yesson-toc',
      }),
      'Table of contents',
    ];
  },

  addNodeView() {
    return ({ editor, node }) => {
      const dom = document.createElement('nav');
      dom.setAttribute('data-type', 'table-of-contents');
      dom.setAttribute('aria-label', 'Table of contents');
      dom.className = 'yesson-toc';

      const renderToc = (currentNode?: ProseMirrorNode) => {
        const targetNode = currentNode ?? node;
        const blockId = targetNode.attrs['blockId'] as string | null | undefined;
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
        }
        const textColor = targetNode.attrs['blockTextColor'] as string | null | undefined;
        const bgColor = targetNode.attrs['blockBackgroundColor'] as string | null | undefined;
        if (textColor) dom.setAttribute('data-block-text-color', textColor);
        else dom.removeAttribute('data-block-text-color');
        if (bgColor) dom.setAttribute('data-block-bg-color', bgColor);
        else dom.removeAttribute('data-block-bg-color');

        const headings = extractDocumentHeadings(editor.state.doc);
        dom.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'yesson-toc-title';
        header.textContent = 'Table of contents';
        dom.appendChild(header);

        if (headings.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'yesson-toc-empty';
          empty.textContent = 'Add headings to create a table of contents.';
          dom.appendChild(empty);
          return;
        }

        const list = document.createElement('ul');
        list.className = 'yesson-toc-list';

        for (const h of headings) {
          const li = document.createElement('li');
          li.className = 'yesson-toc-item';
          li.style.paddingLeft = `${Math.max(0, h.level - 1) * 16}px`;

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'yesson-toc-link';
          btn.setAttribute('data-toc-target', h.blockId);
          btn.setAttribute('data-heading-level', String(h.level));
          btn.textContent = h.text;
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            const targetEl = h.blockId
              ? editor.view.dom.querySelector(`[data-block-id="${h.blockId}"]`)
              : null;
            if (targetEl && typeof targetEl.scrollIntoView === 'function') {
              targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            editor.commands.setTextSelection(Math.min(h.pos + 1, editor.state.doc.content.size));
          });

          li.appendChild(btn);
          list.appendChild(li);
        }

        dom.appendChild(list);
      };

      const onUpdate = () => renderToc();
      editor.on('update', onUpdate);
      renderToc(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'tableOfContents') return false;
          renderToc(updatedNode);
          return true;
        },
        destroy() {
          editor.off('update', onUpdate);
        },
      };
    };
  },

  addCommands() {
    return {
      insertTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { blockId: createUuidV7() },
          }),
    };
  },
});
