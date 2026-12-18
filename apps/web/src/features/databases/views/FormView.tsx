import {
  type FormQuestion,
  PROPERTY_TYPES,
  type PropertyType,
  READ_ONLY_PROPERTY_TYPES,
  createUuidV7,
} from '@yesson/contracts';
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
  Lock,
  Plus,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  DEFAULT_FORM_VIEW_SETTINGS,
  type FormViewSettings,
  getSelectOptions,
  PROPERTY_TYPE_LABELS,
} from '../types';

export interface FormViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onAddProperty: (name: string, type: PropertyType) => ClientPropertyDef | null;
  onSubmitFormRow: (payload: {
    title: string;
    properties: Record<string, unknown>;
  }) => void;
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
  onSubmit: (payload: { title: string; properties: Record<string, unknown> }) => void;
  standalone?: boolean;
}

export function FormSubmissionRunner({
  form,
  properties,
  onSubmit,
  standalone = false,
}: FormSubmissionRunnerProps) {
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
        nextErrors[prop.id] = `"${q.label}" is required.`;
        continue;
      }
      if (val === undefined || val === '') continue;

      if (prop.type === 'title') {
        resolvedTitle = String(val).trim();
      } else if (prop.type === 'number') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          nextErrors[prop.id] = `"${q.label}" must be a valid number.`;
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
        className="mx-auto max-w-xl rounded-xl border border-neutral-200 bg-white p-8 text-center shadow-xs dark:border-neutral-800 dark:bg-neutral-950"
      >
        <Lock className="mx-auto mb-2 h-6 w-6 text-neutral-400" />
        <h2 className="text-lg font-semibold">{form.title}</h2>
        <p className="mt-1 text-sm text-neutral-500">
          This form is currently closed and no longer accepting responses.
        </p>
      </div>
    );
  }

  if (submitted) {
    return (
      <div
        data-testid="form-confirmation-view"
        className="mx-auto max-w-xl rounded-xl border border-emerald-200 bg-white p-8 text-center shadow-xs dark:border-emerald-900/60 dark:bg-neutral-950"
      >
        <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-emerald-500" />
        <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
          Response submitted
        </h2>
        <p
          data-testid="form-confirmation-message"
          className="mt-2 text-sm text-neutral-600 dark:text-neutral-300"
        >
          {form.confirmationMessage || 'Thanks! Your response has been recorded.'}
        </p>
        <button
          type="button"
          data-testid="form-submit-another"
          onClick={() => setSubmitted(false)}
          className="mt-5 rounded-lg border border-neutral-200 px-4 py-1.5 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          Submit another response
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      data-testid={standalone ? 'standalone-form-runner' : 'form-preview-runner'}
      className="mx-auto flex w-full max-w-xl flex-col gap-5 rounded-xl border border-neutral-200 bg-white p-6 shadow-xs dark:border-neutral-800 dark:bg-neutral-950"
    >
      <div className="border-b border-neutral-100 pb-4 dark:border-neutral-800">
        <div className="mb-1 flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            {form.isPublic ? (
              <>
                <Globe className="h-3 w-3 text-emerald-500" />
                Public Form
              </>
            ) : (
              <>
                <Lock className="h-3 w-3 text-amber-500" />
                Internal Form
              </>
            )}
          </span>
        </div>
        <h1 data-testid="form-runner-title" className="text-xl font-bold text-neutral-900 dark:text-neutral-100">
          {form.title || 'Untitled Form'}
        </h1>
        {form.description && (
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{form.description}</p>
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
            <label className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
              <span>{q.label}</span>
              {q.required && <span className="ml-1 text-red-500">*</span>}
            </label>
            {q.help_text && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{q.help_text}</p>
            )}

            {prop.type === 'select' || prop.type === 'status' ? (
              <select
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value || null)}
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value="">Select an option...</option>
                {options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name}
                  </option>
                ))}
              </select>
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
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        selected
                          ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-neutral-200 bg-white text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300'
                      }`}
                    >
                      {opt.name}
                    </button>
                  );
                })}
              </div>
            ) : prop.type === 'checkbox' ? (
              <label className="inline-flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-200">
                <input
                  type="checkbox"
                  data-testid={`form-input-${prop.id}`}
                  checked={Boolean(val)}
                  onChange={(e) => setAnswer(prop.id, e.target.checked)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                <span>Yes</span>
              </label>
            ) : prop.type === 'date' ? (
              <input
                type="date"
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
              />
            ) : prop.type === 'number' ? (
              <input
                type="number"
                step="any"
                data-testid={`form-input-${prop.id}`}
                value={val === undefined || val === null ? '' : String(val)}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                placeholder="Enter a number..."
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
              />
            ) : prop.type === 'files' ? (
              <div className="flex flex-col gap-2">
                <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-neutral-300 px-3 py-2 text-xs text-neutral-600 hover:border-blue-500 dark:border-neutral-700 dark:text-neutral-300">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Attach file</span>
                  <input
                    type="file"
                    data-testid={`form-file-input-${prop.id}`}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const prevFiles = Array.isArray(val) ? val : [];
                      setAnswer(prop.id, [
                        ...prevFiles,
                        {
                          name: file.name,
                          type: 'external',
                          url: `https://files.yesson.local/${encodeURIComponent(file.name)}`,
                          mime_type: file.type || 'application/octet-stream',
                          size: file.size,
                        },
                      ]);
                    }}
                  />
                </label>
                {Array.isArray(val) && val.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {(val as Array<{ name: string }>).map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="rounded bg-neutral-100 px-2 py-0.5 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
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
                placeholder="Location name..."
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
              />
            ) : (
              <input
                type={prop.type === 'email' ? 'email' : prop.type === 'url' ? 'url' : 'text'}
                data-testid={`form-input-${prop.id}`}
                value={typeof val === 'string' ? val : ''}
                onChange={(e) => setAnswer(prop.id, e.target.value)}
                placeholder={`Enter ${q.label.toLowerCase()}...`}
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
              />
            )}

            {err && (
              <div data-testid={`form-error-${prop.id}`} className="text-xs font-medium text-red-500">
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
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          <Send className="h-4 w-4" />
          <span>Submit</span>
        </button>
      </div>
    </form>
  );
}

export function FormView({
  collection,
  view,
  onUpdateView,
  onAddProperty,
  onSubmitFormRow,
  onOpenFormUrl,
}: FormViewProps) {
  const [mode, setMode] = useState<'build' | 'preview'>('build');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [addPropName, setAddPropName] = useState('');
  const [addPropType, setAddPropType] = useState<PropertyType>('text');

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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50/70 px-3 py-2 text-xs dark:border-neutral-800 dark:bg-neutral-900/50">
        <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
          <button
            type="button"
            data-testid="form-mode-build"
            onClick={() => setMode('build')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
              mode === 'build'
                ? 'bg-blue-600 text-white'
                : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-300'
            }`}
          >
            Build
          </button>
          <button
            type="button"
            data-testid="form-mode-preview"
            onClick={() => setMode('preview')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
              mode === 'preview'
                ? 'bg-blue-600 text-white'
                : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-300'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Preview</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="form-toggle-public"
            onClick={() => updateForm({ isPublic: !cfg.isPublic })}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${
              cfg.isPublic
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
            }`}
          >
            {cfg.isPublic ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            <span>{cfg.isPublic ? 'Public link' : 'Internal only'}</span>
          </button>

          <label className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-300">
            <input
              type="checkbox"
              data-testid="form-accept-responses-toggle"
              checked={cfg.acceptResponses}
              onChange={(e) => updateForm({ acceptResponses: e.target.checked })}
            />
            <span>Accept responses</span>
          </label>

          <button
            type="button"
            data-testid="form-copy-url-btn"
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-800"
          >
            {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedUrl ? 'Copied' : 'Copy form link'}</span>
          </button>

          {onOpenFormUrl && (
            <button
              type="button"
              data-testid="form-open-share-url-btn"
              onClick={() => onOpenFormUrl(cfg.shareSlug)}
              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open form URL</span>
            </button>
          )}
        </div>
      </div>

      {mode === 'preview' ? (
        <FormSubmissionRunner
          form={cfg}
          properties={collection.properties}
          onSubmit={onSubmitFormRow}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {/* Form Header Editor */}
          <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <input
              type="text"
              data-testid="form-builder-title"
              value={cfg.title}
              onChange={(e) => updateForm({ title: e.target.value })}
              placeholder="Form title..."
              className="w-full text-lg font-bold focus:outline-none dark:bg-transparent"
            />
            <input
              type="text"
              data-testid="form-builder-description"
              value={cfg.description}
              onChange={(e) => updateForm({ description: e.target.value })}
              placeholder="Add form description..."
              className="w-full text-xs text-neutral-500 focus:outline-none dark:bg-transparent"
            />
            <div className="mt-1 flex items-center gap-2 text-[11px] text-neutral-400">
              <span>Shareable URL:</span>
              <code
                data-testid="form-share-url-display"
                className="truncate rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
              >
                {shareUrl}
              </code>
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
                  className="rounded-xl border border-neutral-200 bg-white p-3 shadow-xs dark:border-neutral-800 dark:bg-neutral-950"
                >
                  <div className="flex items-start gap-2">
                    <div
                      className="mt-1 cursor-grab text-neutral-400 hover:text-neutral-600"
                      title="Drag to reorder question"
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
                          className="flex-1 rounded border border-transparent px-1.5 py-0.5 text-sm font-medium hover:border-neutral-200 focus:border-blue-500 focus:outline-none dark:bg-transparent dark:hover:border-neutral-700"
                        />
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 dark:bg-neutral-800 dark:text-neutral-300">
                          {PROPERTY_TYPE_LABELS[prop.type]}
                        </span>
                      </div>
                      <input
                        type="text"
                        data-testid={`form-question-help-${prop.id}`}
                        value={q.help_text}
                        onChange={(e) => updateQuestion(q.id, { help_text: e.target.value })}
                        placeholder="Add optional help text..."
                        className="w-full rounded border border-neutral-200/70 bg-neutral-50/50 px-2 py-1 text-xs text-neutral-600 focus:border-blue-500 focus:outline-none dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                      />
                      <div className="flex items-center justify-between pt-1 text-xs">
                        <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                          <input
                            type="checkbox"
                            data-testid={`form-question-required-${prop.id}`}
                            checked={q.required}
                            onChange={(e) => updateQuestion(q.id, { required: e.target.checked })}
                          />
                          <span>Required</span>
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => reorderQuestion(idx, idx - 1)}
                            title="Move up"
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedQuestions.length - 1}
                            onClick={() => reorderQuestion(idx, idx + 1)}
                            title="Move down"
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-testid={`form-question-remove-${prop.id}`}
                            onClick={() => removeQuestion(q.id)}
                            title="Remove question"
                            className="rounded p-1 text-neutral-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add Question to Form */}
          <div className="flex flex-col gap-2 rounded-xl border border-dashed border-neutral-300 bg-neutral-50/60 p-3 text-xs dark:border-neutral-700 dark:bg-neutral-900/40">
            {unmappedEditableProps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-neutral-500">Add existing property:</span>
                {unmappedEditableProps.map((prop) => (
                  <button
                    key={prop.id}
                    type="button"
                    data-testid={`form-add-existing-prop-${prop.id}`}
                    onClick={() => addQuestionForProperty(prop)}
                    className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2.5 py-0.5 text-[11px] font-medium hover:border-blue-500 dark:border-neutral-700 dark:bg-neutral-900"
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
                placeholder="New question / property name..."
                className="flex-1 rounded border border-neutral-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
              />
              <select
                data-testid="form-new-prop-type"
                value={addPropType}
                onChange={(e) => setAddPropType(e.target.value as PropertyType)}
                className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
              >
                {PROPERTY_TYPES.filter(
                  (t) => t !== 'title' && !READ_ONLY_PROPERTY_TYPES.has(t),
                ).map((t) => (
                  <option key={t} value={t}>
                    {PROPERTY_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="form-add-new-question-btn"
                disabled={!addPropName.trim()}
                onClick={() => {
                  const created = onAddProperty(addPropName.trim(), addPropType);
                  if (created) addQuestionForProperty(created);
                  setAddPropName('');
                }}
                className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add question</span>
              </button>
            </div>
          </div>

          {/* Confirmation Message */}
          <div className="rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-950">
            <label className="mb-1 block text-xs font-semibold text-neutral-600 dark:text-neutral-300">
              Submission confirmation message
            </label>
            <input
              type="text"
              data-testid="form-confirmation-input"
              value={cfg.confirmationMessage}
              onChange={(e) => updateForm({ confirmationMessage: e.target.value })}
              placeholder="Thanks! Your response has been recorded."
              className="w-full rounded border border-neutral-200 bg-white px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900"
            />
          </div>
        </div>
      )}
    </div>
  );
}
