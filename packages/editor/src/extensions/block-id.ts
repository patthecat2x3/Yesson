import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { createUuidV7, isUuidV7 } from '@yesson/contracts';

export const BLOCK_ID_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'callout',
  'toggle',
] as const;

export const blockIdPluginKey = new PluginKey('yessonBlockId');

export interface BlockIdOptions {
  types: readonly string[];
  /**
   * When true, skips full-document traversal on pure inline text edits inside a
   * single block (where block boundaries did not change). Crucial for keeping
   * keystroke latency < 16 ms on 5,000-block documents.
   */
  fastPathInlineEdits: boolean;
}

/**
 * Assigns and preserves a stable RFC 9562 UUIDv7 `blockId` attribute on every
 * structural block node. Guarantees uniqueness when blocks are split or pasted.
 */
export const BlockIdExtension = Extension.create<BlockIdOptions>({
  name: 'blockId',

  addOptions() {
    return {
      types: BLOCK_ID_TYPES,
      fastPathInlineEdits: true,
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: [...this.options.types],
        attributes: {
          blockId: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-id'),
            renderHTML: (attributes: Record<string, unknown>) => {
              const id = attributes['blockId'];
              if (typeof id !== 'string' || id.length === 0) {
                return {};
              }
              return { 'data-block-id': id };
            },
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    const typeSet = new Set(this.options.types);
    const fastPath = this.options.fastPathInlineEdits;

    return [
      new Plugin({
        key: blockIdPluginKey,
        appendTransaction(transactions, oldState, newState) {
          const docChanged = transactions.some((tr) => tr.docChanged);
          if (!docChanged) {
            return null;
          }

          // Fast path: if top-level child count and document node structure are
          // unchanged (pure inline text insert/delete within an existing block),
          // we do not need an O(N) scan across all 5,000 blocks on every keystroke.
          if (
            fastPath &&
            oldState.doc.childCount === newState.doc.childCount &&
            transactions.every((tr) =>
              tr.steps.every((step) => {
                const json = step.toJSON() as {
                  stepType?: string;
                  slice?: { openStart?: number; openEnd?: number; content?: Array<{ type?: string }> };
                };
                if (json.stepType !== 'replace') {
                  return false;
                }
                const slice = json.slice;
                if (!slice) {
                  // Pure deletion: safe only if within a single textblock
                  const mappedFrom = (step as unknown as { from?: number }).from;
                  const mappedTo = (step as unknown as { to?: number }).to;
                  if (typeof mappedFrom === 'number' && typeof mappedTo === 'number') {
                    const $from = oldState.doc.resolve(mappedFrom);
                    const $to = oldState.doc.resolve(mappedTo);
                    return $from.sameParent($to) && $from.parent.isTextblock;
                  }
                  return false;
                }
                const isTextOnly =
                  (slice.openStart ?? 0) === 0 &&
                  (slice.openEnd ?? 0) === 0 &&
                  (slice.content ?? []).every((n) => n.type === 'text');
                return isTextOnly;
              }),
            )
          ) {
            return null;
          }

          const seen = new Set<string>();
          let tr = newState.tr;
          let modified = false;

          newState.doc.descendants((node, pos) => {
            if (!typeSet.has(node.type.name)) {
              return true;
            }
            const currentId = node.attrs['blockId'] as string | null | undefined;
            if (!currentId || !isUuidV7(currentId) || seen.has(currentId)) {
              const nextId = createUuidV7();
              seen.add(nextId);
              tr = tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                blockId: nextId,
              });
              modified = true;
            } else {
              seen.add(currentId);
            }
            return true;
          });

          if (!modified) {
            return null;
          }
          tr.setMeta('addToHistory', false);
          return tr;
        },
      }),
    ];
  },
});
