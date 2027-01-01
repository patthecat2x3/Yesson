import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export const ApiErrorCodeSchema = z
  .enum([
    'validation_error',
    'unauthorized',
    'forbidden',
    'locked',
    'not_found',
    'conflict',
    'rate_limited',
    'internal_error',
    'service_unavailable',
  ])
  .openapi('ApiErrorCode');

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorEnvelopeSchema = z
  .object({
    object: z.literal('error'),
    status: z.number().int().min(400).max(599),
    code: ApiErrorCodeSchema,
    message: z.string().min(1),
    request_id: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .openapi('ApiErrorEnvelope');

export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;

export function createApiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  options?: { requestId?: string; details?: Record<string, unknown> },
): ApiErrorEnvelope {
  const envelope: ApiErrorEnvelope = {
    object: 'error',
    status,
    code,
    message,
  };
  if (options?.requestId !== undefined) {
    envelope.request_id = options.requestId;
  }
  if (options?.details !== undefined) {
    envelope.details = options.details;
  }
  return envelope;
}
