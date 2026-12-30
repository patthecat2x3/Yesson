import { HttpError } from '../modules/blocks/errors.js';

export interface SafeParseSchema<T> {
  safeParse: (
    value: unknown,
  ) => { success: true; data: T } | { success: false; error: { issues: unknown[] } };
}

/**
 * Shared Zod/schema parse helper throwing standardized HTTP 400 `validation_error`
 * with structured issues across all server route modules (BUG-042).
 */
export function parseOrThrow<T>(
  schema: SafeParseSchema<T>,
  value: unknown,
  message = 'Request validation failed',
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_error', message, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/**
 * Shared ISO-8601 timestamp serializer across all server service modules (BUG-042).
 */
export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
