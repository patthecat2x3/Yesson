import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';
import { getToggleSummaryText } from './toggle.js';
import { editorText } from './localization.js';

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
      const text = getToggleSummaryText(node).trim();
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
 * Clean borderless indented heading links; caches heading signature so non-heading edits
 * perform zero DOM mutations (P-M07-03).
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
      dom.setAttribute('aria-label', editorText('Table of contents'));
      dom.className = 'yesson-toc';

      let currentNode = node;
      let lastSignature: string | null = null;

      const syncAttrs = (targetNode: ProseMirrorNode) => {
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
      };

      const renderToc = (updatedNode?: ProseMirrorNode) => {
        if (updatedNode) {
          currentNode = updatedNode;
        }
        syncAttrs(currentNode);

        const headings = extractDocumentHeadings(editor.state.doc);
        const signature = headings.map((h) => `${h.blockId}|${h.level}|${h.text}`).join('\n');

        if (signature === lastSignature) {
          return;
        }
        lastSignature = signature;

        dom.innerHTML = '';

        if (headings.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'yesson-toc-empty';
          empty.textContent = editorText('Add headings to create a table of contents.');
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
            // Look up live heading position at click time so edits don't stale pos
            const liveHeadings = extractDocumentHeadings(editor.state.doc);
            const liveMatch =
              liveHeadings.find((item) => h.blockId && item.blockId === h.blockId) ?? h;
            const targetEl = liveMatch.blockId
              ? editor.view.dom.querySelector(`[data-block-id="${liveMatch.blockId}"]`)
              : null;
            if (targetEl && typeof targetEl.scrollIntoView === 'function') {
              targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            editor.commands.setTextSelection(
              Math.min(liveMatch.pos + 1, editor.state.doc.content.size),
            );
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
        ignoreMutation() {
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
