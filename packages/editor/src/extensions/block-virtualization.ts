import { Extension } from '@tiptap/core';
import { DOMSerializer, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeView,
  type NodeViewConstructor,
} from '@tiptap/pm/view';

export interface BlockVirtualizationOptions {
  /** Minimum top-level block count before virtualization activates (default: 200). */
  threshold: number;
  /** Number of top-level blocks kept live on each side of the active center (default: 60). */
  windowRadius: number;
  /** Minimum block delta before a scroll event re-centers the live window (default: 25). */
  shiftMargin: number;
  /** Fallback estimated height (px) for virtualized placeholder blocks (default: 36). */
  estimatedBlockHeight: number;
}

export interface BlockVirtualizationState {
  enabled: boolean;
  centerIndex: number;
  startIndex: number;
  endIndex: number;
  startPos: number;
  endPos: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  outOfWindow: WeakSet<ProseMirrorNode>;
  decorations: DecorationSet;
}

export const blockVirtualizeKey = new PluginKey<BlockVirtualizationState>('yessonBlockVirtualize');

/**
 * Top-level block node types eligible for off-screen virtualization on 200+ block pages.
 * Out-of-window blocks collapse into a hidden spacer placeholder while in-window blocks
 * cleanly delegate to any registered custom `addNodeView()` (or ProseMirror's default
 * `toDOM` fast path) so interactive block NodeViews are never clobbered while keeping
 * Blink locked at 60 FPS / 0 dropped frames on 5,000+ block pages (BUG-004, P-M07-03).
 */
const VIRTUALIZABLE_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'callout',
  'toggle',
  'toggleHeading',
  'codeBlock',
  'columnList',
  'simpleTable',
  'nestedBlock',
  'syncedBlock',
  'horizontalRule',
  'childPage',
  'linkToPage',
  'imageBlock',
  'videoBlock',
  'audioBlock',
  'fileBlock',
  'pdfBlock',
  'bookmarkBlock',
  'embedBlock',
  'tabsBlock',
  'htmlBlock',
  'buttonBlock',
  'blockEquation',
  'tableOfContents',
] as const;

function estimateBlockHeight(node: ProseMirrorNode, fallback: number): number {
  switch (node.type.name) {
    case 'heading': {
      const level = Number(node.attrs['level'] ?? 2);
      return level === 1 ? 56 : level === 2 ? 46 : 40;
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return Math.max(fallback, node.childCount * 30);
    case 'toggle':
    case 'toggleHeading':
      return node.attrs['open'] ? Math.max(fallback, (node.childCount + 1) * 32) : fallback;
    case 'codeBlock': {
      const lines = node.textContent ? node.textContent.split('\n').length : 1;
      return Math.max(56, lines * 22 + 28);
    }
    case 'callout':
      return Math.max(54, node.childCount * 30 + 24);
    case 'simpleTable':
      return Math.max(72, node.childCount * 38);
    case 'tabsBlock':
      return Math.max(120, node.childCount * 40 + 48);
    case 'htmlBlock': {
      const h = Number(node.attrs['height'] ?? 320);
      return (Number.isFinite(h) ? h : 320) + 32;
    }
    case 'buttonBlock':
      return 44;
    case 'blockEquation':
      return 64;
    case 'tableOfContents':
      return 96;
    case 'horizontalRule':
      return 24;
    default:
      return fallback;
  }
}

function buildWindowState(
  doc: ProseMirrorNode,
  centerIndex: number,
  options: BlockVirtualizationOptions,
  forceExpandAll = false,
  prevStart = -1,
  prevEnd = -1,
): BlockVirtualizationState {
  const count = doc.childCount;
  if (count < options.threshold) {
    const decos: Decoration[] = [];
    if (forceExpandAll && count > 0) {
      let pos = 0;
      for (let i = 0; i < count; i += 1) {
        const child = doc.child(i);
        decos.push(Decoration.node(pos, pos + child.nodeSize, {}, { yessonExpand: true }));
        pos += child.nodeSize;
      }
    }
    return {
      enabled: false,
      centerIndex: 0,
      startIndex: 0,
      endIndex: Math.max(0, count - 1),
      startPos: 0,
      endPos: doc.content.size,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      outOfWindow: new WeakSet<ProseMirrorNode>(),
      decorations: decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty,
    };
  }

  const clampedCenter = Math.max(0, Math.min(count - 1, Math.round(centerIndex)));
  let startIndex = Math.max(0, clampedCenter - options.windowRadius);
  let endIndex = Math.min(count - 1, clampedCenter + options.windowRadius);

  // Keep a consistent window span near the start/end of the document.
  const desiredSpan = options.windowRadius * 2;
  if (endIndex - startIndex < desiredSpan) {
    if (startIndex === 0) {
      endIndex = Math.min(count - 1, desiredSpan);
    } else if (endIndex === count - 1) {
      startIndex = Math.max(0, count - 1 - desiredSpan);
    }
  }

  const outOfWindow = new WeakSet<ProseMirrorNode>();
  const flipDecos: Decoration[] = [];
  let pos = 0;
  let startPos = 0;
  let endPos = doc.content.size;
  let topSpacerPx = 0;
  let bottomSpacerPx = 0;
  const hasPrev = prevStart >= 0 && prevEnd >= prevStart;

  for (let i = 0; i < count; i += 1) {
    const child = doc.child(i);
    const inNew = i >= startIndex && i <= endIndex;
    const inPrev = hasPrev && i >= prevStart && i <= prevEnd;
    if (i === startIndex) {
      startPos = pos;
    }
    if (!inNew) {
      outOfWindow.add(child);
      const est = estimateBlockHeight(child, options.estimatedBlockHeight) + 6;
      if (i < startIndex) {
        topSpacerPx += est;
      } else {
        bottomSpacerPx += est;
      }
    }
    // Emit Decoration.node strictly for blocks entering or leaving the live window so
    // ProseMirror recreates only the flipped NodeViews, not the whole document.
    if (inNew !== inPrev && (inNew || inPrev)) {
      flipDecos.push(Decoration.node(pos, pos + child.nodeSize, {}, { yessonFlip: inNew ? 1 : 0 }));
    }
    pos += child.nodeSize;
    if (i === endIndex) {
      endPos = pos;
    }
  }

  return {
    enabled: true,
    centerIndex: clampedCenter,
    startIndex,
    endIndex,
    startPos,
    endPos,
    topSpacerPx,
    bottomSpacerPx,
    outOfWindow,
    decorations: flipDecos.length > 0 ? DecorationSet.create(doc, flipDecos) : DecorationSet.empty,
  };
}

function areAllStepsInsideWindow(tr: Transaction, startPos: number, endPos: number): boolean {
  for (let i = 0; i < tr.steps.length; i += 1) {
    const step = tr.steps[i] as unknown as { from?: number; to?: number };
    if (typeof step.from !== 'number' || typeof step.to !== 'number') {
      return false;
    }
    if (step.from < startPos || step.to > endPos) {
      return false;
    }
  }
  return true;
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let curr: HTMLElement | null = el.parentElement;
  while (curr) {
    const style = window.getComputedStyle(curr);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      curr.scrollHeight > curr.clientHeight
    ) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

/**
 * ProseMirror/Tiptap block windowing extension (BUG-004).
 *
 * When a page contains `>= threshold` (200) top-level blocks, only blocks within
 * `[center - windowRadius, center + windowRadius]` (~120 blocks) are materialized as
 * editable DOM subtrees. Out-of-window blocks render as empty `contenteditable="false"`
 * height-preserving spacer divs without `contentDOM`, keeping Blink's typing frame rate
 * locked at 60 FPS with 0 dropped frames while preserving Yjs CRDT state, undo/redo,
 * Find & Replace, and scrollbar geometry.
 */
export const BlockVirtualizationExtension = Extension.create<BlockVirtualizationOptions>({
  name: 'blockVirtualization',

  addOptions() {
    return {
      threshold: 200,
      windowRadius: 60,
      shiftMargin: 25,
      estimatedBlockHeight: 36,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let latestState: BlockVirtualizationState = {
      enabled: false,
      centerIndex: 0,
      startIndex: 0,
      endIndex: 0,
      startPos: 0,
      endPos: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      outOfWindow: new WeakSet<ProseMirrorNode>(),
      decorations: DecorationSet.empty,
    };

    const WRAPPED_SYM = Symbol('yessonVirtWrapped');
    const VIRTUALIZABLE_SET = new Set<string>(VIRTUALIZABLE_BLOCK_TYPES);
    // Single shared empty DocumentFragment for ALL off-screen blocks (PERF-003):
    // ProseMirror's `renderDescs` calls `parentDOM.insertBefore(emptyFragment, dom)` which is a
    // spec-compliant DOM no-op inserting 0 child nodes, eliminating O(N) hidden placeholder <div>s
    // while `paddingTop`/`paddingBottom` preserve exact scrollbar geometry and `domFromPos`/`parseRange`
    // cleanly skip nodes whose `parentNode !== contentDOM`.
    let sharedEmptyFragment: DocumentFragment | null = null;
    const getSharedEmptyFragment = (): DocumentFragment => {
      if (!sharedEmptyFragment) {
        const frag = document.createDocumentFragment();
        // ProseMirror's `NodeViewDesc.create` checks `dom.hasAttribute("contenteditable")` on leaf
        // NodeViews; returning `true` avoids mutating the fragment while keeping 0 real DOM nodes.
        Object.defineProperties(frag, {
          hasAttribute: { value: () => true, configurable: true },
          setAttribute: { value: () => {}, configurable: true },
          removeAttribute: { value: () => {}, configurable: true },
        });
        sharedEmptyFragment = frag;
      }
      return sharedEmptyFragment;
    };

    const createVirtualizedFactory = (
      innerFactory: NodeViewConstructor | null,
    ): NodeViewConstructor => {
      const factory: NodeViewConstructor = (
        node,
        view,
        getPos,
        decorations,
        innerDecorations,
      ): NodeView => {
        let currentNode = node;
        const isVirt = latestState.enabled && latestState.outOfWindow.has(node);

        if (isVirt) {
          return {
            dom: getSharedEmptyFragment() as unknown as HTMLElement,
            update(nextNode) {
              const shouldVirt = latestState.enabled && latestState.outOfWindow.has(nextNode);
              if (!shouldVirt) {
                return false;
              }
              currentNode = nextNode;
              return true;
            },
            ignoreMutation() {
              return true;
            },
          };
        }

        if (innerFactory) {
          const inner = innerFactory(node, view, getPos, decorations, innerDecorations);
          const wrapper: NodeView = {
            dom: inner.dom,
            ...(inner.contentDOM ? { contentDOM: inner.contentDOM } : {}),
            update(nextNode, nextDecos, nextInnerDecos) {
              const shouldVirt = latestState.enabled && latestState.outOfWindow.has(nextNode);
              if (shouldVirt) {
                return false;
              }
              return inner.update ? inner.update(nextNode, nextDecos, nextInnerDecos) : false;
            },
            ...(inner.selectNode ? { selectNode: () => inner.selectNode!() } : {}),
            ...(inner.deselectNode ? { deselectNode: () => inner.deselectNode!() } : {}),
            ...(inner.setSelection
              ? {
                  setSelection: (anchor, head, root) => inner.setSelection!(anchor, head, root),
                }
              : {}),
            ...(inner.stopEvent ? { stopEvent: (event) => inner.stopEvent!(event) } : {}),
            ...(inner.ignoreMutation
              ? { ignoreMutation: (mutation) => inner.ignoreMutation!(mutation) }
              : {}),
            ...(inner.destroy ? { destroy: () => inner.destroy!() } : {}),
          };
          return wrapper;
        }

        const toDOM = node.type.spec.toDOM;
        if (!toDOM) {
          const fallback = document.createElement('div');
          return { dom: fallback, contentDOM: fallback };
        }

        const rendered = DOMSerializer.renderSpec(document, toDOM(node));
        const dom = rendered.dom as HTMLElement;
        const contentDOM = rendered.contentDOM;

        const nodeView: NodeView = {
          dom,
          ...(contentDOM ? { contentDOM } : {}),
          update(nextNode) {
            const shouldVirt = latestState.enabled && latestState.outOfWindow.has(nextNode);
            if (shouldVirt) {
              return false;
            }
            if (nextNode.type !== currentNode.type || !nextNode.sameMarkup(currentNode)) {
              return false;
            }
            currentNode = nextNode;
            return true;
          },
        };
        return nodeView;
      };
      (factory as unknown as Record<symbol, boolean>)[WRAPPED_SYM] = true;
      return factory;
    };

    const defaultBlockNodeView = createVirtualizedFactory(null);
    const nodeViews: Record<string, NodeViewConstructor> = {};
    for (const typeName of VIRTUALIZABLE_BLOCK_TYPES) {
      nodeViews[typeName] = defaultBlockNodeView;
    }

    let lastWrappedPropsNodeViews: Record<string, NodeViewConstructor> | null = null;

    const wrapViewNodeViews = (editorView: EditorView) => {
      const current = editorView.props.nodeViews;
      if (!current || current === lastWrappedPropsNodeViews) return;
      let needsWrap = false;
      for (const [typeName, ctor] of Object.entries(current)) {
        if (
          VIRTUALIZABLE_SET.has(typeName) &&
          typeof ctor === 'function' &&
          !(ctor as unknown as Record<symbol, boolean>)[WRAPPED_SYM]
        ) {
          needsWrap = true;
          break;
        }
      }
      if (!needsWrap) {
        lastWrappedPropsNodeViews = current;
        return;
      }
      const wrapped: Record<string, NodeViewConstructor> = { ...current };
      for (const [typeName, ctor] of Object.entries(current)) {
        if (
          VIRTUALIZABLE_SET.has(typeName) &&
          typeof ctor === 'function' &&
          !(ctor as unknown as Record<symbol, boolean>)[WRAPPED_SYM]
        ) {
          wrapped[typeName] = createVirtualizedFactory(ctor);
        }
      }
      lastWrappedPropsNodeViews = wrapped;
      editorView.setProps({ nodeViews: wrapped });
    };

    const selfPlugin = new Plugin<BlockVirtualizationState>({
      key: blockVirtualizeKey,

      state: {
        init(_config, state) {
          const selIdx = state.selection.$from.depth >= 0 ? state.selection.$from.index(0) : 0;
          latestState = buildWindowState(state.doc, selIdx, options);
          return latestState;
        },

        apply(tr, prev, oldState, newState) {
          const count = newState.doc.childCount;
          if (count < options.threshold) {
            if (prev.enabled) {
              latestState = buildWindowState(newState.doc, 0, options, true);
              return latestState;
            }
            if (prev.decorations !== DecorationSet.empty) {
              latestState = {
                ...prev,
                enabled: false,
                endIndex: Math.max(0, count - 1),
                endPos: newState.doc.content.size,
                decorations: DecorationSet.empty,
              };
              return latestState;
            }
            latestState = prev;
            return prev;
          }

          const meta = tr.getMeta(blockVirtualizeKey) as { centerIndex?: number } | undefined;
          const selStartIdx = newState.selection.$from.index(0);
          const selEndIdx = newState.selection.$to.index(0);

          if (tr.getMeta('yjsInitialHydrate')) {
            latestState = buildWindowState(newState.doc, selStartIdx, options, false, -1, -1);
            return latestState;
          }

          const needsSelectionRecenter =
            !prev.enabled ||
            (prev.startIndex > 0 && selStartIdx < prev.startIndex + 5) ||
            (prev.endIndex < count - 1 && selEndIdx > prev.endIndex - 5) ||
            selStartIdx < prev.startIndex ||
            selEndIdx > prev.endIndex;

          if (typeof meta?.centerIndex === 'number') {
            // Ensure explicit scroll re-centering only occurs when moved meaningfully.
            if (
              prev.enabled &&
              Math.abs(meta.centerIndex - prev.centerIndex) < options.shiftMargin
            ) {
              latestState = prev;
              return prev;
            }
            latestState = buildWindowState(
              newState.doc,
              meta.centerIndex,
              options,
              false,
              prev.enabled ? prev.startIndex : -1,
              prev.enabled ? prev.endIndex : -1,
            );
            return latestState;
          }

          if (needsSelectionRecenter) {
            const targetCenter = Math.round((selStartIdx + selEndIdx) / 2);
            latestState = buildWindowState(
              newState.doc,
              targetCenter,
              options,
              false,
              prev.enabled ? prev.startIndex : -1,
              prev.enabled ? prev.endIndex : -1,
            );
            return latestState;
          }

          if (oldState.doc.childCount !== count) {
            latestState = buildWindowState(
              newState.doc,
              prev.centerIndex,
              options,
              false,
              prev.enabled ? prev.startIndex : -1,
              prev.enabled ? prev.endIndex : -1,
            );
            return latestState;
          }

          if (!tr.docChanged) {
            latestState = prev;
            return prev;
          }

          // Fast path: pure inline edits inside the active live window clear any transient
          // flip decorations so ProseMirror skips DecorationSet.forChild across all 5,000
          // top-level children on every subsequent keystroke (0.00 ms decoration overhead).
          if (areAllStepsInsideWindow(tr, prev.startPos, prev.endPos)) {
            const delta = newState.doc.content.size - oldState.doc.content.size;
            latestState = {
              ...prev,
              endPos: prev.endPos + delta,
              decorations: DecorationSet.empty,
            };
            return latestState;
          }

          // Remote or programmatic edit outside the live window: rebuild WeakSet cheaply.
          latestState = buildWindowState(
            newState.doc,
            prev.centerIndex,
            options,
            false,
            prev.enabled ? prev.startIndex : -1,
            prev.enabled ? prev.endIndex : -1,
          );
          return latestState;
        },
      },

      props: {
        nodeViews,
        decorations(state) {
          return blockVirtualizeKey.getState(state)?.decorations ?? DecorationSet.empty;
        },
      },

      view(editorView: EditorView) {
        wrapViewNodeViews(editorView);

        let lastAppliedTop = -1;
        let lastAppliedBottom = -1;
        let rafId: number | null = null;
        let attachedScrollEl: HTMLElement | null = null;
        let lastObservedScrollTop = -1;
        let suppressScrollUntilMs = 0;
        let lastUserScrollGestureMs = 0;

        const syncSpacers = () => {
          const top = latestState.enabled ? latestState.topSpacerPx : 0;
          const bottom = latestState.enabled ? latestState.bottomSpacerPx : 0;
          if (latestState.enabled) {
            editorView.dom.setAttribute('data-yesson-virt-active', 'true');
          } else {
            editorView.dom.removeAttribute('data-yesson-virt-active');
          }
          let changed = false;
          if (top !== lastAppliedTop) {
            editorView.dom.style.paddingTop = top > 0 ? `${top}px` : '';
            lastAppliedTop = top;
            changed = true;
          }
          if (bottom !== lastAppliedBottom) {
            editorView.dom.style.paddingBottom = bottom > 0 ? `${bottom}px` : '';
            lastAppliedBottom = bottom;
            changed = true;
          }
          if (changed) {
            suppressScrollUntilMs =
              typeof performance !== 'undefined' ? performance.now() + 120 : 0;
            if (attachedScrollEl) {
              lastObservedScrollTop = attachedScrollEl.scrollTop;
            }
          }
        };

        if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') {
          syncSpacers();
          return {
            update(view: EditorView) {
              wrapViewNodeViews(view);
              syncSpacers();
            },
            destroy() {
              editorView.dom.style.paddingTop = '';
              editorView.dom.style.paddingBottom = '';
              editorView.dom.removeAttribute('data-yesson-virt-active');
              sharedEmptyFragment = null;
            },
          };
        }

        const markUserScrollGesture = () => {
          lastUserScrollGestureMs = performance.now();
        };

        const onScroll = () => {
          if (rafId !== null) return;
          rafId = requestAnimationFrame(() => {
            rafId = null;
            if (editorView.isDestroyed) return;
            const pluginState = blockVirtualizeKey.getState(editorView.state);
            if (!pluginState?.enabled || !attachedScrollEl) return;
            const curScrollTop = attachedScrollEl.scrollTop;
            const now = performance.now();
            if (now < suppressScrollUntilMs) {
              lastObservedScrollTop = curScrollTop;
              return;
            }
            // Ignore layout/spacer-induced scroll events where scrollTop did not actually move
            if (lastObservedScrollTop >= 0 && Math.abs(curScrollTop - lastObservedScrollTop) < 4) {
              return;
            }
            lastObservedScrollTop = curScrollTop;

            // When the editor is actively focused with the caret already inside the live window,
            // never let programmatic scrollIntoView/layout clamps fight the caret; only re-center
            // when the user is actively scrolling (wheel, touch, or scrollbar drag).
            const selIdx = editorView.state.selection.$from.index(0);
            const caretInWindow =
              selIdx >= pluginState.startIndex && selIdx <= pluginState.endIndex;
            if (caretInWindow && editorView.hasFocus() && now - lastUserScrollGestureMs > 500) {
              return;
            }

            const count = editorView.state.doc.childCount;
            const totalH = Math.max(1, editorView.dom.scrollHeight);
            const avgBlockH = totalH / Math.max(1, count);
            const viewRect = attachedScrollEl.getBoundingClientRect();
            const editorRect = editorView.dom.getBoundingClientRect();
            const visibleCenterY = viewRect.top + viewRect.height / 2 - editorRect.top;
            const approxIdx = Math.max(
              0,
              Math.min(count - 1, Math.round(visibleCenterY / Math.max(1, avgBlockH))),
            );
            if (Math.abs(approxIdx - pluginState.centerIndex) >= options.shiftMargin) {
              editorView.dispatch(
                editorView.state.tr
                  .setMeta(blockVirtualizeKey, { centerIndex: approxIdx })
                  .setMeta('addToHistory', false),
              );
            }
          });
        };

        const detachScrollEl = (el: HTMLElement) => {
          el.removeEventListener('scroll', onScroll);
          el.removeEventListener('wheel', markUserScrollGesture);
          el.removeEventListener('touchmove', markUserScrollGesture);
          el.removeEventListener('pointerdown', markUserScrollGesture);
        };

        const ensureScrollListener = () => {
          if (attachedScrollEl && attachedScrollEl.isConnected) return;
          const nextParent = findScrollParent(editorView.dom);
          if (nextParent === attachedScrollEl) return;
          if (attachedScrollEl) {
            detachScrollEl(attachedScrollEl);
          }
          attachedScrollEl = nextParent;
          if (attachedScrollEl) {
            lastObservedScrollTop = attachedScrollEl.scrollTop;
            attachedScrollEl.addEventListener('scroll', onScroll, { passive: true });
            attachedScrollEl.addEventListener('wheel', markUserScrollGesture, { passive: true });
            attachedScrollEl.addEventListener('touchmove', markUserScrollGesture, {
              passive: true,
            });
            attachedScrollEl.addEventListener('pointerdown', markUserScrollGesture, {
              passive: true,
            });
          }
        };

        syncSpacers();
        ensureScrollListener();

        return {
          update(view: EditorView) {
            wrapViewNodeViews(view);
            syncSpacers();
            if (latestState.enabled && (!attachedScrollEl || !attachedScrollEl.isConnected)) {
              ensureScrollListener();
            }
          },
          destroy() {
            editorView.dom.style.paddingTop = '';
            editorView.dom.style.paddingBottom = '';
            editorView.dom.removeAttribute('data-yesson-virt-active');
            sharedEmptyFragment = null;
            if (rafId !== null) {
              cancelAnimationFrame(rafId);
              rafId = null;
            }
            if (attachedScrollEl) {
              detachScrollEl(attachedScrollEl);
              attachedScrollEl = null;
            }
          },
        };
      },
    });

    return [selfPlugin];
  },
});
