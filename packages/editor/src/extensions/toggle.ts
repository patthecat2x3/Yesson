import { type Editor, InputRule, mergeAttributes, Node } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { editorText } from './localization.js';

export interface ToggleAttributes {
  summary: string;
  open: boolean;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toggle: {
      insertToggle: (attrs?: Partial<ToggleAttributes>) => ReturnType;
      toggleBlockOpen: (pos?: number) => ReturnType;
      setToggleSummary: (summary: string, pos?: number) => ReturnType;
    };
  }
}

const TOGGLE_INPUT_RE = /^\s*>\s$/;
export const toggleSummaryMigrationPluginKey = new PluginKey('yessonToggleSummaryMigration');

/**
 * Extracts plain-text summary from a `toggle` or `toggleHeading` node, preferring
 * its rich-text `toggleSummary` first child with graceful fallback to legacy `attrs.summary`.
 */
export function getToggleSummaryText(node: ProseMirrorNode, fallback = ''): string {
  if (node.firstChild?.type.name === 'toggleSummary') {
    return node.firstChild.textContent;
  }
  const attrVal = typeof node.attrs['summary'] === 'string' ? node.attrs['summary'] : '';
  return attrVal || fallback;
}

/**
 * Counts body child blocks inside a `toggle` or `toggleHeading` (excluding `toggleSummary`).
 */
export function getToggleBodyChildCount(node: ProseMirrorNode): number {
  const hasSummary = node.firstChild?.type.name === 'toggleSummary';
  return hasSummary ? Math.max(0, node.childCount - 1) : node.childCount;
}

/**
 * Shared DOM NodeView builder for `toggle` and `toggleHeading` (H1–H4).
 * Renders a smoothly rotating `120ms` SVG triangle caret, directly editable rich-text
 * `toggleSummary` header + indented child blocks inside `contentDOM`, and an interactive
 * `"Empty toggle. Click or drop blocks inside."` placeholder when open with 0 body children.
 */
export function createToggleLikeNodeView(kind: 'toggle' | 'toggleHeading') {
  return ({
    node,
    editor,
    getPos,
  }: {
    node: ProseMirrorNode;
    editor: Editor;
    getPos: () => number | undefined;
  }) => {
    const dom = document.createElement('details');
    // Keep native `open` attribute true so Blink never hides `contentDOM` via UA shadow slots;
    // visibility of body blocks is controlled cleanly via `data-open="true|false"` CSS.
    dom.setAttribute('open', 'true');
    dom.setAttribute('data-type', kind === 'toggleHeading' ? 'toggle-heading' : 'toggle');

    // Suppress Blink's synthetic UA "▾ Details" fallback when <details> has no <summary> child
    const uaSummary = document.createElement('summary');
    uaSummary.className = 'yesson-toggle-ua-summary';
    uaSummary.contentEditable = 'false';
    uaSummary.setAttribute('aria-hidden', 'true');
    uaSummary.style.display = 'none';

    const caretBtn = document.createElement('button');
    caretBtn.type = 'button';
    caretBtn.className = 'yesson-toggle-caret';
    caretBtn.contentEditable = 'false';
    caretBtn.setAttribute('aria-label', editorText('Toggle section'));
    caretBtn.innerHTML =
      '<svg class="yesson-toggle-caret-svg" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4 2.25L8.75 6L4 9.75Z" fill="currentColor"/></svg>';

    const contentDOM = document.createElement('div');
    contentDOM.className = 'yesson-toggle-content';

    const emptyPrompt = document.createElement('div');
    emptyPrompt.className = 'yesson-toggle-empty';
    emptyPrompt.contentEditable = 'false';
    emptyPrompt.setAttribute('data-testid', 'toggle-empty-placeholder');
    emptyPrompt.textContent = editorText('Empty toggle. Click or drop blocks inside.');

    dom.appendChild(uaSummary);
    dom.appendChild(caretBtn);
    dom.appendChild(contentDOM);
    dom.appendChild(emptyPrompt);

    let currentNode = node;

    const syncDom = (n: ProseMirrorNode) => {
      currentNode = n;
      const isOpen = Boolean(n.attrs['open'] ?? true);
      const level = kind === 'toggleHeading' ? Number(n.attrs['level'] ?? 1) : null;
      const summaryText = getToggleSummaryText(
        n,
        kind === 'toggleHeading' ? `Toggle Heading ${level ?? 1}` : 'Toggle',
      );
      const bodyCount = getToggleBodyChildCount(n);

      dom.className =
        kind === 'toggleHeading'
          ? `yesson-toggle-heading yesson-toggle-heading-${level ?? 1}`
          : 'yesson-toggle';
      dom.setAttribute('open', 'true');
      dom.setAttribute('data-open', isOpen ? 'true' : 'false');
      dom.setAttribute('data-summary', summaryText);
      dom.setAttribute('data-empty-body', isOpen && bodyCount === 0 ? 'true' : 'false');

      if (level !== null) {
        dom.setAttribute('data-level', String(level));
      }

      const blockId = n.attrs['blockId'] as string | null | undefined;
      if (blockId) dom.setAttribute('data-block-id', blockId);
      else dom.removeAttribute('data-block-id');

      const textColor = n.attrs['blockTextColor'] as string | null | undefined;
      if (textColor && textColor !== 'default')
        dom.setAttribute('data-block-text-color', textColor);
      else dom.removeAttribute('data-block-text-color');

      const bgColor = n.attrs['blockBackgroundColor'] as string | null | undefined;
      if (bgColor && bgColor !== 'default_background')
        dom.setAttribute('data-block-bg-color', bgColor);
      else dom.removeAttribute('data-block-bg-color');

      caretBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    };

    caretBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    caretBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = typeof getPos === 'function' ? getPos() : undefined;
      if (typeof pos !== 'number') return;
      if (kind === 'toggleHeading') {
        editor.commands.toggleHeadingOpen(pos);
      } else {
        editor.commands.toggleBlockOpen(pos);
      }
    });

    emptyPrompt.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    emptyPrompt.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = typeof getPos === 'function' ? getPos() : undefined;
      if (typeof pos !== 'number') return;
      const target = editor.state.doc.nodeAt(pos);
      if (!target) return;
      const paraType = editor.state.schema.nodes['paragraph'];
      if (!paraType) return;
      const insertPos = pos + target.nodeSize - 1;
      const tr = editor.state.tr.insert(insertPos, paraType.create({ blockId: createUuidV7() }));
      tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
      editor.view.dispatch(tr.scrollIntoView());
      editor.view.focus();
    });

    syncDom(node);

    return {
      dom,
      contentDOM,
      update(updatedNode: ProseMirrorNode) {
        if (updatedNode.type.name !== currentNode.type.name) return false;
        syncDom(updatedNode);
        return true;
      },
      ignoreMutation(mutation: { type: string; target: globalThis.Node }) {
        if (mutation.target === uaSummary || uaSummary.contains(mutation.target)) {
          return true;
        }
        if (mutation.target === caretBtn || caretBtn.contains(mutation.target)) {
          return true;
        }
        if (mutation.target === emptyPrompt || emptyPrompt.contains(mutation.target)) {
          return true;
        }
        if (mutation.type === 'attributes' && mutation.target === dom) {
          return true;
        }
        return false;
      },
    };
  };
}

/**
 * Editable rich-text summary/header line for `ToggleNode` and `ToggleHeadingNode`.
 * Supports full inline marks (bold, italic, links, inline color, code, mentions, equations).
 */
export const ToggleSummaryNode = Node.create({
  name: 'toggleSummary',
  content: 'inline*',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="toggle-summary"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle-summary',
        class: 'yesson-toggle-summary',
      }),
      0,
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'toggle-summary');
      dom.className = 'yesson-toggle-summary';

      const sync = (n: ProseMirrorNode) => {
        dom.setAttribute('data-empty', n.content.size === 0 ? 'true' : 'false');
      };
      sync(node);

      return {
        dom,
        contentDOM: dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'toggleSummary') return false;
          sync(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          return mutation.type === 'attributes' && mutation.target === dom;
        },
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        const { $from } = state.selection;
        if ($from.parent.type.name !== 'toggleSummary') {
          return false;
        }
        if ($from.depth < 2) {
          return false;
        }
        const parentToggle = $from.node($from.depth - 1);
        if (parentToggle.type.name !== 'toggle' && parentToggle.type.name !== 'toggleHeading') {
          return false;
        }
        const togglePos = $from.before($from.depth - 1);
        const summaryPos = $from.before($from.depth);
        const summaryEnd = $from.after($from.depth);
        const paraType = state.schema.nodes['paragraph'];
        if (!paraType) return false;

        const isOpen = Boolean(parentToggle.attrs['open'] ?? true);
        const splitOffset = $from.parentOffset;
        const trailingContent = $from.parent.content.cut(splitOffset);
        const leadingContent = $from.parent.content.cut(0, splitOffset);

        const tr = state.tr;
        if (trailingContent.size > 0) {
          const updatedSummary = $from.parent.type.create($from.parent.attrs, leadingContent);
          tr.replaceWith(summaryPos, summaryEnd, updatedSummary);
        }

        const newPara = paraType.create({ blockId: createUuidV7() }, trailingContent);
        if (isOpen) {
          // Insert first body paragraph right after toggleSummary inside the toggle
          const mappedInsertPos = tr.mapping.map(summaryEnd);
          tr.insert(mappedInsertPos, newPara);
          tr.setSelection(TextSelection.create(tr.doc, mappedInsertPos + 1));
        } else {
          // Closed toggle: insert a new paragraph right after the toggle block
          const mappedAfterToggle = tr.mapping.map(togglePos + parentToggle.nodeSize);
          tr.insert(mappedAfterToggle, newPara);
          tr.setSelection(TextSelection.create(tr.doc, mappedAfterToggle + 1));
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      },

      Backspace: () => {
        const { state, view } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.parent.type.name !== 'toggleSummary' || $from.parentOffset !== 0) {
          return false;
        }
        if ($from.depth < 2) return false;
        const parentToggle = $from.node($from.depth - 1);
        if (parentToggle.type.name !== 'toggle' && parentToggle.type.name !== 'toggleHeading') {
          return false;
        }
        const togglePos = $from.before($from.depth - 1);
        const toggleEnd = togglePos + parentToggle.nodeSize;

        const targetType =
          parentToggle.type.name === 'toggleHeading'
            ? state.schema.nodes['heading']
            : state.schema.nodes['paragraph'];
        if (!targetType) return false;

        const primaryAttrs: Record<string, unknown> = {
          blockId: parentToggle.attrs['blockId'] ?? createUuidV7(),
          blockTextColor: parentToggle.attrs['blockTextColor'] ?? null,
          blockBackgroundColor: parentToggle.attrs['blockBackgroundColor'] ?? null,
          ...(parentToggle.type.name === 'toggleHeading'
            ? { level: Number(parentToggle.attrs['level'] ?? 1) }
            : {}),
        };
        const primaryNode = targetType.create(primaryAttrs, $from.parent.content);

        const bodyChildren: ProseMirrorNode[] = [];
        for (let i = 1; i < parentToggle.childCount; i += 1) {
          bodyChildren.push(parentToggle.child(i));
        }

        const replacement = Fragment.fromArray([primaryNode, ...bodyChildren]);
        const tr = state.tr.replaceWith(togglePos, toggleEnd, replacement);
        tr.setSelection(TextSelection.create(tr.doc, togglePos + 1));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});

/**
 * Custom Notion-style collapsible Toggle block node (`details[data-type="toggle"]`)
 * with inline rich-text `toggleSummary` header, rotating 120ms SVG caret,
 * `> ` Markdown input rule, and collapsible nested child blocks (SDD-01 §2.1, P-M07-03).
 */
export const ToggleNode = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'toggleSummary? block*',
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: 'Toggle',
        parseHTML: (element) => element.getAttribute('data-summary') ?? 'Toggle',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-summary': String(attributes['summary'] ?? 'Toggle'),
        }),
      },
      open: {
        default: true,
        parseHTML: (element) => {
          const dataOpen = element.getAttribute('data-open');
          if (dataOpen === 'false') return false;
          if (dataOpen === 'true') return true;
          return element.hasAttribute('open');
        },
        renderHTML: (attributes: Record<string, unknown>) => ({
          open: 'true',
          'data-open': attributes['open'] === false ? 'false' : 'true',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'details[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'details',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle',
        class: 'yesson-toggle',
      }),
      0,
    ];
  },

  addNodeView() {
    return createToggleLikeNodeView('toggle');
  },

  addCommands() {
    return {
      insertToggle:
        (attrs = {}) =>
        ({ commands }) => {
          const summaryText = attrs.summary ?? '';
          return commands.insertContent({
            type: this.name,
            attrs: {
              summary: summaryText || 'Toggle',
              open: attrs.open ?? true,
            },
            content: [
              {
                type: 'toggleSummary',
                content: summaryText ? [{ type: 'text', text: summaryText }] : [],
              },
            ],
          });
        },
      toggleBlockOpen:
        (targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  open: !node.attrs['open'],
                }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    open: !node.attrs['open'],
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
      setToggleSummary:
        (summary: string, targetPos?: number) =>
        ({ state, dispatch }) => {
          let resolvedPos: number | null = null;
          let targetNode: ProseMirrorNode | null = null;
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (node && node.type.name === this.name) {
              resolvedPos = targetPos;
              targetNode = node;
            }
          } else {
            const { $from } = state.selection;
            for (let d = $from.depth; d >= 1; d -= 1) {
              const node = $from.node(d);
              if (node.type.name === this.name) {
                resolvedPos = $from.before(d);
                targetNode = node;
                break;
              }
            }
          }
          if (resolvedPos === null || !targetNode) return false;
          if (dispatch) {
            const tr = state.tr;
            const summaryType = state.schema.nodes['toggleSummary'];
            if (summaryType && targetNode.firstChild?.type.name === 'toggleSummary') {
              const summaryStart = resolvedPos + 1;
              const summaryEnd = summaryStart + targetNode.firstChild.nodeSize;
              const nextSummaryNode = summaryType.create(
                null,
                summary.length > 0 ? state.schema.text(summary) : Fragment.empty,
              );
              tr.replaceWith(summaryStart, summaryEnd, nextSummaryNode);
            }
            tr.setNodeMarkup(resolvedPos, undefined, {
              ...targetNode.attrs,
              summary,
            });
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: TOGGLE_INPUT_RE,
        handler: ({ state, range }) => {
          const toggleType = state.schema.nodes[this.name];
          const summaryType = state.schema.nodes['toggleSummary'];
          if (!toggleType || !summaryType) return null;

          const $start = state.doc.resolve(range.from);
          if ($start.parent.type.name !== 'paragraph') {
            return null;
          }
          const blockPos = $start.before($start.depth);
          const blockEnd = $start.after($start.depth);
          const remainingContent = $start.parent.content.cut(
            Math.max(0, range.to - $start.start($start.depth)),
          );
          const summaryText = remainingContent.textBetween(0, remainingContent.size, '');
          const node = toggleType.create(
            {
              blockId: $start.parent.attrs['blockId'] ?? createUuidV7(),
              summary: summaryText || 'Toggle',
              open: true,
            },
            [summaryType.create(null, remainingContent)],
          );
          state.tr.replaceWith(blockPos, blockEnd, node);
          state.tr.setSelection(TextSelection.create(state.tr.doc, blockPos + 2));
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    const migrateDoc = (doc: ProseMirrorNode, tr: Transaction): boolean => {
      const summaryType = doc.type.schema.nodes['toggleSummary'];
      if (!summaryType) return false;
      const inserts: Array<{ pos: number; summaryNode: ProseMirrorNode }> = [];
      doc.descendants((node, pos) => {
        if (node.type.name === 'toggle' || node.type.name === 'toggleHeading') {
          if (node.firstChild?.type.name !== 'toggleSummary') {
            const legacyText = String(node.attrs['summary'] ?? '').trim();
            const summaryNode = summaryType.create(
              null,
              legacyText.length > 0 ? doc.type.schema.text(legacyText) : Fragment.empty,
            );
            inserts.push({ pos: pos + 1, summaryNode });
          }
        }
        return true;
      });
      if (inserts.length === 0) return false;
      for (let i = inserts.length - 1; i >= 0; i -= 1) {
        const entry = inserts[i]!;
        tr.insert(entry.pos, entry.summaryNode);
      }
      return true;
    };

    return [
      new Plugin({
        key: toggleSummaryMigrationPluginKey,
        view(editorView) {
          const tr = editorView.state.tr;
          if (migrateDoc(editorView.state.doc, tr)) {
            tr.setMeta('addToHistory', false);
            tr.setMeta('yessonToggleMigration', true);
            editorView.dispatch(tr);
          }
          return {};
        },
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          // O(1) fast path: skip scan on pure inline text edits inside an existing block
          if (
            oldState.doc.childCount === newState.doc.childCount &&
            transactions.every((t) =>
              t.steps.every((step) => {
                const json = step.toJSON() as {
                  stepType?: string;
                  slice?: {
                    openStart?: number;
                    openEnd?: number;
                    content?: Array<{ type?: string }>;
                  };
                };
                if (json.stepType !== 'replace') return false;
                if (!json.slice) return true;
                return (
                  (json.slice.openStart ?? 0) === 0 &&
                  (json.slice.openEnd ?? 0) === 0 &&
                  (json.slice.content ?? []).every((n) => n.type === 'text')
                );
              }),
            )
          ) {
            return null;
          }
          const tr = newState.tr;
          if (!migrateDoc(newState.doc, tr)) return null;
          tr.setMeta('addToHistory', false);
          return tr;
        },
      }),
    ];
  },
});
