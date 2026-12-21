import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const VerificationPresetSchema = z
  .enum(['90_days', 'custom', 'indefinite'])
  .openapi('VerificationPreset');

export type VerificationPreset = z.infer<typeof VerificationPresetSchema>;

export const VerificationStatusSchema = z
  .enum(['verified', 'expired'])
  .openapi('VerificationStatus');

export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const PageVerificationSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    owner_id: uuidV7Schema,
    owner_name: z.string().nullable().optional(),
    owner_email: z.string().email().nullable().optional(),
    verified_by: uuidV7Schema.nullable(),
    verified_at: z.string().datetime(),
    expires_at: z.string().datetime().nullable(),
    preset: VerificationPresetSchema,
    status: VerificationStatusSchema,
    expiry_notified_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('PageVerification');

export type PageVerification = z.infer<typeof PageVerificationSchema>;

export const VerifyPageRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    owner_id: uuidV7Schema,
    preset: VerificationPresetSchema.optional().default('90_days'),
    expires_at: z.string().datetime().nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.preset === 'custom' && !val.expires_at) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expires_at'],
        message: 'expires_at is required when preset is custom',
      });
    }
  })
  .openapi('VerifyPageRequest');

export type VerifyPageRequest = z.infer<typeof VerifyPageRequestSchema>;

export const PageVerificationResponseSchema = z
  .object({
    verification: PageVerificationSchema.nullable(),
  })
  .openapi('PageVerificationResponse');

export type PageVerificationResponse = z.infer<typeof PageVerificationResponseSchema>;

export const ProcessVerificationExpiryResponseSchema = z
  .object({
    expired_count: z.number().int().nonnegative(),
    notifications_created: z.number().int().nonnegative(),
    block_ids: z.array(uuidV7Schema),
  })
  .openapi('ProcessVerificationExpiryResponse');

export type ProcessVerificationExpiryResponse = z.infer<
  typeof ProcessVerificationExpiryResponseSchema
>;
