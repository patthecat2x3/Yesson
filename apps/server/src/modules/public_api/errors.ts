import type { NotionErrorCode, NotionErrorEnvelope } from '@yesson/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';

export class NotionApiError extends Error {
  readonly status: number;
  readonly code: NotionErrorCode;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: NotionErrorCode,
    message: string,
    options: { retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'NotionApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function toNotionErrorEnvelope(
  err: unknown,
  requestId: string,
): { status: number; envelope: NotionErrorEnvelope; retryAfterSeconds?: number } {
  if (err instanceof NotionApiError) {
    return {
      status: err.status,
      envelope: {
        object: 'error',
        status: err.status,
        code: err.code,
        message: err.message,
        request_id: requestId,
      },
      ...(err.retryAfterSeconds !== undefined ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    };
  }

  if (
    err &&
    typeof err === 'object' &&
    'issues' in err &&
    Array.isArray((err as { issues: unknown }).issues)
  ) {
    const issues = (err as { issues: Array<{ path?: Array<string | number>; message?: string }> })
      .issues;
    const details = issues
      .map((i) => `${(i.path ?? []).join('.') || 'body'}: ${i.message ?? 'invalid'}`)
      .join('; ');
    return {
      status: 400,
      envelope: {
        object: 'error',
        status: 400,
        code: 'validation_error',
        message: details || 'Request validation failed',
        request_id: requestId,
      },
    };
  }

  const isProduction = process.env['NODE_ENV'] === 'production';

  if (err instanceof HttpError) {
    let code: NotionErrorCode = 'internal_server_error';
    let status = err.statusCode;
    if (err.statusCode === 404) {
      code = 'object_not_found';
    } else if (err.statusCode === 403) {
      code = 'restricted_resource';
    } else if (err.statusCode === 401) {
      code = 'unauthorized';
    } else if (err.statusCode === 409) {
      code = 'conflict_error';
    } else if (err.statusCode === 429) {
      code = 'rate_limited';
    } else if (err.statusCode === 423) {
      status = 400;
      code = 'validation_error';
    } else if (err.statusCode === 400) {
      code = 'validation_error';
    }
    return {
      status,
      envelope: {
        object: 'error',
        status,
        code,
        message: status >= 500 && isProduction ? 'Internal server error' : err.message,
        request_id: requestId,
      },
    };
  }

  // Fastify malformed JSON body parsing errors
  const fastifyErr = err as { statusCode?: unknown; code?: unknown; message?: unknown };
  if (fastifyErr && typeof fastifyErr.statusCode === 'number') {
    if (
      fastifyErr.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
      fastifyErr.code === 'FST_ERR_CTP_EMPTY_JSON_BODY'
    ) {
      return {
        status: 400,
        envelope: {
          object: 'error',
          status: 400,
          code: 'invalid_json',
          message:
            typeof fastifyErr.message === 'string'
              ? fastifyErr.message
              : 'Error parsing JSON body.',
          request_id: requestId,
        },
      };
    }
    if (fastifyErr.statusCode === 400) {
      return {
        status: 400,
        envelope: {
          object: 'error',
          status: 400,
          code: 'invalid_request',
          message: typeof fastifyErr.message === 'string' ? fastifyErr.message : 'Invalid request',
          request_id: requestId,
        },
      };
    }
  }

  return {
    status: 500,
    envelope: {
      object: 'error',
      status: 500,
      code: 'internal_server_error',
      message: isProduction
        ? 'Internal server error'
        : err instanceof Error
          ? err.message
          : 'Internal server error',
      request_id: requestId,
    },
  };
}

export function sendNotionError(
  reply: FastifyReply,
  request: FastifyRequest,
  err: unknown,
): FastifyReply {
  const { status, envelope, retryAfterSeconds } = toNotionErrorEnvelope(err, request.id);
  if (retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(retryAfterSeconds));
  }
  return reply.status(status).send(envelope);
}
