import type { DatabaseFilter, FilterCondition, FilterOperator } from '@yesson/contracts';
import { Button, Dialog, Select, Tooltip } from '@yesson/ui';
import { FolderPlus, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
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
      className="space-y-2 rounded-lg border p-3"
      style={
        depth === 0
          ? {
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }
          : {
              borderColor: 'var(--yesson-accent)',
              backgroundColor: 'var(--yesson-accent-subtle)',
            }
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span style={{ color: 'var(--yesson-text-muted)' }}>Match</span>
          <Select
            aria-label="Filter group combinator"
            data-testid={`filter-combinator-${pathPrefix}`}
            value={group.combinator}
            onValueChange={(v) => onChange({ ...group, combinator: v === 'or' ? 'or' : 'and' })}
            options={[
              { value: 'and', label: 'AND' },
              { value: 'or', label: 'OR' },
            ]}
            className="h-7 min-w-[76px] text-xs font-semibold uppercase"
          />
          <span style={{ color: 'var(--yesson-text-muted)' }}>of the following rules:</span>
        </div>
        {onRemoveSelf && (
          <Tooltip content="Remove group" side="top">
            <button
              type="button"
              onClick={onRemoveSelf}
              className="rounded p-1 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-danger)' }}
              aria-label="Remove group"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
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
              className="flex flex-wrap items-center gap-2 rounded-md border p-2"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <span
                className="w-10 text-center text-[11px] font-medium uppercase"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {idx === 0 ? 'Where' : group.combinator}
              </span>

              <Select
                aria-label="Filter property"
                data-testid={`filter-prop-${childPath}`}
                value={child.property_id}
                onValueChange={(nextPropId) => {
                  const nextProp = properties.find((p) => p.id === nextPropId);
                  const nextOps = nextProp
                    ? getOperatorsForPropertyType(nextProp.type)
                    : ['equals'];
                  updateChild(idx, {
                    property_id: nextPropId,
                    operator: nextOps[0] as FilterOperator,
                    value: nextProp?.type === 'checkbox' ? true : '',
                  });
                }}
                options={properties.map((p) => ({ value: p.id, label: p.name }))}
                className="h-7 min-w-[116px] text-xs"
              />

              <Select
                aria-label="Filter operator"
                data-testid={`filter-op-${childPath}`}
                value={child.operator}
                onValueChange={(op) =>
                  updateChild(idx, {
                    ...child,
                    operator: op as FilterOperator,
                  })
                }
                options={operators.map((op) => ({
                  value: op,
                  label: FILTER_OPERATOR_LABELS[op],
                }))}
                className="h-7 min-w-[120px] text-xs"
              />

              {needsValue && prop && (
                <>
                  {prop.type === 'checkbox' ? (
                    <Select
                      aria-label="Filter checkbox value"
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? 'true')}
                      onValueChange={(v) => updateChild(idx, { ...child, value: v === 'true' })}
                      options={[
                        { value: 'true', label: 'Checked' },
                        { value: 'false', label: 'Unchecked' },
                      ]}
                      className="h-7 min-w-[110px] text-xs"
                    />
                  ) : (child.operator === 'status_group_equals' ||
                      child.operator === 'status_group_does_not_equal') &&
                    statusCfg ? (
                    <Select
                      aria-label="Filter status group"
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? '')}
                      onValueChange={(v) => updateChild(idx, { ...child, value: v })}
                      placeholder="Choose group..."
                      options={statusCfg.groups.map((g) => ({ value: g.key, label: g.name }))}
                      className="h-7 min-w-[130px] text-xs"
                    />
                  ) : (prop.type === 'select' ||
                      prop.type === 'status' ||
                      prop.type === 'multi_select') &&
                    selectOpts.length > 0 ? (
                    <Select
                      aria-label="Filter option value"
                      data-testid={`filter-val-${childPath}`}
                      value={String(child.value ?? '')}
                      onValueChange={(v) => updateChild(idx, { ...child, value: v })}
                      placeholder="Choose option..."
                      options={selectOpts.map((opt) => ({ value: opt.id, label: opt.name }))}
                      className="h-7 min-w-[130px] text-xs"
                    />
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
                      className="yesson-input-shell h-7 min-w-[120px] flex-1 rounded-[6px] border px-2 text-xs outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  )}
                </>
              )}

              <Tooltip content="Remove rule" side="top" className="ml-auto">
                <button
                  type="button"
                  onClick={() => removeChild(idx)}
                  className="rounded p-1 yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-danger)' }}
                  aria-label="Remove rule"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          data-testid={`filter-add-rule-${pathPrefix}`}
          onClick={addRule}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          Add filter rule
        </button>
        {depth < 3 && (
          <button
            type="button"
            data-testid={`filter-add-group-${pathPrefix}`}
            onClick={addNestedGroup}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-accent)' }}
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
  const defaultPropId = properties[0]?.id ?? '';
  const [root, setRoot] = useState<FilterGroupNode>(() => normalizeToGroup(filter, defaultPropId));

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Advanced Filter Groups"
      data-testid="advanced-filter-modal"
      className="max-h-[85vh] w-full max-w-2xl overflow-auto p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">Advanced Filter Groups</h3>
          <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            Combine rules with nested AND / OR logic groups.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="filter-clear-all-btn"
          style={{ color: 'var(--yesson-danger)' }}
          onClick={() => {
            onApply(null);
            onClose();
          }}
        >
          Clear all filters
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="filter-apply-btn"
            onClick={() => {
              onApply(serializeGroup(root));
              onClose();
            }}
          >
            Apply filters
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
