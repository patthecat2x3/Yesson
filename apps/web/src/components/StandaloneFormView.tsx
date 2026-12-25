import { useDatabaseStore } from '../features/databases/store';
import {
  FormSubmissionRunner,
  loadSharedFormFromStorage,
} from '../features/databases/views/FormView';

export interface StandaloneFormViewProps {
  slug: string;
  resolvedTheme: 'light' | 'dark';
  onBack: () => void;
}

export function StandaloneFormView({ slug, resolvedTheme, onBack }: StandaloneFormViewProps) {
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
      className="flex min-h-screen flex-col bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100"
    >
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-6 py-3 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span>✦</span>
          <span>Yesson Form</span>
        </div>
        <button
          type="button"
          data-testid="standalone-form-back-btn"
          onClick={onBack}
          className="rounded-md border border-neutral-200 px-3 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          Back to workspace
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
          <div className="mx-auto max-w-md rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
            Form not found.
          </div>
        )}
      </main>
    </div>
  );
}
