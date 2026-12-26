import { Readable } from 'node:stream';
import {
  type ImportEntityType,
  type ImportJob,
  type ImportJobPhase,
  type ImportJobStatus,
  type ImportProgressStats,
  type ImportSource,
  type ParityFormulaCheck,
  type ParityPageSummary,
  type ParityReport,
  type ParitySkippedBlock,
  type ParityWarning,
  type PropertyType,
  type RelationPropertyConfig,
  type RollupFunction,
  type RollupPropertyConfig,
  createEmptyImportStats,
  createUuidV7,
  generateSortKeyBetween,
} from '@yesson/contracts';
import { formatFormulaValue } from '@yesson/formula';
import type { BlobStore } from '@yesson/storage';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { BlockRow, Database, ImportJobRow, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { evaluateFormulasForRows, validateFormulaPropertyConfig } from '../databases/formulas.js';
import { evaluateRollupsForRows } from '../databases/rollups.js';
import { BlobAssetService } from '../media/blobs.js';
import type { DnsResolver } from '../media/ssrf.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import { extractProjectionsFromYDoc } from '../projections/extractor.js';
import { type FetchLike, NotionApiClient } from './notion-client.js';
import {
  type NotionBlock,
  type NotionDatabase,
  type NotionFileObject,
  type NotionPage,
  type NotionPropertySchema,
  type NotionPropertyValue,
  extractRichTextPlain,
  normalizeNotionId,
} from './notion-types.js';
import { appendNotionBlocksToYjs, rewriteYDocDeferredReferences } from './yjs-builder.js';

export interface ImportCursorState {
  searchDone: boolean;
  searchCursor: string | null;
  includeComments: boolean;
  discoveredPages: NotionPage[];
  discoveredDatabases: NotionDatabase[];
  /** External database IDs whose rows have been fully queried & imported */
  rowsImportedDbIds: string[];
  /** Per-database query cursor for mid-query resume */
  rowQueryCursors: Record<string, string | null>;
  /** External page/row IDs whose block trees have been imported */
  blocksImportedExtIds: string[];
  /** External page/row IDs whose Pass 2 links have been resolved */
  pass2LinksDoneExtIds: string[];
  /** External page/row IDs whose Pass 2 comments have been imported */
  pass2CommentsDoneExtIds: string[];
  /** Pending relation property schemas to wire in Pass 2 */
  pendingRelations: Array<{
    collectionId: string;
    propertyId: string;
    propertyName: string;
    extDatabaseId: string;
    extTargetDatabaseId: string;
    relationType: 'single_property' | 'dual_property';
    extSyncedPropertyId?: string;
    extSyncedPropertyName?: string;
  }>;
  /** Pending row-level relation edges staged in Pass 1 */
  pendingRowRelations: Array<{
    collectionId: string;
    propertyId: string;
    sourceRowId: string;
    targetExtRowIds: string[];
  }>;
  /** Pending rollup property schemas to wire in Pass 2 */
  pendingRollups: Array<{
    collectionId: string;
    propertyId: string;
    extRelationPropertyId?: string;
    extRelationPropertyName?: string;
    extRollupPropertyId?: string;
    extRollupPropertyName?: string;
    functionName: string;
  }>;
  /** Pending formula property schemas to validate & compare in Pass 2 */
  pendingFormulas: Array<{
    collectionId: string;
    collectionTitle: string;
    propertyId: string;
    propertyName: string;
    expression: string;
  }>;
  /** Notion-reported formula results captured during Pass 1 for exact Formula 2.0 parity check */
  notionFormulaSnapshots: Array<{
    collectionId: string;
    propertyId: string;
    rowId: string;
    rowTitle: string;
    notionValue: string | null;
  }>;
  /** Synced block original block ID -> { syncGroupId, sourcePageId } */
  syncedOrigins: Record<string, { syncGroupId: string; sourcePageId: string }>;
  /** Per-page parity tracking keyed by external_id */
  pageSummaries: Record<string, ParityPageSummary>;
  formulaChecks: ParityFormulaCheck[];
  skippedAiBlocks: ParitySkippedBlock[];
  warnings: ParityWarning[];
  pass2RelationsDone: boolean;
  pass2FormulasDone: boolean;
}

function createEmptyCursorState(includeComments: boolean): ImportCursorState {
  return {
    searchDone: false,
    searchCursor: null,
    includeComments,
    discoveredPages: [],
    discoveredDatabases: [],
    rowsImportedDbIds: [],
    rowQueryCursors: {},
    blocksImportedExtIds: [],
    pass2LinksDoneExtIds: [],
    pass2CommentsDoneExtIds: [],
    pendingRelations: [],
    pendingRowRelations: [],
    pendingRollups: [],
    pendingFormulas: [],
    notionFormulaSnapshots: [],
    syncedOrigins: {},
    pageSummaries: {},
    formulaChecks: [],
    skippedAiBlocks: [],
    warnings: [],
    pass2RelationsDone: false,
    pass2FormulasDone: false,
  };
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseJsonObject<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as T;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      // fall through
    }
  }
  return fallback;
}

export function serializeImportJob(row: ImportJobRow): ImportJob {
  const stats = {
    ...createEmptyImportStats(),
    ...parseJsonObject<Partial<ImportProgressStats>>(row.stats, {}),
  };
  const parityReport = row.parity_report
    ? parseJsonObject<ParityReport | null>(row.parity_report, null)
    : null;

  return {
    id: row.id,
    workspace_id: row.workspace_id,
    source: row.source,
    status: row.status,
    phase: row.phase as ImportJobPhase,
    stats,
    parity_report: parityReport,
    error_message: row.error_message,
    created_by: row.created_by,
    started_at: toNullableIso(row.started_at),
    completed_at: toNullableIso(row.completed_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapNotionPropertyType(notionType: string): PropertyType {
  switch (notionType) {
    case 'title':
      return 'title';
    case 'rich_text':
      return 'text';
    case 'number':
      return 'number';
    case 'select':
      return 'select';
    case 'multi_select':
      return 'multi_select';
    case 'status':
      return 'status';
    case 'date':
      return 'date';
    case 'people':
      return 'person';
    case 'files':
      return 'files';
    case 'checkbox':
      return 'checkbox';
    case 'url':
      return 'url';
    case 'email':
      return 'email';
    case 'phone_number':
      return 'phone';
    case 'created_time':
      return 'created_time';
    case 'created_by':
      return 'created_by';
    case 'last_edited_time':
      return 'last_edited_time';
    case 'last_edited_by':
      return 'last_edited_by';
    case 'unique_id':
      return 'unique_id';
    case 'place':
      return 'place';
    case 'relation':
      return 'relation';
    case 'rollup':
      return 'rollup';
    case 'formula':
      return 'formula';
    default:
      return 'text';
  }
}

function buildInitialPropertyConfig(schema: NotionPropertySchema): Record<string, unknown> {
  switch (schema.type) {
    case 'number':
      return { format: schema.number?.format ?? 'number' };
    case 'select':
      return {
        options: (schema.select?.options ?? []).map((opt) => ({
          id: opt.id ?? createUuidV7(),
          name: opt.name,
          color: opt.color ?? 'default',
        })),
      };
    case 'multi_select':
      return {
        options: (schema.multi_select?.options ?? []).map((opt) => ({
          id: opt.id ?? createUuidV7(),
          name: opt.name,
          color: opt.color ?? 'default',
        })),
      };
    case 'status': {
      const options = (schema.status?.options ?? []).map((opt) => ({
        id: opt.id ?? createUuidV7(),
        name: opt.name,
        color: opt.color ?? 'default',
      }));
      const groups = (schema.status?.groups ?? []).map((g) => ({
        id: g.id ?? createUuidV7(),
        name: g.name,
        color: g.color ?? 'gray',
        option_ids: g.option_ids ?? [],
      }));
      return { options, groups };
    }
    case 'unique_id':
      return { prefix: schema.unique_id?.prefix ?? null };
    case 'formula':
      return { expression: schema.formula?.expression ?? '', return_type: 'unknown' };
    default:
      return {};
  }
}

function extractNotionPageTitle(page: NotionPage): string {
  for (const prop of Object.values(page.properties ?? {})) {
    if (prop.type === 'title' && Array.isArray(prop.title)) {
      const text = extractRichTextPlain(prop.title).trim();
      if (text) return text;
    }
  }
  return 'Untitled';
}

function extractNotionFormulaSnapshot(val: NotionPropertyValue['formula']): string | null {
  if (!val) return null;
  switch (val.type) {
    case 'string':
      return val.string ?? null;
    case 'number':
      return val.number === null || val.number === undefined ? null : String(val.number);
    case 'boolean':
      return val.boolean === null || val.boolean === undefined ? null : String(val.boolean);
    case 'date':
      if (!val.date?.start) return null;
      return val.date.end ? `${val.date.start} → ${val.date.end}` : val.date.start;
    default:
      return null;
  }
}

function mapRollupFunction(raw: string | undefined): RollupFunction {
  const valid = new Set<string>([
    'show_original',
    'show_unique',
    'count_all',
    'count_values',
    'count_unique_values',
    'count_empty',
    'count_not_empty',
    'percent_empty',
    'percent_not_empty',
    'sum',
    'average',
    'median',
    'min',
    'max',
    'range',
    'checked',
    'unchecked',
    'percent_checked',
    'percent_unchecked',
    'earliest_date',
    'latest_date',
    'date_range',
  ]);
  if (raw && valid.has(raw)) return raw as RollupFunction;
  return 'show_original';
}

export interface RunNotionApiImportOptions {
  workspaceId: string;
  notionToken: string;
  actorId?: string | null;
  rootPageId?: string;
  includeComments?: boolean;
  resumeJobId?: string;
  notionVersion?: string;
  apiBaseUrl?: string;
  fetchFn?: FetchLike;
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  retryBaseDelayMs?: number;
  /** Optional hook invoked right after each checkpoint write (used for crash-resume tests). */
  onCheckpoint?: (phase: ImportJobPhase, detail?: string) => void | Promise<void>;
}

export class PortabilityImportService {
  readonly blobService: BlobAssetService;

  constructor(
    readonly db: Kysely<Database>,
    readonly blobStore: BlobStore,
  ) {
    this.blobService = new BlobAssetService(db, blobStore);
  }

  async createImportJob(params: {
    workspaceId: string;
    source: ImportSource;
    actorId?: string | null;
    includeComments?: boolean;
  }): Promise<ImportJob> {
    const id = createUuidV7();
    const now = new Date();
    const stats = createEmptyImportStats();
    const cursor = createEmptyCursorState(params.includeComments ?? true);

    const row = await this.db
      .insertInto('import_job')
      .values({
        id,
        workspace_id: params.workspaceId,
        source: params.source,
        status: 'pending',
        phase: 'discover',
        cursor_state: JSON.stringify(cursor),
        stats: JSON.stringify(stats),
        parity_report: null,
        error_message: null,
        created_by: params.actorId ?? null,
        started_at: null,
        completed_at: null,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeImportJob(row);
  }

  async getImportJob(workspaceId: string, jobId: string): Promise<ImportJob> {
    const row = await this.db
      .selectFrom('import_job')
      .selectAll()
      .where('id', '=', jobId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Import job ${jobId} not found`);
    }
    return serializeImportJob(row);
  }

  async listImportJobs(workspaceId: string): Promise<ImportJob[]> {
    const rows = await this.db
      .selectFrom('import_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'desc')
      .limit(50)
      .execute();

    return rows.map(serializeImportJob);
  }

  async getOrCreateIdMap(
    jobId: string,
    workspaceId: string,
    externalId: string,
    entityType: ImportEntityType,
    metadata: Record<string, unknown> = {},
  ): Promise<{ yessonId: string; created: boolean }> {
    const existing = await this.db
      .selectFrom('import_id_map')
      .select(['yesson_id'])
      .where('job_id', '=', jobId)
      .where('external_id', '=', externalId)
      .where('entity_type', '=', entityType)
      .executeTakeFirst();

    if (existing) {
      return { yessonId: existing.yesson_id, created: false };
    }

    const yessonId = createUuidV7();
    await this.db
      .insertInto('import_id_map')
      .values({
        job_id: jobId,
        workspace_id: workspaceId,
        external_id: externalId,
        entity_type: entityType,
        yesson_id: yessonId,
        metadata: JSON.stringify(metadata),
      })
      .onConflict((oc) => oc.columns(['job_id', 'external_id', 'entity_type']).doNothing())
      .execute();

    const verified = await this.db
      .selectFrom('import_id_map')
      .select(['yesson_id'])
      .where('job_id', '=', jobId)
      .where('external_id', '=', externalId)
      .where('entity_type', '=', entityType)
      .executeTakeFirstOrThrow();

    return { yessonId: verified.yesson_id, created: verified.yesson_id === yessonId };
  }

  async loadJobIdMap(jobId: string): Promise<Map<string, string>> {
    const rows = await this.db
      .selectFrom('import_id_map')
      .select(['external_id', 'entity_type', 'yesson_id'])
      .where('job_id', '=', jobId)
      .execute();

    const map = new Map<string, string>();
    for (const r of rows) {
      map.set(`${r.entity_type}:${r.external_id}`, r.yesson_id);
      if (r.entity_type === 'page' || r.entity_type === 'database' || r.entity_type === 'row') {
        map.set(`any:${r.external_id}`, r.yesson_id);
      }
    }
    return map;
  }

  async saveYjsDocAndProjections(
    workspaceId: string,
    pageBlockId: string,
    pageTitle: string,
    ydoc: Y.Doc,
  ): Promise<void> {
    const update = Buffer.from(Y.encodeStateAsUpdate(ydoc));
    const now = new Date();

    await this.db
      .insertInto('yjs_doc')
      .values({
        block_id: pageBlockId,
        workspace_id: workspaceId,
        snapshot: update,
        state_vector_version: 1,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc.column('block_id').doUpdateSet({
          snapshot: update,
          state_vector_version: 1,
          updated_at: now,
        }),
      )
      .execute();

    const extracted = extractProjectionsFromYDoc(ydoc, pageBlockId, pageTitle);

    await this.db
      .deleteFrom('block_projection')
      .where('workspace_id', '=', workspaceId)
      .where('page_block_id', '=', pageBlockId)
      .execute();

    if (extracted.projections.length > 0) {
      await this.db
        .insertInto('block_projection')
        .values(
          extracted.projections.map((p) => ({
            workspace_id: workspaceId,
            page_block_id: pageBlockId,
            block_uuid: p.blockUuid,
            block_type: p.blockType,
            position: p.position,
            plain_text: p.plainText,
            updated_at: now,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['workspace_id', 'page_block_id', 'block_uuid']).doUpdateSet({
            block_type: (eb) => eb.ref('excluded.block_type'),
            position: (eb) => eb.ref('excluded.position'),
            plain_text: (eb) => eb.ref('excluded.plain_text'),
            updated_at: now,
          }),
        )
        .execute();
    }

    // Replace non-relation links derived from Yjs body while preserving relation links
    await this.db
      .deleteFrom('link')
      .where('workspace_id', '=', workspaceId)
      .where('source_block_id', '=', pageBlockId)
      .where('kind', '!=', 'relation')
      .execute();

    if (extracted.links.length > 0) {
      // Filter to targets that actually exist as blocks in this workspace
      const targetIds = Array.from(new Set(extracted.links.map((l) => l.targetBlockId)));
      const existingTargets = await this.db
        .selectFrom('block')
        .select(['id'])
        .where('workspace_id', '=', workspaceId)
        .where('id', 'in', targetIds)
        .execute();
      const validSet = new Set(existingTargets.map((t) => t.id.toLowerCase()));

      const validLinks = extracted.links.filter((l) => validSet.has(l.targetBlockId.toLowerCase()));
      if (validLinks.length > 0) {
        await this.db
          .insertInto('link')
          .values(
            validLinks.map((l) => ({
              id: createUuidV7(),
              workspace_id: workspaceId,
              source_block_id: pageBlockId,
              source_inner_block_id: l.sourceInnerBlockId,
              target_block_id: l.targetBlockId,
              kind: l.kind,
            })),
          )
          .execute();
      }
    }
  }

  /**
   * Executes or resumes a two-pass Notion API import job with full Postgres checkpointing.
   */
  async runNotionApiImport(options: RunNotionApiImportOptions): Promise<ImportJob> {
    let jobRow: ImportJobRow;
    if (options.resumeJobId) {
      const existing = await this.db
        .selectFrom('import_job')
        .selectAll()
        .where('id', '=', options.resumeJobId)
        .where('workspace_id', '=', options.workspaceId)
        .executeTakeFirst();
      if (!existing) {
        throw new HttpError(404, 'not_found', `Import job ${options.resumeJobId} not found`);
      }
      jobRow = existing;
    } else {
      const created = await this.createImportJob({
        workspaceId: options.workspaceId,
        source: 'notion_api',
        actorId: options.actorId ?? null,
        includeComments: options.includeComments ?? true,
      });
      jobRow = await this.db
        .selectFrom('import_job')
        .selectAll()
        .where('id', '=', created.id)
        .executeTakeFirstOrThrow();
    }

    const jobId = jobRow.id;
    const workspaceId = options.workspaceId;

    const cursorState: ImportCursorState = {
      ...createEmptyCursorState(options.includeComments ?? true),
      ...parseJsonObject<Partial<ImportCursorState>>(jobRow.cursor_state, {}),
    };
    const stats: ImportProgressStats = {
      ...createEmptyImportStats(),
      ...parseJsonObject<Partial<ImportProgressStats>>(jobRow.stats, {}),
    };

    const idMap = await this.loadJobIdMap(jobId);

    const client = new NotionApiClient({
      token: options.notionToken,
      ...(options.apiBaseUrl ? { baseUrl: options.apiBaseUrl } : {}),
      ...(options.notionVersion ? { notionVersion: options.notionVersion } : {}),
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
      ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
      ...(options.retryBaseDelayMs !== undefined
        ? { retryBaseDelayMs: options.retryBaseDelayMs }
        : {}),
      onRateLimitRetry: () => {
        stats.rate_limit_retries += 1;
      },
    });

    const checkpoint = async (
      phase: ImportJobPhase,
      status: ImportJobStatus = 'running',
      detail?: string,
      parityReport: ParityReport | null = null,
      errorMessage: string | null = null,
    ): Promise<void> => {
      const now = new Date();
      stats.skipped_ai_blocks = cursorState.skippedAiBlocks.length;
      stats.warnings_count = cursorState.warnings.length;
      stats.formulas_checked = cursorState.formulaChecks.length;
      stats.formulas_matched = cursorState.formulaChecks.filter((c) => c.matched).length;

      await this.db
        .updateTable('import_job')
        .set({
          status,
          phase,
          cursor_state: JSON.stringify(cursorState),
          stats: JSON.stringify(stats),
          ...(parityReport ? { parity_report: JSON.stringify(parityReport) } : {}),
          error_message: errorMessage,
          ...(status === 'running' && !jobRow.started_at ? { started_at: now } : {}),
          ...(status === 'completed' ? { completed_at: now } : {}),
          updated_at: now,
        })
        .where('id', '=', jobId)
        .execute();

      if (status === 'running' && options.onCheckpoint) {
        await options.onCheckpoint(phase, detail);
      }
    };

    const rehostNotionFile = async (
      fileObj: NotionFileObject | null | undefined,
      fallbackName = 'attachment.bin',
    ): Promise<{ url: string; blobId: string | null; filename: string; rehosted: boolean }> => {
      if (!fileObj) {
        return { url: '', blobId: null, filename: fallbackName, rehosted: false };
      }
      if (fileObj.type === 'external' && fileObj.external?.url) {
        return {
          url: fileObj.external.url,
          blobId: null,
          filename: fileObj.name ?? fallbackName,
          rehosted: false,
        };
      }
      const rawUrl = fileObj.file?.url ?? fileObj.file_upload?.url ?? fileObj.external?.url;
      if (!rawUrl) {
        return { url: '', blobId: null, filename: fileObj.name ?? fallbackName, rehosted: false };
      }

      // Idempotently check if this URL/file was already re-hosted in this job
      const urlKey = rawUrl.split('?')[0] ?? rawUrl;
      const existingBlobId = idMap.get(`file:${urlKey}`);
      if (existingBlobId) {
        return {
          url: `/internal/blobs/${existingBlobId}`,
          blobId: existingBlobId,
          filename: fileObj.name ?? fallbackName,
          rehosted: false,
        };
      }

      try {
        const downloaded = await client.downloadFile(rawUrl);
        const filename = fileObj.name ?? downloaded.filename ?? fallbackName;
        const asset = await this.blobService.uploadStream({
          workspaceId,
          originalFilename: filename,
          mimeType: downloaded.mimeType,
          createdBy: options.actorId ?? null,
          stream: Readable.from([downloaded.buffer]),
        });

        await this.db
          .insertInto('import_id_map')
          .values({
            job_id: jobId,
            workspace_id: workspaceId,
            external_id: urlKey,
            entity_type: 'file',
            yesson_id: asset.id,
            metadata: JSON.stringify({ filename, mime_type: asset.mime_type }),
          })
          .onConflict((oc) => oc.columns(['job_id', 'external_id', 'entity_type']).doNothing())
          .execute();

        idMap.set(`file:${urlKey}`, asset.id);
        stats.files_rehosted += 1;

        return {
          url: `/internal/blobs/${asset.id}`,
          blobId: asset.id,
          filename,
          rehosted: true,
        };
      } catch (err) {
        cursorState.warnings.push({
          code: 'file_rehost_failed',
          message: `Could not re-host file "${fallbackName}": ${err instanceof Error ? err.message : String(err)}`,
          external_id: urlKey,
          yesson_id: null,
        });
        return {
          url: rawUrl,
          blobId: null,
          filename: fileObj.name ?? fallbackName,
          rehosted: false,
        };
      }
    };

    try {
      await checkpoint('discover', 'running', 'start');

      // ────────────────────────────────────────────────────────────────────────
      // PHASE 1: DISCOVER (Paginated /v1/search with checkpointing)
      // ────────────────────────────────────────────────────────────────────────
      if (!cursorState.searchDone) {
        if (options.rootPageId) {
          const rootPage = await client.retrievePage(options.rootPageId);
          const normId = normalizeNotionId(rootPage.id);
          if (!cursorState.discoveredPages.some((p) => normalizeNotionId(p.id) === normId)) {
            cursorState.discoveredPages.push(rootPage);
          }
          cursorState.searchDone = true;
        } else {
          let hasMore = true;
          while (hasMore) {
            const page = await client.search({ startCursor: cursorState.searchCursor });
            for (const item of page.results) {
              if (item.in_trash || item.archived) continue;
              const normId = normalizeNotionId(item.id);
              if (item.object === 'database' || item.object === 'data_source') {
                if (
                  !cursorState.discoveredDatabases.some((d) => normalizeNotionId(d.id) === normId)
                ) {
                  cursorState.discoveredDatabases.push(item as NotionDatabase);
                }
              } else if (item.object === 'page') {
                const p = item as NotionPage;
                // Exclude database rows here — they are imported cleanly via queryDatabase
                if (p.parent?.type !== 'database_id' && p.parent?.type !== 'data_source_id') {
                  if (
                    !cursorState.discoveredPages.some(
                      (existing) => normalizeNotionId(existing.id) === normId,
                    )
                  ) {
                    cursorState.discoveredPages.push(p);
                  }
                }
              }
            }
            cursorState.searchCursor = page.next_cursor;
            hasMore = page.has_more && page.next_cursor !== null;
            stats.discovered_pages = cursorState.discoveredPages.length;
            stats.discovered_databases = cursorState.discoveredDatabases.length;
            stats.percent = 10;
            await checkpoint('discover', 'running', `cursor:${cursorState.searchCursor ?? 'end'}`);
          }
          cursorState.searchDone = true;
        }
        stats.discovered_pages = cursorState.discoveredPages.length;
        stats.discovered_databases = cursorState.discoveredDatabases.length;
        stats.percent = 12;
        await checkpoint('discover', 'running', 'done');
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 1A: IMPORT PAGES (Hierarchy, Icons, Covers)
      // ────────────────────────────────────────────────────────────────────────
      let lastSortKey: string | null = null;
      for (const notionPage of cursorState.discoveredPages) {
        const extId = normalizeNotionId(notionPage.id);
        const title = extractNotionPageTitle(notionPage);
        const mapped = await this.getOrCreateIdMap(jobId, workspaceId, extId, 'page');
        idMap.set(`page:${extId}`, mapped.yessonId);
        idMap.set(`any:${extId}`, mapped.yessonId);

        if (mapped.created) {
          const iconCover: Record<string, unknown> = {};
          if (notionPage.icon?.type === 'emoji' && notionPage.icon.emoji) {
            iconCover['icon'] = notionPage.icon.emoji;
          } else if (notionPage.icon?.type === 'external' && notionPage.icon.external?.url) {
            iconCover['icon'] = notionPage.icon.external.url;
          }
          let filesOnPage = 0;
          if (notionPage.cover) {
            const rehostedCover = await rehostNotionFile(
              notionPage.cover,
              `cover-${extId.slice(0, 8)}`,
            );
            if (rehostedCover.url) {
              iconCover['cover'] = rehostedCover.url;
              if (rehostedCover.rehosted) filesOnPage += 1;
            }
          }

          lastSortKey = generateSortKeyBetween(lastSortKey, null);
          await this.db
            .insertInto('block')
            .values({
              id: mapped.yessonId,
              workspace_id: workspaceId,
              teamspace_id: null,
              parent_id: null, // Re-parented once all pages & databases exist
              type: 'page',
              title,
              icon_cover: JSON.stringify(iconCover),
              page_settings: JSON.stringify({}),
              properties: JSON.stringify({}),
              sort_key: lastSortKey,
              is_locked: false,
              restrict_access: false,
              created_by: options.actorId ?? null,
              updated_by: options.actorId ?? null,
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute();

          // Initialize empty yjs_doc
          const emptyDoc = new Y.Doc();
          await this.saveYjsDocAndProjections(workspaceId, mapped.yessonId, title, emptyDoc);

          stats.pages_imported += 1;
          cursorState.pageSummaries[extId] = {
            external_id: extId,
            yesson_id: mapped.yessonId,
            title,
            kind: 'page',
            blocks_imported: 0,
            files_rehosted: filesOnPage,
            comments_imported: 0,
            skipped_ai_blocks: 0,
            warnings_count: 0,
          };
        }
        stats.percent = 22;
        await checkpoint('pass1_pages', 'running', `page:${extId}`);
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 1B: IMPORT DATABASES (Block, Collection, PropertyDefs, Default View)
      // ────────────────────────────────────────────────────────────────────────
      for (const notionDb of cursorState.discoveredDatabases) {
        const extDbId = normalizeNotionId(notionDb.id);
        const dbTitle = extractRichTextPlain(notionDb.title).trim() || 'Untitled Database';
        const dbDesc = extractRichTextPlain(notionDb.description).trim();

        const blockMap = await this.getOrCreateIdMap(jobId, workspaceId, extDbId, 'database');
        const colMap = await this.getOrCreateIdMap(jobId, workspaceId, extDbId, 'collection');
        idMap.set(`database:${extDbId}`, blockMap.yessonId);
        idMap.set(`any:${extDbId}`, blockMap.yessonId);
        idMap.set(`collection:${extDbId}`, colMap.yessonId);

        if (blockMap.created) {
          lastSortKey = generateSortKeyBetween(lastSortKey, null);
          const iconCover: Record<string, unknown> = {};
          if (notionDb.icon?.type === 'emoji' && notionDb.icon.emoji) {
            iconCover['icon'] = notionDb.icon.emoji;
          }

          await this.db
            .insertInto('block')
            .values({
              id: blockMap.yessonId,
              workspace_id: workspaceId,
              teamspace_id: null,
              parent_id: null,
              type: 'database',
              title: dbTitle,
              icon_cover: JSON.stringify(iconCover),
              page_settings: JSON.stringify({}),
              properties: JSON.stringify({}),
              sort_key: lastSortKey,
              is_locked: false,
              restrict_access: false,
              created_by: options.actorId ?? null,
              updated_by: options.actorId ?? null,
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute();

          await this.db
            .insertInto('collection')
            .values({
              id: colMap.yessonId,
              workspace_id: workspaceId,
              block_id: blockMap.yessonId,
              title: dbTitle,
              description: dbDesc,
              icon_cover: JSON.stringify(iconCover),
              is_inline: Boolean(notionDb.is_inline),
              is_locked: false,
              created_by: options.actorId ?? null,
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute();

          // Create property definitions
          let propSortKey: string | null = null;
          for (const [propKey, propSchema] of Object.entries(notionDb.properties ?? {})) {
            const propName = propSchema.name || propKey;
            const extPropKey = `${extDbId}:${propSchema.id || propName}`;
            const propMap = await this.getOrCreateIdMap(
              jobId,
              workspaceId,
              extPropKey,
              'property',
              {
                collectionId: colMap.yessonId,
                name: propName,
                notionType: propSchema.type,
              },
            );
            idMap.set(`property:${extPropKey}`, propMap.yessonId);
            // Also index by name for rollup/formula lookups
            idMap.set(`property_name:${extDbId}:${propName.toLowerCase()}`, propMap.yessonId);

            if (propMap.created) {
              propSortKey = generateSortKeyBetween(propSortKey, null);
              const yessonPropType = mapNotionPropertyType(propSchema.type);
              const config = buildInitialPropertyConfig(propSchema);

              await this.db
                .insertInto('property_def')
                .values({
                  id: propMap.yessonId,
                  workspace_id: workspaceId,
                  collection_id: colMap.yessonId,
                  name: propName,
                  type: yessonPropType,
                  config: JSON.stringify(config),
                  sort_key: propSortKey,
                  is_primary: yessonPropType === 'title',
                  is_visible: true,
                })
                .onConflict((oc) => oc.column('id').doNothing())
                .execute();

              if (propSchema.type === 'relation' && propSchema.relation) {
                const targetDbRaw =
                  propSchema.relation.database_id ?? propSchema.relation.data_source_id ?? '';
                if (targetDbRaw) {
                  cursorState.pendingRelations.push({
                    collectionId: colMap.yessonId,
                    propertyId: propMap.yessonId,
                    propertyName: propName,
                    extDatabaseId: extDbId,
                    extTargetDatabaseId: normalizeNotionId(targetDbRaw),
                    relationType:
                      propSchema.relation.type === 'dual_property' ||
                      propSchema.relation.dual_property
                        ? 'dual_property'
                        : 'single_property',
                    ...(propSchema.relation.dual_property?.synced_property_id
                      ? {
                          extSyncedPropertyId: propSchema.relation.dual_property.synced_property_id,
                        }
                      : {}),
                    ...(propSchema.relation.dual_property?.synced_property_name
                      ? {
                          extSyncedPropertyName:
                            propSchema.relation.dual_property.synced_property_name,
                        }
                      : {}),
                  });
                }
              } else if (propSchema.type === 'rollup' && propSchema.rollup) {
                cursorState.pendingRollups.push({
                  collectionId: colMap.yessonId,
                  propertyId: propMap.yessonId,
                  ...(propSchema.rollup.relation_property_id
                    ? { extRelationPropertyId: propSchema.rollup.relation_property_id }
                    : {}),
                  ...(propSchema.rollup.relation_property_name
                    ? { extRelationPropertyName: propSchema.rollup.relation_property_name }
                    : {}),
                  ...(propSchema.rollup.rollup_property_id
                    ? { extRollupPropertyId: propSchema.rollup.rollup_property_id }
                    : {}),
                  ...(propSchema.rollup.rollup_property_name
                    ? { extRollupPropertyName: propSchema.rollup.rollup_property_name }
                    : {}),
                  functionName: propSchema.rollup.function ?? 'show_original',
                });
              } else if (propSchema.type === 'formula' && propSchema.formula?.expression) {
                cursorState.pendingFormulas.push({
                  collectionId: colMap.yessonId,
                  collectionTitle: dbTitle,
                  propertyId: propMap.yessonId,
                  propertyName: propName,
                  expression: propSchema.formula.expression,
                });
              }
            }
          }

          // Create default Table view
          await this.db
            .insertInto('collection_view')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              collection_id: colMap.yessonId,
              name: 'Table',
              type: 'table',
              sort_key: generateSortKeyBetween(null, null),
              filter: JSON.stringify({}),
              sorts: JSON.stringify([]),
              group_by: null,
              sub_group_by: null,
              properties_config: JSON.stringify([]),
              view_settings: JSON.stringify({}),
            })
            .execute();

          stats.databases_imported += 1;
          cursorState.pageSummaries[extDbId] = {
            external_id: extDbId,
            yesson_id: blockMap.yessonId,
            title: dbTitle,
            kind: 'database',
            blocks_imported: 0,
            files_rehosted: 0,
            comments_imported: 0,
            skipped_ai_blocks: 0,
            warnings_count: 0,
          };
        }
        stats.percent = 34;
        await checkpoint('pass1_databases', 'running', `db:${extDbId}`);
      }

      // Wire parent hierarchy now that all standalone pages and databases have Yesson IDs
      const wireParent = async (extId: string, parent: NotionPage['parent']): Promise<void> => {
        const yessonId = idMap.get(`any:${extId}`);
        if (!yessonId) return;
        let parentYessonId: string | null = null;
        if (parent.type === 'page_id' && parent.page_id) {
          parentYessonId = idMap.get(`any:${normalizeNotionId(parent.page_id)}`) ?? null;
        } else if (parent.type === 'database_id' && parent.database_id) {
          parentYessonId = idMap.get(`any:${normalizeNotionId(parent.database_id)}`) ?? null;
        } else if (parent.type === 'block_id' && parent.block_id) {
          parentYessonId = idMap.get(`any:${normalizeNotionId(parent.block_id)}`) ?? null;
        }
        if (parentYessonId && parentYessonId !== yessonId) {
          await this.db
            .updateTable('block')
            .set({ parent_id: parentYessonId, updated_at: new Date() })
            .where('id', '=', yessonId)
            .where('workspace_id', '=', workspaceId)
            .execute();
        }
      };

      for (const p of cursorState.discoveredPages) {
        await wireParent(normalizeNotionId(p.id), p.parent);
      }
      for (const d of cursorState.discoveredDatabases) {
        await wireParent(normalizeNotionId(d.id), d.parent);
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 1C: IMPORT DATABASE ROWS (Paginated /v1/databases/:id/query)
      // ────────────────────────────────────────────────────────────────────────
      for (const notionDb of cursorState.discoveredDatabases) {
        const extDbId = normalizeNotionId(notionDb.id);
        if (cursorState.rowsImportedDbIds.includes(extDbId)) continue;

        const dbBlockId = idMap.get(`database:${extDbId}`);
        const collectionId = idMap.get(`collection:${extDbId}`);
        if (!dbBlockId || !collectionId) continue;

        const propDefs = await this.db
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', workspaceId)
          .where('collection_id', '=', collectionId)
          .execute();
        const propByName = new Map(propDefs.map((p) => [p.name.toLowerCase(), p]));

        let hasMore = true;
        let rowSortKey: string | null = null;
        while (hasMore) {
          const queryRes = await client.queryDatabase(notionDb.id, {
            startCursor: cursorState.rowQueryCursors[extDbId] ?? null,
          });

          for (const notionRow of queryRes.results) {
            if (notionRow.in_trash || notionRow.archived) continue;
            const extRowId = normalizeNotionId(notionRow.id);
            const rowTitle = extractNotionPageTitle(notionRow);
            const rowMap = await this.getOrCreateIdMap(jobId, workspaceId, extRowId, 'row', {
              collectionId,
            });
            idMap.set(`row:${extRowId}`, rowMap.yessonId);
            idMap.set(`any:${extRowId}`, rowMap.yessonId);

            if (rowMap.created) {
              const rowProps: Record<string, unknown> = {};
              let filesOnRow = 0;

              for (const [propName, propVal] of Object.entries(notionRow.properties ?? {})) {
                const def = propByName.get(propName.toLowerCase());
                if (!def) continue;

                switch (propVal.type) {
                  case 'title':
                    rowProps[def.id] = extractRichTextPlain(propVal.title);
                    break;
                  case 'rich_text':
                    rowProps[def.id] = extractRichTextPlain(propVal.rich_text);
                    break;
                  case 'number':
                    if (typeof propVal.number === 'number') rowProps[def.id] = propVal.number;
                    break;
                  case 'select':
                    if (propVal.select?.name) rowProps[def.id] = propVal.select.name;
                    break;
                  case 'multi_select':
                    rowProps[def.id] = (propVal.multi_select ?? []).map((o) => o.name);
                    break;
                  case 'status':
                    if (propVal.status?.name) rowProps[def.id] = propVal.status.name;
                    break;
                  case 'date':
                    if (propVal.date?.start) {
                      rowProps[def.id] = {
                        start: propVal.date.start,
                        ...(propVal.date.end ? { end: propVal.date.end } : {}),
                        ...(propVal.date.time_zone ? { timezone: propVal.date.time_zone } : {}),
                      };
                    }
                    break;
                  case 'checkbox':
                    rowProps[def.id] = Boolean(propVal.checkbox);
                    break;
                  case 'url':
                    if (propVal.url) rowProps[def.id] = propVal.url;
                    break;
                  case 'email':
                    if (propVal.email) rowProps[def.id] = propVal.email;
                    break;
                  case 'phone_number':
                    if (propVal.phone_number) rowProps[def.id] = propVal.phone_number;
                    break;
                  case 'people':
                    rowProps[def.id] = (propVal.people ?? []).map((u) => ({
                      id: normalizeNotionId(u.id),
                      name: u.name ?? null,
                      email: u.person?.email ?? null,
                    }));
                    break;
                  case 'unique_id':
                    if (propVal.unique_id && typeof propVal.unique_id.number === 'number') {
                      rowProps[def.id] = {
                        prefix: propVal.unique_id.prefix ?? null,
                        number: propVal.unique_id.number,
                      };
                    }
                    break;
                  case 'place':
                    if (propVal.place) rowProps[def.id] = propVal.place;
                    break;
                  case 'files': {
                    const outFiles: Array<{ name: string; url: string; blob_id?: string | null }> =
                      [];
                    for (const f of propVal.files ?? []) {
                      const rehosted = await rehostNotionFile(f, f.name ?? 'file.bin');
                      if (rehosted.rehosted) filesOnRow += 1;
                      if (rehosted.url) {
                        outFiles.push({
                          name: rehosted.filename,
                          url: rehosted.url,
                          ...(rehosted.blobId ? { blob_id: rehosted.blobId } : {}),
                        });
                      }
                    }
                    rowProps[def.id] = outFiles;
                    break;
                  }
                  case 'relation': {
                    const targets = (propVal.relation ?? []).map((r) => normalizeNotionId(r.id));
                    if (targets.length > 0) {
                      cursorState.pendingRowRelations.push({
                        collectionId,
                        propertyId: def.id,
                        sourceRowId: rowMap.yessonId,
                        targetExtRowIds: targets,
                      });
                    }
                    rowProps[def.id] = [];
                    break;
                  }
                  case 'formula': {
                    const snapshot = extractNotionFormulaSnapshot(propVal.formula);
                    cursorState.notionFormulaSnapshots.push({
                      collectionId,
                      propertyId: def.id,
                      rowId: rowMap.yessonId,
                      rowTitle,
                      notionValue: snapshot,
                    });
                    break;
                  }
                  default:
                    break;
                }
              }

              rowSortKey = generateSortKeyBetween(rowSortKey, null);
              await this.db
                .insertInto('block')
                .values({
                  id: rowMap.yessonId,
                  workspace_id: workspaceId,
                  teamspace_id: null,
                  parent_id: dbBlockId,
                  type: 'row',
                  title: rowTitle,
                  icon_cover: JSON.stringify({}),
                  page_settings: JSON.stringify({}),
                  properties: JSON.stringify(rowProps),
                  sort_key: rowSortKey,
                  is_locked: false,
                  restrict_access: false,
                  created_by: options.actorId ?? null,
                  updated_by: options.actorId ?? null,
                })
                .onConflict((oc) => oc.column('id').doNothing())
                .execute();

              const emptyDoc = new Y.Doc();
              await this.saveYjsDocAndProjections(workspaceId, rowMap.yessonId, rowTitle, emptyDoc);

              stats.rows_imported += 1;
              cursorState.pageSummaries[extRowId] = {
                external_id: extRowId,
                yesson_id: rowMap.yessonId,
                title: rowTitle,
                kind: 'row',
                blocks_imported: 0,
                files_rehosted: filesOnRow,
                comments_imported: 0,
                skipped_ai_blocks: 0,
                warnings_count: 0,
              };
            }
          }

          cursorState.rowQueryCursors[extDbId] = queryRes.next_cursor;
          hasMore = queryRes.has_more && queryRes.next_cursor !== null;
          stats.percent = 45;
          await checkpoint(
            'pass1_rows',
            'running',
            `db:${extDbId}:cursor:${queryRes.next_cursor ?? 'end'}`,
          );
        }

        cursorState.rowsImportedDbIds.push(extDbId);
        await checkpoint('pass1_rows', 'running', `db:${extDbId}:done`);
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 1D: IMPORT BLOCK TREES & RE-HOST MEDIA FILES INTO BLOBSTORE
      // ────────────────────────────────────────────────────────────────────────
      const allContentTargets = Object.values(cursorState.pageSummaries).filter(
        (s) => s.kind === 'page' || s.kind === 'row',
      );

      const fetchAllChildren = async (externalBlockId: string): Promise<NotionBlock[]> => {
        const collected: NotionBlock[] = [];
        let cursor: string | null = null;
        let hasMore = true;
        while (hasMore) {
          const res = await client.listBlockChildren(externalBlockId, { startCursor: cursor });
          collected.push(...res.results);
          cursor = res.next_cursor;
          hasMore = res.has_more && res.next_cursor !== null;
        }
        return collected;
      };

      for (const summary of allContentTargets) {
        if (cursorState.blocksImportedExtIds.includes(summary.external_id)) continue;

        const topBlocks = await fetchAllChildren(summary.external_id);
        const ydoc = new Y.Doc();
        const fragment = ydoc.getXmlFragment('prosemirror');

        // Record any original synced_block origins on this page before Pass 2
        const scanSyncedOrigins = (blocks: readonly NotionBlock[]): void => {
          for (const b of blocks) {
            if (b.type === 'synced_block') {
              const payload = (b['synced_block'] as Record<string, unknown> | undefined) ?? {};
              const syncedFrom = payload['synced_from'] as { block_id?: string } | null | undefined;
              if (!syncedFrom || !syncedFrom.block_id) {
                const originExtId = normalizeNotionId(b.id);
                if (!cursorState.syncedOrigins[originExtId]) {
                  cursorState.syncedOrigins[originExtId] = {
                    syncGroupId: createUuidV7(),
                    sourcePageId: summary.yesson_id,
                  };
                }
              }
            }
          }
        };
        scanSyncedOrigins(topBlocks);

        await appendNotionBlocksToYjs(fragment, topBlocks, {
          externalPageId: summary.external_id,
          yessonPageId: summary.yesson_id,
          pageTitle: summary.title,
          resolveOrAllocateBlockId: async (extBlockId) => {
            const m = await this.getOrCreateIdMap(jobId, workspaceId, extBlockId, 'block');
            idMap.set(`block:${extBlockId}`, m.yessonId);
            return m.yessonId;
          },
          lookupYessonId: (extId, entityType) => {
            if (entityType) return idMap.get(`${entityType}:${extId}`) ?? null;
            return idMap.get(`any:${extId}`) ?? null;
          },
          rehostFile: async (fileObj, fallbackName) => {
            const res = await rehostNotionFile(fileObj, fallbackName);
            if (res.rehosted) {
              summary.files_rehosted += 1;
            }
            return res;
          },
          onSkipAiBlock: ({ externalBlockId, notionType, reason }) => {
            cursorState.skippedAiBlocks.push({
              external_page_id: summary.external_id,
              yesson_page_id: summary.yesson_id,
              page_title: summary.title,
              external_block_id: externalBlockId,
              notion_type: notionType,
              reason,
            });
            summary.skipped_ai_blocks += 1;
          },
          onWarning: (code, message, externalId) => {
            cursorState.warnings.push({
              code,
              message,
              external_id: externalId,
              yesson_id: summary.yesson_id,
            });
            summary.warnings_count += 1;
          },
          onBlockImported: () => {
            summary.blocks_imported += 1;
            stats.blocks_imported += 1;
          },
          fetchChildren: async (extBlockId) => {
            const children = await fetchAllChildren(extBlockId);
            scanSyncedOrigins(children);
            return children;
          },
        });

        await this.saveYjsDocAndProjections(workspaceId, summary.yesson_id, summary.title, ydoc);
        cursorState.blocksImportedExtIds.push(summary.external_id);
        stats.percent = 62;
        await checkpoint('pass1_blocks', 'running', `blocks:${summary.external_id}`);
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 2A: RESOLVE INTERNAL LINKS, @ MENTIONS & SYNCED BLOCKS
      // ────────────────────────────────────────────────────────────────────────
      const titleByYessonId = new Map<string, string>();
      for (const s of Object.values(cursorState.pageSummaries)) {
        titleByYessonId.set(s.yesson_id, s.title);
      }

      for (const summary of allContentTargets) {
        if (cursorState.pass2LinksDoneExtIds.includes(summary.external_id)) continue;

        const yjsRow = await this.db
          .selectFrom('yjs_doc')
          .select(['snapshot'])
          .where('block_id', '=', summary.yesson_id)
          .executeTakeFirst();

        if (yjsRow) {
          const ydoc = new Y.Doc();
          if (yjsRow.snapshot.length > 0) {
            Y.applyUpdate(ydoc, new Uint8Array(yjsRow.snapshot));
          }

          const res = rewriteYDocDeferredReferences(ydoc, {
            resolvePageOrBlock: (extId) => {
              const norm = normalizeNotionId(extId);
              const yessonId = idMap.get(`any:${norm}`) ?? idMap.get(`block:${norm}`);
              if (!yessonId) return null;
              const title = titleByYessonId.get(yessonId);
              return title !== undefined ? { yessonId, title } : { yessonId };
            },
            resolveCollection: (extId) =>
              idMap.get(`collection:${normalizeNotionId(extId)}`) ?? null,
            resolveSyncedGroup: (originExtId) =>
              cursorState.syncedOrigins[normalizeNotionId(originExtId)] ?? null,
          });

          if (res.changed) {
            await this.saveYjsDocAndProjections(
              workspaceId,
              summary.yesson_id,
              summary.title,
              ydoc,
            );
          }
          stats.links_resolved += res.linksResolved;
          stats.synced_blocks_resolved += res.syncedBlocksResolved;
        }

        cursorState.pass2LinksDoneExtIds.push(summary.external_id);
        stats.percent = 74;
        await checkpoint('pass2_links', 'running', `links:${summary.external_id}`);
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 2B: RESOLVE 1-WAY & 2-WAY RELATIONS (Property Configs + Relation Edges)
      // ────────────────────────────────────────────────────────────────────────
      if (!cursorState.pass2RelationsDone) {
        const dualReverseByPropId = new Map<string, string>();

        for (const rel of cursorState.pendingRelations) {
          const targetColId = idMap.get(`collection:${rel.extTargetDatabaseId}`);
          if (!targetColId) {
            cursorState.warnings.push({
              code: 'relation_target_missing',
              message: `Relation property "${rel.propertyName}" references database ${rel.extTargetDatabaseId} which was not in the import scope`,
              external_id: rel.extTargetDatabaseId,
              yesson_id: rel.propertyId,
            });
            continue;
          }

          let syncedPropId: string | null = null;
          const syncedPropName: string | null = rel.extSyncedPropertyName ?? null;
          if (rel.relationType === 'dual_property') {
            if (rel.extSyncedPropertyId) {
              syncedPropId =
                idMap.get(`property:${rel.extTargetDatabaseId}:${rel.extSyncedPropertyId}`) ?? null;
            }
            if (!syncedPropId && rel.extSyncedPropertyName) {
              syncedPropId =
                idMap.get(
                  `property_name:${rel.extTargetDatabaseId}:${rel.extSyncedPropertyName.toLowerCase()}`,
                ) ?? null;
            }
            if (syncedPropId) {
              dualReverseByPropId.set(rel.propertyId, syncedPropId);
            }
          }

          const relConfig: RelationPropertyConfig = {
            target_collection_id: targetColId,
            relation_type: syncedPropId ? 'dual_property' : 'single_property',
            synced_property_id: syncedPropId,
            synced_property_name: syncedPropName,
            limit: null,
          };

          await this.db
            .updateTable('property_def')
            .set({ config: JSON.stringify(relConfig), updated_at: new Date() })
            .where('id', '=', rel.propertyId)
            .where('workspace_id', '=', workspaceId)
            .execute();
        }

        // Populate relation_edge, link(kind='relation'), and block.properties[propId] idempotently
        const rowPropTargets = new Map<string, Map<string, Set<string>>>();
        const addRowTarget = (rowId: string, propId: string, targetRowId: string): void => {
          let byProp = rowPropTargets.get(rowId);
          if (!byProp) {
            byProp = new Map();
            rowPropTargets.set(rowId, byProp);
          }
          let set = byProp.get(propId);
          if (!set) {
            set = new Set();
            byProp.set(propId, set);
          }
          set.add(targetRowId);
        };

        for (const pending of cursorState.pendingRowRelations) {
          const reversePropId = dualReverseByPropId.get(pending.propertyId) ?? null;
          let edgeSortKey: string | null = null;

          for (const targetExtId of pending.targetExtRowIds) {
            const targetRowId = idMap.get(`row:${targetExtId}`) ?? idMap.get(`any:${targetExtId}`);
            if (!targetRowId) continue;

            edgeSortKey = generateSortKeyBetween(edgeSortKey, null);
            await this.db
              .insertInto('relation_edge')
              .values({
                workspace_id: workspaceId,
                property_id: pending.propertyId,
                source_row_id: pending.sourceRowId,
                target_row_id: targetRowId,
                sort_key: edgeSortKey,
              })
              .onConflict((oc) =>
                oc
                  .columns(['workspace_id', 'property_id', 'source_row_id', 'target_row_id'])
                  .doNothing(),
              )
              .execute();

            addRowTarget(pending.sourceRowId, pending.propertyId, targetRowId);

            // Upsert link(kind='relation')
            const existingLink = await this.db
              .selectFrom('link')
              .select(['id'])
              .where('workspace_id', '=', workspaceId)
              .where('source_block_id', '=', pending.sourceRowId)
              .where('target_block_id', '=', targetRowId)
              .where('kind', '=', 'relation')
              .executeTakeFirst();
            if (!existingLink) {
              await this.db
                .insertInto('link')
                .values({
                  id: createUuidV7(),
                  workspace_id: workspaceId,
                  source_block_id: pending.sourceRowId,
                  source_inner_block_id: null,
                  target_block_id: targetRowId,
                  kind: 'relation',
                })
                .execute();
            }

            // Sync reverse edge for two-way dual_property relation
            if (reversePropId) {
              await this.db
                .insertInto('relation_edge')
                .values({
                  workspace_id: workspaceId,
                  property_id: reversePropId,
                  source_row_id: targetRowId,
                  target_row_id: pending.sourceRowId,
                  sort_key: edgeSortKey,
                })
                .onConflict((oc) =>
                  oc
                    .columns(['workspace_id', 'property_id', 'source_row_id', 'target_row_id'])
                    .doNothing(),
                )
                .execute();

              addRowTarget(targetRowId, reversePropId, pending.sourceRowId);
            }

            stats.relations_resolved += 1;
          }
        }

        // Write resolved relation UUID arrays into block.properties
        for (const [rowId, byProp] of rowPropTargets.entries()) {
          const row = await this.db
            .selectFrom('block')
            .select(['properties'])
            .where('id', '=', rowId)
            .where('workspace_id', '=', workspaceId)
            .executeTakeFirst();
          if (!row) continue;
          const propsObj = { ...parseJsonObject<Record<string, unknown>>(row.properties, {}) };
          for (const [propId, targets] of byProp.entries()) {
            const existingArr = Array.isArray(propsObj[propId])
              ? (propsObj[propId] as string[])
              : [];
            const merged = Array.from(new Set([...existingArr, ...targets]));
            propsObj[propId] = merged;
          }
          await this.db
            .updateTable('block')
            .set({ properties: JSON.stringify(propsObj), updated_at: new Date() })
            .where('id', '=', rowId)
            .where('workspace_id', '=', workspaceId)
            .execute();
        }

        cursorState.pass2RelationsDone = true;
        stats.percent = 82;
        await checkpoint('pass2_relations', 'running', 'relations:done');
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 2C: RESOLVE ROLLUPS & FORMULA 2.0 EXACT PARITY CHECK
      // ────────────────────────────────────────────────────────────────────────
      if (!cursorState.pass2FormulasDone) {
        // 1. Wire rollup property configs
        for (const rollup of cursorState.pendingRollups) {
          const colProps = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('collection_id', '=', rollup.collectionId)
            .execute();

          const relProp = colProps.find(
            (p) =>
              p.type === 'relation' &&
              ((rollup.extRelationPropertyName &&
                p.name.toLowerCase() === rollup.extRelationPropertyName.toLowerCase()) ||
                p.id === rollup.extRelationPropertyId),
          );
          if (!relProp) continue;

          const relCfg = parseJsonObject<Partial<RelationPropertyConfig>>(relProp.config, {});
          if (!relCfg.target_collection_id) continue;

          const targetProps = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('collection_id', '=', relCfg.target_collection_id)
            .execute();

          const targetProp = targetProps.find(
            (p) =>
              (rollup.extRollupPropertyName &&
                p.name.toLowerCase() === rollup.extRollupPropertyName.toLowerCase()) ||
              p.id === rollup.extRollupPropertyId,
          );
          if (!targetProp) continue;

          const rollupConfig: RollupPropertyConfig = {
            relation_property_id: relProp.id,
            rollup_property_id: targetProp.id,
            function: mapRollupFunction(rollup.functionName),
          };

          await this.db
            .updateTable('property_def')
            .set({ config: JSON.stringify(rollupConfig), updated_at: new Date() })
            .where('id', '=', rollup.propertyId)
            .where('workspace_id', '=', workspaceId)
            .execute();

          stats.rollups_resolved += 1;
        }

        // 2. Validate & compile Formula 2.0 expressions, then evaluate & compare against Notion snapshots
        const formulasByCollection = new Map<string, typeof cursorState.pendingFormulas>();
        for (const f of cursorState.pendingFormulas) {
          const list = formulasByCollection.get(f.collectionId) ?? [];
          list.push(f);
          formulasByCollection.set(f.collectionId, list);
        }

        cursorState.formulaChecks = [];

        for (const [collectionId, formulas] of formulasByCollection.entries()) {
          const colRow = await this.db
            .selectFrom('collection')
            .select(['block_id', 'title'])
            .where('id', '=', collectionId)
            .where('workspace_id', '=', workspaceId)
            .executeTakeFirst();
          if (!colRow) continue;

          const allPropDefs = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('collection_id', '=', collectionId)
            .execute();

          for (const f of formulas) {
            try {
              const returnType = validateFormulaPropertyConfig(allPropDefs, {
                id: f.propertyId,
                name: f.propertyName,
                expression: f.expression,
              });
              await this.db
                .updateTable('property_def')
                .set({
                  config: JSON.stringify({ expression: f.expression, return_type: returnType }),
                  updated_at: new Date(),
                })
                .where('id', '=', f.propertyId)
                .where('workspace_id', '=', workspaceId)
                .execute();
            } catch (err) {
              cursorState.warnings.push({
                code: 'formula_compile_error',
                message: `Formula "${f.propertyName}" in "${f.collectionTitle}": ${err instanceof Error ? err.message : String(err)}`,
                external_id: null,
                yesson_id: f.propertyId,
              });
            }
          }

          // Re-load updated property defs and evaluate across all rows in this collection
          const updatedPropDefs: PropertyDefRow[] = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('collection_id', '=', collectionId)
            .execute();

          const rowBlocks: BlockRow[] = await this.db
            .selectFrom('block')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('parent_id', '=', colRow.block_id)
            .where('type', '=', 'row')
            .where('deleted_at', 'is', null)
            .execute();

          const rowIds = rowBlocks.map((r) => r.id);
          const rollupsByRow = await evaluateRollupsForRows(
            this.db,
            workspaceId,
            rowIds,
            updatedPropDefs,
          );
          const evaluatedMap = await evaluateFormulasForRows(
            this.db,
            workspaceId,
            rowBlocks,
            updatedPropDefs,
            rollupsByRow,
          );

          for (const f of formulas) {
            for (const rowBlock of rowBlocks) {
              const snapshot = cursorState.notionFormulaSnapshots.find(
                (s) =>
                  s.collectionId === collectionId &&
                  s.propertyId === f.propertyId &&
                  s.rowId === rowBlock.id,
              );
              const evalForRow = evaluatedMap.get(rowBlock.id);
              const rawFormulaVal = evalForRow ? evalForRow[f.propertyId] : null;
              const yessonFormatted =
                rawFormulaVal === null || rawFormulaVal === undefined
                  ? null
                  : formatFormulaValue(rawFormulaVal);

              const notionVal = snapshot?.notionValue ?? null;
              const matched =
                notionVal === null && yessonFormatted === null
                  ? true
                  : notionVal !== null &&
                    yessonFormatted !== null &&
                    notionVal.trim() === yessonFormatted.trim();

              cursorState.formulaChecks.push({
                collection_id: collectionId,
                collection_title: f.collectionTitle,
                property_id: f.propertyId,
                property_name: f.propertyName,
                expression: f.expression,
                row_id: rowBlock.id,
                row_title: rowBlock.title,
                notion_value: notionVal,
                yesson_value: yessonFormatted,
                matched,
                error: matched
                  ? null
                  : `Expected "${notionVal ?? 'empty'}", got "${yessonFormatted ?? 'empty'}"`,
              });
            }
          }
        }

        cursorState.pass2FormulasDone = true;
        stats.percent = 89;
        await checkpoint('pass2_formulas', 'running', 'formulas:done');
      }

      // ────────────────────────────────────────────────────────────────────────
      // PASS 2D: IMPORT COMMENTS (Idempotent via import_id_map)
      // ────────────────────────────────────────────────────────────────────────
      if (cursorState.includeComments) {
        for (const summary of allContentTargets) {
          if (cursorState.pass2CommentsDoneExtIds.includes(summary.external_id)) continue;

          try {
            let cursor: string | null = null;
            let hasMore = true;
            while (hasMore) {
              const res = await client.listComments(summary.external_id, { startCursor: cursor });
              for (const comment of res.results) {
                const extDiscId = normalizeNotionId(comment.discussion_id);
                const extCommentId = normalizeNotionId(comment.id);

                const threadMap = await this.getOrCreateIdMap(
                  jobId,
                  workspaceId,
                  extDiscId,
                  'comment_thread',
                );
                const commentAuthor = options.actorId ?? comment.created_by?.id ?? 'notion-import';
                if (threadMap.created) {
                  await this.db
                    .insertInto('comment_thread')
                    .values({
                      id: threadMap.yessonId,
                      workspace_id: workspaceId,
                      page_id: summary.yesson_id,
                      anchor_type: 'page',
                      block_id: null,
                      inline_mark_id: null,
                      property_id: null,
                      quoted_text: '',
                      status: 'open',
                      created_by: commentAuthor,
                    })
                    .onConflict((oc) => oc.column('id').doNothing())
                    .execute();
                }

                const msgMap = await this.getOrCreateIdMap(
                  jobId,
                  workspaceId,
                  extCommentId,
                  'comment_message',
                );
                if (msgMap.created) {
                  await this.db
                    .insertInto('comment_message')
                    .values({
                      id: msgMap.yessonId,
                      workspace_id: workspaceId,
                      thread_id: threadMap.yessonId,
                      author_id: commentAuthor,
                      body: extractRichTextPlain(comment.rich_text),
                      mentions: JSON.stringify([]),
                      attachments: JSON.stringify([]),
                    })
                    .onConflict((oc) => oc.column('id').doNothing())
                    .execute();
                  summary.comments_imported += 1;
                  stats.comments_imported += 1;
                }
              }
              cursor = res.next_cursor;
              hasMore = res.has_more && res.next_cursor !== null;
            }
          } catch (err) {
            cursorState.warnings.push({
              code: 'comments_fetch_failed',
              message: `Could not fetch comments for "${summary.title}": ${err instanceof Error ? err.message : String(err)}`,
              external_id: summary.external_id,
              yesson_id: summary.yesson_id,
            });
            summary.warnings_count += 1;
          }

          cursorState.pass2CommentsDoneExtIds.push(summary.external_id);
          stats.percent = 95;
          await checkpoint('pass2_comments', 'running', `comments:${summary.external_id}`);
        }
      }

      // ────────────────────────────────────────────────────────────────────────
      // FINALIZE: GENERATE PARITY REPORT & MARK COMPLETED
      // ────────────────────────────────────────────────────────────────────────
      stats.percent = 100;
      stats.skipped_ai_blocks = cursorState.skippedAiBlocks.length;
      stats.warnings_count = cursorState.warnings.length;
      stats.formulas_checked = cursorState.formulaChecks.length;
      stats.formulas_matched = cursorState.formulaChecks.filter((c) => c.matched).length;

      const report: ParityReport = {
        job_id: jobId,
        workspace_id: workspaceId,
        source: 'notion_api',
        generated_at: new Date().toISOString(),
        summary: { ...stats },
        pages: Object.values(cursorState.pageSummaries),
        formula_checks: cursorState.formulaChecks,
        skipped_ai_blocks: cursorState.skippedAiBlocks,
        warnings: cursorState.warnings,
      };

      await checkpoint('done', 'completed', 'complete', report, null);
      return await this.getImportJob(workspaceId, jobId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Persist checkpoint with failed/paused status so the user can resume without losing progress
      const currentRow = await this.db
        .selectFrom('import_job')
        .select(['phase'])
        .where('id', '=', jobId)
        .executeTakeFirst();
      const phase = (currentRow?.phase ?? 'discover') as ImportJobPhase;
      await checkpoint(phase, 'failed', 'error', null, message);
      throw err;
    }
  }
}
