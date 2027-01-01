import { compileFormula, evaluateCompiled, type FormulaValue } from '@yesson/formula';
import { computeAnchoredPosition, pushEscapeHandler } from '@yesson/ui';
import { AlertCircle, CheckCircle2, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { insertTextAtCursor } from './blob-upload';
import {
  buildFormulaSchemaMap,
  formatFormulaDisplayValue,
  getRawPropertyValue,
} from './query-client';
import type { ClientDatabaseRow, ClientPropertyDef } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';

export interface FormulaEditorPopoverProps {
  property: ClientPropertyDef;
  properties: readonly ClientPropertyDef[];
  sampleRow: ClientDatabaseRow | null;
  anchorEl?: HTMLElement | null;
  onSave: (expression: string) => void;
  onClose: () => void;
}

const FORMULA_FUNCTIONS = [
  {
    label: 'if()',
    hint: 'if(condition, then, else)',
    code: 'if(prop("Done"), "Complete", "Open")',
  },
  {
    label: 'style()',
    hint: 'style(text, ...styles)',
    code: 'style(format(prop("Points")), "b", "green")',
  },
  { label: 'round()', hint: 'round(number)', code: 'round(prop("Points") * 1.5)' },
  {
    label: 'concat()',
    hint: 'concat(a, b, ...)',
    code: 'concat(prop("Name"), " (", format(prop("Points")), ")")',
  },
  {
    label: 'dateBetween()',
    hint: 'dateBetween(d1, d2, unit)',
    code: 'dateBetween(prop("Due Date"), today(), "days")',
  },
  { label: 'empty()', hint: 'empty(value)', code: 'empty(prop("Due Date"))' },
] as const;

export function FormulaEditorPopover({
  property,
  properties,
  sampleRow,
  anchorEl,
  onSave,
  onClose,
}: FormulaEditorPopoverProps) {
  const { t } = useI18n();
  const initialExpr = String(property.config['expression'] ?? '');
  const [expression, setExpression] = useState(initialExpr);
  const [hoveredHint, setHoveredHint] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const portalId = useId();
  const [pos, setPos] = useState<{ top: number; left: number; anchored: boolean }>({
    top: 80,
    left: 80,
    anchored: false,
  });

  useLayoutEffect(() => {
    if (!anchorEl) {
      setPos({ top: 0, left: 0, anchored: false });
      return;
    }
    const update = () => {
      const rect = anchorEl.getBoundingClientRect();
      const computed = computeAnchoredPosition({
        anchor: rect,
        floating: { width: 480, height: 400 },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        side: 'bottom',
        align: 'start',
        sideOffset: 6,
        padding: 12,
      });
      setPos({ top: computed.top, left: computed.left, anchored: true });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchorEl]);

  useEffect(() => {
    const unregisterEscape = pushEscapeHandler(portalId, onClose);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [portalId, onClose, anchorEl]);

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    const { value: next, caret } = insertTextAtCursor(
      expression,
      snippet,
      el?.selectionStart,
      el?.selectionEnd,
    );
    setExpression(next);
    window.requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(caret, caret);
      }
    });
  };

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
      return {
        errors: [],
        preview: t('databases.noRowsToPreview'),
        returnType: compiled.returnType,
      };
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
  }, [expression, properties, sampleRow, schemaMap, t]);

  const hasErrors = analysis.errors.length > 0;

  const content = (
    <div
      ref={panelRef}
      data-testid="formula-editor-popover"
      onClick={(e) => e.stopPropagation()}
      className={
        pos.anchored
          ? 'fixed z-[var(--yesson-z-popover,65)] w-[480px] max-w-[92vw] rounded-[12px] border p-4'
          : 'w-full max-w-xl rounded-[12px] border p-4'
      }
      style={{
        ...(pos.anchored ? { top: pos.top, left: pos.left } : {}),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-modal)',
      }}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className="rounded px-1.5 py-0.5 font-mono text-xs font-semibold"
            style={{
              backgroundColor: 'var(--yesson-bg-purple)',
              color: 'var(--yesson-color-purple)',
            }}
          >
            Σ
          </span>
          <h3 className="text-sm font-semibold">
            {t('databases.editFormulaName', { name: property.name })}
          </h3>
          <span
            className="rounded px-1.5 py-0.5 text-[11px]"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {t('automations.formula20')}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
          aria-label={t('databases.closeFormulaEditor')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <textarea
        ref={textareaRef}
        autoFocus
        data-testid="formula-expression-input"
        value={expression}
        onChange={(e) => setExpression(e.target.value)}
        placeholder={t('databases.eGPropPoints10')}
        rows={4}
        spellCheck={false}
        className="w-full rounded-[8px] border p-2.5 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border-strong)',
          color: 'var(--yesson-text)',
        }}
      />

      {/* Live Diagnostics / Preview */}
      <div
        className="mt-2.5 rounded-[8px] border p-2.5 text-xs"
        style={{
          backgroundColor: hasErrors ? 'var(--yesson-danger-bg)' : 'var(--yesson-bg-subtle)',
          borderColor: hasErrors ? 'var(--yesson-danger)' : 'var(--yesson-border)',
        }}
      >
        {hasErrors ? (
          <div
            data-testid="formula-error-banner"
            className="space-y-1"
            style={{ color: 'var(--yesson-danger)' }}
          >
            {analysis.errors.map((err, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <span className="font-medium">
                    {err.line !== undefined
                      ? t('databases.lineLineColColumn', {
                          line: err.line,
                          column: err.column ?? 1,
                        })
                      : ''}
                    {err.message}
                  </span>
                  {err.hint && <div className="text-[11px] opacity-80">{err.hint}</div>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex items-center gap-1.5"
              style={{ color: 'var(--yesson-color-green)' }}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span className="font-medium">{t('databases.preview')}</span>
              <span
                data-testid="formula-preview-value"
                className="rounded px-1.5 py-0.5 font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              >
                {analysis.preview}
              </span>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.returnsReturnType', { returnType: analysis.returnType })}
            </span>
          </div>
        )}
      </div>

      {/* Clickable Property Chips (insert at cursor) */}
      <div className="mt-3">
        <div
          className="mb-1.5 text-[11px] font-medium uppercase tracking-wide"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {t('databases.propertiesInsertAtCursor')}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {properties
            .filter((p) => p.id !== property.id)
            .map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`formula-prop-chip-${p.name.toLowerCase().replace(/\s+/g, '-')}`}
                onClick={() => insertSnippet(`prop("${p.name}")`)}
                className="rounded-[5px] border px-2 py-0.5 font-mono text-[11px] yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text)',
                }}
              >
                {p.name}
              </button>
            ))}
        </div>
      </div>

      {/* Function Chips (insert at cursor + syntax hint) */}
      <div className="mt-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span
            className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Sparkles className="h-3 w-3" />
            {t('databases.functions')}
          </span>
          {hoveredHint && (
            <span className="font-mono text-[11px]" style={{ color: 'var(--yesson-accent)' }}>
              {hoveredHint}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FORMULA_FUNCTIONS.map((s) => (
            <button
              key={s.label}
              type="button"
              onMouseEnter={() => setHoveredHint(s.hint)}
              onMouseLeave={() => setHoveredHint(null)}
              onClick={() => insertSnippet(s.code)}
              className="rounded-[5px] border px-2 py-0.5 font-mono text-[11px] yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text-muted)',
              }}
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
          className="rounded-[6px] px-3 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          data-testid="formula-save-btn"
          disabled={hasErrors}
          onClick={() => {
            onSave(expression.trim());
            onClose();
          }}
          className="rounded-[6px] px-3 py-1.5 text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          style={{
            backgroundColor: 'var(--yesson-accent-bg)',
            color: 'var(--yesson-accent-fg)',
          }}
        >
          {t('editor.done')}
        </button>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    pos.anchored ? (
      content
    ) : (
      <div
        className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center p-4"
        style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.35))' }}
        onClick={onClose}
      >
        {content}
      </div>
    ),
    document.body,
  );
}
