import { formatLongDate, getTodayIso } from '../../lib/i18n/formatters';
import { translate } from '../../lib/i18n/translate';
import { DEFAULT_FORMAT_PREFERENCES, type FormatPreferences } from '../../lib/i18n/types';
import { uploadWorkspaceMedia } from '../../lib/local-blob-store';
import type { WorkspacePerson } from '../../types/inbox';
import { formatFormulaDisplayValue, getEffectivePropertyValue } from './query-client';
import {
  type ClientCollection,
  type ClientPropertyDef,
  type DatePropertyValue,
  type EvaluatedRow,
  getSelectOptions,
} from './types';

export interface UploadedDatabaseFile {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  byteSize: number;
}

export async function uploadDatabaseBlobFile(
  file: File,
  workspaceId?: string,
  apiBaseUrl = '',
): Promise<UploadedDatabaseFile> {
  const uploaded = await uploadWorkspaceMedia(file, { workspaceId, apiBaseUrl });
  return {
    id: uploaded.id,
    name: uploaded.filename || file.name || 'upload.bin',
    url: uploaded.url,
    mimeType: uploaded.mimeType || file.type || 'application/octet-stream',
    byteSize: uploaded.byteSize ?? file.size ?? 0,
  };
}

export function isImageFile(name?: string, url?: string, mimeType?: string): boolean {
  if (mimeType && mimeType.startsWith('image/')) return true;
  const target = `${name ?? ''} ${url ?? ''}`.toLowerCase();
  return (
    /\.(png|jpe?g|gif|webp|svg|avif|bmp)(\?|$|\s)/.test(target) || target.includes('data:image/')
  );
}

export function formatDateValueForDisplay(
  raw: unknown,
  formatPrefs: FormatPreferences = DEFAULT_FORMAT_PREFERENCES,
): string {
  if (!raw) return '';
  const dateObj: DatePropertyValue | null =
    typeof raw === 'object' && raw !== null && 'start' in raw
      ? (raw as DatePropertyValue)
      : typeof raw === 'string' && raw
        ? { start: raw }
        : null;
  if (!dateObj?.start) return '';

  const formatSingle = (iso: string): string => {
    const datePart = iso.slice(0, 10);
    const timePart = iso.length > 10 && iso.includes('T') ? iso.slice(11, 16) : '';
    const [y, m, d] = datePart.split('-');
    if (!y || !m || !d) return iso;
    let formatted = datePart;
    switch (dateObj.format) {
      case 'full':
        formatted = formatLongDate(datePart, formatPrefs);
        break;
      case 'mdy':
        formatted = `${m}/${d}/${y}`;
        break;
      case 'dmy':
        formatted = `${d}/${m}/${y}`;
        break;
      case 'relative':
        formatted =
          datePart === getTodayIso(formatPrefs.timezone)
            ? translate(formatPrefs.locale, 'common.today')
            : `${m}/${d}/${y}`;
        break;
      default:
        formatted = datePart;
    }
    return dateObj.includeTime && timePart ? `${formatted} ${timePart}` : formatted;
  };

  const startStr = formatSingle(dateObj.start);
  if (dateObj.end) {
    return `${startStr} → ${formatSingle(dateObj.end)}`;
  }
  return startStr;
}

/**
 * Formats any property value into a lowercase-searchable string so database search
 * matches across ALL visible properties (not only the row title).
 */
export function formatPropertyValueForSearch(
  prop: ClientPropertyDef,
  evalRow: EvaluatedRow,
  collection: ClientCollection,
  allCollections: Readonly<Record<string, ClientCollection>>,
  people: readonly WorkspacePerson[],
  formatPrefs: FormatPreferences = DEFAULT_FORMAT_PREFERENCES,
): string {
  if (prop.isPrimary || prop.type === 'title') {
    return evalRow.row.title || '';
  }
  const value = getEffectivePropertyValue(evalRow, prop);
  if (value === null || value === undefined) return '';

  switch (prop.type) {
    case 'select':
    case 'status': {
      const opts = getSelectOptions(prop);
      const found = opts.find((o) => o.id === value || o.name === value);
      return found?.name ?? String(value);
    }
    case 'multi_select': {
      const ids = Array.isArray(value) ? (value as string[]) : [];
      const opts = getSelectOptions(prop);
      return ids.map((id) => opts.find((o) => o.id === id || o.name === id)?.name ?? id).join(' ');
    }
    case 'person':
    case 'created_by':
    case 'last_edited_by': {
      const ids = Array.isArray(value) ? (value as string[]) : [String(value)];
      return ids.map((id) => people.find((p) => p.id === id)?.name ?? id).join(' ');
    }
    case 'relation': {
      const targetColId = String(prop.config['target_collection_id'] ?? collection.id);
      const targetCol = allCollections[targetColId];
      const ids = Array.isArray(value) ? (value as string[]) : [];
      if (!targetCol) return ids.join(' ');
      return ids.map((id) => targetCol.rows.find((r) => r.id === id)?.title ?? '').join(' ');
    }
    case 'date': {
      if (typeof value === 'object' && value !== null && 'start' in value) {
        const d = value as DatePropertyValue;
        return `${d.start ?? ''} ${d.end ?? ''} ${formatDateValueForDisplay(d, formatPrefs)}`.trim();
      }
      return String(value);
    }
    case 'place': {
      if (typeof value === 'object' && value !== null) {
        const p = value as { name?: string; address?: string };
        return `${p.name ?? ''} ${p.address ?? ''}`.trim();
      }
      return String(value);
    }
    case 'files': {
      if (!Array.isArray(value)) return '';
      return (value as Array<{ name?: string; url?: string }>)
        .map((f) => `${f.name ?? ''} ${f.url ?? ''}`)
        .join(' ');
    }
    case 'formula':
    case 'rollup':
      return formatFormulaDisplayValue(value);
    case 'unique_id': {
      const prefix = String(prop.config['prefix'] ?? collection.uniqueIdPrefix ?? 'ID');
      return `${prefix}-${String(value ?? evalRow.row.uniqueIdNumber)}`;
    }
    case 'checkbox':
      return value ? 'true checked yes' : 'false unchecked no';
    default:
      return String(value);
  }
}

export function rowMatchesSearchQuery(
  evalRow: EvaluatedRow,
  query: string,
  visibleProperties: readonly ClientPropertyDef[],
  collection: ClientCollection,
  allCollections: Readonly<Record<string, ClientCollection>>,
  people: readonly WorkspacePerson[],
  formatPrefs: FormatPreferences = DEFAULT_FORMAT_PREFERENCES,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if ((evalRow.row.title || '').toLowerCase().includes(q)) return true;
  if ((evalRow.row.contentSnippet || '').toLowerCase().includes(q)) return true;
  for (const prop of visibleProperties) {
    const formatted = formatPropertyValueForSearch(
      prop,
      evalRow,
      collection,
      allCollections,
      people,
      formatPrefs,
    );
    if (formatted.toLowerCase().includes(q)) return true;
  }
  return false;
}

/** Pure helper for cursor-position insertion in Formula 2.0 editor */
export function insertTextAtCursor(
  current: string,
  snippet: string,
  selectionStart: number | null | undefined,
  selectionEnd: number | null | undefined,
): { value: string; caret: number } {
  const start = Math.max(0, Math.min(current.length, selectionStart ?? current.length));
  const end = Math.max(start, Math.min(current.length, selectionEnd ?? start));
  const value = `${current.slice(0, start)}${snippet}${current.slice(end)}`;
  return { value, caret: start + snippet.length };
}
