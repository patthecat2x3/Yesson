import type { PropertyOptionColor } from '@yesson/contracts';
import type { JSONContent } from '@yesson/editor';
import { FileText, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { WorkspacePerson } from '../../types/inbox';
import { PropertyEditor } from './PropertyEditor';
import type {
  ClientCollection,
  ClientDatabaseRow,
  ClientDatabaseTemplate,
  EvaluatedRow,
} from './types';

interface SimpleBlockDraft {
  kind: 'heading' | 'paragraph' | 'todo';
  text: string;
}

function blocksToDrafts(blocks: readonly JSONContent[]): SimpleBlockDraft[] {
  const out: SimpleBlockDraft[] = [];
  for (const b of blocks) {
    const extractText = (node: JSONContent): string => {
      if (typeof node.text === 'string') return node.text;
      if (Array.isArray(node.content)) return node.content.map(extractText).join('');
      return '';
    };
    if (b.type === 'heading') {
      out.push({ kind: 'heading', text: extractText(b) });
    } else if (b.type === 'taskList' && Array.isArray(b.content)) {
      for (const item of b.content) {
        out.push({ kind: 'todo', text: extractText(item) });
      }
    } else {
      out.push({ kind: 'paragraph', text: extractText(b) });
    }
  }
  return out;
}

function draftsToBlocks(drafts: readonly SimpleBlockDraft[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const d of drafts) {
    const text = d.text.trim();
    if (!text) continue;
    if (d.kind === 'heading') {
      out.push({
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text }],
      });
    } else if (d.kind === 'todo') {
      out.push({
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
        ],
      });
    } else {
      out.push({
        type: 'paragraph',
        content: [{ type: 'text', text }],
      });
    }
  }
  return out;
}

const TEMPLATE_ICONS = ['📋', '🐛', '🚀', '📝', '✨', '📌', '🔥', '🧪'] as const;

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
  }) => void;
  onClose: () => void;
}

const READONLY_PROP_TYPES = new Set([
  'formula',
  'rollup',
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
  'unique_id',
]);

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
  const [name, setName] = useState(template?.name ?? '');
  const [icon, setIcon] = useState<string>(template?.icon ?? '📋');
  const [defaultProperties, setDefaultProperties] = useState<Record<string, unknown>>(
    () => ({ ...(template?.defaultProperties ?? {}) }),
  );
  const [blockDrafts, setBlockDrafts] = useState<SimpleBlockDraft[]>(() =>
    template ? blocksToDrafts(template.bodyBlocks) : [{ kind: 'heading', text: '' }],
  );
  const [setAsCollectionDefault, setSetAsCollectionDefault] = useState(isDefaultForCollection);

  const editableProps = collection.properties.filter(
    (p) => !p.isPrimary && !READONLY_PROP_TYPES.has(p.type),
  );

  // Synthetic row for reusing PropertyEditor cleanly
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
    onSave({
      name: name.trim() || 'Untitled Template',
      icon,
      defaultProperties,
      bodyBlocks: draftsToBlocks(blockDrafts),
      setAsCollectionDefault,
    });
    onClose();
  };

  return (
    <div
      data-testid="template-editor-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 bg-blue-500/5 px-4 py-3 dark:border-neutral-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300">
            <FileText className="h-4 w-4" />
            <span>
              {template ? 'Edit template' : 'New template'} in {collection.title}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Form */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* Icon + Name */}
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              {TEMPLATE_ICONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setIcon(emoji)}
                  className={`rounded p-1 text-sm ${
                    icon === emoji
                      ? 'bg-blue-500/20 ring-1 ring-blue-500'
                      : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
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
              placeholder="Template name (e.g. Sprint Spec, Bug Report)..."
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base font-semibold focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
            />
          </div>

          {/* Prefilled Properties */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
              Prefilled Properties
            </div>
            <div className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
              {editableProps.map((prop) => (
                <div
                  key={prop.id}
                  data-testid={`template-prop-row-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
                  className="flex items-center gap-3 px-3 py-1.5"
                >
                  <span className="w-28 shrink-0 truncate text-neutral-500">{prop.name}</span>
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
          </div>

          {/* Template Body Blocks */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                Body Blocks
              </span>
              <div className="flex items-center gap-1">
                {(['heading', 'paragraph', 'todo'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    data-testid={`template-add-block-${kind}`}
                    onClick={() => setBlockDrafts((prev) => [...prev, { kind, text: '' }])}
                    className="inline-flex items-center gap-0.5 rounded border border-neutral-200 px-1.5 py-0.5 text-[11px] capitalize hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    <Plus className="h-2.5 w-2.5" /> {kind}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              {blockDrafts.map((draft, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <select
                    value={draft.kind}
                    onChange={(e) =>
                      setBlockDrafts((prev) =>
                        prev.map((d, i) =>
                          i === idx ? { ...d, kind: e.target.value as SimpleBlockDraft['kind'] } : d,
                        ),
                      )
                    }
                    className="rounded border border-neutral-300 bg-white px-1.5 py-1 text-[11px] dark:border-neutral-700 dark:bg-neutral-950"
                  >
                    <option value="heading">Heading</option>
                    <option value="paragraph">Text</option>
                    <option value="todo">To-do</option>
                  </select>
                  <input
                    data-testid={`template-block-input-${idx}`}
                    value={draft.text}
                    onChange={(e) =>
                      setBlockDrafts((prev) =>
                        prev.map((d, i) => (i === idx ? { ...d, text: e.target.value } : d)),
                      )
                    }
                    placeholder={
                      draft.kind === 'heading'
                        ? 'Section heading...'
                        : draft.kind === 'todo'
                          ? 'Checklist item...'
                          : 'Body paragraph...'
                    }
                    className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-950"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setBlockDrafts((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="rounded p-1 text-neutral-400 hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Default Toggle */}
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800">
            <input
              type="checkbox"
              data-testid="template-set-default-checkbox"
              checked={setAsCollectionDefault}
              onChange={(e) => setSetAsCollectionDefault(e.target.checked)}
            />
            <span className="font-medium">Set as default template for all views in this database</span>
          </label>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-4 py-2.5 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-neutral-300 px-3 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="template-save-btn"
            onClick={handleSave}
            className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
          >
            Save template
          </button>
        </div>
      </div>
    </div>
  );
}
