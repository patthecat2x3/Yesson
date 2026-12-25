import { mergeAttributes, Node } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { type ButtonAction, createUuidV7 } from '@yesson/contracts';

export interface ButtonBlockAttributes {
  label: string;
  icon: string;
  actions: ButtonAction[];
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    buttonBlock: {
      insertButtonBlock: (attrs?: Partial<ButtonBlockAttributes>) => ReturnType;
      updateButtonBlock: (attrs: Partial<ButtonBlockAttributes>, pos?: number) => ReturnType;
    };
  }
}

function safeParseActions(raw: string | null): ButtonAction[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ButtonAction[]) : [];
  } catch {
    return [];
  }
}

/**
 * Notion-style `/button` block (`div[data-type="button-block"]`).
 * Executes ordered actions on click: insert blocks below/above, add/edit database pages,
 * show confirmation dialog, open page, send notification, or send webhook.
 * Renders live via React portal in `apps/web` while staying pure & serializable in ProseMirror/Yjs.
 */
export const ButtonBlockNode = Node.create({
  name: 'buttonBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      label: {
        default: 'Click me',
        parseHTML: (element) => element.getAttribute('data-label') ?? 'Click me',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-label': String(attributes['label'] ?? 'Click me'),
        }),
      },
      icon: {
        default: '⚡',
        parseHTML: (element) => element.getAttribute('data-icon') ?? '⚡',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-icon': String(attributes['icon'] ?? '⚡'),
        }),
      },
      actions: {
        default: [] as ButtonAction[],
        parseHTML: (element) => safeParseActions(element.getAttribute('data-actions')),
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-actions': JSON.stringify(
            Array.isArray(attributes['actions']) ? attributes['actions'] : [],
          ),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="button-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const label = String(HTMLAttributes['data-label'] ?? 'Click me');
    const icon = String(HTMLAttributes['data-icon'] ?? '⚡');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'button-block',
        class: 'yesson-button-block',
      }),
      ['button', { type: 'button', class: 'yesson-button-block-btn' }, `${icon} ${label}`.trim()],
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      const syncDom = (attrs: Record<string, unknown>) => {
        const blockId = String(attrs['blockId'] ?? '');
        const label = String(attrs['label'] ?? 'Click me');
        const icon = String(attrs['icon'] ?? '⚡');
        const actions = Array.isArray(attrs['actions']) ? attrs['actions'] : [];
        const portalId = `button:${blockId || createUuidV7()}`;
        dom.setAttribute('data-type', 'button-block');
        dom.setAttribute(
          'data-button-portal-id',
          dom.getAttribute('data-button-portal-id') || portalId,
        );
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
        }
        dom.setAttribute('data-label', label);
        dom.setAttribute('data-icon', icon);
        dom.setAttribute('data-actions', JSON.stringify(actions));
        dom.className = 'yesson-button-block';
        dom.contentEditable = 'false';
      };

      syncDom(node.attrs);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'buttonBlock') return false;
          syncDom(updatedNode.attrs);
          return true;
        },
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          if (
            target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT')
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
          if (target && target.closest('button')) {
            return true;
          }
          return false;
        },
        ignoreMutation: () => true,
      };
    };
  },

  addKeyboardShortcuts() {
    const deleteSelectedButton = () => {
      const { state, view } = this.editor;
      const { selection } = state;
      if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
        view.dispatch(state.tr.deleteSelection().scrollIntoView());
        return true;
      }
      return false;
    };
    return {
      Backspace: deleteSelectedButton,
      Delete: deleteSelectedButton,
    };
  },

  addCommands() {
    return {
      insertButtonBlock:
        (attrs = {}) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: {
              blockId: attrs.blockId ?? createUuidV7(),
              label: attrs.label ?? 'Click me',
              icon: attrs.icon ?? '⚡',
              actions: attrs.actions ?? [],
            },
          });
        },
      updateButtonBlock:
        (attrs, pos) =>
        ({ state, tr, dispatch }) => {
          const targetPos = pos ?? state.selection.from;
          const node = state.doc.nodeAt(targetPos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            tr.setNodeMarkup(targetPos, undefined, {
              ...node.attrs,
              ...attrs,
            });
            dispatch(tr);
          }
          return true;
        },
    };
  },
});
