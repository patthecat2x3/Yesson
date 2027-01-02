import type { Editor } from '@yesson/editor';
import { useEffect, useRef } from 'react';

/**
 * Calls `onSettled` once after mounting and again shortly after the editor's blocks may have
 * changed or moved, including off-screen blocks entering the page. Waiting keeps typing free of
 * layout work.
 */
export function useEditorSettled(
  editor: Editor | null,
  onSettled: (docChanged: boolean) => void,
  delayMs = 150,
): void {
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let timer: number | null = null;
    let docChanged = false;
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      docChanged ||= transaction.docChanged;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const changed = docChanged;
        docChanged = false;
        if (!editor.isDestroyed) onSettledRef.current(changed);
      }, delayMs);
    };
    onSettledRef.current(true);
    editor.on('transaction', onTransaction);
    return () => {
      editor.off('transaction', onTransaction);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [editor, delayMs]);
}
