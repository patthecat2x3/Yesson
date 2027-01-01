import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  type NumberFormat,
  type PropertyOptionColor,
  type PropertyType,
  PropertyTypeSchema,
  READ_ONLY_PROPERTY_TYPES,
  type SelectOption,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
} from './database-properties.js';
import { CollectionDetailSchema } from './databases.js';
import { createUuidV7, uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// RFC-4180 CSV Parser
// ---------------------------------------------------------------------------

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

/**
 * RFC-4180 compliant CSV parser:
 * - Strips leading UTF-8 BOM (\uFEFF)
 * - Supports CRLF, LF, and CR line endings
 * - Supports quoted fields with embedded commas, newlines, and escaped "" quotes
 * - Disambiguates empty or duplicate column headers
 * - Normalizes ragged rows to match the widest header/row width
 */
export function parseCsv(rawInput: string): ParsedCsvTable {
  const input = rawInput.startsWith('\uFEFF') ? rawInput.slice(1) : rawInput;
  if (input.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawRows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        const next = input[i + 1];
        if (next === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(field);
      field = '';
    } else if (ch === '\r') {
      currentRow.push(field);
      field = '';
      rawRows.push(currentRow);
      currentRow = [];
      if (input[i + 1] === '\n') {
        i += 1;
      }
    } else if (ch === '\n') {
      currentRow.push(field);
      field = '';
      rawRows.push(currentRow);
      currentRow = [];
    } else {
      field += ch;
    }
  }

  // Push trailing field/row if non-empty or if we had commas on the last line
  if (field.length > 0 || currentRow.length > 0 || inQuotes) {
    currentRow.push(field);
    rawRows.push(currentRow);
  }

  // Trim completely blank trailing rows
  while (rawRows.length > 0 && rawRows[rawRows.length - 1]!.every((cell) => cell.trim() === '')) {
    rawRows.pop();
  }

  if (rawRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headerRaw = rawRows[0]!;
  const dataRaw = rawRows.slice(1).filter((r) => !r.every((cell) => cell.trim() === ''));

  let width = headerRaw.length;
  for (const r of dataRaw) {
    if (r.length > width) width = r.length;
  }

  // Normalize and disambiguate headers
  const headers: string[] = [];
  const seenCounts = new Map<string, number>();
  for (let c = 0; c < width; c += 1) {
    const base = (headerRaw[c] ?? '').trim() || `Column ${c + 1}`;
    const key = base.toLowerCase();
    const count = seenCounts.get(key) ?? 0;
    seenCounts.set(key, count + 1);
    headers.push(count === 0 ? base : `${base} (${count + 1})`);
  }

  const rows: string[][] = dataRaw.map((r) => {
    if (r.length === width) return r;
    const padded = [...r];
    while (padded.length < width) padded.push('');
    return padded;
  });

  return { headers, rows };
}

// ---------------------------------------------------------------------------
// RFC-4180 CSV Serializer (with CSV Formula Injection Neutralization)
// ---------------------------------------------------------------------------

const CSV_FORMULA_TRIGGER_RE = /^[\t\r]|^[ \t\r\n]*[=+@]|^[ \t\r\n]*-(?!\d+(?:\.\d+)?$)/;

/**
 * Neutralizes spreadsheet formula injection (DDE / Excel / Calc / Sheets) by
 * prefixing cells starting with `=`, `+`, `@`, `\t`, `\r`, or non-numeric `-`
 * expressions with a leading single quote (`'`).
 */
export function sanitizeCsvFormulaCell(value: string): string {
  if (value.length === 0) return value;
  if (CSV_FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(value: string): string {
  const safe = sanitizeCsvFormulaCell(value);
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const lines: string[] = [];
  lines.push(headers.map((h) => escapeCsvCell(h)).join(','));
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return lines.join('\r\n');
}

// ---------------------------------------------------------------------------
// Automatic Property Type Inference
// ---------------------------------------------------------------------------

const OPTION_PALETTE: readonly PropertyOptionColor[] = [
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'yellow',
  'red',
  'brown',
  'gray',
];

const TRUE_TOKENS = new Set(['true', 'yes', 'y', '1', 'checked', '✓', '✔']);
const FALSE_TOKENS = new Set(['false', 'no', 'n', '0', 'unchecked', '✗', '✘']);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const SLASH_YMD_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
const SLASH_MDY_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const MONTH_NAME_DATE_RE =
  /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})$/i;

const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseSingleCsvDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  if (ISO_DATE_RE.test(s)) {
    const datePart = s.slice(0, 10);
    const [y, m, d] = datePart.split('-').map(Number);
    if (y && m && d && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return s.includes('T') ? s : s.includes(' ') ? s.replace(' ', 'T') : datePart;
    }
    return null;
  }

  const ymd = SLASH_YMD_RE.exec(s);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  const mdy = SLASH_MDY_RE.exec(s);
  if (mdy) {
    const m = Number(mdy[1]);
    const d = Number(mdy[2]);
    const y = Number(mdy[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return null;
  }

  const mon = MONTH_NAME_DATE_RE.exec(s);
  if (mon) {
    const mKey = mon[1]!.slice(0, 3).toLowerCase();
    const m = MONTH_INDEX[mKey];
    const d = Number(mon[2]);
    const y = Number(mon[3]);
    if (m && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  return null;
}

export function parseCsvDateValue(raw: string): { start: string; end?: string } | null {
  const s = raw.trim();
  if (!s) return null;
  let sepIdx = s.indexOf('→');
  let sepLen = 1;
  if (sepIdx === -1) {
    sepIdx = s.indexOf('->');
    sepLen = 2;
  }
  if (sepIdx > 0) {
    const rest = s.slice(sepIdx + sepLen);
    if (!rest.includes('→') && !rest.includes('->')) {
      const start = parseSingleCsvDate(s.slice(0, sepIdx).trim());
      const end = parseSingleCsvDate(rest.trim());
      if (start && end) return { start, end };
    }
  }
  const single = parseSingleCsvDate(s);
  return single ? { start: single } : null;
}

export function parseCsvNumberValue(
  raw: string,
): { value: number; formatHint: NumberFormat } | null {
  const s = raw.trim();
  if (!s) return null;
  let formatHint: NumberFormat = 'number';
  let cleaned = s;

  if (cleaned.startsWith('$')) {
    formatHint = 'dollar';
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith('€')) {
    formatHint = 'euro';
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith('£')) {
    formatHint = 'pound';
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith('¥')) {
    formatHint = 'yen';
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.endsWith('%')) {
    formatHint = 'percent';
    cleaned = cleaned.slice(0, -1).trim();
  }

  const hasCommas = /,/.test(cleaned);
  if (hasCommas) {
    if (!/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(cleaned)) {
      return null;
    }
    cleaned = cleaned.replace(/,/g, '');
    if (formatHint === 'number') formatHint = 'number_with_commas';
  } else if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) {
    return null;
  }

  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return {
    value: formatHint === 'percent' ? n / 100 : n,
    formatHint,
  };
}

export function parseCsvCheckboxValue(raw: string): boolean | null {
  const lower = raw.trim().toLowerCase();
  if (TRUE_TOKENS.has(lower)) return true;
  if (FALSE_TOKENS.has(lower)) return false;
  return null;
}

export interface InferredCsvColumn {
  source_index: number;
  header: string;
  inferred_type: PropertyType;
  inferred_config: Record<string, unknown>;
  is_primary: boolean;
  sample_values: string[];
  non_empty_count: number;
}

function inferColumnType(values: readonly string[]): {
  type: PropertyType;
  config: Record<string, unknown>;
} {
  const nonEmpty = values.map((v) => v.trim()).filter((v) => v.length > 0);
  if (nonEmpty.length === 0) {
    return { type: 'text', config: {} };
  }

  // 1. Checkbox (must have at least one alphabetic boolean or symbol, OR all values in {0,1,true,false,yes,no})
  // Note: Pure 0/1 numeric columns with only 0/1 are treated as checkbox only if non-numeric bool tokens appear OR all values are true/false/yes/no.
  const allBoolWords = nonEmpty.every((v) => {
    const l = v.toLowerCase();
    return (
      l === 'true' ||
      l === 'false' ||
      l === 'yes' ||
      l === 'no' ||
      l === 'checked' ||
      l === 'unchecked' ||
      l === '✓' ||
      l === '✔' ||
      l === '✗' ||
      l === '✘'
    );
  });
  if (allBoolWords) {
    return { type: 'checkbox', config: {} };
  }

  // 2. Number
  const parsedNums = nonEmpty.map((v) => parseCsvNumberValue(v));
  if (parsedNums.every((p) => p !== null)) {
    const formats = parsedNums.map((p) => p!.formatHint);
    const chosenFormat: NumberFormat =
      formats.find((f) => f === 'dollar' || f === 'euro' || f === 'pound' || f === 'yen') ??
      formats.find((f) => f === 'percent') ??
      formats.find((f) => f === 'number_with_commas') ??
      'number';
    return { type: 'number', config: { format: chosenFormat, display: 'plain' } };
  }

  // 3. Date
  if (nonEmpty.every((v) => parseCsvDateValue(v) !== null)) {
    return { type: 'date', config: {} };
  }

  // 4. Email
  if (nonEmpty.every((v) => EMAIL_RE.test(v))) {
    return { type: 'email', config: {} };
  }

  // 5. URL
  if (nonEmpty.every((v) => URL_RE.test(v))) {
    return { type: 'url', config: {} };
  }

  // 6. Select (low cardinality repeated categorical tokens)
  const uniqueMap = new Map<string, string>();
  let maxLen = 0;
  let hasNewline = false;
  for (const v of nonEmpty) {
    if (v.includes('\n') || v.includes('\r')) hasNewline = true;
    if (v.length > maxLen) maxLen = v.length;
    const key = v.toLowerCase();
    if (!uniqueMap.has(key)) uniqueMap.set(key, v);
  }
  const uniqueCount = uniqueMap.size;
  if (
    !hasNewline &&
    maxLen <= 48 &&
    nonEmpty.length >= 3 &&
    uniqueCount >= 1 &&
    uniqueCount <= 20 &&
    uniqueCount <= Math.ceil(nonEmpty.length * 0.65)
  ) {
    const options: SelectOption[] = Array.from(uniqueMap.values()).map((name, idx) => ({
      id: createUuidV7(),
      name,
      color: OPTION_PALETTE[idx % OPTION_PALETTE.length]!,
    }));
    return { type: 'select', config: { options } };
  }

  // 7. Default fallback: Text
  return { type: 'text', config: {} };
}

export function inferCsvSchema(table: ParsedCsvTable): InferredCsvColumn[] {
  return table.headers.map((header, idx) => {
    const colValues = table.rows.map((r) => r[idx] ?? '');
    const nonEmpty = colValues.map((v) => v.trim()).filter((v) => v.length > 0);
    const sample_values = nonEmpty.slice(0, 5);
    if (idx === 0) {
      return {
        source_index: idx,
        header,
        inferred_type: 'title',
        inferred_config: {},
        is_primary: true,
        sample_values,
        non_empty_count: nonEmpty.length,
      };
    }
    const { type, config } = inferColumnType(colValues);
    return {
      source_index: idx,
      header,
      inferred_type: type,
      inferred_config: config,
      is_primary: false,
      sample_values,
      non_empty_count: nonEmpty.length,
    };
  });
}

// ---------------------------------------------------------------------------
// Cell Coercion (CSV String -> Yesson Property Value)
// ---------------------------------------------------------------------------

/**
 * Coerces a raw CSV cell string into a Yesson property value for the given type.
 * If `mutableOptions` is provided for `select` / `multi_select`, unknown option
 * names are appended cleanly so merge/import never drops categories.
 */
export function parseCsvCellForProperty(
  rawCell: string,
  type: PropertyType,
  config: Record<string, unknown>,
  mutableOptions?: SelectOption[],
): unknown {
  const trimmed = rawCell.trim();
  if (trimmed === '') {
    if (type === 'checkbox') return false;
    if (type === 'multi_select') return [];
    return null;
  }

  switch (type) {
    case 'title':
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return trimmed;

    case 'number': {
      const parsed = parseCsvNumberValue(trimmed);
      return parsed ? parsed.value : null;
    }

    case 'checkbox': {
      const parsed = parseCsvCheckboxValue(trimmed);
      return parsed ?? false;
    }

    case 'date': {
      const parsed = parseCsvDateValue(trimmed);
      return parsed ?? null;
    }

    case 'select': {
      const parsedCfg = SelectPropertyConfigSchema.safeParse(config);
      const options = mutableOptions ?? (parsedCfg.success ? [...parsedCfg.data.options] : []);
      const existing = options.find(
        (o) => o.id === trimmed || o.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (existing) return existing.id;
      const created: SelectOption = {
        id: createUuidV7(),
        name: trimmed,
        color: OPTION_PALETTE[options.length % OPTION_PALETTE.length]!,
      };
      options.push(created);
      return created.id;
    }

    case 'multi_select': {
      const parsedCfg = SelectPropertyConfigSchema.safeParse(config);
      const options = mutableOptions ?? (parsedCfg.success ? [...parsedCfg.data.options] : []);
      const parts = trimmed
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      const ids: string[] = [];
      for (const part of parts) {
        const existing = options.find(
          (o) => o.id === part || o.name.toLowerCase() === part.toLowerCase(),
        );
        if (existing) {
          if (!ids.includes(existing.id)) ids.push(existing.id);
        } else {
          const created: SelectOption = {
            id: createUuidV7(),
            name: part,
            color: OPTION_PALETTE[options.length % OPTION_PALETTE.length]!,
          };
          options.push(created);
          ids.push(created.id);
        }
      }
      return ids;
    }

    case 'status': {
      const parsedCfg = StatusPropertyConfigSchema.safeParse(config);
      if (!parsedCfg.success) return null;
      const existing = parsedCfg.data.options.find(
        (o) => o.id === trimmed || o.name.toLowerCase() === trimmed.toLowerCase(),
      );
      return existing ? existing.id : (parsedCfg.data.options[0]?.id ?? null);
    }

    case 'place':
      return { name: trimmed };

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Merge Column Planning (Safe Matching Without Corrupting Relations/Formulas)
// ---------------------------------------------------------------------------

export const PROTECTED_CSV_MERGE_TYPES: ReadonlySet<PropertyType> = new Set([
  ...READ_ONLY_PROPERTY_TYPES,
  'relation',
]);

export interface CsvMergePlanColumn {
  source_index: number;
  header: string;
  action: 'match' | 'create' | 'skip';
  target_property_id: string | null;
  target_property_name: string | null;
  target_property_type: PropertyType;
  inferred_config: Record<string, unknown>;
  protected_reason: string | null;
  sample_values: string[];
}

export function planCsvMerge(
  table: ParsedCsvTable,
  existingProperties: ReadonlyArray<{
    id: string;
    name: string;
    type: PropertyType;
    is_primary: boolean;
    config: Record<string, unknown>;
  }>,
): CsvMergePlanColumn[] {
  const inferred = inferCsvSchema(table);
  const byName = new Map(existingProperties.map((p) => [p.name.trim().toLowerCase(), p]));
  const primaryProp = existingProperties.find((p) => p.is_primary) ?? null;

  return inferred.map((col, idx) => {
    const matched = byName.get(col.header.trim().toLowerCase()) ?? null;
    if (matched) {
      if (PROTECTED_CSV_MERGE_TYPES.has(matched.type)) {
        return {
          source_index: col.source_index,
          header: col.header,
          action: 'skip',
          target_property_id: matched.id,
          target_property_name: matched.name,
          target_property_type: matched.type,
          inferred_config: {},
          protected_reason: `Protected ${matched.type} property preserved untouched`,
          sample_values: col.sample_values,
        };
      }
      return {
        source_index: col.source_index,
        header: col.header,
        action: 'match',
        target_property_id: matched.id,
        target_property_name: matched.name,
        target_property_type: matched.type,
        inferred_config: matched.config,
        protected_reason: null,
        sample_values: col.sample_values,
      };
    }

    // If first column didn't match by name, map it to the primary title property by default
    if (idx === 0 && primaryProp) {
      return {
        source_index: col.source_index,
        header: col.header,
        action: 'match',
        target_property_id: primaryProp.id,
        target_property_name: primaryProp.name,
        target_property_type: 'title',
        inferred_config: {},
        protected_reason: null,
        sample_values: col.sample_values,
      };
    }

    // Create a new non-title property with inferred type
    const createType: PropertyType = col.inferred_type === 'title' ? 'text' : col.inferred_type;
    return {
      source_index: col.source_index,
      header: col.header,
      action: 'create',
      target_property_id: null,
      target_property_name: col.header,
      target_property_type: createType,
      inferred_config: col.inferred_config,
      protected_reason: null,
      sample_values: col.sample_values,
    };
  });
}

// ---------------------------------------------------------------------------
// Export Formatting (Resolved Formula / Rollup / Property Values -> CSV Cell)
// ---------------------------------------------------------------------------

export interface CsvFormatContext {
  relationTitles?: ReadonlyMap<string, string>;
  personNames?: ReadonlyMap<string, string>;
}

function formatFormulaOrRollupOutput(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  if (Array.isArray(raw)) {
    return raw
      .map((item) => formatFormulaOrRollupOutput(item))
      .filter(Boolean)
      .join(', ');
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    // Formula 2.0 typed runtime envelope { kind|type, value } or rich_text segments
    const tag =
      typeof obj['kind'] === 'string'
        ? obj['kind']
        : typeof obj['type'] === 'string'
          ? obj['type']
          : null;
    if (tag) {
      if (tag === 'empty') return '';
      if (tag === 'string' || tag === 'number' || tag === 'boolean') {
        return formatFormulaOrRollupOutput(obj['value']);
      }
      if (tag === 'rich_text' && Array.isArray(obj['segments'])) {
        return (obj['segments'] as Array<{ text?: string }>).map((seg) => seg.text ?? '').join('');
      }
      if (tag === 'date') {
        const start = typeof obj['start'] === 'string' ? obj['start'] : '';
        const end = typeof obj['end'] === 'string' ? obj['end'] : '';
        return end ? `${start} → ${end}` : start;
      }
      if (tag === 'list' && Array.isArray(obj['items'])) {
        return (obj['items'] as unknown[])
          .map((item) => formatFormulaOrRollupOutput(item))
          .filter(Boolean)
          .join(', ');
      }
      if (tag === 'page') {
        return typeof obj['title'] === 'string' ? obj['title'] : String(obj['id'] ?? '');
      }
      if (tag === 'person') {
        return typeof obj['name'] === 'string' ? obj['name'] : String(obj['id'] ?? '');
      }
    }
    if ('start' in obj && typeof obj['start'] === 'string') {
      const end = typeof obj['end'] === 'string' && obj['end'] ? obj['end'] : '';
      return end ? `${obj['start']} → ${end}` : obj['start'];
    }
    if ('name' in obj && typeof obj['name'] === 'string') {
      return obj['name'];
    }
    if ('title' in obj && typeof obj['title'] === 'string') {
      return obj['title'];
    }
    if ('value' in obj) {
      return formatFormulaOrRollupOutput(obj['value']);
    }
  }
  return String(raw);
}

export function formatPropertyValueForCsv(
  raw: unknown,
  property: {
    type: PropertyType;
    config: Record<string, unknown>;
  },
  ctx: CsvFormatContext = {},
): string {
  if (raw === null || raw === undefined) return '';

  switch (property.type) {
    case 'title':
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof raw === 'string' ? raw : String(raw);

    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return '';
      const fmt =
        typeof property.config['format'] === 'string' ? property.config['format'] : 'number';
      if (fmt === 'percent') return `${Number((n * 100).toFixed(4))}%`;
      if (fmt === 'dollar') return `$${n}`;
      if (fmt === 'euro') return `€${n}`;
      if (fmt === 'pound') return `£${n}`;
      if (fmt === 'yen') return `¥${n}`;
      return String(n);
    }

    case 'checkbox':
      return raw === true ? 'Yes' : 'No';

    case 'select':
    case 'status': {
      const id = String(raw);
      const parsed =
        property.type === 'status'
          ? StatusPropertyConfigSchema.safeParse(property.config)
          : SelectPropertyConfigSchema.safeParse(property.config);
      if (parsed.success) {
        const opt = parsed.data.options.find((o) => o.id === id);
        if (opt) return opt.name;
      }
      return id;
    }

    case 'multi_select': {
      const arr = Array.isArray(raw) ? raw : [];
      const parsed = SelectPropertyConfigSchema.safeParse(property.config);
      const byId = new Map(parsed.success ? parsed.data.options.map((o) => [o.id, o.name]) : []);
      return arr.map((id) => byId.get(String(id)) ?? String(id)).join(', ');
    }

    case 'date': {
      if (typeof raw === 'string') return raw;
      if (typeof raw === 'object' && raw !== null) {
        const d = raw as { start?: string; end?: string | null };
        if (d.start && d.end) return `${d.start} → ${d.end}`;
        return d.start ?? '';
      }
      return '';
    }

    case 'person': {
      const arr = Array.isArray(raw) ? raw : [];
      return arr
        .map((item) => {
          if (typeof item === 'string') return ctx.personNames?.get(item) ?? item;
          if (typeof item === 'object' && item !== null) {
            const p = item as { name?: string; id?: string };
            return p.name ?? (p.id ? (ctx.personNames?.get(p.id) ?? p.id) : '');
          }
          return '';
        })
        .filter(Boolean)
        .join(', ');
    }

    case 'files': {
      const arr = Array.isArray(raw) ? raw : [];
      return arr
        .map((item) => {
          if (typeof item === 'string') return item;
          if (typeof item === 'object' && item !== null) {
            const f = item as { name?: string; url?: string };
            return f.url || f.name || '';
          }
          return '';
        })
        .filter(Boolean)
        .join(', ');
    }

    case 'place': {
      if (typeof raw === 'string') return raw;
      if (typeof raw === 'object' && raw !== null) {
        const p = raw as { name?: string; address?: string };
        return p.name || p.address || '';
      }
      return '';
    }

    case 'unique_id': {
      if (typeof raw === 'object' && raw !== null) {
        const u = raw as { prefix?: string | null; number?: number };
        if (typeof u.number === 'number') {
          return u.prefix ? `${u.prefix}-${u.number}` : String(u.number);
        }
      }
      return String(raw);
    }

    case 'created_time':
    case 'last_edited_time':
      return typeof raw === 'string' ? raw : String(raw);

    case 'created_by':
    case 'last_edited_by': {
      const id = String(raw);
      return ctx.personNames?.get(id) ?? id;
    }

    case 'relation': {
      const arr = Array.isArray(raw) ? raw : [];
      return arr
        .map((item) => {
          if (typeof item === 'string') return ctx.relationTitles?.get(item) ?? item;
          if (typeof item === 'object' && item !== null) {
            const r = item as { title?: string; id?: string };
            return r.title ?? (r.id ? (ctx.relationTitles?.get(r.id) ?? r.id) : '');
          }
          return '';
        })
        .filter(Boolean)
        .join(', ');
    }

    case 'rollup':
    case 'formula':
      return formatFormulaOrRollupOutput(raw);

    default:
      return String(raw);
  }
}

// ---------------------------------------------------------------------------
// Zod + OpenAPI Schemas for CSV Workflows
// ---------------------------------------------------------------------------

export const CsvImportColumnMappingSchema = z
  .object({
    source_index: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(200),
    type: PropertyTypeSchema,
    config: z.record(z.string(), z.unknown()).optional(),
    is_primary: z.boolean().optional().default(false),
    skip: z.boolean().optional().default(false),
  })
  .openapi('CsvImportColumnMapping');
export type CsvImportColumnMapping = z.infer<typeof CsvImportColumnMappingSchema>;

export const CsvImportPreviewRequestSchema = z
  .object({
    csv: z.string().min(1),
  })
  .openapi('CsvImportPreviewRequest');
export type CsvImportPreviewRequest = z.infer<typeof CsvImportPreviewRequestSchema>;

export const CsvImportPreviewColumnSchema = z
  .object({
    source_index: z.number().int().nonnegative(),
    header: z.string(),
    inferred_type: PropertyTypeSchema,
    inferred_config: z.record(z.string(), z.unknown()),
    is_primary: z.boolean(),
    sample_values: z.array(z.string()),
    non_empty_count: z.number().int().nonnegative(),
  })
  .openapi('CsvImportPreviewColumn');
export type CsvImportPreviewColumn = z.infer<typeof CsvImportPreviewColumnSchema>;

export const CsvImportPreviewResponseSchema = z
  .object({
    row_count: z.number().int().nonnegative(),
    columns: z.array(CsvImportPreviewColumnSchema),
    sample_rows: z.array(z.array(z.string())),
  })
  .openapi('CsvImportPreviewResponse');
export type CsvImportPreviewResponse = z.infer<typeof CsvImportPreviewResponseSchema>;

export const CsvImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    title: z.string().trim().min(1).max(500).optional().default('Imported CSV'),
    csv: z.string().min(1),
    columns: z.array(CsvImportColumnMappingSchema).optional(),
    is_inline: z.boolean().optional().default(false),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CsvImportRequest');
export type CsvImportRequest = z.infer<typeof CsvImportRequestSchema>;

export const CsvImportResponseSchema = z
  .object({
    collection: CollectionDetailSchema,
    imported_rows: z.number().int().nonnegative(),
    created_properties: z.number().int().nonnegative(),
  })
  .openapi('CsvImportResponse');
export type CsvImportResponse = z.infer<typeof CsvImportResponseSchema>;

export const CsvMergeColumnMappingSchema = z
  .object({
    source_index: z.number().int().nonnegative(),
    action: z.enum(['match', 'create', 'skip']),
    target_property_id: uuidV7Schema.nullable().optional(),
    name: z.string().trim().min(1).max(200).optional(),
    type: PropertyTypeSchema.optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .openapi('CsvMergeColumnMapping');
export type CsvMergeColumnMapping = z.infer<typeof CsvMergeColumnMappingSchema>;

export const CsvMergeRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    csv: z.string().min(1),
    column_mappings: z.array(CsvMergeColumnMappingSchema).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CsvMergeRequest');
export type CsvMergeRequest = z.infer<typeof CsvMergeRequestSchema>;

export const CsvMergeResponseSchema = z
  .object({
    collection: CollectionDetailSchema,
    merged_rows: z.number().int().nonnegative(),
    matched_columns: z.number().int().nonnegative(),
    created_properties: z.number().int().nonnegative(),
    skipped_columns: z.number().int().nonnegative(),
  })
  .openapi('CsvMergeResponse');
export type CsvMergeResponse = z.infer<typeof CsvMergeResponseSchema>;

export const CsvExportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    view_id: uuidV7Schema.nullable().optional(),
    scope: z.enum(['view', 'full']).optional().default('view'),
    timezone: z.string().optional().default('UTC'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CsvExportRequest');
export type CsvExportRequest = z.infer<typeof CsvExportRequestSchema>;
