import type { ButtonAction, ButtonInsertBlockItem } from '@yesson/contracts';
import type { Editor, JSONContent } from '@yesson/editor';
import { Dialog, Select, Tooltip } from '@yesson/ui';
import { Plus, Settings2, Trash2, X, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface ButtonTargetPageOption {
  id: string;
  title: string;
}

interface MountedButtonPortal {
  portalId: string;
  blockId: string;
  element: HTMLElement;
  label: string;
  icon: string;
  actions: ButtonAction[];
}

export interface ButtonBlockPortalsProps {
  editor: Editor;
  pageId?: string | undefined;
  pages?: readonly ButtonTargetPageOption[] | undefined;
  onOpenPage?: ((pageId: string) => void) | undefined;
  onOpenRowPage?:
    | ((
        collectionId: string,
        rowId: string,
        rowTitle: string,
        peekPreference: DatabasePeekPreference,
      ) => void)
    | undefined;
}

function parseActionsAttr(raw: string | null): ButtonAction[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ButtonAction[]) : [];
  } catch {
    return [];
  }
}

function buildJsonBlocks(items: readonly ButtonInsertBlockItem[]): JSONContent[] {
  return items.map((item): JSONContent => {
    switch (item.type) {
      case 'heading':
        return {
          type: 'heading',
          attrs: { level: item.level ?? 2 },
          content: item.text ? [{ type: 'text', text: item.text }] : [],
        };
      case 'todo':
        return {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: Boolean(item.checked) },
              content: [
                {
                  type: 'paragraph',
                  content: item.text ? [{ type: 'text', text: item.text }] : [],
                },
              ],
            },
          ],
        };
      case 'bullet':
        return {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: item.text ? [{ type: 'text', text: item.text }] : [],
                },
              ],
            },
          ],
        };
      case 'callout':
        return {
          type: 'callout',
          attrs: { icon: item.icon ?? '💡', color: 'blue' },
          content: [
            {
              type: 'paragraph',
              content: item.text ? [{ type: 'text', text: item.text }] : [],
            },
          ],
        };
      case 'divider':
        return { type: 'horizontalRule' };
      default:
        return {
          type: 'paragraph',
          content: item.text ? [{ type: 'text', text: item.text }] : [],
        };
    }
  });
}

function findButtonBlockPos(
  editor: Editor,
  blockId: string,
): { pos: number; nodeSize: number } | null {
  let found: { pos: number; nodeSize: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'buttonBlock' && String(node.attrs['blockId'] ?? '') === blockId) {
      found = { pos, nodeSize: node.nodeSize };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Discovers ProseMirror `buttonBlock` NodeView containers and portals interactive
 * `/button` controls, confirmation dialogs, and action configuration modals into them.
 */
export function ButtonBlockPortals({
  editor,
  pageId,
  pages = [],
  onOpenPage,
  onOpenRowPage,
}: ButtonBlockPortalsProps) {
  const { t } = useI18n();
  const store = useDatabaseStore();
  const [portals, setPortals] = useState<MountedButtonPortal[]>([]);
  const [editingPortal, setEditingPortal] = useState<MountedButtonPortal | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftIcon, setDraftIcon] = useState('⚡');
  const [draftActions, setDraftActions] = useState<ButtonAction[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [flashByBlock, setFlashByBlock] = useState<Record<string, string>>({});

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
      const nodes = root.querySelectorAll<HTMLElement>('[data-button-portal-id]');
      const next: MountedButtonPortal[] = [];
      nodes.forEach((el) => {
        const portalId = el.getAttribute('data-button-portal-id') ?? '';
        const blockId = el.getAttribute('data-block-id') ?? '';
        const label = el.getAttribute('data-label') ?? 'Click me';
        const icon = el.getAttribute('data-icon') ?? '⚡';
        const actions = parseActionsAttr(el.getAttribute('data-actions'));
        if (!portalId) return;
        next.push({ portalId, blockId, element: el, label, icon, actions });
      });
      setPortals((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
    };

    syncPortals();
    editor.on('update', syncPortals);
    return () => {
      editor.off('update', syncPortals);
    };
  }, [editor]);

  const runActionsFromIndex = async (
    portal: MountedButtonPortal,
    actions: readonly ButtonAction[],
    startIndex: number,
    lastCreated: { collectionId: string; rowId: string; title: string } | null = null,
  ) => {
    let createdRef = lastCreated;
    let hadFailure = false;

    const flushServerBatch = async (batch: ButtonAction[]) => {
      if (batch.length === 0) return;
      const normalizedBatch: ButtonAction[] = batch.map((act) => {
        if (act.type === 'add_page' || act.type === 'edit_pages') {
          return {
            ...act,
            target_collection_id: act.target_collection_id ?? store.collectionList[0]?.id ?? null,
          };
        }
        return act;
      });
      const res = await store.executeButtonBlockActions(normalizedBatch, {
        pageId: pageId ?? null,
        collectionId: store.collectionList[0]?.id ?? null,
      });
      if (res.status === 'failed') {
        hadFailure = true;
      }
      if (res.createdPageIds.length > 0) {
        const lastAddPage = [...normalizedBatch].reverse().find((a) => a.type === 'add_page');
        const targetColId =
          (lastAddPage && lastAddPage.type === 'add_page'
            ? lastAddPage.target_collection_id
            : null) ??
          store.collectionList[0]?.id ??
          '';
        const lastCreatedId = res.createdPageIds[res.createdPageIds.length - 1]!;
        if (targetColId) {
          createdRef = {
            collectionId: targetColId,
            rowId: lastCreatedId,
            title:
              lastAddPage && lastAddPage.type === 'add_page'
                ? lastAddPage.title || 'Untitled'
                : 'Untitled',
          };
        }
      }
      if (res.openPageId) {
        if (createdRef && res.openPageId === createdRef.rowId && onOpenRowPage) {
          onOpenRowPage(
            createdRef.collectionId,
            createdRef.rowId,
            createdRef.title,
            res.openPagePeek ?? 'side',
          );
        } else {
          const matchingCol = store.collectionList.find((c) =>
            c.rows.some((r) => r.id === res.openPageId),
          );
          const matchingRow = matchingCol?.rows.find((r) => r.id === res.openPageId);
          if (matchingCol && matchingRow && onOpenRowPage) {
            onOpenRowPage(
              matchingCol.id,
              matchingRow.id,
              matchingRow.title || 'Untitled',
              res.openPagePeek ?? 'side',
            );
          } else if (onOpenPage) {
            onOpenPage(res.openPageId);
          }
        }
      }
    };

    let pendingServerBatch: ButtonAction[] = [];

    for (let i = startIndex; i < actions.length; i++) {
      const action = actions[i]!;

      if (action.type === 'show_confirmation') {
        await flushServerBatch(pendingServerBatch);
        pendingServerBatch = [];
        setPendingConfirm({
          title: action.title || t('editor.areYouSure'),
          message: action.message || t('editor.confirmToContinueRunningThisButton'),
          confirmLabel: action.confirm_label || t('editor.continue'),
          cancelLabel: action.cancel_label || t('common.cancel'),
          onConfirm: () => {
            setPendingConfirm(null);
            void runActionsFromIndex(portal, actions, i + 1, createdRef);
          },
        });
        return;
      }

      if (action.type === 'insert_blocks') {
        await flushServerBatch(pendingServerBatch);
        pendingServerBatch = [];
        const loc = findButtonBlockPos(editor, portal.blockId);
        if (loc) {
          const insertPos = action.position === 'above' ? loc.pos : loc.pos + loc.nodeSize;
          const content = buildJsonBlocks(action.blocks);
          editor.chain().focus().insertContentAt(insertPos, content).run();
        }
        continue;
      }

      if (action.type === 'open_page' && pendingServerBatch.length === 0) {
        const targetId =
          action.target === 'new_page'
            ? (createdRef?.rowId ?? action.page_id ?? null)
            : (action.page_id ?? null);
        if (targetId) {
          if (createdRef && targetId === createdRef.rowId && onOpenRowPage) {
            onOpenRowPage(
              createdRef.collectionId,
              createdRef.rowId,
              createdRef.title,
              action.peek ?? 'side',
            );
          } else if (onOpenPage) {
            onOpenPage(targetId);
          }
        }
        continue;
      }

      pendingServerBatch.push(action);
    }

    await flushServerBatch(pendingServerBatch);

    setFlashByBlock((prev) => ({
      ...prev,
      [portal.portalId]: hadFailure ? t('databases.error') : t('editor.done'),
    }));
    setTimeout(() => {
      setFlashByBlock((prev) => {
        const copy = { ...prev };
        delete copy[portal.portalId];
        return copy;
      });
    }, 1200);
  };

  const openConfig = (portal: MountedButtonPortal) => {
    setEditingPortal(portal);
    setDraftLabel(portal.label);
    setDraftIcon(portal.icon);
    setDraftActions(portal.actions.map((a) => ({ ...a })));
  };

  const saveConfig = () => {
    if (!editingPortal) return;
    const loc = findButtonBlockPos(editor, editingPortal.blockId);
    if (loc) {
      editor.commands.updateButtonBlock(
        {
          label: draftLabel.trim() || 'Click me',
          icon: draftIcon.trim() || '⚡',
          actions: draftActions,
        },
        loc.pos,
      );
    }
    setEditingPortal(null);
  };

  const addDraftAction = (type: ButtonAction['type']) => {
    const firstColId = store.collectionList[0]?.id ?? null;
    switch (type) {
      case 'insert_blocks':
        setDraftActions((prev) => [
          ...prev,
          {
            type: 'insert_blocks',
            position: 'below',
            blocks: [{ type: 'todo', text: 'New checklist item', checked: false }],
          },
        ]);
        break;
      case 'show_confirmation':
        setDraftActions((prev) => [
          ...prev,
          {
            type: 'show_confirmation',
            title: 'Confirm action',
            message: 'Are you sure you want to continue?',
            confirm_label: 'Continue',
            cancel_label: 'Cancel',
          },
        ]);
        break;
      case 'add_page':
        setDraftActions((prev) => [
          ...prev,
          {
            type: 'add_page',
            target_collection_id: firstColId,
            title: 'New item',
            assignments: [],
          },
        ]);
        break;
      case 'open_page':
        setDraftActions((prev) => [
          ...prev,
          {
            type: 'open_page',
            target: 'new_page',
            peek: 'side',
          },
        ]);
        break;
      default:
        break;
    }
  };

  return (
    <>
      {portals.map((portal) =>
        createPortal(
          <div key={portal.portalId} className="group/btn my-1.5 inline-flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`editor-button-block-${portal.blockId}`}
              onClick={() => void runActionsFromIndex(portal, portal.actions, 0)}
              className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium shadow-2xs transition yesson-hover hover:border-[var(--yesson-accent)] active:scale-[0.98] cursor-pointer"
              style={{
                borderColor: 'var(--yesson-border-strong)',
                backgroundColor: 'var(--yesson-bg-elevated)',
                color: 'var(--yesson-text)',
              }}
            >
              {portal.icon ? (
                <span>{portal.icon}</span>
              ) : (
                <Zap className="h-3.5 w-3.5" style={{ color: 'var(--yesson-status-warn-fg)' }} />
              )}
              <span>{flashByBlock[portal.portalId] ?? portal.label}</span>
            </button>
            <Tooltip content={t('editor.configureButtonActions')} side="bottom">
              <button
                type="button"
                data-testid={`editor-button-config-${portal.blockId}`}
                onClick={() => openConfig(portal)}
                aria-label={t('editor.configureButtonActions')}
                className="rounded p-1 opacity-0 transition-opacity group-hover/btn:opacity-100 focus-visible:opacity-100 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>,
          portal.element,
          portal.portalId,
        ),
      )}

      {/* Confirmation Dialog (@yesson/ui portal Dialog) */}
      <Dialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        title={pendingConfirm?.title ?? t('databases.confirmAction')}
        data-testid="button-confirmation-dialog"
        className="max-w-sm p-5"
      >
        {pendingConfirm && (
          <>
            <h3 className="text-sm font-semibold">{pendingConfirm.title}</h3>
            <p className="mt-1.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {pendingConfirm.message}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="rounded-[6px] border px-3 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {pendingConfirm.cancelLabel}
              </button>
              <button
                type="button"
                data-testid="button-confirm-continue-btn"
                onClick={pendingConfirm.onConfirm}
                className="rounded-[6px] px-3 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </>
        )}
      </Dialog>

      {/* Button Block Config Modal (@yesson/ui Dialog & Select + Page/DB target pickers) */}
      <Dialog
        open={editingPortal !== null}
        onOpenChange={(open) => {
          if (!open) setEditingPortal(null);
        }}
        title={t('editor.configureButton')}
        data-testid="button-config-modal"
        className="flex max-h-[82vh] max-w-lg flex-col"
      >
        {editingPortal && (
          <>
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <span className="text-sm font-semibold">{t('editor.configureButton')}</span>
              <button
                type="button"
                onClick={() => setEditingPortal(null)}
                className="rounded p-1 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label
                    className="mb-1 block text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('share.icon')}
                  </label>
                  <input
                    value={draftIcon}
                    onChange={(e) => setDraftIcon(e.target.value)}
                    className="w-full rounded-[6px] border px-2 py-1 text-center outline-none focus:border-[#2383e2]"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
                <div className="col-span-3">
                  <label
                    className="mb-1 block text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('databases.buttonLabel')}
                  </label>
                  <input
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    className="w-full rounded-[6px] border px-2 py-1 outline-none focus:border-[#2383e2]"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('common.stepsCount', { count: draftActions.length })}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => addDraftAction('insert_blocks')}
                      className="inline-flex items-center gap-0.5 rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Plus className="h-3 w-3" /> {t('editor.insertBlocks')}
                    </button>
                    <button
                      type="button"
                      onClick={() => addDraftAction('add_page')}
                      className="inline-flex items-center gap-0.5 rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Plus className="h-3 w-3" /> {t('editor.addPage')}
                    </button>
                    <button
                      type="button"
                      onClick={() => addDraftAction('show_confirmation')}
                      className="inline-flex items-center gap-0.5 rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Plus className="h-3 w-3" /> {t('databases.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => addDraftAction('open_page')}
                      className="inline-flex items-center gap-0.5 rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Plus className="h-3 w-3" /> {t('inbox.openPage')}
                    </button>
                  </div>
                </div>

                {draftActions.map((act, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-[7px] border p-2.5"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium capitalize">
                        {idx + 1}. {act.type.replace('_', ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraftActions((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded p-0.5 hover:text-[var(--yesson-danger)] cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {act.type === 'insert_blocks' && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <Select
                          value={act.position}
                          onValueChange={(nextVal) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'insert_blocks'
                                  ? { ...item, position: nextVal as 'below' | 'above' }
                                  : item,
                              ),
                            )
                          }
                          options={[
                            { value: 'below', label: t('editor.belowButton') },
                            { value: 'above', label: t('editor.aboveButton') },
                          ]}
                        />
                        <input
                          value={act.blocks[0]?.text ?? ''}
                          onChange={(e) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'insert_blocks'
                                  ? {
                                      ...item,
                                      blocks: [
                                        {
                                          ...(item.blocks[0] ?? { type: 'paragraph' }),
                                          text: e.target.value,
                                        },
                                      ],
                                    }
                                  : item,
                              ),
                            )
                          }
                          placeholder={t('editor.blockText')}
                          className="col-span-2 rounded-[6px] border px-2 py-1 outline-none focus:border-[#2383e2]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      </div>
                    )}
                    {act.type === 'add_page' && (
                      <div className="space-y-1.5">
                        <Select
                          value={act.target_collection_id ?? ''}
                          onValueChange={(nextColId) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'add_page'
                                  ? { ...item, target_collection_id: nextColId || null }
                                  : item,
                              ),
                            )
                          }
                          placeholder={t('editor.selectTargetDatabase')}
                          ariaLabel={t('automations.targetDatabase')}
                          options={store.collectionList.map((col) => ({
                            value: col.id,
                            label: col.title || t('databases.untitledDatabase'),
                          }))}
                          className="w-full"
                        />
                        <input
                          value={act.title ?? ''}
                          onChange={(e) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'add_page'
                                  ? { ...item, title: e.target.value }
                                  : item,
                              ),
                            )
                          }
                          placeholder={t('common.newPageTitle')}
                          className="w-full rounded-[6px] border px-2 py-1 outline-none focus:border-[#2383e2]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      </div>
                    )}
                    {act.type === 'open_page' && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <Select
                          value={act.target === 'new_page' ? '__new_page__' : (act.page_id ?? '')}
                          onValueChange={(val) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'open_page'
                                  ? val === '__new_page__'
                                    ? { ...item, target: 'new_page' as const, page_id: undefined }
                                    : { ...item, target: 'specific' as const, page_id: val }
                                  : item,
                              ),
                            )
                          }
                          placeholder={t('editor.selectTargetPage')}
                          ariaLabel={t('editor.targetPage')}
                          options={[
                            { value: '__new_page__', label: t('common.newPageCreatedAbove') },
                            ...pages.map((p) => ({ value: p.id, label: p.title || 'Untitled' })),
                          ]}
                        />
                        <Select
                          value={act.peek ?? 'side'}
                          onValueChange={(val) =>
                            setDraftActions((prev) =>
                              prev.map((item, i) =>
                                i === idx && item.type === 'open_page'
                                  ? { ...item, peek: val as 'side' | 'center' | 'full' }
                                  : item,
                              ),
                            )
                          }
                          ariaLabel={t('editor.openMode')}
                          options={[
                            { value: 'side', label: t('databases.sidePeek') },
                            { value: 'center', label: t('databases.centerPeek') },
                            { value: 'full', label: t('databases.fullPage') },
                          ]}
                        />
                      </div>
                    )}
                    {act.type === 'show_confirmation' && (
                      <input
                        value={act.message ?? ''}
                        onChange={(e) =>
                          setDraftActions((prev) =>
                            prev.map((item, i) =>
                              i === idx && item.type === 'show_confirmation'
                                ? { ...item, message: e.target.value }
                                : item,
                            ),
                          )
                        }
                        placeholder={t('common.confirmationMessage')}
                        className="w-full rounded-[6px] border px-2 py-1 outline-none focus:border-[#2383e2]"
                        style={{
                          backgroundColor: 'var(--yesson-bg)',
                          borderColor: 'var(--yesson-border)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div
              className="flex justify-end gap-2 border-t px-4 py-3"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <button
                type="button"
                onClick={() => setEditingPortal(null)}
                className="rounded-[6px] border px-3 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={saveConfig}
                className="rounded-[6px] px-3 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('editor.saveButton')}
              </button>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
