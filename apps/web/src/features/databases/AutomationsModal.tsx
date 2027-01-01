import type {
  AutomationAction,
  AutomationConditionOperator,
  AutomationPropertyAssignment,
  AutomationRule,
  AutomationRunLog,
  AutomationTrigger,
  AutomationValueSpec,
} from '@yesson/contracts';
import { Button, Dialog, Select, Tooltip } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Lock,
  Pencil,
  Plus,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatTime } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { Translate } from '../../lib/i18n/types';
import type { ClientCollection } from './types';

export interface AutomationsModalProps {
  collection: ClientCollection;
  allCollections: readonly ClientCollection[];
  onClose: () => void;
  onRefresh?: (() => void | Promise<void>) | undefined;
  onCreateRule: (input: {
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: AutomationTrigger;
    actions: AutomationAction[];
  }) => unknown | Promise<unknown>;
  onUpdateRule: (
    ruleId: string,
    patch: Partial<
      Pick<AutomationRule, 'name' | 'description' | 'enabled' | 'trigger' | 'actions'>
    >,
  ) => unknown | Promise<unknown>;
  onDeleteRule: (ruleId: string) => unknown | Promise<unknown>;
}

type ModalTab = 'rules' | 'logs';

function summarizeTrigger(
  trigger: AutomationTrigger,
  collection: ClientCollection,
  t: Translate,
): string {
  if (trigger.type === 'page_added') return t('automations.whenAPageIsAdded');
  if (trigger.type === 'status_changed') {
    const prop = trigger.property_id
      ? collection.properties.find(
          (p) => p.id === trigger.property_id || p.name === trigger.property_id,
        )
      : collection.properties.find((p) => p.type === 'status');
    const name = prop?.name ?? t('common.status');
    if (trigger.to_value)
      return t('automations.whenNameChangesToToValue', { name, to_value: trigger.to_value });
    if (trigger.to_group)
      return t('automations.whenNameMovesToToGroup', {
        name,
        to_group: t(`automations.statusGroup.${trigger.to_group}`),
      });
    return t('automations.whenNameChanges', { name });
  }
  const prop = trigger.property_id
    ? collection.properties.find(
        (p) => p.id === trigger.property_id || p.name === trigger.property_id,
      )
    : null;
  const label = prop ? prop.name : t('automations.anyProperty');
  const cond = trigger.condition;
  if (cond && cond.operator !== 'any') {
    return t('automations.whenLabelIsEditedOperatorValue', {
      label,
      operator: t(`automations.operator.${cond.operator}`),
      value: cond.value !== undefined ? ` ${String(cond.value)}` : '',
    });
  }
  return t('automations.whenLabelIsEdited', { label });
}

function summarizeAction(action: AutomationAction, t: Translate): string {
  switch (action.type) {
    case 'edit_property':
      return t('automations.editCountPropertyIes', { count: action.assignments.length });
    case 'add_page':
      return t('automations.addPageTitle', { title: action.title || t('common.untitled') });
    case 'edit_pages':
      return t('automations.editPagesInDatabase');
    case 'send_notification':
      return t('automations.sendNotificationTitle', { title: action.title });
    case 'send_webhook':
      return t('automations.sendSignedWebhookUrl', { url: action.url });
  }
}

function createDefaultAction(
  type: AutomationAction['type'],
  collection: ClientCollection,
  t: Translate,
): AutomationAction {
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
        title: t('automations.newAutomatedPageToday'),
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
        title: t('automations.automationTriggered'),
        message: t('automations.pagePropNameWasUpdated'),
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
  }
}

export function AutomationsModal({
  collection,
  allCollections,
  onClose,
  onRefresh,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
}: AutomationsModalProps) {
  const { formatPrefs, t } = useI18n();
  const [tab, setTab] = useState<ModalTab>('rules');
  const [editingRuleId, setEditingRuleId] = useState<string | 'new' | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    void Promise.resolve(onRefreshRef.current?.()).catch(() => undefined);
  }, [collection.id]);

  // Builder form state
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<AutomationTrigger['type']>('page_added');
  const [triggerPropId, setTriggerPropId] = useState<string>('');
  const [triggerCondOp, setTriggerCondOp] = useState<AutomationConditionOperator>('any');
  const [triggerCondVal, setTriggerCondVal] = useState<string>('');
  const [statusToValue, setStatusToValue] = useState<string>('');
  const [statusToGroup, setStatusToGroup] = useState<'' | 'to_do' | 'in_progress' | 'complete'>('');
  const [actions, setActions] = useState<AutomationAction[]>([]);

  const rules = collection.automations ?? [];
  const runLogs: readonly AutomationRunLog[] = collection.automationRunLogs ?? [];

  const startNewRule = () => {
    setErrorMessage(null);
    setEditingRuleId('new');
    setName(t('automations.newAutomation'));
    setTriggerType('page_added');
    setTriggerPropId('');
    setTriggerCondOp('any');
    setTriggerCondVal('');
    setStatusToValue('');
    setStatusToGroup('');
    setActions([createDefaultAction('edit_property', collection, t)]);
  };

  const startEditRule = (rule: AutomationRule) => {
    setErrorMessage(null);
    setEditingRuleId(rule.id);
    setName(rule.name);
    setTriggerType(rule.trigger.type);
    if (rule.trigger.type === 'property_edited') {
      setTriggerPropId(rule.trigger.property_id ?? '');
      setTriggerCondOp(rule.trigger.condition?.operator ?? 'any');
      setTriggerCondVal(
        rule.trigger.condition?.value !== undefined ? String(rule.trigger.condition.value) : '',
      );
    } else if (rule.trigger.type === 'status_changed') {
      setTriggerPropId(rule.trigger.property_id ?? '');
      setStatusToValue(rule.trigger.to_value ?? '');
      setStatusToGroup(rule.trigger.to_group ?? '');
    } else {
      setTriggerPropId('');
      setTriggerCondOp('any');
      setTriggerCondVal('');
    }
    setActions(
      rule.actions.map((a) =>
        a.type === 'send_webhook'
          ? {
              ...a,
              // Leave secret undefined on edit so server preserves existing encrypted secret unless user enters a new one
              secret: undefined,
            }
          : { ...a },
      ),
    );
  };

  const handleSaveRule = async () => {
    if (collection.isLocked) return;
    if (actions.length === 0) return;
    setErrorMessage(null);

    let trigger: AutomationTrigger;
    if (triggerType === 'page_added') {
      trigger = { type: 'page_added' };
    } else if (triggerType === 'status_changed') {
      trigger = {
        type: 'status_changed',
        ...(triggerPropId ? { property_id: triggerPropId } : {}),
        ...(statusToValue.trim() ? { to_value: statusToValue.trim() } : {}),
        ...(statusToGroup ? { to_group: statusToGroup } : {}),
      };
    } else {
      trigger = {
        type: 'property_edited',
        ...(triggerPropId ? { property_id: triggerPropId } : {}),
        ...(triggerCondOp !== 'any'
          ? {
              condition: {
                operator: triggerCondOp,
                ...(triggerCondVal !== '' ? { value: triggerCondVal } : {}),
              },
            }
          : {}),
      };
    }

    setSaving(true);
    try {
      if (editingRuleId === 'new') {
        await onCreateRule({
          name: name.trim() || t('automations.untitledAutomation'),
          enabled: true,
          trigger,
          actions,
        });
      } else if (editingRuleId) {
        await onUpdateRule(editingRuleId, {
          name: name.trim() || t('automations.untitledAutomation'),
          trigger,
          actions,
        });
      }
      setEditingRuleId(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t('automations.failedToSaveAutomationRule'),
      );
    } finally {
      setSaving(false);
    }
  };

  const updateActionAt = (index: number, next: AutomationAction) => {
    setActions((prev) => prev.map((a, i) => (i === index ? next : a)));
  };

  const removeActionAt = (index: number) => {
    setActions((prev) => prev.filter((_, i) => i !== index));
  };

  const editableProps = collection.properties.filter(
    (p) => p.type !== 'formula' && p.type !== 'rollup' && p.type !== 'button',
  );
  const statusProps = collection.properties.filter((p) => p.type === 'status');

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('automations.automationsTitle', { title: collection.title })}
      data-testid="automations-modal"
      className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden p-0"
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-5 py-3.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4" style={{ color: 'var(--yesson-status-warn-fg)' }} />
          <h2 className="text-sm font-semibold">
            {t('automations.automationsTitle', { title: collection.title })}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
          aria-label={t('automations.closeAutomations')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div
        className="flex items-center justify-between border-b px-5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-4">
          <button
            type="button"
            data-testid="automations-tab-rules"
            onClick={() => setTab('rules')}
            className="border-b-2 py-2.5 text-xs font-medium transition-colors cursor-pointer"
            style={
              tab === 'rules'
                ? { borderColor: 'var(--yesson-accent)', color: 'var(--yesson-accent)' }
                : { borderColor: 'transparent', color: 'var(--yesson-text-muted)' }
            }
          >
            {t('automations.automationsCount', { count: rules.length })}
          </button>
          <button
            type="button"
            data-testid="automations-tab-logs"
            onClick={() => {
              setTab('logs');
              void Promise.resolve(onRefresh?.()).catch(() => undefined);
            }}
            className="border-b-2 py-2.5 text-xs font-medium transition-colors cursor-pointer"
            style={
              tab === 'logs'
                ? { borderColor: 'var(--yesson-accent)', color: 'var(--yesson-accent)' }
                : { borderColor: 'transparent', color: 'var(--yesson-text-muted)' }
            }
          >
            {t('automations.runLogsCount', { count: runLogs.length })}
          </button>
        </div>
        {tab === 'rules' && !editingRuleId && !collection.isLocked && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="automations-new-btn"
            onClick={startNewRule}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('automations.newAutomation')}
          </Button>
        )}
      </div>

      {collection.isLocked && (
        <div
          className="flex items-center gap-2 border-b px-5 py-2 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-yellow)',
            color: 'var(--yesson-color-yellow)',
          }}
        >
          <Lock className="h-3.5 w-3.5 shrink-0" />
          {t('automations.databaseIsLockedUnlockItTo')}
        </div>
      )}

      {errorMessage && (
        <div
          data-testid="automations-error-banner"
          className="flex items-center justify-between gap-2 border-b px-5 py-2 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-red)',
            color: 'var(--yesson-color-red)',
          }}
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="rounded p-0.5 yesson-hover cursor-pointer"
            aria-label={t('automations.dismissError')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'rules' ? (
          editingRuleId ? (
            <div className="space-y-4" data-testid="automation-rule-editor">
              <div>
                <label
                  className="mb-1 block text-xs font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('automations.automationName')}
                </label>
                <input
                  data-testid="automation-name-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('automations.eGMarkCompletedDateWhen')}
                  className="yesson-input-shell w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--yesson-control-border)',
                    backgroundColor: 'var(--yesson-bg)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              {/* Trigger section */}
              <div
                className="rounded-lg border p-3"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div
                  className="mb-2 text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('automations.whenTrigger')}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Select
                    aria-label={t('automations.triggerType')}
                    data-testid="automation-trigger-type"
                    value={triggerType}
                    onValueChange={(v) => setTriggerType(v as AutomationTrigger['type'])}
                    options={[
                      { value: 'page_added', label: t('automations.pageAdded') },
                      { value: 'property_edited', label: t('automations.propertyEdited') },
                      { value: 'status_changed', label: t('automations.statusChanged') },
                    ]}
                    className="h-8 w-full text-xs"
                  />

                  {triggerType === 'property_edited' && (
                    <Select
                      aria-label={t('automations.triggerProperty')}
                      value={triggerPropId || '__any__'}
                      onValueChange={(v) => setTriggerPropId(v === '__any__' ? '' : v)}
                      options={[
                        { value: '__any__', label: t('automations.anyProperty') },
                        ...collection.properties.map((p) => ({ value: p.id, label: p.name })),
                      ]}
                      className="h-8 w-full text-xs"
                    />
                  )}

                  {triggerType === 'status_changed' && (
                    <Select
                      aria-label={t('automations.statusProperty')}
                      value={triggerPropId || '__any__'}
                      onValueChange={(v) => setTriggerPropId(v === '__any__' ? '' : v)}
                      options={[
                        { value: '__any__', label: t('automations.anyStatusProperty') },
                        ...statusProps.map((p) => ({ value: p.id, label: p.name })),
                      ]}
                      className="h-8 w-full text-xs"
                    />
                  )}
                </div>

                {triggerType === 'property_edited' && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Select
                      aria-label={t('automations.triggerCondition')}
                      value={triggerCondOp}
                      onValueChange={(v) => setTriggerCondOp(v as AutomationConditionOperator)}
                      options={[
                        { value: 'any', label: t('automations.anyChange') },
                        { value: 'equals', label: t('automations.equals') },
                        { value: 'not_equals', label: t('automations.doesNotEqual') },
                        { value: 'contains', label: t('automations.contains') },
                        { value: 'is_empty', label: t('automations.isEmpty') },
                        { value: 'is_not_empty', label: t('automations.isNotEmpty') },
                        { value: 'gt', label: t('automations.greaterThan') },
                        { value: 'lt', label: t('automations.lessThan') },
                      ]}
                      className="h-8 w-full text-xs"
                    />
                    {triggerCondOp !== 'any' &&
                      triggerCondOp !== 'is_empty' &&
                      triggerCondOp !== 'is_not_empty' && (
                        <input
                          value={triggerCondVal}
                          onChange={(e) => setTriggerCondVal(e.target.value)}
                          placeholder={t('automations.conditionValue')}
                          className="yesson-input-shell h-8 rounded-md border px-2 text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      )}
                  </div>
                )}

                {triggerType === 'status_changed' && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input
                      value={statusToValue}
                      onChange={(e) => setStatusToValue(e.target.value)}
                      placeholder={t('automations.toStatusNameOptionalEG')}
                      className="yesson-input-shell h-8 rounded-md border px-2 text-xs outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                    <Select
                      aria-label={t('automations.targetStatusGroup')}
                      value={statusToGroup || '__any__'}
                      onValueChange={(v) =>
                        setStatusToGroup(
                          (v === '__any__' ? '' : v) as '' | 'to_do' | 'in_progress' | 'complete',
                        )
                      }
                      options={[
                        { value: '__any__', label: t('automations.anyStatusGroup') },
                        { value: 'to_do', label: t('common.toDo') },
                        { value: 'in_progress', label: t('common.inProgress') },
                        { value: 'complete', label: t('automations.complete') },
                      ]}
                      className="h-8 w-full text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Actions section */}
              <div
                className="space-y-2 rounded-lg border p-3"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('automations.doOrderedActions')}
                  </span>
                  <Select
                    aria-label={t('automations.addAction')}
                    value=""
                    placeholder={t('automations.addAction2')}
                    onValueChange={(v) => {
                      const actionType = v as AutomationAction['type'];
                      if (actionType) {
                        setActions((prev) => [
                          ...prev,
                          createDefaultAction(actionType, collection, t),
                        ]);
                      }
                    }}
                    options={[
                      { value: 'edit_property', label: t('automations.editProperty') },
                      { value: 'add_page', label: t('automations.addPageToDatabase') },
                      { value: 'edit_pages', label: t('automations.editPagesInDatabase') },
                      { value: 'send_notification', label: t('automations.sendNotification') },
                      { value: 'send_webhook', label: t('automations.sendWebhook') },
                    ]}
                    className="h-7 min-w-[150px] text-[11px]"
                  />
                </div>

                {actions.map((action, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-md border p-2.5 text-xs"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {idx + 1}. {t(`automations.actionType.${action.type}`)}
                      </span>
                      <Tooltip content={t('automations.removeAction')} side="top">
                        <button
                          type="button"
                          onClick={() => removeActionAt(idx)}
                          className="rounded p-1 yesson-hover cursor-pointer"
                          style={{ color: 'var(--yesson-danger)' }}
                          aria-label={t('automations.removeAction')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                    </div>

                    {action.type === 'edit_property' && (
                      <div className="space-y-2">
                        {action.assignments.map((asgn, aIdx) => {
                          const patchAssignment = (
                            patch: Partial<AutomationPropertyAssignment>,
                          ) => {
                            updateActionAt(idx, {
                              ...action,
                              assignments: action.assignments.map((item, j) =>
                                j === aIdx ? { ...item, ...patch } : item,
                              ),
                            });
                          };
                          return (
                            <div
                              key={aIdx}
                              data-testid={`automation-edit-prop-row-${idx}-${aIdx}`}
                              className="flex flex-wrap sm:flex-nowrap items-center gap-1.5"
                            >
                              <Select
                                aria-label={t('automations.targetProperty')}
                                value={asgn.property}
                                onValueChange={(v) => patchAssignment({ property: v })}
                                options={editableProps.map((p) => ({ value: p.id, label: p.name }))}
                                className="h-7 min-w-[110px] flex-1 text-xs"
                              />
                              <Select
                                aria-label={t('automations.valueMode')}
                                value={asgn.value.mode}
                                onValueChange={(rawMode) => {
                                  const mode = rawMode as AutomationValueSpec['mode'];
                                  const nextSpec: AutomationValueSpec =
                                    mode === 'dynamic'
                                      ? { mode: 'dynamic', token: 'now' }
                                      : mode === 'formula'
                                        ? { mode: 'formula', expression: 'prop("Points") * 2' }
                                        : { mode: 'static', value: '' };
                                  patchAssignment({ value: nextSpec });
                                }}
                                options={[
                                  { value: 'static', label: t('automations.staticValue') },
                                  { value: 'dynamic', label: t('automations.dynamicToken') },
                                  { value: 'formula', label: t('automations.formula20') },
                                ]}
                                className="h-7 min-w-[118px] text-xs"
                              />
                              {asgn.value.mode === 'dynamic' ? (
                                <Select
                                  aria-label={t('automations.dynamicToken')}
                                  value={asgn.value.token}
                                  onValueChange={(v) =>
                                    patchAssignment({
                                      value: {
                                        mode: 'dynamic',
                                        token: v as
                                          'now' | 'today' | 'trigger_actor' | 'trigger_page',
                                      },
                                    })
                                  }
                                  options={[
                                    { value: 'now', label: '@now' },
                                    { value: 'today', label: '@today' },
                                    { value: 'trigger_actor', label: '@trigger_actor' },
                                    { value: 'trigger_page', label: '@trigger_page' },
                                  ]}
                                  className="h-7 flex-1 text-xs"
                                />
                              ) : asgn.value.mode === 'formula' ? (
                                <input
                                  value={asgn.value.expression}
                                  onChange={(e) =>
                                    patchAssignment({
                                      value: { mode: 'formula', expression: e.target.value },
                                    })
                                  }
                                  placeholder='prop("Points") * 2'
                                  className="yesson-input-shell h-7 min-w-0 flex-1 rounded-md border px-2 font-mono text-xs outline-none"
                                  style={{
                                    borderColor: 'var(--yesson-control-border)',
                                    backgroundColor: 'var(--yesson-bg)',
                                    color: 'var(--yesson-text)',
                                  }}
                                />
                              ) : (
                                <input
                                  value={String(asgn.value.value ?? '')}
                                  onChange={(e) =>
                                    patchAssignment({
                                      value: { mode: 'static', value: e.target.value },
                                    })
                                  }
                                  placeholder={t('automations.value')}
                                  className="yesson-input-shell h-7 min-w-0 flex-1 rounded-md border px-2 text-xs outline-none"
                                  style={{
                                    borderColor: 'var(--yesson-control-border)',
                                    backgroundColor: 'var(--yesson-bg)',
                                    color: 'var(--yesson-text)',
                                  }}
                                />
                              )}
                              <button
                                type="button"
                                aria-label={t('automations.removePropertyAssignment')}
                                disabled={action.assignments.length <= 1}
                                onClick={() =>
                                  updateActionAt(idx, {
                                    ...action,
                                    assignments: action.assignments.filter((_, j) => j !== aIdx),
                                  })
                                }
                                className="rounded p-1 yesson-hover disabled:opacity-30 cursor-pointer"
                                style={{ color: 'var(--yesson-danger)' }}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                        <button
                          type="button"
                          data-testid={`automation-add-assignment-${idx}`}
                          onClick={() => {
                            const used = new Set(action.assignments.map((a) => a.property));
                            const nextProp =
                              editableProps.find((p) => !used.has(p.id)) ?? editableProps[0];
                            updateActionAt(idx, {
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
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                          style={{ color: 'var(--yesson-accent)' }}
                        >
                          <Plus className="h-3 w-3" />
                          {t('automations.addProperty')}
                        </button>
                      </div>
                    )}

                    {action.type === 'add_page' && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Select
                          aria-label={t('automations.targetDatabase')}
                          value={action.target_collection_id ?? collection.id}
                          onValueChange={(v) =>
                            updateActionAt(idx, {
                              ...action,
                              target_collection_id: v,
                            })
                          }
                          options={allCollections.map((c) => ({ value: c.id, label: c.title }))}
                          className="h-7 w-full text-xs"
                        />
                        <input
                          value={action.title ?? ''}
                          onChange={(e) =>
                            updateActionAt(idx, { ...action, title: e.target.value })
                          }
                          placeholder={t('automations.pageTitleSupportsTodayNow')}
                          className="yesson-input-shell h-7 rounded-md border px-2 text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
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
                        const activeFilter = (action.filter ?? null) as {
                          property?: string;
                          operator?: string;
                          value?: unknown;
                        } | null;
                        const filterProp =
                          typeof activeFilter?.property === 'string' ? activeFilter.property : '';
                        const filterOp =
                          typeof activeFilter?.operator === 'string'
                            ? activeFilter.operator
                            : 'equals';
                        const filterVal =
                          activeFilter?.value !== undefined ? String(activeFilter.value) : '';

                        return (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <Select
                                aria-label={t('automations.targetDatabase')}
                                value={action.target_collection_id ?? collection.id}
                                onValueChange={(nextColId) => {
                                  const nextCol =
                                    allCollections.find((c) => c.id === nextColId) ?? collection;
                                  const nextFirst =
                                    nextCol.properties.find(
                                      (p) =>
                                        !p.isPrimary &&
                                        p.type !== 'formula' &&
                                        p.type !== 'rollup' &&
                                        p.type !== 'button',
                                    ) ?? nextCol.properties[0];
                                  updateActionAt(idx, {
                                    ...action,
                                    target_collection_id: nextColId,
                                    filter: null,
                                    assignments: [
                                      {
                                        property: nextFirst?.id ?? 'Name',
                                        value: { mode: 'static', value: '' },
                                      },
                                    ],
                                  });
                                }}
                                options={allCollections.map((c) => ({
                                  value: c.id,
                                  label: c.title,
                                }))}
                                className="h-7 w-full text-xs"
                              />

                              <Select
                                aria-label={t('automations.filterTargetPagesByProperty')}
                                data-testid={`automation-edit-pages-filter-prop-${idx}`}
                                value={filterProp || '__all__'}
                                onValueChange={(v) => {
                                  const prop = v === '__all__' ? '' : v;
                                  updateActionAt(idx, {
                                    ...action,
                                    filter: prop
                                      ? { property: prop, operator: filterOp, value: filterVal }
                                      : null,
                                  });
                                }}
                                options={[
                                  {
                                    value: '__all__',
                                    label: t('automations.filterAllPagesInDatabase'),
                                  },
                                  ...targetCol.properties.map((p) => ({
                                    value: p.id,
                                    label: t('automations.filterByName', { name: p.name }),
                                  })),
                                ]}
                                className="h-7 w-full text-xs"
                              />
                            </div>

                            {filterProp && (
                              <div className="grid grid-cols-2 gap-1.5">
                                <Select
                                  aria-label={t('automations.targetFilterOperator')}
                                  data-testid={`automation-edit-pages-filter-op-${idx}`}
                                  value={filterOp}
                                  onValueChange={(v) =>
                                    updateActionAt(idx, {
                                      ...action,
                                      filter: {
                                        property: filterProp,
                                        operator: v,
                                        value: filterVal,
                                      },
                                    })
                                  }
                                  options={[
                                    { value: 'equals', label: t('automations.equals') },
                                    { value: 'not_equals', label: t('automations.doesNotEqual') },
                                    { value: 'contains', label: t('automations.contains') },
                                    { value: 'is_empty', label: t('automations.isEmpty') },
                                    { value: 'is_not_empty', label: t('automations.isNotEmpty') },
                                  ]}
                                  className="h-7 w-full text-xs"
                                />
                                {filterOp !== 'is_empty' && filterOp !== 'is_not_empty' && (
                                  <input
                                    data-testid={`automation-edit-pages-filter-val-${idx}`}
                                    value={filterVal}
                                    onChange={(e) =>
                                      updateActionAt(idx, {
                                        ...action,
                                        filter: {
                                          property: filterProp,
                                          operator: filterOp,
                                          value: e.target.value,
                                        },
                                      })
                                    }
                                    placeholder={t('automations.filterMatchValue')}
                                    className="yesson-input-shell h-7 rounded-md border px-2 text-xs outline-none"
                                    style={{
                                      borderColor: 'var(--yesson-control-border)',
                                      backgroundColor: 'var(--yesson-bg)',
                                      color: 'var(--yesson-text)',
                                    }}
                                  />
                                )}
                              </div>
                            )}

                            {action.assignments.map((asgn, aIdx) => (
                              <div key={aIdx} className="flex items-center gap-1.5">
                                <Select
                                  aria-label={t('automations.targetPageProperty')}
                                  data-testid={`automation-edit-pages-prop-${idx}-${aIdx}`}
                                  value={asgn.property}
                                  onValueChange={(v) =>
                                    updateActionAt(idx, {
                                      ...action,
                                      assignments: action.assignments.map((item, j) =>
                                        j === aIdx ? { ...item, property: v } : item,
                                      ),
                                    })
                                  }
                                  options={targetEditable.map((p) => ({
                                    value: p.id,
                                    label: p.name,
                                  }))}
                                  className="h-7 min-w-[110px] flex-1 text-xs"
                                />
                                <input
                                  value={String(
                                    asgn.value.mode === 'static' ? (asgn.value.value ?? '') : '',
                                  )}
                                  onChange={(e) =>
                                    updateActionAt(idx, {
                                      ...action,
                                      assignments: action.assignments.map((item, j) =>
                                        j === aIdx
                                          ? {
                                              ...item,
                                              value: { mode: 'static', value: e.target.value },
                                            }
                                          : item,
                                      ),
                                    })
                                  }
                                  placeholder={t('automations.newValueForMatchedPages')}
                                  className="yesson-input-shell h-7 min-w-0 flex-1 rounded-md border px-2 text-xs outline-none"
                                  style={{
                                    borderColor: 'var(--yesson-control-border)',
                                    backgroundColor: 'var(--yesson-bg)',
                                    color: 'var(--yesson-text)',
                                  }}
                                />
                                <button
                                  type="button"
                                  aria-label={t('automations.removeTargetPropertyAssignment')}
                                  disabled={action.assignments.length <= 1}
                                  onClick={() =>
                                    updateActionAt(idx, {
                                      ...action,
                                      assignments: action.assignments.filter((_, j) => j !== aIdx),
                                    })
                                  }
                                  className="rounded p-1 yesson-hover disabled:opacity-30 cursor-pointer"
                                  style={{ color: 'var(--yesson-danger)' }}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                            <button
                              type="button"
                              data-testid={`automation-edit-pages-add-prop-${idx}`}
                              onClick={() => {
                                const used = new Set(action.assignments.map((a) => a.property));
                                const nextProp =
                                  targetEditable.find((p) => !used.has(p.id)) ?? targetEditable[0];
                                updateActionAt(idx, {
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
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                              style={{ color: 'var(--yesson-accent)' }}
                            >
                              <Plus className="h-3 w-3" />
                              {t('automations.addProperty')}
                            </button>
                          </div>
                        );
                      })()}

                    {action.type === 'send_notification' && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          value={action.title}
                          onChange={(e) =>
                            updateActionAt(idx, { ...action, title: e.target.value })
                          }
                          placeholder={t('automations.notificationTitle')}
                          className="yesson-input-shell h-7 rounded-md border px-2 text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                        <input
                          value={action.message ?? ''}
                          onChange={(e) =>
                            updateActionAt(idx, { ...action, message: e.target.value })
                          }
                          placeholder={t('automations.messageSupportsPropName')}
                          className="yesson-input-shell h-7 rounded-md border px-2 text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      </div>
                    )}

                    {action.type === 'send_webhook' && (
                      <div className="space-y-1.5">
                        <input
                          value={action.url}
                          onChange={(e) => updateActionAt(idx, { ...action, url: e.target.value })}
                          placeholder="https://example.com/webhook"
                          className="yesson-input-shell h-7 w-full rounded-md border px-2 font-mono text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                        {action.has_secret && (
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--yesson-color-green)' }}
                          >
                            {t('automations.encryptedSecretStoredValueLeaveBlank', {
                              value: action.secret_prefix ? ` (${action.secret_prefix}…)` : '',
                            })}
                          </div>
                        )}
                        <input
                          type="password"
                          value={action.secret ?? ''}
                          onChange={(e) =>
                            updateActionAt(idx, {
                              ...action,
                              secret:
                                e.target.value === '' && action.has_secret
                                  ? undefined
                                  : e.target.value,
                            })
                          }
                          placeholder={
                            action.has_secret
                              ? t('automations.enterNewSecretToRotateLeave')
                              : t('automations.hmacSha256SigningSecretOptional')
                          }
                          className="yesson-input-shell h-7 w-full rounded-md border px-2 font-mono text-xs outline-none"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            backgroundColor: 'var(--yesson-bg)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingRuleId(null)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  data-testid="automation-save-btn"
                  onClick={() => void handleSaveRule()}
                  disabled={actions.length === 0 || saving}
                >
                  {saving ? t('automations.saving') : t('automations.saveAutomation')}
                </Button>
              </div>
            </div>
          ) : rules.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Zap className="mb-2 h-8 w-8" style={{ color: 'var(--yesson-status-warn-fg)' }} />
              <div className="text-sm font-medium">{t('automations.noAutomationsYet')}</div>
              <p className="mt-1 max-w-sm text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('automations.automatePropertyUpdatesWithFormula2')}
              </p>
              {!collection.isLocked && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={startNewRule}
                  className="mt-4"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('automations.createFirstAutomation')}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  data-testid={`automation-rule-${rule.id}`}
                  className="flex items-start justify-between gap-3 rounded-lg border p-3"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold">{rule.name}</span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                        style={
                          rule.enabled
                            ? {
                                backgroundColor: 'var(--yesson-bg-green)',
                                color: 'var(--yesson-color-green)',
                              }
                            : {
                                backgroundColor: 'var(--yesson-bg-subtle)',
                                color: 'var(--yesson-text-muted)',
                              }
                        }
                      >
                        {rule.enabled ? t('automations.active') : t('automations.paused')}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {summarizeTrigger(rule.trigger, collection, t)}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {rule.actions.map((a, i) => (
                        <span
                          key={i}
                          className="rounded px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg-subtle)',
                            color: 'var(--yesson-text)',
                          }}
                        >
                          {summarizeAction(a, t)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={collection.isLocked}
                      onClick={() => {
                        setErrorMessage(null);
                        void Promise.resolve(
                          onUpdateRule(rule.id, { enabled: !rule.enabled }),
                        ).catch((err) =>
                          setErrorMessage(
                            err instanceof Error
                              ? err.message
                              : t('automations.failedToToggleAutomation'),
                          ),
                        );
                      }}
                      className="rounded px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer yesson-hover"
                      style={
                        rule.enabled
                          ? {
                              backgroundColor: 'var(--yesson-bg-green)',
                              color: 'var(--yesson-color-green)',
                            }
                          : {
                              backgroundColor: 'var(--yesson-bg-subtle)',
                              color: 'var(--yesson-text-muted)',
                            }
                      }
                    >
                      {rule.enabled ? t('common.on') : t('common.off')}
                    </button>
                    <Tooltip content={t('automations.editRule')} side="top">
                      <button
                        type="button"
                        disabled={collection.isLocked}
                        onClick={() => startEditRule(rule)}
                        className="rounded p-1 yesson-hover disabled:opacity-40 cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                        aria-label={t('automations.editRule')}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip content={t('automations.deleteRule')} side="top">
                      <button
                        type="button"
                        disabled={collection.isLocked}
                        onClick={() => {
                          setErrorMessage(null);
                          void Promise.resolve(onDeleteRule(rule.id)).catch((err) =>
                            setErrorMessage(
                              err instanceof Error
                                ? err.message
                                : t('automations.failedToDeleteAutomation'),
                            ),
                          );
                        }}
                        className="rounded p-1 yesson-hover disabled:opacity-40 cursor-pointer"
                        style={{ color: 'var(--yesson-danger)' }}
                        aria-label={t('automations.deleteRule')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : runLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <Clock className="mb-2 h-8 w-8 opacity-45" />
            <div className="text-sm font-medium">{t('automations.noExecutionRunsRecordedYet')}</div>
            <p className="mt-1 max-w-sm text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('automations.whenAnAutomationRuleOrDatabase')}
            </p>
          </div>
        ) : (
          <div className="space-y-2" data-testid="automation-run-logs">
            {runLogs.map((log) => {
              const expanded = expandedRunId === log.id;
              const matchedRule = rules.find((r) => r.id === log.rule_id);
              return (
                <div
                  key={log.id}
                  className="rounded-lg border"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedRunId(expanded ? null : log.id)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs yesson-hover cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      )}
                      {log.status === 'succeeded' ? (
                        <CheckCircle2
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--yesson-status-ok-fg)' }}
                        />
                      ) : log.status === 'cycle_stopped' ? (
                        <AlertTriangle
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--yesson-status-warn-fg)' }}
                        />
                      ) : (
                        <XCircle
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--yesson-danger)' }}
                        />
                      )}
                      <span className="truncate font-medium">
                        {matchedRule?.name ??
                          (log.source === 'button_property'
                            ? t('automations.buttonProperty')
                            : log.source === 'button_block'
                              ? t('automations.buttonBlock')
                              : t('automations.automationRun'))}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--yesson-bg-subtle)',
                          color: 'var(--yesson-text-muted)',
                        }}
                      >
                        {t('automations.depthChainDepth', { chain_depth: log.chain_depth })}
                      </span>
                    </div>
                    <span
                      className="shrink-0 text-[10px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {formatTime(log.started_at, formatPrefs, 'seconds')}
                    </span>
                  </button>
                  {expanded && (
                    <div
                      className="border-t px-3 py-2 text-[11px]"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      {log.error_message && (
                        <div
                          className="mb-2 rounded border px-2 py-1"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            backgroundColor: 'var(--yesson-bg-yellow)',
                            color: 'var(--yesson-color-yellow)',
                          }}
                        >
                          {log.error_message}
                        </div>
                      )}
                      {log.steps.length === 0 ? (
                        <div style={{ color: 'var(--yesson-text-muted)' }}>
                          {t('automations.noStepsExecuted')}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {log.steps.map((step) => (
                            <div
                              key={step.index}
                              className="flex items-center justify-between gap-2 rounded px-2 py-1"
                              style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                            >
                              <span>
                                {step.index + 1}. <strong>{step.action_type}</strong> —{' '}
                                {step.summary}
                              </span>
                              <span
                                className="shrink-0 text-[10px]"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                {step.status} · {step.duration_ms}ms
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
