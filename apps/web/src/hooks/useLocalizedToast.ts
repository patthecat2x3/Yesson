import { useToast } from '@yesson/ui';
import { useCallback, useRef } from 'react';
import { useI18n } from '../lib/i18n/I18nProvider';
import { localizeNotice } from '../lib/i18n/translate';

type PushToast = ReturnType<typeof useToast>['pushToast'];

/**
 * `pushToast` that localizes app-written English text when it is shown. Its identity does not
 * depend on the language, so it is safe in effect dependencies.
 */
export function useLocalizedToast(): { pushToast: PushToast } {
  const { pushToast } = useToast();
  const { locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const pushLocalizedToast = useCallback<PushToast>(
    (input) =>
      pushToast({
        ...input,
        message: localizeNotice(localeRef.current, input.message),
        ...(input.action
          ? {
              action: {
                ...input.action,
                label: localizeNotice(localeRef.current, input.action.label),
              },
            }
          : {}),
      }),
    [pushToast],
  );

  return { pushToast: pushLocalizedToast };
}
