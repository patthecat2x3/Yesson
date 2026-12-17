import { LayoutTemplate, Network, X } from 'lucide-react';

export function GraphShellView({ pageCount }: { pageCount: number }) {
  return (
    <main data-testid="view-graph" className="mx-auto max-w-3xl px-10 py-10 space-y-4">
      <div className="flex items-center gap-2.5">
        <Network size={20} className="opacity-70" />
        <h1 className="text-2xl font-semibold tracking-tight">Graph View</h1>
        <span
          className="rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider opacity-60"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          Extra
        </span>
      </div>
      <div
        className="rounded-xl border p-8 text-center text-sm opacity-70 space-y-2"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <p>Obsidian-style WebGL Knowledge Graph ({pageCount} active pages indexed).</p>
        <p className="text-xs opacity-75">
          Interactive 10k-node Sigma.js + ForceAtlas2 canvas lands in P-M02-03.
        </p>
      </div>
    </main>
  );
}

const STARTER_TEMPLATES = [
  {
    id: 'meeting-notes',
    title: 'Meeting Notes',
    icon: '🗓️',
    description: 'Agenda, attendees, and action items.',
  },
  {
    id: 'project-brief',
    title: 'Project Brief',
    icon: '🧭',
    description: 'Goals, milestones, and owners.',
  },
  {
    id: 'weekly-journal',
    title: 'Weekly Journal',
    icon: '📓',
    description: 'Highlights, blockers, and next steps.',
  },
] as const;

export function TemplatesModal({
  open,
  onClose,
  onUseTemplate,
}: {
  open: boolean;
  onClose: () => void;
  onUseTemplate: (title: string, icon: string) => void;
}) {
  if (!open) return null;

  return (
    <div
      data-testid="templates-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <LayoutTemplate size={15} />
            Templates
          </h3>
          <button
            type="button"
            className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="grid gap-2">
          {STARTER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              data-testid={`template-item-${tpl.id}`}
              className="flex items-center justify-between rounded-lg border p-3 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => {
                onUseTemplate(tpl.title, tpl.icon);
                onClose();
              }}
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg">{tpl.icon}</span>
                <div>
                  <div className="font-medium">{tpl.title}</div>
                  <div className="opacity-65">{tpl.description}</div>
                </div>
              </div>
              <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium">Use</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
