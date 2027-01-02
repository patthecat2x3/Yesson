import type { User } from '@yesson/contracts';
import { Button, Callout, Input, SettingRow } from '@yesson/ui';
import { useEffect, useRef, useState } from 'react';
import { updateCurrentUserProfile, uploadCurrentUserAvatar } from '../../lib/identity-api';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { useIdentityErrorText } from './use-identity-error';

export interface SignedInProfileRowsProps {
  user: User;
  workspaceId: string;
  onProfileUpdated: (user: User) => void;
}

/** Display name and photo of the signed-in account, saved on the server. */
export function SignedInProfileRows({
  user,
  workspaceId,
  onProfileUpdated,
}: SignedInProfileRowsProps) {
  const { t } = useI18n();
  const describeError = useIdentityErrorText();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [nameDraft, setNameDraft] = useState(user.name);
  const [pending, setPending] = useState<'name' | 'avatar' | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setNameDraft(user.name), [user.name]);

  const save = async (kind: 'name' | 'avatar', action: () => Promise<User>) => {
    setPending(kind);
    setSaved(false);
    setError(null);
    try {
      onProfileUpdated(await action());
      if (kind === 'name') setSaved(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(null);
    }
  };

  const trimmedName = nameDraft.trim();
  const canSaveName = pending === null && trimmedName.length > 0 && trimmedName !== user.name;

  return (
    <>
      <SettingRow
        title={t('people.photo')}
        description={t('people.photoDescription')}
        control={
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="hidden"
              aria-label={t('people.uploadPhoto')}
              data-testid="profile-avatar-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void save('avatar', () => uploadCurrentUserAvatar(file, workspaceId));
              }}
            />
            {user.avatar_url && (
              <Button
                size="md"
                variant="ghost"
                data-testid="profile-avatar-remove-btn"
                disabled={pending !== null}
                onClick={() =>
                  void save('avatar', () => updateCurrentUserProfile({ avatar_url: null }))
                }
              >
                {t('common.remove')}
              </Button>
            )}
            <Button
              size="md"
              variant="secondary"
              data-testid="profile-avatar-upload-btn"
              disabled={pending !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              {pending === 'avatar' ? t('people.saving') : t('people.uploadPhoto')}
            </Button>
          </div>
        }
      />
      <SettingRow
        title={t('settings.displayName')}
        description={t('people.displayNameDescription')}
        align="start"
      >
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSaveName)
              void save('name', () => updateCurrentUserProfile({ name: trimmedName }));
          }}
        >
          <Input
            inputSize="md"
            data-testid="profile-name-input"
            aria-label={t('settings.displayName')}
            value={nameDraft}
            maxLength={200}
            onChange={(e) => {
              setNameDraft(e.target.value);
              setSaved(false);
            }}
            placeholder={t('settings.yourName')}
            className="max-w-[260px]"
          />
          <Button
            type="submit"
            size="md"
            variant="secondary"
            data-testid="profile-name-save-btn"
            disabled={!canSaveName}
          >
            {pending === 'name'
              ? t('people.saving')
              : saved && trimmedName === user.name
                ? t('settings.saved')
                : t('common.save')}
          </Button>
        </form>
      </SettingRow>
      {error && (
        <div className="py-3" role="alert">
          <Callout variant="critical" data-testid="profile-error">
            {error}
          </Callout>
        </div>
      )}
    </>
  );
}
