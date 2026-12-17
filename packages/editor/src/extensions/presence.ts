import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';
import type { Awareness } from 'y-protocols/awareness';

export const COLLABORATOR_COLORS = [
  '#2383e2',
  '#e16259',
  '#448361',
  '#d9730d',
  '#9065b0',
  '#c14c8a',
  '#cb912f',
  '#0f7b6c',
  '#5e87c9',
  '#c77d48',
] as const;

export function pickCollaboratorColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % COLLABORATOR_COLORS.length;
  return COLLABORATOR_COLORS[index]!;
}

export interface PresenceUser {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string | null;
}

export interface CollaboratorPresence {
  clientId: number;
  id: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  activeBlockId: string | null;
  hasSelection: boolean;
  isLocal: boolean;
}

export const presenceTrackingPluginKey = new PluginKey('yessonPresenceTracking');

/**
 * Converts a 6-digit hex color to an rgba string for translucent remote selection highlights.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(35, 131, 226, ${alpha})`;
}

/**
 * Builds the DOM widget for a remote collaborator's caret + floating name badge
 * rendered by `y-prosemirror`'s `yCursorPlugin`.
 */
export function buildRemoteCursorElement(user: {
  name?: string;
  color?: string;
  id?: string;
}): HTMLElement {
  const color = user.color ?? pickCollaboratorColor(user.id ?? user.name ?? 'Collaborator');
  const name = user.name?.trim() || 'Collaborator';

  const cursor = document.createElement('span');
  cursor.className = 'ProseMirror-yjs-cursor yesson-remote-cursor';
  cursor.setAttribute('data-testid', 'remote-cursor');
  cursor.setAttribute('data-user-name', name);
  cursor.style.borderColor = color;

  const label = document.createElement('span');
  label.className = 'yesson-remote-cursor-label';
  label.setAttribute('data-testid', 'remote-cursor-label');
  label.style.backgroundColor = color;
  label.textContent = name;

  cursor.appendChild(label);
  return cursor;
}

/**
 * Builds inline decoration attributes for a remote collaborator's text selection highlight
 * rendered by `y-prosemirror`'s `yCursorPlugin`.
 */
export function buildRemoteSelectionAttrs(user: {
  name?: string;
  color?: string;
  id?: string;
}): Record<string, string> {
  const color = user.color ?? pickCollaboratorColor(user.id ?? user.name ?? 'Collaborator');
  const name = user.name?.trim() || 'Collaborator';
  return {
    class: 'ProseMirror-yjs-selection yesson-remote-selection',
    'data-testid': 'remote-selection',
    'data-user-name': name,
    style: `background-color: ${hexToRgba(color, 0.24)}; border-radius: 2px;`,
  };
}

/**
 * Finds the nearest ancestor (or top-level) block's stable UUIDv7 `blockId`
 * containing the current editor selection anchor.
 */
export function findActiveBlockIdAtSelection(state: EditorState): string | null {
  const { $anchor } = state.selection;
  for (let depth = $anchor.depth; depth >= 1; depth -= 1) {
    const node = $anchor.node(depth);
    const blockId = node.attrs['blockId'];
    if (typeof blockId === 'string' && blockId.length > 0) {
      return blockId;
    }
  }
  // Fallback: check node directly after anchor if at doc level
  const after = $anchor.nodeAfter;
  if (after && typeof after.attrs['blockId'] === 'string' && after.attrs['blockId'].length > 0) {
    return after.attrs['blockId'] as string;
  }
  return null;
}

/**
 * ProseMirror plugin that publishes local collaborator identity (`user`) and
 * active block UUID (`activeBlockId`) into Yjs `Awareness` so the TopBar
 * "Viewing now" avatar stack can smoothly jump to any collaborator's active block.
 */
export function createPresenceTrackingPlugin(
  awareness: Awareness,
  user: PresenceUser | null,
): Plugin {
  return new Plugin({
    key: presenceTrackingPluginKey,
    view(editorView) {
      if (user) {
        awareness.setLocalStateField('user', {
          id: user.id,
          name: user.name,
          color: user.color,
          avatarUrl: user.avatarUrl ?? null,
        });
      }

      let lastBlockId: string | null | undefined = undefined;
      const syncActiveBlock = (state: EditorState) => {
        const blockId = findActiveBlockIdAtSelection(state);
        if (blockId !== lastBlockId) {
          lastBlockId = blockId;
          awareness.setLocalStateField('activeBlockId', blockId);
        }
      };

      syncActiveBlock(editorView.state);

      return {
        update(view) {
          syncActiveBlock(view.state);
        },
        destroy() {
          awareness.setLocalStateField('activeBlockId', null);
        },
      };
    },
  });
}

/**
 * Reads all active collaborators from a Yjs `Awareness` instance in deterministic order.
 */
export function getCollaboratorsFromAwareness(
  awareness: Awareness,
  options: { includeLocal?: boolean } = {},
): CollaboratorPresence[] {
  const includeLocal = options.includeLocal ?? false;
  const localClientId = awareness.clientID;
  const result: CollaboratorPresence[] = [];

  awareness.getStates().forEach((state, clientId) => {
    const isLocal = clientId === localClientId;
    if (isLocal && !includeLocal) {
      return;
    }
    const rawUser = state['user'] as
      | { id?: unknown; name?: unknown; color?: unknown; avatarUrl?: unknown }
      | undefined;
    if (!rawUser || typeof rawUser.name !== 'string' || rawUser.name.trim().length === 0) {
      return;
    }
    const id = typeof rawUser.id === 'string' && rawUser.id.length > 0 ? rawUser.id : String(clientId);
    const name = rawUser.name.trim();
    const color =
      typeof rawUser.color === 'string' && rawUser.color.length > 0
        ? rawUser.color
        : pickCollaboratorColor(id);
    const avatarUrl = typeof rawUser.avatarUrl === 'string' ? rawUser.avatarUrl : null;
    const activeBlockId =
      typeof state['activeBlockId'] === 'string' && state['activeBlockId'].length > 0
        ? state['activeBlockId']
        : null;
    const hasSelection = Boolean(state['cursor']);

    result.push({
      clientId,
      id,
      name,
      color,
      avatarUrl,
      activeBlockId,
      hasSelection,
      isLocal,
    });
  });

  result.sort((a, b) => {
    if (a.isLocal !== b.isLocal) return a.isLocal ? 1 : -1;
    return a.name.localeCompare(b.name) || a.clientId - b.clientId;
  });

  return result;
}
