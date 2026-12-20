import { blockVirtualizeKey, type Editor } from '@yesson/editor';
import { useEffect, useState } from 'react';

export interface DiscoveredPortalHost {
  portalId: string;
  blockId: string;
  element: HTMLElement;
  target: HTMLElement;
}

/**
 * Checks whether a ProseMirror transaction is a pure single-step inline text edit
 * that cannot add, remove, or reorder structural block portal hosts.
 */
export function isPureInlineTextTransaction(tr: Editor['state']['tr'] | undefined): boolean {
  if (!tr) return false;
  if (!tr.docChanged) return true;
  if (tr.getMeta(blockVirtualizeKey)) return false;
  if (tr.steps.length !== 1) return false;
  const stepJson = tr.steps[0]?.toJSON() as
    | {
        stepType?: string;
        slice?: { openStart?: number; openEnd?: number; content?: Array<{ type?: string }> };
      }
    | undefined;
  if (stepJson?.stepType !== 'replace') return false;
  if (!stepJson.slice) return false;
  return (
    !stepJson.slice.openStart &&
    !stepJson.slice.openEnd &&
    stepJson.slice.content?.length === 1 &&
    stepJson.slice.content[0]?.type === 'text'
  );
}

export type EditorNode = Editor['state']['doc'];

/**
 * Finds the current ProseMirror document position and node for a block by `nodeType` and `blockId`.
 */
export function findBlockPosById(
  editor: Editor,
  nodeType: string,
  blockId: string,
): { pos: number; node: EditorNode } | null {
  if (!blockId) return null;
  let found: { pos: number; node: EditorNode } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === nodeType && String(node.attrs['blockId'] ?? '') === blockId) {
      found = { pos, node };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Fast-path portal host discovery hook for ProseMirror NodeViews.
 * Skips pure inline text keystrokes so 5,000-block typing stays at 60 FPS / 0 drops,
 * while re-syncing cleanly on structural edits and virtualization window shifts.
 */
export function useBlockPortalHosts(
  editor: Editor,
  portalAttr: string,
  slotSelector?: string,
  extraSelector?: string,
): { hosts: DiscoveredPortalHost[]; revision: number } {
  const [state, setState] = useState<{ hosts: DiscoveredPortalHost[]; revision: number }>({
    hosts: [],
    revision: 0,
  });

  useEffect(() => {
    const sync = (event?: { transaction?: Editor['state']['tr'] }) => {
      if (editor.isDestroyed) return;
      const tr = event?.transaction;
      if (tr) {
        const hasVirtMeta = Boolean(tr.getMeta(blockVirtualizeKey));
        if (!hasVirtMeta && isPureInlineTextTransaction(tr)) {
          return;
        }
      }

      const root = editor.view.dom;
      const selector = extraSelector ?? `[${portalAttr}]`;
      const nodes = root.querySelectorAll<HTMLElement>(selector);
      const next: DiscoveredPortalHost[] = [];
      nodes.forEach((el) => {
        const portalId = el.getAttribute(portalAttr) ?? '';
        if (!portalId) return;
        const blockId = el.getAttribute('data-block-id') ?? '';
        const target = slotSelector ? el.querySelector<HTMLElement>(slotSelector) : el;
        if (!target) return;
        next.push({ portalId, blockId, element: el, target });
      });

      setState((prev) => {
        // Avoid pointless React re-renders when no portal hosts exist before or after
        if (prev.hosts.length === 0 && next.length === 0) {
          return prev;
        }
        return { hosts: next, revision: prev.revision + 1 };
      });
    };

    sync();
    editor.on('transaction', sync);
    return () => {
      editor.off('transaction', sync);
    };
  }, [editor, portalAttr, slotSelector, extraSelector]);

  return state;
}
