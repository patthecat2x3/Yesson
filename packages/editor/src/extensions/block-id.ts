import { Extension } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { createUuidV7, isUuidV7 } from '@yesson/contracts';

export const BLOCK_ID_TYPES = [
  'paragraph',
  'heading',
  'toggleHeading',
  'taskList',
  'taskItem',
  'bulletList',
  'orderedList',
  'listItem',
  'toggle',
  'blockquote',
  'callout',
  'codeBlock',
  'horizontalRule',
  'childPage',
  'linkToPage',
  'columnList',
  'column',
  'simpleTable',
  'simpleTableRow',
  'simpleTableCell',
  'blockEquation',
  'syncedBlock',
  'tableOfContents',
  'breadcrumb',
  'imageBlock',
  'videoBlock',
  'audioBlock',
  'fileBlock',
  'pdfBlock',
  'bookmarkBlock',
  'embedBlock',
  'inlineDatabase',
  'linkedDatabase',
  'buttonBlock',
  'tabsBlock',
  'tabPanel',
  'htmlBlock',
] as const;

export const blockIdPluginKey = new PluginKey('yessonBlockId');

// Tracks ProseMirror root docs whose blocks have already been verified to carry unique UUIDv7 IDs
// so warm page switches (PERF-003) skip O(N) full-document UUID scans.
const validatedBlockIdDocs = new WeakSet<ProseMirrorNode>();

export interface BlockIdOptions {
  types: readonly string[];
  /**
   * When true, skips full-document traversal on pure inline text edits inside a
   * single block (where block boundaries did not change). Crucial for keeping
   * keystroke latency < 16 ms on 5,000-block documents.
   */
  fastPathInlineEdits: boolean;
}

function stripBlockIdsFromFragment(fragment: Fragment, typeSet: ReadonlySet<string>): Fragment {
  let changed = false;
  const nodes: ProseMirrorNode[] = [];

  fragment.forEach((node) => {
    let nextChildContent = node.content;
    if (node.content.size > 0) {
      const strippedChildren = stripBlockIdsFromFragment(node.content, typeSet);
      if (strippedChildren !== node.content) {
        nextChildContent = strippedChildren;
        changed = true;
      }
    }

    if (typeSet.has(node.type.name) && node.attrs['blockId'] != null) {
      changed = true;
      nodes.push(node.type.create({ ...node.attrs, blockId: null }, nextChildContent, node.marks));
    } else if (nextChildContent !== node.content) {
      nodes.push(node.copy(nextChildContent));
    } else {
      nodes.push(node);
    }
  });

  return changed ? Fragment.fromArray(nodes) : fragment;
}

/**
 * Assigns and preserves a stable RFC 9562 UUIDv7 `blockId` attribute on every
 * structural block node (top-level and nested).
 * - Preserves `blockId` across inline edits, splits (original keeps ID, new gets fresh ID),
 *   and merges (surviving block keeps ID).
 * - Strips `blockId` on pasted slices (`transformPasted`) and deduplicates any colliding IDs
 *   in `appendTransaction` so duplicated/pasted blocks always receive fresh UUIDv7s.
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
        view(editorView) {
          if (validatedBlockIdDocs.has(editorView.state.doc)) {
            return {};
          }
          // Ensure every initial block (top-level and nested) has a valid unique UUIDv7 on mount
          const seen = new Set<string>();
          let tr = editorView.state.tr;
          let modified = false;
          editorView.state.doc.descendants((node, pos) => {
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
          if (modified) {
            tr.setMeta('addToHistory', false);
            tr.setMeta('yessonInitialBlockIds', true);
            validatedBlockIdDocs.add(tr.doc);
            editorView.dispatch(tr);
          } else {
            validatedBlockIdDocs.add(editorView.state.doc);
          }
          return {};
        },
        props: {
          transformPasted(slice) {
            const stripped = stripBlockIdsFromFragment(slice.content, typeSet);
            if (stripped === slice.content) {
              return slice;
            }
            return new Slice(stripped, slice.openStart, slice.openEnd);
          },
        },
        appendTransaction(transactions, oldState, newState) {
          const docChanged = transactions.some((tr) => tr.docChanged);
          if (!docChanged) {
            return null;
          }

          if (validatedBlockIdDocs.has(newState.doc)) {
            return null;
          }

          // Skip O(N) scan when hydrating a warm cached ProseMirror doc whose blocks were already validated
          if (transactions.some((tr) => tr.getMeta('yjsWarmHydrate') === true)) {
            validatedBlockIdDocs.add(newState.doc);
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
                  slice?: {
                    openStart?: number;
                    openEnd?: number;
                    content?: Array<{ type?: string }>;
                  };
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
            if (validatedBlockIdDocs.has(oldState.doc)) {
              validatedBlockIdDocs.add(newState.doc);
            }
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
            validatedBlockIdDocs.add(newState.doc);
            return null;
          }
          validatedBlockIdDocs.add(tr.doc);
          tr.setMeta('addToHistory', false);
          return tr;
        },
      }),
    ];
  },
});
