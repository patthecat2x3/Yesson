import path from 'node:path';
import { Readable } from 'node:stream';
import {
  type ImportJob,
  type ImportProgressStats,
  type ParityPageSummary,
  type ParityReport,
  type ParityWarning,
  createEmptyImportStats,
  createUuidV7,
  generateSortKeyBetween,
  inferCsvSchema,
  parseCsv,
} from '@yesson/contracts';
import { normalizeNotionId } from './notion-types.js';
import type { PortabilityImportService } from './notion-importer.js';
import { buildYDocFromMarkdown } from './yjs-builder.js';
import { type ZipEntry, readZipEntriesStream } from './zip-reader.js';

function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const NOTION_EXPORT_SUFFIX_RE = /\s+([0-9a-f]{32})$/i;

function stripNotionIdSuffix(stem: string): { title: string; notionId: string | null } {
  const match = NOTION_EXPORT_SUFFIX_RE.exec(stem);
  if (match && match[1]) {
    const title = stem.slice(0, match.index).trim() || 'Untitled';
    return { title, notionId: normalizeNotionId(match[1]) };
  }
  return { title: stem.trim() || 'Untitled', notionId: null };
}

function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    case '.mp4':
      return 'video/mp4';
    case '.mp3':
      return 'audio/mpeg';
    case '.csv':
      return 'text/csv';
    case '.md':
      return 'text/markdown';
    default:
      return 'application/octet-stream';
  }
}

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Offline fallback importer for standard Notion "Markdown & CSV" ZIP exports.
 * Reuses `import_job` & `import_id_map`, re-hosts relative assets into `BlobStore`,
 * imports `.csv` databases with inferred schemas, and resolves internal `.md` links in Pass 2.
 */
export async function runNotionZipImport(
  service: PortabilityImportService,
  options: {
    workspaceId: string;
    zipBuffer: Buffer;
    filename?: string;
    actorId?: string | null;
  },
): Promise<ImportJob> {
  const job = await service.createImportJob({
    workspaceId: options.workspaceId,
    source: 'notion_zip',
    actorId: options.actorId ?? null,
    includeComments: false,
  });

  const jobId = job.id;
  const workspaceId = options.workspaceId;
  const stats: ImportProgressStats = createEmptyImportStats();
  const warnings: ParityWarning[] = [];
  const pageSummaries: ParityPageSummary[] = [];

  const updateJob = async (
    phase: string,
    status: 'running' | 'completed' | 'failed',
    parityReport: ParityReport | null = null,
    errorMessage: string | null = null,
  ): Promise<void> => {
    const now = new Date();
    stats.warnings_count = warnings.length;
    await service.db
      .updateTable('import_job')
      .set({
        status,
        phase,
        stats: JSON.stringify(stats),
        ...(parityReport ? { parity_report: JSON.stringify(parityReport) } : {}),
        error_message: errorMessage,
        ...(status === 'running' ? { started_at: now } : {}),
        ...(status === 'completed' ? { completed_at: now } : {}),
        updated_at: now,
      })
      .where('id', '=', jobId)
      .execute();
  };

  try {
    await updateJob('discover', 'running');

    const entries: ZipEntry[] = await readZipEntriesStream(options.zipBuffer);
    const fileEntries = entries.filter((e) => !e.isDirectory);

    const mdEntries = fileEntries.filter((e) => e.name.toLowerCase().endsWith('.md'));
    const csvEntries = fileEntries.filter((e) => e.name.toLowerCase().endsWith('.csv'));
    const assetEntries = fileEntries.filter(
      (e) =>
        !e.name.toLowerCase().endsWith('.md') &&
        !e.name.toLowerCase().endsWith('.csv') &&
        !e.name.toLowerCase().endsWith('.html'),
    );

    stats.discovered_pages = mdEntries.length;
    stats.discovered_databases = csvEntries.length;
    stats.percent = 15;
    await updateJob('pass1_pages', 'running');

    // 1. Re-host all binary/media assets in the ZIP into Yesson BlobStore
    const assetByPath = new Map<string, { url: string; blobId: string; filename: string }>();
    for (const assetEntry of assetEntries) {
      const normPath = normalizeRelPath(assetEntry.name);
      const basename = path.posix.basename(normPath);
      const mimeType = guessMimeType(basename);
      const blob = await service.blobService.uploadStream({
        workspaceId,
        originalFilename: basename,
        mimeType,
        createdBy: options.actorId ?? null,
        stream: Readable.from([assetEntry.data]),
      });
      await service.db
        .insertInto('import_id_map')
        .values({
          job_id: jobId,
          workspace_id: workspaceId,
          external_id: normPath,
          entity_type: 'file',
          yesson_id: blob.id,
          metadata: JSON.stringify({ filename: basename, mime_type: mimeType }),
        })
        .onConflict((oc) => oc.columns(['job_id', 'external_id', 'entity_type']).doNothing())
        .execute();

      assetByPath.set(normPath, {
        url: `/internal/blobs/${blob.id}`,
        blobId: blob.id,
        filename: basename,
      });
      stats.files_rehosted += 1;
    }

    // Track folder path -> Yesson block ID for nesting pages
    const blockIdByFolderPath = new Map<string, string>();
    const blockIdByFilePath = new Map<string, { yessonId: string; title: string }>();
    const blockIdByNotionId = new Map<string, { yessonId: string; title: string }>();

    let sortKey: string | null = null;

    // 2. Pass 1A: Create pages for all .md files (sorted shallowest-first for parent hierarchy)
    const sortedMd = [...mdEntries].sort(
      (a, b) => a.name.split('/').length - b.name.split('/').length || a.name.localeCompare(b.name),
    );

    for (const md of sortedMd) {
      const normPath = normalizeRelPath(md.name);
      const dirPath = path.posix.dirname(normPath);
      const stem = path.posix.basename(normPath, path.posix.extname(normPath));
      const { title, notionId } = stripNotionIdSuffix(stem);
      const extKey = notionId ?? normPath;

      const mapped = await service.getOrCreateIdMap(jobId, workspaceId, extKey, 'page');
      const parentId = dirPath !== '.' ? (blockIdByFolderPath.get(dirPath) ?? null) : null;

      if (mapped.created) {
        sortKey = generateSortKeyBetween(sortKey, null);
        await service.db
          .insertInto('block')
          .values({
            id: mapped.yessonId,
            workspace_id: workspaceId,
            teamspace_id: null,
            parent_id: parentId,
            type: 'page',
            title,
            icon_cover: JSON.stringify({}),
            page_settings: JSON.stringify({}),
            properties: JSON.stringify({}),
            sort_key: sortKey,
            is_locked: false,
            restrict_access: false,
            created_by: options.actorId ?? null,
            updated_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();
        stats.pages_imported += 1;
      }

      // Register both the exact file path and its matching child-folder stem path
      const folderEquivalent = dirPath === '.' ? stem : `${dirPath}/${stem}`;
      blockIdByFolderPath.set(folderEquivalent, mapped.yessonId);
      blockIdByFilePath.set(normPath, { yessonId: mapped.yessonId, title });
      if (notionId) {
        blockIdByNotionId.set(notionId, { yessonId: mapped.yessonId, title });
      }
    }

    stats.percent = 45;
    await updateJob('pass1_databases', 'running');

    // 3. Pass 1B: Import .csv files as Yesson Databases (collections + inferred properties + rows)
    for (const csvEntry of csvEntries) {
      const normPath = normalizeRelPath(csvEntry.name);
      const dirPath = path.posix.dirname(normPath);
      const stem = path.posix.basename(normPath, path.posix.extname(normPath));
      const { title: dbTitle, notionId } = stripNotionIdSuffix(stem);
      const extKey = notionId ?? normPath;

      const dbBlockMap = await service.getOrCreateIdMap(jobId, workspaceId, extKey, 'database');
      const colMap = await service.getOrCreateIdMap(jobId, workspaceId, extKey, 'collection');
      const parentId = dirPath !== '.' ? (blockIdByFolderPath.get(dirPath) ?? null) : null;

      const csvText = csvEntry.data.toString('utf8');
      const parsed = parseCsv(csvText);

      if (dbBlockMap.created) {
        sortKey = generateSortKeyBetween(sortKey, null);
        await service.db
          .insertInto('block')
          .values({
            id: dbBlockMap.yessonId,
            workspace_id: workspaceId,
            teamspace_id: null,
            parent_id: parentId,
            type: 'database',
            title: dbTitle,
            icon_cover: JSON.stringify({}),
            page_settings: JSON.stringify({}),
            properties: JSON.stringify({}),
            sort_key: sortKey,
            is_locked: false,
            restrict_access: false,
            created_by: options.actorId ?? null,
            updated_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();

        await service.db
          .insertInto('collection')
          .values({
            id: colMap.yessonId,
            workspace_id: workspaceId,
            block_id: dbBlockMap.yessonId,
            title: dbTitle,
            description: '',
            icon_cover: JSON.stringify({}),
            is_inline: false,
            is_locked: false,
            created_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();

        const inferred = inferCsvSchema(parsed);
        const propIdsByColIdx: string[] = [];
        let propSortKey: string | null = null;

        for (let i = 0; i < inferred.length; i += 1) {
          const col = inferred[i]!;
          const propId = createUuidV7();
          propIdsByColIdx.push(propId);
          propSortKey = generateSortKeyBetween(propSortKey, null);

          await service.db
            .insertInto('property_def')
            .values({
              id: propId,
              workspace_id: workspaceId,
              collection_id: colMap.yessonId,
              name: col.header,
              type: col.inferred_type,
              config: JSON.stringify(col.inferred_config ?? {}),
              sort_key: propSortKey,
              is_primary: i === 0,
              is_visible: true,
            })
            .execute();
        }

        await service.db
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

        let rowSortKey: string | null = null;
        for (let rIdx = 0; rIdx < parsed.rows.length; rIdx += 1) {
          const rowCells = parsed.rows[rIdx]!;
          const rowTitle = (rowCells[0] ?? '').trim() || `Row ${rIdx + 1}`;
          const rowExtKey = `${extKey}:row:${rIdx}`;
          const rowMap = await service.getOrCreateIdMap(jobId, workspaceId, rowExtKey, 'row');
          const rowProps: Record<string, unknown> = {};

          for (let cIdx = 0; cIdx < inferred.length; cIdx += 1) {
            const propId = propIdsByColIdx[cIdx]!;
            const colType = inferred[cIdx]!.inferred_type;
            const rawVal = (rowCells[cIdx] ?? '').trim();
            if (!rawVal) continue;
            if (colType === 'number') {
              const num = Number(rawVal.replace(/[$,%\s,]/g, ''));
              if (Number.isFinite(num)) rowProps[propId] = num;
            } else if (colType === 'checkbox') {
              rowProps[propId] = /^(true|yes|1|checked|x)$/i.test(rawVal);
            } else {
              rowProps[propId] = rawVal;
            }
          }

          rowSortKey = generateSortKeyBetween(rowSortKey, null);
          await service.db
            .insertInto('block')
            .values({
              id: rowMap.yessonId,
              workspace_id: workspaceId,
              teamspace_id: null,
              parent_id: dbBlockMap.yessonId,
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

          stats.rows_imported += 1;
        }

        stats.databases_imported += 1;
        pageSummaries.push({
          external_id: extKey,
          yesson_id: dbBlockMap.yessonId,
          title: dbTitle,
          kind: 'database',
          blocks_imported: 0,
          files_rehosted: 0,
          comments_imported: 0,
          skipped_ai_blocks: 0,
          warnings_count: 0,
        });
      }
    }

    stats.percent = 75;
    await updateJob('pass2_links', 'running');

    // 4. Pass 2: Build Yjs bodies for all .md pages resolving relative images & internal .md links
    for (const md of sortedMd) {
      const normPath = normalizeRelPath(md.name);
      const dirPath = path.posix.dirname(normPath);
      const pageInfo = blockIdByFilePath.get(normPath);
      if (!pageInfo) continue;

      const mdText = md.data.toString('utf8');
      let filesUsedOnPage = 0;

      const built = buildYDocFromMarkdown(mdText, {
        resolveImage: (rawSrc) => {
          const decoded = safeDecodeURIComponent(rawSrc.trim());
          const joined =
            dirPath === '.'
              ? normalizeRelPath(decoded)
              : normalizeRelPath(path.posix.join(dirPath, decoded));
          const found = assetByPath.get(joined) ?? assetByPath.get(normalizeRelPath(decoded));
          if (found) {
            filesUsedOnPage += 1;
            return found;
          }
          return null;
        },
        resolveInternalLink: (rawHref) => {
          if (/^https?:\/\//i.test(rawHref)) {
            const notionMatch = /notion\.so\/(?:[^/]*-)?([0-9a-f]{32})/i.exec(rawHref);
            if (notionMatch && notionMatch[1]) {
              return blockIdByNotionId.get(normalizeNotionId(notionMatch[1])) ?? null;
            }
            return null;
          }
          const decoded = safeDecodeURIComponent(rawHref.trim());
          const joined =
            dirPath === '.'
              ? normalizeRelPath(decoded)
              : normalizeRelPath(path.posix.join(dirPath, decoded));
          const direct =
            blockIdByFilePath.get(joined) ?? blockIdByFilePath.get(normalizeRelPath(decoded));
          if (direct) return direct;
          const idMatch = /([0-9a-f]{32})\.md$/i.exec(decoded);
          if (idMatch && idMatch[1]) {
            return blockIdByNotionId.get(normalizeNotionId(idMatch[1])) ?? null;
          }
          return null;
        },
      });

      await service.saveYjsDocAndProjections(
        workspaceId,
        pageInfo.yessonId,
        pageInfo.title,
        built.ydoc,
      );
      stats.blocks_imported += built.blocksCount;
      stats.links_resolved += built.linksResolved;

      pageSummaries.push({
        external_id: normPath,
        yesson_id: pageInfo.yessonId,
        title: pageInfo.title,
        kind: 'page',
        blocks_imported: built.blocksCount,
        files_rehosted: filesUsedOnPage,
        comments_imported: 0,
        skipped_ai_blocks: 0,
        warnings_count: 0,
      });
    }

    stats.percent = 100;
    const report: ParityReport = {
      job_id: jobId,
      workspace_id: workspaceId,
      source: 'notion_zip',
      generated_at: new Date().toISOString(),
      summary: { ...stats },
      pages: pageSummaries,
      formula_checks: [],
      skipped_ai_blocks: [],
      warnings,
    };

    await updateJob('done', 'completed', report, null);
    return await service.getImportJob(workspaceId, jobId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateJob('discover', 'failed', null, message);
    throw err;
  }
}
