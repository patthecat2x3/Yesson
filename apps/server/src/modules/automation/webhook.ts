import crypto from 'node:crypto';
import { HttpError } from '../blocks/errors.js';
import {
  type DnsResolver,
  type FetchLike,
  pinnedHttpFetch,
  validateExternalUrlWithAddresses,
} from '../media/ssrf.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';

export interface WebhookDeliveryOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxRedirects?: number;
}

export interface SendSignedWebhookInput {
  url: string;
  payload: Record<string, unknown>;
  secret?: string | null | undefined;
  headers?: Record<string, string> | undefined;
  automationId?: string | null | undefined;
  runId: string;
  eventType?: string | undefined;
}

export interface SendSignedWebhookResult {
  status: number;
  ok: boolean;
  finalUrl: string;
  signature: string | null;
  timestamp: string;
  responsePreview: string;
}

const DISALLOWED_CUSTOM_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'x-yesson-signature-256',
  'x-yesson-timestamp',
  'x-yesson-run-id',
  'x-yesson-automation-id',
]);

/**
 * Computes an HMAC-SHA256 webhook signature over `${timestamp}.${rawBody}`.
 */
export function computeWebhookSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(`${timestamp}.${rawBody}`, 'utf8');
  return `sha256=${hmac.digest('hex')}`;
}

/**
 * SSRF-hardened, HMAC-SHA256 signed webhook delivery.
 * Validates the initial URL and every redirect hop against private/loopback/metadata
 * IP ranges via `validateExternalUrl` before sending any HTTP request.
 */
export async function sendSignedWebhook(
  input: SendSignedWebhookInput,
  options: WebhookDeliveryOptions = {},
): Promise<SendSignedWebhookResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRedirects = options.maxRedirects ?? 3;

  const rawBody = JSON.stringify(input.payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const secret = input.secret && input.secret.trim().length > 0 ? input.secret.trim() : null;
  const signature = secret ? computeWebhookSignature(secret, timestamp, rawBody) : null;

  const outboundHeaders: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'user-agent': 'Yesson-Automation-Webhook/1.0',
    'x-yesson-timestamp': timestamp,
    'x-yesson-run-id': input.runId,
    'x-yesson-event': input.eventType ?? 'automation.triggered',
  };
  if (input.automationId) {
    outboundHeaders['x-yesson-automation-id'] = input.automationId;
  }
  if (signature) {
    outboundHeaders['x-yesson-signature-256'] = signature;
  }

  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      const lower = k.trim().toLowerCase();
      if (!lower || DISALLOWED_CUSTOM_HEADERS.has(lower)) continue;
      outboundHeaders[k.trim()] = v;
    }
  }

  let currentUrl = input.url;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url: validated, addresses } = await validateExternalUrlWithAddresses(currentUrl, {
      ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
      ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = options.fetchImpl
        ? await options.fetchImpl(validated.toString(), {
            method: 'POST',
            redirect: 'manual',
            signal: controller.signal,
            headers: outboundHeaders,
            body: rawBody,
          })
        : await pinnedHttpFetch(validated, addresses, {
            method: 'POST',
            signal: controller.signal,
            timeoutMs,
            headers: outboundHeaders,
            body: rawBody,
          });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new HttpError(504, 'service_unavailable', `Webhook timed out after ${timeoutMs}ms`);
      }
      throw new HttpError(
        502,
        'service_unavailable',
        `Webhook delivery failed: ${err instanceof Error ? err.message : 'network error'}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location) {
        throw new HttpError(502, 'service_unavailable', 'Webhook redirect missing Location header');
      }
      if (hop === maxRedirects) {
        throw new HttpError(502, 'service_unavailable', 'Webhook exceeded maximum redirect limit');
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, validated);
      } catch {
        throw new HttpError(
          502,
          'service_unavailable',
          'Webhook redirect target is not a valid URL',
        );
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    let responsePreview = '';
    try {
      if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: false });
        let bytesRead = 0;
        const maxPreviewBytes = 4096;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const take = Math.min(value.byteLength, maxPreviewBytes - bytesRead);
            if (take > 0) {
              responsePreview += decoder.decode(value.subarray(0, take), { stream: true });
              bytesRead += take;
            }
            if (bytesRead >= maxPreviewBytes) {
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
          responsePreview += decoder.decode();
        } finally {
          reader.releaseLock();
        }
        responsePreview = responsePreview.slice(0, 500);
      } else {
        responsePreview = (await response.text()).slice(0, 500);
      }
    } catch {
      responsePreview = '';
    }

    return {
      status: response.status,
      ok: response.ok,
      finalUrl: validated.toString(),
      signature,
      timestamp,
      responsePreview,
    };
  }

  throw new HttpError(502, 'service_unavailable', 'Webhook exceeded maximum redirect limit');
}
