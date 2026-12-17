import { compileFormula, evaluateCompiled, type FormulaValue } from '@yesson/formula';
import { AlertCircle, CheckCircle2, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildFormulaSchemaMap,
  formatFormulaDisplayValue,
  getRawPropertyValue,
} from './query-client';
import type { ClientDatabaseRow, ClientPropertyDef } from './types';

export interface FormulaEditorPopoverProps {
  property: ClientPropertyDef;
  properties: readonly ClientPropertyDef[];
  sampleRow: ClientDatabaseRow | null;
  onSave: (expression: string) => void;
  onClose: () => void;
}

const FORMULA_SNIPPETS = [
  { label: 'if()', code: 'if(prop("Done"), "Complete", "Open")' },
  { label: 'style()', code: 'style(format(prop("Points")), "b", "green")' },
  { label: 'round()', code: 'round(prop("Points") * 1.5)' },
  { label: 'concat()', code: 'concat(prop("Name"), " (", format(prop("Points")), ")")' },
  { label: 'dateBetween()', code: 'dateBetween(prop("Due Date"), today(), "days")' },
] as const;

export function FormulaEditorPopover({
  property,
  properties,
  sampleRow,
  onSave,
  onClose,
}: FormulaEditorPopoverProps) {
  const initialExpr = String(property.config['expression'] ?? '');
  const [expression, setExpression] = useState(initialExpr);

  const schemaMap = useMemo(() => buildFormulaSchemaMap(properties), [properties]);

  const analysis = useMemo(() => {
    const trimmed = expression.trim();
    if (!trimmed) {
      return {
        errors: [] as Array<{ message: string; hint?: string; line?: number; column?: number }>,
        preview: '—',
        returnType: 'empty',
      };
    }

    const compiled = compileFormula(trimmed, {
      properties: schemaMap,
      strictProperties: true,
    });
    const errors = compiled.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => ({
        message: d.message,
        ...(d.hint ? { hint: d.hint } : {}),
        ...(d.span ? { line: d.span.line, column: d.span.column } : {}),
      }));

    if (errors.length > 0) {
      return { errors, preview: null, returnType: compiled.returnType };
    }

    if (!sampleRow) {
      return { errors: [], preview: '(No rows to preview)', returnType: compiled.returnType };
    }

    const propBag: Record<string, FormulaValue> = {};
    for (const p of properties) {
      if (p.type === 'formula') continue;
      const raw = getRawPropertyValue(sampleRow, p);
      if (raw === null || raw === undefined) {
        propBag[p.name] = null;
      } else if (p.type === 'number' || p.type === 'unique_id') {
        propBag[p.name] = Number(raw);
      } else if (p.type === 'checkbox') {
        propBag[p.name] = Boolean(raw);
      } else if (typeof raw === 'object' && 'start' in (raw as Record<string, unknown>)) {
        const d = raw as { start: string; end?: string | null };
        propBag[p.name] = { kind: 'date', start: d.start, end: d.end ?? null, timezone: null };
      } else if (Array.isArray(raw)) {
        propBag[p.name] = raw.map(String);
      } else {
        propBag[p.name] = String(raw);
      }
    }

    const res = evaluateCompiled(compiled, { properties: propBag });
    if (res.error) {
      return {
        errors: [{ message: res.error.message }],
        preview: null,
        returnType: compiled.returnType,
      };
    }

    return {
      errors: [],
      preview: formatFormulaDisplayValue(res.value) || '(empty)',
      returnType: compiled.returnType,
    };
  }, [expression, properties, sampleRow, schemaMap]);

  const hasErrors = analysis.errors.length > 0;

  return (
    <div
      data-testid="formula-editor-popover"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-neutral-200 bg-white p-4 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="rounded bg-purple-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-purple-600 dark:text-purple-300">
              Σ
            </span>
            <h3 className="text-sm font-semibold">Edit Formula — {property.name}</h3>
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
              Formula 2.0
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close formula editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <textarea
          data-testid="formula-expression-input"
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
          placeholder='e.g. prop("Points") * 10'
          rows={4}
          spellCheck={false}
          className="w-full rounded-lg border border-neutral-300 bg-neutral-50 p-2.5 font-mono text-xs leading-relaxed text-neutral-900 focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
        />

        {/* Live Diagnostics / Preview */}
        <div className="mt-2.5 rounded-lg border border-neutral-200 bg-neutral-50/80 p-2.5 text-xs dark:border-neutral-800 dark:bg-neutral-950/60">
          {hasErrors ? (
            <div data-testid="formula-error-banner" className="space-y-1 text-red-600 dark:text-red-400">
              {analysis.errors.map((err, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <span className="font-medium">
                      {err.line !== undefined ? `Line ${err.line}, Col ${err.column}: ` : ''}
                      {err.message}
                    </span>
                    {err.hint && <div className="text-[11px] opacity-80">{err.hint}</div>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span className="font-medium">Preview:</span>
                <span
                  data-testid="formula-preview-value"
                  className="rounded bg-white px-1.5 py-0.5 font-mono text-neutral-900 shadow-xs dark:bg-neutral-900 dark:text-neutral-100"
                >
                  {analysis.preview}
                </span>
              </div>
              <span className="text-[11px] text-neutral-500">Returns: {analysis.returnType}</span>
            </div>
          )}
        </div>

        {/* Clickable Property Chips */}
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
            Properties
          </div>
          <div className="flex flex-wrap gap-1.5">
            {properties
              .filter((p) => p.id !== property.id)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setExpression((prev) => `${prev}prop("${p.name}")`)}
                  className="rounded border border-neutral-200 bg-neutral-100/80 px-2 py-0.5 font-mono text-[11px] text-neutral-700 hover:bg-neutral-200 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                >
                  {p.name}
                </button>
              ))}
          </div>
        </div>

        {/* Quick Snippets */}
        <div className="mt-3">
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
            <Sparkles className="h-3 w-3" />
            Snippets
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FORMULA_SNIPPETS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setExpression(s.code)}
                className="rounded border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="formula-save-btn"
            disabled={hasErrors}
            onClick={() => {
              onSave(expression.trim());
              onClose();
            }}
            className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
