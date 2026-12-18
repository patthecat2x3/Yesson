import {
  ButtonPropertyConfigSchema,
  type PropertyOptionColor,
} from '@yesson/contracts';
import {
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  Phone,
  Plus,
  Sigma,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type { WorkspacePerson } from '../../types/inbox';
import { formatFormulaDisplayValue, getEffectivePropertyValue } from './query-client';
import { useDatabaseStore } from './store';
import {
  type ClientCollection,
  type ClientPropertyDef,
  type EvaluatedRow,
  getNumberConfig,
  getSelectOptions,
  getStatusConfig,
  OPTION_COLOR_CLASSES,
} from './types';

export interface PropertyEditorProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  evalRow: EvaluatedRow;
  property: ClientPropertyDef;
  people: readonly WorkspacePerson[];
  wrap?: boolean;
  compact?: boolean;
  readOnly?: boolean;
  onUpdateRow: (patch: { title?: string; properties?: Record<string, unknown> }) => void;
  onAddSelectOption: (propertyId: string, name: string, color?: PropertyOptionColor) => { id: string } | null;
  onOpenRow?: (() => void) | undefined;
  onEditFormula?: ((property: ClientPropertyDef) => void) | undefined;
}

function formatNumberDisplay(val: unknown, prop: ClientPropertyDef): string {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  const cfg = getNumberConfig(prop);
  switch (cfg.format) {
    case 'number_with_commas':
      return n.toLocaleString();
    case 'percent':
      return `${Math.round(n * 100) / 100}%`;
    case 'dollar':
      return `$${n.toLocaleString()}`;
    case 'euro':
      return `€${n.toLocaleString()}`;
    case 'pound':
      return `£${n.toLocaleString()}`;
    case 'yen':
      return `¥${n.toLocaleString()}`;
    case 'vnd':
      return `${n.toLocaleString()} ₫`;
    case 'currency':
      return `${cfg.currency_code ?? 'USD'} ${n.toLocaleString()}`;
    default:
      return String(n);
  }
}

export function PropertyEditor({
  collection,
  allCollections,
  evalRow,
  property,
  people,
  wrap = false,
  compact = false,
  readOnly = false,
  onUpdateRow,
  onAddSelectOption,
  onOpenRow,
  onEditFormula,
}: PropertyEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [newOptionName, setNewOptionName] = useState('');
  const [buttonFlash, setButtonFlash] = useState<string | null>(null);
  const store = useDatabaseStore();

  const value = getEffectivePropertyValue(evalRow, property);
  const wrapClass = wrap ? 'whitespace-normal break-words' : 'truncate whitespace-nowrap';

  // 1. Title
  if (property.type === 'title' || property.isPrimary) {
    return (
      <div className="group/title relative flex w-full items-center gap-1.5">
        {evalRow.row.icon && <span className="shrink-0 text-sm">{evalRow.row.icon}</span>}
        {editing && !readOnly ? (
          <input
            autoFocus
            data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              onUpdateRow({ title: draft });
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onUpdateRow({ title: draft });
                setEditing(false);
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            className="w-full rounded bg-white px-1 py-0.5 text-sm font-medium text-neutral-900 ring-1 ring-blue-500 focus:outline-none dark:bg-neutral-900 dark:text-neutral-100"
          />
        ) : (
          <div
            onClick={() => {
              if (!readOnly) {
                setDraft(evalRow.row.title);
                setEditing(true);
              }
            }}
            className={`min-h-[20px] flex-1 cursor-text text-sm font-medium ${wrapClass} ${
              evalRow.row.title ? '' : 'text-neutral-400'
            }`}
          >
            {evalRow.row.title || 'Untitled'}
          </div>
        )}
        {onOpenRow && !editing && (
          <button
            type="button"
            data-testid={`open-row-btn-${evalRow.row.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenRow();
            }}
            className="hidden shrink-0 items-center gap-0.5 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-600 shadow-xs hover:bg-neutral-100 group-hover/title:inline-flex dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            Open
          </button>
        )}
      </div>
    );
  }

  // 2. Checkbox
  if (property.type === 'checkbox') {
    const checked = Boolean(value);
    return (
      <label className="inline-flex cursor-pointer items-center">
        <input
          type="checkbox"
          data-testid={`cell-checkbox-${evalRow.row.id}-${property.id}`}
          checked={checked}
          disabled={readOnly}
          onChange={(e) => onUpdateRow({ properties: { [property.id]: e.target.checked } })}
          className="h-4 w-4 cursor-pointer rounded border-neutral-300 text-blue-600 accent-blue-600"
        />
      </label>
    );
  }

  // 3. Number (plain / bar / ring)
  if (property.type === 'number') {
    const cfg = getNumberConfig(property);
    const numVal = value === null || value === undefined || value === '' ? null : Number(value);
    const pct =
      numVal !== null && Number.isFinite(numVal)
        ? Math.max(0, Math.min(100, (numVal / (cfg.divide_by ?? 100)) * 100))
        : 0;

    if (editing && !readOnly) {
      return (
        <input
          autoFocus
          type="number"
          data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const parsed = draft.trim() === '' ? null : Number(draft);
            onUpdateRow({
              properties: { [property.id]: parsed !== null && Number.isFinite(parsed) ? parsed : null },
            });
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const parsed = draft.trim() === '' ? null : Number(draft);
              onUpdateRow({
                properties: { [property.id]: parsed !== null && Number.isFinite(parsed) ? parsed : null },
              });
              setEditing(false);
            } else if (e.key === 'Escape') {
              setEditing(false);
            }
          }}
          className="w-full rounded bg-white px-1 py-0.5 text-right font-mono text-xs ring-1 ring-blue-500 focus:outline-none dark:bg-neutral-900"
        />
      );
    }

    return (
      <div
        onClick={() => {
          if (!readOnly) {
            setDraft(numVal !== null ? String(numVal) : '');
            setEditing(true);
          }
        }}
        className="flex min-h-[20px] w-full cursor-text items-center justify-end gap-2 text-xs tabular-nums"
      >
        {cfg.display === 'bar' && numVal !== null && (
          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
          </div>
        )}
        {cfg.display === 'ring' && numVal !== null && (
          <span
            className="inline-block h-4 w-4 rounded-full border-2 border-emerald-500"
            title={`${Math.round(pct)}%`}
          />
        )}
        <span>{formatNumberDisplay(numVal, property)}</span>
      </div>
    );
  }

  // 4. Select & Status
  if (property.type === 'select' || property.type === 'status') {
    const options = getSelectOptions(property);
    const statusCfg = getStatusConfig(property);
    const current = options.find((o) => o.id === value || o.name === value) ?? null;
    const colorCls = current ? OPTION_COLOR_CLASSES[current.color] : OPTION_COLOR_CLASSES.default;

    return (
      <div className="relative w-full">
        <button
          type="button"
          data-testid={`cell-select-${evalRow.row.id}-${property.id}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] w-full items-center gap-1 text-left"
        >
          {current ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${colorCls.bg} ${colorCls.text}`}
            >
              {property.type === 'status' && (
                <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
              )}
              {current.name}
            </span>
          ) : (
            <span className="text-xs text-neutral-400">{compact ? '' : '—'}</span>
          )}
        </button>

        {popoverOpen && !readOnly && (
          <div
            className="absolute left-0 top-full z-40 mt-1 w-48 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            onClick={(e) => e.stopPropagation()}
          >
            {statusCfg ? (
              <div className="space-y-2">
                {statusCfg.groups.map((grp) => (
                  <div key={grp.key}>
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      {grp.name}
                    </div>
                    {grp.option_ids.map((optId) => {
                      const opt = statusCfg.options.find((o) => o.id === optId);
                      if (!opt) return null;
                      const cls = OPTION_COLOR_CLASSES[opt.color];
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            onUpdateRow({ properties: { [property.id]: opt.id } });
                            setPopoverOpen(false);
                          }}
                          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
                            {opt.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1">
                {options.map((opt) => {
                  const cls = OPTION_COLOR_CLASSES[opt.color];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onUpdateRow({ properties: { [property.id]: opt.id } });
                        setPopoverOpen(false);
                      }}
                      className="flex w-full items-center rounded px-1.5 py-1 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <span className={`rounded px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}>
                        {opt.name}
                      </span>
                    </button>
                  );
                })}
                {current && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateRow({ properties: { [property.id]: null } });
                      setPopoverOpen(false);
                    }}
                    className="w-full rounded px-1.5 py-1 text-left text-[11px] text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Clear selection
                  </button>
                )}
                <div className="mt-1 flex items-center gap-1 border-t border-neutral-200 pt-1 dark:border-neutral-700">
                  <input
                    value={newOptionName}
                    onChange={(e) => setNewOptionName(e.target.value)}
                    placeholder="New option..."
                    className="w-full rounded bg-neutral-100 px-1.5 py-1 text-xs focus:outline-none dark:bg-neutral-800"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newOptionName.trim()) {
                        const created = onAddSelectOption(property.id, newOptionName.trim());
                        if (created) {
                          onUpdateRow({ properties: { [property.id]: created.id } });
                        }
                        setNewOptionName('');
                        setPopoverOpen(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newOptionName.trim()) return;
                      const created = onAddSelectOption(property.id, newOptionName.trim());
                      if (created) {
                        onUpdateRow({ properties: { [property.id]: created.id } });
                      }
                      setNewOptionName('');
                      setPopoverOpen(false);
                    }}
                    className="rounded bg-blue-600 p-1 text-white"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // 5. Multi-select
  if (property.type === 'multi_select') {
    const options = getSelectOptions(property);
    const selectedIds = Array.isArray(value) ? (value as string[]) : [];
    const selectedOpts = selectedIds
      .map((id) => options.find((o) => o.id === id || o.name === id))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));

    return (
      <div className="relative w-full">
        <div
          data-testid={`relation-trigger-${property.name.toLowerCase().replace(/\s+/g, '-')}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {selectedOpts.map((opt) => {
            const cls = OPTION_COLOR_CLASSES[opt.color];
            return (
              <span
                key={opt.id}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${cls.bg} ${cls.text}`}
              >
                {opt.name}
              </span>
            );
          })}
          {selectedOpts.length === 0 && !compact && (
            <span className="text-xs text-neutral-400">—</span>
          )}
        </div>

        {popoverOpen && !readOnly && (
          <div
            className="absolute left-0 top-full z-40 mt-1 w-52 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              {options.map((opt) => {
                const isSelected = selectedIds.includes(opt.id);
                const cls = OPTION_COLOR_CLASSES[opt.color];
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const next = isSelected
                        ? selectedIds.filter((x) => x !== opt.id)
                        : [...selectedIds, opt.id];
                      onUpdateRow({ properties: { [property.id]: next } });
                    }}
                    className="flex w-full items-center justify-between rounded px-1.5 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <span className={`rounded px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}>
                      {opt.name}
                    </span>
                    {isSelected && <span className="text-blue-600">✓</span>}
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 flex items-center gap-1 border-t border-neutral-200 pt-1.5 dark:border-neutral-700">
              <input
                value={newOptionName}
                onChange={(e) => setNewOptionName(e.target.value)}
                placeholder="Add tag..."
                className="w-full rounded bg-neutral-100 px-1.5 py-1 text-xs focus:outline-none dark:bg-neutral-800"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newOptionName.trim()) {
                    const created = onAddSelectOption(property.id, newOptionName.trim(), 'purple');
                    if (created) {
                      onUpdateRow({ properties: { [property.id]: [...selectedIds, created.id] } });
                    }
                    setNewOptionName('');
                  }
                }}
              />
              <button
                type="button"
                onClick={() => setPopoverOpen(false)}
                className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 6. Date
  if (property.type === 'date') {
    const dateObj =
      typeof value === 'object' && value !== null && 'start' in value
        ? (value as { start: string; end?: string | null })
        : typeof value === 'string' && value
          ? { start: value }
          : null;

    if (editing && !readOnly) {
      return (
        <input
          autoFocus
          type="date"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            onUpdateRow({
              properties: { [property.id]: e.target.value ? { start: e.target.value } : null },
            });
          }}
          onBlur={() => setEditing(false)}
          className="w-full rounded bg-white px-1 py-0.5 text-xs ring-1 ring-blue-500 focus:outline-none dark:bg-neutral-900"
        />
      );
    }

    return (
      <div
        onClick={() => {
          if (!readOnly) {
            setDraft(dateObj?.start?.slice(0, 10) ?? '');
            setEditing(true);
          }
        }}
        className={`min-h-[20px] w-full cursor-pointer text-xs ${wrapClass} ${
          dateObj?.start ? '' : 'text-neutral-400'
        }`}
      >
        {dateObj?.start ? (dateObj.end ? `${dateObj.start} → ${dateObj.end}` : dateObj.start) : compact ? '' : '—'}
      </div>
    );
  }

  // 7. Person
  if (property.type === 'person') {
    const ids = Array.isArray(value) ? (value as string[]) : value ? [String(value)] : [];
    const matched = ids
      .map((id) => people.find((p) => p.id === id))
      .filter((p): p is WorkspacePerson => Boolean(p));

    return (
      <div className="relative w-full">
        <div
          data-testid={`relation-trigger-${property.name.toLowerCase().replace(/\s+/g, '-')}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {matched.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800"
            >
              <span>{p.avatar}</span>
              <span>{p.name}</span>
            </span>
          ))}
          {matched.length === 0 && !compact && <span className="text-xs text-neutral-400">—</span>}
        </div>
        {popoverOpen && !readOnly && (
          <div
            className="absolute left-0 top-full z-40 mt-1 w-48 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            onClick={(e) => e.stopPropagation()}
          >
            {people.map((person) => {
              const active = ids.includes(person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? ids.filter((x) => x !== person.id)
                      : [...ids, person.id];
                    onUpdateRow({ properties: { [property.id]: next } });
                    setPopoverOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <span className="flex items-center gap-1.5">
                    <span>{person.avatar}</span>
                    <span>{person.name}</span>
                  </span>
                  {active && <span className="text-blue-600">✓</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // 8. Formula 2.0
  if (property.type === 'formula') {
    const display = formatFormulaDisplayValue(value);
    return (
      <button
        type="button"
        data-testid={`cell-formula-${evalRow.row.id}-${property.id}`}
        onClick={(e) => {
          e.stopPropagation();
          onEditFormula?.(property);
        }}
        title="Click to edit Formula 2.0"
        className={`flex min-h-[20px] w-full items-center gap-1 text-left font-mono text-xs text-purple-700 hover:underline dark:text-purple-300 ${wrapClass}`}
      >
        <Sigma className="h-3 w-3 shrink-0 opacity-60" />
        <span>{display || '—'}</span>
      </button>
    );
  }

  // 9. Rollup
  if (property.type === 'rollup') {
    const display = formatFormulaDisplayValue(value);
    return (
      <span className={`text-xs text-neutral-600 dark:text-neutral-300 ${wrapClass}`}>
        {display || '—'}
      </span>
    );
  }

  // 10. Relation
  if (property.type === 'relation') {
    const targetColId = String(property.config['target_collection_id'] ?? collection.id);
    const targetCol = allCollections[targetColId];
    const linkedIds = Array.isArray(value) ? (value as string[]) : [];
    const linkedRows = targetCol ? targetCol.rows.filter((r) => linkedIds.includes(r.id)) : [];

    return (
      <div className="relative w-full">
        <div
          data-testid={`relation-trigger-${property.name.toLowerCase().replace(/\s+/g, '-')}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {linkedRows.map((r) => (
            <span
              key={r.id}
              className="inline-flex items-center gap-1 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] underline decoration-neutral-400 dark:bg-neutral-800"
            >
              ↗ {r.title || 'Untitled'}
            </span>
          ))}
          {linkedRows.length === 0 && !compact && <span className="text-xs text-neutral-400">—</span>}
        </div>
        {popoverOpen && targetCol && !readOnly && (
          <div
            className="absolute left-0 top-full z-40 mt-1 max-h-48 w-52 overflow-auto rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            onClick={(e) => e.stopPropagation()}
          >
            {targetCol.rows.map((r) => {
              const active = linkedIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? linkedIds.filter((x) => x !== r.id)
                      : [...linkedIds, r.id];
                    onUpdateRow({ properties: { [property.id]: next } });
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <span className="truncate">{r.title || 'Untitled'}</span>
                  {active && <span className="text-blue-600">✓</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // 11. Files & media
  if (property.type === 'files') {
    const files = Array.isArray(value)
      ? (value as Array<{ name?: string; url?: string }>)
      : [];
    return (
      <div className="flex flex-wrap items-center gap-1">
        {files.map((f, i) => (
          <span
            key={i}
            className="inline-flex items-center gap-1 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800"
          >
            <FileText className="h-3 w-3" />
            {f.name ?? f.url ?? 'File'}
          </span>
        ))}
        {!readOnly && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const url = window.prompt('Attach file URL:');
              if (url?.trim()) {
                const name = url.split('/').pop() || 'Attachment';
                onUpdateRow({ properties: { [property.id]: [...files, { name, url: url.trim() }] } });
              }
            }}
            className="rounded px-1 text-[11px] text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800"
          >
            +
          </button>
        )}
      </div>
    );
  }

  // 12. Read-only system metadata (Unique ID, Created/Edited time & by)
  if (property.type === 'unique_id') {
    const prefix = String(property.config['prefix'] ?? collection.uniqueIdPrefix ?? 'ID');
    return (
      <span className="inline-flex rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
        {prefix}-{String(value ?? evalRow.row.uniqueIdNumber)}
      </span>
    );
  }

  if (property.type === 'created_time' || property.type === 'last_edited_time') {
    const iso = String(value ?? '');
    return (
      <span className="text-xs text-neutral-500">
        {iso ? iso.slice(0, 16).replace('T', ' ') : '—'}
      </span>
    );
  }

  if (property.type === 'created_by' || property.type === 'last_edited_by') {
    const person = people.find((p) => p.id === value);
    return (
      <span className="text-xs text-neutral-600 dark:text-neutral-300">
        {person ? `${person.avatar} ${person.name}` : String(value ?? '—')}
      </span>
    );
  }

  // 12b. Place (name, address, latitude, longitude — powers Map View)
  if (property.type === 'place') {
    const placeObj =
      value && typeof value === 'object'
        ? (value as {
            name?: string;
            address?: string | null;
            latitude?: number | null;
            longitude?: number | null;
          })
        : typeof value === 'string' && value.trim()
          ? { name: value.trim() }
          : null;

    const placeName = placeObj?.name ?? '';
    const hasCoords =
      typeof placeObj?.latitude === 'number' && typeof placeObj?.longitude === 'number';

    const savePlace = (next: {
      name: string;
      address?: string;
      latitude?: string;
      longitude?: string;
    }) => {
      const trimmedName = next.name.trim();
      if (!trimmedName) {
        onUpdateRow({ properties: { [property.id]: null } });
        return;
      }
      const lat = next.latitude !== undefined && next.latitude.trim() !== '' ? Number(next.latitude) : null;
      const lng = next.longitude !== undefined && next.longitude.trim() !== '' ? Number(next.longitude) : null;
      onUpdateRow({
        properties: {
          [property.id]: {
            name: trimmedName,
            ...(next.address?.trim() ? { address: next.address.trim() } : {}),
            ...(lat !== null && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? { latitude: lat } : {}),
            ...(lng !== null && Number.isFinite(lng) && lng >= -180 && lng <= 180 ? { longitude: lng } : {}),
          },
        },
      });
    };

    return (
      <div className="relative w-full">
        <button
          type="button"
          disabled={readOnly}
          data-testid={`cell-place-${evalRow.row.id}-${property.id}`}
          onClick={() => {
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className={`flex min-h-[20px] w-full items-center gap-1 text-left text-xs ${
            placeName ? '' : 'text-neutral-400'
          }`}
        >
          {placeName && <MapPin className="h-3 w-3 shrink-0 text-rose-500" />}
          <span className="truncate">{placeName || (compact ? '' : '—')}</span>
          {hasCoords && !compact && (
            <span className="ml-auto shrink-0 text-[10px] text-neutral-400">
              {placeObj!.latitude!.toFixed(2)}, {placeObj!.longitude!.toFixed(2)}
            </span>
          )}
        </button>
        {popoverOpen && !readOnly && (
          <div
            data-testid={`place-popover-${evalRow.row.id}-${property.id}`}
            className="absolute left-0 top-full z-40 mt-1 w-64 space-y-2 rounded-lg border border-neutral-200 bg-white p-2.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
          >
            <div className="text-[11px] font-semibold text-neutral-500">Location / Place</div>
            <input
              type="text"
              placeholder="Place name (e.g. San Francisco)"
              defaultValue={placeName}
              data-testid="place-name-input"
              id={`place-name-${evalRow.row.id}-${property.id}`}
              className="w-full rounded border border-neutral-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
            />
            <input
              type="text"
              placeholder="Address (optional)"
              defaultValue={placeObj?.address ?? ''}
              data-testid="place-address-input"
              id={`place-addr-${evalRow.row.id}-${property.id}`}
              className="w-full rounded border border-neutral-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                step="any"
                placeholder="Latitude"
                defaultValue={placeObj?.latitude ?? ''}
                data-testid="place-lat-input"
                id={`place-lat-${evalRow.row.id}-${property.id}`}
                className="w-full rounded border border-neutral-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
              />
              <input
                type="number"
                step="any"
                placeholder="Longitude"
                defaultValue={placeObj?.longitude ?? ''}
                data-testid="place-lng-input"
                id={`place-lng-${evalRow.row.id}-${property.id}`}
                className="w-full rounded border border-neutral-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  onUpdateRow({ properties: { [property.id]: null } });
                  setPopoverOpen(false);
                }}
                className="text-[11px] text-neutral-500 hover:text-red-500"
              >
                Clear
              </button>
              <button
                type="button"
                data-testid="place-save-btn"
                onClick={() => {
                  const nameEl = document.getElementById(
                    `place-name-${evalRow.row.id}-${property.id}`,
                  ) as HTMLInputElement | null;
                  const addrEl = document.getElementById(
                    `place-addr-${evalRow.row.id}-${property.id}`,
                  ) as HTMLInputElement | null;
                  const latEl = document.getElementById(
                    `place-lat-${evalRow.row.id}-${property.id}`,
                  ) as HTMLInputElement | null;
                  const lngEl = document.getElementById(
                    `place-lng-${evalRow.row.id}-${property.id}`,
                  ) as HTMLInputElement | null;
                  savePlace({
                    name: nameEl?.value ?? '',
                    address: addrEl?.value ?? '',
                    latitude: latEl?.value ?? '',
                    longitude: lngEl?.value ?? '',
                  });
                  setPopoverOpen(false);
                }}
                className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
              >
                Save
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 12b. Button property (1-click row-scoped actions)
  if (property.type === 'button') {
    const parsedCfg = ButtonPropertyConfigSchema.safeParse(property.config ?? {});
    const btnLabel = parsedCfg.success ? parsedCfg.data.label : property.name || 'Run';
    const btnIcon = parsedCfg.success ? (parsedCfg.data.icon ?? '⚡') : '⚡';
    const actions = parsedCfg.success ? parsedCfg.data.actions : [];

    const handleClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      const confirmStep = actions.find((a) => a.type === 'show_confirmation');
      if (confirmStep && confirmStep.type === 'show_confirmation') {
        const confirmed = window.confirm(`${confirmStep.title}\n\n${confirmStep.message ?? ''}`);
        if (!confirmed) return;
      }
      const res = store.runButtonProperty(collection.id, evalRow.row.id, property.id);
      setButtonFlash(res.status === 'succeeded' ? 'Done' : 'Error');
      setTimeout(() => setButtonFlash(null), 1200);
    };

    return (
      <button
        type="button"
        data-testid={`button-prop-${evalRow.row.id}-${property.id}`}
        onClick={handleClick}
        className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-0.5 text-xs font-medium text-neutral-800 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700 active:scale-[0.98] dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:border-blue-500 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
      >
        {btnIcon ? <span>{btnIcon}</span> : <Zap className="h-3 w-3 text-amber-500" />}
        <span>{buttonFlash ?? btnLabel}</span>
      </button>
    );
  }

  // 13. Text / URL / Email / Phone
  const strVal = value === null || value === undefined ? '' : String(value);

  if (editing && !readOnly) {
    return (
      <input
        autoFocus
        data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          onUpdateRow({ properties: { [property.id]: draft } });
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            onUpdateRow({ properties: { [property.id]: draft } });
            setEditing(false);
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
        className="w-full rounded bg-white px-1 py-0.5 text-xs ring-1 ring-blue-500 focus:outline-none dark:bg-neutral-900"
      />
    );
  }

  return (
    <div
      onClick={() => {
        if (!readOnly) {
          setDraft(strVal);
          setEditing(true);
        }
      }}
      className={`flex min-h-[20px] w-full cursor-text items-center gap-1 text-xs ${wrapClass} ${
        strVal ? '' : 'text-neutral-400'
      }`}
    >
      {property.type === 'url' && strVal && <ExternalLink className="h-3 w-3 shrink-0 text-blue-500" />}
      {property.type === 'email' && strVal && <Mail className="h-3 w-3 shrink-0 text-neutral-400" />}
      {property.type === 'phone' && strVal && <Phone className="h-3 w-3 shrink-0 text-neutral-400" />}
      <span>{strVal || (compact ? '' : '—')}</span>
    </div>
  );
}
