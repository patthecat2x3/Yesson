import type {
  AutomationPropertyAssignment,
  AutomationValueSpec,
  ButtonAction,
} from '@yesson/contracts';
import { Select } from '@yesson/ui';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { ClientCollection } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';

export interface ButtonActionEditorProps {
  collection: ClientCollection;
  allCollections: readonly ClientCollection[];
  actions: readonly ButtonAction[];
  onChange: (next: ButtonAction[]) => void;
  disabled?: boolean;
}

type SupportedButtonActionType =
  | 'edit_property'
  | 'add_page'
  | 'edit_pages'
  | 'send_notification'
  | 'send_webhook'
  | 'show_confirmation'
  | 'open_page';

function createDefaultButtonAction(
  type: SupportedButtonActionType,
  collection: ClientCollection,
): ButtonAction {
  const firstEditable =
    collection.properties.find(
      (p) => !p.isPrimary && p.type !== 'formula' && p.type !== 'rollup' && p.type !== 'button',
    ) ?? collection.properties[0];
  const propKey = firstEditable?.id ?? 'Name';

  switch (type) {
    case 'edit_property':
      return {
        type: 'edit_property',
        assignments: [{ property: propKey, value: { mode: 'static', value: '' } }],
      };
    case 'add_page':
      return {
        type: 'add_page',
        target_collection_id: collection.id,
        title: 'New item',
        assignments: [],
      };
    case 'edit_pages':
      return {
        type: 'edit_pages',
        target_collection_id: collection.id,
        assignments: [{ property: propKey, value: { mode: 'static', value: '' } }],
        max_pages: 100,
      };
    case 'send_notification':
      return {
        type: 'send_notification',
        recipient_ids: [],
        recipient_tokens: ['trigger_actor'],
        title: 'Button triggered',
        message: 'Row {{prop:Name}} updated.',
      };
    case 'send_webhook':
      return {
        type: 'send_webhook',
        url: 'https://example.com/webhooks/yesson',
        method: 'POST',
        secret: '',
        headers: {},
        include_row_properties: true,
        custom_payload: {},
      };
    case 'show_confirmation':
      return {
        type: 'show_confirmation',
        title: 'Are you sure?',
        message: 'Confirm to run the remaining actions.',
        confirm_label: 'Continue',
        cancel_label: 'Cancel',
      };
    case 'open_page':
      return {
        type: 'open_page',
        target: 'new_page',
        peek: 'side',
      };
  }
}

export function ButtonActionEditor({
  collection,
  allCollections,
  actions,
  onChange,
  disabled = false,
}: ButtonActionEditorProps) {
  const { t } = useI18n();
  const editableProps = collection.properties.filter(
    (p) => p.type !== 'formula' && p.type !== 'rollup' && p.type !== 'button',
  );

  const updateAt = (index: number, next: ButtonAction) => {
    onChange(actions.map((a, i) => (i === index ? next : a)));
  };

  const removeAt = (index: number) => {
    onChange(actions.filter((_, i) => i !== index));
  };

  const moveAt = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= actions.length) return;
    const copy = [...actions];
    const [item] = copy.splice(index, 1);
    if (!item) return;
    copy.splice(target, 0, item);
    onChange(copy);
  };

  const allRowOptions = allCollections.flatMap((col) =>
    col.rows.map((r) => ({
      id: r.id,
      label: `${col.title || t('common.database')} / ${r.title || t('common.untitled')}`,
    })),
  );

  return (
    <div data-testid="button-action-editor" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('common.stepsCount', { count: actions.length })}
        </span>
        <Select
          aria-label={t('databases.addButtonStep')}
          data-testid="button-action-add-select"
          disabled={disabled}
          value=""
          placeholder={t('databases.addStep')}
          onValueChange={(nextType) => {
            if (!nextType) return;
            onChange([
              ...actions,
              createDefaultButtonAction(nextType as SupportedButtonActionType, collection),
            ]);
          }}
          options={[
            { value: 'edit_property', label: t('automations.editProperty') },
            { value: 'add_page', label: t('automations.addPageToDatabase') },
            { value: 'edit_pages', label: t('automations.editPagesInDatabase') },
            { value: 'send_notification', label: t('automations.sendNotification') },
            { value: 'send_webhook', label: t('automations.sendWebhook') },
            { value: 'show_confirmation', label: t('databases.showConfirmation') },
            { value: 'open_page', label: t('inbox.openPage') },
          ]}
          className="h-7 min-w-[140px] text-[11px]"
        />
      </div>

      {actions.length === 0 && (
        <div
          className="rounded-[6px] border border-dashed px-2.5 py-2 text-[11px]"
          style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
        >
          {t('databases.noStepsConfiguredYetAddA')}
        </div>
      )}

      <div className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
        {actions.map((action, idx) => (
          <div
            key={idx}
            data-testid={`button-action-item-${idx}`}
            className="space-y-1.5 rounded-[6px] border p-2 text-[11px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold capitalize" style={{ color: 'var(--yesson-text)' }}>
                {idx + 1}. {action.type.replace(/_/g, ' ')}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label={t('databases.moveStepUp')}
                  data-testid={`button-action-move-up-${idx}`}
                  disabled={disabled || idx === 0}
                  onClick={() => moveAt(idx, -1)}
                  className="rounded p-0.5 yesson-hover disabled:opacity-30 cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={t('databases.moveStepDown')}
                  data-testid={`button-action-move-down-${idx}`}
                  disabled={disabled || idx === actions.length - 1}
                  onClick={() => moveAt(idx, 1)}
                  className="rounded p-0.5 yesson-hover disabled:opacity-30 cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={t('databases.removeStep')}
                  data-testid={`button-action-remove-${idx}`}
                  disabled={disabled}
                  onClick={() => removeAt(idx)}
                  className="rounded p-0.5 yesson-hover disabled:opacity-30 cursor-pointer"
                  style={{ color: 'var(--yesson-danger)' }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>

            {action.type === 'edit_property' && (
              <div className="space-y-1.5">
                {action.assignments.map((asgn, aIdx) => {
                  const patchAssignment = (patch: Partial<AutomationPropertyAssignment>) => {
                    updateAt(idx, {
                      ...action,
                      assignments: action.assignments.map((item, j) =>
                        j === aIdx ? { ...item, ...patch } : item,
                      ),
                    });
                  };
                  return (
                    <div key={aIdx} className="space-y-1">
                      <div className="flex items-center gap-1">
                        <Select
                          aria-label={t('automations.targetProperty')}
                          data-testid={`button-action-edit-prop-${idx}-${aIdx}`}
                          disabled={disabled}
                          value={asgn.property}
                          onValueChange={(val) => patchAssignment({ property: val })}
                          options={editableProps.map((p) => ({ value: p.id, label: p.name }))}
                          className="h-6 min-w-0 flex-1 text-[11px]"
                        />
                        <Select
                          aria-label={t('automations.valueMode')}
                          data-testid={`button-action-edit-mode-${idx}-${aIdx}`}
                          disabled={disabled}
                          value={asgn.value.mode}
                          onValueChange={(rawMode) => {
                            const mode = rawMode as AutomationValueSpec['mode'];
                            const nextSpec: AutomationValueSpec =
                              mode === 'dynamic'
                                ? { mode: 'dynamic', token: 'today' }
                                : mode === 'formula'
                                  ? { mode: 'formula', expression: 'prop("Points") * 2' }
                                  : { mode: 'static', value: '' };
                            patchAssignment({ value: nextSpec });
                          }}
                          options={[
                            { value: 'static', label: t('databases.static') },
                            { value: 'dynamic', label: t('databases.dynamic') },
                            { value: 'formula', label: t('databases.propertyType.formula') },
                          ]}
                          className="h-6 min-w-[82px] text-[11px]"
                        />
                        <button
                          type="button"
                          aria-label={t('databases.removeAssignment')}
                          disabled={disabled || action.assignments.length <= 1}
                          onClick={() =>
                            updateAt(idx, {
                              ...action,
                              assignments: action.assignments.filter((_, j) => j !== aIdx),
                            })
                          }
                          className="rounded p-0.5 disabled:opacity-30 cursor-pointer"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      {asgn.value.mode === 'dynamic' ? (
                        <Select
                          aria-label={t('automations.dynamicToken')}
                          disabled={disabled}
                          value={asgn.value.token}
                          onValueChange={(val) =>
                            patchAssignment({
                              value: {
                                mode: 'dynamic',
                                token: val as 'now' | 'today' | 'trigger_actor' | 'trigger_page',
                              },
                            })
                          }
                          options={[
                            { value: 'now', label: '@now' },
                            { value: 'today', label: '@today' },
                            { value: 'trigger_actor', label: '@trigger_actor' },
                            { value: 'trigger_page', label: '@trigger_page' },
                          ]}
                          className="h-6 w-full text-[11px]"
                        />
                      ) : asgn.value.mode === 'formula' ? (
                        <input
                          data-testid={`button-action-edit-val-${idx}-${aIdx}`}
                          disabled={disabled}
                          value={asgn.value.expression}
                          onChange={(e) =>
                            patchAssignment({
                              value: { mode: 'formula', expression: e.target.value },
                            })
                          }
                          placeholder='prop("Points") * 2'
                          className="h-6 w-full rounded border px-1.5 font-mono text-[11px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border-strong)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      ) : (
                        <input
                          data-testid={`button-action-edit-val-${idx}-${aIdx}`}
                          disabled={disabled}
                          value={String(asgn.value.value ?? '')}
                          onChange={(e) =>
                            patchAssignment({
                              value: { mode: 'static', value: e.target.value },
                            })
                          }
                          placeholder={t('automations.value')}
                          className="h-6 w-full rounded border px-1.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border-strong)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const used = new Set(action.assignments.map((a) => a.property));
                    const nextProp = editableProps.find((p) => !used.has(p.id)) ?? editableProps[0];
                    updateAt(idx, {
                      ...action,
                      assignments: [
                        ...action.assignments,
                        {
                          property: nextProp?.id ?? 'Name',
                          value: { mode: 'static', value: '' },
                        },
                      ],
                    });
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
                  style={{ color: 'var(--yesson-accent)' }}
                >
                  <Plus className="h-3 w-3" /> {t('automations.addProperty')}
                </button>
              </div>
            )}

            {action.type === 'add_page' && (
              <div className="space-y-1.5">
                <Select
                  aria-label={t('automations.targetDatabase')}
                  disabled={disabled}
                  value={action.target_collection_id ?? collection.id}
                  onValueChange={(val) => updateAt(idx, { ...action, target_collection_id: val })}
                  options={allCollections.map((c) => ({
                    value: c.id,
                    label: c.title || t('databases.untitledDatabase'),
                  }))}
                  className="h-6 w-full text-[11px]"
                />
                <input
                  data-testid={`button-action-add-page-title-${idx}`}
                  disabled={disabled}
                  value={action.title ?? ''}
                  onChange={(e) => updateAt(idx, { ...action, title: e.target.value })}
                  placeholder={t('common.newPageTitle')}
                  className="h-6 w-full rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            )}

            {action.type === 'edit_pages' &&
              (() => {
                const targetCol =
                  allCollections.find(
                    (c) => c.id === (action.target_collection_id ?? collection.id),
                  ) ?? collection;
                const targetEditable = targetCol.properties.filter(
                  (p) => p.type !== 'formula' && p.type !== 'rollup' && p.type !== 'button',
                );
                return (
                  <div className="space-y-1.5">
                    <Select
                      aria-label={t('automations.targetDatabase')}
                      disabled={disabled}
                      value={action.target_collection_id ?? collection.id}
                      onValueChange={(nextColId) => {
                        const nextCol =
                          allCollections.find((c) => c.id === nextColId) ?? collection;
                        const first =
                          nextCol.properties.find(
                            (p) =>
                              !p.isPrimary &&
                              p.type !== 'formula' &&
                              p.type !== 'rollup' &&
                              p.type !== 'button',
                          ) ?? nextCol.properties[0];
                        updateAt(idx, {
                          ...action,
                          target_collection_id: nextColId,
                          assignments: [
                            {
                              property: first?.id ?? 'Name',
                              value: { mode: 'static', value: '' },
                            },
                          ],
                        });
                      }}
                      options={allCollections.map((c) => ({
                        value: c.id,
                        label: c.title || t('databases.untitledDatabase'),
                      }))}
                      className="h-6 w-full text-[11px]"
                    />
                    {action.assignments.map((asgn, aIdx) => (
                      <div key={aIdx} className="flex items-center gap-1">
                        <Select
                          aria-label={t('automations.targetProperty')}
                          disabled={disabled}
                          value={asgn.property}
                          onValueChange={(val) =>
                            updateAt(idx, {
                              ...action,
                              assignments: action.assignments.map((item, j) =>
                                j === aIdx ? { ...item, property: val } : item,
                              ),
                            })
                          }
                          options={targetEditable.map((p) => ({ value: p.id, label: p.name }))}
                          className="h-6 min-w-0 flex-1 text-[11px]"
                        />
                        <input
                          disabled={disabled}
                          value={String(
                            asgn.value.mode === 'static' ? (asgn.value.value ?? '') : '',
                          )}
                          onChange={(e) =>
                            updateAt(idx, {
                              ...action,
                              assignments: action.assignments.map((item, j) =>
                                j === aIdx
                                  ? { ...item, value: { mode: 'static', value: e.target.value } }
                                  : item,
                              ),
                            })
                          }
                          placeholder={t('automations.value')}
                          className="h-6 min-w-0 flex-1 rounded border px-1.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border-strong)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                );
              })()}

            {action.type === 'send_notification' && (
              <div className="space-y-1">
                <input
                  disabled={disabled}
                  value={action.title}
                  onChange={(e) => updateAt(idx, { ...action, title: e.target.value })}
                  placeholder={t('automations.notificationTitle')}
                  className="h-6 w-full rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <input
                  disabled={disabled}
                  value={action.message ?? ''}
                  onChange={(e) => updateAt(idx, { ...action, message: e.target.value })}
                  placeholder={t('databases.notificationMessage')}
                  className="h-6 w-full rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            )}

            {action.type === 'send_webhook' && (
              <div className="space-y-1">
                <input
                  disabled={disabled}
                  value={action.url}
                  onChange={(e) => updateAt(idx, { ...action, url: e.target.value })}
                  placeholder="https://example.com/webhook"
                  className="h-6 w-full rounded border px-1.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <input
                  type="password"
                  disabled={disabled}
                  value={action.secret ?? ''}
                  onChange={(e) => updateAt(idx, { ...action, secret: e.target.value })}
                  placeholder={t('databases.hmacSha256SecretOptional')}
                  className="h-6 w-full rounded border px-1.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            )}

            {action.type === 'show_confirmation' && (
              <div className="space-y-1">
                <input
                  disabled={disabled}
                  value={action.title}
                  onChange={(e) => updateAt(idx, { ...action, title: e.target.value })}
                  placeholder={t('databases.confirmationTitle')}
                  className="h-6 w-full rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <input
                  disabled={disabled}
                  value={action.message ?? ''}
                  onChange={(e) => updateAt(idx, { ...action, message: e.target.value })}
                  placeholder={t('common.confirmationMessage')}
                  className="h-6 w-full rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            )}

            {action.type === 'open_page' && (
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-1">
                  <Select
                    aria-label={t('databases.openPageTarget')}
                    data-testid={`button-action-open-target-${idx}`}
                    disabled={disabled}
                    value={action.target === 'new_page' ? '__new_page__' : (action.page_id ?? '')}
                    onValueChange={(val) => {
                      if (val === '__new_page__') {
                        updateAt(idx, { ...action, target: 'new_page', page_id: null });
                      } else {
                        updateAt(idx, { ...action, target: 'specific', page_id: val || null });
                      }
                    }}
                    options={[
                      { value: '__new_page__', label: t('common.newPageCreatedAbove') },
                      ...allRowOptions.map((opt) => ({ value: opt.id, label: opt.label })),
                    ]}
                    className="h-6 w-full text-[11px]"
                  />
                  <Select
                    aria-label={t('databases.openPageMode')}
                    data-testid={`button-action-open-peek-${idx}`}
                    disabled={disabled}
                    value={action.peek ?? 'side'}
                    onValueChange={(val) =>
                      updateAt(idx, {
                        ...action,
                        peek: val as 'side' | 'center' | 'full',
                      })
                    }
                    options={[
                      { value: 'side', label: t('databases.sidePeek') },
                      { value: 'center', label: t('databases.centerPeek') },
                      { value: 'full', label: t('databases.fullPage') },
                    ]}
                    className="h-6 w-full text-[11px]"
                  />
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
