import type { SystemTemplateCategory, SystemTemplateId } from '@yesson/contracts';
import { CheckCircle2, LayoutTemplate, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CLIENT_SYSTEM_TEMPLATES } from '../features/databases/system-templates';

const CATEGORY_TABS: ReadonlyArray<{ id: 'all' | SystemTemplateCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'projects', label: 'Projects & Tasks' },
  { id: 'docs', label: 'Docs & Wiki' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'engineering', label: 'Engineering' },
];

export function TemplatesModal({
  open,
  onClose,
  onInstallTemplate,
}: {
  open: boolean;
  onClose: () => void;
  onInstallTemplate: (templateId: SystemTemplateId) => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | SystemTemplateCategory>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CLIENT_SYSTEM_TEMPLATES.filter((tpl) => {
      if (category !== 'all' && tpl.category !== category) return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.highlights.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  if (!open) return null;

  return (
    <div
      data-testid="templates-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <LayoutTemplate size={17} />
              Starter Templates
            </h3>
            <p className="mt-0.5 text-xs opacity-65">
              Built-in free templates ready for instant workspace install — zero paid marketplace.
            </p>
          </div>
          <button
            type="button"
            data-testid="templates-modal-close"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* Search + Category Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex flex-1 min-w-[200px] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <Search size={13} className="opacity-55" />
            <input
              type="text"
              data-testid="templates-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter starter templates..."
              className="w-full bg-transparent focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`templates-category-${tab.id}`}
                onClick={() => setCategory(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                  category === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'hover:bg-neutral-500/10 opacity-75'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Template Cards */}
        <div className="grid gap-2.5 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs opacity-60">
              No starter templates match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((tpl) => (
              <div
                key={tpl.id}
                data-testid={`template-card-${tpl.id}`}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3.5 transition-colors hover:bg-neutral-500/5"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="mt-0.5 text-2xl leading-none">{tpl.icon}</span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold">{tpl.name}</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      >
                        Free
                      </span>
                      {tpl.creates_tasks_database && (
                        <span
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-blue-500/15 text-blue-700 dark:text-blue-300"
                        >
                          <CheckCircle2 size={10} />
                          My Tasks ready
                        </span>
                      )}
                    </div>
                    <p className="text-xs opacity-70 leading-relaxed">{tpl.description}</p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {tpl.highlights.map((tag) => (
                        <span
                          key={tag}
                          className="rounded border px-1.5 py-0.5 text-[10px] opacity-75"
                          style={{ borderColor: 'var(--yesson-border)' }}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`template-item-${tpl.id}`}
                  className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
                  onClick={() => {
                    onInstallTemplate(tpl.id);
                    onClose();
                  }}
                >
                  Use template
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
