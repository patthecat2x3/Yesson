import type {
  AutomationAction,
  AutomationConditionOperator,
  AutomationPropertyAssignment,
  AutomationRule,
  AutomationRunLog,
  AutomationTrigger,
  AutomationValueSpec,
} from '@yesson/contracts';
import { pushEscapeHandler } from '@yesson/ui';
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
import { useEffect, useId, useRef, useState } from 'react';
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

function summarizeTrigger(trigger: AutomationTrigger, collection: ClientCollection): string {
  if (trigger.type === 'page_added') return 'When a page is added';
  if (trigger.type === 'status_changed') {
    const prop = trigger.property_id
      ? collection.properties.find(
          (p) => p.id === trigger.property_id || p.name === trigger.property_id,
        )
      : collection.properties.find((p) => p.type === 'status');
    const name = prop?.name ?? 'Status';
    if (trigger.to_value) return `When ${name} changes to "${trigger.to_value}"`;
    if (trigger.to_group) return `When ${name} moves to ${trigger.to_group.replace('_', ' ')}`;
    return `When ${name} changes`;
  }
  const prop = trigger.property_id
    ? collection.properties.find(
        (p) => p.id === trigger.property_id || p.name === trigger.property_id,
      )
    : null;
  const label = prop ? prop.name : 'Any property';
  const cond = trigger.condition;
  if (cond && cond.operator !== 'any') {
    return `When ${label} is edited (${cond.operator.replace('_', ' ')}${cond.value !== undefined ? ` ${String(cond.value)}` : ''})`;
  }
  return `When ${label} is edited`;
}

function summarizeAction(action: AutomationAction): string {
  switch (action.type) {
    case 'edit_property':
      return `Edit ${action.assignments.length} property(ies)`;
    case 'add_page':
      return `Add page "${action.title || 'Untitled'}"`;
    case 'edit_pages':
      return `Edit pages in database`;
    case 'send_notification':
      return `Send notification "${action.title}"`;
    case 'send_webhook':
      return `Send signed webhook -> ${action.url}`;
  }
}

function createDefaultAction(
  type: AutomationAction['type'],
  collection: ClientCollection,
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
        title: 'New automated page @today',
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
        title: 'Automation triggered',
        message: 'Page {{prop:Name}} was updated.',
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
  const [tab, setTab] = useState<ModalTab>('rules');
  const [editingRuleId, setEditingRuleId] = useState<string | 'new' | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    return pushEscapeHandler(`automations-modal-${escapeId}`, () => onCloseRef.current());
  }, [escapeId]);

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
    setName('New automation');
    setTriggerType('page_added');
    setTriggerPropId('');
    setTriggerCondOp('any');
    setTriggerCondVal('');
    setStatusToValue('');
    setStatusToGroup('');
    setActions([createDefaultAction('edit_property', collection)]);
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
          name: name.trim() || 'Untitled automation',
          enabled: true,
          trigger,
          actions,
        });
      } else if (editingRuleId) {
        await onUpdateRule(editingRuleId, {
          name: name.trim() || 'Untitled automation',
          trigger,
          actions,
        });
      }
      setEditingRuleId(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save automation rule');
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
    <div
      data-testid="automations-modal"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3.5 dark:border-neutral-800">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Automations — {collection.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800"
            aria-label="Close automations"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 dark:border-neutral-800">
          <div className="flex items-center gap-4">
            <button
              type="button"
              data-testid="automations-tab-rules"
              onClick={() => setTab('rules')}
              className={`border-b-2 py-2.5 text-xs font-medium transition ${
                tab === 'rules'
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Automations ({rules.length})
            </button>
            <button
              type="button"
              data-testid="automations-tab-logs"
              onClick={() => {
                setTab('logs');
                void Promise.resolve(onRefresh?.()).catch(() => undefined);
              }}
              className={`border-b-2 py-2.5 text-xs font-medium transition ${
                tab === 'logs'
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Run Logs ({runLogs.length})
            </button>
          </div>
          {tab === 'rules' && !editingRuleId && !collection.isLocked && (
            <button
              type="button"
              data-testid="automations-new-btn"
              onClick={startNewRule}
              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              New automation
            </button>
          )}
        </div>

        {collection.isLocked && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            Database is locked. Unlock it to create, edit, or toggle automations.
          </div>
        )}

        {errorMessage && (
          <div
            data-testid="automations-error-banner"
            className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
              aria-label="Dismiss error"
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
                  <label className="mb-1 block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    Automation name
                  </label>
                  <input
                    data-testid="automation-name-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Mark completed date when Done"
                    className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>

                {/* Trigger section */}
                <div className="rounded-lg border border-neutral-200 bg-neutral-50/60 p-3 dark:border-neutral-800 dark:bg-neutral-800/40">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                    When (Trigger)
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      data-testid="automation-trigger-type"
                      value={triggerType}
                      onChange={(e) => setTriggerType(e.target.value as AutomationTrigger['type'])}
                      className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                    >
                      <option value="page_added">Page added</option>
                      <option value="property_edited">Property edited</option>
                      <option value="status_changed">Status changed</option>
                    </select>

                    {triggerType === 'property_edited' && (
                      <select
                        value={triggerPropId}
                        onChange={(e) => setTriggerPropId(e.target.value)}
                        className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      >
                        <option value="">Any property</option>
                        {collection.properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {triggerType === 'status_changed' && (
                      <select
                        value={triggerPropId}
                        onChange={(e) => setTriggerPropId(e.target.value)}
                        className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      >
                        <option value="">Any status property</option>
                        {statusProps.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {triggerType === 'property_edited' && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <select
                        value={triggerCondOp}
                        onChange={(e) =>
                          setTriggerCondOp(e.target.value as AutomationConditionOperator)
                        }
                        className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      >
                        <option value="any">Any change</option>
                        <option value="equals">Equals</option>
                        <option value="not_equals">Does not equal</option>
                        <option value="contains">Contains</option>
                        <option value="is_empty">Is empty</option>
                        <option value="is_not_empty">Is not empty</option>
                        <option value="gt">&gt; Greater than</option>
                        <option value="lt">&lt; Less than</option>
                      </select>
                      {triggerCondOp !== 'any' &&
                        triggerCondOp !== 'is_empty' &&
                        triggerCondOp !== 'is_not_empty' && (
                          <input
                            value={triggerCondVal}
                            onChange={(e) => setTriggerCondVal(e.target.value)}
                            placeholder="Condition value"
                            className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                          />
                        )}
                    </div>
                  )}

                  {triggerType === 'status_changed' && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <input
                        value={statusToValue}
                        onChange={(e) => setStatusToValue(e.target.value)}
                        placeholder="To status name (optional, e.g. Done)"
                        className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      />
                      <select
                        value={statusToGroup}
                        onChange={(e) =>
                          setStatusToGroup(
                            e.target.value as '' | 'to_do' | 'in_progress' | 'complete',
                          )
                        }
                        className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      >
                        <option value="">Any status group</option>
                        <option value="to_do">To-do</option>
                        <option value="in_progress">In progress</option>
                        <option value="complete">Complete</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Actions section */}
                <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/60 p-3 dark:border-neutral-800 dark:bg-neutral-800/40">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      Do (Ordered Actions)
                    </span>
                    <select
                      aria-label="Add action"
                      value=""
                      onChange={(e) => {
                        const t = e.target.value as AutomationAction['type'];
                        if (t) {
                          setActions((prev) => [...prev, createDefaultAction(t, collection)]);
                        }
                      }}
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] dark:border-neutral-700 dark:bg-neutral-900"
                    >
                      <option value="">+ Add action...</option>
                      <option value="edit_property">Edit property</option>
                      <option value="add_page">Add page to database</option>
                      <option value="edit_pages">Edit pages in database</option>
                      <option value="send_notification">Send notification</option>
                      <option value="send_webhook">Send webhook</option>
                    </select>
                  </div>

                  {actions.map((action, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-md border border-neutral-200 bg-white p-2.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-neutral-800 dark:text-neutral-200">
                          {idx + 1}. {action.type.replace('_', ' ')}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeActionAt(idx)}
                          className="rounded p-1 text-neutral-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          title="Remove action"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
                                <select
                                  aria-label="Target property"
                                  value={asgn.property}
                                  onChange={(e) => patchAssignment({ property: e.target.value })}
                                  className="min-w-[110px] flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                >
                                  {editableProps.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  aria-label="Value mode"
                                  value={asgn.value.mode}
                                  onChange={(e) => {
                                    const mode = e.target.value as AutomationValueSpec['mode'];
                                    const nextSpec: AutomationValueSpec =
                                      mode === 'dynamic'
                                        ? { mode: 'dynamic', token: 'now' }
                                        : mode === 'formula'
                                          ? { mode: 'formula', expression: 'prop("Points") * 2' }
                                          : { mode: 'static', value: '' };
                                    patchAssignment({ value: nextSpec });
                                  }}
                                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                >
                                  <option value="static">Static value</option>
                                  <option value="dynamic">Dynamic token</option>
                                  <option value="formula">Formula 2.0</option>
                                </select>
                                {asgn.value.mode === 'dynamic' ? (
                                  <select
                                    aria-label="Dynamic token"
                                    value={asgn.value.token}
                                    onChange={(e) =>
                                      patchAssignment({
                                        value: {
                                          mode: 'dynamic',
                                          token: e.target.value as
                                            'now' | 'today' | 'trigger_actor' | 'trigger_page',
                                        },
                                      })
                                    }
                                    className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  >
                                    <option value="now">@now</option>
                                    <option value="today">@today</option>
                                    <option value="trigger_actor">@trigger_actor</option>
                                    <option value="trigger_page">@trigger_page</option>
                                  </select>
                                ) : asgn.value.mode === 'formula' ? (
                                  <input
                                    value={asgn.value.expression}
                                    onChange={(e) =>
                                      patchAssignment({
                                        value: { mode: 'formula', expression: e.target.value },
                                      })
                                    }
                                    placeholder='prop("Points") * 2'
                                    className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  />
                                ) : (
                                  <input
                                    value={String(asgn.value.value ?? '')}
                                    onChange={(e) =>
                                      patchAssignment({
                                        value: { mode: 'static', value: e.target.value },
                                      })
                                    }
                                    placeholder="Value"
                                    className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  />
                                )}
                                <button
                                  type="button"
                                  aria-label="Remove property assignment"
                                  disabled={action.assignments.length <= 1}
                                  onClick={() =>
                                    updateActionAt(idx, {
                                      ...action,
                                      assignments: action.assignments.filter((_, j) => j !== aIdx),
                                    })
                                  }
                                  className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-red-500 disabled:opacity-30 dark:hover:bg-neutral-800 cursor-pointer"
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
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-500/10 dark:text-blue-400 cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            Add property
                          </button>
                        </div>
                      )}

                      {action.type === 'add_page' && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <select
                            value={action.target_collection_id ?? collection.id}
                            onChange={(e) =>
                              updateActionAt(idx, {
                                ...action,
                                target_collection_id: e.target.value,
                              })
                            }
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                          >
                            {allCollections.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title}
                              </option>
                            ))}
                          </select>
                          <input
                            value={action.title ?? ''}
                            onChange={(e) =>
                              updateActionAt(idx, { ...action, title: e.target.value })
                            }
                            placeholder="Page title (supports @today / @now)"
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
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
                            (p) =>
                              p.type !== 'formula' && p.type !== 'rollup' && p.type !== 'button',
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
                                <select
                                  aria-label="Target database"
                                  value={action.target_collection_id ?? collection.id}
                                  onChange={(e) => {
                                    const nextCol =
                                      allCollections.find((c) => c.id === e.target.value) ??
                                      collection;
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
                                      target_collection_id: e.target.value,
                                      filter: null,
                                      assignments: [
                                        {
                                          property: nextFirst?.id ?? 'Name',
                                          value: { mode: 'static', value: '' },
                                        },
                                      ],
                                    });
                                  }}
                                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                >
                                  {allCollections.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.title}
                                    </option>
                                  ))}
                                </select>

                                {/* Target filter property selector */}
                                <select
                                  aria-label="Filter target pages by property"
                                  data-testid={`automation-edit-pages-filter-prop-${idx}`}
                                  value={filterProp}
                                  onChange={(e) => {
                                    const prop = e.target.value;
                                    updateActionAt(idx, {
                                      ...action,
                                      filter: prop
                                        ? { property: prop, operator: filterOp, value: filterVal }
                                        : null,
                                    });
                                  }}
                                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                >
                                  <option value="">Filter: All pages in database</option>
                                  {targetCol.properties.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      Filter by: {p.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {filterProp && (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <select
                                    aria-label="Target filter operator"
                                    data-testid={`automation-edit-pages-filter-op-${idx}`}
                                    value={filterOp}
                                    onChange={(e) =>
                                      updateActionAt(idx, {
                                        ...action,
                                        filter: {
                                          property: filterProp,
                                          operator: e.target.value,
                                          value: filterVal,
                                        },
                                      })
                                    }
                                    className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  >
                                    <option value="equals">Equals</option>
                                    <option value="not_equals">Does not equal</option>
                                    <option value="contains">Contains</option>
                                    <option value="is_empty">Is empty</option>
                                    <option value="is_not_empty">Is not empty</option>
                                  </select>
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
                                      placeholder="Filter match value"
                                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                    />
                                  )}
                                </div>
                              )}

                              {/* Target property assignments */}
                              {action.assignments.map((asgn, aIdx) => (
                                <div key={aIdx} className="flex items-center gap-1.5">
                                  <select
                                    aria-label="Target page property"
                                    data-testid={`automation-edit-pages-prop-${idx}-${aIdx}`}
                                    value={asgn.property}
                                    onChange={(e) =>
                                      updateActionAt(idx, {
                                        ...action,
                                        assignments: action.assignments.map((item, j) =>
                                          j === aIdx ? { ...item, property: e.target.value } : item,
                                        ),
                                      })
                                    }
                                    className="min-w-[110px] flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  >
                                    {targetEditable.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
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
                                    placeholder="New value for matched pages"
                                    className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                                  />
                                  <button
                                    type="button"
                                    aria-label="Remove target property assignment"
                                    disabled={action.assignments.length <= 1}
                                    onClick={() =>
                                      updateActionAt(idx, {
                                        ...action,
                                        assignments: action.assignments.filter(
                                          (_, j) => j !== aIdx,
                                        ),
                                      })
                                    }
                                    className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-red-500 disabled:opacity-30 dark:hover:bg-neutral-800 cursor-pointer"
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
                                    targetEditable.find((p) => !used.has(p.id)) ??
                                    targetEditable[0];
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
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-500/10 dark:text-blue-400 cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                                Add property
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
                            placeholder="Notification title"
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                          />
                          <input
                            value={action.message ?? ''}
                            onChange={(e) =>
                              updateActionAt(idx, { ...action, message: e.target.value })
                            }
                            placeholder="Message (supports {{prop:Name}})"
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                          />
                        </div>
                      )}

                      {action.type === 'send_webhook' && (
                        <div className="space-y-1.5">
                          <input
                            value={action.url}
                            onChange={(e) =>
                              updateActionAt(idx, { ...action, url: e.target.value })
                            }
                            placeholder="https://example.com/webhook"
                            className="w-full rounded border border-neutral-300 bg-white px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-800"
                          />
                          {action.has_secret && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                              Encrypted secret stored
                              {action.secret_prefix ? ` (${action.secret_prefix}…)` : ''}. Leave
                              blank to keep existing secret.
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
                                ? 'Enter new secret to rotate (leave blank to keep)'
                                : 'HMAC-SHA256 signing secret (optional)'
                            }
                            className="w-full rounded border border-neutral-300 bg-white px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-800"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRuleId(null)}
                    className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="automation-save-btn"
                    onClick={() => void handleSaveRule()}
                    disabled={actions.length === 0 || saving}
                    className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                  >
                    {saving ? 'Saving…' : 'Save automation'}
                  </button>
                </div>
              </div>
            ) : rules.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <Zap className="mb-2 h-8 w-8 text-amber-400" />
                <div className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                  No automations yet
                </div>
                <p className="mt-1 max-w-sm text-xs text-neutral-500">
                  Automate property updates (with Formula 2.0), create pages, send notifications, or
                  send signed webhooks when pages are added or edited.
                </p>
                {!collection.isLocked && (
                  <button
                    type="button"
                    onClick={startNewRule}
                    className="mt-4 inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create first automation
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    data-testid={`automation-rule-${rule.id}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                          {rule.name}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                            rule.enabled
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                          }`}
                        >
                          {rule.enabled ? 'Active' : 'Paused'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-neutral-500">
                        {summarizeTrigger(rule.trigger, collection)}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {rule.actions.map((a, i) => (
                          <span
                            key={i}
                            className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                          >
                            {summarizeAction(a)}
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
                              err instanceof Error ? err.message : 'Failed to toggle automation',
                            ),
                          );
                        }}
                        className={`rounded px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                          rule.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                            : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
                        }`}
                      >
                        {rule.enabled ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        disabled={collection.isLocked}
                        onClick={() => startEditRule(rule)}
                        className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-40 dark:hover:bg-neutral-800"
                        title="Edit rule"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={collection.isLocked}
                        onClick={() => {
                          setErrorMessage(null);
                          void Promise.resolve(onDeleteRule(rule.id)).catch((err) =>
                            setErrorMessage(
                              err instanceof Error ? err.message : 'Failed to delete automation',
                            ),
                          );
                        }}
                        className="rounded p-1 text-neutral-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/40"
                        title="Delete rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : runLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Clock className="mb-2 h-8 w-8 text-neutral-400" />
              <div className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                No execution runs recorded yet
              </div>
              <p className="mt-1 max-w-sm text-xs text-neutral-500">
                When an automation rule or database button runs, step-by-step results, timings, and
                any cycle warnings will appear here.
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
                    className="rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedRunId(expanded ? null : log.id)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                        )}
                        {log.status === 'succeeded' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        ) : log.status === 'cycle_stopped' ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                        )}
                        <span className="truncate font-medium text-neutral-800 dark:text-neutral-200">
                          {matchedRule?.name ??
                            (log.source === 'button_property'
                              ? 'Button property'
                              : log.source === 'button_block'
                                ? 'Button block'
                                : 'Automation run')}
                        </span>
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
                          depth {log.chain_depth}
                        </span>
                      </div>
                      <span className="shrink-0 text-[10px] text-neutral-400">
                        {new Date(log.started_at).toLocaleTimeString()}
                      </span>
                    </button>
                    {expanded && (
                      <div className="border-t border-neutral-200 px-3 py-2 text-[11px] dark:border-neutral-800">
                        {log.error_message && (
                          <div className="mb-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                            {log.error_message}
                          </div>
                        )}
                        {log.steps.length === 0 ? (
                          <div className="text-neutral-500">No steps executed.</div>
                        ) : (
                          <div className="space-y-1">
                            {log.steps.map((step) => (
                              <div
                                key={step.index}
                                className="flex items-center justify-between gap-2 rounded bg-neutral-50 px-2 py-1 dark:bg-neutral-800/60"
                              >
                                <span className="text-neutral-700 dark:text-neutral-300">
                                  {step.index + 1}. <strong>{step.action_type}</strong> —{' '}
                                  {step.summary}
                                </span>
                                <span className="shrink-0 text-[10px] text-neutral-400">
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
      </div>
    </div>
  );
}
