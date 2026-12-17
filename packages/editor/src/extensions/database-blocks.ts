import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';

export interface InlineDatabaseAttributes {
  collectionId: string;
  title: string;
  blockId?: string | null;
}

export interface LinkedDatabaseAttributes {
  collectionId: string;
  linkedBlockId: string;
  title: string;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    inlineDatabase: {
      insertInlineDatabase: (attrs?: Partial<InlineDatabaseAttributes>) => ReturnType;
      updateInlineDatabase: (attrs: Partial<InlineDatabaseAttributes>, pos?: number) => ReturnType;
    };
    linkedDatabase: {
      insertLinkedDatabase: (attrs?: Partial<LinkedDatabaseAttributes>) => ReturnType;
      updateLinkedDatabase: (attrs: Partial<LinkedDatabaseAttributes>, pos?: number) => ReturnType;
    };
  }
}

function createDatabasePortalNodeView(kind: 'inline' | 'linked') {
  return ({ node }: { node: { attrs: Record<string, unknown> } }) => {
    const dom = document.createElement('div');
    const dataType = kind === 'inline' ? 'inline-database' : 'linked-database';
    const collectionId = String(node.attrs['collectionId'] ?? '');
    const linkedBlockId = String(node.attrs['linkedBlockId'] ?? '');
    const title = String(node.attrs['title'] ?? 'Untitled Database');
    const blockId = String(node.attrs['blockId'] ?? '');
    const portalId =
      kind === 'linked'
        ? `linked:${linkedBlockId || blockId || collectionId}`
        : `inline:${blockId || collectionId}`;

    dom.setAttribute('data-type', dataType);
    dom.setAttribute('data-collection-id', collectionId);
    if (kind === 'linked') {
      dom.setAttribute('data-linked-block-id', linkedBlockId);
    }
    dom.setAttribute('data-title', title);
    dom.setAttribute('data-db-portal-id', portalId);
    if (blockId) {
      dom.setAttribute('data-block-id', blockId);
    }
    dom.className =
      kind === 'inline' ? 'yesson-inline-database-block' : 'yesson-linked-database-block';
    dom.contentEditable = 'false';

    return {
      dom,
      update(updatedNode: { type: { name: string }; attrs: Record<string, unknown> }) {
        const expectedName = kind === 'inline' ? 'inlineDatabase' : 'linkedDatabase';
        if (updatedNode.type.name !== expectedName) return false;
        const nextCollectionId = String(updatedNode.attrs['collectionId'] ?? '');
        const nextLinkedId = String(updatedNode.attrs['linkedBlockId'] ?? '');
        const nextTitle = String(updatedNode.attrs['title'] ?? 'Untitled Database');
        const nextBlockId = String(updatedNode.attrs['blockId'] ?? '');
        const nextPortalId =
          kind === 'linked'
            ? `linked:${nextLinkedId || nextBlockId || nextCollectionId}`
            : `inline:${nextBlockId || nextCollectionId}`;
        dom.setAttribute('data-collection-id', nextCollectionId);
        if (kind === 'linked') {
          dom.setAttribute('data-linked-block-id', nextLinkedId);
        }
        dom.setAttribute('data-title', nextTitle);
        dom.setAttribute('data-db-portal-id', nextPortalId);
        if (nextBlockId) {
          dom.setAttribute('data-block-id', nextBlockId);
        }
        return true;
      },
      stopEvent: () => true,
      ignoreMutation: () => true,
    };
  };
}

/**
 * Notion-style Inline Database block (`div[data-type="inline-database"]`).
 * Renders live via React portal in `apps/web` while staying pure & serializable in ProseMirror/Yjs.
 */
export const InlineDatabaseNode = Node.create({
  name: 'inlineDatabase',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      collectionId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-collection-id') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-collection-id': String(attributes['collectionId'] ?? ''),
        }),
      },
      title: {
        default: 'Untitled Database',
        parseHTML: (element) => element.getAttribute('data-title') ?? 'Untitled Database',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-title': String(attributes['title'] ?? 'Untitled Database'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="inline-database"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const title = String(node.attrs['title'] ?? 'Untitled Database');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'inline-database',
        class: 'yesson-inline-database-block',
      }),
      ['span', { class: 'yesson-database-block-title' }, title],
    ];
  },

  addNodeView() {
    if (typeof document === 'undefined') {
      return null as unknown as ReturnType<NonNullable<typeof this.parent>>;
    }
    return createDatabasePortalNodeView('inline');
  },

  addCommands() {
    return {
      insertInlineDatabase:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent([
            {
              type: this.name,
              attrs: {
                collectionId: attrs.collectionId || createUuidV7(),
                title: attrs.title ?? 'Untitled Database',
                blockId: attrs.blockId ?? createUuidV7(),
              },
            },
            { type: 'paragraph' },
          ]),
      updateInlineDatabase:
        (attrs: Partial<InlineDatabaseAttributes>, targetPos?: number) =>
        ({ state, dispatch }) => {
          const pos = typeof targetPos === 'number' ? targetPos : state.selection.from;
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
          }
          return true;
        },
    };
  },
});

/**
 * Notion-style Linked View of Database block (`div[data-type="linked-database"]`).
 * References an existing collection by `collectionId` while maintaining its own
 * independent view tabs via `linkedBlockId`.
 */
export const LinkedDatabaseNode = Node.create({
  name: 'linkedDatabase',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      collectionId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-collection-id') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-collection-id': String(attributes['collectionId'] ?? ''),
        }),
      },
      linkedBlockId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-linked-block-id') ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-linked-block-id': String(attributes['linkedBlockId'] ?? ''),
        }),
      },
      title: {
        default: 'Linked Database',
        parseHTML: (element) => element.getAttribute('data-title') ?? 'Linked Database',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-title': String(attributes['title'] ?? 'Linked Database'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="linked-database"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const title = String(node.attrs['title'] ?? 'Linked Database');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'linked-database',
        class: 'yesson-linked-database-block',
      }),
      ['span', { class: 'yesson-database-block-title' }, `↗ ${title}`],
    ];
  },

  addNodeView() {
    if (typeof document === 'undefined') {
      return null as unknown as ReturnType<NonNullable<typeof this.parent>>;
    }
    return createDatabasePortalNodeView('linked');
  },

  addCommands() {
    return {
      insertLinkedDatabase:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent([
            {
              type: this.name,
              attrs: {
                collectionId: attrs.collectionId ?? '',
                linkedBlockId: attrs.linkedBlockId || createUuidV7(),
                title: attrs.title ?? 'Linked Database',
                blockId: attrs.blockId ?? createUuidV7(),
              },
            },
            { type: 'paragraph' },
          ]),
      updateLinkedDatabase:
        (attrs: Partial<LinkedDatabaseAttributes>, targetPos?: number) =>
        ({ state, dispatch }) => {
          const pos = typeof targetPos === 'number' ? targetPos : state.selection.from;
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
          }
          return true;
        },
    };
  },
});
