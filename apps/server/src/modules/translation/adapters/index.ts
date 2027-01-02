import type { TranslationProviderType } from '@yesson/contracts';
import { ExternalMcpAdapter } from './external-mcp.js';
import { LibreTranslateAdapter } from './libretranslate.js';
import { OpenAICompatibleAdapter } from './openai-compatible.js';
import type { TranslationAdapter, TranslationAdapterOptions } from './types.js';

export function createTranslationAdapter(
  providerType: TranslationProviderType,
  options: TranslationAdapterOptions,
): TranslationAdapter {
  switch (providerType) {
    case 'libretranslate':
      return new LibreTranslateAdapter(options);
    case 'openai_compatible':
      return new OpenAICompatibleAdapter(options);
    case 'external_mcp':
      return new ExternalMcpAdapter(options);
  }
}
