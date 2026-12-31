import type { DatabaseFilter, FilterCondition, FilterOperator } from '@yesson/contracts';
import { pushEscapeHandler } from '@yesson/ui';
import { FolderPlus, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  type ClientPropertyDef,
  FILTER_OPERATOR_LABELS,
  getOperatorsForPropertyType,
  getSelectOptions,
  getStatusConfig,
  isAndFilter,
  isFilterCondition,
  isOrFilter,
} from './types';

interface FilterGroupNode {
  combinator: 'and' | 'or';
  children: Array<FilterCondition | FilterGroupNode>;
}

function normalizeToGroup(filter: DatabaseFilter | null, defaultPropId: string): FilterGroupNode {
  if (!filter) {
    return {
      combinator: 'and',
      children: [{ property_id: defaultPropId, operator: 'contains', value: '' }],
    };
  }
  if (isAndFilter(filter)) {
    return {
      combinator: 'and',
      children: filter.and.map((c) =>
        isFilterCondition(c) ? c : normalizeToGroup(c, defaultPropId),
      ),
    };
  }
  if (isOrFilter(filter)) {
    return {
      combinator: 'or',
      children: filter.or.map((c) =>
        isFilterCondition(c) ? c : normalizeToGroup(c, defaultPropId),
      ),
    };
  }
  return { combinator: 'and', children: [filter] };
}

function serializeGroup(node: FilterGroupNode): DatabaseFilter | null {
  const validChildren: DatabaseFilter[] = [];
  for (const child of node.children) {
    if ('combinator' in child) {
      const nested = serializeGroup(child);
      if (nested) validChildren.push(nested);
    } else {
      validChildren.push(child);
    }
  }
  if (validChildren.length === 0) return null;
  if (validChildren.length === 1 && !('combinator' in node.children[0]!)) {
    return validChildren[0]!;
  }
  return node.combinator === 'and' ? { and: validChildren } : { or: validChildren };
}

const VALUE_LESS_OPS = new Set<FilterOperator>([
  'is_empty',
  'is_not_empty',
  'today',
  'tomorrow',
  'yesterday',
  'past_week',
  'past_month',
  'past_year',
  'next_week',
  'next_month',
  'next_year',
  'this_week',
  'this_month',
  'this_year',
]);

interface FilterGroupEditorProps {
  group: FilterGroupNode;
  properties: readonly ClientPropertyDef[];
  depth: number;
  pathPrefix: string;
  onChange: (next: FilterGroupNode) => void;
  onRemoveSelf?: () => void;
}

function FilterGroupEditor({
  group,
  properties,
  depth,
  pathPrefix,
  onChange,
  onRemoveSelf,
}: FilterGroupEditorProps) {
  const defaultProp = properties[0];

  const updateChild = (idx: number, nextChild: FilterCondition | FilterGroupNode) => {
    const next = [...group.children];
    next[idx] = nextChild;
    onChange({ ...group, children: next });
  };

  const removeChild = (idx: number) => {
    const next = group.children.filter((_, i) => i !== idx);
    onChange({ ...group, children: next });
  };

  const addRule = () => {
    if (!defaultProp) return;
    const ops = getOperatorsForPropertyType(defaultProp.type);
    onChange({
      ...group,
      children: [
        ...group.children,
        { property_id: defaultProp.id, operator: ops[0] ?? 'equals', value: '' },
      ],
    });
  };

  const addNestedGroup = () => {
    if (!defaultProp) return;
    const ops = getOperatorsForPropertyType(defaultProp.type);
    onChange({
      ...group,
      children: [
        ...group.children,
        {
          combinator: group.combinator === 'and' ? 'or' : 'and',
          children: [{ property_id: defaultProp.id, operator: ops[0] ?? 'equals', value: '' }],
        },
      ],
    });
  };

  return (
    <div
      data-testid={`filter-group-${pathPrefix}`}
      className={`space-y-2 rounded-lg border p-3 ${
        depth === 0
          ? 'border-neutral-200 bg-neutral-50/50 dark:border-neutral-700 dark:bg-neutral-900/50'
          : 'border-blue-300/60 bg-blue-50/30 dark:border-blue-700/60 dark:bg-blue-950/20'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-neutral-500">Match</span>
          <select
            data-testid={`filter-combinator-${pathPrefix}`}
            value={group.combinator}
            onChange={(e) =>
              onChange({ ...group, combinator: e.target.value === 'or' ? 'or' : 'and' })
            }
            className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs font-semibold uppercase dark:border-neutral-600 dark:bg-neutral-800"
          >
            <option value="and">AND</option>
            <option value="or">OR</option>
          </select>
          <span className="text-neutral-500">of the following rules:</span>
        </div>
        {onRemoveSelf && (
          <button
            type="button"
            onClick={onRemoveSelf}
            className="rounded p-1 text-neutral-400 hover:bg-red-500/10 hover:text-red-500"
            title="Remove group"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-2">
        {group.children.map((child, idx) => {
          const childPath = `${pathPrefix}-${idx}`;
          if ('combinator' in child) {
            return (
              <FilterGroupEditor
                key={childPath}
                group={child}
                properties={properties}
                depth={depth + 1}
                pathPrefix={childPath}
                onChange={(next) => updateChild(idx, next)}
                onRemoveSelf={() => removeChild(idx)}
              />
            );
          }

          const prop = properties.find((p) => p.id === child.property_id) ?? defaultProp;
          const operators = prop
            ? getOperatorsForPropertyType(prop.type)
            : (['equals'] as FilterOperator[]);
          const needsValue = !VALUE_LESS_OPS.has(child.operator);
          const selectOpts = prop ? getSelectOptions(prop) : [];
          const statusCfg = prop ? getStatusConfig(prop) : null;

          return (
            <div
              key={childPath}
              data-testid={`filter-rule-${childPath}`}
              className="flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 bg-white p-2 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <span className="w-10 text-center text-[11px] font-medium uppercase text-neutral-400">
                {idx === 0 ? 'Where' : group.combinator}
              </span>

              <select
                data-testid={`filter-prop-${childPath}`}
                value={child.property_id}
                onChange={(e) => {
                  const nextProp = properties.find((p) => p.id === e.target.value);
                  const nextOps = nextProp
                    ? getOperatorsForPropertyType(nextProp.type)
                    : ['equals'];
                  updateChild(idx, {
                    property_id: e.target.value,
                    operator: nextOps[0] as FilterOperator,
                    value: nextProp?.type === 'checkbox' ? true : '',
                  });
                }}
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
              >
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                data-testid={`filter-op-${childPath}`}
                value={child.operator}
                onChange={(e) =>
                  updateChild(idx, {
                    ...child,
                    operator: e.target.value as FilterOperator,
                  })
                }
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
              >
                {operators.map((op) => (
                  <option key={op} value={op}>
                    {FILTER_OPERATOR_LABELS[op]}
                  </option>
                ))}
              </select>

              {needsValue && prop && (
                <>
                  {prop.type === 'checkbox' ? (
                    <select
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? 'true')}
                      onChange={(e) =>
                        updateChild(idx, { ...child, value: e.target.value === 'true' })
                      }
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                    >
                      <option value="true">Checked</option>
                      <option value="false">Unchecked</option>
                    </select>
                  ) : (child.operator === 'status_group_equals' ||
                      child.operator === 'status_group_does_not_equal') &&
                    statusCfg ? (
                    <select
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? '')}
                      onChange={(e) => updateChild(idx, { ...child, value: e.target.value })}
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                    >
                      <option value="">Choose group...</option>
                      {statusCfg.groups.map((g) => (
                        <option key={g.key} value={g.key}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  ) : (prop.type === 'select' ||
                      prop.type === 'status' ||
                      prop.type === 'multi_select') &&
                    selectOpts.length > 0 ? (
                    <select
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? '')}
                      onChange={(e) => updateChild(idx, { ...child, value: e.target.value })}
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                    >
                      <option value="">Choose option...</option>
                      {selectOpts.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      data-testid={`filter-val-${childPath}`}
                      type={
                        prop.type === 'number' ? 'number' : prop.type === 'date' ? 'date' : 'text'
                      }
                      value={String(child.value ?? '')}
                      onChange={(e) =>
                        updateChild(idx, {
                          ...child,
                          value:
                            prop.type === 'number' && e.target.value !== ''
                              ? Number(e.target.value)
                              : e.target.value,
                        })
                      }
                      placeholder="Value..."
                      className="min-w-[120px] flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                    />
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => removeChild(idx)}
                className="ml-auto rounded p-1 text-neutral-400 hover:bg-red-500/10 hover:text-red-500"
                title="Remove rule"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          data-testid={`filter-add-rule-${pathPrefix}`}
          onClick={addRule}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-200/70 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          <Plus className="h-3.5 w-3.5" />
          Add filter rule
        </button>
        {depth < 3 && (
          <button
            type="button"
            data-testid={`filter-add-group-${pathPrefix}`}
            onClick={addNestedGroup}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Add filter group
          </button>
        )}
      </div>
    </div>
  );
}

export interface FilterModalProps {
  filter: DatabaseFilter | null;
  properties: readonly ClientPropertyDef[];
  onApply: (next: DatabaseFilter | null) => void;
  onClose: () => void;
}

export function FilterModal({ filter, properties, onApply, onClose }: FilterModalProps) {
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => pushEscapeHandler(`filter-modal-${escapeId}`, () => onCloseRef.current()),
    [escapeId],
  );
  const defaultPropId = properties[0]?.id ?? '';
  const [root, setRoot] = useState<FilterGroupNode>(() => normalizeToGroup(filter, defaultPropId));

  return (
    <div
      data-testid="advanced-filter-modal"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/35 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-xl border border-neutral-200 bg-white p-4 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Advanced Filter Groups</h3>
            <p className="text-xs text-neutral-500">
              Combine rules with nested AND / OR logic groups.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close filter modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <FilterGroupEditor
          group={root}
          properties={properties}
          depth={0}
          pathPrefix="root"
          onChange={setRoot}
        />

        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            data-testid="filter-clear-all-btn"
            onClick={() => {
              onApply(null);
              onClose();
            }}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/10"
          >
            Clear all filters
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="filter-apply-btn"
              onClick={() => {
                onApply(serializeGroup(root));
                onClose();
              }}
              className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Apply filters
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
