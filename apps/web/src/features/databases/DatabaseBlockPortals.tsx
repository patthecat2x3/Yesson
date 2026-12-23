import type { Editor } from '@yesson/editor';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ClientPermissionLevel } from '../../types/collaboration';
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
  workspaceId?: string;
  apiBaseUrl?: string;
  permissionLevel?: ClientPermissionLevel;
  isOffline?: boolean | undefined;
  activePeekRowId?: string | null;
  onClosePeek?: (() => void) | undefined;
  onExpandFullPage?: ((collectionId: string) => void) | undefined;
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
  workspaceId = '',
  apiBaseUrl = '',
  permissionLevel = 'full_access',
  isOffline = false,
  activePeekRowId = null,
  onClosePeek,
  onExpandFullPage,
  onOpenRowPage,
}: DatabaseBlockPortalsProps) {
  const [portals, setPortals] = useState<MountedDatabasePortal[]>([]);

  useEffect(() => {
    const syncPortals = (event?: { transaction?: Editor['state']['tr'] }) => {
      if (editor.isDestroyed) return;
      const tr = event?.transaction;
      if (tr && !tr.docChanged) return;
      if (tr && tr.steps.length === 1) {
        const stepJson = tr.steps[0]?.toJSON() as
          | {
              stepType?: string;
              slice?: { openStart?: number; openEnd?: number; content?: Array<{ type?: string }> };
            }
          | undefined;
        if (
          stepJson?.stepType === 'replace' &&
          !stepJson.slice?.openStart &&
          !stepJson.slice?.openEnd &&
          stepJson.slice?.content?.length === 1 &&
          stepJson.slice.content[0]?.type === 'text'
        ) {
          return;
        }
      }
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
      setPortals((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
    };

    syncPortals();
    editor.on('update', syncPortals);
    return () => {
      editor.off('update', syncPortals);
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
            workspaceId={workspaceId}
            apiBaseUrl={apiBaseUrl}
            collectionId={p.collectionId}
            mode={p.mode}
            linkedBlockId={p.linkedBlockId}
            people={people}
            startOfWeek={startOfWeek}
            permissionLevel={permissionLevel}
            isOffline={isOffline}
            activePeekRowId={activePeekRowId}
            onClosePeek={onClosePeek}
            onExpandFullPage={onExpandFullPage}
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
