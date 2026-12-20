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
 */
export class SyncedBlockRegistry {
  private readonly groups = new Map<string, SyncedGroupEntry>();
  private readonly channel: BroadcastChannel | null;

  constructor(channelName = 'yesson-synced-blocks') {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(channelName);
      this.channel.onmessage = (event: MessageEvent) => {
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
    } else {
      this.channel = null;
    }
  }

  getOrCreateGroup(syncGroupId: string): SyncedGroupEntry {
    let entry = this.groups.get(syncGroupId);
    if (!entry) {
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
    }
    return entry;
  }

  subscribe(syncGroupId: string, subscriber: SyncedGroupSubscriber): () => void {
    const entry = this.getOrCreateGroup(syncGroupId);
    entry.subscribers.add(subscriber);
    return () => {
      entry.subscribers.delete(subscriber);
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

    if (this.channel && capturedUpdate) {
      this.channel.postMessage({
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
    if (this.channel) {
      this.channel.postMessage({
        type: 'unsync-all',
        syncGroupId,
        senderId,
      });
    }
  }

  getReferenceCount(syncGroupId: string): number {
    return this.groups.get(syncGroupId)?.subscribers.size ?? 0;
  }

  destroy(): void {
    this.channel?.close();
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
 * across pages and `Unsync` / `Unsync all` controls (SDD-01 §2.4).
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

  addCommands() {
    const registry = this.options.registry;
    return {
      insertSyncedBlock:
        (options = {}) =>
        ({ commands }) => {
          const syncGroupId = options.syncGroupId ?? createUuidV7();
          const isOriginal = options.isOriginal ?? !options.syncGroupId;
          const existingContent =
            options.initialContent ??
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

                const unsub = registry.subscribe(gid, {
                  editorId,
                  onRemoteContent: (jsonNodes) => {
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
                    const tr = currentState.tr;
                    for (let i = targets.length - 1; i >= 0; i -= 1) {
                      const t = targets[i]!;
                      tr.replaceWith(
                        t.pos + 1,
                        t.pos + t.size - 1,
                        Fragment.fromArray(pmChildren),
                      );
                    }
                    tr.setMeta(SYNCED_REMOTE_META, true);
                    tr.setMeta('addToHistory', false);
                    editorView.dispatch(tr);
                  },
                  onUnsyncAll: () => {
                    unwrapSyncedBlocksByGroupId(editorRef, gid);
                  },
                });
                unsubscribers.set(gid, unsub);
              }
            }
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
              // O(1) fast path: skip full-document syncedBlock scans on pure inline edits
              // when this document has zero active syncedBlocks and block count is unchanged.
              // When any syncedBlock is subscribed (unsubscribers.size > 0), always inspect
              // so programmatic or remote edits outside the current caret still propagate.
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
              syncSubscriptions();

              // Publish any changed syncedBlock children to the shared Yjs sub-doc
              if (unsubscribers.size === 0) return;
              view.state.doc.descendants((node) => {
                if (node.type.name === 'syncedBlock') {
                  const gid = node.attrs['syncGroupId'] as string | null;
                  if (gid) {
                    const content = serializeChildren(node);
                    const serialized = JSON.stringify(content);
                    if (lastSerialized.get(gid) !== serialized) {
                      lastSerialized.set(gid, serialized);
                      registry.publishContent(gid, editorId, content);
                    }
                  }
                  return false;
                }
                return true;
              });
            },
            destroy() {
              for (const unsub of unsubscribers.values()) {
                unsub();
              }
              unsubscribers.clear();
            },
          };
        },
      }),
    ];
  },
});
