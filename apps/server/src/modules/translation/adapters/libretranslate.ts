import type { TranslationTargetLocale } from '@yesson/contracts';
import { postJson } from './http.js';
import {
  type TranslateBatchRequest,
  type TranslationAdapter,
  type TranslationAdapterOptions,
  invalidResponse,
} from './types.js';

/** LibreTranslate uses two-letter codes, with its own code for Traditional Chinese. */
function toLibreTranslateCode(locale: TranslationTargetLocale): string {
  return locale === 'zh-TW' ? 'zt' : locale.slice(0, 2);
}

export function resolveLibreTranslateUrl(endpointUrl: string): string {
  const url = new URL(endpointUrl);
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/translate') ? path : `${path}/translate`;
  return url.toString();
}

/** Self-hosted LibreTranslate (`POST /translate`). */
export class LibreTranslateAdapter implements TranslationAdapter {
  constructor(private readonly options: TranslationAdapterOptions) {}

  async translate({ texts, targetLocale, signal }: TranslateBatchRequest): Promise<string[]> {
    const { endpointUrl, apiKey, fetch } = this.options;
    const payload = (await postJson(
      fetch,
      resolveLibreTranslateUrl(endpointUrl),
      {
        q: texts,
        source: 'auto',
        target: toLibreTranslateCode(targetLocale),
        format: 'text',
        ...(apiKey ? { api_key: apiKey } : {}),
      },
      { signal },
    )) as { translatedText?: unknown } | null;

    const translated = payload?.translatedText;
    if (
      !Array.isArray(translated) ||
      translated.length !== texts.length ||
      !translated.every((item): item is string => typeof item === 'string')
    ) {
      throw invalidResponse();
    }
    return translated;
  }
}
