import { createYessonSchema, populateYDocFromJson, type JSONContent, type Y } from '@yesson/editor';

/**
 * Seeds a database row page's Y.Doc `'prosemirror'` XmlFragment once if it is
 * genuinely empty and has not already been seeded.
 *
 * Regression guard for P-M07-04: previously App.tsx read `ydoc.getXmlFragment('default')`
 * while TipTap Collaboration binds to `'prosemirror'`, causing every row re-open to
 * overwrite/duplicate user edits.
 */
export function seedRowYDocIfEmpty(
  ydoc: Y.Doc,
  initialBodyBlocks: readonly JSONContent[] | undefined,
): boolean {
  if (!initialBodyBlocks || initialBodyBlocks.length === 0) return false;
  const meta = ydoc.getMap<unknown>('meta');
  if (meta.get('seeded') === true) return false;
  const xml = ydoc.getXmlFragment('prosemirror');
  if (xml.length > 0) {
    meta.set('seeded', true);
    return false;
  }
  populateYDocFromJson(
    ydoc,
    createYessonSchema(),
    {
      type: 'doc',
      content: [...initialBodyBlocks],
    },
    'prosemirror',
  );
  meta.set('seeded', true);
  return true;
}
