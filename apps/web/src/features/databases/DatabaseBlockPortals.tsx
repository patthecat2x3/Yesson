import type { Editor } from '@yesson/editor';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WorkspacePerson } from '../../types/inbox';
import { DatabaseViewContainer } from './DatabaseViewContainer';
import type { DatabasePeekPreference } from './types';

interface MountedDatabasePortal {
  portalId: string;
  element: HTMLElement;
  mode: 'inline' | 'linked';
  collectionId: string;
  linkedBlockId: string | null;
}

export interface DatabaseBlockPortalsProps {
  editor: Editor;
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  onOpenRowPage?:
    | ((
        collectionId: string,
        rowId: string,
        rowTitle: string,
        peekPreference: DatabasePeekPreference,
      ) => void)
    | undefined;
}

/**
 * Discovers ProseMirror `inlineDatabase` and `linkedDatabase` NodeView containers
 * and portals live `<DatabaseViewContainer>` components directly into them.
 */
export function DatabaseBlockPortals({
  editor,
  people,
  startOfWeek = 'monday',
  onOpenRowPage,
}: DatabaseBlockPortalsProps) {
  const [portals, setPortals] = useState<MountedDatabasePortal[]>([]);

  useEffect(() => {
    const syncPortals = () => {
      if (editor.isDestroyed) return;
      const root = editor.view.dom;
      const nodes = root.querySelectorAll<HTMLElement>('[data-db-portal-id]');
      const next: MountedDatabasePortal[] = [];
      nodes.forEach((el) => {
        const portalId = el.getAttribute('data-db-portal-id') ?? '';
        const dataType = el.getAttribute('data-type');
        const collectionId = el.getAttribute('data-collection-id') ?? '';
        const linkedBlockId = el.getAttribute('data-linked-block-id') || null;
        if (!portalId || (dataType !== 'inline-database' && dataType !== 'linked-database')) {
          return;
        }
        next.push({
          portalId,
          element: el,
          mode: dataType === 'linked-database' ? 'linked' : 'inline',
          collectionId,
          linkedBlockId,
        });
      });
      setPortals(next);
    };

    syncPortals();
    editor.on('update', syncPortals);
    editor.on('transaction', syncPortals);
    return () => {
      editor.off('update', syncPortals);
      editor.off('transaction', syncPortals);
    };
  }, [editor]);

  const handleBindLinkedSource = (
    linkedBlockId: string | null,
    targetCollectionId: string,
    title: string,
  ) => {
    if (editor.isDestroyed) return;
    let foundPos: number | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (
        node.type.name === 'linkedDatabase' &&
        (linkedBlockId ? node.attrs['linkedBlockId'] === linkedBlockId : !node.attrs['collectionId'])
      ) {
        foundPos = pos;
        return false;
      }
      return true;
    });
    if (foundPos !== null) {
      editor.commands.updateLinkedDatabase(
        { collectionId: targetCollectionId, title },
        foundPos,
      );
    }
  };

  return (
    <>
      {portals.map((p) =>
        createPortal(
          <DatabaseViewContainer
            key={p.portalId}
            collectionId={p.collectionId}
            mode={p.mode}
            linkedBlockId={p.linkedBlockId}
            people={people}
            startOfWeek={startOfWeek}
            onSelectLinkedSource={(colId, title) =>
              handleBindLinkedSource(p.linkedBlockId, colId, title)
            }
            onOpenRowPage={onOpenRowPage}
          />,
          p.element,
          p.portalId,
        ),
      )}
    </>
  );
}
