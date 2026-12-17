import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const Sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/i, 'Must be a 64-character SHA-256 hex digest')
  .openapi('Sha256Hex');

export const BlobAssetSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    sha256: Sha256HexSchema,
    storage_key: z.string().min(1),
    original_filename: z.string().min(1),
    mime_type: z.string().min(1),
    byte_size: z.number().int().nonnegative(),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    url: z.string().min(1),
    deduplicated: z.boolean().optional(),
  })
  .openapi('BlobAsset');

export type BlobAsset = z.infer<typeof BlobAssetSchema>;

export const UnfurlRequestSchema = z
  .object({
    url: z.string().url('Must be a valid http(s) URL'),
  })
  .openapi('UnfurlRequest');

export type UnfurlRequest = z.infer<typeof UnfurlRequestSchema>;

export const OEmbedMetadataSchema = z
  .object({
    type: z.string().default('rich'),
    version: z.string().default('1.0'),
    title: z.string().nullable().optional(),
    author_name: z.string().nullable().optional(),
    author_url: z.string().nullable().optional(),
    provider_name: z.string().nullable().optional(),
    provider_url: z.string().nullable().optional(),
    thumbnail_url: z.string().nullable().optional(),
    width: z.number().int().positive().nullable().optional(),
    height: z.number().int().positive().nullable().optional(),
    embed_url: z.string().nullable().optional(),
    html: z.string().nullable().optional(),
  })
  .openapi('OEmbedMetadata');

export type OEmbedMetadata = z.infer<typeof OEmbedMetadataSchema>;

export const UnfurlResponseSchema = z
  .object({
    url: z.string().url(),
    final_url: z.string().url(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    site_name: z.string().nullable(),
    favicon_url: z.string().nullable(),
    image_url: z.string().nullable(),
    content_type: z.string().nullable(),
    oembed: OEmbedMetadataSchema.nullable(),
  })
  .openapi('UnfurlResponse');

export type UnfurlResponse = z.infer<typeof UnfurlResponseSchema>;
