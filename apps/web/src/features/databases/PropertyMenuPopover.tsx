import {
  ButtonPropertyConfigSchema,
  type PropertyOptionColor,
  type PropertyType,
  type SummaryCalculation,
} from '@yesson/contracts';
import { Popover, Select, Switch } from '@yesson/ui';
import {
  ArrowDownAZ,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpAZ,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  Filter,
  Layers,
  Lock,
  Plus,
  Sigma,
  SlidersHorizontal,
  Trash2,
  WrapText,
} from 'lucide-react';
import { type RefObject, useEffect, useState } from 'react';
import { ButtonActionEditor } from './ButtonActionEditor';
import {
  type ClientCollection,
  type ClientPropertyDef,
  getNumberConfig,
  getSelectOptions,
  OPTION_COLOR_CLASSES,
} from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';

const ALL_OPTION_COLORS: PropertyOptionColor[] = [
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

const CHANGEABLE_TYPES: PropertyType[] = [
  'text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'person',
  'files',
  'checkbox',
  'url',
  'email',
  'phone',
  'place',
  'relation',
  'rollup',
  'formula',
  'button',
  'unique_id',
];

export interface PropertyMenuPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  property: ClientPropertyDef;
  isLocked?: boolean;
  /** Table column context actions (optional when opened from RowPropertyStack or View Settings) */
  columnContext?: {
    isWrapped: boolean;
    isFrozen: boolean;
    calculation: SummaryCalculation | 'none';
    onSort: (direction: 'ascending' | 'descending') => void;
    onFilter: () => void;
    onGroup: () => void;
    onSetCalculation: (calc: SummaryCalculation | 'none') => void;
    onToggleFreeze: () => void;
    onToggleWrap: () => void;
    onHideInView: () => void;
    onInsertLeft: () => void;
    onInsertRight: () => void;
  };
  onUpdateProperty: (
    patch: Partial<Pick<ClientPropertyDef, 'name' | 'type' | 'config' | 'isVisible'>>,
  ) => void;
  onDuplicateProperty: () => void;
  onDeleteProperty: () => void;
  onAddSelectOption: (name: string, color?: PropertyOptionColor) => void;
  onUpdateSelectOption: (
    optionId: string,
    patch: { name?: string; color?: PropertyOptionColor },
  ) => void;
  onDeleteSelectOption: (optionId: string) => void;
  onEditFormula?: (() => void) | undefined;
  'data-testid'?: string;
}

type MenuPane = 'root' | 'edit' | 'calculate';

export function PropertyMenuPopover({
  open,
  onOpenChange,
  anchorRef,
  collection,
  allCollections,
  property,
  isLocked = false,
  columnContext,
  onUpdateProperty,
  onDuplicateProperty,
  onDeleteProperty,
  onAddSelectOption,
  onUpdateSelectOption,
  onDeleteSelectOption,
  onEditFormula,
  'data-testid': testId = 'property-menu-popover',
}: PropertyMenuPopoverProps) {
  const { t } = useI18n();
  const [pane, setPane] = useState<MenuPane>('root');
  const [nameDraft, setNameDraft] = useState(property.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newOptionDraft, setNewOptionDraft] = useState('');
  const [editingOptId, setEditingOptId] = useState<string | null>(null);
  const [editingOptName, setEditingOptName] = useState('');

  useEffect(() => {
    if (open) {
      setPane('root');
      setNameDraft(property.name);
      setConfirmDelete(false);
      setEditingOptId(null);
    }
  }, [open, property.name]);

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== property.name && !isLocked) {
      onUpdateProperty({ name: trimmed });
    }
  };

  const options = getSelectOptions(property);
  const numCfg = getNumberConfig(property);

  const availableCalcs: Array<SummaryCalculation | 'none'> =
    property.type === 'number'
      ? [
          'none',
          'count_all',
          'count_values',
          'count_empty',
          'sum',
          'average',
          'median',
          'min',
          'max',
          'range',
        ]
      : property.type === 'checkbox'
        ? ['none', 'count_all', 'checked', 'unchecked', 'percent_checked']
        : property.type === 'date' ||
            property.type === 'created_time' ||
            property.type === 'last_edited_time'
          ? ['none', 'count_all', 'count_empty', 'earliest_date', 'latest_date', 'date_range']
          : [
              'none',
              'count_all',
              'count_values',
              'count_unique',
              'count_empty',
              'count_not_empty',
              'percent_empty',
              'percent_not_empty',
            ];

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      side="bottom"
      align="start"
      data-testid={testId}
      ariaLabel={t('databases.propertyMenuForName', { name: property.name })}
      className={`${pane === 'edit' && property.type === 'button' ? 'w-[340px]' : 'w-[260px]'} p-1.5 overflow-y-auto`}
    >
      {pane === 'root' && (
        <div className="space-y-0.5">
          {/* Rename input */}
          <div className="px-1 pb-1.5 border-b" style={{ borderColor: 'var(--yesson-border)' }}>
            <input
              data-testid="property-menu-rename-input"
              value={nameDraft}
              disabled={isLocked}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitName();
                  onOpenChange(false);
                }
              }}
              className="h-7 w-full rounded-[6px] border px-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-[#2383e2] disabled:opacity-50"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <button
            type="button"
            data-testid="property-menu-edit-btn"
            disabled={isLocked}
            onClick={() => setPane('edit')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer disabled:opacity-40"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 opacity-70" />
              {t('automations.editProperty')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t(`databases.propertyType.${property.type}`)}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          {property.type === 'formula' && onEditFormula && (
            <button
              type="button"
              data-testid="property-menu-formula-btn"
              onClick={() => {
                onOpenChange(false);
                onEditFormula();
              }}
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
            >
              <Sigma className="h-3.5 w-3.5 opacity-70" />
              {t('databases.editFormula')}
            </button>
          )}

          {columnContext && (
            <>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
              <button
                type="button"
                data-testid="property-menu-sort-asc"
                onClick={() => {
                  columnContext.onSort('ascending');
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <ArrowUpAZ className="h-3.5 w-3.5 opacity-70" />
                {t('databases.sortAscending')}
              </button>
              <button
                type="button"
                data-testid="property-menu-sort-desc"
                onClick={() => {
                  columnContext.onSort('descending');
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <ArrowDownAZ className="h-3.5 w-3.5 opacity-70" />
                {t('databases.sortDescending')}
              </button>
              <button
                type="button"
                data-testid="property-menu-filter-btn"
                onClick={() => {
                  columnContext.onFilter();
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <Filter className="h-3.5 w-3.5 opacity-70" />
                {t('databases.filter')}
              </button>
              <button
                type="button"
                data-testid="property-menu-group-btn"
                onClick={() => {
                  columnContext.onGroup();
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 opacity-70" />
                {t('common.group')}
              </button>
              <button
                type="button"
                data-testid="property-menu-calc-btn"
                onClick={() => setPane('calculate')}
                className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Calculator className="h-3.5 w-3.5 opacity-70" />
                  {t('databases.calculate')}
                </span>
                <span
                  className="flex items-center gap-1 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t(`databases.calculation.${columnContext.calculation}`)}
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>

              <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

              <button
                type="button"
                data-testid="property-menu-freeze-btn"
                onClick={() => {
                  columnContext.onToggleFreeze();
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5 opacity-70" />
                {columnContext.isFrozen
                  ? t('databases.unfreezeColumns')
                  : t('databases.freezeUpToColumn')}
              </button>

              <div className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px]">
                <span className="flex items-center gap-2">
                  <WrapText className="h-3.5 w-3.5 opacity-70" />
                  {t('databases.wrapInView')}
                </span>
                <Switch
                  data-testid="property-menu-wrap-toggle"
                  ariaLabel={t('databases.wrapColumn')}
                  checked={columnContext.isWrapped}
                  onCheckedChange={() => columnContext.onToggleWrap()}
                />
              </div>

              {!property.isPrimary && (
                <button
                  type="button"
                  data-testid="property-menu-hide-btn"
                  onClick={() => {
                    columnContext.onHideInView();
                    onOpenChange(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                >
                  <EyeOff className="h-3.5 w-3.5 opacity-70" />
                  {t('databases.hideInView')}
                </button>
              )}

              {!isLocked && (
                <>
                  <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
                  {!property.isPrimary && (
                    <button
                      type="button"
                      data-testid="property-menu-insert-left"
                      onClick={() => {
                        columnContext.onInsertLeft();
                        onOpenChange(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                    >
                      <ArrowLeftToLine className="h-3.5 w-3.5 opacity-70" />
                      {t('databases.insertLeft')}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="property-menu-insert-right"
                    onClick={() => {
                      columnContext.onInsertRight();
                      onOpenChange(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                  >
                    <ArrowRightToLine className="h-3.5 w-3.5 opacity-70" />
                    {t('databases.insertRight')}
                  </button>
                </>
              )}
            </>
          )}

          {!property.isPrimary && !isLocked && (
            <>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
              <button
                type="button"
                data-testid="property-menu-duplicate-btn"
                onClick={() => {
                  onDuplicateProperty();
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 opacity-70" />
                {t('databases.duplicateProperty')}
              </button>

              {!confirmDelete ? (
                <button
                  type="button"
                  data-testid="property-menu-delete-btn"
                  onClick={() => setConfirmDelete(true)}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-danger)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('databases.deleteProperty')}
                </button>
              ) : (
                <div
                  className="mt-1 rounded-[6px] border p-2 space-y-1.5"
                  style={{
                    borderColor: 'var(--yesson-danger)',
                    backgroundColor: 'var(--yesson-danger-bg)',
                  }}
                >
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--yesson-danger)' }}
                  >
                    {t('databases.deleteName', { name: property.name })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="property-menu-confirm-delete-btn"
                      onClick={() => {
                        onDeleteProperty();
                        onOpenChange(false);
                      }}
                      className="flex-1 rounded-[5px] px-2 py-1 text-[11px] font-medium hover:brightness-95 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--yesson-danger)',
                        color: 'var(--yesson-bg)',
                      }}
                    >
                      {t('databases.confirmDelete')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-[5px] px-2 py-1 text-[11px] yesson-hover cursor-pointer"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {pane === 'calculate' && columnContext && (
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => setPane('root')}
            className="mb-1 flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            {t('databases.calculate')}
          </button>
          {availableCalcs.map((calc) => (
            <button
              key={calc}
              type="button"
              onClick={() => {
                columnContext.onSetCalculation(calc);
                onOpenChange(false);
              }}
              className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
              style={{
                backgroundColor:
                  columnContext.calculation === calc ? 'var(--yesson-bg-active)' : undefined,
              }}
            >
              <span>{t(`databases.calculation.${calc}`)}</span>
              {columnContext.calculation === calc && (
                <span style={{ color: 'var(--yesson-accent)' }}>✓</span>
              )}
            </button>
          ))}
        </div>
      )}

      {pane === 'edit' && (
        <div className="space-y-2.5 p-1">
          <button
            type="button"
            onClick={() => setPane('root')}
            className="flex w-full items-center gap-1.5 rounded-[6px] px-1.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t('automations.editProperty')}
          </button>

          {/* Type switcher */}
          {!property.isPrimary && (
            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('search.type')}
              </div>
              <Select
                data-testid="property-menu-type-select"
                ariaLabel={t('databases.propertyType')}
                value={property.type}
                onValueChange={(nextType) => onUpdateProperty({ type: nextType as PropertyType })}
                options={CHANGEABLE_TYPES.map((type) => ({
                  value: type,
                  label: t(`databases.propertyType.${type}`),
                }))}
                className="w-full"
              />
            </div>
          )}

          {/* Number config */}
          {property.type === 'number' && (
            <div className="space-y-2">
              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.numberFormat')}
                </div>
                <Select
                  data-testid="property-number-format-select"
                  ariaLabel={t('databases.numberFormat')}
                  value={numCfg.format}
                  onValueChange={(fmt) => onUpdateProperty({ config: { format: fmt } })}
                  options={[
                    { value: 'number', label: t('databases.propertyType.number') },
                    { value: 'number_with_commas', label: t('databases.numberWithCommas') },
                    { value: 'percent', label: t('databases.percent') },
                    { value: 'dollar', label: t('databases.usDollar') },
                    { value: 'euro', label: t('databases.euro') },
                    { value: 'pound', label: t('databases.pound') },
                    { value: 'yen', label: t('databases.yen') },
                    { value: 'vnd', label: t('databases.vnd') },
                  ]}
                  className="w-full"
                />
              </div>
              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.showAs')}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(['plain', 'bar', 'ring'] as const).map((disp) => (
                    <button
                      key={disp}
                      type="button"
                      data-testid={`property-number-display-${disp}`}
                      onClick={() => onUpdateProperty({ config: { display: disp } })}
                      className="rounded-[6px] border py-1 text-xs capitalize cursor-pointer"
                      style={{
                        borderColor:
                          numCfg.display === disp ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                        backgroundColor:
                          numCfg.display === disp
                            ? 'var(--yesson-accent-subtle)'
                            : 'var(--yesson-bg)',
                        color:
                          numCfg.display === disp ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                      }}
                    >
                      {disp === 'plain' ? t('databases.propertyType.number') : disp}
                    </button>
                  ))}
                </div>
              </div>
              {numCfg.display !== 'plain' && (
                <div className="space-y-1">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('databases.divideBy')}
                  </div>
                  <input
                    type="number"
                    min={1}
                    value={numCfg.divide_by ?? 100}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n > 0) {
                        onUpdateProperty({ config: { divide_by: n } });
                      }
                    }}
                    className="h-7 w-full rounded-[6px] border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-border-strong)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Relation target */}
          {property.type === 'relation' && (
            <div className="space-y-1">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.relatedTo')}
              </div>
              <Select
                data-testid="property-relation-target-select"
                ariaLabel={t('databases.relatedCollection')}
                value={String(property.config['target_collection_id'] ?? collection.id)}
                onValueChange={(colId) =>
                  onUpdateProperty({ config: { target_collection_id: colId } })
                }
                options={Object.values(allCollections).map((c) => ({
                  value: c.id,
                  label: c.title || t('databases.untitledDatabase'),
                }))}
                className="w-full"
              />
            </div>
          )}

          {/* Button property configuration (BUG-027) */}
          {property.type === 'button' &&
            (() => {
              const parsedBtn = ButtonPropertyConfigSchema.safeParse(property.config ?? {});
              const btnCfg = parsedBtn.success
                ? parsedBtn.data
                : { label: property.name || 'Click me', icon: '⚡', actions: [] };
              return (
                <div data-testid="property-button-config" className="space-y-2.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    <div className="space-y-1">
                      <label
                        className="block text-[11px] font-medium"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('share.icon')}
                      </label>
                      <input
                        data-testid="button-prop-icon-input"
                        disabled={isLocked}
                        value={btnCfg.icon ?? '⚡'}
                        onChange={(e) =>
                          onUpdateProperty({
                            config: {
                              ...btnCfg,
                              icon: e.target.value,
                            },
                          })
                        }
                        className="h-7 w-full rounded-[6px] border px-1.5 text-center text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                        style={{
                          backgroundColor: 'var(--yesson-bg)',
                          borderColor: 'var(--yesson-border-strong)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <div className="col-span-3 space-y-1">
                      <label
                        className="block text-[11px] font-medium"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('databases.buttonLabel')}
                      </label>
                      <input
                        data-testid="button-prop-label-input"
                        disabled={isLocked}
                        value={btnCfg.label}
                        onChange={(e) =>
                          onUpdateProperty({
                            config: {
                              ...btnCfg,
                              label: e.target.value,
                            },
                          })
                        }
                        placeholder={t('databases.clickMe')}
                        className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                        style={{
                          backgroundColor: 'var(--yesson-bg)',
                          borderColor: 'var(--yesson-border-strong)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                  </div>

                  <ButtonActionEditor
                    collection={collection}
                    allCollections={Object.values(allCollections)}
                    actions={btnCfg.actions}
                    disabled={isLocked}
                    onChange={(nextActions) =>
                      onUpdateProperty({
                        config: {
                          ...btnCfg,
                          actions: nextActions,
                        },
                      })
                    }
                  />
                </div>
              );
            })()}

          {/* Select / Multi-select / Status Options Editor */}
          {(property.type === 'select' ||
            property.type === 'multi_select' ||
            property.type === 'status') && (
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.optionsCount', { count: options.length })}
              </div>
              <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                {options.map((opt) => {
                  const cls = OPTION_COLOR_CLASSES[opt.color];
                  const isEditing = editingOptId === opt.id;
                  return (
                    <div
                      key={opt.id}
                      className="rounded-[6px] border p-1.5 space-y-1"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        {isEditing ? (
                          <input
                            autoFocus
                            value={editingOptName}
                            onChange={(e) => setEditingOptName(e.target.value)}
                            onBlur={() => {
                              if (editingOptName.trim()) {
                                onUpdateSelectOption(opt.id, { name: editingOptName.trim() });
                              }
                              setEditingOptId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (editingOptName.trim()) {
                                  onUpdateSelectOption(opt.id, { name: editingOptName.trim() });
                                }
                                setEditingOptId(null);
                              }
                            }}
                            className="h-6 flex-1 rounded border px-1.5 text-xs focus:outline-none"
                            style={{
                              backgroundColor: 'var(--yesson-bg)',
                              borderColor: 'var(--yesson-accent)',
                              color: 'var(--yesson-text)',
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingOptId(opt.id);
                              setEditingOptName(opt.name);
                            }}
                            className={`rounded px-2 py-0.5 text-xs font-medium cursor-pointer ${cls.bg} ${cls.text}`}
                          >
                            {opt.name}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={t('databases.deleteOptionName', { name: opt.name })}
                          onClick={() => onDeleteSelectOption(opt.id)}
                          className="rounded p-1 yesson-hover cursor-pointer"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1">
                        {ALL_OPTION_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-label={t('databases.colorC', { c })}
                            onClick={() => onUpdateSelectOption(opt.id, { color: c })}
                            className={`h-3.5 w-3.5 rounded-full cursor-pointer ${OPTION_COLOR_CLASSES[c].dot} ${
                              opt.color === c
                                ? 'ring-2 ring-offset-1 ring-[#2383e2]'
                                : 'opacity-70 hover:opacity-100'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-1 pt-1">
                <input
                  value={newOptionDraft}
                  onChange={(e) => setNewOptionDraft(e.target.value)}
                  placeholder={t('databases.addOption')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newOptionDraft.trim()) {
                      onAddSelectOption(newOptionDraft.trim(), 'blue');
                      setNewOptionDraft('');
                    }
                  }}
                  className="h-7 flex-1 rounded-[6px] border px-2 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border-strong)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newOptionDraft.trim()) return;
                    onAddSelectOption(newOptionDraft.trim(), 'blue');
                    setNewOptionDraft('');
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-[6px] cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}
