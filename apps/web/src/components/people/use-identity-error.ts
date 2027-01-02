import { useCallback } from 'react';
import { IdentityApiError } from '../../lib/identity-api';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  already_member: 'people.error.alreadyMember',
  avatar_upload_failed: 'people.error.avatarUploadFailed',
  last_workspace_owner: 'people.error.lastOwner',
  user_not_registered: 'people.error.notRegistered',
};

/** Describes a failed identity request in the user's language. */
export function useIdentityErrorText(): (err: unknown) => string {
  const { t, tSource } = useI18n();
  return useCallback(
    (err) => {
      const key = err instanceof IdentityApiError && err.reason ? REASON_KEYS[err.reason] : null;
      if (key) return t(key);
      if (err instanceof IdentityApiError && err.status === 403) return t('people.error.forbidden');
      return err instanceof Error ? tSource(err.message) : t('people.error.generic');
    },
    [t, tSource],
  );
}
