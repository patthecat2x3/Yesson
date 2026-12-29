import path from 'node:path';
import { Readable } from 'node:stream';
import {
  type BulkExportFormat,
  type BulkExportJob,
  type CreateBulkExportRequest,
  type PropertyType,
  type SinglePagePdfExportRequest,
  createUuidV7,
  isUuidV7,
  serializeCsv,
} from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import type { Kysely } from 'kysely';
import PgBoss from 'pg-boss';
import * as Y from 'yjs';
import type {
  BlobAssetRow,
  BlockRow,
  CollectionRow,
  Database,
  ExportJobRow,
  PropertyDefRow,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { BlobAssetService, sanitizeFilename } from '../media/blobs.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import { yDocToObsidianMarkdown } from './export-mirror.js';
import {
  buildPdfExportUnavailableHttpError,
  evaluatePdfExportCapability,
  isChromiumUnavailableRuntimeError,
  type PdfExportCapabilityStatus,
  type PdfRenderer,
} from './pdf-renderer.js';
import { serializeYamlFrontmatter } from './yaml-frontmatter.js';
import {
  escapeHtml,
  extractBlockIconAndCover,
  loadHydratedYDoc,
  readBlobToBuffer,
  renderPrintHtmlDocument,
  renderYDocToHtmlBody,
  sanitizeExportSegment,
  sanitizeZipEntryPath,
} from './yjs-html-renderer.js';
import { buildZipBuffer } from './zip-reader.js';

export const BULK_EXPORT_QUEUE = 'yesson.bulk_export';
const MAX_INLINE_PDF_IMAGE_BYTES = 10 * 1024 * 1024;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function serializeExportJob(row: ExportJobRow): BulkExportJob {
  const downloadUrl =
    row.status === 'completed' && row.archive_blob_id
      ? `/api/export/jobs/${row.id}/download?workspace_id=${row.workspace_id}`
      : null;

  return {
    id: row.id,
    workspace_id: row.workspace_id,
    scope: row.scope,
    root_block_id: row.root_block_id,
    format: row.format,
    include_subpages: row.include_subpages,
    pdf_page_format: row.pdf_page_format,
    status: row.status,
    progress_percent: row.progress_percent,
    pages_exported: row.pages_exported,
    databases_exported: row.databases_exported,
    assets_bundled: row.assets_bundled,
    archive_blob_id: row.archive_blob_id,
    archive_filename: row.archive_filename,
    archive_byte_size: row.archive_byte_size !== null ? Number(row.archive_byte_size) : null,
    download_url: downloadUrl,
    error_message: row.error_message,
    created_by: row.created_by,
    started_at: toNullableIso(row.started_at),
    completed_at: toNullableIso(row.completed_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function relativePosixPath(fromDir: string, toFile: string): string {
  const rel = path.posix.relative(fromDir === '.' ? '' : fromDir, toFile);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function formatCellValue(
  value: unknown,
  propType: PropertyType,
  titleByBlockId: Map<string, string>,
): string {
  if (value === null || value === undefined) return '';
  if (propType === 'relation' && Array.isArray(value)) {
    return value.map((id) => titleByBlockId.get(String(id).toLowerCase()) ?? String(id)).join(', ');
  }
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec['start'] === 'string') {
      return rec['end'] ? `${rec['start']} -> ${String(rec['end'])}` : rec['start'];
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function deduplicatePath(candidate: string, used: Set<string>): string {
  const sanitized = sanitizeZipEntryPath(candidate);
  const lower = sanitized.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return sanitized;
  }
  const extIdx = sanitized.lastIndexOf('.');
  const hasExt = extIdx > sanitized.lastIndexOf('/');
  const stem = hasExt ? sanitized.slice(0, extIdx) : sanitized;
  const ext = hasExt ? sanitized.slice(extIdx) : '';
  let counter = 2;
  while (true) {
    const next = `${stem} (${counter})${ext}`;
    if (!used.has(next.toLowerCase())) {
      used.add(next.toLowerCase());
      return next;
    }
    counter += 1;
  }
}

const BLOB_URL_UUID_RE =
  /\/internal\/blobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

function collectBlobIdsFromUnknown(raw: unknown, out: Set<string>, depth = 0): void {
  if (depth > 16 || raw === null || raw === undefined) return;
  if (typeof raw === 'string') {
    BLOB_URL_UUID_RE.lastIndex = 0;
    let match = BLOB_URL_UUID_RE.exec(raw);
    while (match !== null) {
      if (match[1]) out.add(match[1].toLowerCase());
      match = BLOB_URL_UUID_RE.exec(raw);
    }
    return;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      collectBlobIdsFromUnknown(item, out, depth + 1);
    }
    return;
  }
  if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if ((k === 'blobId' || k === 'blob_id') && typeof v === 'string' && isUuidV7(v)) {
        out.add(v.toLowerCase());
      } else {
        collectBlobIdsFromUnknown(v, out, depth + 1);
      }
    }
  }
}

function collectBlobIdsFromYjsNode(
  node: Y.XmlFragment | Y.XmlElement | Y.XmlText | unknown,
  out: Set<string>,
  depth = 0,
): void {
  if (depth > 64 || !node) return;
  if (node instanceof Y.XmlElement) {
    const attrs = node.getAttributes();
    for (const [k, v] of Object.entries(attrs)) {
      if ((k === 'blobId' || k === 'blob_id') && typeof v === 'string' && isUuidV7(v)) {
        out.add(v.toLowerCase());
      } else if (typeof v === 'string') {
        collectBlobIdsFromUnknown(v, out, 0);
      }
    }
    for (let i = 0; i < node.length; i += 1) {
      collectBlobIdsFromYjsNode(node.get(i), out, depth + 1);
    }
    return;
  }
  if (node instanceof Y.XmlFragment) {
    for (let i = 0; i < node.length; i += 1) {
      collectBlobIdsFromYjsNode(node.get(i), out, depth + 1);
    }
    return;
  }
  if (node instanceof Y.XmlText) {
    const delta = node.toDelta() as Array<{ attributes?: Record<string, unknown> }>;
    for (const op of delta) {
      if (op.attributes) {
        collectBlobIdsFromUnknown(op.attributes, out, 0);
      }
    }
  }
}

function collectReferencedBlobIdsForBlock(
  block: BlockRow,
  ydoc: Y.Doc | null,
  out: Set<string>,
): void {
  collectBlobIdsFromUnknown(block.icon_cover, out, 0);
  collectBlobIdsFromUnknown(block.properties, out, 0);
  if (ydoc) {
    collectBlobIdsFromYjsNode(ydoc.getXmlFragment('prosemirror'), out, 0);
  }
}

export class BulkExportService {
  private readonly blobAssetService: BlobAssetService;
  private readonly getPdfCapability: () => PdfExportCapabilityStatus;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly blobStore: BlobStore,
    private readonly permissionsService: PermissionsService,
    private readonly securityPolicyService: SecurityPolicyService,
    private readonly pdfRenderer: PdfRenderer,
    getPdfCapability?: () => PdfExportCapabilityStatus,
  ) {
    this.blobAssetService = new BlobAssetService(db, blobStore);
    this.getPdfCapability = getPdfCapability ?? (() => evaluatePdfExportCapability());
  }

  private assertPdfExportAvailable(): PdfExportCapabilityStatus {
    const cap = this.getPdfCapability();
    if (!cap.available) {
      throw buildPdfExportUnavailableHttpError(cap);
    }
    return cap;
  }

  private async renderPdfOrThrow503(html: string, format: 'A4' | 'Letter'): Promise<Buffer> {
    const cap = this.assertPdfExportAvailable();
    try {
      return await this.pdfRenderer.renderHtmlToPdf(html, { format });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (isChromiumUnavailableRuntimeError(err)) {
        throw buildPdfExportUnavailableHttpError(
          {
            ...cap,
            available: false,
            reason: 'chromium_launch_failed',
            message: null,
            chromiumAvailable: false,
            guidance: [],
          },
          err instanceof Error ? err.message : undefined,
        );
      }
      throw err;
    }
  }

  private async appendOutbox(
    workspaceId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: eventType,
        actor_id: typeof payload['actor_id'] === 'string' ? payload['actor_id'] : null,
        payload: JSON.stringify(payload),
      })
      .execute();
  }

  private async assertBulkExportMember(
    workspaceId: string,
    actorId: string | null,
  ): Promise<{ isLegacyOpen: boolean; isAdmin: boolean }> {
    const actor = await this.permissionsService.resolveActor(workspaceId, actorId);
    if (actor.isLegacyOpenWorkspace) {
      return { isLegacyOpen: true, isAdmin: true };
    }
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (!actor.isNonGuestMember) {
      throw new HttpError(
        403,
        'forbidden',
        'Non-guest workspace membership required for bulk export jobs',
      );
    }
    const isAdmin =
      actor.workspaceRole === 'workspace_owner' || actor.workspaceRole === 'membership_admin';
    return { isLegacyOpen: false, isAdmin };
  }

  async createExportJob(
    input: CreateBulkExportRequest,
    actorId: string | null,
  ): Promise<BulkExportJob> {
    const workspaceId = input.workspace_id;
    const rootBlockId = input.scope === 'page' ? (input.root_block_id ?? null) : null;

    await this.securityPolicyService.assertExportAllowed(workspaceId, rootBlockId);

    if (input.scope === 'page') {
      if (!rootBlockId) {
        throw new HttpError(400, 'validation_error', 'root_block_id is required for page export');
      }
      await this.permissionsService.assertCan(workspaceId, rootBlockId, actorId, 'read');
    } else {
      await this.assertBulkExportMember(workspaceId, actorId);
    }

    if (input.format === 'pdf') {
      this.assertPdfExportAvailable();
    }

    const jobId = createUuidV7();
    const now = new Date();
    const row = await this.db
      .insertInto('export_job')
      .values({
        id: jobId,
        workspace_id: workspaceId,
        scope: input.scope,
        root_block_id: rootBlockId,
        format: input.format,
        include_subpages: input.include_subpages,
        pdf_page_format: input.pdf_page_format,
        status: 'queued',
        progress_percent: 0,
        pages_exported: 0,
        databases_exported: 0,
        assets_bundled: 0,
        created_by: actorId,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await this.appendOutbox(workspaceId, 'export.bulk_started', {
      workspace_id: workspaceId,
      job_id: jobId,
      scope: input.scope,
      block_id: rootBlockId,
      format: input.format,
      actor_id: actorId,
    });

    return serializeExportJob(row);
  }

  async getExportJob(
    workspaceId: string,
    jobId: string,
    actorId: string | null,
  ): Promise<BulkExportJob> {
    const { isLegacyOpen, isAdmin } = await this.assertBulkExportMember(workspaceId, actorId);

    const row = await this.db
      .selectFrom('export_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', jobId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Export job ${jobId} not found`);
    }
    if (!isLegacyOpen && !isAdmin && row.created_by !== actorId) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to access this export job');
    }
    return serializeExportJob(row);
  }

  async listExportJobs(workspaceId: string, actorId: string | null): Promise<BulkExportJob[]> {
    const { isLegacyOpen, isAdmin } = await this.assertBulkExportMember(workspaceId, actorId);

    let query = this.db
      .selectFrom('export_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId);

    if (!isLegacyOpen && !isAdmin && actorId) {
      query = query.where('created_by', '=', actorId);
    }

    const rows = await query.orderBy('created_at', 'desc').limit(50).execute();

    return rows.map(serializeExportJob);
  }

  private async collectExportBlocks(
    workspaceId: string,
    scope: 'workspace' | 'page',
    rootBlockId: string | null,
    includeSubpages: boolean,
    actorId: string | null,
  ): Promise<BlockRow[]> {
    const allBlocks = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('deleted_at', 'is', null)
      .orderBy('sort_key', 'asc')
      .orderBy('created_at', 'asc')
      .execute();

    if (allBlocks.length === 0) return [];

    // Exclude blocks in teamspaces where `disable_export = true`
    const tsRows = await this.db
      .selectFrom('teamspace')
      .select(['id', 'security_policy'])
      .where('workspace_id', '=', workspaceId)
      .execute();
    const exportDisabledTeamspaces = new Set<string>();
    for (const ts of tsRows) {
      const pol =
        ts.security_policy && typeof ts.security_policy === 'object'
          ? (ts.security_policy as Record<string, unknown>)
          : {};
      if (pol['disable_export'] === true) {
        exportDisabledTeamspaces.add(ts.id);
      }
    }

    // Filter strictly through PermissionsService readable ACL set
    const readableIds = await this.permissionsService.getReadableBlockIds(
      workspaceId,
      actorId,
      allBlocks.map((b) => b.id),
    );

    const allowedBlocks = allBlocks.filter(
      (b) =>
        readableIds.has(b.id) && (!b.teamspace_id || !exportDisabledTeamspaces.has(b.teamspace_id)),
    );

    if (scope === 'workspace') {
      return allowedBlocks;
    }

    if (!rootBlockId) return [];
    const allowedById = new Map(allowedBlocks.map((b) => [b.id, b]));
    const root = allowedById.get(rootBlockId);
    if (!root) return [];

    if (!includeSubpages) {
      return [root];
    }

    const childrenByParent = new Map<string, BlockRow[]>();
    for (const b of allowedBlocks) {
      if (!b.parent_id) continue;
      const list = childrenByParent.get(b.parent_id) ?? [];
      list.push(b);
      childrenByParent.set(b.parent_id, list);
    }

    const subtree: BlockRow[] = [];
    const seen = new Set<string>();
    const queue: BlockRow[] = [root];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (seen.has(curr.id)) continue;
      seen.add(curr.id);
      subtree.push(curr);
      for (const child of childrenByParent.get(curr.id) ?? []) {
        queue.push(child);
      }
    }
    return subtree;
  }

  private async filterBlobsByOwnerBlockAcl(
    workspaceId: string,
    blobs: readonly BlobAssetRow[],
    actorId: string | null,
    preAuthorizedBlockIds?: ReadonlySet<string>,
  ): Promise<BlobAssetRow[]> {
    const ownerIdsToCheck = new Set<string>();
    for (const b of blobs) {
      if (b.block_id && (!preAuthorizedBlockIds || !preAuthorizedBlockIds.has(b.block_id))) {
        ownerIdsToCheck.add(b.block_id);
      }
    }

    let readableExtraOwnerIds = new Set<string>();
    if (ownerIdsToCheck.size > 0) {
      const activeOwners = await this.db
        .selectFrom('block')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where('id', 'in', [...ownerIdsToCheck])
        .execute();
      const activeIds = activeOwners.map((r) => r.id);
      if (activeIds.length > 0) {
        readableExtraOwnerIds = await this.permissionsService.getReadableBlockIds(
          workspaceId,
          actorId,
          activeIds,
        );
      }
    }

    return blobs.filter(
      (b) =>
        b.block_id === null ||
        (preAuthorizedBlockIds?.has(b.block_id) ?? false) ||
        readableExtraOwnerIds.has(b.block_id),
    );
  }

  private async resolveBlobDataUriMap(
    blobs: readonly BlobAssetRow[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const blob of blobs) {
      if (!blob.mime_type.startsWith('image/')) continue;
      if (Number(blob.byte_size) > MAX_INLINE_PDF_IMAGE_BYTES) continue;
      const bytes = await readBlobToBuffer(this.blobStore, blob.storage_key);
      if (!bytes) continue;
      map.set(blob.id, `data:${blob.mime_type};base64,${bytes.toString('base64')}`);
    }
    return map;
  }

  /**
   * Executes a queued `export_job`: collects ACL-filtered blocks, databases & BlobStore assets,
   * renders Markdown/CSV, HTML, or Playwright PDFs, packages a sanitized ZIP via `buildZipBuffer`,
   * stores the archive in `BlobStore`, and updates the `export_job` row.
   */
  async processExportJob(
    jobId: string,
    workspaceId: string,
    actorId: string | null,
  ): Promise<BulkExportJob> {
    const existing = await this.db
      .selectFrom('export_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', jobId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Export job ${jobId} not found`);
    }

    const startedAt = new Date();
    await this.db
      .updateTable('export_job')
      .set({
        status: 'running',
        progress_percent: 10,
        started_at: startedAt,
        error_message: null,
        updated_at: startedAt,
      })
      .where('id', '=', jobId)
      .execute();

    try {
      await this.securityPolicyService.assertExportAllowed(workspaceId, existing.root_block_id);
      if (existing.format === 'pdf') {
        this.assertPdfExportAvailable();
      }

      const blocks = await this.collectExportBlocks(
        workspaceId,
        existing.scope,
        existing.root_block_id,
        existing.include_subpages,
        actorId ?? existing.created_by,
      );

      const blockById = new Map(blocks.map((b) => [b.id, b]));
      const titleByBlockIdLower = new Map(blocks.map((b) => [b.id.toLowerCase(), b.title]));

      const collections: CollectionRow[] =
        blocks.length > 0
          ? await this.db
              .selectFrom('collection')
              .selectAll()
              .where('workspace_id', '=', workspaceId)
              .where(
                'block_id',
                'in',
                blocks.map((b) => b.id),
              )
              .execute()
          : [];

      const collectionByBlockId = new Map(collections.map((c) => [c.block_id, c]));
      const collectionIds = collections.map((c) => c.id);

      const propsByCollection = new Map<string, PropertyDefRow[]>();
      if (collectionIds.length > 0) {
        const allProps = await this.db
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', workspaceId)
          .where('collection_id', 'in', collectionIds)
          .orderBy('sort_key', 'asc')
          .execute();
        for (const p of allProps) {
          const list = propsByCollection.get(p.collection_id) ?? [];
          list.push(p);
          propsByCollection.set(p.collection_id, list);
        }
      }

      const pageBlocks = blocks.filter(
        (b) => b.type !== 'database' && !collectionByBlockId.has(b.id),
      );
      const dbBlocks = blocks.filter((b) => b.type === 'database' || collectionByBlockId.has(b.id));

      // Hydrate ACL-authorized page Yjs docs once and collect ONLY blobs referenced by exported blocks (BUG-033)
      const ydocByPageId = new Map<string, Y.Doc>();
      const referencedBlobIds = new Set<string>();
      for (const page of pageBlocks) {
        const ydoc = await loadHydratedYDoc(this.db, workspaceId, page.id);
        ydocByPageId.set(page.id, ydoc);
        collectReferencedBlobIdsForBlock(page, ydoc, referencedBlobIds);
      }
      for (const dbBlock of dbBlocks) {
        collectReferencedBlobIdsForBlock(dbBlock, null, referencedBlobIds);
      }

      // Load ONLY blobs explicitly referenced by the ACL-authorized exported blocks (excluding export ZIPs)
      // AND verify `blob_asset.block_id` ownership ACLs so referencing a private page's blob UUID cannot exfiltrate it (BUG-033 / BUG-034)
      const referencedIdsList = [...referencedBlobIds];
      const candidateBlobs =
        referencedIdsList.length > 0
          ? await this.db
              .selectFrom('blob_asset')
              .selectAll()
              .where('workspace_id', '=', workspaceId)
              .where('mime_type', '!=', 'application/zip')
              .where('id', 'in', referencedIdsList)
              .execute()
          : [];
      const exportedBlockIdSet = new Set(blocks.map((b) => b.id));
      const allBlobs = await this.filterBlobsByOwnerBlockAcl(
        workspaceId,
        candidateBlobs,
        actorId ?? existing.created_by,
        exportedBlockIdSet,
      );

      const assetFilenameByBlobId = new Map<string, string>();
      const usedAssetNames = new Set<string>();
      const zipFiles: Array<{ name: string; content: string | Buffer }> = [];
      let assetsBundled = 0;

      for (const blob of allBlobs) {
        const safeOriginal = sanitizeFilename(blob.original_filename);
        const candidate = `assets/${blob.sha256.slice(0, 10)}-${sanitizeExportSegment(safeOriginal, 'asset')}`;
        // Preserve extension cleanly
        const ext = path.extname(safeOriginal);
        const withExt =
          ext && !candidate.toLowerCase().endsWith(ext.toLowerCase())
            ? `${candidate}${ext}`
            : candidate;
        const finalAssetPath = deduplicatePath(withExt, usedAssetNames);
        const assetFileNameOnly = finalAssetPath.replace(/^assets\//, '');
        assetFilenameByBlobId.set(blob.id, assetFileNameOnly);

        if (existing.format !== 'pdf') {
          const buf = await readBlobToBuffer(this.blobStore, blob.storage_key);
          if (buf) {
            zipFiles.push({ name: finalAssetPath, content: buf });
            assetsBundled += 1;
          }
        }
      }

      // Compute clean directory paths for each block in the exported hierarchy
      const dirForBlock = (block: BlockRow): string => {
        const chain: string[] = [];
        let parentId = block.parent_id;
        const guard = new Set<string>([block.id]);
        while (parentId && !guard.has(parentId)) {
          guard.add(parentId);
          const parent = blockById.get(parentId);
          if (!parent) break;
          chain.unshift(sanitizeExportSegment(parent.title, 'Untitled'));
          parentId = parent.parent_id;
        }
        return chain.join('/');
      };

      const usedEntryPaths = new Set<string>(zipFiles.map((f) => f.name.toLowerCase()));

      // Precompute relative paths for cross-page links
      const extForFormat: Record<BulkExportFormat, string> = {
        markdown_csv: '.md',
        html: '.html',
        pdf: '.pdf',
      };
      const ext = extForFormat[existing.format];
      const filePathByBlockId = new Map<string, string>();
      const targetPathByBlockIdLower = new Map<string, { relPathNoExt: string; title: string }>();

      for (const page of pageBlocks) {
        const dir = dirForBlock(page);
        const baseName = sanitizeExportSegment(page.title, 'Untitled');
        const rawPath = dir ? `${dir}/${baseName}${ext}` : `${baseName}${ext}`;
        const finalPath = deduplicatePath(rawPath, usedEntryPaths);
        filePathByBlockId.set(page.id, finalPath);
        targetPathByBlockIdLower.set(page.id.toLowerCase(), {
          relPathNoExt: finalPath.slice(0, -ext.length),
          title: page.title,
        });
      }

      const inlineDataUriByBlobId =
        existing.format === 'pdf'
          ? await this.resolveBlobDataUriMap(allBlobs)
          : new Map<string, string>();
      if (existing.format === 'pdf') {
        assetsBundled = inlineDataUriByBlobId.size;
      }

      let pagesExported = 0;
      let databasesExported = 0;
      const tocEntries: Array<{ title: string; href: string; kind: 'page' | 'database' }> = [];

      // 1. Export Pages
      for (let i = 0; i < pageBlocks.length; i += 1) {
        const page = pageBlocks[i]!;
        const entryPath = filePathByBlockId.get(page.id)!;
        const currentDir = path.posix.dirname(entryPath);
        const ydoc =
          ydocByPageId.get(page.id) ?? (await loadHydratedYDoc(this.db, workspaceId, page.id));

        if (existing.format === 'markdown_csv') {
          const frontmatter = serializeYamlFrontmatter({
            id: page.id,
            title: page.title,
            type: page.type,
            created_at: toIso(page.created_at),
            updated_at: toIso(page.updated_at),
          });
          const bodyMd = yDocToObsidianMarkdown(ydoc, {
            currentDirPosix: currentDir,
            targetPathByBlockId: targetPathByBlockIdLower,
            assetFilenameByBlobId,
          });
          zipFiles.push({
            name: entryPath,
            content: `${frontmatter}\n# ${page.title}\n\n${bodyMd}\n`,
          });
        } else if (existing.format === 'html') {
          const meta = extractBlockIconAndCover(page);
          const bodyHtml = renderYDocToHtmlBody(ydoc, {
            resolvePageLink: (targetIdLower, label) => {
              const target = blocks.find((b) => b.id.toLowerCase() === targetIdLower);
              if (!target) return null;
              const targetFile = filePathByBlockId.get(target.id);
              if (!targetFile) return null;
              return {
                href: relativePosixPath(currentDir, targetFile),
                label: label || target.title,
              };
            },
            resolveBlobSrc: (blobId) => {
              const assetName = assetFilenameByBlobId.get(blobId);
              return assetName ? relativePosixPath(currentDir, `assets/${assetName}`) : null;
            },
          });
          const htmlDoc = renderPrintHtmlDocument({
            title: page.title,
            icon: meta.icon,
            font: meta.font,
            fullWidth: meta.fullWidth,
            smallText: meta.smallText,
            bodyHtml,
          });
          zipFiles.push({ name: entryPath, content: htmlDoc });
          tocEntries.push({ title: page.title, href: entryPath, kind: 'page' });
        } else {
          // Print-fidelity Playwright PDF
          const meta = extractBlockIconAndCover(page);
          const bodyHtml = renderYDocToHtmlBody(ydoc, {
            resolveBlobSrc: (blobId) => inlineDataUriByBlobId.get(blobId) ?? null,
          });
          const htmlDoc = renderPrintHtmlDocument({
            title: page.title,
            icon: meta.icon,
            font: meta.font,
            fullWidth: meta.fullWidth,
            smallText: meta.smallText,
            pdfPageFormat: existing.pdf_page_format,
            bodyHtml,
          });
          const pdfBuf = await this.renderPdfOrThrow503(htmlDoc, existing.pdf_page_format);
          zipFiles.push({ name: entryPath, content: pdfBuf });
        }

        pagesExported += 1;
        if (pageBlocks.length > 0 && (i % 5 === 0 || i === pageBlocks.length - 1)) {
          const pct = Math.min(85, 15 + Math.round(((i + 1) / pageBlocks.length) * 65));
          await this.db
            .updateTable('export_job')
            .set({ progress_percent: pct, pages_exported: pagesExported, updated_at: new Date() })
            .where('id', '=', jobId)
            .execute();
        }
      }

      // 2. Export Databases (CSV + HTML / PDF summary)
      for (const dbBlock of dbBlocks) {
        const col = collectionByBlockId.get(dbBlock.id);
        if (!col) continue;
        const props = propsByCollection.get(col.id) ?? [];
        const rows = blocks.filter((b) => b.parent_id === dbBlock.id && b.type === 'database_row');
        const dir = dirForBlock(dbBlock);
        const dbName = sanitizeExportSegment(dbBlock.title, 'Database');
        const dbFolder = dir ? `${dir}/${dbName}` : dbName;

        const headers = ['Title', ...props.filter((p) => p.type !== 'title').map((p) => p.name)];
        const csvRows = rows.map((row) => {
          const rowProps =
            row.properties && typeof row.properties === 'object'
              ? (row.properties as Record<string, unknown>)
              : {};
          return [
            row.title,
            ...props
              .filter((p) => p.type !== 'title')
              .map((p) =>
                formatCellValue(rowProps[p.id], p.type as PropertyType, titleByBlockIdLower),
              ),
          ];
        });

        const csvContent = serializeCsv(headers, csvRows);

        if (existing.format === 'markdown_csv' || existing.format === 'html') {
          const csvPath = deduplicatePath(`${dbFolder}/${dbName}.csv`, usedEntryPaths);
          zipFiles.push({ name: csvPath, content: csvContent });
        }

        if (existing.format === 'html' || existing.format === 'pdf') {
          const tableHtml = `
            <table class="yesson-table">
              <thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
              <tbody>
                ${csvRows
                  .map(
                    (r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          `;
          const docHtml = renderPrintHtmlDocument({
            title: dbBlock.title,
            pdfPageFormat: existing.pdf_page_format,
            bodyHtml: tableHtml,
          });
          if (existing.format === 'html') {
            const htmlPath = deduplicatePath(`${dbFolder}/index.html`, usedEntryPaths);
            zipFiles.push({ name: htmlPath, content: docHtml });
            tocEntries.push({ title: dbBlock.title, href: htmlPath, kind: 'database' });
          } else {
            const pdfPath = deduplicatePath(`${dbFolder}/${dbName}.pdf`, usedEntryPaths);
            const pdfBuf = await this.renderPdfOrThrow503(docHtml, existing.pdf_page_format);
            zipFiles.push({ name: pdfPath, content: pdfBuf });
          }
        }

        databasesExported += 1;
      }

      // 3. HTML root index.html Table of Contents
      if (existing.format === 'html') {
        const indexPath = deduplicatePath('index.html', usedEntryPaths);
        const tocBody =
          tocEntries.length > 0
            ? `<ul>${tocEntries
                .map(
                  (e) =>
                    `<li><a href="${escapeHtml(e.href)}">${e.kind === 'database' ? '🗂️' : '📄'} ${escapeHtml(e.title)}</a></li>`,
                )
                .join('')}</ul>`
            : '<p>No pages exported.</p>';
        zipFiles.push({
          name: indexPath,
          content: renderPrintHtmlDocument({
            title: 'Yesson Export Index',
            bodyHtml: tocBody,
          }),
        });
      }

      // 4. Export Manifest JSON
      const manifest = {
        schema_version: 1,
        job_id: jobId,
        workspace_id: workspaceId,
        scope: existing.scope,
        root_block_id: existing.root_block_id,
        format: existing.format,
        exported_at: new Date().toISOString(),
        pages_exported: pagesExported,
        databases_exported: databasesExported,
        assets_bundled: assetsBundled,
        files: zipFiles.map((f) => f.name),
      };
      zipFiles.push({
        name: 'export-manifest.json',
        content: JSON.stringify(manifest, null, 2),
      });

      // 5. Build ZIP and upload into BlobStore
      const zipBuffer = buildZipBuffer(zipFiles);
      const archiveFilename = `yesson-export-${existing.format}-${jobId.slice(0, 8)}.zip`;
      const uploadedBlob = await this.blobAssetService.uploadStream({
        workspaceId,
        originalFilename: archiveFilename,
        mimeType: 'application/zip',
        createdBy: actorId ?? existing.created_by,
        stream: Readable.from(zipBuffer),
      });

      const completedAt = new Date();
      const updated = await this.db
        .updateTable('export_job')
        .set({
          status: 'completed',
          progress_percent: 100,
          pages_exported: pagesExported,
          databases_exported: databasesExported,
          assets_bundled: assetsBundled,
          archive_blob_id: uploadedBlob.id,
          archive_filename: archiveFilename,
          archive_byte_size: zipBuffer.byteLength,
          completed_at: completedAt,
          updated_at: completedAt,
        })
        .where('id', '=', jobId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.appendOutbox(workspaceId, 'export.bulk_completed', {
        workspace_id: workspaceId,
        job_id: jobId,
        scope: existing.scope,
        block_id: existing.root_block_id,
        format: existing.format,
        filename: archiveFilename,
        pages_exported: pagesExported,
        databases_exported: databasesExported,
        assets_bundled: assetsBundled,
        byte_size: zipBuffer.byteLength,
        actor_id: actorId ?? existing.created_by,
      });

      return serializeExportJob(updated);
    } catch (err) {
      const failedAt = new Date();
      const message = err instanceof Error ? err.message : 'Bulk export failed';
      await this.db
        .updateTable('export_job')
        .set({
          status: 'failed',
          error_message: message.slice(0, 1000),
          completed_at: failedAt,
          updated_at: failedAt,
        })
        .where('id', '=', jobId)
        .execute();
      throw err;
    }
  }

  async openExportArchive(
    workspaceId: string,
    jobId: string,
    actorId: string | null,
  ): Promise<{
    stream: ReadableStream<Uint8Array>;
    filename: string;
    byteSize: number | null;
  }> {
    const job = await this.getExportJob(workspaceId, jobId, actorId);
    await this.securityPolicyService.assertExportAllowed(workspaceId, job.root_block_id);

    if (job.status !== 'completed' || !job.archive_blob_id) {
      throw new HttpError(409, 'conflict', 'Export archive is not ready for download');
    }

    const blobRow = await this.db
      .selectFrom('blob_asset')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', job.archive_blob_id)
      .executeTakeFirst();

    if (!blobRow) {
      throw new HttpError(404, 'not_found', 'Export archive blob not found');
    }

    const stream = await this.blobStore.get(blobRow.storage_key);
    return {
      stream,
      filename: job.archive_filename ?? `yesson-export-${jobId.slice(0, 8)}.zip`,
      byteSize: job.archive_byte_size ?? Number(blobRow.byte_size),
    };
  }

  async exportSinglePagePdf(
    workspaceId: string,
    blockId: string,
    input: SinglePagePdfExportRequest,
    actorId: string | null,
  ): Promise<{ buffer: Buffer; filename: string }> {
    await this.securityPolicyService.assertExportAllowed(workspaceId, blockId);
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'read');
    this.assertPdfExportAvailable();

    const block = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!block) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const ydoc = await loadHydratedYDoc(this.db, workspaceId, block.id);
    const referencedBlobIds = new Set<string>();
    collectReferencedBlobIdsForBlock(block, ydoc, referencedBlobIds);
    const referencedIdsList = [...referencedBlobIds];
    const candidateBlobs =
      referencedIdsList.length > 0
        ? await this.db
            .selectFrom('blob_asset')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('mime_type', 'like', 'image/%')
            .where('id', 'in', referencedIdsList)
            .execute()
        : [];
    const blobs = await this.filterBlobsByOwnerBlockAcl(
      workspaceId,
      candidateBlobs,
      actorId,
      new Set([block.id]),
    );
    const inlineDataUriByBlobId = await this.resolveBlobDataUriMap(blobs);

    const meta = extractBlockIconAndCover(block);
    const bodyHtml = renderYDocToHtmlBody(ydoc, {
      resolveBlobSrc: (blobId) => inlineDataUriByBlobId.get(blobId) ?? null,
    });

    const htmlDoc = renderPrintHtmlDocument({
      title: block.title,
      icon: meta.icon,
      coverSrc: input.include_cover ? meta.coverSrc : null,
      font: meta.font,
      fullWidth: meta.fullWidth,
      smallText: meta.smallText,
      pdfPageFormat: input.pdf_page_format,
      bodyHtml,
    });

    const buffer = await this.renderPdfOrThrow503(htmlDoc, input.pdf_page_format);
    const filename = `${sanitizeExportSegment(block.title, 'page')}.pdf`;

    await this.appendOutbox(workspaceId, 'export.pdf_completed', {
      workspace_id: workspaceId,
      block_id: blockId,
      filename,
      format: input.pdf_page_format,
      byte_size: buffer.byteLength,
      actor_id: actorId,
    });

    return { buffer, filename };
  }
}

export interface BulkExportWorkerOptions {
  databaseUrl?: string;
  onError?: (err: unknown) => void;
}

/**
 * `pg-boss` v10 async job worker for Bulk Workspace & Subtree Exports (`yesson.bulk_export`).
 * Gracefully falls back to in-process background execution when `databaseUrl` is unavailable.
 */
export class BulkExportWorker {
  private boss: PgBoss | null = null;
  private readonly databaseUrl?: string;
  private readonly onError?: (err: unknown) => void;

  constructor(
    private readonly service: BulkExportService,
    options: BulkExportWorkerOptions = {},
  ) {
    if (options.databaseUrl !== undefined) {
      this.databaseUrl = options.databaseUrl;
    }
    if (options.onError !== undefined) {
      this.onError = options.onError;
    }
  }

  get pgBossActive(): boolean {
    return this.boss !== null;
  }

  async start(): Promise<void> {
    if (!this.databaseUrl || this.boss) return;
    try {
      const boss = new PgBoss({
        connectionString: this.databaseUrl,
      });
      await boss.start();
      await boss.createQueue(BULK_EXPORT_QUEUE);
      await boss.work<{ jobId: string; workspaceId: string; actorId: string | null }>(
        BULK_EXPORT_QUEUE,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            const { jobId, workspaceId, actorId } = job.data;
            await this.service.processExportJob(jobId, workspaceId, actorId);
          }
        },
      );
      this.boss = boss;
    } catch {
      this.boss = null;
    }
  }

  async stop(): Promise<void> {
    if (this.boss) {
      await this.boss.stop({ graceful: false });
      this.boss = null;
    }
  }

  async enqueue(jobId: string, workspaceId: string, actorId: string | null): Promise<void> {
    if (this.boss) {
      await this.boss.send(BULK_EXPORT_QUEUE, { jobId, workspaceId, actorId });
      return;
    }
    // In-process async fallback when pg-boss is disabled (e.g. unit tests)
    void this.service.processExportJob(jobId, workspaceId, actorId).catch((err) => {
      this.onError?.(err);
    });
  }
}
