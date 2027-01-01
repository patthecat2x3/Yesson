import type { PageVerification, VerificationPreset } from '@yesson/contracts';
import { Button, Popover, Select } from '@yesson/ui';
import { BadgeCheck, CalendarClock, ShieldAlert, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatMediumDate } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../types/inbox';

export interface WikiVerificationPopoverProps {
  verification: PageVerification | null;
  people: readonly WorkspacePerson[];
  currentUser?: WorkspacePerson | undefined;
  canEdit?: boolean;
  /** Controlled open state (e.g. triggered from PageMenu "Verify page") */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onVerify: (input: {
    ownerId: string;
    ownerName: string;
    preset: VerificationPreset;
    expiresAt: string | null;
  }) => void;
  onUnverify: () => void;
}

function defaultCustomDateInput(): string {
  const d = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function WikiVerificationPopover({
  verification,
  people,
  currentUser,
  canEdit = true,
  open: controlledOpen,
  onOpenChange,
  onVerify,
  onUnverify,
}: WikiVerificationPopoverProps) {
  const { formatPrefs, t } = useI18n();
  const formatDateOrIndefinite = (iso: string | null): string =>
    iso ? formatMediumDate(iso, formatPrefs) : t('wiki.indefinite');
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const fallbackOwnerId = currentUser?.id ?? people[0]?.id ?? 'person-alex';
  const [ownerId, setOwnerId] = useState<string>(verification?.owner_id ?? fallbackOwnerId);
  const [preset, setPreset] = useState<VerificationPreset>(verification?.preset ?? '90_days');
  const [customDate, setCustomDate] = useState<string>(
    verification?.expires_at ? verification.expires_at.slice(0, 10) : defaultCustomDateInput(),
  );

  useEffect(() => {
    if (open) {
      setOwnerId(verification?.owner_id ?? fallbackOwnerId);
      setPreset(verification?.preset ?? '90_days');
      setCustomDate(
        verification?.expires_at ? verification.expires_at.slice(0, 10) : defaultCustomDateInput(),
      );
    }
  }, [open, verification, fallbackOwnerId]);

  const isExpired = verification?.status === 'expired';
  const ownerPerson = people.find((p) => p.id === (verification?.owner_id ?? ownerId));
  const ownerDisplay =
    verification?.owner_name ?? ownerPerson?.name ?? currentUser?.name ?? t('wiki.workspaceMember');

  const handleSave = () => {
    const chosenOwner = people.find((p) => p.id === ownerId);
    let expiresAt: string | null = null;
    if (preset === '90_days') {
      expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    } else if (preset === 'custom') {
      const parsed = new Date(`${customDate}T23:59:59.000Z`);
      expiresAt = Number.isNaN(parsed.getTime())
        ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
        : parsed.toISOString();
    }
    onVerify({
      ownerId,
      ownerName: chosenOwner?.name ?? currentUser?.name ?? t('common.owner'),
      preset,
      expiresAt,
    });
    setOpen(false);
  };

  if (!verification && !open) {
    return null;
  }

  return (
    <div className="mb-1.5 inline-flex items-center">
      <button
        ref={anchorRef}
        type="button"
        data-testid="wiki-verification-badge"
        data-status={verification ? verification.status : 'unverified'}
        onClick={() => setOpen(!open)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
          !verification ? 'border-dashed opacity-75 hover:opacity-100' : ''
        }`}
        style={
          !verification
            ? { borderColor: 'var(--yesson-border)' }
            : isExpired
              ? {
                  borderColor: 'var(--yesson-status-warn-border)',
                  backgroundColor: 'var(--yesson-status-warn-bg)',
                  color: 'var(--yesson-status-warn-fg)',
                }
              : {
                  borderColor: 'var(--yesson-status-ok-border)',
                  backgroundColor: 'var(--yesson-status-ok-bg)',
                  color: 'var(--yesson-status-ok-fg)',
                }
        }
      >
        {isExpired ? <ShieldAlert size={13} /> : <BadgeCheck size={13} />}
        <span>
          {!verification
            ? t('common.verifyPage')
            : isExpired
              ? t('wiki.verificationExpired')
              : t('wiki.verified')}
        </span>
        {verification && (
          <span className="opacity-75 font-normal">
            · {ownerDisplay}
            {verification.expires_at
              ? t('wiki.untilExpiresAt', {
                  expires_at: formatDateOrIndefinite(verification.expires_at),
                })
              : ''}
          </span>
        )}
      </button>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        side="bottom"
        align="start"
        sideOffset={6}
        data-testid="wiki-verification-popover"
        ariaLabel={t('wiki.wikiVerification')}
        className="w-[310px] p-3.5 space-y-3 text-xs"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold text-[13px] flex items-center gap-1.5">
              {isExpired ? (
                <ShieldAlert size={14} style={{ color: 'var(--yesson-status-warn-fg)' }} />
              ) : (
                <BadgeCheck size={14} style={{ color: 'var(--yesson-status-ok-fg)' }} />
              )}
              <span>{verification ? t('common.wikiVerification') : t('wiki.verifyThisPage')}</span>
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('wiki.markTrustedDocumentationWithAnOwner')}
            </p>
          </div>
        </div>

        {verification && (
          <div
            className="rounded-md border px-2.5 py-2 text-[11px] space-y-1"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--yesson-text-muted)' }}>{t('wiki.verifiedOn')}</span>
              <span className="font-medium">
                {formatDateOrIndefinite(verification.verified_at)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--yesson-text-muted)' }}>{t('wiki.expires')}</span>
              <span className="font-medium">{formatDateOrIndefinite(verification.expires_at)}</span>
            </div>
          </div>
        )}

        <div className="space-y-1">
          <label
            className="block text-[11px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('wiki.verificationOwner')}
          </label>
          <Select
            data-testid="wiki-verify-owner-select"
            ariaLabel={t('wiki.verificationOwner')}
            disabled={!canEdit}
            value={ownerId}
            onValueChange={setOwnerId}
            options={people.map((person) => ({
              value: person.id,
              label: person.name,
            }))}
          />
        </div>

        <div className="space-y-1">
          <label
            className="block text-[11px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('wiki.expiration')}
          </label>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: '90_days', label: t('retention.dDays', { d: 90 }) },
                { id: 'custom', label: t('common.custom') },
                { id: 'indefinite', label: t('wiki.indefinite') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!canEdit}
                data-testid={`wiki-verify-preset-${opt.id}`}
                onClick={() => setPreset(opt.id)}
                className={`rounded-[6px] border px-2 py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
                  preset === opt.id
                    ? 'border-[#2383e2] bg-[#2383e2]/12 text-[#2383e2]'
                    : 'yesson-hover'
                }`}
                style={{
                  borderColor: preset === opt.id ? undefined : 'var(--yesson-border)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {preset === 'custom' && (
          <div className="space-y-1">
            <label
              className="flex items-center gap-1 text-[11px] font-medium"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <CalendarClock size={12} />
              <span>{t('wiki.expiryDate')}</span>
            </label>
            <input
              type="date"
              data-testid="wiki-verify-custom-date"
              disabled={!canEdit}
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              className="w-full rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
            />
          </div>
        )}

        {canEdit && (
          <div className="flex items-center justify-between gap-2 pt-1">
            {verification ? (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                data-testid="wiki-unverify-btn"
                onClick={() => {
                  onUnverify();
                  setOpen(false);
                }}
              >
                <Trash2 size={12} className="mr-1" />
                {t('common.remove')}
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="primary"
              size="sm"
              type="button"
              data-testid="wiki-verify-save-btn"
              onClick={handleSave}
            >
              {verification ? t('wiki.reVerify') : t('common.verifyPage')}
            </Button>
          </div>
        )}
      </Popover>
    </div>
  );
}
