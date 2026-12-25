import {
  type InitialPropertyInput,
  type PropertyDef,
  type PropertyType,
  createUuidV7,
} from '@yesson/contracts';
import { NotionApiError } from '../errors.js';
import {
  extractPlainTextFromRichText,
  normalizeRichTextInputs,
  plainTextToRichText,
} from './rich-text.js';

export function yessonTypeToNotionType(type: PropertyType): string {
  switch (type) {
    case 'text':
      return 'rich_text';
    case 'person':
      return 'people';
    case 'phone':
      return 'phone_number';
    default:
      return type;
  }
}

export function notionTypeToYessonType(notionType: string): PropertyType | null {
  switch (notionType) {
    case 'title':
      return 'title';
    case 'rich_text':
      return 'text';
    case 'number':
      return 'number';
    case 'select':
      return 'select';
    case 'multi_select':
      return 'multi_select';
    case 'status':
      return 'status';
    case 'date':
      return 'date';
    case 'people':
      return 'person';
    case 'files':
      return 'files';
    case 'checkbox':
      return 'checkbox';
    case 'url':
      return 'url';
    case 'email':
      return 'email';
    case 'phone_number':
      return 'phone';
    case 'created_time':
      return 'created_time';
    case 'created_by':
      return 'created_by';
    case 'last_edited_time':
      return 'last_edited_time';
    case 'last_edited_by':
      return 'last_edited_by';
    case 'unique_id':
      return 'unique_id';
    case 'place':
      return 'place';
    case 'relation':
      return 'relation';
    case 'rollup':
      return 'rollup';
    case 'formula':
      return 'formula';
    case 'button':
      return 'button';
    default:
      return null;
  }
}

export function yessonPropertyDefToNotionSchema(def: PropertyDef): Record<string, unknown> {
  const notionType = yessonTypeToNotionType(def.type);
  const cfg = def.config ?? {};
  const base = {
    id: def.id,
    name: def.name,
    type: notionType,
  };

  switch (def.type) {
    case 'number':
      return { ...base, number: { format: String(cfg['format'] ?? 'number') } };
    case 'select':
      return {
        ...base,
        select: {
          options: Array.isArray(cfg['options']) ? cfg['options'] : [],
        },
      };
    case 'multi_select':
      return {
        ...base,
        multi_select: {
          options: Array.isArray(cfg['options']) ? cfg['options'] : [],
        },
      };
    case 'status':
      return {
        ...base,
        status: {
          options: Array.isArray(cfg['options']) ? cfg['options'] : [],
          groups: Array.isArray(cfg['groups'])
            ? (cfg['groups'] as Array<Record<string, unknown>>).map((g) => ({
                id: String(g['key'] ?? g['id'] ?? ''),
                name: String(g['name'] ?? ''),
                color: String(g['color'] ?? 'default'),
                option_ids: Array.isArray(g['option_ids']) ? g['option_ids'] : [],
              }))
            : [],
        },
      };
    case 'relation':
      return {
        ...base,
        relation: {
          database_id: cfg['target_collection_id'] ?? null,
          type: cfg['relation_type'] ?? 'single_property',
          ...(cfg['relation_type'] === 'dual_property'
            ? {
                dual_property: {
                  synced_property_id: cfg['synced_property_id'] ?? null,
                  synced_property_name: cfg['synced_property_name'] ?? null,
                },
              }
            : { single_property: {} }),
        },
      };
    case 'rollup':
      return {
        ...base,
        rollup: {
          relation_property_id: cfg['relation_property_id'] ?? null,
          rollup_property_id: cfg['rollup_property_id'] ?? null,
          function: cfg['function'] ?? 'show_original',
        },
      };
    case 'formula':
      return {
        ...base,
        formula: {
          expression: String(cfg['expression'] ?? ''),
        },
      };
    case 'unique_id':
      return {
        ...base,
        unique_id: {
          prefix: (cfg['prefix'] as string | null | undefined) ?? null,
        },
      };
    default:
      return { ...base, [notionType]: {} };
  }
}

export function notionSchemaEntryToYessonProperty(
  name: string,
  rawSchema: Record<string, unknown>,
): { isTitle: boolean; input?: InitialPropertyInput; titleName?: string } {
  const knownNotionTypes = [
    'title',
    'rich_text',
    'number',
    'select',
    'multi_select',
    'status',
    'date',
    'people',
    'files',
    'checkbox',
    'url',
    'email',
    'phone_number',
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
  ];

  const notionType =
    typeof rawSchema['type'] === 'string'
      ? rawSchema['type']
      : knownNotionTypes.find((t) => t in rawSchema);

  if (!notionType) {
    throw new NotionApiError(
      400,
      'validation_error',
      `Property schema "${name}" must specify a supported Notion property type`,
    );
  }

  if (notionType === 'title') {
    return { isTitle: true, titleName: name };
  }

  const yessonType = notionTypeToYessonType(notionType);
  if (!yessonType || yessonType === 'title') {
    throw new NotionApiError(
      400,
      'validation_error',
      `Unsupported property schema type "${notionType}" for "${name}"`,
    );
  }

  const spec =
    rawSchema[notionType] && typeof rawSchema[notionType] === 'object'
      ? (rawSchema[notionType] as Record<string, unknown>)
      : {};

  let config: Record<string, unknown> = {};
  if (yessonType === 'number') {
    config = { format: typeof spec['format'] === 'string' ? spec['format'] : 'number' };
  } else if (yessonType === 'select' || yessonType === 'multi_select') {
    const rawOptions = Array.isArray(spec['options'])
      ? (spec['options'] as Array<Record<string, unknown>>)
      : [];
    config = {
      options: rawOptions
        .filter((o) => typeof o['name'] === 'string' && o['name'].trim().length > 0)
        .map((o) => ({
          id: typeof o['id'] === 'string' && o['id'] ? o['id'] : createUuidV7(),
          name: String(o['name']).trim(),
          color: typeof o['color'] === 'string' ? o['color'] : 'default',
        })),
    };
  } else if (yessonType === 'formula') {
    config = { expression: typeof spec['expression'] === 'string' ? spec['expression'] : '' };
  } else if (yessonType === 'unique_id') {
    config = { prefix: typeof spec['prefix'] === 'string' ? spec['prefix'] : null };
  } else if (yessonType === 'relation') {
    const targetId =
      typeof spec['database_id'] === 'string'
        ? spec['database_id']
        : typeof spec['data_source_id'] === 'string'
          ? spec['data_source_id']
          : undefined;
    if (targetId) {
      config = {
        target_collection_id: targetId,
        relation_type: spec['dual_property'] ? 'dual_property' : 'single_property',
      };
    }
  } else if (yessonType === 'rollup') {
    config = {
      relation_property_id: spec['relation_property_id'],
      rollup_property_id: spec['rollup_property_id'],
      function: typeof spec['function'] === 'string' ? spec['function'] : 'show_original',
    };
  }

  return {
    isTitle: false,
    input: {
      name,
      type: yessonType,
      config,
    },
  };
}

function resolveOptionObj(
  cfg: Record<string, unknown>,
  value: unknown,
): { id: string; name: string; color: string } | null {
  if (typeof value !== 'string' || !value) return null;
  const options = Array.isArray(cfg['options'])
    ? (cfg['options'] as Array<{ id: string; name: string; color?: string }>)
    : [];
  const found = options.find((o) => o.id === value || o.name.toLowerCase() === value.toLowerCase());
  if (found) {
    return { id: found.id, name: found.name, color: found.color ?? 'default' };
  }
  return { id: value, name: value, color: 'default' };
}

export interface PageRowMeta {
  title: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  updatedBy: string | null;
}

export function yessonPropertyValueToNotion(
  def: PropertyDef,
  rawValue: unknown,
  meta: PageRowMeta,
): Record<string, unknown> {
  const notionType = yessonTypeToNotionType(def.type);
  const base = { id: def.id, type: notionType };

  switch (def.type) {
    case 'title': {
      const text = typeof rawValue === 'string' ? rawValue : meta.title;
      return { ...base, title: plainTextToRichText(text) };
    }
    case 'text': {
      const text = typeof rawValue === 'string' ? rawValue : '';
      return { ...base, rich_text: plainTextToRichText(text) };
    }
    case 'number':
      return { ...base, number: typeof rawValue === 'number' ? rawValue : null };
    case 'checkbox':
      return { ...base, checkbox: Boolean(rawValue) };
    case 'select':
      return { ...base, select: resolveOptionObj(def.config, rawValue) };
    case 'multi_select': {
      const arr = Array.isArray(rawValue) ? rawValue : [];
      const items = arr
        .map((v) => resolveOptionObj(def.config, v))
        .filter((v): v is { id: string; name: string; color: string } => v !== null);
      return { ...base, multi_select: items };
    }
    case 'status':
      return { ...base, status: resolveOptionObj(def.config, rawValue) };
    case 'date': {
      if (!rawValue || typeof rawValue !== 'object') {
        return { ...base, date: null };
      }
      const d = rawValue as { start?: unknown; end?: unknown; timezone?: unknown };
      if (typeof d.start !== 'string') return { ...base, date: null };
      return {
        ...base,
        date: {
          start: d.start,
          end: typeof d.end === 'string' ? d.end : null,
          time_zone: typeof d.timezone === 'string' ? d.timezone : null,
        },
      };
    }
    case 'person': {
      const arr = Array.isArray(rawValue) ? rawValue : [];
      const people = arr
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          object: 'user',
          id: String(p['id'] ?? ''),
          ...(typeof p['name'] === 'string' ? { name: p['name'] } : {}),
        }));
      return { ...base, people };
    }
    case 'files': {
      const arr = Array.isArray(rawValue) ? rawValue : [];
      const files = arr
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          name: String(f['name'] ?? 'file'),
          type: 'external',
          external: { url: String(f['url'] ?? '') },
        }));
      return { ...base, files };
    }
    case 'url':
      return { ...base, url: typeof rawValue === 'string' ? rawValue : null };
    case 'email':
      return { ...base, email: typeof rawValue === 'string' ? rawValue : null };
    case 'phone':
      return { ...base, phone_number: typeof rawValue === 'string' ? rawValue : null };
    case 'created_time':
      return { ...base, created_time: meta.createdAt };
    case 'last_edited_time':
      return { ...base, last_edited_time: meta.updatedAt };
    case 'created_by':
      return {
        ...base,
        created_by: { object: 'user', id: meta.createdBy ?? def.workspace_id },
      };
    case 'last_edited_by':
      return {
        ...base,
        last_edited_by: {
          object: 'user',
          id: meta.updatedBy ?? meta.createdBy ?? def.workspace_id,
        },
      };
    case 'unique_id': {
      const u =
        rawValue && typeof rawValue === 'object' ? (rawValue as Record<string, unknown>) : null;
      return {
        ...base,
        unique_id: u
          ? {
              prefix: typeof u['prefix'] === 'string' ? u['prefix'] : null,
              number: typeof u['number'] === 'number' ? u['number'] : null,
            }
          : { prefix: null, number: null },
      };
    }
    case 'relation': {
      const arr = Array.isArray(rawValue) ? rawValue : [];
      return {
        ...base,
        relation: arr
          .map((item) =>
            typeof item === 'string'
              ? { id: item }
              : item &&
                  typeof item === 'object' &&
                  typeof (item as { id?: unknown }).id === 'string'
                ? { id: (item as { id: string }).id }
                : null,
          )
          .filter((x): x is { id: string } => x !== null),
        has_more: false,
      };
    }
    case 'formula': {
      if (typeof rawValue === 'number') {
        return { ...base, formula: { type: 'number', number: rawValue } };
      }
      if (typeof rawValue === 'boolean') {
        return { ...base, formula: { type: 'boolean', boolean: rawValue } };
      }
      if (
        rawValue &&
        typeof rawValue === 'object' &&
        typeof (rawValue as { start?: unknown }).start === 'string'
      ) {
        const d = rawValue as { start: string; end?: string | null };
        return {
          ...base,
          formula: { type: 'date', date: { start: d.start, end: d.end ?? null, time_zone: null } },
        };
      }
      return {
        ...base,
        formula: {
          type: 'string',
          string: rawValue === null || rawValue === undefined ? null : String(rawValue),
        },
      };
    }
    case 'rollup': {
      const fn = String(def.config['function'] ?? 'show_original');
      if (typeof rawValue === 'number') {
        return { ...base, rollup: { type: 'number', number: rawValue, function: fn } };
      }
      const arr = Array.isArray(rawValue)
        ? rawValue
        : rawValue === null || rawValue === undefined
          ? []
          : [rawValue];
      return { ...base, rollup: { type: 'array', array: arr, function: fn } };
    }
    case 'place':
      return { ...base, place: rawValue ?? null };
    case 'button':
      return { ...base, button: {} };
    default:
      return { ...base, [notionType]: rawValue ?? null };
  }
}

/**
 * Formats a property for `GET /v1/pages/:page_id/properties/:property_id`.
 */
export function buildPropertyItemResponse(
  def: PropertyDef,
  rawValue: unknown,
  meta: PageRowMeta,
  offset: number,
  pageSize: number,
  encodeCursor: (nextOffset: number) => string,
  requestId: string,
): Record<string, unknown> {
  const full = yessonPropertyValueToNotion(def, rawValue, meta);
  const notionType = yessonTypeToNotionType(def.type);

  if (notionType === 'title' || notionType === 'rich_text') {
    const arr = (full[notionType] as unknown[]) ?? [];
    const slice = arr.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < arr.length;
    return {
      object: 'list',
      results: slice.map((seg) => ({
        object: 'property_item',
        id: def.id,
        type: notionType,
        [notionType]: seg,
      })),
      next_cursor: hasMore ? encodeCursor(offset + pageSize) : null,
      has_more: hasMore,
      type: 'property_item',
      property_item: { id: def.id, next_url: null, type: notionType, [notionType]: {} },
      request_id: requestId,
    };
  }

  if (notionType === 'relation' || notionType === 'people') {
    const arr = (full[notionType] as unknown[]) ?? [];
    const slice = arr.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < arr.length;
    return {
      object: 'list',
      results: slice.map((item) => ({
        object: 'property_item',
        id: def.id,
        type: notionType,
        [notionType]: item,
      })),
      next_cursor: hasMore ? encodeCursor(offset + pageSize) : null,
      has_more: hasMore,
      type: 'property_item',
      property_item: { id: def.id, next_url: null, type: notionType, [notionType]: {} },
      request_id: requestId,
    };
  }

  return {
    object: 'property_item',
    ...full,
  };
}

/**
 * Converts incoming Notion page `properties` payload to Yesson property values
 * keyed by `PropertyDef.id` (plus extracted `title` string if present).
 */
export function notionPagePropertiesToYessonValues(
  rawProps: Record<string, unknown> | undefined,
  propertyDefs: readonly PropertyDef[],
): { title?: string; values: Record<string, unknown> } {
  if (!rawProps) return { values: {} };

  const byId = new Map<string, PropertyDef>();
  const byName = new Map<string, PropertyDef>();
  for (const def of propertyDefs) {
    byId.set(def.id, def);
    byName.set(def.name.toLowerCase(), def);
  }

  let title: string | undefined;
  const values: Record<string, unknown> = {};

  for (const [key, rawVal] of Object.entries(rawProps)) {
    const def = byId.get(key) ?? byName.get(key.toLowerCase());
    if (!def) {
      // Standalone page title shortcut (`properties: { title: { title: [...] } }` or `{ title: [...] }`)
      if (propertyDefs.length === 0 && key.toLowerCase() === 'title') {
        title = extractTitleFromNotionPropertyValue(rawVal);
        continue;
      }
      throw new NotionApiError(
        400,
        'validation_error',
        `Unknown property "${key}" in page properties`,
      );
    }

    const coerced = convertSingleNotionPropInput(def, rawVal);
    if (def.type === 'title') {
      title = typeof coerced === 'string' ? coerced : '';
    } else {
      values[def.id] = coerced;
    }
  }

  return { ...(title !== undefined ? { title } : {}), values };
}

export function extractTitleFromNotionPropertyValue(rawVal: unknown): string {
  if (typeof rawVal === 'string') return rawVal;
  if (Array.isArray(rawVal)) {
    return extractPlainTextFromRichText(normalizeRichTextInputs(rawVal));
  }
  if (rawVal && typeof rawVal === 'object') {
    const rec = rawVal as Record<string, unknown>;
    if (Array.isArray(rec['title'])) {
      return extractPlainTextFromRichText(normalizeRichTextInputs(rec['title']));
    }
  }
  return '';
}

function convertSingleNotionPropInput(def: PropertyDef, rawVal: unknown): unknown {
  if (rawVal === null || rawVal === undefined) return null;
  if (typeof rawVal !== 'object' || Array.isArray(rawVal)) {
    // Allow direct shorthand arrays for title/rich_text
    if ((def.type === 'title' || def.type === 'text') && Array.isArray(rawVal)) {
      return extractPlainTextFromRichText(normalizeRichTextInputs(rawVal));
    }
    return rawVal;
  }

  const obj = rawVal as Record<string, unknown>;
  switch (def.type) {
    case 'title':
      return extractTitleFromNotionPropertyValue(obj);
    case 'text':
      return Array.isArray(obj['rich_text'])
        ? extractPlainTextFromRichText(normalizeRichTextInputs(obj['rich_text']))
        : typeof obj['rich_text'] === 'string'
          ? obj['rich_text']
          : '';
    case 'number':
      return obj['number'] ?? null;
    case 'checkbox':
      return Boolean(obj['checkbox']);
    case 'select': {
      const sel = obj['select'] as { id?: string; name?: string } | null | undefined;
      if (!sel) return null;
      return sel.id ?? sel.name ?? null;
    }
    case 'multi_select': {
      const arr = Array.isArray(obj['multi_select'])
        ? (obj['multi_select'] as Array<{ id?: string; name?: string }>)
        : [];
      return arr.map((o) => o.id ?? o.name ?? '').filter(Boolean);
    }
    case 'status': {
      const st = obj['status'] as { id?: string; name?: string } | null | undefined;
      if (!st) return null;
      return st.id ?? st.name ?? null;
    }
    case 'date': {
      const d = obj['date'] as
        { start?: string; end?: string | null; time_zone?: string | null } | null | undefined;
      if (!d || !d.start) return null;
      return {
        start: d.start,
        ...(d.end ? { end: d.end } : {}),
        ...(d.time_zone ? { timezone: d.time_zone } : {}),
      };
    }
    case 'person': {
      const arr = Array.isArray(obj['people'])
        ? (obj['people'] as Array<{ id?: string; name?: string }>)
        : [];
      return arr
        .filter((p) => typeof p.id === 'string' && p.id.length > 0)
        .map((p) => ({ id: p.id!, kind: 'user', ...(p.name ? { name: p.name } : {}) }));
    }
    case 'files': {
      const arr = Array.isArray(obj['files'])
        ? (obj['files'] as Array<Record<string, unknown>>)
        : [];
      return arr.map((f) => {
        const ext = f['external'] as { url?: string } | undefined;
        const fileObj = f['file'] as { url?: string } | undefined;
        return {
          name: typeof f['name'] === 'string' ? f['name'] : 'file',
          kind: 'external',
          url: ext?.url ?? fileObj?.url ?? '',
        };
      });
    }
    case 'url':
      return obj['url'] ?? null;
    case 'email':
      return obj['email'] ?? null;
    case 'phone':
      return obj['phone_number'] ?? null;
    case 'relation': {
      const arr = Array.isArray(obj['relation']) ? (obj['relation'] as Array<{ id?: string }>) : [];
      return arr.map((r) => r.id).filter((id): id is string => typeof id === 'string');
    }
    case 'place':
      return obj['place'] ?? null;
    default:
      return null;
  }
}
