import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const ImportSourceSchema = z
  .enum(['notion_api', 'notion_zip', 'markdown_vault', 'html'])
  .openapi('ImportSource');
export type ImportSource = z.infer<typeof ImportSourceSchema>;

export const ImportJobStatusSchema = z
  .enum(['pending', 'running', 'paused', 'completed', 'failed', 'cancelled'])
  .openapi('ImportJobStatus');
export type ImportJobStatus = z.infer<typeof ImportJobStatusSchema>;

export const ImportJobPhaseSchema = z
  .enum([
    'discover',
    'pass1_pages',
    'pass1_databases',
    'pass1_rows',
    'pass1_blocks',
    'pass2_links',
    'pass2_relations',
    'pass2_formulas',
    'pass2_comments',
    'verify_parity',
    'done',
  ])
  .openapi('ImportJobPhase');
export type ImportJobPhase = z.infer<typeof ImportJobPhaseSchema>;

export const ImportEntityTypeSchema = z
  .enum([
    'page',
    'database',
    'collection',
    'row',
    'block',
    'property',
    'file',
    'comment_thread',
    'comment_message',
    'synced_group',
    'user',
  ])
  .openapi('ImportEntityType');
export type ImportEntityType = z.infer<typeof ImportEntityTypeSchema>;

export const ImportProgressStatsSchema = z
  .object({
    percent: z.number().min(0).max(100),
    discovered_pages: z.number().int().nonnegative(),
    discovered_databases: z.number().int().nonnegative(),
    pages_imported: z.number().int().nonnegative(),
    databases_imported: z.number().int().nonnegative(),
    rows_imported: z.number().int().nonnegative(),
    blocks_imported: z.number().int().nonnegative(),
    files_rehosted: z.number().int().nonnegative(),
    relations_resolved: z.number().int().nonnegative(),
    rollups_resolved: z.number().int().nonnegative(),
    formulas_checked: z.number().int().nonnegative(),
    formulas_matched: z.number().int().nonnegative(),
    comments_imported: z.number().int().nonnegative(),
    links_resolved: z.number().int().nonnegative(),
    synced_blocks_resolved: z.number().int().nonnegative(),
    skipped_ai_blocks: z.number().int().nonnegative(),
    warnings_count: z.number().int().nonnegative(),
    rate_limit_retries: z.number().int().nonnegative(),
  })
  .openapi('ImportProgressStats');
export type ImportProgressStats = z.infer<typeof ImportProgressStatsSchema>;

export const ParityFormulaCheckSchema = z
  .object({
    collection_id: uuidV7Schema,
    collection_title: z.string(),
    property_id: uuidV7Schema,
    property_name: z.string(),
    expression: z.string(),
    row_id: uuidV7Schema,
    row_title: z.string(),
    notion_value: z.string().nullable(),
    yesson_value: z.string().nullable(),
    matched: z.boolean(),
    error: z.string().nullable(),
  })
  .openapi('ParityFormulaCheck');
export type ParityFormulaCheck = z.infer<typeof ParityFormulaCheckSchema>;

export const ParitySkippedBlockSchema = z
  .object({
    external_page_id: z.string(),
    yesson_page_id: uuidV7Schema.nullable(),
    page_title: z.string(),
    external_block_id: z.string(),
    notion_type: z.string(),
    reason: z.string(),
  })
  .openapi('ParitySkippedBlock');
export type ParitySkippedBlock = z.infer<typeof ParitySkippedBlockSchema>;

export const ParityWarningSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    external_id: z.string().nullable(),
    yesson_id: z.string().nullable(),
  })
  .openapi('ParityWarning');
export type ParityWarning = z.infer<typeof ParityWarningSchema>;

export const ParityPageSummarySchema = z
  .object({
    external_id: z.string(),
    yesson_id: uuidV7Schema,
    title: z.string(),
    kind: z.enum(['page', 'database', 'row']),
    blocks_imported: z.number().int().nonnegative(),
    files_rehosted: z.number().int().nonnegative(),
    comments_imported: z.number().int().nonnegative(),
    skipped_ai_blocks: z.number().int().nonnegative(),
    warnings_count: z.number().int().nonnegative(),
  })
  .openapi('ParityPageSummary');
export type ParityPageSummary = z.infer<typeof ParityPageSummarySchema>;

export const ParityReportSchema = z
  .object({
    job_id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    source: ImportSourceSchema,
    generated_at: z.string().datetime(),
    summary: ImportProgressStatsSchema,
    pages: z.array(ParityPageSummarySchema),
    formula_checks: z.array(ParityFormulaCheckSchema),
    skipped_ai_blocks: z.array(ParitySkippedBlockSchema),
    warnings: z.array(ParityWarningSchema),
  })
  .openapi('ParityReport');
export type ParityReport = z.infer<typeof ParityReportSchema>;

export const ImportJobSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    source: ImportSourceSchema,
    status: ImportJobStatusSchema,
    phase: ImportJobPhaseSchema,
    stats: ImportProgressStatsSchema,
    parity_report: ParityReportSchema.nullable(),
    error_message: z.string().nullable(),
    created_by: z.string().nullable(),
    started_at: z.string().datetime().nullable(),
    completed_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('ImportJob');
export type ImportJob = z.infer<typeof ImportJobSchema>;

export const ImportJobListResponseSchema = z
  .object({
    items: z.array(ImportJobSchema),
  })
  .openapi('ImportJobListResponse');
export type ImportJobListResponse = z.infer<typeof ImportJobListResponseSchema>;

export const StartNotionApiImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    notion_token: z.string().min(1),
    root_page_id: z.string().min(1).optional(),
    include_comments: z.boolean().default(true),
    resume_job_id: uuidV7Schema.optional(),
    notion_version: z.string().min(1).default('2022-06-28'),
    api_base_url: z.string().url().optional(),
    wait: z.boolean().default(false),
  })
  .openapi('StartNotionApiImportRequest');
export type StartNotionApiImportRequest = z.infer<typeof StartNotionApiImportRequestSchema>;

export const ResumeNotionApiImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    notion_token: z.string().min(1),
    notion_version: z.string().min(1).default('2022-06-28'),
    api_base_url: z.string().url().optional(),
    wait: z.boolean().default(false),
  })
  .openapi('ResumeNotionApiImportRequest');
export type ResumeNotionApiImportRequest = z.infer<typeof ResumeNotionApiImportRequestSchema>;

export const StartNotionZipImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    filename: z.string().min(1).default('notion-export.zip'),
    zip_base64: z.string().min(1),
    wait: z.boolean().default(true),
  })
  .openapi('StartNotionZipImportRequest');
export type StartNotionZipImportRequest = z.infer<typeof StartNotionZipImportRequestSchema>;

export const MarkdownVaultFileInputSchema = z
  .object({
    path: z.string().min(1),
    content_base64: z.string(),
  })
  .openapi('MarkdownVaultFileInput');
export type MarkdownVaultFileInput = z.infer<typeof MarkdownVaultFileInputSchema>;

export const StartMarkdownVaultImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable().optional(),
    filename: z.string().min(1).default('vault.zip'),
    zip_base64: z.string().min(1).optional(),
    folder_path: z.string().min(1).optional(),
    files: z.array(MarkdownVaultFileInputSchema).optional(),
  })
  .refine(
    (v) =>
      Boolean(v.zip_base64) ||
      Boolean(v.folder_path) ||
      (Array.isArray(v.files) && v.files.length > 0),
    { message: 'One of zip_base64, folder_path, or non-empty files is required' },
  )
  .openapi('StartMarkdownVaultImportRequest');
export type StartMarkdownVaultImportRequest = z.infer<
  typeof StartMarkdownVaultImportRequestSchema
>;

export const StartHtmlImportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable().optional(),
    filename: z.string().min(1).default('imported.html'),
    title: z.string().min(1).optional(),
    html: z.string().optional(),
    html_base64: z.string().optional(),
  })
  .refine((v) => v.html !== undefined || v.html_base64 !== undefined, {
    message: 'Either html or html_base64 is required',
  })
  .openapi('StartHtmlImportRequest');
export type StartHtmlImportRequest = z.infer<typeof StartHtmlImportRequestSchema>;

export const ExportMirrorRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    out_dir: z.string().min(1),
  })
  .openapi('ExportMirrorRequest');
export type ExportMirrorRequest = z.infer<typeof ExportMirrorRequestSchema>;

export const ExportMirrorResultSchema = z
  .object({
    workspace_id: uuidV7Schema,
    out_dir: z.string(),
    exported_at: z.string().datetime(),
    pages_exported: z.number().int().nonnegative(),
    databases_exported: z.number().int().nonnegative(),
    rows_exported: z.number().int().nonnegative(),
    attachments_exported: z.number().int().nonnegative(),
    files_written: z.number().int().nonnegative(),
    atomic_swap: z.boolean(),
    manifest_path: z.string(),
  })
  .openapi('ExportMirrorResult');
export type ExportMirrorResult = z.infer<typeof ExportMirrorResultSchema>;

export const BulkExportFormatSchema = z
  .enum(['markdown_csv', 'html', 'pdf'])
  .openapi('BulkExportFormat');
export type BulkExportFormat = z.infer<typeof BulkExportFormatSchema>;

export const BulkExportScopeSchema = z
  .enum(['workspace', 'page'])
  .openapi('BulkExportScope');
export type BulkExportScope = z.infer<typeof BulkExportScopeSchema>;

export const BulkExportJobStatusSchema = z
  .enum(['queued', 'running', 'completed', 'failed'])
  .openapi('BulkExportJobStatus');
export type BulkExportJobStatus = z.infer<typeof BulkExportJobStatusSchema>;

export const PdfPageFormatSchema = z
  .enum(['A4', 'Letter'])
  .openapi('PdfPageFormat');
export type PdfPageFormat = z.infer<typeof PdfPageFormatSchema>;

export const CreateBulkExportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    scope: BulkExportScopeSchema.default('workspace'),
    root_block_id: uuidV7Schema.nullable().optional(),
    format: BulkExportFormatSchema.default('markdown_csv'),
    include_subpages: z.boolean().default(true),
    pdf_page_format: PdfPageFormatSchema.default('A4'),
    wait: z.boolean().default(false),
    actor_id: uuidV7Schema.optional(),
  })
  .refine((v) => v.scope !== 'page' || Boolean(v.root_block_id), {
    message: 'root_block_id is required when scope is "page"',
  })
  .openapi('CreateBulkExportRequest');
export type CreateBulkExportRequest = z.infer<typeof CreateBulkExportRequestSchema>;

export const SinglePagePdfExportRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    pdf_page_format: PdfPageFormatSchema.default('A4'),
    include_cover: z.boolean().default(true),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('SinglePagePdfExportRequest');
export type SinglePagePdfExportRequest = z.infer<typeof SinglePagePdfExportRequestSchema>;

export const BulkExportJobSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    scope: BulkExportScopeSchema,
    root_block_id: uuidV7Schema.nullable(),
    format: BulkExportFormatSchema,
    include_subpages: z.boolean(),
    pdf_page_format: PdfPageFormatSchema,
    status: BulkExportJobStatusSchema,
    progress_percent: z.number().int().min(0).max(100),
    pages_exported: z.number().int().nonnegative(),
    databases_exported: z.number().int().nonnegative(),
    assets_bundled: z.number().int().nonnegative(),
    archive_blob_id: uuidV7Schema.nullable(),
    archive_filename: z.string().nullable(),
    archive_byte_size: z.number().int().nonnegative().nullable(),
    download_url: z.string().nullable(),
    error_message: z.string().nullable(),
    created_by: uuidV7Schema.nullable(),
    started_at: z.string().datetime().nullable(),
    completed_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('BulkExportJob');
export type BulkExportJob = z.infer<typeof BulkExportJobSchema>;

export const BulkExportJobListResponseSchema = z
  .object({
    items: z.array(BulkExportJobSchema),
  })
  .openapi('BulkExportJobListResponse');
export type BulkExportJobListResponse = z.infer<typeof BulkExportJobListResponseSchema>;

export function createEmptyImportStats(): ImportProgressStats {
  return {
    percent: 0,
    discovered_pages: 0,
    discovered_databases: 0,
    pages_imported: 0,
    databases_imported: 0,
    rows_imported: 0,
    blocks_imported: 0,
    files_rehosted: 0,
    relations_resolved: 0,
    rollups_resolved: 0,
    formulas_checked: 0,
    formulas_matched: 0,
    comments_imported: 0,
    links_resolved: 0,
    synced_blocks_resolved: 0,
    skipped_ai_blocks: 0,
    warnings_count: 0,
    rate_limit_retries: 0,
  };
}
