import { mergeAttributes, Node } from '@tiptap/core';

/**
 * Wraps a parent block together with its indented child blocks (SDD-01 §2/§3, BUG-008).
 * Only created when a non-container block receives indented children, keeping
 * unindented top-level blocks flat and preserving exact block types & UUIDv7 IDs.
 */
export const NestedBlockNode = Node.create({
  name: 'nestedBlock',
  group: 'block',
  content: 'block nestedChildren',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="nested-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'nested-block',
        class: 'yesson-nested-block',
      }),
      0,
    ];
  },
});

/**
 * Holds the indented child blocks belonging to the preceding parent block inside
 * a `nestedBlock` wrapper. Supports arbitrary recursive nesting depths.
 */
export const NestedChildrenNode = Node.create({
  name: 'nestedChildren',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="nested-children"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'nested-children',
        class: 'yesson-nested-children',
      }),
      0,
    ];
  },
});
