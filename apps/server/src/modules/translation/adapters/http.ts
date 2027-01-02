import { HttpError } from '../../blocks/errors.js';
import type { TranslationFetch } from '../endpoint-guard.js';
import { TranslationProviderError, invalidResponse } from './types.js';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** Turns anything thrown while talking to the service into a failure that is safe to show. */
export function toProviderError(err: unknown, signal: AbortSignal): HttpError {
  // Includes addresses refused before a connection was made.
  if (err instanceof HttpError) return err;
  return new TranslationProviderError(signal.aborted ? 'provider_timeout' : 'provider_unreachable');
}

export async function assertProviderResponseOk(response: Response): Promise<void> {
  if (response.ok) return;
  await response.body?.cancel().catch(() => {});
  if (response.status >= 300 && response.status < 400) {
    throw new TranslationProviderError('provider_redirect_blocked');
  }
  if (response.status === 401 || response.status === 403) {
    throw new TranslationProviderError('provider_unauthorized');
  }
  if (response.status === 429) throw new TranslationProviderError('provider_rate_limited');
  throw new TranslationProviderError('provider_http_error');
}

/**
 * Yields the decoded body piece by piece and stops a service that sends more than the limit.
 * Leaving the loop early closes the connection.
 */
export async function* readBody(response: Response): AsyncGenerator<string> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_RESPONSE_BYTES) throw invalidResponse();
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function readJson(response: Response): Promise<unknown> {
  let text = '';
  for await (const part of readBody(response)) text += part;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalidResponse();
  }
}

export async function postJson(
  fetch: TranslationFetch,
  url: string,
  body: unknown,
  options: { headers?: Record<string, string>; signal: AbortSignal },
): Promise<unknown> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...options.headers,
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });
    await assertProviderResponseOk(response);
    return await readJson(response);
  } catch (err) {
    throw toProviderError(err, options.signal);
  }
}

/** Runs `task` for every item, a few at a time, and keeps the order of the results. */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const index = next;
      next += 1;
      try {
        results[index] = await task(items[index]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
