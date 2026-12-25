import type {
  DatabaseFilter,
  DatabaseRow,
  DatabaseSort,
  FilterCondition,
  PropertyDef,
} from '@yesson/contracts';
import { NotionApiError } from '../errors.js';

export interface FallbackTimestampFilter {
  timestamp: 'created_time' | 'last_edited_time';
  operator: string;
  value: unknown;
}

export interface FallbackTimestampSort {
  timestamp: 'created_time' | 'last_edited_time';
  direction: 'ascending' | 'descending';
}

export interface TranslatedNotionQuery {
  filter?: DatabaseFilter;
  sorts?: DatabaseSort[];
  fallbackTimestampFilters: FallbackTimestampFilter[];
  fallbackTimestampSorts: FallbackTimestampSort[];
}

const NOTION_CONDITION_TYPE_KEYS = [
  'title',
  'rich_text',
  'number',
  'checkbox',
  'select',
  'multi_select',
  'status',
  'date',
  'people',
  'files',
  'url',
  'email',
  'phone_number',
  'relation',
  'formula',
  'rollup',
  'unique_id',
  'created_time',
  'last_edited_time',
  'created_by',
  'last_edited_by',
] as const;

const DIRECT_OP_MAP: Record<string, FilterCondition['operator']> = {
  equals: 'equals',
  does_not_equal: 'does_not_equal',
  contains: 'contains',
  does_not_contain: 'does_not_contain',
  starts_with: 'starts_with',
  ends_with: 'ends_with',
  is_empty: 'is_empty',
  is_not_empty: 'is_not_empty',
  greater_than: 'greater_than',
  less_than: 'less_than',
  greater_than_or_equal_to: 'greater_than_or_equal_to',
  less_than_or_equal_to: 'less_than_or_equal_to',
  before: 'before',
  after: 'after',
  on_or_before: 'on_or_before',
  on_or_after: 'on_or_after',
  today: 'today',
  tomorrow: 'tomorrow',
  yesterday: 'yesterday',
  past_week: 'past_week',
  past_month: 'past_month',
  past_year: 'past_year',
  next_week: 'next_week',
  next_month: 'next_month',
  next_year: 'next_year',
  this_week: 'this_week',
  this_month: 'this_month',
  this_year: 'this_year',
  group_equals: 'status_group_equals',
  group_does_not_equal: 'status_group_does_not_equal',
  status_group_equals: 'status_group_equals',
  status_group_does_not_equal: 'status_group_does_not_equal',
};

function extractConditionOperator(
  conditionObj: Record<string, unknown>,
  propertyLabel: string,
): { operator: FilterCondition['operator']; value: unknown } {
  // Handle nested formula filter (`formula: { string|number|checkbox|date: { ... } }`)
  for (const nestedKey of ['string', 'number', 'checkbox', 'date']) {
    if (
      conditionObj[nestedKey] &&
      typeof conditionObj[nestedKey] === 'object' &&
      !Array.isArray(conditionObj[nestedKey])
    ) {
      return extractConditionOperator(
        conditionObj[nestedKey] as Record<string, unknown>,
        propertyLabel,
      );
    }
  }

  for (const [opKey, opVal] of Object.entries(conditionObj)) {
    const mapped = DIRECT_OP_MAP[opKey];
    if (mapped) {
      return { operator: mapped, value: opVal };
    }
  }

  throw new NotionApiError(
    400,
    'validation_error',
    `Unsupported filter condition operator on "${propertyLabel}": ${Object.keys(conditionObj).join(', ')}`,
  );
}

export function translateNotionQuery(
  rawFilter: Record<string, unknown> | undefined,
  rawSorts: readonly Record<string, unknown>[] | undefined,
  propertyDefs: readonly PropertyDef[],
): TranslatedNotionQuery {
  const byId = new Map<string, PropertyDef>();
  const byName = new Map<string, PropertyDef>();
  const byType = new Map<string, PropertyDef>();
  for (const def of propertyDefs) {
    byId.set(def.id, def);
    byName.set(def.name.toLowerCase(), def);
    if (!byType.has(def.type)) byType.set(def.type, def);
  }

  const fallbackTimestampFilters: FallbackTimestampFilter[] = [];
  const fallbackTimestampSorts: FallbackTimestampSort[] = [];

  const translateFilterNode = (
    node: Record<string, unknown>,
    depth: number,
  ): DatabaseFilter | null => {
    if (depth > 12) {
      throw new NotionApiError(
        400,
        'validation_error',
        'Filter nesting exceeds maximum depth of 12',
      );
    }

    if (Array.isArray(node['and'])) {
      const children = (node['and'] as Record<string, unknown>[])
        .map((c) => translateFilterNode(c, depth + 1))
        .filter((c): c is DatabaseFilter => c !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? children[0]! : { and: children };
    }

    if (Array.isArray(node['or'])) {
      const children = (node['or'] as Record<string, unknown>[])
        .map((c) => translateFilterNode(c, depth + 1))
        .filter((c): c is DatabaseFilter => c !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? children[0]! : { or: children };
    }

    // Timestamp filter: `{ timestamp: 'created_time' | 'last_edited_time', created_time|last_edited_time: { ... } }`
    if (node['timestamp'] === 'created_time' || node['timestamp'] === 'last_edited_time') {
      const tsType = node['timestamp'];
      const condObj = node[tsType];
      if (!condObj || typeof condObj !== 'object') {
        throw new NotionApiError(400, 'validation_error', `Missing "${tsType}" condition object`);
      }
      const { operator, value } = extractConditionOperator(
        condObj as Record<string, unknown>,
        tsType,
      );
      const matchingProp = byType.get(tsType);
      if (matchingProp) {
        return { property_id: matchingProp.id, operator, value };
      }
      fallbackTimestampFilters.push({ timestamp: tsType, operator, value });
      return null;
    }

    const propKey = typeof node['property'] === 'string' ? node['property'] : null;
    if (!propKey) {
      throw new NotionApiError(
        400,
        'validation_error',
        'Filter leaf must include "property" or "timestamp"',
      );
    }

    const def = byId.get(propKey) ?? byName.get(propKey.toLowerCase());
    if (!def) {
      throw new NotionApiError(
        400,
        'validation_error',
        `Could not find property "${propKey}" on database`,
      );
    }

    const condKey = NOTION_CONDITION_TYPE_KEYS.find((k) => node[k] && typeof node[k] === 'object');
    if (!condKey) {
      throw new NotionApiError(
        400,
        'validation_error',
        `Filter on property "${propKey}" is missing a typed condition object`,
      );
    }

    const { operator, value } = extractConditionOperator(
      node[condKey] as Record<string, unknown>,
      propKey,
    );
    return {
      property_id: def.id,
      operator,
      value,
    };
  };

  const translatedFilter = rawFilter ? translateFilterNode(rawFilter, 0) : null;

  const sorts: DatabaseSort[] = [];
  if (Array.isArray(rawSorts)) {
    for (const s of rawSorts) {
      const direction = s['direction'] === 'descending' ? 'descending' : 'ascending';

      if (s['timestamp'] === 'created_time' || s['timestamp'] === 'last_edited_time') {
        const tsType = s['timestamp'];
        const matchingProp = byType.get(tsType);
        if (matchingProp) {
          sorts.push({ property_id: matchingProp.id, direction });
        } else {
          fallbackTimestampSorts.push({ timestamp: tsType, direction });
        }
        continue;
      }

      const propKey = typeof s['property'] === 'string' ? s['property'] : null;
      if (!propKey) {
        throw new NotionApiError(
          400,
          'validation_error',
          'Sort item must specify "property" or "timestamp"',
        );
      }
      const def = byId.get(propKey) ?? byName.get(propKey.toLowerCase());
      if (!def) {
        throw new NotionApiError(
          400,
          'validation_error',
          `Could not find sort property "${propKey}" on database`,
        );
      }
      sorts.push({ property_id: def.id, direction });
    }
  }

  return {
    ...(translatedFilter ? { filter: translatedFilter } : {}),
    ...(sorts.length > 0 ? { sorts } : {}),
    fallbackTimestampFilters,
    fallbackTimestampSorts,
  };
}

export function applyFallbackTimestampFiltersAndSorts(
  rows: readonly DatabaseRow[],
  filters: readonly FallbackTimestampFilter[],
  sorts: readonly FallbackTimestampSort[],
): DatabaseRow[] {
  let out = [...rows];
  for (const f of filters) {
    out = out.filter((row) => {
      const tsIso = f.timestamp === 'created_time' ? row.created_at : row.updated_at;
      const rowMs = Date.parse(tsIso);
      const cmpMs = typeof f.value === 'string' ? Date.parse(f.value) : NaN;
      if (Number.isNaN(rowMs)) return false;
      if (f.operator === 'before') return !Number.isNaN(cmpMs) && rowMs < cmpMs;
      if (f.operator === 'after') return !Number.isNaN(cmpMs) && rowMs > cmpMs;
      if (f.operator === 'on_or_before') return !Number.isNaN(cmpMs) && rowMs <= cmpMs;
      if (f.operator === 'on_or_after') return !Number.isNaN(cmpMs) && rowMs >= cmpMs;
      if (f.operator === 'equals') return !Number.isNaN(cmpMs) && rowMs === cmpMs;
      return true;
    });
  }
  if (sorts.length > 0) {
    out.sort((a, b) => {
      for (const s of sorts) {
        const aVal = s.timestamp === 'created_time' ? a.created_at : a.updated_at;
        const bVal = s.timestamp === 'created_time' ? b.created_at : b.updated_at;
        if (aVal !== bVal) {
          const cmp = aVal < bVal ? -1 : 1;
          return s.direction === 'descending' ? -cmp : cmp;
        }
      }
      return 0;
    });
  }
  return out;
}
