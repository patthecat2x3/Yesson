export interface SourceSpan {
  start: number;
  end: number;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface FormulaDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  span: SourceSpan;
  hint?: string;
}

export type FormulaType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'list'
  | 'page'
  | 'person'
  | 'empty'
  | 'rich_text'
  | 'any';

export interface TypeInfo {
  type: FormulaType;
  elementType?: FormulaType;
}

export interface FormulaDate {
  readonly kind: 'date';
  readonly start: string;
  readonly end?: string | null;
  readonly timezone?: string | null;
  readonly hasTime?: boolean;
}

export interface RichTextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
  color?: string;
  background?: string;
  url?: string;
}

export interface RichTextSegment {
  readonly text: string;
  readonly style: Readonly<RichTextStyle>;
}

export interface FormulaRichText {
  readonly kind: 'rich_text';
  readonly segments: readonly RichTextSegment[];
}

export interface FormulaPage {
  readonly kind: 'page';
  readonly id: string;
  readonly title: string;
  readonly icon?: string | null;
  readonly url?: string | null;
  readonly properties?: Readonly<Record<string, FormulaValue>>;
}

export interface FormulaPerson {
  readonly kind: 'person';
  readonly id: string;
  readonly name?: string | null;
  readonly email?: string | null;
  readonly avatarUrl?: string | null;
}

export type FormulaValue =
  | string
  | number
  | boolean
  | null
  | FormulaDate
  | FormulaRichText
  | FormulaPage
  | FormulaPerson
  | readonly FormulaValue[];

export interface EvaluationLimits {
  maxAstDepth: number;
  maxSteps: number;
  maxMemoryNodes: number;
  maxRegexLength: number;
  maxStringLength: number;
  maxListLength: number;
}

export const DEFAULT_EVALUATION_LIMITS: Readonly<EvaluationLimits> = {
  maxAstDepth: 64,
  maxSteps: 10_000,
  maxMemoryNodes: 50_000,
  maxRegexLength: 512,
  maxStringLength: 100_000,
  maxListLength: 10_000,
};

export class FormulaError extends Error {
  readonly code: string;
  readonly span?: SourceSpan;

  constructor(code: string, message: string, span?: SourceSpan) {
    super(message);
    this.name = 'FormulaError';
    this.code = code;
    if (span !== undefined) {
      this.span = span;
    }
  }
}

export const ZERO_SPAN: SourceSpan = {
  start: 0,
  end: 0,
  line: 1,
  column: 1,
  endLine: 1,
  endColumn: 1,
};

export function mergeSpans(a: SourceSpan, b: SourceSpan): SourceSpan {
  return {
    start: a.start,
    end: b.end,
    line: a.line,
    column: a.column,
    endLine: b.endLine,
    endColumn: b.endColumn,
  };
}

// ---------------------------------------------------------------------------
// Runtime Value Guards & Helpers
// ---------------------------------------------------------------------------

export function isDateValue(value: FormulaValue): value is FormulaDate {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'date'
  );
}

export function isRichTextValue(value: FormulaValue): value is FormulaRichText {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'rich_text'
  );
}

export function isPageValue(value: FormulaValue): value is FormulaPage {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'page'
  );
}

export function isPersonValue(value: FormulaValue): value is FormulaPerson {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'person'
  );
}

export function isListValue(value: FormulaValue): value is readonly FormulaValue[] {
  return Array.isArray(value);
}

export function valueTypeOf(value: FormulaValue): FormulaType {
  if (value === null) return 'empty';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'list';
  if (isDateValue(value)) return 'date';
  if (isRichTextValue(value)) return 'rich_text';
  if (isPageValue(value)) return 'page';
  if (isPersonValue(value)) return 'person';
  return 'empty';
}

export function richTextToPlainText(value: FormulaRichText): string {
  let out = '';
  for (let i = 0; i < value.segments.length; i++) {
    out += value.segments[i]!.text;
  }
  return out;
}

/**
 * Notion Formula 2.0 `empty()` semantics:
 * null, "", 0, NaN, false, empty list, or empty rich_text are considered empty.
 */
export function isFormulaEmpty(value: FormulaValue): boolean {
  if (value === null) return true;
  if (typeof value === 'string') return value.length === 0;
  if (typeof value === 'number') return value === 0 || Number.isNaN(value);
  if (typeof value === 'boolean') return !value;
  if (Array.isArray(value)) return value.length === 0;
  if (isRichTextValue(value)) return richTextToPlainText(value).length === 0;
  return false;
}

/**
 * Truthiness in Formula 2.0 matches `!isFormulaEmpty(value)`.
 */
export function isFormulaTruthy(value: FormulaValue): boolean {
  return !isFormulaEmpty(value);
}

export function normalizeNumber(n: number): number | null {
  if (Number.isNaN(n)) return null;
  return Object.is(n, -0) ? 0 : n;
}

export function formatFormulaValue(value: FormulaValue): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '';
    return String(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (isRichTextValue(value)) return richTextToPlainText(value);
  if (isDateValue(value)) {
    return value.end ? `${value.start} → ${value.end}` : value.start;
  }
  if (isPageValue(value)) return value.title;
  if (isPersonValue(value)) return value.name ?? value.email ?? value.id;
  if (Array.isArray(value)) {
    return value.map((item) => formatFormulaValue(item)).join(', ');
  }
  return '';
}

export function formulaValuesEqual(a: FormulaValue, b: FormulaValue): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;

  if (typeof a === 'number' && typeof b === 'number') {
    return a === b;
  }
  if (
    (typeof a === 'string' || isRichTextValue(a)) &&
    (typeof b === 'string' || isRichTextValue(b))
  ) {
    const sa = typeof a === 'string' ? a : richTextToPlainText(a);
    const sb = typeof b === 'string' ? b : richTextToPlainText(b);
    return sa === sb;
  }
  if (isDateValue(a) && isDateValue(b)) {
    const aStart = Date.parse(a.start);
    const bStart = Date.parse(b.start);
    if (aStart !== bStart) return false;
    const aEnd = a.end ? Date.parse(a.end) : null;
    const bEnd = b.end ? Date.parse(b.end) : null;
    return aEnd === bEnd;
  }
  if (isPageValue(a) && isPageValue(b)) {
    return a.id === b.id;
  }
  if (isPersonValue(a) && isPersonValue(b)) {
    return a.id === b.id;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!formulaValuesEqual(a[i]!, b[i]!)) return false;
    }
    return true;
  }
  return false;
}

export function compareFormulaValues(a: FormulaValue, b: FormulaValue): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // nulls sort last
  if (b === null) return -1;

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return a === b ? 0 : a ? 1 : -1;
  }
  if (isDateValue(a) && isDateValue(b)) {
    const ams = Date.parse(a.start);
    const bms = Date.parse(b.start);
    if (ams !== bms) return ams < bms ? -1 : 1;
    const aEnd = a.end ? Date.parse(a.end) : ams;
    const bEnd = b.end ? Date.parse(b.end) : bms;
    return aEnd < bEnd ? -1 : aEnd > bEnd ? 1 : 0;
  }
  const sa = formatFormulaValue(a);
  const sb = formatFormulaValue(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
