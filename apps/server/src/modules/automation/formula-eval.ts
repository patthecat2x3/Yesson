import {
  type AutomationValueSpec,
  type PropertyType,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
} from '@yesson/contracts';
import {
  type FormulaValue,
  compileFormula,
  evaluateCompiled,
  formatFormulaValue,
  isDateValue,
  isFormulaEmpty,
  isRichTextValue,
  richTextToPlainText,
} from '@yesson/formula';
import type { BlockRow, PropertyDefRow } from '../../db/types.js';
import { buildPropertySchemaMap } from '../databases/formulas.js';

export interface AutomationEvalContext {
  row: BlockRow;
  propertyDefs: readonly PropertyDefRow[];
  actorId: string | null;
  now: Date;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function resolveOptionLabel(propDef: PropertyDefRow, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const cfg =
    propDef.type === 'status'
      ? StatusPropertyConfigSchema.safeParse(propDef.config ?? {})
      : SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (cfg.success) {
    const match = cfg.data.options.find((o) => o.id === raw || o.name === raw);
    if (match) return match.name;
  }
  return raw;
}

function rawPropertyToFormulaValue(row: BlockRow, propDef: PropertyDefRow): FormulaValue {
  const props = (row.properties ?? {}) as Record<string, unknown>;
  const raw = propDef.type === 'title' ? row.title : props[propDef.id];
  const type = propDef.type as PropertyType;

  if (type === 'title') return row.title ?? '';
  if (type === 'created_time') return { kind: 'date', start: toIso(row.created_at), end: null };
  if (type === 'last_edited_time') return { kind: 'date', start: toIso(row.updated_at), end: null };
  if (type === 'created_by') {
    return row.created_by ? { kind: 'person', id: row.created_by, name: row.created_by } : null;
  }
  if (type === 'last_edited_by') {
    const uid = row.updated_by ?? row.created_by;
    return uid ? { kind: 'person', id: uid, name: uid } : null;
  }

  if (raw === null || raw === undefined) {
    if (type === 'checkbox') return false;
    if (type === 'multi_select' || type === 'person' || type === 'files' || type === 'relation') {
      return [];
    }
    return null;
  }

  switch (type) {
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    case 'checkbox':
      return Boolean(raw);
    case 'select':
    case 'status':
      return resolveOptionLabel(propDef, raw);
    case 'multi_select': {
      if (!Array.isArray(raw)) return [];
      const cfg = SelectPropertyConfigSchema.safeParse(propDef.config ?? {});
      const opts = cfg.success ? cfg.data.options : [];
      return raw
        .filter((v): v is string => typeof v === 'string')
        .map((id) => opts.find((o) => o.id === id || o.name === id)?.name ?? id);
    }
    case 'date': {
      if (typeof raw === 'string') return { kind: 'date', start: raw, end: null };
      if (typeof raw === 'object' && raw !== null && 'start' in raw) {
        const d = raw as { start?: unknown; end?: unknown };
        if (typeof d.start === 'string') {
          return {
            kind: 'date',
            start: d.start,
            end: typeof d.end === 'string' ? d.end : null,
          };
        }
      }
      return null;
    }
    case 'person': {
      if (!Array.isArray(raw)) return [];
      return raw
        .map((item) => {
          if (typeof item === 'string') return { kind: 'person' as const, id: item, name: item };
          if (typeof item === 'object' && item !== null && 'id' in item) {
            const p = item as { id?: unknown; name?: unknown };
            if (typeof p.id === 'string') {
              return {
                kind: 'person' as const,
                id: p.id,
                name: typeof p.name === 'string' && p.name ? p.name : p.id,
              };
            }
          }
          return null;
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);
    }
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof raw === 'string' ? raw : String(raw);
    case 'unique_id': {
      if (typeof raw === 'object' && raw !== null && 'number' in raw) {
        const u = raw as { prefix?: string | null; number?: number };
        return u.prefix ? `${u.prefix}-${u.number ?? 0}` : String(u.number ?? 0);
      }
      return String(raw);
    }
    case 'place': {
      if (typeof raw === 'object' && raw !== null && 'name' in raw) {
        return String((raw as { name?: unknown }).name ?? '');
      }
      return typeof raw === 'string' ? raw : null;
    }
    default:
      return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
        ? raw
        : null;
  }
}

/**
 * Evaluates a Formula 2.0 expression against a database row.
 */
export function evaluateAutomationFormula(
  expression: string,
  ctx: AutomationEvalContext,
): FormulaValue {
  const schema = buildPropertySchemaMap(ctx.propertyDefs);
  const compiled = compileFormula(expression, {
    properties: schema,
    strictProperties: false,
  });
  const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0 || !compiled.ast) {
    const first = errors[0] ?? compiled.diagnostics[0];
    throw new Error(
      `Formula error: ${first ? first.message : 'Invalid formula expression'}`,
    );
  }

  const properties: Record<string, FormulaValue> = {};
  for (const def of ctx.propertyDefs) {
    properties[def.name] = rawPropertyToFormulaValue(ctx.row, def);
  }

  const result = evaluateCompiled(compiled, {
    properties,
    now: ctx.now,
  });

  if (result.error) {
    throw new Error(`Formula runtime error: ${result.error.message}`);
  }
  return result.value;
}

/**
 * Converts a FormulaValue into a raw value suitable for `DatabasesService.updateRow`/`createRow`.
 */
export function formulaValueToPropertyInput(
  value: FormulaValue,
  targetProp: PropertyDefRow | null,
): unknown {
  if (isFormulaEmpty(value)) {
    if (targetProp?.type === 'title') return '';
    if (targetProp?.type === 'checkbox') return false;
    return null;
  }

  if (isDateValue(value)) {
    if (targetProp?.type === 'date') {
      return { start: value.start, end: value.end ?? null };
    }
    return value.start;
  }

  if (isRichTextValue(value)) {
    return richTextToPlainText(value);
  }

  if (typeof value === 'number') {
    if (targetProp?.type === 'number') return value;
    if (targetProp?.type === 'checkbox') return value !== 0;
    return String(value);
  }

  if (typeof value === 'boolean') {
    if (targetProp?.type === 'checkbox') return value;
    if (targetProp?.type === 'number') return value ? 1 : 0;
    return value ? 'true' : 'false';
  }

  if (typeof value === 'string') {
    if (targetProp?.type === 'number') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return value;
  }

  if (Array.isArray(value)) {
    if (targetProp?.type === 'multi_select') {
      return value.map((item) => formatFormulaValue(item)).filter(Boolean);
    }
    if (targetProp?.type === 'person') {
      return value
        .map((item) => {
          if (item && typeof item === 'object' && 'kind' in item && item.kind === 'person') {
            return { id: item.id, kind: 'user' as const };
          }
          if (typeof item === 'string') return { id: item, kind: 'user' as const };
          return null;
        })
        .filter(Boolean);
    }
    return formatFormulaValue(value);
  }

  if (typeof value === 'object' && value !== null && 'kind' in value) {
    if (value.kind === 'person') {
      if (targetProp?.type === 'person') {
        return [{ id: value.id, kind: 'user' }];
      }
      return value.name;
    }
    if (value.kind === 'page') {
      if (targetProp?.type === 'relation') {
        return [value.id];
      }
      return value.title;
    }
  }

  return formatFormulaValue(value);
}

/**
 * Resolves a static, dynamic token (`@now`, `@today`, `@trigger_actor`, `@trigger_page`),
 * or Formula 2.0 `AutomationValueSpec` into a concrete property value.
 */
export function resolveAutomationValueSpec(
  spec: AutomationValueSpec,
  targetProp: PropertyDefRow | null,
  ctx: AutomationEvalContext,
): unknown {
  if (spec.mode === 'static') {
    return spec.value;
  }

  if (spec.mode === 'dynamic') {
    switch (spec.token) {
      case 'now': {
        const iso = ctx.now.toISOString();
        if (targetProp?.type === 'date') {
          return { start: iso, end: null };
        }
        return iso;
      }
      case 'today': {
        const dateOnly = ctx.now.toISOString().slice(0, 10);
        if (targetProp?.type === 'date') {
          return { start: dateOnly, end: null };
        }
        return dateOnly;
      }
      case 'trigger_actor': {
        if (!ctx.actorId) return targetProp?.type === 'person' ? [] : null;
        if (targetProp?.type === 'person') {
          return [{ id: ctx.actorId, kind: 'user' }];
        }
        return ctx.actorId;
      }
      case 'trigger_page': {
        if (targetProp?.type === 'relation') {
          return [ctx.row.id];
        }
        return ctx.row.title || ctx.row.id;
      }
    }
  }

  const formulaResult = evaluateAutomationFormula(spec.expression, ctx);
  return formulaValueToPropertyInput(formulaResult, targetProp);
}

/**
 * Interpolates `@today`, `@now`, and `{{prop:PropertyName}}` placeholders in strings
 * (used for page titles and notification messages).
 */
export function interpolateAutomationText(
  template: string,
  ctx: AutomationEvalContext,
): string {
  const dateOnly = ctx.now.toISOString().slice(0, 10);
  const isoNow = ctx.now.toISOString();
  const byName = new Map<string, PropertyDefRow>();
  for (const def of ctx.propertyDefs) {
    byName.set(def.name.toLowerCase(), def);
  }

  return template
    .replace(/@today\b/gi, dateOnly)
    .replace(/@now\b/gi, isoNow)
    .replace(/\{\{\s*prop:([^}]+)\s*\}\}/gi, (_match, propName: string) => {
      const def = byName.get(propName.trim().toLowerCase());
      if (!def) return '';
      const val = rawPropertyToFormulaValue(ctx.row, def);
      return formatFormulaValue(val);
    });
}
