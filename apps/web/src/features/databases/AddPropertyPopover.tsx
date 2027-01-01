import type { PropertyType } from '@yesson/contracts';
import { Popover } from '@yesson/ui';
import {
  AlignLeft,
  ArrowUpRight,
  Calendar,
  CheckSquare,
  ChevronDownCircle,
  CircleDot,
  Clock,
  Hash,
  KeyRound,
  Link2,
  ListChecks,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  Search,
  Sigma,
  User,
  Zap,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useMemo, useState } from 'react';
import { PROPERTY_TYPE_LABELS } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export interface AddPropertyPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  onSelectType: (type: PropertyType, name: string) => void;
  'data-testid'?: string;
}

const PROPERTY_GROUPS: Array<{
  label: MessageKey;
  items: Array<{ type: PropertyType; icon: ReactNode }>;
}> = [
  {
    label: 'databases.basic',
    items: [
      { type: 'text', icon: <AlignLeft className="h-3.5 w-3.5" /> },
      { type: 'number', icon: <Hash className="h-3.5 w-3.5" /> },
      { type: 'select', icon: <ChevronDownCircle className="h-3.5 w-3.5" /> },
      { type: 'multi_select', icon: <ListChecks className="h-3.5 w-3.5" /> },
      { type: 'status', icon: <CircleDot className="h-3.5 w-3.5" /> },
      { type: 'date', icon: <Calendar className="h-3.5 w-3.5" /> },
      { type: 'person', icon: <User className="h-3.5 w-3.5" /> },
      { type: 'files', icon: <Paperclip className="h-3.5 w-3.5" /> },
      { type: 'checkbox', icon: <CheckSquare className="h-3.5 w-3.5" /> },
      { type: 'url', icon: <Link2 className="h-3.5 w-3.5" /> },
      { type: 'email', icon: <Mail className="h-3.5 w-3.5" /> },
      { type: 'phone', icon: <Phone className="h-3.5 w-3.5" /> },
      { type: 'place', icon: <MapPin className="h-3.5 w-3.5" /> },
    ],
  },
  {
    label: 'databases.advanced',
    items: [
      { type: 'formula', icon: <Sigma className="h-3.5 w-3.5" /> },
      { type: 'relation', icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
      { type: 'rollup', icon: <Search className="h-3.5 w-3.5" /> },
      { type: 'button', icon: <Zap className="h-3.5 w-3.5" /> },
      { type: 'unique_id', icon: <KeyRound className="h-3.5 w-3.5" /> },
      { type: 'created_time', icon: <Clock className="h-3.5 w-3.5" /> },
      { type: 'created_by', icon: <User className="h-3.5 w-3.5" /> },
      { type: 'last_edited_time', icon: <Clock className="h-3.5 w-3.5" /> },
      { type: 'last_edited_by', icon: <User className="h-3.5 w-3.5" /> },
    ],
  },
];

export function AddPropertyPopover({
  open,
  onOpenChange,
  anchorRef,
  onSelectType,
  'data-testid': testId = 'add-property-popover',
}: AddPropertyPopoverProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [customName, setCustomName] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return PROPERTY_GROUPS;
    return PROPERTY_GROUPS.map((grp) => ({
      ...grp,
      items: grp.items.filter(
        (it) =>
          PROPERTY_TYPE_LABELS[it.type].toLowerCase().includes(q) ||
          t(`databases.propertyType.${it.type}`).toLowerCase().includes(q) ||
          it.type.toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [search, t]);

  const flatItems = useMemo(() => filteredGroups.flatMap((g) => g.items), [filteredGroups]);

  useEffect(() => {
    setActiveIdx(0);
  }, [search, open]);

  const commitSelection = (type: PropertyType) => {
    onSelectType(type, customName.trim() || PROPERTY_TYPE_LABELS[type]);
    setSearch('');
    setCustomName('');
    setActiveIdx(0);
    onOpenChange(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (flatItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatItems[activeIdx] ?? flatItems[0];
      if (target) commitSelection(target.type);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSearch('');
          setCustomName('');
        }
        onOpenChange(next);
      }}
      anchorRef={anchorRef}
      side="bottom"
      align="start"
      data-testid={testId}
      ariaLabel={t('automations.addProperty')}
      className="w-[260px] p-1.5 overflow-y-auto"
    >
      <div
        onKeyDown={handleKeyDown}
        className="space-y-1.5 px-1 pb-1.5 border-b"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <input
          autoFocus
          data-testid="add-property-name-input"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder={t('databases.propertyNameOptional')}
          className="yesson-input-shell h-7 w-full rounded-[6px] border px-2 text-xs outline-none"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border-strong)',
            color: 'var(--yesson-text)',
          }}
        />
        <div
          className="yesson-input-shell relative flex items-center rounded-[6px] border"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <Search
            className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--yesson-text-muted)' }}
          />
          <input
            data-testid="add-property-type-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('databases.searchPropertyType')}
            className="h-7 w-full bg-transparent pl-7 pr-2 text-xs outline-none"
            style={{
              color: 'var(--yesson-text)',
            }}
          />
        </div>
      </div>

      <div className="mt-1 max-h-[300px] overflow-y-auto space-y-2">
        {(() => {
          let runningIdx = 0;
          return filteredGroups.map((grp) => (
            <div key={grp.label}>
              <div
                className="px-2 py-0.5 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t(grp.label)}
              </div>
              <div className="space-y-0.5">
                {grp.items.map((item) => {
                  const idx = runningIdx++;
                  const isHighlighted = idx === activeIdx;
                  return (
                    <button
                      key={item.type}
                      type="button"
                      data-testid={`add-property-type-${item.type}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => commitSelection(item.type)}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] yesson-hover cursor-pointer"
                      style={{
                        color: 'var(--yesson-text)',
                        backgroundColor: isHighlighted ? 'var(--yesson-bg-hover)' : undefined,
                      }}
                    >
                      <span style={{ color: 'var(--yesson-text-muted)' }}>{item.icon}</span>
                      <span className="truncate">{t(`databases.propertyType.${item.type}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ));
        })()}
        {filteredGroups.length === 0 && (
          <div
            className="px-2 py-4 text-center text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('databases.noMatchingPropertyTypes')}
          </div>
        )}
      </div>
    </Popover>
  );
}
