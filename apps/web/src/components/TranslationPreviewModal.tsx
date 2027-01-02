import type { TranslationTargetLocale } from '@yesson/contracts';
import type { TranslatableRun } from '@yesson/editor';
import { Button, Callout, Dialog, IconButton, Select } from '@yesson/ui';
import { X } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/I18nProvider';
import {
  getTranslationServiceHost,
  translateTexts,
  useTranslationConfig,
  useTranslationErrorText,
  useTranslationLanguageOptions,
} from '../lib/translation';

export type TranslationScope = 'selection' | 'block' | 'page';

export interface TranslationPreviewModalProps {
  scope: TranslationScope;
  workspaceId: string;
  pageId: string;
  /** Text to translate, in document order. */
  runs: readonly TranslatableRun[];
  /** Each gets one translation per run. Insert and replace return `false` if the text changed. */
  onInsertBelow?: ((translations: readonly string[]) => boolean) | undefined;
  onReplace?: ((translations: readonly string[]) => boolean) | undefined;
  onCopy: (translations: readonly string[]) => Promise<void>;
  onCreateCopy?: ((translations: readonly string[]) => void) | undefined;
  onClose: () => void;
}

const TITLES = {
  selection: 'translation.translateSelection',
  block: 'translation.translateBlock',
  page: 'translation.translatePage',
} as const;

/** Shows a translation next to the original. Nothing changes until the person picks an action. */
export function TranslationPreviewModal({
  scope,
  workspaceId,
  pageId,
  runs,
  onInsertBelow,
  onReplace,
  onCopy,
  onCreateCopy,
  onClose,
}: TranslationPreviewModalProps) {
  const { t } = useI18n();
  const titleId = useId();
  const config = useTranslationConfig();
  const languageOptions = useTranslationLanguageOptions();
  const errorText = useTranslationErrorText();
  const errorTextRef = useRef(errorText);
  errorTextRef.current = errorText;

  const [chosenLocale, setChosenLocale] = useState<TranslationTargetLocale | null>(null);
  const targetLocale = chosenLocale ?? config?.default_target_locale ?? null;
  const [attempt, setAttempt] = useState(0);
  const [translations, setTranslations] = useState<readonly string[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!targetLocale) return;
    const controller = new AbortController();
    setTranslations([]);
    setStatus('loading');
    setError(null);
    setCopied(false);
    translateTexts({
      workspaceId,
      pageId,
      texts: runs.map((run) => run.text),
      targetLocale,
      signal: controller.signal,
      onProgress: (soFar) => {
        if (!controller.signal.aborted) setTranslations(soFar);
      },
    })
      .then(() => {
        if (!controller.signal.aborted) setStatus('ready');
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setStatus('failed');
        setError(errorTextRef.current(err));
      });
    return () => controller.abort();
  }, [attempt, pageId, runs, targetLocale, workspaceId]);

  /** Runs of one line of text form one row. */
  const rows = useMemo(() => {
    const grouped: Array<{ lineType: string; indices: number[] }> = [];
    runs.forEach((run, index) => {
      if (index > 0 && runs[index - 1]!.line === run.line) {
        grouped[grouped.length - 1]!.indices.push(index);
      } else {
        grouped.push({ lineType: run.lineType, indices: [index] });
      }
    });
    return grouped;
  }, [runs]);

  const ready = status === 'ready';
  const apply = (action: (translations: readonly string[]) => boolean) => {
    if (action(translations)) onClose();
    else setError(t('translation.error.textChanged'));
  };
  const copy = async () => {
    try {
      await onCopy(translations);
      setCopied(true);
    } catch {
      setError(t('translation.error.copyFailed'));
    }
  };

  const columnHeader = 'text-[11px] font-medium';
  const muted = { color: 'var(--yesson-text-muted)' };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      ariaLabelledBy={titleId}
      data-testid="translation-preview-modal"
      className="flex max-h-[85vh] flex-col"
      style={{ maxWidth: 760 }}
    >
      <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold leading-5">
            {t(TITLES[scope])}
          </h2>
          {config && (
            <p className="mt-0.5 text-xs leading-relaxed" style={muted}>
              {t('translation.sentTo', { host: getTranslationServiceHost(config) })}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {targetLocale && (
            <Select
              data-testid="translation-target-select"
              ariaLabel={t('translation.translateTo')}
              value={targetLocale}
              options={languageOptions}
              onValueChange={setChosenLocale}
            />
          )}
          <IconButton aria-label={t('translation.close')} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto border-y px-5"
        style={{ borderColor: 'var(--yesson-border-subtle)' }}
        tabIndex={0}
        role="region"
        aria-label={t('translation.previewRegion')}
        aria-busy={status === 'loading'}
      >
        <div
          className="sticky top-0 hidden grid-cols-2 gap-6 border-b py-2 sm:grid"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border-subtle)',
          }}
          aria-hidden="true"
        >
          <span className={columnHeader} style={muted}>
            {t('translation.original')}
          </span>
          <span className={columnHeader} style={muted}>
            {t('translation.translated')}
          </span>
        </div>
        {rows.map((row) => {
          const weight = /heading|title|toggleSummary/i.test(row.lineType) ? ' font-semibold' : '';
          const isDone = translations[row.indices[row.indices.length - 1]!] !== undefined;
          return (
            <div
              key={row.indices[0]}
              data-testid="translation-row"
              className="grid gap-1.5 border-b py-3 text-[13px] leading-relaxed last:border-b-0 sm:grid-cols-2 sm:gap-6"
              style={{
                borderColor: 'var(--yesson-border-subtle)',
                // Long pages have thousands of rows; only those in view are laid out.
                contentVisibility: 'auto',
                containIntrinsicSize: 'auto 48px',
              }}
            >
              <div className="min-w-0">
                <span className={`${columnHeader} sm:sr-only`} style={muted}>
                  {t('translation.original')}
                </span>
                <p
                  data-testid="translation-original"
                  dir="auto"
                  className={`whitespace-pre-wrap break-words${weight}`}
                >
                  {row.indices.map((index, i) => (
                    <Fragment key={index}>
                      {i > 0 && <span style={muted}> … </span>}
                      {runs[index]!.text}
                    </Fragment>
                  ))}
                </p>
              </div>
              <div className="min-w-0">
                <span className={`${columnHeader} sm:sr-only`} style={muted}>
                  {t('translation.translated')}
                </span>
                {isDone ? (
                  <p
                    data-testid="translation-translated"
                    dir="auto"
                    lang={targetLocale ?? undefined}
                    className={`whitespace-pre-wrap break-words${weight}`}
                  >
                    {row.indices.map((index, i) => (
                      <Fragment key={index}>
                        {i > 0 && <span style={muted}> … </span>}
                        {translations[index]}
                      </Fragment>
                    ))}
                  </p>
                ) : (
                  <div
                    aria-hidden="true"
                    className={`mt-1.5 h-3 w-3/4 rounded-[var(--yesson-radius-xs,4px)]${
                      status === 'loading' ? ' animate-pulse' : ''
                    }`}
                    style={{ backgroundColor: 'var(--yesson-bg-active)' }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="space-y-3 px-5 py-3.5">
        {error && (
          <div role="alert">
            <Callout variant="critical" data-testid="translation-error">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>{error}</span>
                {status === 'failed' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="translation-retry-btn"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    {t('translation.tryAgain')}
                  </Button>
                )}
              </span>
            </Callout>
          </div>
        )}
        {runs.some((run) => run.losesFormatting) &&
          (onReplace || onInsertBelow || onCreateCopy) && (
            <p
              className="text-xs leading-relaxed"
              style={muted}
              data-testid="translation-format-note"
            >
              {t('translation.formattingNote')}
            </p>
          )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-xs" style={muted} data-testid="translation-status">
            {status === 'loading' &&
              (translations.length > 0
                ? t('translation.progress', { done: translations.length, total: runs.length })
                : t('translation.translating'))}
            {copied && t('common.copied')}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              data-testid="translation-copy-btn"
              disabled={!ready}
              onClick={() => void copy()}
            >
              {t('common.copy')}
            </Button>
            {onReplace && (
              <Button
                size="sm"
                variant="secondary"
                data-testid="translation-replace-btn"
                disabled={!ready}
                onClick={() => apply(onReplace)}
              >
                {t(scope === 'block' ? 'translation.replaceBlock' : 'translation.replaceSelection')}
              </Button>
            )}
            {onInsertBelow && (
              <Button
                size="sm"
                data-testid="translation-insert-btn"
                disabled={!ready}
                onClick={() => apply(onInsertBelow)}
              >
                {t('translation.insertBelow')}
              </Button>
            )}
            {onCreateCopy && (
              <Button
                size="sm"
                data-testid="translation-create-copy-btn"
                disabled={!ready}
                onClick={() => {
                  onCreateCopy(translations);
                  onClose();
                }}
              >
                {t('translation.createCopy')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
