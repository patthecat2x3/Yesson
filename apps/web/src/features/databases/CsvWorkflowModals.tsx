import {
  type CsvImportColumnMapping,
  type CsvMergeColumnMapping,
  PROTECTED_CSV_MERGE_TYPES,
  type PropertyType,
  inferCsvSchema,
  parseCsv,
  planCsvMerge,
} from '@yesson/contracts';
import { pushEscapeHandler } from '@yesson/ui';
import { FileSpreadsheet, ShieldCheck, Upload, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { type ClientCollection, PROPERTY_TYPE_LABELS } from './types';

const IMPORTABLE_TYPES: readonly PropertyType[] = [
  'text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'place',
];

// ---------------------------------------------------------------------------
// CSV Import Modal (New Database with Type Inference & Column-Mapping Preview)
// ---------------------------------------------------------------------------

export interface CsvImportModalProps {
  onClose: () => void;
  onImport: (payload: { title: string; csv: string; columns: CsvImportColumnMapping[] }) => void;
}

export function CsvImportModal({ onClose, onImport }: CsvImportModalProps) {
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => pushEscapeHandler(`csv-import-${escapeId}`, () => onCloseRef.current()),
    [escapeId],
  );
  const [title, setTitle] = useState('Imported CSV');
  const [csvText, setCsvText] = useState('');
  const [overrides, setOverrides] = useState<
    Record<number, { name?: string; type?: PropertyType; skip?: boolean }>
  >({});
  const [primaryIdx, setPrimaryIdx] = useState<number>(0);

  const parsed = useMemo(() => parseCsv(csvText), [csvText]);
  const inferred = useMemo(() => inferCsvSchema(parsed), [parsed]);

  const effectiveColumns = useMemo<CsvImportColumnMapping[]>(() => {
    return inferred.map((col) => {
      const ov = overrides[col.source_index];
      const isPrimary = col.source_index === primaryIdx;
      return {
        source_index: col.source_index,
        name: ov?.name ?? col.header,
        type: isPrimary
          ? 'title'
          : (ov?.type ?? (col.inferred_type === 'title' ? 'text' : col.inferred_type)),
        config: !ov?.type ? col.inferred_config : undefined,
        is_primary: isPrimary,
        skip: isPrimary ? false : (ov?.skip ?? false),
      };
    });
  }, [inferred, overrides, primaryIdx]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setOverrides({});
    setPrimaryIdx(0);
    const cleanName = file.name.replace(/\.csv$/i, '').trim();
    if (cleanName) setTitle(cleanName);
  };

  const canImport = parsed.headers.length > 0 && effectiveColumns.some((c) => !c.skip);

  return (
    <div
      data-testid="csv-import-modal"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileSpreadsheet className="h-4 w-4 text-blue-600" />
            <span>Import CSV as new database</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-neutral-600 dark:text-neutral-300">
                Database title
              </label>
              <input
                data-testid="csv-import-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                placeholder="Imported CSV"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-neutral-600 dark:text-neutral-300">
                Upload .csv file
              </label>
              <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 bg-neutral-50 px-3 py-1.5 font-medium text-neutral-600 hover:border-blue-500 hover:text-blue-600 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-300">
                <Upload className="h-3.5 w-3.5" />
                <span>Choose CSV file</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  data-testid="csv-import-file-input"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-neutral-600 dark:text-neutral-300">
              Or paste RFC-4180 CSV content
            </label>
            <textarea
              data-testid="csv-import-textarea"
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setOverrides({});
                setPrimaryIdx(0);
              }}
              rows={4}
              placeholder={
                'Name,Budget,Due,Done,Priority,Website,Email\nLaunch,$1200,2026-12-20,true,High,https://example.com,a@example.com'
              }
              className="w-full rounded-md border border-neutral-300 bg-white p-2 font-mono text-[11px] dark:border-neutral-700 dark:bg-neutral-950"
            />
          </div>

          {inferred.length > 0 && (
            <div data-testid="csv-import-preview" className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                  Column-mapping preview ({inferred.length} columns · {parsed.rows.length} rows)
                </span>
              </div>
              <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-neutral-50 text-[11px] text-neutral-500 dark:bg-neutral-800/60">
                    <tr>
                      <th className="px-2.5 py-1.5">Include</th>
                      <th className="px-2.5 py-1.5">Property name</th>
                      <th className="px-2.5 py-1.5">Inferred type</th>
                      <th className="px-2.5 py-1.5">Primary</th>
                      <th className="px-2.5 py-1.5">Sample values</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--yesson-border)]">
                    {inferred.map((col) => {
                      const eff = effectiveColumns[col.source_index]!;
                      return (
                        <tr
                          key={col.source_index}
                          data-testid={`csv-import-col-${col.source_index}`}
                          className={eff.skip ? 'opacity-50' : ''}
                        >
                          <td className="px-2.5 py-1.5">
                            <input
                              type="checkbox"
                              disabled={eff.is_primary}
                              checked={!eff.skip}
                              data-testid={`csv-import-include-${col.source_index}`}
                              onChange={(e) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    skip: !e.target.checked,
                                  },
                                }))
                              }
                            />
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              data-testid={`csv-import-name-${col.source_index}`}
                              value={eff.name}
                              onChange={(e) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    name: e.target.value,
                                  },
                                }))
                              }
                              className="w-32 rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                            />
                          </td>
                          <td className="px-2.5 py-1.5">
                            {eff.is_primary ? (
                              <span
                                data-testid={`csv-import-type-${col.source_index}`}
                                className="rounded bg-blue-500/10 px-2 py-0.5 font-medium text-blue-700 dark:text-blue-300"
                              >
                                Title
                              </span>
                            ) : (
                              <select
                                data-testid={`csv-import-type-${col.source_index}`}
                                value={eff.type}
                                onChange={(e) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [col.source_index]: {
                                      ...prev[col.source_index],
                                      type: e.target.value as PropertyType,
                                    },
                                  }))
                                }
                                className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                              >
                                {IMPORTABLE_TYPES.map((t) => (
                                  <option key={t} value={t}>
                                    {PROPERTY_TYPE_LABELS[t] ?? t}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="radio"
                              name="csv-primary-col"
                              checked={eff.is_primary}
                              onChange={() => setPrimaryIdx(col.source_index)}
                            />
                          </td>
                          <td className="max-w-[220px] truncate px-2.5 py-1.5 text-neutral-500">
                            {col.sample_values.slice(0, 3).join(' · ') || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-4 py-2.5 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canImport}
            data-testid="csv-import-confirm-btn"
            onClick={() => {
              if (!canImport) return;
              onImport({
                title: title.trim() || 'Imported CSV',
                csv: csvText,
                columns: effectiveColumns,
              });
            }}
            className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            Import {parsed.rows.length} rows
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV Merge Modal (Merge into Existing Database Safely)
// ---------------------------------------------------------------------------

export interface CsvMergeModalProps {
  collection: ClientCollection;
  onClose: () => void;
  onMerge: (payload: { csv: string; columnMappings: CsvMergeColumnMapping[] }) => void;
}

export function CsvMergeModal({ collection, onClose, onMerge }: CsvMergeModalProps) {
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => pushEscapeHandler(`csv-merge-${escapeId}`, () => onCloseRef.current()),
    [escapeId],
  );
  const [csvText, setCsvText] = useState('');
  const [overrides, setOverrides] = useState<
    Record<
      number,
      {
        action?: 'match' | 'create' | 'skip';
        target_property_id?: string | null;
        type?: PropertyType;
      }
    >
  >({});

  const parsed = useMemo(() => parseCsv(csvText), [csvText]);

  const autoPlan = useMemo(() => {
    if (parsed.headers.length === 0) return [];
    return planCsvMerge(
      parsed,
      collection.properties.map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        is_primary: p.isPrimary,
        config: p.config,
      })),
    );
  }, [collection.properties, parsed]);

  const writableExistingProps = useMemo(
    () => collection.properties.filter((p) => !PROTECTED_CSV_MERGE_TYPES.has(p.type)),
    [collection.properties],
  );

  const effectiveMappings = useMemo<CsvMergeColumnMapping[]>(() => {
    return autoPlan.map((col) => {
      const ov = overrides[col.source_index];
      const action = ov?.action ?? col.action;
      return {
        source_index: col.source_index,
        action,
        target_property_id:
          action === 'match'
            ? (ov?.target_property_id ??
              col.target_property_id ??
              writableExistingProps[0]?.id ??
              null)
            : null,
        name: col.header,
        type:
          action === 'create'
            ? (ov?.type ??
              (col.target_property_type === 'title' ? 'text' : col.target_property_type))
            : col.target_property_type,
        config: col.inferred_config,
      };
    });
  }, [autoPlan, overrides, writableExistingProps]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setOverrides({});
  };

  const canMerge = parsed.headers.length > 0 && parsed.rows.length > 0;

  return (
    <div
      data-testid="csv-merge-modal"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            <span>Merge with CSV into &ldquo;{collection.title}&rdquo;</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              Existing properties, formulas, rollups, and relations are never overwritten or
              corrupted. Unmatched CSV columns can be created automatically or skipped.
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-neutral-300 bg-neutral-50 px-3 py-1.5 font-medium text-neutral-600 hover:border-blue-500 hover:text-blue-600 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-300">
              <Upload className="h-3.5 w-3.5" />
              <span>Choose CSV file</span>
              <input
                type="file"
                accept=".csv,text/csv"
                data-testid="csv-merge-file-input"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label className="mb-1 block font-medium text-neutral-600 dark:text-neutral-300">
              Paste CSV rows to merge
            </label>
            <textarea
              data-testid="csv-merge-textarea"
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setOverrides({});
              }}
              rows={4}
              placeholder={'Name,Points,Score,Department\nMerged item,15,999,Engineering'}
              className="w-full rounded-md border border-neutral-300 bg-white p-2 font-mono text-[11px] dark:border-neutral-700 dark:bg-neutral-950"
            />
          </div>

          {autoPlan.length > 0 && (
            <div data-testid="csv-merge-preview" className="space-y-2">
              <div className="font-semibold text-neutral-700 dark:text-neutral-200">
                Column matching preview ({autoPlan.length} columns · {parsed.rows.length} rows)
              </div>
              <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-neutral-50 text-[11px] text-neutral-500 dark:bg-neutral-800/60">
                    <tr>
                      <th className="px-2.5 py-1.5">CSV column</th>
                      <th className="px-2.5 py-1.5">Action</th>
                      <th className="px-2.5 py-1.5">Target / New type</th>
                      <th className="px-2.5 py-1.5">Sample</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--yesson-border)]">
                    {autoPlan.map((col) => {
                      const eff = effectiveMappings[col.source_index]!;
                      return (
                        <tr
                          key={col.source_index}
                          data-testid={`csv-merge-col-${col.source_index}`}
                        >
                          <td className="px-2.5 py-1.5 font-medium">{col.header}</td>
                          <td className="px-2.5 py-1.5">
                            <select
                              data-testid={`csv-merge-action-${col.source_index}`}
                              value={eff.action}
                              onChange={(e) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    action: e.target.value as 'match' | 'create' | 'skip',
                                  },
                                }))
                              }
                              className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                            >
                              <option value="match">Match existing</option>
                              <option value="create">Create new property</option>
                              <option value="skip">Skip</option>
                            </select>
                          </td>
                          <td className="px-2.5 py-1.5">
                            {eff.action === 'match' ? (
                              <select
                                value={eff.target_property_id ?? ''}
                                onChange={(e) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [col.source_index]: {
                                      ...prev[col.source_index],
                                      target_property_id: e.target.value,
                                    },
                                  }))
                                }
                                className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                              >
                                {writableExistingProps.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({PROPERTY_TYPE_LABELS[p.type] ?? p.type})
                                  </option>
                                ))}
                              </select>
                            ) : eff.action === 'create' ? (
                              <select
                                value={eff.type ?? 'text'}
                                onChange={(e) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [col.source_index]: {
                                      ...prev[col.source_index],
                                      type: e.target.value as PropertyType,
                                    },
                                  }))
                                }
                                className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                              >
                                {IMPORTABLE_TYPES.map((t) => (
                                  <option key={t} value={t}>
                                    New: {PROPERTY_TYPE_LABELS[t] ?? t}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-[11px] text-neutral-500">
                                {col.protected_reason ?? 'Skipped'}
                              </span>
                            )}
                          </td>
                          <td className="max-w-[180px] truncate px-2.5 py-1.5 text-neutral-500">
                            {col.sample_values.slice(0, 2).join(' · ') || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-4 py-2.5 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canMerge}
            data-testid="csv-merge-confirm-btn"
            onClick={() => {
              if (!canMerge) return;
              onMerge({ csv: csvText, columnMappings: effectiveMappings });
            }}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            Merge {parsed.rows.length} rows
          </button>
        </div>
      </div>
    </div>
  );
}
