import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Opt-in content translation. Off by default: an administrator names the service
// that does the translating, and text leaves the server only when somebody asks.
// ---------------------------------------------------------------------------

export const TranslationProviderTypeSchema = z
  .enum(['libretranslate', 'openai_compatible', 'external_mcp'])
  .openapi('TranslationProviderType');

export type TranslationProviderType = z.infer<typeof TranslationProviderTypeSchema>;

/** Languages offered as a translation target. Providers may support fewer. */
export const TRANSLATION_TARGET_LOCALES = [
  'en-US',
  'vi-VN',
  'zh-CN',
  'zh-TW',
  'ja-JP',
  'ko-KR',
  'fr-FR',
  'de-DE',
  'es-ES',
  'pt-BR',
  'it-IT',
  'nl-NL',
  'pl-PL',
  'ru-RU',
  'uk-UA',
  'tr-TR',
  'ar-SA',
  'hi-IN',
  'id-ID',
  'th-TH',
] as const;

export const TranslationTargetLocaleSchema = z
  .enum(TRANSLATION_TARGET_LOCALES)
  .openapi('TranslationTargetLocale');

export type TranslationTargetLocale = z.infer<typeof TranslationTargetLocaleSchema>;

export const DEFAULT_TRANSLATION_TARGET_LOCALE: TranslationTargetLocale = 'vi-VN';

/** Limits of one translate request. Longer pages are sent in several requests. */
export const TRANSLATION_MAX_SEGMENTS = 100;
export const TRANSLATION_MAX_SEGMENT_CHARS = 10_000;
export const TRANSLATION_MAX_TOTAL_CHARS = 20_000;

const TranslationEndpointUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'Endpoint URL must use http:// or https://',
  });

const TranslationModelNameSchema = z.string().trim().min(1).max(200);
const TranslationApiKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  // Sent as an HTTP header, which cannot carry line breaks or other control characters.
  .regex(/^[\x21-\x7e]+$/, 'API key contains characters that are not allowed');

export const WorkspaceTranslationConfigSchema = z
  .object({
    workspace_id: uuidV7Schema,
    enabled: z.boolean(),
    provider_type: TranslationProviderTypeSchema,
    /** Empty until an administrator saves a configuration. */
    endpoint_url: z.string(),
    model_name: z.string().nullable(),
    has_api_key: z.boolean(),
    default_target_locale: TranslationTargetLocaleSchema,
    updated_at: z.string().datetime().nullable(),
  })
  .openapi('WorkspaceTranslationConfig');

export type WorkspaceTranslationConfig = z.infer<typeof WorkspaceTranslationConfigSchema>;

export function createDefaultTranslationConfig(workspaceId: string): WorkspaceTranslationConfig {
  return {
    workspace_id: workspaceId,
    enabled: false,
    provider_type: 'libretranslate',
    endpoint_url: '',
    model_name: null,
    has_api_key: false,
    default_target_locale: DEFAULT_TRANSLATION_TARGET_LOCALE,
    updated_at: null,
  };
}

const translationConnectionFields = {
  provider_type: TranslationProviderTypeSchema,
  endpoint_url: TranslationEndpointUrlSchema,
  model_name: TranslationModelNameSchema.nullable().optional(),
  /** Write-only. Leave out to keep the stored key, `null` to remove it. */
  api_key: TranslationApiKeySchema.nullable().optional(),
};

const requireModelForOpenAiCompatible = (
  value: { provider_type: TranslationProviderType; model_name?: string | null | undefined },
  ctx: z.RefinementCtx,
): void => {
  if (value.provider_type === 'openai_compatible' && !value.model_name) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['model_name'],
      message: 'A model name is required for this provider',
    });
  }
};

export const UpdateWorkspaceTranslationConfigRequestSchema = z
  .object({
    enabled: z.boolean(),
    ...translationConnectionFields,
    default_target_locale: TranslationTargetLocaleSchema,
  })
  .superRefine(requireModelForOpenAiCompatible)
  .openapi('UpdateWorkspaceTranslationConfigRequest');

export type UpdateWorkspaceTranslationConfigRequest = z.infer<
  typeof UpdateWorkspaceTranslationConfigRequestSchema
>;

/** Settings to try before saving them. */
export const TestTranslationConnectionRequestSchema = z
  .object({
    ...translationConnectionFields,
    target_locale: TranslationTargetLocaleSchema.optional(),
  })
  .superRefine(requireModelForOpenAiCompatible)
  .openapi('TestTranslationConnectionRequest');

export type TestTranslationConnectionRequest = z.infer<
  typeof TestTranslationConnectionRequestSchema
>;

/** Why a translation service could not be used. Never contains text sent by the service. */
export const TranslationFailureReasonSchema = z
  .enum([
    'provider_unreachable',
    'provider_timeout',
    'provider_unauthorized',
    'provider_rate_limited',
    'provider_redirect_blocked',
    'provider_http_error',
    'provider_invalid_response',
    'provider_tool_missing',
  ])
  .openapi('TranslationFailureReason');

export type TranslationFailureReason = z.infer<typeof TranslationFailureReasonSchema>;

export const TestTranslationConnectionResponseSchema = z
  .object({
    ok: z.boolean(),
    latency_ms: z.number().int().nonnegative(),
    /** The fixed sample sentence, translated. */
    sample: z.string().nullable(),
    reason: TranslationFailureReasonSchema.nullable(),
  })
  .openapi('TestTranslationConnectionResponse');

export type TestTranslationConnectionResponse = z.infer<
  typeof TestTranslationConnectionResponseSchema
>;

export const TranslateContentRequestSchema = z
  .object({
    /** Page the text was taken from. The caller must be able to read it. */
    page_id: uuidV7Schema,
    texts: z
      .array(z.string().min(1).max(TRANSLATION_MAX_SEGMENT_CHARS))
      .min(1)
      .max(TRANSLATION_MAX_SEGMENTS),
    /** The workspace default when left out. */
    target_locale: TranslationTargetLocaleSchema.optional(),
  })
  .refine(
    (value) =>
      value.texts.reduce((sum, text) => sum + text.length, 0) <= TRANSLATION_MAX_TOTAL_CHARS,
    { path: ['texts'], message: 'Too much text for one request' },
  )
  .openapi('TranslateContentRequest');

export type TranslateContentRequest = z.infer<typeof TranslateContentRequestSchema>;

export const TranslateContentResponseSchema = z
  .object({
    /** One translation per entry of `texts`, in the same order. */
    translations: z.array(z.string()),
    target_locale: TranslationTargetLocaleSchema,
  })
  .openapi('TranslateContentResponse');

export type TranslateContentResponse = z.infer<typeof TranslateContentResponseSchema>;
