import {
  applyTranslations,
  detachCopiedBlocks,
  docToMarkdown,
  type Editor,
  extractTranslatableRuns,
  insertTranslationBelow,
  type JSONContent,
  readTranslationTarget,
  replaceWithTranslation,
  stopYjsUndoCapturing,
  type TranslatableRun,
  type TranslationTarget,
} from '@yesson/editor';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { TranslationPreviewModal } from '../components/TranslationPreviewModal';
import { useI18n } from '../lib/i18n/I18nProvider';
import { useTranslationConfig } from '../lib/translation';

type OpenTranslation = {
  /** Text as it was when the preview opened; the document may change meanwhile. */
  runs: readonly TranslatableRun[];
  nodes: readonly JSONContent[];
} & ({ scope: 'selection' | 'block' } | { scope: 'page'; title: string });

export interface UsePageTranslationInput {
  editor: Editor | null;
  pageId: string;
  title: string;
  /** False when the page is locked, read-only, or edits are made as suggestions. */
  canApply: boolean;
  onCreateTranslatedCopy?: ((title: string, content: JSONContent[]) => void) | undefined;
  showToast: (message: string) => void;
}

export interface PageTranslation {
  /** Only true when an administrator turned translation on for this workspace. */
  enabled: boolean;
  translateRange: (range: { from: number; to: number }) => void;
  translateBlocks: (blockIds: readonly string[]) => void;
  translatePage: () => void;
  modal: ReactNode;
}

/** Inline content, from a selection inside one paragraph, has no block of its own. */
function toDocument(nodes: readonly JSONContent[]): JSONContent {
  const isInline = nodes.some((node) => node.type === 'text');
  return {
    type: 'doc',
    content: isInline ? [{ type: 'paragraph', content: [...nodes] }] : [...nodes],
  };
}

/** Translates part of a page or all of it, and applies the result where the person chooses. */
export function usePageTranslation({
  editor,
  pageId,
  title,
  canApply,
  onCreateTranslatedCopy,
  showToast,
}: UsePageTranslationInput): PageTranslation {
  const { t } = useI18n();
  const config = useTranslationConfig();
  const enabled = config?.enabled === true;
  const [open, setOpen] = useState<OpenTranslation | null>(null);
  const targetRef = useRef<TranslationTarget | null>(null);

  const close = useCallback(() => {
    targetRef.current = null;
    setOpen(null);
  }, []);
  useEffect(() => close, [close, editor, pageId]);

  // Other people may type while the preview is open: keep pointing at the same text.
  useEffect(() => {
    if (!editor || !open) return;
    const follow = ({
      transaction,
    }: {
      transaction: {
        docChanged: boolean;
        mapping: { map: (pos: number, assoc?: number) => number };
      };
    }) => {
      const target = targetRef.current;
      if (!transaction.docChanged || target?.kind !== 'range') return;
      targetRef.current = {
        kind: 'range',
        from: transaction.mapping.map(target.from, 1),
        to: transaction.mapping.map(target.to, -1),
      };
    };
    editor.on('transaction', follow);
    return () => {
      editor.off('transaction', follow);
    };
  }, [editor, open]);

  const openTarget = (scope: 'selection' | 'block', target: TranslationTarget) => {
    if (!editor || editor.isDestroyed || !enabled) return;
    const nodes = readTranslationTarget(editor.state, target) ?? [];
    const runs = extractTranslatableRuns(nodes);
    if (runs.length === 0) {
      showToast(t('translation.nothingToTranslate'));
      return;
    }
    targetRef.current = target;
    setOpen({ scope, runs, nodes });
  };

  const translatePage = useCallback(() => {
    if (!editor || editor.isDestroyed || !enabled) return;
    const nodes = editor.getJSON().content ?? [];
    const body = extractTranslatableRuns(nodes);
    if (body.length === 0 && !/\p{L}/u.test(title)) {
      showToast(t('translation.nothingToTranslate'));
      return;
    }
    const titleRun = { line: -1, lineType: 'title', text: title.trim(), losesFormatting: false };
    setOpen({ scope: 'page', title, nodes, runs: title.trim() ? [titleRun, ...body] : body });
  }, [editor, enabled, showToast, t, title]);

  const applyEdit = (command: typeof replaceWithTranslation, translations: readonly string[]) => {
    const target = targetRef.current;
    if (!editor || editor.isDestroyed || !open || !target || !canApply) return false;
    const current = extractTranslatableRuns(readTranslationTarget(editor.state, target) ?? []);
    if (
      current.length !== open.runs.length ||
      current.some((run, index) => run.text !== open.runs[index]!.text)
    ) {
      return false;
    }
    const tr = command(editor.state, target, translations);
    if (!tr) return false;
    // One Undo takes back the translation and nothing typed before it.
    stopYjsUndoCapturing(editor.state);
    editor.view.dispatch(tr);
    stopYjsUndoCapturing(editor.state);
    return true;
  };

  /** The page title is the first text of a full-page translation, unless the page has none. */
  const splitPage = (page: Extract<OpenTranslation, { scope: 'page' }>, all: readonly string[]) => {
    const hasTitle = page.runs[0]?.lineType === 'title';
    return {
      title: (hasTitle && all[0]?.trim()) || page.title,
      content: applyTranslations(page.nodes, hasTitle ? all.slice(1) : all),
    };
  };

  const copy = async (translations: readonly string[]) => {
    if (!open) return;
    let markdown: string;
    if (open.scope === 'page') {
      const page = splitPage(open, translations);
      markdown = [page.title && `# ${page.title}`, docToMarkdown(toDocument(page.content))]
        .filter(Boolean)
        .join('\n\n');
    } else {
      markdown = docToMarkdown(toDocument(applyTranslations(open.nodes, translations)));
    }
    await navigator.clipboard.writeText(markdown.trim());
  };

  const canEditTarget = canApply && open !== null && open.scope !== 'page';
  const modal =
    open && config && enabled ? (
      <TranslationPreviewModal
        scope={open.scope}
        workspaceId={config.workspace_id}
        pageId={pageId}
        runs={open.runs}
        onCopy={copy}
        onInsertBelow={
          canEditTarget
            ? (translations) => applyEdit(insertTranslationBelow, translations)
            : undefined
        }
        onReplace={
          canEditTarget
            ? (translations) => applyEdit(replaceWithTranslation, translations)
            : undefined
        }
        onCreateCopy={
          open.scope === 'page' && onCreateTranslatedCopy
            ? (translations) => {
                const page = splitPage(open, translations);
                onCreateTranslatedCopy(page.title, detachCopiedBlocks(page.content));
              }
            : undefined
        }
        onClose={close}
      />
    ) : null;

  return {
    enabled,
    translateRange: ({ from, to }) => openTarget('selection', { kind: 'range', from, to }),
    translateBlocks: (blockIds) => openTarget('block', { kind: 'blocks', blockIds }),
    translatePage,
    modal,
  };
}
