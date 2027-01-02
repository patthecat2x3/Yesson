import {
  type CsvImportColumnMapping,
  type CsvMergeColumnMapping,
  PROTECTED_CSV_MERGE_TYPES,
  type PropertyType,
  inferCsvSchema,
  parseCsv,
  planCsvMerge,
} from '@yesson/contracts';
import { Button, Checkbox, Dialog, Select } from '@yesson/ui';
import { FileSpreadsheet, ShieldCheck, Upload, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type ClientCollection, PROPERTY_TYPE_LABELS } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';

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
  const { t, tSource } = useI18n();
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
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('databases.importCsvAsNewDatabase')}
      data-testid="csv-import-modal"
      className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden p-0"
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--yesson-accent)' }} />
          <span>{t('databases.importCsvAsNewDatabase')}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('databases.closeCsvImport')}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.databaseTitle')}
            </label>
            <input
              data-testid="csv-import-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="yesson-input-shell w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
              style={{
                borderColor: 'var(--yesson-control-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
              placeholder="Imported CSV"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.uploadCsvFile')}
            </label>
            <label
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-1.5 font-medium yesson-hover"
              style={{
                borderColor: 'var(--yesson-control-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text)',
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{t('databases.chooseCsvFile')}</span>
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
          <label className="mb-1 block font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.orPasteCsvContent')}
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
            className="yesson-input-shell w-full rounded-md border p-2 font-mono text-[11px] outline-none"
            style={{
              borderColor: 'var(--yesson-control-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          />
        </div>

        {inferred.length > 0 && (
          <div data-testid="csv-import-preview" className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                {t('databases.columnMappingPreviewCountColumnsCount2', {
                  count: inferred.length,
                  count2: parsed.rows.length,
                })}
              </span>
            </div>
            <div
              className="overflow-x-auto rounded-lg border"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead
                  className="text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg-subtle)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  <tr>
                    <th className="px-2.5 py-1.5">{t('databases.include')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.propertyName')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.inferredType')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.primary')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.sampleValues')}</th>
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
                          <Checkbox
                            ariaLabel={t('databases.includeName', { name: eff.name })}
                            disabled={eff.is_primary}
                            checked={!eff.skip}
                            data-testid={`csv-import-include-${col.source_index}`}
                            onCheckedChange={(checked) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [col.source_index]: {
                                  ...prev[col.source_index],
                                  skip: !checked,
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
                            className="yesson-input-shell w-32 rounded border px-1.5 py-0.5 text-xs outline-none"
                            style={{
                              borderColor: 'var(--yesson-control-border)',
                              backgroundColor: 'var(--yesson-bg)',
                              color: 'var(--yesson-text)',
                            }}
                          />
                        </td>
                        <td className="px-2.5 py-1.5">
                          {eff.is_primary ? (
                            <span
                              data-testid={`csv-import-type-${col.source_index}`}
                              className="rounded px-2 py-0.5 font-medium"
                              style={{
                                backgroundColor: 'var(--yesson-accent-subtle)',
                                color: 'var(--yesson-accent)',
                              }}
                            >
                              {t('databases.propertyType.title')}
                            </span>
                          ) : (
                            <Select
                              aria-label={t('databases.propertyTypeForName', { name: eff.name })}
                              data-testid={`csv-import-type-${col.source_index}`}
                              value={eff.type}
                              onValueChange={(nextType) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    type: nextType as PropertyType,
                                  },
                                }))
                              }
                              options={IMPORTABLE_TYPES.map((type) => ({
                                value: type,
                                label: tSource(PROPERTY_TYPE_LABELS[type] ?? type),
                              }))}
                              className="h-7 min-w-[110px] text-xs"
                            />
                          )}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={eff.is_primary}
                            aria-label={t('databases.setNameAsPrimaryColumn', { name: eff.name })}
                            onClick={() => setPrimaryIdx(col.source_index)}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full border cursor-pointer transition-colors"
                            style={{
                              borderColor: eff.is_primary
                                ? 'var(--yesson-accent-bg)'
                                : 'var(--yesson-control-border)',
                              backgroundColor: 'var(--yesson-bg)',
                            }}
                          >
                            {eff.is_primary && (
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: 'var(--yesson-accent-bg)' }}
                              />
                            )}
                          </button>
                        </td>
                        <td
                          className="max-w-[220px] truncate px-2.5 py-1.5"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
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

      <div
        className="flex items-center justify-end gap-2 border-t px-4 py-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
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
        >
          {t('databases.importCountRows', { count: parsed.rows.length })}
        </Button>
      </div>
    </Dialog>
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
  const { t, tSource } = useI18n();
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
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('databases.mergeWithCsvIntoTitle', { title: collection.title })}
      data-testid="csv-merge-modal"
      className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden p-0"
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--yesson-color-green)' }} />
          <span>{t('databases.mergeWithCsvIntoTitle2', { title: collection.title })}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('databases.closeCsvMerge')}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-green)',
            color: 'var(--yesson-color-green)',
          }}
        >
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>{t('databases.existingPropertiesFormulasRollupsAndRelations')}</span>
        </div>

        <div className="flex items-center gap-3">
          <label
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed px-3 py-1.5 font-medium yesson-hover"
            style={{
              borderColor: 'var(--yesson-control-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text)',
            }}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t('databases.chooseCsvFile')}</span>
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
          <label className="mb-1 block font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.pasteCsvRowsToMerge')}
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
            className="yesson-input-shell w-full rounded-md border p-2 font-mono text-[11px] outline-none"
            style={{
              borderColor: 'var(--yesson-control-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          />
        </div>

        {autoPlan.length > 0 && (
          <div data-testid="csv-merge-preview" className="space-y-2">
            <div className="font-semibold">
              {t('databases.columnMatchingPreviewCountColumnsCount2', {
                count: autoPlan.length,
                count2: parsed.rows.length,
              })}
            </div>
            <div
              className="overflow-x-auto rounded-lg border"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead
                  className="text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg-subtle)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  <tr>
                    <th className="px-2.5 py-1.5">{t('databases.csvColumn')}</th>
                    <th className="px-2.5 py-1.5">{t('search.action')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.targetNewType')}</th>
                    <th className="px-2.5 py-1.5">{t('databases.sample')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--yesson-border)]">
                  {autoPlan.map((col) => {
                    const eff = effectiveMappings[col.source_index]!;
                    return (
                      <tr key={col.source_index} data-testid={`csv-merge-col-${col.source_index}`}>
                        <td className="px-2.5 py-1.5 font-medium">{col.header}</td>
                        <td className="px-2.5 py-1.5">
                          <Select
                            aria-label={t('databases.mergeActionForHeader', { header: col.header })}
                            data-testid={`csv-merge-action-${col.source_index}`}
                            value={eff.action}
                            onValueChange={(nextAction) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [col.source_index]: {
                                  ...prev[col.source_index],
                                  action: nextAction as 'match' | 'create' | 'skip',
                                },
                              }))
                            }
                            options={[
                              { value: 'match', label: t('databases.matchExisting') },
                              { value: 'create', label: t('databases.createNewProperty') },
                              { value: 'skip', label: t('databases.skip') },
                            ]}
                            className="h-7 min-w-[140px] text-xs"
                          />
                        </td>
                        <td className="px-2.5 py-1.5">
                          {eff.action === 'match' ? (
                            <Select
                              aria-label={t('databases.targetPropertyForHeader', {
                                header: col.header,
                              })}
                              value={eff.target_property_id ?? ''}
                              onValueChange={(targetId) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    target_property_id: targetId,
                                  },
                                }))
                              }
                              options={writableExistingProps.map((p) => ({
                                value: p.id,
                                label: `${p.name} (${tSource(PROPERTY_TYPE_LABELS[p.type] ?? p.type)})`,
                              }))}
                              className="h-7 min-w-[150px] text-xs"
                            />
                          ) : eff.action === 'create' ? (
                            <Select
                              aria-label={t('databases.newPropertyTypeForHeader', {
                                header: col.header,
                              })}
                              value={eff.type ?? 'text'}
                              onValueChange={(nextType) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [col.source_index]: {
                                    ...prev[col.source_index],
                                    type: nextType as PropertyType,
                                  },
                                }))
                              }
                              options={IMPORTABLE_TYPES.map((type) => ({
                                value: type,
                                label: t('databases.newValue', {
                                  value: tSource(PROPERTY_TYPE_LABELS[type] ?? type),
                                }),
                              }))}
                              className="h-7 min-w-[140px] text-xs"
                            />
                          ) : (
                            <span
                              className="text-[11px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {col.protected_reason ?? t('hosting.skipped')}
                            </span>
                          )}
                        </td>
                        <td
                          className="max-w-[180px] truncate px-2.5 py-1.5"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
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

      <div
        className="flex items-center justify-end gap-2 border-t px-4 py-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!canMerge}
          data-testid="csv-merge-confirm-btn"
          onClick={() => {
            if (!canMerge) return;
            onMerge({ csv: csvText, columnMappings: effectiveMappings });
          }}
        >
          {t('databases.mergeCountRows', { count: parsed.rows.length })}
        </Button>
      </div>
    </Dialog>
  );
}
