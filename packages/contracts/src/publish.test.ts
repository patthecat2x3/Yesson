import { describe, expect, it } from 'vitest';
import {
  CreateBulkExportRequestSchema,
  PublishPageRequestSchema,
  PublishSlugSchema,
  SinglePagePdfExportRequestSchema,
  createUuidV7,
} from './index.js';

describe('Publish to Web & Bulk Export Contracts (P-M09-03)', () => {
  it('validates custom public slugs and rejects invalid or reserved slugs', () => {
    expect(PublishSlugSchema.safeParse('engineering-handbook').success).toBe(true);
    expect(PublishSlugSchema.safeParse('q4-roadmap-2026').success).toBe(true);
    expect(PublishSlugSchema.safeParse('ab').success).toBe(false);
    expect(PublishSlugSchema.safeParse('Upper-Case').success).toBe(false);
    expect(PublishSlugSchema.safeParse('../escape').success).toBe(false);
    expect(PublishSlugSchema.safeParse('double--hyphen').success).toBe(false);
    expect(PublishSlugSchema.safeParse('api').success).toBe(false);
    expect(PublishSlugSchema.safeParse('admin').success).toBe(false);
    expect(PublishSlugSchema.safeParse('public').success).toBe(false);
  });

  it('validates PublishPageRequestSchema options and ISO expiration', () => {
    const workspaceId = createUuidV7();
    const parsed = PublishPageRequestSchema.parse({
      workspace_id: workspaceId,
      slug: 'product-docs',
      include_subpages: true,
      allow_editing: true,
      allow_comments: true,
      allow_duplicate_as_template: true,
      allow_search_indexing: false,
      expires_at: '2027-01-01T00:00:00.000Z',
      header_config: { show_breadcrumbs: true, show_search: true },
    });
    expect(parsed.slug).toBe('product-docs');
    expect(parsed.expires_at).toBe('2027-01-01T00:00:00.000Z');
  });

  it('validates CreateBulkExportRequestSchema across workspace and page scopes', () => {
    const workspaceId = createUuidV7();
    const blockId = createUuidV7();

    const wsJob = CreateBulkExportRequestSchema.parse({
      workspace_id: workspaceId,
      format: 'pdf',
    });
    expect(wsJob.scope).toBe('workspace');
    expect(wsJob.include_subpages).toBe(true);
    expect(wsJob.pdf_page_format).toBe('A4');
    expect(wsJob.wait).toBe(false);

    const invalidPageScope = CreateBulkExportRequestSchema.safeParse({
      workspace_id: workspaceId,
      scope: 'page',
      format: 'html',
    });
    expect(invalidPageScope.success).toBe(false);

    const validPageScope = CreateBulkExportRequestSchema.parse({
      workspace_id: workspaceId,
      scope: 'page',
      root_block_id: blockId,
      format: 'markdown_csv',
      pdf_page_format: 'Letter',
      wait: true,
    });
    expect(validPageScope.root_block_id).toBe(blockId);

    const singlePdf = SinglePagePdfExportRequestSchema.parse({
      workspace_id: workspaceId,
    });
    expect(singlePdf.pdf_page_format).toBe('A4');
    expect(singlePdf.include_cover).toBe(true);
  });
});
