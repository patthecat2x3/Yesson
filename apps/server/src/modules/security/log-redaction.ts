import type { FastifyLoggerOptions, PinoLoggerOptions } from 'fastify/types/logger.js';

export const REDACT_CENSOR = '[REDACTED]';

const SENSITIVE_FIELD_NAMES = [
  'authorization',
  'cookie',
  'password',
  'new_password',
  'current_password',
  'passphrase',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'session_token',
  'csrf_token',
  'bootstrap_token',
  'host_admin_token',
  'reset_token',
  'code_verifier',
  'bearer',
  'secret',
  'client_secret',
  'oidc_client_secret',
  'oidc_client_secret_encrypted',
  'webhook_secret',
  'auth_secret',
  'signing_secret',
  'totp_secret',
  'secret_encrypted',
  'api_key',
  'apiKey',
  'private_key',
  'privateKey',
  'encryption_key',
  'encryption_keys',
  'recovery_codes',
  'access_key_id',
  'secret_access_key',
  'crypt_password',
  'rclone_password',
  's3_secret_access_key',
  'gdrive_access_token',
] as const;

const SENSITIVE_HEADER_NAMES = new Set<string>([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-csrf-token',
  'x-bootstrap-token',
  'x-host-admin-token',
  'x-api-key',
  'x-yesson-signature-256',
]);

const SENSITIVE_QUERY_PARAMS = new Set<string>([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'sig',
  'signature',
  'code',
  'password',
  'secret',
  'api_key',
  'bootstrap_token',
  'host_admin_token',
  'csrf_token',
]);

/**
 * Pino redaction paths covering root, nested objects, request headers, and
 * response headers for Authorization, cookies, passwords, tokens, and secrets.
 */
export const PINO_REDACT_PATHS: readonly string[] = [
  // Request & response headers (including hyphenated names in bracket notation)
  'req.headers.authorization',
  'req.headers["proxy-authorization"]',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.headers["x-csrf-token"]',
  'req.headers["x-bootstrap-token"]',
  'req.headers["x-host-admin-token"]',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers["proxy-authorization"]',
  'headers.cookie',
  'headers["set-cookie"]',
  'headers["x-csrf-token"]',
  'headers["x-bootstrap-token"]',
  'headers["x-host-admin-token"]',
  'headers["x-api-key"]',
  '["set-cookie"]',
  '*.["set-cookie"]',
  // Sensitive fields at top-level, 1-level nested, and 2-level nested
  ...SENSITIVE_FIELD_NAMES,
  ...SENSITIVE_FIELD_NAMES.map((field) => `*.${field}`),
  ...SENSITIVE_FIELD_NAMES.map((field) => `*.*.${field}`),
];

/**
 * Redacts sensitive query-string parameters (such as `?token=...`, `?sig=...`,
 * `?code=...`, `?password=...`) before a request URL is written to logs.
 */
export function sanitizeUrlForLog(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  const qIdx = rawUrl.indexOf('?');
  if (qIdx === -1) return rawUrl;

  const base = rawUrl.slice(0, qIdx);
  const query = rawUrl.slice(qIdx + 1);
  const params = new URLSearchParams(query);
  let modified = false;

  for (const key of Array.from(params.keys())) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      params.set(key, REDACT_CENSOR);
      modified = true;
    }
  }

  return modified ? `${base}?${params.toString()}` : rawUrl;
}

export function sanitizeHeadersForLog(
  headers: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!headers) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_NAMES.has(key.toLowerCase())) {
      out[key] = REDACT_CENSOR;
    } else {
      out[key] = value;
    }
  }
  return out;
}

const SENSITIVE_FIELD_SET = new Set<string>(SENSITIVE_FIELD_NAMES.map((f) => f.toLowerCase()));

/**
 * Deeply clones and redacts sensitive fields from an arbitrary structured object
 * before logging or emitting diagnostics.
 */
export function redactSensitiveObject(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveObject(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (SENSITIVE_FIELD_SET.has(lower) || SENSITIVE_HEADER_NAMES.has(lower)) {
        out[k] = REDACT_CENSOR;
      } else {
        out[k] = redactSensitiveObject(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface BuildFastifyLoggerParams {
  nodeEnv: string;
  logLevel: string;
  stream?: NodeJS.WritableStream | undefined;
  enableInTest?: boolean | undefined;
}

/**
 * Builds Fastify's Pino logger configuration with automatic secret/header/cookie/
 * password/token redaction enabled in every environment where logging is active.
 */
export function buildFastifyLoggerOptions(
  params: BuildFastifyLoggerParams,
): false | (FastifyLoggerOptions & PinoLoggerOptions) {
  const shouldEnable =
    params.stream !== undefined || params.enableInTest === true || params.nodeEnv !== 'test';
  if (!shouldEnable) {
    return false;
  }

  return {
    level: params.logLevel,
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: REDACT_CENSOR,
    },
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: sanitizeUrlForLog(request.url),
          hostname: request.hostname,
          remoteAddress: request.ip,
          headers: sanitizeHeadersForLog(request.headers as unknown as Record<string, unknown>),
        };
      },
      res(reply) {
        const headers =
          typeof reply.getHeaders === 'function'
            ? sanitizeHeadersForLog(reply.getHeaders() as unknown as Record<string, unknown>)
            : undefined;
        return {
          statusCode: reply.statusCode,
          ...(headers ? { headers } : {}),
        };
      },
    },
    ...(params.stream ? { stream: params.stream } : {}),
  };
}
