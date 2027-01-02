import type { TranslationFailureReason, TranslationTargetLocale } from '@yesson/contracts';
import { HttpError } from '../../blocks/errors.js';
import type { TranslationFetch } from '../endpoint-guard.js';

export interface TranslationAdapterOptions {
  endpointUrl: string;
  modelName: string | null;
  apiKey: string | null;
  fetch: TranslationFetch;
}

export interface TranslateBatchRequest {
  texts: readonly string[];
  targetLocale: TranslationTargetLocale;
  signal: AbortSignal;
}

export interface TranslationAdapter {
  /** Returns exactly one translation per text, in the same order. */
  translate(request: TranslateBatchRequest): Promise<string[]>;
}

const FAILURE_MESSAGES: Record<TranslationFailureReason, string> = {
  provider_unreachable: 'Could not reach the translation service',
  provider_timeout: 'The translation service took too long to answer',
  provider_unauthorized: 'The translation service refused the API key',
  provider_rate_limited: 'The translation service is receiving too many requests',
  provider_redirect_blocked: 'The translation service redirected the request, which is not allowed',
  provider_http_error: 'The translation service returned an error',
  provider_invalid_response: 'The translation service sent an answer that could not be read',
  provider_tool_missing: 'The connector does not offer the configured tool',
};

/**
 * A failure on the service's side. Its own error text is left out on purpose: services can echo
 * the API key or the submitted text, and this message reaches every member.
 */
export class TranslationProviderError extends HttpError {
  constructor(readonly reason: TranslationFailureReason) {
    super(502, 'service_unavailable', FAILURE_MESSAGES[reason], { reason });
    this.name = 'TranslationProviderError';
  }
}

export function invalidResponse(): TranslationProviderError {
  return new TranslationProviderError('provider_invalid_response');
}
