import type {
  PropertyOptionColor,
  RecurrenceFrequency,
  TemplateRecurrence,
} from '@yesson/contracts';
import {
  createYessonSchema,
  type JSONContent,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  Y,
} from '@yesson/editor';
import { Checkbox, Dialog, Popover, Select, Switch } from '@yesson/ui';
import { FileText, Repeat, X } from 'lucide-react';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { getWeekStartIndex, getWeekdayHeaders } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../../types/inbox';
import { PropertyEditor } from './PropertyEditor';
import type {
  ClientCollection,
  ClientDatabaseRow,
  ClientDatabaseTemplate,
  EvaluatedRow,
} from './types';

// Lazy import breaks circular module dependency (PageEditor -> DatabaseBlockPortals -> DatabaseViewContainer -> TemplateEditorModal)
const LazyPageEditor = lazy(() =>
  import('../../components/PageEditor').then((m) => ({ default: m.PageEditor })),
);

const TEMPLATE_ICONS = ['📋', '🐛', '🚀', '📝', '✨', '📌', '🔥', '🧪'] as const;

const READONLY_PROP_TYPES = new Set([
  'formula',
  'rollup',
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
  'unique_id',
]);

export interface TemplateEditorModalProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  people: readonly WorkspacePerson[];
  template: ClientDatabaseTemplate | null;
  isDefaultForCollection: boolean;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onSave: (payload: {
    name: string;
    icon: string | null;
    defaultProperties: Record<string, unknown>;
    bodyBlocks: JSONContent[];
    setAsCollectionDefault: boolean;
    recurrence: TemplateRecurrence | null;
  }) => void;
  onClose: () => void;
}

export function TemplateEditorModal({
  collection,
  allCollections,
  people,
  template,
  isDefaultForCollection,
  onAddSelectOption,
  onSave,
  onClose,
}: TemplateEditorModalProps) {
  const { locale, startOfWeek, t } = useI18n();
  const [name, setName] = useState(template?.name ?? '');
  const [icon, setIcon] = useState<string>(template?.icon ?? '📋');
  const [defaultProperties, setDefaultProperties] = useState<Record<string, unknown>>(() => ({
    ...(template?.defaultProperties ?? {}),
  }));
  const [setAsCollectionDefault, setSetAsCollectionDefault] = useState(isDefaultForCollection);
  const [repeatEnabled, setRepeatEnabled] = useState<boolean>(
    Boolean(template?.recurrence?.enabled),
  );
  const [repeatFreq, setRepeatFreq] = useState<RecurrenceFrequency>(
    template?.recurrence?.frequency ?? 'daily',
  );
  const [repeatInterval, setRepeatInterval] = useState<number>(template?.recurrence?.interval ?? 1);
  const [repeatTime, setRepeatTime] = useState<string>(
    template?.recurrence?.time_of_day ?? '09:00',
  );
  const [repeatTimezone, setRepeatTimezone] = useState<string>(
    template?.recurrence?.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  );
  const [repeatDaysOfWeek, setRepeatDaysOfWeek] = useState<number[]>(
    template?.recurrence?.days_of_week ?? [1],
  );
  const [repeatDayOfMonth, setRepeatDayOfMonth] = useState<number>(
    template?.recurrence?.day_of_month ?? 1,
  );
  const [repeatPopoverOpen, setRepeatPopoverOpen] = useState(false);
  const repeatBtnRef = useRef<HTMLButtonElement | null>(null);

  // Isolated in-memory Y.Doc backing the real embedded PageEditor
  const templateYDoc = useMemo(() => {
    const doc = new Y.Doc();
    const blocks =
      template?.bodyBlocks && template.bodyBlocks.length > 0
        ? template.bodyBlocks
        : [{ type: 'paragraph' }];
    populateYDocFromJson(
      doc,
      createYessonSchema(),
      { type: 'doc', content: blocks },
      'prosemirror',
    );
    return doc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template?.id]);

  const editableProps = collection.properties.filter(
    (p) => !p.isPrimary && !READONLY_PROP_TYPES.has(p.type),
  );

  const syntheticRow: ClientDatabaseRow = {
    id: template?.id ?? 'template-draft',
    collectionId: collection.id,
    title: name || 'Untitled Template',
    icon,
    cover: null,
    coverPosition: 50,
    contentSnippet: '',
    properties: defaultProperties,
    uniqueIdNumber: 0,
    createdBy: 'person-alex',
    updatedBy: 'person-alex',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const syntheticEvalRow: EvaluatedRow = { row: syntheticRow, computed: {} };

  const handleSave = () => {
    const pmDoc = readProseMirrorDocFromYDoc(templateYDoc, createYessonSchema(), 'prosemirror');
    const json = pmDoc.toJSON() as JSONContent;
    const rawContent = Array.isArray(json.content) ? json.content : [];
    // Filter completely empty single-paragraph placeholder if user left body blank
    const bodyBlocks =
      rawContent.length === 1 &&
      rawContent[0]?.type === 'paragraph' &&
      (!rawContent[0].content || rawContent[0].content.length === 0)
        ? []
        : rawContent;

    const recurrence: TemplateRecurrence | null = repeatEnabled
      ? {
          enabled: true,
          frequency: repeatFreq,
          interval: Math.max(1, repeatInterval),
          time_of_day: repeatTime || '09:00',
          timezone: repeatTimezone || 'UTC',
          ...(repeatFreq === 'weekly' ? { days_of_week: repeatDaysOfWeek } : {}),
          ...(repeatFreq === 'monthly' || repeatFreq === 'yearly'
            ? { day_of_month: repeatDayOfMonth }
            : {}),
        }
      : null;

    onSave({
      name: name.trim() || 'Untitled Template',
      icon,
      defaultProperties,
      bodyBlocks,
      setAsCollectionDefault,
      recurrence,
    });
    onClose();
  };

  const weekdayOptions = getWeekdayHeaders(locale, startOfWeek, 'short').map((label, i) => ({
    label,
    dayIndex: (i + getWeekStartIndex(startOfWeek)) % 7,
  }));

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('databases.editingTemplateInTitle', { title: collection.title })}
      data-testid="template-editor-modal"
      className="flex h-[86vh] w-[92vw] max-w-4xl flex-col overflow-hidden"
    >
      {/* Notion-style Blue "You're editing a template in <DB>" Banner */}
      <div
        data-testid="template-editing-banner"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs"
        style={{
          backgroundColor: 'var(--yesson-accent-subtle)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-accent)',
        }}
      >
        <div className="flex items-center gap-2 font-medium">
          <FileText className="h-4 w-4 shrink-0" />
          <span>
            {t('databases.youreEditingATemplateInTitle', {
              title: collection.title || t('databases.untitledDatabase'),
            })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Repeat Schedule Popover Trigger */}
          <button
            ref={repeatBtnRef}
            type="button"
            data-testid="template-repeat-open-btn"
            onClick={() => setRepeatPopoverOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{
              borderColor: 'rgba(35, 131, 226, 0.35)',
              backgroundColor: 'var(--yesson-bg)',
              color: repeatEnabled ? 'var(--yesson-accent)' : 'var(--yesson-text)',
            }}
          >
            <Repeat className="h-3.5 w-3.5" />
            <span>
              {repeatEnabled
                ? t('databases.repeatRepeatFreq', { repeatFreq })
                : t('databases.repeatOff')}
            </span>
          </button>

          <Popover
            open={repeatPopoverOpen}
            onOpenChange={setRepeatPopoverOpen}
            anchorRef={repeatBtnRef}
            side="bottom"
            align="end"
            data-testid="template-repeat-popover"
            className="w-[290px] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{t('databases.repeatAutomatically')}</span>
              <Switch
                data-testid="template-repeat-toggle"
                ariaLabel={t('databases.enableRecurringTemplate')}
                checked={repeatEnabled}
                onCheckedChange={setRepeatEnabled}
              />
            </div>

            {repeatEnabled && (
              <div
                className="space-y-2 pt-1 border-t"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('databases.frequency')}
                  </span>
                  <Select
                    data-testid="template-repeat-frequency"
                    ariaLabel={t('databases.repeatFrequency')}
                    value={repeatFreq}
                    onValueChange={(val) => setRepeatFreq(val as RecurrenceFrequency)}
                    options={[
                      { value: 'daily', label: t('databases.daily') },
                      { value: 'weekly', label: t('hosting.weekly') },
                      { value: 'monthly', label: t('databases.monthly') },
                      { value: 'yearly', label: t('databases.yearly') },
                    ]}
                    className="h-7"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>{t('databases.every')}</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    data-testid="template-repeat-interval"
                    value={repeatInterval}
                    onChange={(e) => setRepeatInterval(Math.max(1, Number(e.target.value) || 1))}
                    className="h-7 w-20 rounded-[6px] border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-border-strong)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>

                {repeatFreq === 'weekly' && (
                  <div className="flex flex-wrap gap-1">
                    {weekdayOptions.map(({ label, dayIndex }) => {
                      const active = repeatDaysOfWeek.includes(dayIndex);
                      return (
                        <button
                          key={dayIndex}
                          type="button"
                          onClick={() =>
                            setRepeatDaysOfWeek((prev) =>
                              active
                                ? prev.length > 1
                                  ? prev.filter((d) => d !== dayIndex)
                                  : prev
                                : [...prev, dayIndex].sort(),
                            )
                          }
                          className="rounded px-1.5 py-0.5 text-[11px] font-medium cursor-pointer"
                          style={{
                            backgroundColor: active
                              ? 'var(--yesson-accent-bg)'
                              : 'var(--yesson-bg-subtle)',
                            color: active ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {(repeatFreq === 'monthly' || repeatFreq === 'yearly') && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('databases.dayOfMonth')}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={repeatDayOfMonth}
                      onChange={(e) =>
                        setRepeatDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value) || 1)))
                      }
                      className="h-7 w-20 rounded-[6px] border px-2 text-xs"
                      style={{
                        backgroundColor: 'var(--yesson-bg)',
                        borderColor: 'var(--yesson-border-strong)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>{t('databases.atTime')}</span>
                  <input
                    type="time"
                    data-testid="template-repeat-time"
                    value={repeatTime}
                    onChange={(e) => setRepeatTime(e.target.value)}
                    className="h-7 rounded-[6px] border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-border-strong)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('databases.timezone')}
                  </span>
                  <Select
                    data-testid="template-repeat-timezone"
                    ariaLabel={t('databases.repeatTimezone')}
                    value={repeatTimezone}
                    onValueChange={setRepeatTimezone}
                    options={[
                      { value: repeatTimezone, label: repeatTimezone },
                      ...(repeatTimezone !== 'UTC' ? [{ value: 'UTC', label: 'UTC' }] : []),
                      ...(repeatTimezone !== 'America/New_York'
                        ? [{ value: 'America/New_York', label: 'America/New_York' }]
                        : []),
                      ...(repeatTimezone !== 'Europe/London'
                        ? [{ value: 'Europe/London', label: 'Europe/London' }]
                        : []),
                      ...(repeatTimezone !== 'Asia/Ho_Chi_Minh'
                        ? [{ value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh' }]
                        : []),
                      ...(repeatTimezone !== 'Asia/Tokyo'
                        ? [{ value: 'Asia/Tokyo', label: 'Asia/Tokyo' }]
                        : []),
                    ]}
                    className="h-7 max-w-[160px]"
                  />
                </div>
              </div>
            )}
          </Popover>

          <Checkbox
            data-testid="template-set-default-checkbox"
            checked={setAsCollectionDefault}
            onCheckedChange={setSetAsCollectionDefault}
            label={<span className="text-xs">{t('common.default')}</span>}
          />

          <button
            type="button"
            data-testid="template-save-btn"
            onClick={handleSave}
            className="rounded-[6px] px-3 py-1 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--yesson-accent-bg)',
              color: 'var(--yesson-accent-fg)',
            }}
          >
            {t('databases.saveTemplate')}
          </button>

          <button
            type="button"
            aria-label={t('databases.closeTemplateEditor')}
            onClick={onClose}
            className="rounded p-1 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Notion-Style Template Page Surface */}
      <div
        className="flex-1 overflow-y-auto px-8 py-6"
        style={{ backgroundColor: 'var(--yesson-bg)', color: 'var(--yesson-text)' }}
      >
        <div className="mx-auto max-w-2xl space-y-5">
          {/* Icon Picker + Template Name + Dynamic @Today / @Now */}
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              {TEMPLATE_ICONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setIcon(emoji)}
                  className="rounded-[5px] p-1 text-base yesson-hover cursor-pointer"
                  style={{
                    backgroundColor: icon === emoji ? 'var(--yesson-accent-subtle)' : undefined,
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <input
              autoFocus
              data-testid="template-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('databases.templateNameEGDailyStandup')}
              className="w-full bg-transparent text-3xl font-bold tracking-tight focus:outline-none"
              style={{ color: 'var(--yesson-text)' }}
            />
            <div
              className="flex items-center gap-1.5 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <span>{t('databases.dynamicMention')}</span>
              <button
                type="button"
                data-testid="template-insert-today"
                onClick={() => setName((prev) => `${prev ? `${prev} ` : ''}@Today`)}
                className="rounded border px-1.5 py-0.5 font-mono text-[10px] yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                @Today
              </button>
              <button
                type="button"
                data-testid="template-insert-now"
                onClick={() => setName((prev) => `${prev ? `${prev} ` : ''}@Now`)}
                className="rounded border px-1.5 py-0.5 font-mono text-[10px] yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                @Now
              </button>
            </div>
          </div>

          {/* Prefilled Properties Stack */}
          <div className="space-y-1 border-y py-3" style={{ borderColor: 'var(--yesson-border)' }}>
            {editableProps.map((prop) => (
              <div
                key={prop.id}
                data-testid={`template-prop-row-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
                className="flex items-center gap-3 rounded-[5px] px-1 py-1 text-xs"
              >
                <span
                  className="w-36 shrink-0 truncate"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {prop.name}
                </span>
                <div className="min-w-0 flex-1">
                  <PropertyEditor
                    collection={collection}
                    allCollections={allCollections}
                    evalRow={syntheticEvalRow}
                    property={prop}
                    people={people}
                    onUpdateRow={(patch) => {
                      if (patch.properties) {
                        setDefaultProperties((prev) => ({ ...prev, ...patch.properties }));
                      }
                    }}
                    onAddSelectOption={onAddSelectOption}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Real Full PageEditor for Template Body */}
          <div data-testid="template-body-editor" className="min-h-[280px]">
            <Suspense
              fallback={
                <div className="py-6 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('databases.loadingBlockEditor')}
                </div>
              }
            >
              <LazyPageEditor
                pageId={`template-${template?.id ?? 'new'}`}
                pageTitle={name || t('databases.template')}
                ydoc={templateYDoc}
                people={people}
                editorTestId="yesson-template-editor"
                hideChrome={true}
              />
            </Suspense>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
