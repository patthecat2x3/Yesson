import { type JSONContent, mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';
import { cloneNodeWithoutBlockIds } from './block-actions.js';

export interface TabPanelAttributes {
  tabId: string;
  label: string;
  icon: string;
  blockId?: string | null;
}

export interface TabsBlockAttributes {
  activeTabId: string;
  blockId?: string | null;
}

export interface InsertTabsOptions {
  tabs?: Array<{
    tabId?: string;
    label: string;
    icon?: string;
    content?: JSONContent[];
  }>;
  activeTabId?: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tabsBlock: {
      insertTabsBlock: (options?: InsertTabsOptions) => ReturnType;
      setActiveTab: (tabsPos: number, tabId: string) => ReturnType;
      addTabPanel: (tabsPos: number, label?: string) => ReturnType;
      renameTabPanel: (tabsPos: number, tabId: string, label: string) => ReturnType;
      setTabPanelIcon: (tabsPos: number, tabId: string, icon: string) => ReturnType;
      duplicateTabPanel: (tabsPos: number, tabId: string) => ReturnType;
      reorderTabPanel: (tabsPos: number, fromIndex: number, toIndex: number) => ReturnType;
      deleteTabPanel: (tabsPos: number, tabId: string) => ReturnType;
    };
  }
}

function isTabPanelEmpty(node: ProseMirrorNode): boolean {
  if (node.childCount === 0) return true;
  if (node.childCount === 1) {
    const first = node.firstChild!;
    return first.type.name === 'paragraph' && first.content.size === 0;
  }
  return false;
}

/**
 * Individual Tab Panel child node inside `TabsNode` (`div[data-type="tab-panel"]`).
 * Holds full nested ProseMirror child blocks with Yjs persistence (FIX-PG-43, P-M07-03).
 */
export const TabPanelNode = Node.create({
  name: 'tabPanel',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      tabId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-tab-id') ?? createUuidV7(),
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-tab-id': String(attrs['tabId'] ?? ''),
        }),
      },
      label: {
        default: 'Tab 1',
        parseHTML: (el) => el.getAttribute('data-label') ?? 'Tab 1',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-label': String(attrs['label'] ?? 'Tab 1'),
        }),
      },
      icon: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-icon') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => {
          const icon = String(attrs['icon'] ?? '');
          return icon.length > 0 ? { 'data-icon': icon } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="tab-panel"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'tab-panel',
        class: 'yesson-tab-panel',
      }),
      0,
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'tab-panel');
      dom.className = 'yesson-tab-panel';

      const syncDom = (n: ProseMirrorNode) => {
        const tabId = String(n.attrs['tabId'] ?? '');
        const label = String(n.attrs['label'] ?? 'Tab');
        const icon = String(n.attrs['icon'] ?? '');
        const blockId = n.attrs['blockId'] as string | null | undefined;
        dom.setAttribute('data-tab-id', tabId);
        dom.setAttribute('data-label', label);
        if (icon) dom.setAttribute('data-icon', icon);
        else dom.removeAttribute('data-icon');
        if (blockId) dom.setAttribute('data-block-id', blockId);
        else dom.removeAttribute('data-block-id');
        dom.setAttribute('data-empty', isTabPanelEmpty(n) ? 'true' : 'false');
      };

      syncDom(node);

      return {
        dom,
        contentDOM: dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'tabPanel') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          return mutation.type === 'attributes' && mutation.target === dom;
        },
      };
    };
  },
});

/**
 * Notion-style Tabbed Block Container (`/tabs` — Closes `FIX-PG-43`, P-M07-03).
 * Renders a rounded container with horizontal pill tab bar (portal-rendered in `TabsBlockPortal`)
 * above full nested ProseMirror child blocks persisted in Yjs, Canonical Markdown, and HTML export.
 */
export const TabsNode = Node.create({
  name: 'tabsBlock',
  group: 'block',
  content: 'tabPanel+',
  defining: true,

  addAttributes() {
    return {
      activeTabId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-active-tab-id') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-active-tab-id': String(attrs['activeTabId'] ?? ''),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="tabs-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'tabs-block',
        class: 'yesson-tabs-block',
      }),
      0,
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'tabs-block');
      dom.className = 'yesson-tabs-block';
      const fallbackPortalId = `tabs:${String(node.attrs['blockId'] || createUuidV7())}`;
      dom.setAttribute('data-tabs-portal-id', fallbackPortalId);

      const headerSlot = document.createElement('div');
      headerSlot.className = 'yesson-tabs-header-slot';
      headerSlot.contentEditable = 'false';

      const panelsContainer = document.createElement('div');
      panelsContainer.className = 'yesson-tabs-panels';

      dom.appendChild(headerSlot);
      dom.appendChild(panelsContainer);

      let currentActiveId = '';

      const resolveActiveId = (n: ProseMirrorNode): string => {
        const requested = String(n.attrs['activeTabId'] ?? '');
        let firstId = '';
        let matched = false;
        n.forEach((child) => {
          const cid = String(child.attrs['tabId'] ?? '');
          if (!firstId && cid) firstId = cid;
          if (cid && cid === requested) matched = true;
        });
        return matched ? requested : firstId;
      };

      const syncPanelVisibility = () => {
        const children = Array.from(panelsContainer.children) as HTMLElement[];
        let anyActive = false;
        for (const el of children) {
          const tid = el.getAttribute('data-tab-id') ?? '';
          const isActive = Boolean(currentActiveId && tid === currentActiveId);
          if (isActive) anyActive = true;
          el.setAttribute('data-tab-active', isActive ? 'true' : 'false');
        }
        if (!anyActive && children.length > 0) {
          children[0]!.setAttribute('data-tab-active', 'true');
        }
      };

      const syncDom = (n: ProseMirrorNode) => {
        const blockId = n.attrs['blockId'] as string | null | undefined;
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
          dom.setAttribute('data-tabs-portal-id', `tabs:${blockId}`);
        }
        currentActiveId = resolveActiveId(n);
        dom.setAttribute('data-active-tab-id', currentActiveId);

        const textColor = n.attrs['blockTextColor'] as string | null | undefined;
        if (textColor && textColor !== 'default')
          dom.setAttribute('data-block-text-color', textColor);
        else dom.removeAttribute('data-block-text-color');

        const bgColor = n.attrs['blockBackgroundColor'] as string | null | undefined;
        if (bgColor && bgColor !== 'default_background')
          dom.setAttribute('data-block-bg-color', bgColor);
        else dom.removeAttribute('data-block-bg-color');

        syncPanelVisibility();
      };

      let observer: MutationObserver | null = null;
      if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
          syncPanelVisibility();
        });
        observer.observe(panelsContainer, { childList: true });
      }

      syncDom(node);
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(syncPanelVisibility);
      }

      return {
        dom,
        contentDOM: panelsContainer,
        update(updatedNode) {
          if (updatedNode.type.name !== 'tabsBlock') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (mutation.target === headerSlot || headerSlot.contains(mutation.target)) {
            return true;
          }
          if (mutation.type === 'attributes') {
            if (mutation.target === dom) return true;
            if (
              mutation.target instanceof HTMLElement &&
              mutation.target.parentElement === panelsContainer &&
              (mutation.attributeName === 'data-tab-active' ||
                mutation.attributeName === 'data-empty')
            ) {
              return true;
            }
          }
          return false;
        },
        destroy() {
          observer?.disconnect();
          observer = null;
        },
      };
    };
  },

  addCommands() {
    return {
      insertTabsBlock:
        (options = {}) =>
        ({ commands }) => {
          const defs =
            options.tabs && options.tabs.length > 0
              ? options.tabs
              : [
                  { label: 'Tab 1', icon: '' },
                  { label: 'Tab 2', icon: '' },
                  { label: 'Tab 3', icon: '' },
                ];
          const panels = defs.map((def) => {
            const tabId = def.tabId || createUuidV7();
            return {
              type: 'tabPanel',
              attrs: {
                blockId: createUuidV7(),
                tabId,
                label: def.label || 'Tab',
                icon: def.icon ?? '',
              },
              content:
                def.content && def.content.length > 0
                  ? def.content
                  : [{ type: 'paragraph', attrs: { blockId: createUuidV7() } }],
            };
          });
          const activeTabId = options.activeTabId || panels[0]!.attrs.tabId;
          return commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              activeTabId,
            },
            content: panels,
          });
        },

      setActiveTab:
        (tabsPos, tabId) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(tabsPos, undefined, {
                ...node.attrs,
                activeTabId: tabId,
              }),
            );
          }
          return true;
        },

      addTabPanel:
        (tabsPos, label) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          const panelType = state.schema.nodes['tabPanel'];
          const paraType = state.schema.nodes['paragraph'];
          if (!panelType || !paraType) return false;
          const nextTabId = createUuidV7();
          const nextLabel = label ?? `Tab ${node.childCount + 1}`;
          const newPanel = panelType.create(
            {
              blockId: createUuidV7(),
              tabId: nextTabId,
              label: nextLabel,
              icon: '',
            },
            [paraType.create({ blockId: createUuidV7() })],
          );
          const panels: ProseMirrorNode[] = [];
          node.forEach((child) => panels.push(child));
          panels.push(newPanel);
          if (dispatch) {
            const nextTabs = node.type.create({ ...node.attrs, activeTabId: nextTabId }, panels);
            dispatch(state.tr.replaceWith(tabsPos, tabsPos + node.nodeSize, nextTabs));
          }
          return true;
        },

      renameTabPanel:
        (tabsPos, tabId, label) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          const trimmed = label.trim() || 'Tab';
          let panelPos = tabsPos + 1;
          for (let i = 0; i < node.childCount; i += 1) {
            const child = node.child(i);
            if (child.attrs['tabId'] === tabId) {
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(panelPos, undefined, {
                    ...child.attrs,
                    label: trimmed,
                  }),
                );
              }
              return true;
            }
            panelPos += child.nodeSize;
          }
          return false;
        },

      setTabPanelIcon:
        (tabsPos, tabId, icon) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          let panelPos = tabsPos + 1;
          for (let i = 0; i < node.childCount; i += 1) {
            const child = node.child(i);
            if (child.attrs['tabId'] === tabId) {
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(panelPos, undefined, {
                    ...child.attrs,
                    icon,
                  }),
                );
              }
              return true;
            }
            panelPos += child.nodeSize;
          }
          return false;
        },

      duplicateTabPanel:
        (tabsPos, tabId) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          const panels: ProseMirrorNode[] = [];
          let insertIdx = -1;
          let duplicated: ProseMirrorNode | null = null;
          const nextTabId = createUuidV7();

          for (let i = 0; i < node.childCount; i += 1) {
            const child = node.child(i);
            panels.push(child);
            if (child.attrs['tabId'] === tabId) {
              insertIdx = i + 1;
              const cloned = cloneNodeWithoutBlockIds(child);
              duplicated = cloned.type.create(
                {
                  ...cloned.attrs,
                  blockId: createUuidV7(),
                  tabId: nextTabId,
                  label: `${String(child.attrs['label'] ?? 'Tab')} (copy)`,
                },
                cloned.content,
              );
            }
          }
          if (!duplicated || insertIdx === -1) return false;
          panels.splice(insertIdx, 0, duplicated);

          if (dispatch) {
            const nextTabs = node.type.create({ ...node.attrs, activeTabId: nextTabId }, panels);
            dispatch(state.tr.replaceWith(tabsPos, tabsPos + node.nodeSize, nextTabs));
          }
          return true;
        },

      reorderTabPanel:
        (tabsPos, fromIndex, toIndex) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= node.childCount ||
            toIndex >= node.childCount
          ) {
            return false;
          }
          const panels: ProseMirrorNode[] = [];
          node.forEach((child) => panels.push(child));
          const [moved] = panels.splice(fromIndex, 1);
          if (!moved) return false;
          panels.splice(toIndex, 0, moved);

          if (dispatch) {
            const nextTabs = node.type.create(node.attrs, panels);
            dispatch(state.tr.replaceWith(tabsPos, tabsPos + node.nodeSize, nextTabs));
          }
          return true;
        },

      deleteTabPanel:
        (tabsPos, tabId) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tabsPos);
          if (!node || node.type.name !== this.name) return false;
          if (node.childCount <= 1) {
            // Deleting the last tab unwraps its children cleanly into the document
            if (dispatch) {
              const onlyPanel = node.firstChild!;
              dispatch(state.tr.replaceWith(tabsPos, tabsPos + node.nodeSize, onlyPanel.content));
            }
            return true;
          }
          const panels: ProseMirrorNode[] = [];
          let removedIdx = -1;
          for (let i = 0; i < node.childCount; i += 1) {
            const child = node.child(i);
            if (child.attrs['tabId'] === tabId) {
              removedIdx = i;
            } else {
              panels.push(child);
            }
          }
          if (removedIdx === -1) return false;
          const currentActive = String(node.attrs['activeTabId'] ?? '');
          const nextActive =
            currentActive === tabId
              ? String(panels[Math.max(0, removedIdx - 1)]!.attrs['tabId'] ?? '')
              : currentActive;
          if (dispatch) {
            const nextTabs = node.type.create({ ...node.attrs, activeTabId: nextActive }, panels);
            dispatch(state.tr.replaceWith(tabsPos, tabsPos + node.nodeSize, nextTabs));
          }
          return true;
        },
    };
  },
});
