import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ButtonPropertyConfigSchema } from './automations.js';
import { createUuidV7, uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Property Types & Option Colors
// ---------------------------------------------------------------------------

export const PROPERTY_TYPES = [
  'title',
  'text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'person',
  'files',
  'checkbox',
  'url',
  'email',
  'phone',
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
  'unique_id',
  'place',
  'relation',
  'rollup',
  'formula',
  'button',
] as const;

export const PropertyTypeSchema = z.enum(PROPERTY_TYPES).openapi('PropertyType');
export type PropertyType = z.infer<typeof PropertyTypeSchema>;

export const READ_ONLY_PROPERTY_TYPES: ReadonlySet<PropertyType> = new Set([
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
  'unique_id',
  'rollup',
  'formula',
  'button',
]);

export const PropertyOptionColorSchema = z
  .enum(['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'])
  .openapi('PropertyOptionColor');
export type PropertyOptionColor = z.infer<typeof PropertyOptionColorSchema>;

// ---------------------------------------------------------------------------
// Property-Specific Schema Configurations
// ---------------------------------------------------------------------------

export const NumberFormatSchema = z
  .enum([
    'number',
    'number_with_commas',
    'percent',
    'dollar',
    'euro',
    'pound',
    'yen',
    'won',
    'vnd',
    'currency',
  ])
  .openapi('NumberFormat');
export type NumberFormat = z.infer<typeof NumberFormatSchema>;

export const NumberDisplaySchema = z.enum(['plain', 'bar', 'ring']).openapi('NumberDisplay');
export type NumberDisplay = z.infer<typeof NumberDisplaySchema>;

export const NumberPropertyConfigSchema = z
  .object({
    format: NumberFormatSchema.default('number'),
    currency_code: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Currency code must be a 3-letter ISO-4217 code')
      .optional(),
    display: NumberDisplaySchema.default('plain'),
    bar_color: PropertyOptionColorSchema.optional(),
    divide_by: z.number().positive().optional(),
    show_number: z.boolean().optional(),
  })
  .openapi('NumberPropertyConfig');
export type NumberPropertyConfig = z.infer<typeof NumberPropertyConfigSchema>;

export const SelectOptionSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(200),
    color: PropertyOptionColorSchema.default('default'),
  })
  .openapi('SelectOption');
export type SelectOption = z.infer<typeof SelectOptionSchema>;

export const SelectPropertyConfigSchema = z
  .object({
    options: z.array(SelectOptionSchema).default([]),
  })
  .openapi('SelectPropertyConfig');
export type SelectPropertyConfig = z.infer<typeof SelectPropertyConfigSchema>;

export const StatusGroupKeySchema = z
  .enum(['to_do', 'in_progress', 'complete'])
  .openapi('StatusGroupKey');
export type StatusGroupKey = z.infer<typeof StatusGroupKeySchema>;

export const StatusGroupSchema = z
  .object({
    key: StatusGroupKeySchema,
    name: z.enum(['To-do', 'In progress', 'Complete']),
    color: PropertyOptionColorSchema.default('default'),
    option_ids: z.array(z.string().min(1)).default([]),
  })
  .openapi('StatusGroup');
export type StatusGroup = z.infer<typeof StatusGroupSchema>;

export const StatusPropertyConfigSchema = z
  .object({
    options: z.array(SelectOptionSchema).min(1),
    groups: z.array(StatusGroupSchema).length(3),
  })
  .superRefine((val, ctx) => {
    const keys = new Set(val.groups.map((g) => g.key));
    for (const requiredKey of ['to_do', 'in_progress', 'complete'] as const) {
      if (!keys.has(requiredKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Status property must include group "${requiredKey}"`,
        });
      }
    }
    const optionIds = new Set(val.options.map((o) => o.id));
    for (const group of val.groups) {
      for (const optId of group.option_ids) {
        if (!optionIds.has(optId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Status group "${group.key}" references unknown option "${optId}"`,
          });
        }
      }
    }
  })
  .openapi('StatusPropertyConfig');
export type StatusPropertyConfig = z.infer<typeof StatusPropertyConfigSchema>;

export function createDefaultStatusConfig(): StatusPropertyConfig {
  const notStartedId = createUuidV7();
  const inProgressId = createUuidV7();
  const doneId = createUuidV7();
  return {
    options: [
      { id: notStartedId, name: 'Not started', color: 'default' },
      { id: inProgressId, name: 'In progress', color: 'blue' },
      { id: doneId, name: 'Done', color: 'green' },
    ],
    groups: [
      { key: 'to_do', name: 'To-do', color: 'gray', option_ids: [notStartedId] },
      { key: 'in_progress', name: 'In progress', color: 'blue', option_ids: [inProgressId] },
      { key: 'complete', name: 'Complete', color: 'green', option_ids: [doneId] },
    ],
  };
}

export const UniqueIdPropertyConfigSchema = z
  .object({
    prefix: z
      .string()
      .trim()
      .max(20)
      .regex(/^[A-Za-z0-9_-]*$/, 'Unique ID prefix may only contain letters, digits, _ and -')
      .nullable()
      .default(null),
  })
  .openapi('UniqueIdPropertyConfig');
export type UniqueIdPropertyConfig = z.infer<typeof UniqueIdPropertyConfigSchema>;

export const RelationPropertyConfigSchema = z
  .object({
    target_collection_id: uuidV7Schema,
    relation_type: z.enum(['single_property', 'dual_property']).default('single_property'),
    synced_property_id: uuidV7Schema.nullable().optional(),
    synced_property_name: z.string().trim().min(1).max(200).nullable().optional(),
    limit: z.literal(1).nullable().optional(),
  })
  .openapi('RelationPropertyConfig');
export type RelationPropertyConfig = z.infer<typeof RelationPropertyConfigSchema>;

export const ROLLUP_FUNCTIONS = [
  'show_original',
  'show_unique',
  'count_all',
  'count_values',
  'count_unique',
  'count_empty',
  'count_not_empty',
  'percent_empty',
  'percent_not_empty',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'earliest_date',
  'latest_date',
  'date_range',
  'checked',
  'unchecked',
  'percent_checked',
] as const;

export const RollupFunctionSchema = z.enum(ROLLUP_FUNCTIONS).openapi('RollupFunction');
export type RollupFunction = z.infer<typeof RollupFunctionSchema>;

export const RollupPropertyConfigSchema = z
  .object({
    relation_property_id: uuidV7Schema,
    rollup_property_id: uuidV7Schema,
    function: RollupFunctionSchema.default('show_original'),
  })
  .openapi('RollupPropertyConfig');
export type RollupPropertyConfig = z.infer<typeof RollupPropertyConfigSchema>;

export const FormulaReturnTypeSchema = z
  .enum([
    'string',
    'number',
    'boolean',
    'date',
    'list',
    'page',
    'person',
    'rich_text',
    'empty',
    'unknown',
  ])
  .openapi('FormulaReturnType');
export type FormulaReturnType = z.infer<typeof FormulaReturnTypeSchema>;

export const FormulaPropertyConfigSchema = z
  .object({
    expression: z.string().max(10_000).default(''),
    return_type: FormulaReturnTypeSchema.optional(),
  })
  .openapi('FormulaPropertyConfig');
export type FormulaPropertyConfig = z.infer<typeof FormulaPropertyConfigSchema>;

export const DatePropertyConfigSchema = z
  .object({
    date_format: z
      .enum(['full', 'month_day_year', 'day_month_year', 'year_month_day', 'relative'])
      .optional(),
    time_format: z.enum(['12_hour', '24_hour']).optional(),
  })
  .openapi('DatePropertyConfig');
export type DatePropertyConfig = z.infer<typeof DatePropertyConfigSchema>;

export const EmptyPropertyConfigSchema = z.record(z.string(), z.unknown()).default({});

/**
 * Validates and normalizes a property definition's `config` object according to its `type`.
 */
export function normalizePropertyConfig(
  type: PropertyType,
  rawConfig: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const input = rawConfig ?? {};
  switch (type) {
    case 'number':
      return NumberPropertyConfigSchema.parse(input);
    case 'select':
    case 'multi_select':
      return SelectPropertyConfigSchema.parse(input);
    case 'status':
      if (Object.keys(input).length === 0) {
        return createDefaultStatusConfig();
      }
      return StatusPropertyConfigSchema.parse(input);
    case 'date':
      return DatePropertyConfigSchema.parse(input);
    case 'unique_id':
      return UniqueIdPropertyConfigSchema.parse(input);
    case 'relation':
      return RelationPropertyConfigSchema.parse(input);
    case 'rollup':
      return RollupPropertyConfigSchema.parse(input);
    case 'formula':
      return FormulaPropertyConfigSchema.parse(input);
    case 'button':
      return ButtonPropertyConfigSchema.parse(input);
    default:
      return EmptyPropertyConfigSchema.parse(input);
  }
}

// ---------------------------------------------------------------------------
// Property Runtime Value Schemas
// ---------------------------------------------------------------------------

const ISO_DATE_OR_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const DateReminderSchema = z
  .object({
    unit: z.enum(['at_time', 'minute', 'hour', 'day', 'week']),
    value: z.number().int().min(0).max(365),
  })
  .openapi('DateReminder');
export type DateReminder = z.infer<typeof DateReminderSchema>;

export const DatePropertyValueSchema = z
  .object({
    start: z
      .string()
      .regex(ISO_DATE_OR_DATETIME_RE, 'Invalid ISO-8601 date or datetime')
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid calendar date'),
    end: z
      .string()
      .regex(ISO_DATE_OR_DATETIME_RE, 'Invalid ISO-8601 end date or datetime')
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid calendar end date')
      .nullable()
      .optional(),
    include_time: z.boolean().optional(),
    timezone: z
      .string()
      .min(1)
      .max(100)
      .refine(isValidIanaTimezone, 'Invalid IANA timezone')
      .nullable()
      .optional(),
    reminder: DateReminderSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.end && Date.parse(val.end) < Date.parse(val.start)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Date range end must be on or after start',
        path: ['end'],
      });
    }
  })
  .openapi('DatePropertyValue');
export type DatePropertyValue = z.infer<typeof DatePropertyValueSchema>;

export const PersonValueItemSchema = z
  .object({
    id: uuidV7Schema,
    kind: z.enum(['user', 'group']).default('user'),
    name: z.string().max(200).optional(),
    email: z.string().email().optional(),
  })
  .openapi('PersonValueItem');
export type PersonValueItem = z.infer<typeof PersonValueItemSchema>;

export const FileMediaValueItemSchema = z
  .object({
    id: z.string().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(500),
    kind: z.enum(['blob', 'external', 'folder']),
    blob_id: uuidV7Schema.optional(),
    url: z.string().max(2048).optional(),
    mime_type: z.string().max(255).optional(),
    byte_size: z.number().int().nonnegative().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === 'blob' && !val.blob_id && !val.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Blob file entry requires blob_id or url',
      });
    }
    if (val.kind === 'external') {
      if (!val.url || !isSafeHttpUrl(val.url)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'External file entry requires a valid http(s) URL',
        });
      }
    }
  })
  .openapi('FileMediaValueItem');
export type FileMediaValueItem = z.infer<typeof FileMediaValueItemSchema>;

export const UniqueIdPropertyValueSchema = z
  .object({
    prefix: z.string().max(20).nullable(),
    number: z.number().int().positive(),
  })
  .openapi('UniqueIdPropertyValue');
export type UniqueIdPropertyValue = z.infer<typeof UniqueIdPropertyValueSchema>;

export const PlacePropertyValueSchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    address: z.string().trim().max(500).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
  })
  .openapi('PlacePropertyValue');
export type PlacePropertyValue = z.infer<typeof PlacePropertyValueSchema>;

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const EMAIL_SCHEMA = z.string().trim().email().max(320);
const PHONE_RE = /^[+]?[\d\s().-]{3,30}(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i;

export interface PropertyDefLike {
  id: string;
  name: string;
  type: PropertyType;
  config: Record<string, unknown>;
}

export type CoerceResult = { ok: true; value: unknown } | { ok: false; error: string };

function resolveOptionId(options: readonly SelectOption[], raw: string): string | null {
  const trimmed = raw.trim();
  const byId = options.find((o) => o.id === trimmed);
  if (byId) return byId.id;
  const byName = options.find((o) => o.name.toLowerCase() === trimmed.toLowerCase());
  if (byName) return byName.id;
  return null;
}

/**
 * Strict validator & coercer for every core Yesson property type.
 * Returns `{ ok: true, value }` with the canonical JSONB-storable value (or `null` when cleared),
 * or `{ ok: false, error }` when input is invalid for the property schema.
 */
export function validateAndCoercePropertyValue(
  prop: PropertyDefLike,
  rawValue: unknown,
  options: { allowReadOnly?: boolean } = {},
): CoerceResult {
  if (READ_ONLY_PROPERTY_TYPES.has(prop.type) && !options.allowReadOnly) {
    return {
      ok: false,
      error: `Property "${prop.name}" (${prop.type}) is read-only and cannot be set directly`,
    };
  }

  // Null / undefined clears any non-checkbox, non-title property
  if (rawValue === null || rawValue === undefined) {
    if (prop.type === 'title') {
      return { ok: true, value: '' };
    }
    if (prop.type === 'checkbox') {
      return { ok: true, value: false };
    }
    if (
      prop.type === 'multi_select' ||
      prop.type === 'person' ||
      prop.type === 'files' ||
      prop.type === 'relation'
    ) {
      return { ok: true, value: [] };
    }
    return { ok: true, value: null };
  }

  switch (prop.type) {
    case 'title': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `Title property "${prop.name}" must be a string` };
      }
      if (rawValue.length > 1000) {
        return { ok: false, error: `Title property "${prop.name}" exceeds 1000 characters` };
      }
      return { ok: true, value: rawValue };
    }

    case 'text': {
      if (typeof rawValue === 'string') {
        return { ok: true, value: rawValue };
      }
      if (typeof rawValue === 'number' || typeof rawValue === 'boolean') {
        return { ok: true, value: String(rawValue) };
      }
      return { ok: false, error: `Text property "${prop.name}" must be a string` };
    }

    case 'number': {
      if (typeof rawValue === 'number') {
        if (!Number.isFinite(rawValue)) {
          return { ok: false, error: `Number property "${prop.name}" must be a finite number` };
        }
        return { ok: true, value: rawValue };
      }
      if (typeof rawValue === 'string') {
        const cleaned = rawValue.trim().replace(/,/g, '');
        if (cleaned === '') {
          return { ok: true, value: null };
        }
        const isPercent = cleaned.endsWith('%');
        const numericPart = isPercent ? cleaned.slice(0, -1).trim() : cleaned;
        const parsed = Number(numericPart);
        if (!Number.isFinite(parsed)) {
          return {
            ok: false,
            error: `Number property "${prop.name}" could not parse "${rawValue}"`,
          };
        }
        return { ok: true, value: isPercent ? parsed / 100 : parsed };
      }
      return { ok: false, error: `Number property "${prop.name}" must be a number` };
    }

    case 'checkbox': {
      if (typeof rawValue === 'boolean') {
        return { ok: true, value: rawValue };
      }
      if (typeof rawValue === 'number') {
        if (rawValue === 0 || rawValue === 1) {
          return { ok: true, value: rawValue === 1 };
        }
        return { ok: false, error: `Checkbox property "${prop.name}" must be a boolean` };
      }
      if (typeof rawValue === 'string') {
        const lower = rawValue.trim().toLowerCase();
        if (lower === 'true' || lower === 'yes' || lower === '1' || lower === 'checked') {
          return { ok: true, value: true };
        }
        if (
          lower === 'false' ||
          lower === 'no' ||
          lower === '0' ||
          lower === 'unchecked' ||
          lower === ''
        ) {
          return { ok: true, value: false };
        }
      }
      return { ok: false, error: `Checkbox property "${prop.name}" must be a boolean` };
    }

    case 'select': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `Select property "${prop.name}" must be an option id or name` };
      }
      if (rawValue.trim() === '') {
        return { ok: true, value: null };
      }
      const cfg = SelectPropertyConfigSchema.safeParse(prop.config);
      const opts = cfg.success ? cfg.data.options : [];
      const resolved = resolveOptionId(opts, rawValue);
      if (!resolved) {
        return {
          ok: false,
          error: `Unknown option "${rawValue}" for select property "${prop.name}"`,
        };
      }
      return { ok: true, value: resolved };
    }

    case 'multi_select': {
      const items = Array.isArray(rawValue)
        ? rawValue
        : typeof rawValue === 'string' && rawValue.trim() !== ''
          ? rawValue
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : null;
      if (!items) {
        return {
          ok: false,
          error: `Multi-select property "${prop.name}" must be an array of option ids or names`,
        };
      }
      const cfg = SelectPropertyConfigSchema.safeParse(prop.config);
      const opts = cfg.success ? cfg.data.options : [];
      const resolved: string[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        if (typeof item !== 'string') {
          return { ok: false, error: `Multi-select items for "${prop.name}" must be strings` };
        }
        const id = resolveOptionId(opts, item);
        if (!id) {
          return {
            ok: false,
            error: `Unknown option "${item}" for multi-select property "${prop.name}"`,
          };
        }
        if (!seen.has(id)) {
          seen.add(id);
          resolved.push(id);
        }
      }
      return { ok: true, value: resolved };
    }

    case 'status': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `Status property "${prop.name}" must be an option id or name` };
      }
      if (rawValue.trim() === '') {
        return { ok: true, value: null };
      }
      const cfg = StatusPropertyConfigSchema.safeParse(prop.config);
      if (!cfg.success) {
        return { ok: false, error: `Invalid status configuration on "${prop.name}"` };
      }
      const resolved = resolveOptionId(cfg.data.options, rawValue);
      if (!resolved) {
        return {
          ok: false,
          error: `Unknown status option "${rawValue}" for property "${prop.name}"`,
        };
      }
      return { ok: true, value: resolved };
    }

    case 'date': {
      const candidate =
        typeof rawValue === 'string'
          ? rawValue.trim() === ''
            ? null
            : { start: rawValue.trim(), include_time: rawValue.includes('T') }
          : rawValue;
      if (candidate === null) {
        return { ok: true, value: null };
      }
      const parsed = DatePropertyValueSchema.safeParse(candidate);
      if (!parsed.success) {
        return {
          ok: false,
          error: `Invalid date value for "${prop.name}": ${parsed.error.issues[0]?.message ?? 'invalid date'}`,
        };
      }
      return { ok: true, value: parsed.data };
    }

    case 'person': {
      const rawList = Array.isArray(rawValue) ? rawValue : [rawValue];
      const normalized: PersonValueItem[] = [];
      const seen = new Set<string>();
      for (const entry of rawList) {
        const candidate = typeof entry === 'string' ? { id: entry, kind: 'user' as const } : entry;
        const parsed = PersonValueItemSchema.safeParse(candidate);
        if (!parsed.success) {
          return {
            ok: false,
            error: `Invalid person value for "${prop.name}": ${parsed.error.issues[0]?.message ?? 'invalid person'}`,
          };
        }
        if (!seen.has(parsed.data.id)) {
          seen.add(parsed.data.id);
          normalized.push(parsed.data);
        }
      }
      return { ok: true, value: normalized };
    }

    case 'files': {
      if (!Array.isArray(rawValue)) {
        return { ok: false, error: `Files property "${prop.name}" must be an array` };
      }
      const normalized: FileMediaValueItem[] = [];
      for (const entry of rawValue) {
        const parsed = FileMediaValueItemSchema.safeParse(entry);
        if (!parsed.success) {
          return {
            ok: false,
            error: `Invalid file item for "${prop.name}": ${parsed.error.issues[0]?.message ?? 'invalid file'}`,
          };
        }
        normalized.push(parsed.data);
      }
      return { ok: true, value: normalized };
    }

    case 'url': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `URL property "${prop.name}" must be a string` };
      }
      const trimmed = rawValue.trim();
      if (trimmed === '') {
        return { ok: true, value: null };
      }
      try {
        const parsed = new URL(trimmed);
        if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
          return {
            ok: false,
            error: `URL property "${prop.name}" must use http, https, or mailto protocol`,
          };
        }
      } catch {
        return { ok: false, error: `Invalid URL "${rawValue}" for property "${prop.name}"` };
      }
      return { ok: true, value: trimmed };
    }

    case 'email': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `Email property "${prop.name}" must be a string` };
      }
      const trimmed = rawValue.trim();
      if (trimmed === '') {
        return { ok: true, value: null };
      }
      const parsed = EMAIL_SCHEMA.safeParse(trimmed);
      if (!parsed.success) {
        return { ok: false, error: `Invalid email "${rawValue}" for property "${prop.name}"` };
      }
      return { ok: true, value: parsed.data.toLowerCase() };
    }

    case 'phone': {
      if (typeof rawValue !== 'string') {
        return { ok: false, error: `Phone property "${prop.name}" must be a string` };
      }
      const trimmed = rawValue.trim();
      if (trimmed === '') {
        return { ok: true, value: null };
      }
      if (!PHONE_RE.test(trimmed)) {
        return {
          ok: false,
          error: `Invalid phone number "${rawValue}" for property "${prop.name}"`,
        };
      }
      return { ok: true, value: trimmed };
    }

    case 'place': {
      const candidate =
        typeof rawValue === 'string'
          ? rawValue.trim() === ''
            ? null
            : { name: rawValue.trim() }
          : rawValue;
      if (candidate === null) {
        return { ok: true, value: null };
      }
      const parsed = PlacePropertyValueSchema.safeParse(candidate);
      if (!parsed.success) {
        return {
          ok: false,
          error: `Invalid place value for "${prop.name}": ${parsed.error.issues[0]?.message ?? 'invalid place'}`,
        };
      }
      return { ok: true, value: parsed.data };
    }

    case 'relation': {
      const rawList = Array.isArray(rawValue) ? rawValue : [rawValue];
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const item of rawList) {
        const parsed = uuidV7Schema.safeParse(item);
        if (!parsed.success) {
          return {
            ok: false,
            error: `Relation property "${prop.name}" requires valid UUIDv7 row IDs`,
          };
        }
        if (!seen.has(parsed.data)) {
          seen.add(parsed.data);
          deduped.push(parsed.data);
        }
      }
      const cfg = RelationPropertyConfigSchema.safeParse(prop.config);
      if (cfg.success && cfg.data.limit === 1 && deduped.length > 1) {
        return {
          ok: false,
          error: `Relation property "${prop.name}" is limited to 1 related row`,
        };
      }
      return { ok: true, value: deduped };
    }

    case 'created_time':
    case 'last_edited_time': {
      if (typeof rawValue === 'string' && !Number.isNaN(Date.parse(rawValue))) {
        return { ok: true, value: new Date(rawValue).toISOString() };
      }
      return { ok: false, error: `Invalid timestamp for "${prop.name}"` };
    }

    case 'created_by':
    case 'last_edited_by': {
      const candidate =
        typeof rawValue === 'string' ? { id: rawValue, kind: 'user' as const } : rawValue;
      const parsed = PersonValueItemSchema.safeParse(candidate);
      if (!parsed.success) {
        return { ok: false, error: `Invalid user reference for "${prop.name}"` };
      }
      return { ok: true, value: parsed.data };
    }

    case 'unique_id': {
      const parsed = UniqueIdPropertyValueSchema.safeParse(rawValue);
      if (!parsed.success) {
        return { ok: false, error: `Invalid unique_id value for "${prop.name}"` };
      }
      return { ok: true, value: parsed.data };
    }

    case 'rollup':
    case 'formula':
    case 'button':
      return { ok: true, value: rawValue };
  }
}

export function formatUniqueId(val: UniqueIdPropertyValue): string {
  return val.prefix ? `${val.prefix}-${val.number}` : String(val.number);
}

// ---------------------------------------------------------------------------
// Notion-Compatible Safe Property Type Conversion
// ---------------------------------------------------------------------------

function extractPlainString(fromProp: PropertyDefLike, value: unknown): string | null {
  if (value === null || value === undefined) return null;

  switch (fromProp.type) {
    case 'title':
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;

    case 'checkbox':
      return typeof value === 'boolean' ? (value ? 'true' : 'false') : null;

    case 'select': {
      if (typeof value !== 'string') return null;
      const cfg = SelectPropertyConfigSchema.safeParse(fromProp.config);
      const opt = cfg.success ? cfg.data.options.find((o) => o.id === value) : undefined;
      return opt?.name ?? value;
    }

    case 'multi_select': {
      if (!Array.isArray(value) || value.length === 0) return null;
      const cfg = SelectPropertyConfigSchema.safeParse(fromProp.config);
      const opts = cfg.success ? cfg.data.options : [];
      const names = value
        .filter((v): v is string => typeof v === 'string')
        .map((id) => opts.find((o) => o.id === id)?.name ?? id);
      return names.length > 0 ? names.join(', ') : null;
    }

    case 'status': {
      if (typeof value !== 'string') return null;
      const cfg = StatusPropertyConfigSchema.safeParse(fromProp.config);
      const opt = cfg.success ? cfg.data.options.find((o) => o.id === value) : undefined;
      return opt?.name ?? value;
    }

    case 'date': {
      const parsed = DatePropertyValueSchema.safeParse(value);
      return parsed.success ? parsed.data.start : null;
    }

    case 'unique_id': {
      const parsed = UniqueIdPropertyValueSchema.safeParse(value);
      return parsed.success ? formatUniqueId(parsed.data) : null;
    }

    case 'place': {
      const parsed = PlacePropertyValueSchema.safeParse(value);
      return parsed.success ? parsed.data.name : null;
    }

    default:
      return null;
  }
}

export interface PropertyConversionContext {
  /** Mutable options array for target select/multi_select when auto-creating options during conversion */
  targetOptions?: SelectOption[];
}

function findOrCreateOption(options: SelectOption[], name: string): SelectOption {
  const trimmed = name.trim();
  const existing = options.find((o) => o.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;
  const created: SelectOption = {
    id: createUuidV7(),
    name: trimmed,
    color: 'default',
  };
  options.push(created);
  return created;
}

/**
 * Safely converts an existing row's property value when changing a property's type,
 * matching Notion's lossless/best-effort conversion semantics.
 * Incompatible values cleanly become `null` (or `[]` / `false` for collection/checkbox types).
 */
export function convertPropertyValue(
  fromProp: PropertyDefLike,
  toProp: PropertyDefLike,
  value: unknown,
  ctx: PropertyConversionContext = {},
): unknown {
  if (fromProp.type === toProp.type) {
    return value;
  }

  if (value === null || value === undefined) {
    if (toProp.type === 'checkbox') return false;
    if (
      toProp.type === 'multi_select' ||
      toProp.type === 'person' ||
      toProp.type === 'files' ||
      toProp.type === 'relation'
    ) {
      return [];
    }
    return null;
  }

  // Direct conversions between select / multi_select / status
  if (toProp.type === 'select' || toProp.type === 'multi_select') {
    const targetOptions =
      ctx.targetOptions ??
      (SelectPropertyConfigSchema.safeParse(toProp.config).success
        ? [...SelectPropertyConfigSchema.parse(toProp.config).options]
        : []);

    let rawNames: string[] = [];
    if (fromProp.type === 'multi_select' && Array.isArray(value)) {
      const srcOpts = SelectPropertyConfigSchema.safeParse(fromProp.config).success
        ? SelectPropertyConfigSchema.parse(fromProp.config).options
        : [];
      rawNames = value
        .filter((v): v is string => typeof v === 'string')
        .map((id) => srcOpts.find((o) => o.id === id)?.name ?? id);
    } else {
      const str = extractPlainString(fromProp, value);
      if (str) {
        rawNames =
          toProp.type === 'multi_select'
            ? str
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [str];
      }
    }

    if (rawNames.length === 0) {
      return toProp.type === 'multi_select' ? [] : null;
    }

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const name of rawNames) {
      const opt = findOrCreateOption(targetOptions, name);
      if (!seen.has(opt.id)) {
        seen.add(opt.id);
        ids.push(opt.id);
      }
    }
    return toProp.type === 'multi_select' ? ids : (ids[0] ?? null);
  }

  if (toProp.type === 'status') {
    const cfg = StatusPropertyConfigSchema.safeParse(toProp.config);
    if (!cfg.success) return null;
    const str = extractPlainString(fromProp, value);
    if (!str) return null;
    const firstPart = str.split(',')[0]?.trim() ?? '';
    return resolveOptionId(cfg.data.options, firstPart);
  }

  if (toProp.type === 'checkbox') {
    if (typeof value === 'number') {
      return value > 0;
    }
    const str = extractPlainString(fromProp, value);
    if (!str) return false;
    const coerced = validateAndCoercePropertyValue(toProp, str);
    return coerced.ok ? coerced.value : false;
  }

  if (toProp.type === 'number') {
    if (typeof value === 'boolean') {
      return value ? 1 : 0;
    }
    const str = extractPlainString(fromProp, value);
    if (!str) return null;
    const coerced = validateAndCoercePropertyValue(toProp, str);
    return coerced.ok ? coerced.value : null;
  }

  if (
    toProp.type === 'text' ||
    toProp.type === 'title' ||
    toProp.type === 'url' ||
    toProp.type === 'email' ||
    toProp.type === 'phone' ||
    toProp.type === 'date' ||
    toProp.type === 'place'
  ) {
    const str = extractPlainString(fromProp, value);
    if (!str) return toProp.type === 'title' ? '' : null;
    const coerced = validateAndCoercePropertyValue(toProp, str);
    return coerced.ok ? coerced.value : toProp.type === 'title' ? '' : null;
  }

  // Incompatible target types (e.g., text -> person/files/relation/rollup/formula)
  if (toProp.type === 'person' || toProp.type === 'files' || toProp.type === 'relation') {
    return [];
  }
  return null;
}
