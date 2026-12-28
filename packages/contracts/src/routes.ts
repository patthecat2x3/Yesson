import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export const ServiceStatusSchema = z.enum(['up', 'down', 'unconfigured']).openapi('ServiceStatus');

export type ServiceStatus = z.infer<typeof ServiceStatusSchema>;

export const HealthResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    service: z.literal('yesson-server'),
    version: z.string().min(1),
    timestamp: z.string().datetime(),
    uptime_seconds: z.number().nonnegative(),
    checks: z.object({
      postgres: ServiceStatusSchema,
      valkey: ServiceStatusSchema,
      storage: ServiceStatusSchema,
    }),
  })
  .openapi('HealthResponse');

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MetaResponseSchema = z
  .object({
    name: z.literal('Yesson'),
    version: z.string().min(1),
    api_version: z.string().min(1),
    node_version: z.string().min(1),
    storage_driver: z.enum(['local-fs', 's3', 'gdrive']),
    capabilities: z.object({
      realtime: z.boolean(),
      jobs: z.boolean(),
      openapi: z.boolean(),
      pdf_export: z.boolean(),
      pdf_export_reason: z.string().nullable().optional(),
      valkey: z.boolean(),
      memory_limit_mb: z.number().int().nonnegative(),
    }),
  })
  .openapi('MetaResponse');

export type MetaResponse = z.infer<typeof MetaResponseSchema>;
