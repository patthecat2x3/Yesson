import {
  type FormQuestion,
  PROPERTY_TYPES,
  type PropertyType,
  READ_ONLY_PROPERTY_TYPES,
  createUuidV7,
} from '@yesson/contracts';
import { Checkbox, Popover, RadioGroup, Select, Switch, Tooltip } from '@yesson/ui';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  GripVertical,
  Image as ImageIcon,
  Lock,
  Plus,
  Send,
  Share2,
  Smile,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { uploadDatabaseBlobFile } from '../blob-upload';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  DEFAULT_FORM_VIEW_SETTINGS,
  type FormQuestionDisplay,
  type FormViewSettings,
  getSelectOptions,
  PROPERTY_TYPE_LABELS,
} from '../types';
import { useI18n } from '../../../lib/i18n/I18nProvider';

export interface FormViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  workspaceId?: string;
  apiBaseUrl?: string;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onAddProperty: (name: string, type: PropertyType) => ClientPropertyDef | null;
  onSubmitFormRow: (payload: { title: string; properties: Record<string, unknown> }) => void;
  onOpenFormUrl?: (shareSlug: string) => void;
}

export interface PersistedSharedForm {
  collectionId: string;
  viewId: string;
  shareSlug: string;
  form: FormViewSettings;
  properties: ClientPropertyDef[];
}

export const SHARED_FORMS_STORAGE_KEY = 'yesson.sharedForms.v1';

export function persistSharedFormToStorage(entry: PersistedSharedForm): void {
  try {
    const raw = window.localStorage.getItem(SHARED_FORMS_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, PersistedSharedForm>) : {};
    map[entry.shareSlug] = entry;
    map[entry.viewId] = entry;
    window.localStorage.setItem(SHARED_FORMS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSharedFormFromStorage(slugOrId: string): PersistedSharedForm | null {
  try {
    const raw = window.localStorage.getItem(SHARED_FORMS_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, PersistedSharedForm>;
    return map[slugOrId] ?? null;
  } catch {
    return null;
  }
}

function isEmptyAnswer(propType: PropertyType, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (propType === 'checkbox') return value !== true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') {
    if ('start' in value) {
      return !String((value as { start?: unknown }).start ?? '').trim();
    }
    if ('name' in value) {
      return !String((value as { name?: unknown }).name ?? '').trim();
    }
  }
  return false;
}

export interface FormSubmissionRunnerProps {
  form: FormViewSettings;
  properties: readonly ClientPropertyDef[];
  workspaceId?: string;
  apiBaseUrl?: string;
  onSubmit: (payload: { title: string; properties: Record<string, unknown> }) => void;
  standalone?: boolean;
}

export function FormSubmissionRunner({
  form,
  properties,
  workspaceId = '',
  apiBaseUrl = '',
  onSubmit,
  standalone = false,
}: FormSubmissionRunnerProps) {
  const { t } = useI18n();
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  const propById = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);

  const orderedQuestions = useMemo(
    () =>
      [...form.questions]
        .filter((q) => !q.hidden && propById.has(q.property_id))
        .sort((a, b) => a.order - b.order),
    [form.questions, propById],
  );

  const setAnswer = (propId: string, val: unknown) => {
    setAnswers((prev) => ({ ...prev, [propId]: val }));
    setErrors((prev) => {
      if (!prev[propId]) return prev;
      const next = { ...prev };
      delete next[propId];
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.acceptResponses) return;

    const nextErrors: Record<string, string> = {};
    const rowProps: Record<string, unknown> = {};
    let resolvedTitle = '';

    for (const q of orderedQuestions) {
      const prop = propById.get(q.property_id);
      if (!prop) continue;
      const val = answers[prop.id];
      if (q.required && isEmptyAnswer(prop.type, val)) {
        nextErrors[prop.id] = t('databases.labelIsRequired', { label: q.label });
        continue;
      }
      if (val === undefined || val === '') continue;

      if (prop.type === 'title') {
        resolvedTitle = String(val).trim();
      } else if (prop.type === 'number') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          nextErrors[prop.id] = t('databases.labelMustBeAValidNumber', { label: q.label });
          continue;
        }
        rowProps[prop.id] = num;
      } else if (prop.type === 'date') {
        rowProps[prop.id] = typeof val === 'string' ? { start: val } : val;
      } else {
        rowProps[prop.id] = val;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    if (!resolvedTitle) {
      resolvedTitle = `${form.title || 'Form'} response`;
    }

    onSubmit({ title: resolvedTitle, properties: rowProps });
    setSubmitted(true);
    setAnswers({});
    setErrors({});
  };

  if (!form.acceptResponses) {
    return (
      <div
        data-testid="form-closed-banner"
        className="mx-auto max-w-xl rounded-xl border p-8 text-center"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-elevated)',
          color: 'var(--yesson-text)',
        }}
      >
        <Lock className="mx-auto mb-2 h-6 w-6 opacity-55" />
        <h2 className="text-lg font-semibold">{form.title}</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('databases.thisFormIsCurrentlyClosedAnd')}
        </p>
      </div>
    );
  }

  if (submitted) {
    return (
      <div
        data-testid="form-confirmation-view"
        className="mx-auto max-w-xl rounded-xl border p-8 text-center"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-elevated)',
          color: 'var(--yesson-text)',
        }}
      >
        <CheckCircle2
          className="mx-auto mb-3 h-10 w-10"
          style={{ color: 'var(--yesson-status-ok-fg)' }}
        />
        <h2 className="text-lg font-semibold">{t('databases.responseSubmitted')}</h2>
        <p
          data-testid="form-confirmation-message"
          className="mt-2 text-sm"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {form.confirmationMessage || t('databases.thanksYourResponseHasBeenRecorded')}
        </p>
        <button
          type="button"
          data-testid="form-submit-another"
          onClick={() => setSubmitted(false)}
          className="mt-5 rounded-lg border px-4 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text)' }}
        >
          {t('databases.submitAnotherResponse')}
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      data-testid={standalone ? 'standalone-form-runner' : 'form-preview-runner'}
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
      className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-xl border p-6 shadow-xs"
    >
      {form.cover && (
        <div className="-mx-6 -mt-6 mb-1 h-28 rounded-t-xl" style={{ background: form.cover }} />
      )}
      <div className="border-b pb-4" style={{ borderColor: 'var(--yesson-border)' }}>
        <div className="mb-1 flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {form.isPublic ? (
              <>
                <Globe className="h-3 w-3" style={{ color: 'var(--yesson-status-ok-fg)' }} />
                {t('databases.publicForm')}
              </>
            ) : (
              <>
                <Lock className="h-3 w-3" style={{ color: 'var(--yesson-status-warn-fg)' }} />
                {t('databases.internalForm')}
              </>
            )}
          </span>
        </div>
        <h1
          data-testid="form-runner-title"
          className="flex items-center gap-2 text-xl font-bold"
          style={{ color: 'var(--yesson-text)' }}
        >
          {form.icon && <span>{form.icon}</span>}
          <span>{form.title || t('databases.untitledForm')}</span>
        </h1>
        {form.description && (
          <p className="mt-1 text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
            {form.description}
          </p>
        )}
      </div>

      {orderedQuestions.map((q) => {
        const prop = propById.get(q.property_id)!;
        const val = answers[prop.id];
        const err = errors[prop.id];
        const options =
          prop.type === 'select' || prop.type === 'multi_select' || prop.type === 'status'
            ? getSelectOptions(prop)
            : [];

        return (
          <div key={q.id} data-testid={`form-field-${prop.id}`} className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" style={{ color: 'var(--yesson-text)' }}>
              <span>{q.label}</span>
              {q.required && (
                <span className="ml-1" style={{ color: 'var(--yesson-danger)' }}>
                  *
                </span>
              )}
            </label>
            {q.help_text && (
              <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {q.help_text}
              </p>
            )}

            {prop.type === 'select' || prop.type === 'status' ? (
              form.questionDisplay?.[q.id] === 'radio' ? (
                <RadioGroup
                  ariaLabel={q.label}
                  value={typeof val === 'string' ? val : ''}
                  onValueChange={(nextVal) => setAnswer(prop.id, nextVal)}
                  options={options.map((opt) => ({
                    value: opt.id,
                    label: opt.name,
                  }))}
                />
              ) : (
                <Select
                  aria-label={q.label}
                  data-testid={`form-input-${prop.id}`}
                  value={typeof val === 'string' ? val : ''}
                  onValueChange={(nextVal) => setAnswer(prop.id, nextVal || null)}
                  placeholder={t('databases.selectAnOption')}
                  options={options.map((opt) => ({ value: opt.id, label: opt.name }))}
                  className="h-9 w-full text-sm"
                />
              )
            ) : prop.type === 'multi_select' ? (
              <div className="flex flex-wrap gap-2">
                {options.map((opt) => {
                  const selected = Array.isArray(val) && val.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`form-multiselect-${prop.id}-${opt.id}`}
                      onClick={() => {
                        const prevArr = Array.isArray(val) ? (val as string[]) : [];
                        const nextArr = selected
                          ? prevArr.filter((id) => id !== opt.id)
                          : [...prevArr, opt.id];
                        setAnswer(prop.id, nextArr);
                      }}
                      className="rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
                      style={
                        selected
                          ? {
                              borderColor: 'var(--yesson-accent)',
                              backgroundColor: 'var(--yesson-accent-subtle)',
                              color: 'var(--yesson-accent)',
                            }
                          : {
                              borderColor: 'var(--yesson-border)',
                              backgroundColor: 'var(--yesson-bg)',
                              color: 'var(--yesson-text-muted)',
                            }
                      }
                    >
                      {opt.name}
                    </button>
                  );
                })}
              </div>
            ) : prop.type === 'checkbox' ? (
              <Checkbox
                data-testid={`form-input-${prop.id}`}
                checked={Boolean(val)}
                onCheckedChange={(checked) => setAnswer(prop.id, checked)}
                label={t('hosting.yes')}
              />
            ) : prop.type === 'date' ? (
              <input
                type="date"
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                className="yesson-input-shell rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            ) : prop.type === 'number' ? (
              <input
                type="number"
                step="any"
                data-testid={`form-input-${prop.id}`}
                value={val === undefined || val === null ? '' : String(val)}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                placeholder={t('databases.enterANumber')}
                className="yesson-input-shell rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            ) : prop.type === 'files' ? (
              <div className="flex flex-col gap-2">
                <label
                  className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs yesson-hover"
                  style={{
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t('comments.attachFile')}</span>
                  <input
                    type="file"
                    data-testid={`form-file-input-${prop.id}`}
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const uploaded = await uploadDatabaseBlobFile(file, workspaceId, apiBaseUrl);
                      const prevFiles = Array.isArray(val) ? val : [];
                      setAnswer(prop.id, [
                        ...prevFiles,
                        {
                          id: uploaded.id,
                          name: uploaded.name,
                          type: 'file',
                          url: uploaded.url,
                          mime_type: uploaded.mimeType,
                          size: uploaded.byteSize,
                        },
                      ]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {Array.isArray(val) && val.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {(val as Array<{ name: string; url?: string }>).map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="rounded px-2 py-0.5"
                        style={{
                          backgroundColor: 'var(--yesson-bg-subtle)',
                          color: 'var(--yesson-text)',
                        }}
                      >
                        📎 {f.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : prop.type === 'place' ? (
              <input
                type="text"
                data-testid={`form-input-${prop.id}`}
                value={
                  typeof val === 'object' && val !== null && 'name' in val
                    ? String((val as { name: string }).name)
                    : typeof val === 'string'
                      ? val
                      : ''
                }
                onChange={(e) =>
                  setAnswer(prop.id, e.target.value.trim() ? { name: e.target.value } : null)
                }
                placeholder={t('databases.locationName')}
                className="yesson-input-shell rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            ) : form.questionDisplay?.[q.id] === 'long_text' &&
              (prop.type === 'text' || prop.type === 'title') ? (
              <textarea
                rows={4}
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                placeholder={t('databases.enterLabel', { label: q.label.toLowerCase() })}
                className="rounded-lg border px-3 py-2 text-sm focus:border-[#2383e2] focus:outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            ) : (
              <input
                type={prop.type === 'email' ? 'email' : prop.type === 'url' ? 'url' : 'text'}
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                placeholder={t('databases.enterLabel2', { label: q.label.toLowerCase() })}
                className="rounded-lg border px-3 py-2 text-sm focus:border-[#2383e2] focus:outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            )}

            {err && (
              <div
                data-testid={`form-error-${prop.id}`}
                className="text-xs font-medium"
                style={{ color: 'var(--yesson-danger)' }}
              >
                {err}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          data-testid="form-submit-btn"
          className="inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-sm font-medium hover:brightness-95 cursor-pointer"
          style={{
            backgroundColor: 'var(--yesson-accent-bg)',
            color: 'var(--yesson-accent-fg)',
          }}
        >
          <Send className="h-4 w-4" />
          <span>{t('page.submit')}</span>
        </button>
      </div>
    </form>
  );
}

export function FormView({
  collection,
  view,
  workspaceId = '',
  apiBaseUrl = '',
  onUpdateView,
  onAddProperty,
  onSubmitFormRow,
  onOpenFormUrl,
}: FormViewProps) {
  const { t, tSource } = useI18n();
  const [mode, setMode] = useState<'build' | 'preview'>('build');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [addPropName, setAddPropName] = useState('');
  const [addPropType, setAddPropType] = useState<PropertyType>('text');
  const [shareOpen, setShareOpen] = useState(false);
  const shareBtnRef = useRef<HTMLButtonElement | null>(null);

  const cfg: FormViewSettings = useMemo(() => {
    const raw = view.settings.form ?? DEFAULT_FORM_VIEW_SETTINGS;
    return {
      ...DEFAULT_FORM_VIEW_SETTINGS,
      ...raw,
      shareSlug: raw.shareSlug || `form-${view.id.slice(-8)}`,
    };
  }, [view.id, view.settings.form]);

  // Persist shared form metadata to localStorage so opening the shareable URL works cleanly
  useEffect(() => {
    persistSharedFormToStorage({
      collectionId: collection.id,
      viewId: view.id,
      shareSlug: cfg.shareSlug,
      form: cfg,
      properties: collection.properties,
    });
  }, [cfg, collection.id, collection.properties, view.id]);

  const updateForm = (patch: Partial<FormViewSettings>) => {
    onUpdateView((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        form: {
          ...cfg,
          ...patch,
        },
      },
    }));
  };

  const propById = useMemo(
    () => new Map(collection.properties.map((p) => [p.id, p])),
    [collection.properties],
  );

  const orderedQuestions = useMemo(
    () => [...cfg.questions].sort((a, b) => a.order - b.order),
    [cfg.questions],
  );

  const mappedPropIds = useMemo(
    () => new Set(orderedQuestions.map((q) => q.property_id)),
    [orderedQuestions],
  );

  const unmappedEditableProps = useMemo(
    () =>
      collection.properties.filter(
        (p) => !READ_ONLY_PROPERTY_TYPES.has(p.type) && !mappedPropIds.has(p.id),
      ),
    [collection.properties, mappedPropIds],
  );

  const reorderQuestion = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= orderedQuestions.length) return;
    const next = [...orderedQuestions];
    const [moved] = next.splice(fromIdx, 1);
    if (!moved) return;
    next.splice(toIdx, 0, moved);
    updateForm({
      questions: next.map((q, idx) => ({ ...q, order: idx })),
    });
  };

  const updateQuestion = (questionId: string, patch: Partial<FormQuestion>) => {
    updateForm({
      questions: orderedQuestions.map((q) => (q.id === questionId ? { ...q, ...patch } : q)),
    });
  };

  const removeQuestion = (questionId: string) => {
    updateForm({
      questions: orderedQuestions
        .filter((q) => q.id !== questionId)
        .map((q, idx) => ({ ...q, order: idx })),
    });
  };

  const addQuestionForProperty = (prop: ClientPropertyDef) => {
    const nextQ: FormQuestion = {
      id: `q-${createUuidV7().slice(-8)}`,
      property_id: prop.id,
      label: prop.name,
      help_text: '',
      required: false,
      hidden: false,
      order: orderedQuestions.length,
    };
    updateForm({ questions: [...orderedQuestions, nextQ] });
  };

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?form=${encodeURIComponent(cfg.shareSlug)}`
      : `?form=${cfg.shareSlug}`;

  const handleCopyUrl = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
    }
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div data-testid="db-form-view" className="flex flex-col gap-4 p-4">
      {/* Form Builder / Share Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
        style={{
          backgroundColor: 'var(--yesson-bg-subtle)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div
          className="flex items-center gap-1 rounded-lg border p-0.5"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <button
            type="button"
            data-testid="form-mode-build"
            onClick={() => setMode('build')}
            className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            style={
              mode === 'build'
                ? { backgroundColor: 'var(--yesson-accent-bg)', color: 'var(--yesson-accent-fg)' }
                : { color: 'var(--yesson-text-muted)' }
            }
          >
            {t('databases.build')}
          </button>
          <button
            type="button"
            data-testid="form-mode-preview"
            onClick={() => setMode('preview')}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            style={
              mode === 'preview'
                ? { backgroundColor: 'var(--yesson-accent-bg)', color: 'var(--yesson-accent-fg)' }
                : { color: 'var(--yesson-text-muted)' }
            }
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{t('history.preview')}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            ref={shareBtnRef}
            type="button"
            data-testid="form-share-btn"
            onClick={() => setShareOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>{t('databases.shareForm')}</span>
          </button>

          <Popover
            open={shareOpen}
            onOpenChange={setShareOpen}
            anchorRef={shareBtnRef}
            side="bottom"
            align="end"
            data-testid="form-share-popover"
            className="w-[310px] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                {cfg.isPublic ? (
                  <Globe className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                {cfg.isPublic ? t('databases.anyoneWithTheLink') : t('databases.workspaceOnly')}
              </span>
              <Switch
                data-testid="form-toggle-public"
                ariaLabel={t('databases.publicLink')}
                checked={cfg.isPublic}
                onCheckedChange={(checked) => updateForm({ isPublic: checked })}
              />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span>{t('databases.acceptingResponses')}</span>
              <Switch
                data-testid="form-accept-responses-toggle"
                ariaLabel={t('databases.acceptingResponses')}
                checked={cfg.acceptResponses}
                onCheckedChange={(checked) => updateForm({ acceptResponses: checked })}
              />
            </div>
            <div
              className="flex items-center gap-1.5 pt-1 border-t"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <code
                data-testid="form-share-url-display"
                className="flex-1 truncate rounded px-2 py-1 text-[11px]"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {shareUrl}
              </code>
              <button
                type="button"
                data-testid="form-copy-url-btn"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {copiedUrl ? (
                  <Check className="h-3.5 w-3.5" style={{ color: 'var(--yesson-status-ok-fg)' }} />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedUrl ? t('common.copied') : t('common.copy')}</span>
              </button>
            </div>
          </Popover>

          {onOpenFormUrl && (
            <button
              type="button"
              data-testid="form-open-share-url-btn"
              onClick={() => onOpenFormUrl(cfg.shareSlug)}
              className="inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t('databases.openFormUrl')}</span>
            </button>
          )}
        </div>
      </div>

      {mode === 'preview' ? (
        <FormSubmissionRunner
          form={cfg}
          properties={collection.properties}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onSubmit={onSubmitFormRow}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {/* Notion Form Canvas Header: Cover + Icon + Title */}
          <div
            className="overflow-hidden rounded-[12px] border"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            {cfg.cover && (
              <div
                data-testid="form-cover-banner"
                className="relative h-28 w-full"
                style={{ background: cfg.cover }}
              >
                <button
                  type="button"
                  onClick={() => updateForm({ cover: null })}
                  className="absolute right-2 top-2 rounded px-2 py-0.5 text-[11px] cursor-pointer"
                  style={{
                    backgroundColor: 'rgba(0, 0, 0, 0.55)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {t('databases.removeCover')}
                </button>
              </div>
            )}
            <div className="flex flex-col gap-2 p-5">
              <div
                className="flex items-center gap-2 text-xs"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {!cfg.icon && (
                  <button
                    type="button"
                    onClick={() => updateForm({ icon: '📝' })}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 yesson-hover cursor-pointer"
                  >
                    <Smile className="h-3.5 w-3.5" />
                    {t('page.addIcon')}
                  </button>
                )}
                {!cfg.cover && (
                  <button
                    type="button"
                    data-testid="form-add-cover-btn"
                    onClick={() =>
                      updateForm({ cover: 'linear-gradient(135deg, #2383e2 0%, #6366f1 100%)' })
                    }
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 yesson-hover cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    {t('page.addCover')}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {cfg.icon && (
                  <Tooltip content={t('editor.removeIcon')} side="top">
                    <button
                      type="button"
                      aria-label={t('editor.removeIcon')}
                      onClick={() => updateForm({ icon: null })}
                      className="text-2xl leading-none cursor-pointer"
                    >
                      {cfg.icon}
                    </button>
                  </Tooltip>
                )}
                <input
                  type="text"
                  data-testid="form-builder-title"
                  value={cfg.title}
                  onChange={(e) => updateForm({ title: e.target.value })}
                  placeholder={t('databases.formTitle')}
                  className="w-full bg-transparent text-xl font-bold focus:outline-none"
                  style={{ color: 'var(--yesson-text)' }}
                />
              </div>
              <input
                type="text"
                data-testid="form-builder-description"
                value={cfg.description}
                onChange={(e) => updateForm({ description: e.target.value })}
                placeholder={t('databases.addFormDescription')}
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--yesson-text-muted)' }}
              />
            </div>
          </div>

          {/* Drag-and-Drop Question Builder */}
          <div data-testid="form-question-list" className="flex flex-col gap-2.5">
            {orderedQuestions.map((q, idx) => {
              const prop = propById.get(q.property_id);
              if (!prop) return null;
              return (
                <div
                  key={q.id}
                  draggable
                  data-testid={`form-question-card-${prop.id}`}
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null && dragIndex !== idx) {
                      reorderQuestion(dragIndex, idx);
                    }
                    setDragIndex(null);
                  }}
                  style={{
                    backgroundColor: 'var(--yesson-bg-elevated)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                  className="rounded-xl border p-3 shadow-xs"
                >
                  <div className="flex items-start gap-2">
                    <div
                      className="mt-1 cursor-grab opacity-55 hover:opacity-100"
                      style={{ color: 'var(--yesson-text-muted)' }}
                      title={t('databases.dragToReorderQuestion')}
                    >
                      <GripVertical className="h-4 w-4" />
                    </div>
                    <div className="flex flex-1 flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          data-testid={`form-question-label-${prop.id}`}
                          value={q.label}
                          onChange={(e) => updateQuestion(q.id, { label: e.target.value })}
                          className="yesson-input-shell flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-medium outline-none"
                          style={{ color: 'var(--yesson-text)' }}
                        />
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--yesson-bg-subtle)',
                            color: 'var(--yesson-text-muted)',
                          }}
                        >
                          {tSource(PROPERTY_TYPE_LABELS[prop.type])}
                        </span>
                      </div>
                      <input
                        type="text"
                        data-testid={`form-question-help-${prop.id}`}
                        value={q.help_text}
                        onChange={(e) => updateQuestion(q.id, { help_text: e.target.value })}
                        placeholder={t('databases.addOptionalHelpText')}
                        className="yesson-input-shell w-full rounded border px-2 py-1 text-xs outline-none"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg-subtle)',
                          color: 'var(--yesson-text-muted)',
                        }}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                        <div className="flex items-center gap-3">
                          <label
                            className="inline-flex items-center gap-1.5"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <Switch
                              data-testid={`form-question-required-${prop.id}`}
                              ariaLabel={t('databases.requireLabel', { label: q.label })}
                              checked={q.required}
                              onCheckedChange={(checked) =>
                                updateQuestion(q.id, { required: checked })
                              }
                            />
                            <span>{t('databases.required')}</span>
                          </label>
                          {(prop.type === 'text' || prop.type === 'title') && (
                            <Select
                              ariaLabel={t('databases.textFieldStyle')}
                              value={cfg.questionDisplay?.[q.id] ?? 'short_text'}
                              onValueChange={(val) =>
                                updateForm({
                                  questionDisplay: {
                                    ...(cfg.questionDisplay ?? {}),
                                    [q.id]: val as FormQuestionDisplay,
                                  },
                                })
                              }
                              options={[
                                { value: 'short_text', label: t('databases.shortText') },
                                { value: 'long_text', label: t('databases.longText') },
                              ]}
                              className="h-6 text-[11px]"
                            />
                          )}
                          {(prop.type === 'select' || prop.type === 'status') && (
                            <Select
                              ariaLabel={t('databases.selectFieldStyle')}
                              value={cfg.questionDisplay?.[q.id] ?? 'dropdown'}
                              onValueChange={(val) =>
                                updateForm({
                                  questionDisplay: {
                                    ...(cfg.questionDisplay ?? {}),
                                    [q.id]: val as FormQuestionDisplay,
                                  },
                                })
                              }
                              options={[
                                { value: 'dropdown', label: t('databases.dropdown') },
                                { value: 'radio', label: t('databases.radioButtons') },
                              ]}
                              className="h-6 text-[11px]"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Tooltip content={t('editor.moveUp')} side="top">
                            <button
                              type="button"
                              aria-label={t('editor.moveUp')}
                              disabled={idx === 0}
                              onClick={() => reorderQuestion(idx, idx - 1)}
                              className="rounded p-1 yesson-hover disabled:opacity-30 cursor-pointer"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                          <Tooltip content={t('editor.moveDown')} side="top">
                            <button
                              type="button"
                              aria-label={t('editor.moveDown')}
                              disabled={idx === orderedQuestions.length - 1}
                              onClick={() => reorderQuestion(idx, idx + 1)}
                              className="rounded p-1 yesson-hover disabled:opacity-30 cursor-pointer"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                          <Tooltip content={t('databases.removeQuestion')} side="top">
                            <button
                              type="button"
                              aria-label={t('databases.removeQuestion')}
                              data-testid={`form-question-remove-${prop.id}`}
                              onClick={() => removeQuestion(q.id)}
                              className="rounded p-1 yesson-hover cursor-pointer"
                              style={{ color: 'var(--yesson-danger)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add Question to Form */}
          <div
            className="flex flex-col gap-2 rounded-xl border border-dashed p-3 text-xs"
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            {unmappedEditableProps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.addExistingProperty')}
                </span>
                {unmappedEditableProps.map((prop) => (
                  <button
                    key={prop.id}
                    type="button"
                    data-testid={`form-add-existing-prop-${prop.id}`}
                    onClick={() => addQuestionForProperty(prop)}
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                      color: 'var(--yesson-text)',
                    }}
                  >
                    <Plus className="h-3 w-3" />
                    <span>{prop.name}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                data-testid="form-new-prop-name"
                value={addPropName}
                onChange={(e) => setAddPropName(e.target.value)}
                placeholder={t('databases.newQuestionPropertyName')}
                className="yesson-input-shell flex-1 rounded border px-2 py-1 text-xs outline-none"
                style={{
                  borderColor: 'var(--yesson-control-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              />
              <Select
                data-testid="form-new-prop-type"
                ariaLabel={t('databases.newQuestionPropertyType')}
                value={addPropType}
                onValueChange={(val) => setAddPropType(val as PropertyType)}
                options={PROPERTY_TYPES.filter(
                  (type) => type !== 'title' && !READ_ONLY_PROPERTY_TYPES.has(type),
                ).map((type) => ({ value: type, label: tSource(PROPERTY_TYPE_LABELS[type]) }))}
                className="h-7"
              />
              <button
                type="button"
                data-testid="form-add-new-question-btn"
                disabled={!addPropName.trim()}
                onClick={() => {
                  const created = onAddProperty(addPropName.trim(), addPropType);
                  if (created) addQuestionForProperty(created);
                  setAddPropName('');
                }}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium disabled:opacity-40 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('databases.addQuestion')}</span>
              </button>
            </div>
          </div>

          {/* Confirmation Message */}
          <div
            className="rounded-xl border p-3"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-elevated)',
            }}
          >
            <label
              className="mb-1 block text-xs font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.submissionConfirmationMessage')}
            </label>
            <input
              type="text"
              data-testid="form-confirmation-input"
              value={cfg.confirmationMessage}
              onChange={(e) => updateForm({ confirmationMessage: e.target.value })}
              placeholder={t('databases.thanksYourResponseHasBeenRecorded')}
              className="yesson-input-shell w-full rounded border px-2.5 py-1.5 text-xs outline-none"
              style={{
                borderColor: 'var(--yesson-control-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
