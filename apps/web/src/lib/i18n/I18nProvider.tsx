import { type UiLabels, UiLabelsProvider } from '@yesson/ui';
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { useUserPreferences } from '../../hooks/useUserPreferences';
import { resolveLocale } from './locales';
import { translate, translateSource } from './translate';
import {
  DEFAULT_FORMAT_PREFERENCES,
  DEFAULT_START_OF_WEEK,
  type FormatPreferences,
  type StartOfWeek,
  type SupportedLocale,
  type Translate,
} from './types';

export interface I18nContextValue {
  locale: SupportedLocale;
  timezone: string;
  startOfWeek: StartOfWeek;
  /** Pass to any formatter in `./formatters`. Stable until language or time zone changes. */
  formatPrefs: FormatPreferences;
  /** Stable until the language changes, like `tSource`. */
  t: Translate;
  /** Localizes fixed English text received from shared contracts or the server. */
  tSource: (source: string) => string;
}

function createTranslators(locale: SupportedLocale): Pick<I18nContextValue, 't' | 'tSource'> {
  return {
    t: (key, params) => translate(locale, key, params),
    tSource: (source) => translateSource(locale, source),
  };
}

function createI18nValue(
  formatPrefs: FormatPreferences,
  startOfWeek: StartOfWeek,
  translators: Pick<I18nContextValue, 't' | 'tSource'>,
): I18nContextValue {
  return {
    locale: formatPrefs.locale,
    timezone: formatPrefs.timezone,
    startOfWeek,
    formatPrefs,
    ...translators,
  };
}

const I18nContext = createContext<I18nContextValue>(
  createI18nValue(
    DEFAULT_FORMAT_PREFERENCES,
    DEFAULT_START_OF_WEEK,
    createTranslators(DEFAULT_FORMAT_PREFERENCES.locale),
  ),
);

export function I18nProvider({ children }: { children?: ReactNode }) {
  const { prefs } = useUserPreferences();
  const { language, timezone, startOfWeek } = prefs;

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const formatPrefs = useMemo<FormatPreferences>(
    () => ({ locale: resolveLocale(language), timezone }),
    [language, timezone],
  );
  const translators = useMemo(() => createTranslators(formatPrefs.locale), [formatPrefs.locale]);
  const value = useMemo(
    () => createI18nValue(formatPrefs, startOfWeek, translators),
    [formatPrefs, startOfWeek, translators],
  );

  const { t } = translators;
  const uiLabels = useMemo<UiLabels>(
    () => ({
      command: t('common.command'),
      copied: t('common.copied'),
      copy: t('common.copy'),
      dialog: t('common.dialog'),
      dismissNotification: t('common.dismissNotification'),
      menu: t('common.menu'),
      moreInformation: t('common.moreInformation'),
      options: t('common.options'),
      selectPlaceholder: t('common.selectPlaceholder'),
      submenu: t('common.submenu'),
    }),
    [t],
  );

  return (
    <I18nContext.Provider value={value}>
      <UiLabelsProvider labels={uiLabels}>{children}</UiLabelsProvider>
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
