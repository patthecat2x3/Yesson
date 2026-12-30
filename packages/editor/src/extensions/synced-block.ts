import { type Editor, type JSONContent, mergeAttributes, Node } from '@tiptap/core';
import { Fragment, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import * as Y from 'yjs';

export interface SyncedBlockAttributes {
  syncGroupId: string;
  isOriginal: boolean;
  sourcePageId: string | null;
}

export const syncedBlockPluginKey = new PluginKey('yessonSyncedBlock');
const SYNCED_REMOTE_META = 'yessonSyncedRemoteUpdate';

interface SyncedGroupEntry {
  syncGroupId: string;
  ydoc: Y.Doc;
  contentMap: Y.Map<string>;
  unsynced: boolean;
  subscribers: Set<SyncedGroupSubscriber>;
}

interface SyncedGroupSubscriber {
  editorId: string;
  onRemoteContent: (jsonNodes: JSONContent[]) => void;
  onUnsyncAll: () => void;
}

/**
 * Live shared Yjs sub-doc registry for Synced Blocks across multiple pages/editors (SDD-01 §2.4).
 * Each `syncGroupId` owns a dedicated `Y.Doc` sub-document whose updates propagate live
 * to every subscribed editor (and optionally across browser tabs via `BroadcastChannel`).
 * Guards against `BroadcastChannel: Channel is closed` errors on unmount/destroy (P-M07-03).
 */
export const DEFAULT_MAX_IDLE_SYNCED_GROUPS = 8;

export class SyncedBlockRegistry {
  private readonly groups = new Map<string, SyncedGroupEntry>();
  private readonly channelName: string;
  private readonly maxIdleGroups: number;
  private channel: BroadcastChannel | null = null;
  private closed = false;

  constructor(channelName = 'yesson-synced-blocks', options?: { maxIdleGroups?: number }) {
    this.channelName = channelName;
    this.maxIdleGroups = Math.max(0, options?.maxIdleGroups ?? DEFAULT_MAX_IDLE_SYNCED_GROUPS);
    // Lazily initialize BroadcastChannel on first subscribe/publish so importing
    // @yesson/editor in Node.js never leaves a referenced MessagePort pinning the event loop (BUG-011).
  }

  private initChannel(): void {
    if (this.channel || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(this.channelName);
    // In Node.js, unref() ensures an idle cross-tab BroadcastChannel never blocks process exit.
    const maybeNodeChannel = channel as BroadcastChannel & { unref?: () => void };
    if (typeof maybeNodeChannel.unref === 'function') {
      maybeNodeChannel.unref();
    }
    this.channel = channel;
    this.channel.onmessage = (event: MessageEvent) => {
      if (this.closed) return;
      const msg = event.data as
        | { type: 'update'; syncGroupId: string; update: number[]; senderId: string }
        | { type: 'unsync-all'; syncGroupId: string; senderId: string }
        | undefined;
      if (!msg) return;
      if (msg.type === 'update') {
        const entry = this.getOrCreateGroup(msg.syncGroupId);
        Y.applyUpdate(entry.ydoc, new Uint8Array(msg.update), `broadcast:${msg.senderId}`);
        const raw = entry.contentMap.get('contentJson');
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as JSONContent[];
            for (const sub of entry.subscribers) {
              if (sub.editorId !== msg.senderId) {
                sub.onRemoteContent(parsed);
              }
            }
          } catch {
            // ignore malformed broadcast
          }
        }
      } else if (msg.type === 'unsync-all') {
        const entry = this.groups.get(msg.syncGroupId);
        if (entry) {
          entry.unsynced = true;
          for (const sub of entry.subscribers) {
            if (sub.editorId !== msg.senderId) {
              sub.onUnsyncAll();
            }
          }
        }
      }
    };
  }

  private safePostMessage(payload: unknown): void {
    if (this.closed || !this.channel) return;
    try {
      this.channel.postMessage(payload);
    } catch {
      // Channel closed externally or during unload — detach cleanly without console error
      this.closed = true;
      this.channel = null;
    }
  }

  getOrCreateGroup(syncGroupId: string): SyncedGroupEntry {
    let entry = this.groups.get(syncGroupId);
    if (entry) {
      // Refresh LRU order on access
      this.groups.delete(syncGroupId);
      this.groups.set(syncGroupId, entry);
      return entry;
    }
    const ydoc = new Y.Doc();
    const contentMap = ydoc.getMap<string>('syncedContent');
    entry = {
      syncGroupId,
      ydoc,
      contentMap,
      unsynced: false,
      subscribers: new Set(),
    };
    this.groups.set(syncGroupId, entry);
    this.evictExcessIdleGroups();
    return entry;
  }

  private evictExcessIdleGroups(
    keepGroupIds?: ReadonlySet<string>,
    cap = this.maxIdleGroups,
  ): void {
    let idleCount = 0;
    for (const entry of this.groups.values()) {
      if (entry.subscribers.size === 0 && !keepGroupIds?.has(entry.syncGroupId)) {
        idleCount += 1;
      }
    }
    if (idleCount <= cap) return;
    for (const [id, entry] of this.groups) {
      if (idleCount <= cap) break;
      if (entry.subscribers.size === 0 && !keepGroupIds?.has(id)) {
        this.groups.delete(id);
        entry.ydoc.destroy();
        idleCount -= 1;
      }
    }
  }

  /**
   * Destroys all 0-subscriber synced block sub-docs (except any explicitly pinned IDs such as
   * the active `copiedSyncGroupId` clipboard reference) to prevent unbounded memory growth (PERF-004).
   */
  pruneIdleGroups(keepGroupIds?: ReadonlySet<string>): number {
    let pruned = 0;
    for (const [id, entry] of this.groups) {
      if (entry.subscribers.size === 0 && !keepGroupIds?.has(id)) {
        this.groups.delete(id);
        entry.ydoc.destroy();
        pruned += 1;
      }
    }
    return pruned;
  }

  getGroupCount(): number {
    return this.groups.size;
  }

  subscribe(syncGroupId: string, subscriber: SyncedGroupSubscriber): () => void {
    // Recover cleanly if React StrictMode remounts an editor after an unmount destroy()
    if (this.closed) {
      this.closed = false;
    }
    this.initChannel();
    const entry = this.getOrCreateGroup(syncGroupId);
    entry.subscribers.add(subscriber);
    return () => {
      entry.subscribers.delete(subscriber);
      if (entry.subscribers.size === 0) {
        if (entry.unsynced) {
          this.groups.delete(syncGroupId);
          entry.ydoc.destroy();
        } else {
          this.evictExcessIdleGroups();
        }
      }
    };
  }

  getContent(syncGroupId: string): JSONContent[] | null {
    const entry = this.groups.get(syncGroupId);
    if (!entry) return null;
    const raw = entry.contentMap.get('contentJson');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as JSONContent[];
    } catch {
      return null;
    }
  }

  getEncodedState(syncGroupId: string): Uint8Array | null {
    const entry = this.groups.get(syncGroupId);
    if (!entry) return null;
    return Y.encodeStateAsUpdate(entry.ydoc);
  }

  applyEncodedState(syncGroupId: string, state: Uint8Array, senderId = 'server'): void {
    if (this.closed) return;
    const entry = this.getOrCreateGroup(syncGroupId);
    Y.applyUpdate(entry.ydoc, state, senderId);
    const parsed = this.getContent(syncGroupId);
    if (parsed) {
      for (const sub of entry.subscribers) {
        if (sub.editorId !== senderId) {
          sub.onRemoteContent(parsed);
        }
      }
    }
  }

  publishContent(syncGroupId: string, editorId: string, content: JSONContent[]): void {
    if (this.closed) return;
    const entry = this.getOrCreateGroup(syncGroupId);
    if (entry.unsynced) return;

    const serialized = JSON.stringify(content);
    if (entry.contentMap.get('contentJson') === serialized) {
      return;
    }

    let capturedUpdate: Uint8Array | null = null;
    const onUpdate = (u: Uint8Array) => {
      capturedUpdate = u;
    };
    entry.ydoc.on('update', onUpdate);
    entry.ydoc.transact(() => {
      entry.contentMap.set('contentJson', serialized);
    }, editorId);
    entry.ydoc.off('update', onUpdate);

    for (const sub of entry.subscribers) {
      if (sub.editorId !== editorId) {
        sub.onRemoteContent(content);
      }
    }

    if (capturedUpdate) {
      this.initChannel();
      this.safePostMessage({
        type: 'update',
        syncGroupId,
        update: Array.from(capturedUpdate as Uint8Array),
        senderId: editorId,
      });
    }
  }

  unsyncAll(syncGroupId: string, senderId: string): void {
    const entry = this.groups.get(syncGroupId);
    if (!entry) return;
    entry.unsynced = true;
    for (const sub of [...entry.subscribers]) {
      if (sub.editorId !== senderId) {
        sub.onUnsyncAll();
      }
    }
    this.initChannel();
    this.safePostMessage({
      type: 'unsync-all',
      syncGroupId,
      senderId,
    });
  }

  getReferenceCount(syncGroupId: string): number {
    return this.groups.get(syncGroupId)?.subscribers.size ?? 0;
  }

  destroy(): void {
    this.closed = true;
    if (this.channel) {
      try {
        this.channel.onmessage = null;
        this.channel.close();
      } catch {
        // ignore double-close
      }
      this.channel = null;
    }
    for (const entry of this.groups.values()) {
      entry.ydoc.destroy();
    }
    this.groups.clear();
  }
}

export const defaultSyncedBlockRegistry = new SyncedBlockRegistry();

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    syncedBlock: {
      insertSyncedBlock: (options?: {
        syncGroupId?: string;
        isOriginal?: boolean;
        sourcePageId?: string | null;
        initialContent?: JSONContent[];
      }) => ReturnType;
      unsyncBlockAt: (pos: number) => ReturnType;
      unsyncAllByGroupId: (syncGroupId: string) => ReturnType;
    };
  }
}

function serializeChildren(node: ProseMirrorNode): JSONContent[] {
  const result: JSONContent[] = [];
  node.forEach((child) => {
    result.push(child.toJSON() as JSONContent);
  });
  return result;
}

function unwrapSyncedBlocksByGroupId(editor: Editor, syncGroupId: string): void {
  const { state } = editor;
  const targets: Array<{ pos: number; size: number; content: Fragment }> = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'syncedBlock' && node.attrs['syncGroupId'] === syncGroupId) {
      targets.push({ pos, size: node.nodeSize, content: node.content });
      return false;
    }
    return true;
  });
  if (targets.length === 0) return;

  const tr = state.tr;
  for (let i = targets.length - 1; i >= 0; i -= 1) {
    const t = targets[i]!;
    tr.replaceWith(t.pos, t.pos + t.size, t.content);
  }
  tr.setMeta(SYNCED_REMOTE_META, true);
  editor.view.dispatch(tr);
}

/**
 * Synced Block (`div[data-type="synced-block"]`) with live shared Yjs sub-doc propagation
 * across pages, hover-only coral outline + floating pill portal slot, BroadcastChannel
 * close safety, and O(1) dirty-subtree tracking (SDD-01 §2.4, P-M07-03).
 */
export const SyncedBlockNode = Node.create<{ registry: SyncedBlockRegistry }>({
  name: 'syncedBlock',
  group: 'block',
  content: 'block+',
  defining: true,

  addOptions() {
    return {
      registry: defaultSyncedBlockRegistry,
    };
  },

  addAttributes() {
    return {
      syncGroupId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-sync-group-id'),
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-sync-group-id': String(attrs['syncGroupId'] ?? ''),
        }),
      },
      isOriginal: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-sync-original') !== 'false',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-sync-original': String(Boolean(attrs['isOriginal'] ?? true)),
        }),
      },
      sourcePageId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-source-page-id'),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['sourcePageId'] ? { 'data-source-page-id': String(attrs['sourcePageId']) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="synced-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'synced-block',
        class: 'yesson-synced-block',
      }),
      0,
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'synced-block');
      dom.className = 'yesson-synced-block';
      const fallbackPortalId = `synced:${String(node.attrs['blockId'] || createUuidV7())}`;
      dom.setAttribute('data-synced-portal-id', fallbackPortalId);

      const pillSlot = document.createElement('div');
      pillSlot.className = 'yesson-synced-pill-slot';
      pillSlot.contentEditable = 'false';

      const contentDOM = document.createElement('div');
      contentDOM.className = 'yesson-synced-body';

      dom.appendChild(pillSlot);
      dom.appendChild(contentDOM);

      const syncDom = (n: ProseMirrorNode) => {
        const blockId = n.attrs['blockId'] as string | null | undefined;
        const gid = String(n.attrs['syncGroupId'] ?? '');
        const isOriginal = Boolean(n.attrs['isOriginal'] ?? true);
        const sourcePageId = n.attrs['sourcePageId'] as string | null | undefined;

        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
          dom.setAttribute('data-synced-portal-id', `synced:${blockId}`);
        }
        dom.setAttribute('data-sync-group-id', gid);
        dom.setAttribute('data-sync-original', String(isOriginal));
        if (sourcePageId) dom.setAttribute('data-source-page-id', sourcePageId);
        else dom.removeAttribute('data-source-page-id');

        const textColor = n.attrs['blockTextColor'] as string | null | undefined;
        if (textColor && textColor !== 'default')
          dom.setAttribute('data-block-text-color', textColor);
        else dom.removeAttribute('data-block-text-color');

        const bgColor = n.attrs['blockBackgroundColor'] as string | null | undefined;
        if (bgColor && bgColor !== 'default_background')
          dom.setAttribute('data-block-bg-color', bgColor);
        else dom.removeAttribute('data-block-bg-color');
      };

      syncDom(node);

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type.name !== 'syncedBlock') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (mutation.target === pillSlot || pillSlot.contains(mutation.target)) {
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
    const registry = this.options.registry;
    return {
      insertSyncedBlock:
        (options = {}) =>
        ({ commands }) => {
          const syncGroupId = options.syncGroupId ?? createUuidV7();
          const isOriginal = options.isOriginal ?? !options.syncGroupId;
          const existingContent = options.initialContent ??
            registry.getContent(syncGroupId) ?? [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: [],
              },
            ];

          return commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              syncGroupId,
              isOriginal,
              sourcePageId: options.sourcePageId ?? null,
            },
            content: existingContent,
          });
        },

      unsyncBlockAt:
        (pos) =>
        ({ state, tr, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            tr.replaceWith(pos, pos + node.nodeSize, node.content);
          }
          return true;
        },

      unsyncAllByGroupId:
        (syncGroupId) =>
        ({ tr, dispatch, editor }) => {
          if (dispatch) {
            tr.setMeta('preventDispatch', true);
            unwrapSyncedBlocksByGroupId(editor, syncGroupId);
            const callerEditorId = (this.storage as { editorId?: string } | undefined)?.editorId;
            registry.unsyncAll(syncGroupId, callerEditorId ?? `unsync-${createUuidV7()}`);
          }
          return true;
        },
    };
  },

  addStorage() {
    return {
      editorId: createUuidV7(),
    };
  },

  addProseMirrorPlugins() {
    const registry = this.options.registry;
    const editorRef = this.editor;
    const editorId = (this.storage as { editorId: string }).editorId;

    return [
      new Plugin({
        key: syncedBlockPluginKey,
        view(editorView) {
          const unsubscribers = new Map<string, () => void>();
          const lastSerialized = new Map<string, string>();
          // O(1) immutable ProseMirror Fragment reference cache per syncGroupId so we only
          // serialize & broadcast when a synced block's own subtree actually changed!
          const lastContentRef = new Map<string, Fragment>();

          const syncSubscriptions = () => {
            const activeGroups = new Map<string, ProseMirrorNode>();
            editorView.state.doc.descendants((node) => {
              if (node.type.name === 'syncedBlock') {
                const gid = node.attrs['syncGroupId'] as string | null;
                if (gid) {
                  activeGroups.set(gid, node);
                }
                return false;
              }
              return true;
            });

            // Unsubscribe removed groups
            for (const [gid, unsub] of unsubscribers) {
              if (!activeGroups.has(gid)) {
                unsub();
                unsubscribers.delete(gid);
                lastSerialized.delete(gid);
                lastContentRef.delete(gid);
              }
            }

            // Subscribe newly added groups
            for (const [gid, node] of activeGroups) {
              if (!unsubscribers.has(gid)) {
                const existing = registry.getContent(gid);
                const localContent = serializeChildren(node);
                if (!existing) {
                  registry.publishContent(gid, editorId, localContent);
                }
                lastSerialized.set(gid, JSON.stringify(localContent));
                lastContentRef.set(gid, node.content);

                const unsub = registry.subscribe(gid, {
                  editorId,
                  onRemoteContent: (jsonNodes) => {
                    if (editorView.isDestroyed) return;
                    const serialized = JSON.stringify(jsonNodes);
                    if (lastSerialized.get(gid) === serialized) return;
                    lastSerialized.set(gid, serialized);

                    const currentState = editorView.state;
                    const targets: Array<{ pos: number; size: number }> = [];
                    currentState.doc.descendants((n, pos) => {
                      if (n.type.name === 'syncedBlock' && n.attrs['syncGroupId'] === gid) {
                        targets.push({ pos, size: n.nodeSize });
                        return false;
                      }
                      return true;
                    });
                    if (targets.length === 0) return;

                    const pmChildren = jsonNodes.map((childJson) =>
                      ProseMirrorNode.fromJSON(currentState.schema, childJson),
                    );
                    const nextFrag = Fragment.fromArray(pmChildren);
                    const tr = currentState.tr;
                    for (let i = targets.length - 1; i >= 0; i -= 1) {
                      const t = targets[i]!;
                      tr.replaceWith(t.pos + 1, t.pos + t.size - 1, nextFrag);
                    }
                    tr.setMeta(SYNCED_REMOTE_META, true);
                    tr.setMeta('addToHistory', false);
                    editorView.dispatch(tr);
                    // Record updated content fragment so local update() won't re-publish
                    editorView.state.doc.descendants((n) => {
                      if (n.type.name === 'syncedBlock' && n.attrs['syncGroupId'] === gid) {
                        lastContentRef.set(gid, n.content);
                        return false;
                      }
                      return true;
                    });
                  },
                  onUnsyncAll: () => {
                    if (editorView.isDestroyed) return;
                    unwrapSyncedBlocksByGroupId(editorRef, gid);
                  },
                });
                unsubscribers.set(gid, unsub);
              }
            }
            return activeGroups;
          };

          syncSubscriptions();

          const isInsideSyncedBlock = (state: Editor['state']): boolean => {
            const { $from } = state.selection;
            for (let d = $from.depth; d >= 1; d -= 1) {
              if ($from.node(d).type.name === 'syncedBlock') {
                return true;
              }
            }
            return false;
          };

          return {
            update(view, prevState) {
              if (view.state.doc === prevState.doc) return;

              // O(1) fast path: skip full-document scan when zero synced blocks exist and
              // edit is strictly inline outside any synced block.
              if (
                unsubscribers.size === 0 &&
                view.state.doc.childCount === prevState.doc.childCount &&
                view.state.selection.$from.parent.isTextblock &&
                prevState.selection.$from.parent.isTextblock &&
                !isInsideSyncedBlock(view.state) &&
                !isInsideSyncedBlock(prevState)
              ) {
                return;
              }

              const activeGroups = syncSubscriptions();
              if (unsubscribers.size === 0) return;

              // Dirty-subtree check: ProseMirror Fragments are immutable, so pointer
              // equality (`node.content === lastContentRef.get(gid)`) skips JSON
              // serialization and broadcast in O(1) for every untouched synced block!
              for (const [gid, node] of activeGroups) {
                if (lastContentRef.get(gid) === node.content) {
                  continue;
                }
                lastContentRef.set(gid, node.content);
                const content = serializeChildren(node);
                const serialized = JSON.stringify(content);
                if (lastSerialized.get(gid) !== serialized) {
                  lastSerialized.set(gid, serialized);
                  registry.publishContent(gid, editorId, content);
                }
              }
            },
            destroy() {
              for (const unsub of unsubscribers.values()) {
                unsub();
              }
              unsubscribers.clear();
              lastSerialized.clear();
              lastContentRef.clear();
            },
          };
        },
      }),
    ];
  },
});
