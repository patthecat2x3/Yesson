import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { NotionColorHue } from './notion-color.js';
import { editorText } from './localization.js';

export interface CalloutAttributes {
  icon: string;
  color: string;
  blockId?: string | null;
}

export interface CalloutIconPickerEventDetail {
  pos: number;
  icon: string;
  blockId: string | null;
  anchorRect: {
    top: number;
    left: number;
    width: number;
    height: number;
    bottom: number;
    right: number;
  };
}

export const CALLOUT_ICON_PICKER_EVENT = 'yesson:open-callout-icon-picker';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (attrs?: Partial<CalloutAttributes>) => ReturnType;
      setCalloutIcon: (icon: string, pos?: number) => ReturnType;
      setCalloutColor: (color: NotionColorHue, pos?: number) => ReturnType;
    };
  }
}

function normalizeCalloutColor(raw: unknown, fallbackBg?: unknown): string {
  if (typeof raw === 'string' && raw.length > 0 && raw !== 'default') {
    return raw.endsWith('_background') ? raw.slice(0, -'_background'.length) : raw;
  }
  if (
    typeof fallbackBg === 'string' &&
    fallbackBg.length > 0 &&
    fallbackBg !== 'default_background'
  ) {
    return fallbackBg.endsWith('_background')
      ? fallbackBg.slice(0, -'_background'.length)
      : fallbackBg;
  }
  return 'default';
}

/**
 * Custom Notion-style Callout block node (`div[data-type="callout"]`) with
 * interactive clickable leading icon button (opening portal Icon Picker),
 * unified color attribute (`color` / `blockBackgroundColor`), and nested child blocks
 * (SDD-01 §2.1, P-M07-03).
 */
export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      icon: {
        default: '💡',
        parseHTML: (element) => element.getAttribute('data-icon') ?? '💡',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-icon': String(attributes['icon'] ?? '💡'),
        }),
      },
      color: {
        default: 'default',
        parseHTML: (element) =>
          normalizeCalloutColor(
            element.getAttribute('data-color'),
            element.getAttribute('data-block-bg-color'),
          ),
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-color': normalizeCalloutColor(
            attributes['color'],
            attributes['blockBackgroundColor'],
          ),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'callout',
        class: 'yesson-callout',
      }),
      0,
    ];
  },

  addNodeView() {
    return ({ node, getPos }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'callout');
      dom.className = 'yesson-callout';

      const iconBtn = document.createElement('button');
      iconBtn.type = 'button';
      iconBtn.className = 'yesson-callout-icon-btn';
      iconBtn.contentEditable = 'false';
      iconBtn.setAttribute('data-callout-icon-trigger', 'true');
      iconBtn.setAttribute('aria-label', editorText('Change callout icon'));
      iconBtn.title = editorText('Click to change icon');

      const contentDOM = document.createElement('div');
      contentDOM.className = 'yesson-callout-body';

      dom.appendChild(iconBtn);
      dom.appendChild(contentDOM);

      let currentNode = node;

      const syncDom = (n: ProseMirrorNode) => {
        currentNode = n;
        const icon = String(n.attrs['icon'] ?? '💡');
        const unifiedColor = normalizeCalloutColor(
          n.attrs['color'],
          n.attrs['blockBackgroundColor'],
        );
        dom.setAttribute('data-icon', icon);
        dom.setAttribute('data-color', unifiedColor);

        const blockId = n.attrs['blockId'] as string | null | undefined;
        if (blockId) dom.setAttribute('data-block-id', blockId);
        else dom.removeAttribute('data-block-id');

        const textColor = n.attrs['blockTextColor'] as string | null | undefined;
        if (textColor && textColor !== 'default') {
          dom.setAttribute('data-block-text-color', textColor);
        } else {
          dom.removeAttribute('data-block-text-color');
        }
        // Always keep data-block-bg-color absent on callouts so data-color is the single SSoT
        dom.removeAttribute('data-block-bg-color');

        iconBtn.textContent = icon;
      };

      iconBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      iconBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;
        const rect = iconBtn.getBoundingClientRect();
        const detail: CalloutIconPickerEventDetail = {
          pos,
          icon: String(currentNode.attrs['icon'] ?? '💡'),
          blockId: (currentNode.attrs['blockId'] as string | null | undefined) ?? null,
          anchorRect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            bottom: rect.bottom,
            right: rect.right,
          },
        };
        dom.dispatchEvent(new CustomEvent(CALLOUT_ICON_PICKER_EVENT, { bubbles: true, detail }));
      });

      syncDom(node);

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type.name !== 'callout') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (mutation.target === iconBtn || iconBtn.contains(mutation.target)) {
            return true;
          }
          if (mutation.type === 'attributes' && mutation.target === dom) {
            return true;
          }
          return false;
        },
      };
    };
  },

  addCommands() {
    return {
      insertCallout:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              icon: attrs.icon ?? '💡',
              color: normalizeCalloutColor(attrs.color ?? 'default'),
            },
            content: [{ type: 'paragraph' }],
          }),
      setCalloutIcon:
        (icon: string, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(state.tr.setNodeMarkup(targetPos, undefined, { ...node.attrs, icon }));
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, icon }));
              }
              return true;
            }
          }
          return false;
        },
      setCalloutColor:
        (color: NotionColorHue, targetPos?: number) =>
        ({ state, dispatch }) => {
          const normalized = normalizeCalloutColor(color);
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  color: normalized,
                  blockBackgroundColor: null,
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
                    color: normalized,
                    blockBackgroundColor: null,
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
    };
  },
});
