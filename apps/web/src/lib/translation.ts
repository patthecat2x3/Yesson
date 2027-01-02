import {
  isUuidV7,
  type TestTranslationConnectionRequest,
  type TestTranslationConnectionResponse,
  TRANSLATION_MAX_SEGMENT_CHARS,
  TRANSLATION_MAX_SEGMENTS,
  TRANSLATION_MAX_TOTAL_CHARS,
  TRANSLATION_TARGET_LOCALES,
  type TranslateContentResponse,
  type TranslationTargetLocale,
  type UpdateWorkspaceTranslationConfigRequest,
  type WorkspaceTranslationConfig,
  WorkspaceTranslationConfigSchema,
} from '@yesson/contracts';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useI18n } from './i18n/I18nProvider';
import type { MessageKey } from './i18n/types';
import { IdentityApiError, requestJson } from './identity-api';

const translationPath = (workspaceId: string, action: 'config' | 'test' | 'translate') =>
  `/workspaces/${encodeURIComponent(workspaceId)}/translation/${action}`;

// --- Settings of the open workspace ------------------------------------------

/** `null` until the server has answered, and while not connected: translation is then hidden. */
let activeConfig: WorkspaceTranslationConfig | null = null;
const listeners = new Set<() => void>();

function setActiveConfig(config: WorkspaceTranslationConfig | null): void {
  activeConfig = config;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Settings of the open workspace, or `null` when they are not known. */
export function useTranslationConfig(): WorkspaceTranslationConfig | null {
  return useSyncExternalStore(
    subscribe,
    () => activeConfig,
    () => null,
  );
}

export async function getTranslationConfig(
  workspaceId: string,
): Promise<WorkspaceTranslationConfig> {
  return WorkspaceTranslationConfigSchema.parse(
    await requestJson('GET', translationPath(workspaceId, 'config')),
  );
}

const CONFIG_REFRESH_MS = 5 * 60_000;
const CONFIG_MIN_AGE_MS = 30_000;

/** Keeps the settings of the open workspace in step with the server while connected to one. */
export function useTranslationConfigSync(workspaceId: string, connected: boolean): void {
  useEffect(() => {
    setActiveConfig(null);
    if (!connected || !isUuidV7(workspaceId)) return;
    let cancelled = false;
    let lastRun = 0;
    const run = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastRun < CONFIG_MIN_AGE_MS) return;
      lastRun = Date.now();
      const before = activeConfig;
      void getTranslationConfig(workspaceId)
        .then((config) => {
          // Settings saved here while this request was on its way are newer.
          if (!cancelled && activeConfig === before) setActiveConfig(config);
        })
        .catch((err: unknown) => {
          // Offline: the last known settings stay. Refused: this person may not use translation.
          if (!cancelled && err instanceof IdentityApiError && err.status > 0) {
            setActiveConfig(null);
          }
        });
    };
    run();
    const timer = window.setInterval(run, CONFIG_REFRESH_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      setActiveConfig(null);
    };
  }, [connected, workspaceId]);
}

export async function saveTranslationConfig(
  workspaceId: string,
  input: UpdateWorkspaceTranslationConfigRequest,
): Promise<WorkspaceTranslationConfig> {
  const saved = WorkspaceTranslationConfigSchema.parse(
    await requestJson('PUT', translationPath(workspaceId, 'config'), input),
  );
  if (!activeConfig || activeConfig.workspace_id === workspaceId) setActiveConfig(saved);
  return saved;
}

export function testTranslationConnection(
  workspaceId: string,
  input: TestTranslationConnectionRequest,
): Promise<TestTranslationConnectionResponse> {
  return requestJson('POST', translationPath(workspaceId, 'test'), input);
}

// --- Translating -------------------------------------------------------------

/** Splits text that is too long for one request, at spaces where there are any. */
function splitLongText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > TRANSLATION_MAX_SEGMENT_CHARS) {
    const head = rest.slice(0, TRANSLATION_MAX_SEGMENT_CHARS);
    const space = head.search(/\s\S*$/);
    let end = space > TRANSLATION_MAX_SEGMENT_CHARS / 2 ? space : head.length;
    // Not between the two halves of one character.
    if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end -= 1;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

interface Piece {
  index: number;
  text: string;
}

/** Groups texts into requests that stay within the server's limits. */
export function planTranslationRequests(texts: readonly string[]): Piece[][] {
  const requests: Piece[][] = [];
  let current: Piece[] = [];
  let chars = 0;
  texts.forEach((full, index) => {
    for (const text of splitLongText(full)) {
      if (
        current.length === TRANSLATION_MAX_SEGMENTS ||
        chars + text.length > TRANSLATION_MAX_TOTAL_CHARS
      ) {
        requests.push(current);
        current = [];
        chars = 0;
      }
      current.push({ index, text });
      chars += text.length;
    }
  });
  if (current.length > 0) requests.push(current);
  return requests;
}

export interface TranslateTextsInput {
  workspaceId: string;
  pageId: string;
  texts: readonly string[];
  targetLocale: TranslationTargetLocale;
  signal: AbortSignal;
  /** Called after each request with what is translated so far, in the order of `texts`. */
  onProgress?: ((translations: readonly string[]) => void) | undefined;
}

/** Translates `texts`, one request at a time. Returns one translation per text. */
export async function translateTexts({
  workspaceId,
  pageId,
  texts,
  targetLocale,
  signal,
  onProgress,
}: TranslateTextsInput): Promise<string[]> {
  const results: string[] = [];
  for (const pieces of planTranslationRequests(texts)) {
    signal.throwIfAborted();
    const response = await requestJson<TranslateContentResponse>(
      'POST',
      translationPath(workspaceId, 'translate'),
      { page_id: pageId, texts: pieces.map((piece) => piece.text), target_locale: targetLocale },
      signal,
    );
    pieces.forEach(({ index }, i) => {
      const part = response.translations[i] ?? '';
      results[index] = results[index] === undefined ? part : `${results[index]} ${part}`;
    });
    onProgress?.([...results]);
  }
  return results;
}

// --- Wording -----------------------------------------------------------------

const ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  provider_unreachable: 'translation.error.unreachable',
  provider_timeout: 'translation.error.timeout',
  provider_unauthorized: 'translation.error.unauthorized',
  provider_rate_limited: 'translation.error.rateLimited',
  provider_redirect_blocked: 'translation.error.redirect',
  provider_http_error: 'translation.error.refused',
  provider_invalid_response: 'translation.error.invalidResponse',
  provider_tool_missing: 'translation.error.toolMissing',
  local_only_non_loopback_endpoint: 'translation.error.localOnly',
  https_required: 'translation.error.httpsRequired',
  invalid_url: 'translation.error.invalidUrl',
  ssrf_blocked: 'translation.error.addressBlocked',
  egress_denied: 'translation.error.domainBlocked',
  dns_resolution_failed: 'translation.error.unreachable',
  api_key_reentry_required: 'translation.error.reenterKey',
  api_key_unreadable: 'translation.error.reenterKey',
  translation_disabled: 'translation.error.disabled',
};

export function translationErrorKey(reason: string | null, status = 0): MessageKey {
  const known = reason ? ERROR_KEYS[reason] : undefined;
  if (known) return known;
  if (status === 403) return 'translation.error.forbidden';
  if (status === 429) return 'translation.error.tooManyRequests';
  return 'translation.error.generic';
}

/** Describes a failed request in the user's language. */
export function useTranslationErrorText(): (err: unknown) => string {
  const { t } = useI18n();
  return useCallback(
    (err) =>
      t(
        err instanceof IdentityApiError
          ? translationErrorKey(err.reason, err.status)
          : translationErrorKey(null),
      ),
    [t],
  );
}

/** Codes whose plain language name would leave out what tells them apart. */
const DISPLAY_CODES: Partial<Record<TranslationTargetLocale, string>> = {
  'zh-CN': 'zh-Hans',
  'zh-TW': 'zh-Hant',
  'pt-BR': 'pt-BR',
};

/** Target languages, named in the language the app is shown in. */
export function useTranslationLanguageOptions(): Array<{
  value: TranslationTargetLocale;
  label: string;
}> {
  const { locale } = useI18n();
  return useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'language' });
    return TRANSLATION_TARGET_LOCALES.map((value) => {
      const name = names.of(DISPLAY_CODES[value] ?? value.split('-')[0]!) ?? value;
      return { value, label: name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) };
    }).sort((a, b) => a.label.localeCompare(b.label, locale));
  }, [locale]);
}

/** Host of the service, shown to people before they decide what to do with its text. */
export function getTranslationServiceHost(config: WorkspaceTranslationConfig): string {
  try {
    return new URL(config.endpoint_url).host;
  } catch {
    return config.endpoint_url;
  }
}
