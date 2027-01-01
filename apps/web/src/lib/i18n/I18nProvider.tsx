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
  t: Translate;
  /** Localizes fixed English text received from shared contracts or the server. */
  tSource: (source: string) => string;
}

function createI18nValue(
  formatPrefs: FormatPreferences,
  startOfWeek: StartOfWeek,
): I18nContextValue {
  return {
    locale: formatPrefs.locale,
    timezone: formatPrefs.timezone,
    startOfWeek,
    formatPrefs,
    t: (key, params) => translate(formatPrefs.locale, key, params),
    tSource: (source) => translateSource(formatPrefs.locale, source),
  };
}

const I18nContext = createContext<I18nContextValue>(
  createI18nValue(DEFAULT_FORMAT_PREFERENCES, DEFAULT_START_OF_WEEK),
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
  const value = useMemo(
    () => createI18nValue(formatPrefs, startOfWeek),
    [formatPrefs, startOfWeek],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
