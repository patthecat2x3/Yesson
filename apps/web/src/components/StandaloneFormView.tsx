import { useDatabaseStore } from '../features/databases/store';
import {
  FormSubmissionRunner,
  loadSharedFormFromStorage,
} from '../features/databases/views/FormView';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface StandaloneFormViewProps {
  slug: string;
  resolvedTheme: 'light' | 'dark';
  onBack: () => void;
}

export function StandaloneFormView({ slug, resolvedTheme, onBack }: StandaloneFormViewProps) {
  const { t } = useI18n();
  const dbStore = useDatabaseStore();

  let matchedCollectionId: string | null = null;
  let matchedViewId: string | null = null;
  let matchedForm = null;
  let matchedProps = null;

  for (const col of dbStore.collectionList) {
    const foundView = col.views.find(
      (v) => v.type === 'form' && (v.settings.form?.shareSlug === slug || v.id === slug),
    );
    if (foundView) {
      matchedCollectionId = col.id;
      matchedViewId = foundView.id;
      matchedForm = foundView.settings.form;
      matchedProps = col.properties;
      break;
    }
  }

  if (!matchedForm) {
    const stored = loadSharedFormFromStorage(slug);
    if (stored) {
      matchedCollectionId = stored.collectionId;
      matchedViewId = stored.viewId;
      matchedForm = stored.form;
      matchedProps = stored.properties;
    }
  }

  return (
    <div
      data-testid="standalone-form-page"
      data-theme={resolvedTheme}
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: 'var(--yesson-bg-subtle)', color: 'var(--yesson-text)' }}
    >
      <header
        className="flex items-center justify-between border-b px-6 py-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg)',
        }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span>{t('databases.yessonForm')}</span>
        </div>
        <button
          type="button"
          data-testid="standalone-form-back-btn"
          onClick={onBack}
          className="rounded-md border px-3 py-1 text-xs font-medium yesson-hover cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text)' }}
        >
          {t('common.backToWorkspace')}
        </button>
      </header>
      <main className="flex-1 px-4 py-10">
        {matchedForm && matchedProps && matchedCollectionId ? (
          <FormSubmissionRunner
            standalone
            form={matchedForm}
            properties={matchedProps}
            onSubmit={({ title, properties }) => {
              dbStore.addRow(matchedCollectionId!, {
                title,
                properties,
                viewId: matchedViewId,
              });
            }}
          />
        ) : (
          <div
            className="mx-auto max-w-md rounded-xl border p-8 text-center text-sm"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-elevated)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {t('databases.formNotFound')}
          </div>
        )}
      </main>
    </div>
  );
}
