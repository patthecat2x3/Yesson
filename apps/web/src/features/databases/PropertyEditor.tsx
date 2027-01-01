import { ButtonPropertyConfigSchema, type PropertyOptionColor } from '@yesson/contracts';
import { Checkbox, Dialog, Popover } from '@yesson/ui';
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Mail,
  MapPin,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Phone,
  Plus,
  Search,
  Sigma,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatCurrency, formatNumber, formatPercent } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { FormatPreferences } from '../../lib/i18n/types';
import { useResolvedMediaUrl } from '../../lib/local-blob-store';
import type { WorkspacePerson } from '../../types/inbox';
import { formatDateValueForDisplay, isImageFile, uploadDatabaseBlobFile } from './blob-upload';
import { DatePickerPopover } from './DatePickerPopover';
import { formatFormulaDisplayValue, getEffectivePropertyValue } from './query-client';
import { useDatabaseStore } from './store';
import {
  type ClientCollection,
  type ClientPropertyDef,
  type DatePropertyValue,
  type EvaluatedRow,
  getNumberConfig,
  getSelectOptions,
  getStatusConfig,
  OPTION_COLOR_CLASSES,
} from './types';

function DatabaseFileChip({
  file,
}: {
  file: { id?: string; name?: string; url?: string; mimeType?: string };
}) {
  const { t } = useI18n();
  const resolvedUrl = useResolvedMediaUrl(file.url);
  const src = resolvedUrl || file.url;
  const isImg = isImageFile(file.name, file.url, file.mimeType);
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]"
      style={{ backgroundColor: 'var(--yesson-bg-subtle)', color: 'var(--yesson-text)' }}
    >
      {isImg && src ? (
        <img
          src={src}
          alt={file.name ?? t('databases.attachment')}
          className="h-4 w-4 rounded object-cover"
        />
      ) : (
        <FileText className="h-3 w-3 shrink-0 opacity-70" />
      )}
      <span className="max-w-[110px] truncate">{file.name ?? file.url ?? t('databases.file')}</span>
    </span>
  );
}

function DatabaseFilePopoverRow({
  file,
  onRemove,
}: {
  file: { id?: string; name?: string; url?: string; mimeType?: string };
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const resolvedUrl = useResolvedMediaUrl(file.url);
  const src = resolvedUrl || file.url;
  const isImg = isImageFile(file.name, file.url, file.mimeType);
  return (
    <div className="flex items-center justify-between gap-2 rounded-[6px] px-1.5 py-1 yesson-hover">
      <a
        href={src || '#'}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="flex min-w-0 flex-1 items-center gap-2 text-xs hover:underline"
        style={{ color: 'var(--yesson-text)' }}
      >
        {isImg && src ? (
          <img
            src={src}
            alt={file.name ?? t('history.preview')}
            className="h-7 w-7 shrink-0 rounded object-cover border"
            style={{ borderColor: 'var(--yesson-border)' }}
          />
        ) : (
          <FileText className="h-4 w-4 shrink-0 opacity-70" />
        )}
        <span className="truncate">{file.name ?? file.url ?? t('databases.attachment')}</span>
      </a>
      <button
        type="button"
        aria-label={t('common.removeName', { name: file.name ?? 'file' })}
        onClick={onRemove}
        className="rounded p-1 yesson-hover cursor-pointer"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

const ALL_HUES: PropertyOptionColor[] = [
  'default',
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
];

export interface PropertyEditorProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  evalRow: EvaluatedRow;
  property: ClientPropertyDef;
  people: readonly WorkspacePerson[];
  wrap?: boolean;
  compact?: boolean;
  readOnly?: boolean;
  isPeekOpen?: boolean;
  onClosePeek?: (() => void) | undefined;
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  /** External keyboard trigger from TableView (Enter or printable character) */
  activateEditRequest?: { nonce: number; initialChar?: string } | null;
  onUpdateRow: (patch: { title?: string; properties?: Record<string, unknown> }) => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow?: (() => void) | undefined;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula?:
    ((property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void) | undefined;
}

function formatNumberDisplay(
  val: unknown,
  prop: ClientPropertyDef,
  formatPrefs: FormatPreferences,
): string {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  const cfg = getNumberConfig(prop);
  switch (cfg.format) {
    case 'number_with_commas':
      return formatNumber(n, formatPrefs);
    case 'percent':
      return formatPercent(n, formatPrefs);
    case 'dollar':
      return formatCurrency(n, 'USD', formatPrefs);
    case 'euro':
      return formatCurrency(n, 'EUR', formatPrefs);
    case 'pound':
      return formatCurrency(n, 'GBP', formatPrefs);
    case 'yen':
      return formatCurrency(n, 'JPY', formatPrefs);
    case 'vnd':
      return formatCurrency(n, 'VND', formatPrefs);
    case 'currency':
      return formatCurrency(n, cfg.currency_code ?? 'USD', formatPrefs, 'code');
    default:
      return String(n);
  }
}

function slugifyProp(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '-');
}

function normalizeUrlHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '#';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const CELL_CHECK_ICON = (
  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d="M2.25 6.25L4.75 8.75L9.75 3.25"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const CELL_CB_ACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  borderColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;
const CELL_CB_INACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-bg)',
  borderColor: 'var(--yesson-control-border, var(--yesson-border-strong))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;
const PANEL_RIGHT_ICON = <PanelRight className="h-3 w-3" />;
const SIGMA_ICON = <Sigma className="h-3 w-3 shrink-0 opacity-70" />;
const MAP_PIN_ICON = (
  <MapPin className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-danger)' }} />
);
const ZAP_ICON = <Zap className="h-3 w-3" style={{ color: 'var(--yesson-status-warn-fg)' }} />;

export function PropertyEditor(props: PropertyEditorProps) {
  const { formatPrefs, t } = useI18n();
  const [engaged, setEngaged] = useState<{ rowId: string; mode: 'edit' | 'popover' } | null>(null);
  const {
    evalRow,
    property,
    people,
    wrap = false,
    compact = false,
    readOnly = false,
    isPeekOpen = false,
    onClosePeek,
    activateEditRequest,
    onUpdateRow,
    onOpenRow,
  } = props;

  const engagedMode = engaged && engaged.rowId === evalRow.row.id ? engaged.mode : null;
  const engage = (mode: 'edit' | 'popover') => setEngaged({ rowId: evalRow.row.id, mode });

  if (engagedMode !== null || activateEditRequest) {
    return <PropertyEditorInteractive key={evalRow.row.id} {...props} initialMode={engagedMode} />;
  }

  const value = getEffectivePropertyValue(evalRow, property);
  const wrapClass = wrap ? 'whitespace-normal break-words' : 'truncate whitespace-nowrap';

  // Fast-path resting display for high-frequency table cells (0 store subscriptions, 0 effects, 2 hooks)
  if (property.type === 'title' || property.isPrimary) {
    return (
      <div className="group/title relative flex w-full items-center gap-1.5">
        {evalRow.row.icon && <span className="shrink-0 text-sm">{evalRow.row.icon}</span>}
        <div
          onClick={() => {
            if (!readOnly) engage('edit');
          }}
          className={`min-h-[20px] flex-1 cursor-text text-sm font-medium ${wrapClass}`}
          style={{
            color: evalRow.row.title ? 'var(--yesson-text)' : 'var(--yesson-text-faint)',
          }}
        >
          {evalRow.row.title || t('common.untitled')}
        </div>
        {onOpenRow && (
          <button
            type="button"
            data-testid={`open-row-btn-${evalRow.row.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (isPeekOpen && onClosePeek) {
                onClosePeek();
              } else {
                onOpenRow();
              }
            }}
            className={`${
              isPeekOpen ? 'inline-flex' : 'hidden group-hover/title:inline-flex'
            } shrink-0 items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shadow-2xs yesson-hover cursor-pointer`}
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg-elevated)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {PANEL_RIGHT_ICON}
            {isPeekOpen ? 'CLOSE' : 'OPEN'}
          </button>
        )}
      </div>
    );
  }

  if (property.type === 'checkbox') {
    const isChecked = Boolean(value);
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={isChecked}
        aria-label={property.name}
        data-testid={`cell-checkbox-${evalRow.row.id}-${property.id}`}
        disabled={readOnly}
        onClick={(e) => {
          e.stopPropagation();
          if (!readOnly) onUpdateRow({ properties: { [property.id]: !isChecked } });
        }}
        style={isChecked ? CELL_CB_ACTIVE_STYLE : CELL_CB_INACTIVE_STYLE}
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border cursor-pointer disabled:pointer-events-none disabled:opacity-45"
      >
        {isChecked ? CELL_CHECK_ICON : null}
      </button>
    );
  }

  if (property.type === 'number') {
    const cfg = getNumberConfig(property);
    const numVal = value === null || value === undefined || value === '' ? null : Number(value);
    const pct =
      numVal !== null && Number.isFinite(numVal)
        ? Math.max(0, Math.min(100, (numVal / (cfg.divide_by ?? 100)) * 100))
        : 0;
    const radius = 7.5;
    const circumference = 2 * Math.PI * radius;
    const strokeDashoffset = circumference * (1 - pct / 100);
    const ringColorVar =
      cfg.bar_color && cfg.bar_color !== 'default'
        ? `var(--yesson-color-${cfg.bar_color}, var(--yesson-accent))`
        : 'var(--yesson-accent)';

    return (
      <div
        onClick={() => {
          if (!readOnly) engage('edit');
        }}
        className={`flex min-h-[20px] w-full cursor-text items-center gap-2 text-xs tabular-nums ${
          compact ? 'justify-start' : 'justify-end'
        }`}
        style={{ color: 'var(--yesson-text)' }}
      >
        {cfg.display === 'bar' && numVal !== null && (
          <div
            className="h-1.5 w-16 overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--yesson-border-strong)' }}
            title={`${Math.round(pct)}%`}
          >
            <div
              className="h-full rounded-full"
              style={{ width: `${pct}%`, backgroundColor: ringColorVar }}
            />
          </div>
        )}
        {cfg.display === 'ring' && numVal !== null && (
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            aria-label={`${Math.round(pct)}%`}
            data-testid={`number-ring-${evalRow.row.id}-${property.id}`}
            className="shrink-0"
          >
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke="var(--yesson-border-strong)"
              strokeWidth="2.4"
            />
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke={ringColorVar}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              transform="rotate(-90 10 10)"
            />
          </svg>
        )}
        {cfg.show_number !== false && (
          <span>{formatNumberDisplay(numVal, property, formatPrefs)}</span>
        )}
      </div>
    );
  }

  if (property.type === 'select' || property.type === 'status') {
    const options = getSelectOptions(property);
    const current = options.find((o) => o.id === value || o.name === value) ?? null;
    const colorCls = current ? OPTION_COLOR_CLASSES[current.color] : OPTION_COLOR_CLASSES.default;
    return (
      <div className="relative w-full">
        <button
          type="button"
          data-testid={`cell-select-${evalRow.row.id}-${property.id}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) engage('popover');
          }}
          className="flex min-h-[22px] w-full items-center gap-1 text-left cursor-pointer disabled:cursor-default"
        >
          {current ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${colorCls.bg} ${colorCls.text}`}
            >
              {property.type === 'status' && (
                <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
              )}
              {current.name}
            </span>
          ) : (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              {compact ? '' : '—'}
            </span>
          )}
        </button>
      </div>
    );
  }

  if (property.type === 'date') {
    const dateObj: DatePropertyValue | null =
      typeof value === 'object' && value !== null && 'start' in value
        ? (value as DatePropertyValue)
        : typeof value === 'string' && value
          ? { start: value }
          : null;
    const displayLabel = formatDateValueForDisplay(dateObj, formatPrefs);
    return (
      <div className="relative w-full">
        <button
          type="button"
          data-testid={`cell-date-${evalRow.row.id}-${property.id}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) engage('popover');
          }}
          className={`flex min-h-[20px] w-full items-center text-left text-xs cursor-pointer disabled:cursor-default ${wrapClass}`}
          style={{
            color: displayLabel ? 'var(--yesson-text)' : 'var(--yesson-text-faint)',
          }}
        >
          {displayLabel || (compact ? '' : '—')}
        </button>
      </div>
    );
  }

  if (property.type === 'person') {
    const slug = slugifyProp(property.name);
    const ids = Array.isArray(value)
      ? (value as string[])
      : typeof value === 'string' && value
        ? [value]
        : [];
    const matched = ids
      .map((id) => people.find((p) => p.id === id || p.name === id))
      .filter((p): p is WorkspacePerson => Boolean(p));
    return (
      <div className="relative w-full">
        <div
          data-testid={`person-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) engage('popover');
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {matched.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text)',
              }}
            >
              <span>{p.avatar}</span>
              <span>{p.name}</span>
            </span>
          ))}
          {matched.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>
      </div>
    );
  }

  if (property.type === 'multi_select') {
    const slug = slugifyProp(property.name);
    const options = getSelectOptions(property);
    const selectedIds = Array.isArray(value) ? (value as string[]) : [];
    const selectedOpts = selectedIds
      .map((id) => options.find((o) => o.id === id || o.name === id))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));
    return (
      <div className="relative w-full">
        <div
          data-testid={`multi-select-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) engage('popover');
          }}
          className={`flex min-h-[22px] min-w-0 cursor-pointer items-center gap-1 ${
            wrap ? 'flex-wrap' : 'flex-nowrap overflow-clip'
          }`}
        >
          {selectedOpts.map((opt) => {
            const cls = OPTION_COLOR_CLASSES[opt.color];
            return (
              <span
                key={opt.id}
                className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${cls.bg} ${cls.text}`}
              >
                <span className="truncate">{opt.name}</span>
              </span>
            );
          })}
          {selectedOpts.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>
      </div>
    );
  }

  return <PropertyEditorInteractive {...props} initialMode={null} />;
}

function PropertyEditorInteractive({
  collection,
  allCollections,
  evalRow,
  property,
  people,
  wrap = false,
  compact = false,
  readOnly = false,
  isPeekOpen = false,
  onClosePeek,
  startOfWeek,
  workspaceId,
  apiBaseUrl = '',
  activateEditRequest,
  onUpdateRow,
  onAddSelectOption,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
  initialMode,
}: PropertyEditorProps & { initialMode: null | 'edit' | 'popover' }) {
  const { formatPrefs, t } = useI18n();
  const initialValue = getEffectivePropertyValue(evalRow, property);
  const [editing, setEditing] = useState(initialMode === 'edit' && !readOnly);
  const [draft, setDraft] = useState(() => {
    if (initialMode !== 'edit') return '';
    if (property.type === 'title' || property.isPrimary) return evalRow.row.title;
    return initialValue !== null && initialValue !== undefined ? String(initialValue) : '';
  });
  const [popoverOpen, setPopoverOpen] = useState(initialMode === 'popover' && !readOnly);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingOptId, setEditingOptId] = useState<string | null>(null);
  const [editingOptName, setEditingOptName] = useState('');
  const [buttonFlash, setButtonFlash] = useState<string | null>(null);
  const [buttonConfirm, setButtonConfirm] = useState<{ title: string; message: string } | null>(
    null,
  );
  const [filesTab, setFilesTab] = useState<'upload' | 'embed'>('upload');
  const [embedUrlDraft, setEmbedUrlDraft] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Controlled state for Place popover (zero document.getElementById)
  const [placeNameDraft, setPlaceNameDraft] = useState('');
  const [placeAddrDraft, setPlaceAddrDraft] = useState('');
  const [placeLatDraft, setPlaceLatDraft] = useState('');
  const [placeLngDraft, setPlaceLngDraft] = useState('');

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEditNonceRef = useRef<number>(0);

  const store = useDatabaseStore();
  const value = getEffectivePropertyValue(evalRow, property);
  const wrapClass = wrap ? 'whitespace-normal break-words' : 'truncate whitespace-nowrap';
  const slug = slugifyProp(property.name);

  // React to TableView keyboard activation (Enter or printable key)
  useEffect(() => {
    if (!activateEditRequest || readOnly) return;
    if (activateEditRequest.nonce === lastEditNonceRef.current) return;
    lastEditNonceRef.current = activateEditRequest.nonce;

    if (property.type === 'title' || property.isPrimary) {
      setDraft(activateEditRequest.initialChar ?? evalRow.row.title);
      setEditing(true);
    } else if (property.type === 'number') {
      const numStr = value !== null && value !== undefined ? String(value) : '';
      setDraft(activateEditRequest.initialChar ?? numStr);
      setEditing(true);
    } else if (
      property.type === 'text' ||
      property.type === 'url' ||
      property.type === 'email' ||
      property.type === 'phone'
    ) {
      const strVal = value !== null && value !== undefined ? String(value) : '';
      setDraft(activateEditRequest.initialChar ?? strVal);
      setEditing(true);
    } else if (property.type === 'checkbox') {
      onUpdateRow({ properties: { [property.id]: !value } });
    } else if (
      property.type === 'select' ||
      property.type === 'status' ||
      property.type === 'multi_select' ||
      property.type === 'date' ||
      property.type === 'person' ||
      property.type === 'relation' ||
      property.type === 'files' ||
      property.type === 'place'
    ) {
      setPopoverOpen(true);
    } else if (property.type === 'formula') {
      onEditFormula?.(property, anchorRef.current);
    }
  }, [
    activateEditRequest,
    readOnly,
    property,
    evalRow.row.title,
    value,
    onUpdateRow,
    onEditFormula,
  ]);

  // 1. Title
  if (property.type === 'title' || property.isPrimary) {
    return (
      <div className="group/title relative flex w-full items-center gap-1.5">
        {evalRow.row.icon && <span className="shrink-0 text-sm">{evalRow.row.icon}</span>}
        {editing && !readOnly ? (
          <input
            autoFocus
            aria-label={property.name}
            data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              onUpdateRow({ title: draft });
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                onUpdateRow({ title: draft });
                setEditing(false);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setEditing(false);
              }
            }}
            className="w-full rounded px-1 py-0.5 text-sm font-medium ring-1 ring-[#2383e2] focus:outline-none"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          />
        ) : (
          <div
            onClick={() => {
              if (!readOnly) {
                setDraft(evalRow.row.title);
                setEditing(true);
              }
            }}
            className={`min-h-[20px] flex-1 cursor-text text-sm font-medium ${wrapClass}`}
            style={{
              color: evalRow.row.title ? 'var(--yesson-text)' : 'var(--yesson-text-faint)',
            }}
          >
            {evalRow.row.title || t('common.untitled')}
          </div>
        )}
        {onOpenRow && !editing && (
          <button
            type="button"
            data-testid={`open-row-btn-${evalRow.row.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (isPeekOpen && onClosePeek) {
                onClosePeek();
              } else {
                onOpenRow();
              }
            }}
            className={`${
              isPeekOpen ? 'inline-flex' : 'hidden group-hover/title:inline-flex'
            } shrink-0 items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shadow-2xs transition-colors yesson-hover cursor-pointer`}
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg-elevated)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {PANEL_RIGHT_ICON}
            {isPeekOpen ? 'CLOSE' : 'OPEN'}
          </button>
        )}
      </div>
    );
  }

  // 2. Checkbox
  if (property.type === 'checkbox') {
    const checked = Boolean(value);
    return (
      <div className="inline-flex items-center">
        <Checkbox
          ariaLabel={property.name}
          data-testid={`cell-checkbox-${evalRow.row.id}-${property.id}`}
          checked={checked}
          disabled={readOnly}
          onCheckedChange={(next) => onUpdateRow({ properties: { [property.id]: next } })}
        />
      </div>
    );
  }

  // 3. Number (plain / bar / SVG arc ring)
  if (property.type === 'number') {
    const cfg = getNumberConfig(property);
    const numVal = value === null || value === undefined || value === '' ? null : Number(value);
    const pct =
      numVal !== null && Number.isFinite(numVal)
        ? Math.max(0, Math.min(100, (numVal / (cfg.divide_by ?? 100)) * 100))
        : 0;

    if (editing && !readOnly) {
      return (
        <input
          autoFocus
          type="number"
          data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const parsed = draft.trim() === '' ? null : Number(draft);
            onUpdateRow({
              properties: {
                [property.id]: parsed !== null && Number.isFinite(parsed) ? parsed : null,
              },
            });
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const parsed = draft.trim() === '' ? null : Number(draft);
              onUpdateRow({
                properties: {
                  [property.id]: parsed !== null && Number.isFinite(parsed) ? parsed : null,
                },
              });
              setEditing(false);
            } else if (e.key === 'Escape') {
              setEditing(false);
            }
          }}
          className={`w-full rounded px-1 py-0.5 font-mono text-xs ring-1 ring-[#2383e2] focus:outline-none ${
            compact ? 'text-left' : 'text-right'
          }`}
          style={{
            backgroundColor: 'var(--yesson-bg)',
            color: 'var(--yesson-text)',
          }}
        />
      );
    }

    const radius = 7.5;
    const circumference = 2 * Math.PI * radius;
    const strokeDashoffset = circumference * (1 - pct / 100);
    const ringColorVar =
      cfg.bar_color && cfg.bar_color !== 'default'
        ? `var(--yesson-color-${cfg.bar_color}, var(--yesson-accent))`
        : 'var(--yesson-accent)';

    return (
      <div
        onClick={() => {
          if (!readOnly) {
            setDraft(numVal !== null ? String(numVal) : '');
            setEditing(true);
          }
        }}
        className={`flex min-h-[20px] w-full cursor-text items-center gap-2 text-xs tabular-nums ${
          compact ? 'justify-start' : 'justify-end'
        }`}
        style={{ color: 'var(--yesson-text)' }}
      >
        {cfg.display === 'bar' && numVal !== null && (
          <div
            className="h-1.5 w-16 overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--yesson-border-strong)' }}
            title={`${Math.round(pct)}%`}
          >
            <div
              className="h-full w-full origin-left rounded-full transition-transform duration-200"
              style={{
                transform: `scaleX(${Math.min(100, Math.max(0, pct)) / 100})`,
                backgroundColor: ringColorVar,
              }}
            />
          </div>
        )}
        {cfg.display === 'ring' && numVal !== null && (
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            aria-label={`${Math.round(pct)}%`}
            data-testid={`number-ring-${evalRow.row.id}-${property.id}`}
            className="shrink-0"
          >
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke="var(--yesson-border-strong)"
              strokeWidth="2.4"
            />
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke={ringColorVar}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              transform="rotate(-90 10 10)"
            />
          </svg>
        )}
        {cfg.show_number !== false && (
          <span>{formatNumberDisplay(numVal, property, formatPrefs)}</span>
        )}
      </div>
    );
  }

  // 4. Select & Status (Portal Popover with search + option rename/recolor/delete)
  if (property.type === 'select' || property.type === 'status') {
    const options = getSelectOptions(property);
    const statusCfg = getStatusConfig(property);
    const current = options.find((o) => o.id === value || o.name === value) ?? null;
    const colorCls = current ? OPTION_COLOR_CLASSES[current.color] : OPTION_COLOR_CLASSES.default;
    const filteredOptions = searchQuery.trim()
      ? options.filter((o) => o.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
      : options;

    return (
      <div ref={anchorRef} className="relative w-full">
        <button
          type="button"
          data-testid={`cell-select-${evalRow.row.id}-${property.id}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            setSearchQuery('');
            setEditingOptId(null);
            setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] w-full items-center gap-1 text-left cursor-pointer disabled:cursor-default"
        >
          {current ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${colorCls.bg} ${colorCls.text}`}
            >
              {property.type === 'status' && (
                <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
              )}
              {current.name}
            </span>
          ) : (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              {compact ? '' : '—'}
            </span>
          )}
        </button>

        {popoverOpen && !readOnly && (
          <Popover
            open
            onOpenChange={(next) => {
              setPopoverOpen(next);
              if (!next) {
                setSearchQuery('');
                setEditingOptId(null);
              }
            }}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid={`select-popover-${slug}`}
            ariaLabel={t('databases.selectName', { name: property.name })}
            className="w-[232px] p-1.5 overflow-y-auto"
          >
            <div
              className="mb-1.5 flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
              style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
            >
              <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-text-muted)' }} />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  property.type === 'status'
                    ? t('databases.searchStatus')
                    : t('databases.searchOrCreate')
                }
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--yesson-text)' }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    const exact = options.find(
                      (o) => o.name.toLowerCase() === searchQuery.trim().toLowerCase(),
                    );
                    if (exact) {
                      onUpdateRow({ properties: { [property.id]: exact.id } });
                    } else {
                      const created = onAddSelectOption(property.id, searchQuery.trim(), 'blue');
                      if (created) onUpdateRow({ properties: { [property.id]: created.id } });
                    }
                    setSearchQuery('');
                    setPopoverOpen(false);
                  }
                }}
              />
            </div>

            {statusCfg && !searchQuery.trim() ? (
              <div className="space-y-2">
                {statusCfg.groups.map((grp) => (
                  <div key={grp.key}>
                    <div
                      className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {grp.name}
                    </div>
                    {grp.option_ids.map((optId) => {
                      const opt = statusCfg.options.find((o) => o.id === optId);
                      if (!opt) return null;
                      const cls = OPTION_COLOR_CLASSES[opt.color];
                      return (
                        <div
                          key={opt.id}
                          className="group/opt flex items-center justify-between gap-1 rounded-[5px] px-1 py-0.5 yesson-hover"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateRow({ properties: { [property.id]: opt.id } });
                              setPopoverOpen(false);
                            }}
                            className="flex flex-1 items-center gap-1.5 py-0.5 text-left text-xs cursor-pointer"
                          >
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
                              {opt.name}
                            </span>
                          </button>
                          {!collection.isLocked && (
                            <button
                              type="button"
                              aria-label={t('databases.editName', { name: opt.name })}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingOptId(editingOptId === opt.id ? null : opt.id);
                                setEditingOptName(opt.name);
                              }}
                              className="rounded p-1 opacity-0 group-hover/opt:opacity-100 yesson-hover cursor-pointer"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              <MoreHorizontal className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className="max-h-52 space-y-0.5 overflow-y-auto">
                {filteredOptions.map((opt) => {
                  const cls = OPTION_COLOR_CLASSES[opt.color];
                  const isEditing = editingOptId === opt.id;
                  return (
                    <div key={opt.id} className="space-y-1">
                      <div className="group/opt flex items-center justify-between gap-1 rounded-[5px] px-1 py-0.5 yesson-hover">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateRow({ properties: { [property.id]: opt.id } });
                            setPopoverOpen(false);
                          }}
                          className="flex flex-1 items-center gap-1.5 py-0.5 text-left text-xs cursor-pointer"
                        >
                          <span className={`rounded px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}>
                            {opt.name}
                          </span>
                          {current?.id === opt.id && (
                            <Check
                              className="ml-auto h-3 w-3"
                              style={{ color: 'var(--yesson-accent)' }}
                            />
                          )}
                        </button>
                        {!collection.isLocked && (
                          <button
                            type="button"
                            aria-label={t('databases.editName', { name: opt.name })}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingOptId(isEditing ? null : opt.id);
                              setEditingOptName(opt.name);
                            }}
                            className="rounded p-1 opacity-0 group-hover/opt:opacity-100 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <MoreHorizontal className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      {isEditing && !collection.isLocked && (
                        <div
                          className="mx-1 rounded-[6px] border p-1.5 space-y-1.5"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            backgroundColor: 'var(--yesson-bg-subtle)',
                          }}
                        >
                          <div className="flex items-center gap-1">
                            <input
                              value={editingOptName}
                              onChange={(e) => setEditingOptName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && editingOptName.trim()) {
                                  store.updateSelectOption(collection.id, property.id, opt.id, {
                                    name: editingOptName.trim(),
                                  });
                                  setEditingOptId(null);
                                }
                              }}
                              className="h-6 flex-1 rounded border px-1.5 text-xs focus:outline-none"
                              style={{
                                backgroundColor: 'var(--yesson-bg)',
                                borderColor: 'var(--yesson-border-strong)',
                                color: 'var(--yesson-text)',
                              }}
                            />
                            <button
                              type="button"
                              aria-label={t('databases.deleteOption')}
                              onClick={() => {
                                store.deleteSelectOption(collection.id, property.id, opt.id);
                                setEditingOptId(null);
                              }}
                              className="rounded p-1 yesson-hover cursor-pointer"
                              style={{ color: 'var(--yesson-danger)' }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1">
                            {ALL_HUES.map((c) => (
                              <button
                                key={c}
                                type="button"
                                aria-label={t('databases.setColorC', { c })}
                                onClick={() =>
                                  store.updateSelectOption(collection.id, property.id, opt.id, {
                                    color: c,
                                  })
                                }
                                className={`h-3.5 w-3.5 rounded-full cursor-pointer ${OPTION_COLOR_CLASSES[c].dot} ${
                                  opt.color === c
                                    ? 'ring-2 ring-[#2383e2]'
                                    : 'opacity-70 hover:opacity-100'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {searchQuery.trim() &&
                  !options.some(
                    (o) => o.name.toLowerCase() === searchQuery.trim().toLowerCase(),
                  ) && (
                    <button
                      type="button"
                      onClick={() => {
                        const created = onAddSelectOption(property.id, searchQuery.trim(), 'blue');
                        if (created) onUpdateRow({ properties: { [property.id]: created.id } });
                        setSearchQuery('');
                        setPopoverOpen(false);
                      }}
                      className="flex w-full items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-accent)' }}
                    >
                      <Plus className="h-3 w-3" />
                      {t('databases.createSearchQuery', { searchQuery: searchQuery.trim() })}
                    </button>
                  )}

                {current && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateRow({ properties: { [property.id]: null } });
                      setPopoverOpen(false);
                    }}
                    className="mt-1 w-full rounded-[5px] border-t px-2 py-1 text-left text-[11px] yesson-hover cursor-pointer"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    {t('databases.clearSelection')}
                  </button>
                )}
              </div>
            )}
          </Popover>
        )}
      </div>
    );
  }

  // 5. Multi-select (Portal Popover — fixed testid!)
  if (property.type === 'multi_select') {
    const options = getSelectOptions(property);
    const selectedIds = Array.isArray(value) ? (value as string[]) : [];
    const selectedOpts = selectedIds
      .map((id) => options.find((o) => o.id === id || o.name === id))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));
    const filteredOptions = searchQuery.trim()
      ? options.filter((o) => o.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
      : options;

    return (
      <div ref={anchorRef} className="relative w-full">
        <div
          data-testid={`multi-select-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) {
              setSearchQuery('');
              setPopoverOpen((v) => !v);
            }
          }}
          className={`flex min-h-[22px] min-w-0 cursor-pointer items-center gap-1 ${
            wrap ? 'flex-wrap' : 'flex-nowrap overflow-clip'
          }`}
        >
          {selectedOpts.map((opt) => {
            const cls = OPTION_COLOR_CLASSES[opt.color];
            return (
              <span
                key={opt.id}
                className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${cls.bg} ${cls.text}`}
              >
                <span className="truncate">{opt.name}</span>
              </span>
            );
          })}
          {selectedOpts.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>

        {popoverOpen && !readOnly && (
          <Popover
            open
            onOpenChange={(next) => {
              setPopoverOpen(next);
              if (!next) setSearchQuery('');
            }}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid={`multi-select-popover-${slug}`}
            ariaLabel={t('databases.multiSelectName', { name: property.name })}
            className="w-[232px] p-1.5 overflow-y-auto"
          >
            <div
              className="mb-1.5 flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
              style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
            >
              <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-text-muted)' }} />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('databases.searchOrCreateTag')}
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--yesson-text)' }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    const exact = options.find(
                      (o) => o.name.toLowerCase() === searchQuery.trim().toLowerCase(),
                    );
                    if (exact) {
                      if (!selectedIds.includes(exact.id)) {
                        onUpdateRow({ properties: { [property.id]: [...selectedIds, exact.id] } });
                      }
                    } else {
                      const created = onAddSelectOption(property.id, searchQuery.trim(), 'purple');
                      if (created) {
                        onUpdateRow({
                          properties: { [property.id]: [...selectedIds, created.id] },
                        });
                      }
                    }
                    setSearchQuery('');
                  }
                }}
              />
            </div>

            <div className="max-h-52 space-y-0.5 overflow-y-auto">
              {filteredOptions.map((opt) => {
                const isSelected = selectedIds.includes(opt.id);
                const cls = OPTION_COLOR_CLASSES[opt.color];
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const next = isSelected
                        ? selectedIds.filter((x) => x !== opt.id)
                        : [...selectedIds, opt.id];
                      onUpdateRow({ properties: { [property.id]: next } });
                    }}
                    className="flex w-full items-center justify-between rounded-[5px] px-1.5 py-1 text-xs yesson-hover cursor-pointer"
                  >
                    <span className={`rounded px-2 py-0.5 font-medium ${cls.bg} ${cls.text}`}>
                      {opt.name}
                    </span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5" style={{ color: 'var(--yesson-accent)' }} />
                    )}
                  </button>
                );
              })}
              {searchQuery.trim() &&
                !options.some((o) => o.name.toLowerCase() === searchQuery.trim().toLowerCase()) && (
                  <button
                    type="button"
                    onClick={() => {
                      const created = onAddSelectOption(property.id, searchQuery.trim(), 'purple');
                      if (created) {
                        onUpdateRow({
                          properties: { [property.id]: [...selectedIds, created.id] },
                        });
                      }
                      setSearchQuery('');
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-accent)' }}
                  >
                    <Plus className="h-3 w-3" />
                    {t('databases.createSearchQuery', { searchQuery: searchQuery.trim() })}
                  </button>
                )}
            </div>
          </Popover>
        )}
      </div>
    );
  }

  // 6. Date (Full Notion DatePickerPopover)
  if (property.type === 'date') {
    const dateObj: DatePropertyValue | null =
      typeof value === 'object' && value !== null && 'start' in value
        ? (value as DatePropertyValue)
        : typeof value === 'string' && value
          ? { start: value }
          : null;
    const displayLabel = formatDateValueForDisplay(dateObj, formatPrefs);

    return (
      <div ref={anchorRef} className="relative w-full">
        <button
          type="button"
          data-testid={`cell-date-${evalRow.row.id}-${property.id}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className={`flex min-h-[20px] w-full items-center text-left text-xs cursor-pointer disabled:cursor-default ${wrapClass}`}
          style={{
            color: displayLabel ? 'var(--yesson-text)' : 'var(--yesson-text-faint)',
          }}
        >
          {displayLabel || (compact ? '' : '—')}
        </button>

        {popoverOpen && !readOnly && (
          <DatePickerPopover
            open
            onOpenChange={setPopoverOpen}
            anchorRef={anchorRef}
            value={dateObj}
            startOfWeek={startOfWeek}
            onChange={(next) => onUpdateRow({ properties: { [property.id]: next } })}
          />
        )}
      </div>
    );
  }

  // 7. Person (Portal Popover — fixed testid!)
  if (property.type === 'person') {
    const ids = Array.isArray(value) ? (value as string[]) : value ? [String(value)] : [];
    const matched = ids
      .map((id) => people.find((p) => p.id === id))
      .filter((p): p is WorkspacePerson => Boolean(p));
    const filteredPeople = searchQuery.trim()
      ? people.filter((p) => p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
      : people;

    return (
      <div ref={anchorRef} className="relative w-full">
        <div
          data-testid={`person-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) {
              setSearchQuery('');
              setPopoverOpen((v) => !v);
            }
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {matched.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text)',
              }}
            >
              <span>{p.avatar}</span>
              <span>{p.name}</span>
            </span>
          ))}
          {matched.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>

        {popoverOpen && !readOnly && (
          <Popover
            open
            onOpenChange={setPopoverOpen}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid={`person-popover-${slug}`}
            ariaLabel={t('databases.assignName', { name: property.name })}
            className="w-[216px] p-1.5 overflow-y-auto"
          >
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('databases.searchPeople')}
              className="mb-1.5 h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
            <div className="space-y-0.5">
              {filteredPeople.map((person) => {
                const active = ids.includes(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? ids.filter((x) => x !== person.id)
                        : [...ids, person.id];
                      onUpdateRow({ properties: { [property.id]: next } });
                    }}
                    className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <span>{person.avatar}</span>
                      <span>{person.name}</span>
                    </span>
                    {active && (
                      <Check className="h-3.5 w-3.5" style={{ color: 'var(--yesson-accent)' }} />
                    )}
                  </button>
                );
              })}
            </div>
          </Popover>
        )}
      </div>
    );
  }

  // 8. Formula 2.0
  if (property.type === 'formula') {
    const display = formatFormulaDisplayValue(value);
    return (
      <div ref={anchorRef} className="w-full">
        <button
          type="button"
          data-testid={`cell-formula-${evalRow.row.id}-${property.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onEditFormula?.(property, anchorRef.current);
          }}
          title={t('databases.clickToEditFormula20')}
          className={`flex min-h-[20px] w-full items-center gap-1 text-left font-mono text-xs hover:underline cursor-pointer ${wrapClass}`}
          style={{ color: 'var(--yesson-color-purple)' }}
        >
          {SIGMA_ICON}
          <span>{display || '—'}</span>
        </button>
      </div>
    );
  }

  // 9. Rollup
  if (property.type === 'rollup') {
    const display = formatFormulaDisplayValue(value);
    return (
      <span className={`text-xs ${wrapClass}`} style={{ color: 'var(--yesson-text-muted)' }}>
        {display || '—'}
      </span>
    );
  }

  // 10. Relation (Portal Popover, searchable, click-to-open linked page + create-new)
  if (property.type === 'relation') {
    const targetColId = String(property.config['target_collection_id'] ?? collection.id);
    const targetCol = allCollections[targetColId];
    const linkedIds = Array.isArray(value) ? (value as string[]) : [];
    const linkedRows =
      targetCol && linkedIds.length > 0
        ? targetCol.rows.filter((r) => linkedIds.includes(r.id))
        : [];
    const unlinkedRows =
      popoverOpen && !readOnly && targetCol
        ? targetCol.rows.filter(
            (r) =>
              !linkedIds.includes(r.id) &&
              (!searchQuery.trim() ||
                (r.title || t('common.untitled'))
                  .toLowerCase()
                  .includes(searchQuery.trim().toLowerCase())),
          )
        : [];

    return (
      <div ref={anchorRef} className="relative w-full">
        <div
          data-testid={`relation-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) {
              setSearchQuery('');
              setPopoverOpen((v) => !v);
            }
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {linkedRows.map((r) => (
            <span
              key={r.id}
              onClick={(e) => {
                if (onOpenRelatedRow && targetCol) {
                  e.stopPropagation();
                  onOpenRelatedRow(targetCol.id, r.id, r.title);
                }
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] underline yesson-hover"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text)',
                textDecorationColor: 'var(--yesson-border-strong)',
              }}
            >
              ↗ {r.title || t('common.untitled')}
            </span>
          ))}
          {linkedRows.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>

        {popoverOpen && Boolean(targetCol) && !readOnly && (
          <Popover
            open
            onOpenChange={(next) => {
              setPopoverOpen(next);
              if (!next) setSearchQuery('');
            }}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid="relation-popover-menu"
            ariaLabel={t('databases.relateName', { name: property.name })}
            className="w-[260px] p-1.5 overflow-y-auto"
          >
            <div
              className="mb-1.5 flex items-center gap-1.5 rounded-[6px] border px-2 py-1"
              style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
            >
              <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-text-muted)' }} />
              <input
                autoFocus
                data-testid="relation-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('databases.searchTitle', { title: targetCol?.title || 'pages' })}
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--yesson-text)' }}
              />
            </div>

            {linkedRows.length > 0 && targetCol && (
              <div
                className="mb-1.5 pb-1.5 border-b"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div
                  className="px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.linkedCount', { count: linkedRows.length })}
                </div>
                {linkedRows.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-1 rounded-[5px] px-1.5 py-1 text-xs yesson-hover"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenRelatedRow) {
                          setPopoverOpen(false);
                          onOpenRelatedRow(targetCol.id, r.id, r.title);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left cursor-pointer"
                    >
                      <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" />
                      <span className="truncate">{r.title || t('common.untitled')}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={t('databases.unlinkTitle', {
                        title: r.title || t('common.untitled'),
                      })}
                      onClick={() => {
                        onUpdateRow({
                          properties: { [property.id]: linkedIds.filter((x) => x !== r.id) },
                        });
                      }}
                      className="rounded p-0.5 yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="max-h-44 space-y-0.5 overflow-y-auto">
              {unlinkedRows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    onUpdateRow({ properties: { [property.id]: [...linkedIds, r.id] } });
                  }}
                  className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left text-xs yesson-hover cursor-pointer"
                >
                  <span className="truncate">{r.title || t('common.untitled')}</span>
                  <Plus className="h-3 w-3 shrink-0 opacity-60" />
                </button>
              ))}
            </div>

            {targetCol && (
              <button
                type="button"
                data-testid="relation-create-new-btn"
                onClick={() => {
                  const created = store.addRow(targetCol.id, {
                    title: searchQuery.trim() || 'Untitled',
                  });
                  if (created) {
                    onUpdateRow({ properties: { [property.id]: [...linkedIds, created.id] } });
                    setSearchQuery('');
                  }
                }}
                className="mt-1.5 flex w-full items-center gap-1.5 border-t px-2 pt-1.5 pb-0.5 text-xs yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-accent)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('databases.newPageInTitle', { title: targetCol.title || t('common.database') })}
              </button>
            )}
          </Popover>
        )}
      </div>
    );
  }

  // 11. Files & Media (Portal Popover w/ real BlobStore upload + thumbnail preview + remove; ZERO window.prompt)
  if (property.type === 'files') {
    const files = Array.isArray(value)
      ? (value as Array<{ id?: string; name?: string; url?: string; mimeType?: string }>)
      : [];

    const handleFileUpload = async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setUploadingFile(true);
      try {
        const uploaded = await Promise.all(
          Array.from(fileList).map((f) => uploadDatabaseBlobFile(f, workspaceId, apiBaseUrl)),
        );
        onUpdateRow({
          properties: {
            [property.id]: [
              ...files,
              ...uploaded.map((u) => ({
                id: u.id,
                name: u.name,
                url: u.url,
                mimeType: u.mimeType,
              })),
            ],
          },
        });
      } finally {
        setUploadingFile(false);
      }
    };

    return (
      <div ref={anchorRef} className="relative w-full">
        <div
          data-testid={`files-trigger-${slug}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) setPopoverOpen((v) => !v);
          }}
          className="flex min-h-[22px] cursor-pointer flex-wrap items-center gap-1"
        >
          {files.map((f, i) => (
            <DatabaseFileChip key={f.id ?? i} file={f} />
          ))}
          {files.length === 0 && !compact && (
            <span className="text-xs" style={{ color: 'var(--yesson-text-faint)' }}>
              —
            </span>
          )}
        </div>

        {popoverOpen && !readOnly && (
          <Popover
            open
            onOpenChange={setPopoverOpen}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid={`files-popover-${slug}`}
            ariaLabel={t('databases.filesAndMedia2')}
            className="w-[300px] p-2.5 overflow-y-auto"
          >
            {files.length > 0 && (
              <div
                className="mb-2 space-y-1 border-b pb-2"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {files.map((f, idx) => (
                  <DatabaseFilePopoverRow
                    key={f.id ?? idx}
                    file={f}
                    onRemove={() => {
                      const next = files.filter((_, i) => i !== idx);
                      onUpdateRow({ properties: { [property.id]: next } });
                    }}
                  />
                ))}
              </div>
            )}

            <div
              className="mb-2 flex items-center gap-1 border-b pb-1.5"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <button
                type="button"
                onClick={() => setFilesTab('upload')}
                className="flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: filesTab === 'upload' ? 'var(--yesson-bg-active)' : undefined,
                  color: filesTab === 'upload' ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                }}
              >
                <Upload className="h-3 w-3" />
                {t('databases.upload')}
              </button>
              <button
                type="button"
                onClick={() => setFilesTab('embed')}
                className="flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: filesTab === 'embed' ? 'var(--yesson-bg-active)' : undefined,
                  color: filesTab === 'embed' ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                }}
              >
                <Link2 className="h-3 w-3" />
                {t('databases.embedLink')}
              </button>
            </div>

            {filesTab === 'upload' ? (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  data-testid="files-upload-input"
                  className="hidden"
                  onChange={(e) => {
                    void handleFileUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  data-testid="files-choose-btn"
                  disabled={uploadingFile}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-[6px] border border-dashed px-3 py-2.5 text-xs font-medium yesson-hover cursor-pointer disabled:opacity-50"
                  style={{
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingFile ? t('databases.uploading') : t('databases.chooseFileS')}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <input
                  data-testid="files-embed-url-input"
                  value={embedUrlDraft}
                  onChange={(e) => setEmbedUrlDraft(e.target.value)}
                  placeholder="https://example.com/file.pdf"
                  className="h-7 flex-1 rounded-[6px] border px-2 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <button
                  type="button"
                  data-testid="files-embed-submit-btn"
                  onClick={() => {
                    const trimmed = embedUrlDraft.trim();
                    if (!trimmed) return;
                    const name = trimmed.split('/').pop() || t('common.link');
                    onUpdateRow({
                      properties: {
                        [property.id]: [...files, { name, url: normalizeUrlHref(trimmed) }],
                      },
                    });
                    setEmbedUrlDraft('');
                  }}
                  className="h-7 rounded-[6px] px-2.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {t('databases.embed')}
                </button>
              </div>
            )}
          </Popover>
        )}
      </div>
    );
  }

  // 12. Read-only system metadata (Unique ID, Created/Edited time & by)
  if (property.type === 'unique_id') {
    const prefix = String(property.config['prefix'] ?? collection.uniqueIdPrefix ?? 'ID');
    return (
      <span
        className="inline-flex rounded px-1.5 py-0.5 font-mono text-[11px]"
        style={{ backgroundColor: 'var(--yesson-bg-subtle)', color: 'var(--yesson-text-muted)' }}
      >
        {prefix}-{String(value ?? evalRow.row.uniqueIdNumber)}
      </span>
    );
  }

  if (property.type === 'created_time' || property.type === 'last_edited_time') {
    const iso = String(value ?? '');
    return (
      <span className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
        {iso ? iso.slice(0, 16).replace('T', ' ') : '—'}
      </span>
    );
  }

  if (property.type === 'created_by' || property.type === 'last_edited_by') {
    const person = people.find((p) => p.id === value);
    return (
      <span className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
        {person ? `${person.avatar} ${person.name}` : String(value ?? '—')}
      </span>
    );
  }

  // 12b. Place (Portal Popover with controlled React state — ZERO document.getElementById!)
  if (property.type === 'place') {
    const placeObj =
      value && typeof value === 'object'
        ? (value as {
            name?: string;
            address?: string | null;
            latitude?: number | null;
            longitude?: number | null;
          })
        : typeof value === 'string' && value.trim()
          ? { name: value.trim() }
          : null;

    const placeName = placeObj?.name ?? '';
    const hasCoords =
      typeof placeObj?.latitude === 'number' && typeof placeObj?.longitude === 'number';

    const openPlacePopover = () => {
      if (readOnly) return;
      setPlaceNameDraft(placeObj?.name ?? '');
      setPlaceAddrDraft(placeObj?.address ?? '');
      setPlaceLatDraft(
        placeObj?.latitude !== undefined && placeObj?.latitude !== null
          ? String(placeObj.latitude)
          : '',
      );
      setPlaceLngDraft(
        placeObj?.longitude !== undefined && placeObj?.longitude !== null
          ? String(placeObj.longitude)
          : '',
      );
      setPopoverOpen((v) => !v);
    };

    const savePlace = () => {
      const trimmedName = placeNameDraft.trim();
      if (!trimmedName) {
        onUpdateRow({ properties: { [property.id]: null } });
        return;
      }
      const lat = placeLatDraft.trim() !== '' ? Number(placeLatDraft) : null;
      const lng = placeLngDraft.trim() !== '' ? Number(placeLngDraft) : null;
      onUpdateRow({
        properties: {
          [property.id]: {
            name: trimmedName,
            ...(placeAddrDraft.trim() ? { address: placeAddrDraft.trim() } : {}),
            ...(lat !== null && Number.isFinite(lat) && lat >= -90 && lat <= 90
              ? { latitude: lat }
              : {}),
            ...(lng !== null && Number.isFinite(lng) && lng >= -180 && lng <= 180
              ? { longitude: lng }
              : {}),
          },
        },
      });
    };

    return (
      <div ref={anchorRef} className="relative w-full">
        <button
          type="button"
          disabled={readOnly}
          data-testid={`cell-place-${evalRow.row.id}-${property.id}`}
          onClick={(e) => {
            e.stopPropagation();
            openPlacePopover();
          }}
          className="flex min-h-[20px] w-full items-center gap-1 text-left text-xs cursor-pointer disabled:cursor-default"
          style={{ color: placeName ? 'var(--yesson-text)' : 'var(--yesson-text-faint)' }}
        >
          {placeName && MAP_PIN_ICON}
          <span className="truncate">{placeName || (compact ? '' : '—')}</span>
          {hasCoords && !compact && (
            <span
              className="ml-auto shrink-0 text-[10px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {placeObj!.latitude!.toFixed(2)}, {placeObj!.longitude!.toFixed(2)}
            </span>
          )}
        </button>

        {popoverOpen && !readOnly && (
          <Popover
            open
            onOpenChange={setPopoverOpen}
            anchorRef={anchorRef}
            side="bottom"
            align="start"
            data-testid={`place-popover-${evalRow.row.id}-${property.id}`}
            ariaLabel={t('databases.locationAndPlace')}
            className="w-[264px] space-y-2 p-2.5"
          >
            <div
              className="text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.locationPlace')}
            </div>
            <input
              type="text"
              placeholder={t('databases.placeNameEGSanFrancisco')}
              value={placeNameDraft}
              onChange={(e) => setPlaceNameDraft(e.target.value)}
              data-testid="place-name-input"
              className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
            <input
              type="text"
              placeholder={t('databases.addressOptional')}
              value={placeAddrDraft}
              onChange={(e) => setPlaceAddrDraft(e.target.value)}
              data-testid="place-address-input"
              className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                step="any"
                placeholder={t('databases.latitude')}
                value={placeLatDraft}
                onChange={(e) => setPlaceLatDraft(e.target.value)}
                data-testid="place-lat-input"
                className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
              <input
                type="number"
                step="any"
                placeholder={t('databases.longitude')}
                value={placeLngDraft}
                onChange={(e) => setPlaceLngDraft(e.target.value)}
                data-testid="place-lng-input"
                className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  onUpdateRow({ properties: { [property.id]: null } });
                  setPopoverOpen(false);
                }}
                className="text-[11px] yesson-hover rounded px-1.5 py-0.5 cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('share.clear')}
              </button>
              <button
                type="button"
                data-testid="place-save-btn"
                onClick={() => {
                  savePlace();
                  setPopoverOpen(false);
                }}
                className="rounded-[6px] px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('common.save')}
              </button>
            </div>
          </Popover>
        )}
      </div>
    );
  }

  // 12c. Button property (Styled Confirmation Dialog — ZERO window.confirm!)
  if (property.type === 'button') {
    const parsedCfg = ButtonPropertyConfigSchema.safeParse(property.config ?? {});
    const btnLabel = parsedCfg.success ? parsedCfg.data.label : property.name || t('databases.run');
    const btnIcon = parsedCfg.success ? (parsedCfg.data.icon ?? '⚡') : '⚡';
    const actions = parsedCfg.success ? parsedCfg.data.actions : [];

    const executeRun = async () => {
      const res = await store.runButtonProperty(collection.id, evalRow.row.id, property.id);
      setButtonFlash(res.status === 'succeeded' ? t('editor.done') : t('databases.error'));
      setTimeout(() => setButtonFlash(null), 1200);
      if (res.status === 'succeeded' && res.openPageId) {
        const targetPageId = res.openPageId;
        const matchedCol =
          (res.openPageCollectionId
            ? (store.collections[res.openPageCollectionId] ??
              allCollections[res.openPageCollectionId])
            : undefined) ??
          Object.values(store.collections).find((c) => c.rows.some((r) => r.id === targetPageId)) ??
          Object.values(allCollections).find((c) => c.rows.some((r) => r.id === targetPageId));
        const matchedRow = matchedCol?.rows.find((r) => r.id === targetPageId);
        const resolvedColId = res.openPageCollectionId ?? matchedCol?.id ?? null;
        const resolvedTitle = res.openPageTitle || matchedRow?.title || t('common.untitled');
        const openEvent = new CustomEvent('yesson:open-page', {
          cancelable: true,
          detail: {
            pageId: targetPageId,
            collectionId: resolvedColId,
            title: resolvedTitle,
            peek: res.openPagePeek ?? 'side',
          },
        });
        window.dispatchEvent(openEvent);
        if (!openEvent.defaultPrevented && resolvedColId && onOpenRelatedRow) {
          onOpenRelatedRow(resolvedColId, targetPageId, resolvedTitle);
        }
      }
    };

    const handleClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      const confirmStep = actions.find((a) => a.type === 'show_confirmation');
      if (confirmStep && confirmStep.type === 'show_confirmation') {
        setButtonConfirm({
          title: confirmStep.title || t('databases.confirmAction'),
          message: confirmStep.message ?? '',
        });
        return;
      }
      void executeRun();
    };

    return (
      <>
        <button
          type="button"
          data-testid={`button-prop-${evalRow.row.id}-${property.id}`}
          onClick={handleClick}
          className="inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-xs font-medium shadow-2xs transition yesson-hover cursor-pointer active:scale-[0.98]"
          style={{
            borderColor: 'var(--yesson-border-strong)',
            backgroundColor: 'var(--yesson-bg)',
            color: 'var(--yesson-text)',
          }}
        >
          {btnIcon ? <span>{btnIcon}</span> : ZAP_ICON}
          <span>{buttonFlash ?? btnLabel}</span>
        </button>

        {buttonConfirm !== null && (
          <Dialog
            open
            onOpenChange={(next) => {
              if (!next) setButtonConfirm(null);
            }}
            title={buttonConfirm.title}
            data-testid="button-prop-confirm-dialog"
            className="max-w-sm p-4"
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--yesson-text)' }}>
              {buttonConfirm.title}
            </h3>
            {buttonConfirm.message && (
              <p className="mt-1.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {buttonConfirm.message}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-testid="button-prop-confirm-cancel"
                onClick={() => setButtonConfirm(null)}
                className="rounded-[6px] border px-3 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text)' }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                data-testid="button-prop-confirm-ok"
                onClick={() => {
                  setButtonConfirm(null);
                  void executeRun();
                }}
                className="rounded-[6px] px-3 py-1.5 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('databases.confirm')}
              </button>
            </div>
          </Dialog>
        )}
      </>
    );
  }

  // 13. Text / URL / Email / Phone (with clickable links on URL/Email/Phone + hover Edit & Copy)
  const strVal = value === null || value === undefined ? '' : String(value);

  if (editing && !readOnly) {
    return (
      <input
        autoFocus
        aria-label={property.name}
        data-testid={`cell-input-${evalRow.row.id}-${property.id}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          onUpdateRow({ properties: { [property.id]: draft } });
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            onUpdateRow({ properties: { [property.id]: draft } });
            setEditing(false);
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
        className="w-full rounded px-1 py-0.5 text-xs ring-1 ring-[#2383e2] focus:outline-none"
        style={{ backgroundColor: 'var(--yesson-bg)', color: 'var(--yesson-text)' }}
      />
    );
  }

  const isLinkProp =
    property.type === 'url' || property.type === 'email' || property.type === 'phone';
  const href =
    property.type === 'url'
      ? normalizeUrlHref(strVal)
      : property.type === 'email'
        ? `mailto:${strVal}`
        : property.type === 'phone'
          ? `tel:${strVal}`
          : '';

  if (isLinkProp && strVal) {
    return (
      <div className="group/link flex min-h-[20px] w-full items-center gap-1 text-xs">
        {property.type === 'url' && (
          <ExternalLink className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-accent)' }} />
        )}
        {property.type === 'email' && (
          <Mail className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-text-muted)' }} />
        )}
        {property.type === 'phone' && (
          <Phone className="h-3 w-3 shrink-0" style={{ color: 'var(--yesson-text-muted)' }} />
        )}
        <a
          href={href}
          target={property.type === 'url' ? '_blank' : undefined}
          rel={property.type === 'url' ? 'noopener noreferrer' : undefined}
          onClick={(e) => e.stopPropagation()}
          data-testid={`cell-link-${evalRow.row.id}-${property.id}`}
          className={`flex-1 underline hover:opacity-80 ${wrapClass}`}
          style={{
            color: 'var(--yesson-text)',
            textDecorationColor: 'var(--yesson-border-strong)',
          }}
        >
          {strVal}
        </a>
        {!compact && (
          <div className="hidden shrink-0 items-center gap-0.5 group-hover/link:flex">
            <button
              type="button"
              aria-label={t('common.copy')}
              onClick={(e) => {
                e.stopPropagation();
                void navigator.clipboard?.writeText(strVal);
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 1200);
              }}
              className="rounded p-0.5 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {copiedLink ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            </button>
            {!readOnly && (
              <button
                type="button"
                aria-label={t('databases.edit')}
                onClick={(e) => {
                  e.stopPropagation();
                  setDraft(strVal);
                  setEditing(true);
                }}
                className="rounded p-0.5 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Pencil className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={() => {
        if (!readOnly) {
          setDraft(strVal);
          setEditing(true);
        }
      }}
      className={`flex min-h-[20px] w-full cursor-text items-center gap-1 text-xs ${wrapClass}`}
      style={{ color: strVal ? 'var(--yesson-text)' : 'var(--yesson-text-faint)' }}
    >
      <span>{strVal || (compact ? '' : '—')}</span>
    </div>
  );
}
