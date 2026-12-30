import {
  type CsvExportRequest,
  type CsvImportColumnMapping,
  type CsvImportPreviewResponse,
  type CsvImportRequest,
  type CsvImportResponse,
  type CsvMergeColumnMapping,
  type CsvMergeRequest,
  type CsvMergeResponse,
  type DatabaseFilter,
  type DatabaseSort,
  type InitialPropertyInput,
  PROTECTED_CSV_MERGE_TYPES,
  type PropertyDef,
  type PropertyType,
  type SelectOption,
  SelectPropertyConfigSchema,
  createDefaultStatusConfig,
  formatPropertyValueForCsv,
  inferCsvSchema,
  parseCsv,
  parseCsvCellForProperty,
  planCsvMerge,
  serializeCsv,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { DatabasesService } from './service.js';

function sanitizeCsvFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 100);
  return `${cleaned || 'database'}.csv`;
}

function defaultConfigForType(
  type: PropertyType,
  provided?: Record<string, unknown>,
): Record<string, unknown> {
  if (provided && Object.keys(provided).length > 0) return { ...provided };
  if (type === 'status') {
    return createDefaultStatusConfig() as unknown as Record<string, unknown>;
  }
  if (type === 'select' || type === 'multi_select') {
    return { options: [] };
  }
  if (type === 'number') {
    return { format: 'number', display: 'plain' };
  }
  return {};
}

export function previewCsvImport(csv: string): CsvImportPreviewResponse {
  const parsed = parseCsv(csv);
  if (parsed.headers.length === 0) {
    throw new HttpError(400, 'validation_error', 'CSV input has no header row');
  }
  const columns = inferCsvSchema(parsed);
  return {
    row_count: parsed.rows.length,
    columns,
    sample_rows: parsed.rows.slice(0, 5),
  };
}

export async function importCsvAsCollection(
  service: DatabasesService,
  input: CsvImportRequest,
): Promise<CsvImportResponse> {
  const parsed = parseCsv(input.csv);
  if (parsed.headers.length === 0) {
    throw new HttpError(400, 'validation_error', 'CSV input has no header row');
  }

  const inferred = inferCsvSchema(parsed);

  // Build effective column mappings
  const mappings: CsvImportColumnMapping[] =
    input.columns && input.columns.length > 0
      ? input.columns.filter((c) => !c.skip && c.source_index < parsed.headers.length)
      : inferred.map((col) => ({
          source_index: col.source_index,
          name: col.header,
          type: col.inferred_type,
          config: col.inferred_config,
          is_primary: col.is_primary,
          skip: false,
        }));

  if (mappings.length === 0) {
    throw new HttpError(400, 'validation_error', 'At least one non-skipped CSV column is required');
  }

  const primaryCol = mappings.find((m) => m.is_primary || m.type === 'title') ?? mappings[0]!;
  // Ensure primaryCol is uniquely treated as title
  const nonPrimaryCols = mappings.filter((m) => m !== primaryCol);

  // Pre-collect select/multi_select options across all rows so property_def has complete options
  const mutableOptionsByIdx = new Map<number, SelectOption[]>();
  const usedNames = new Set<string>([primaryCol.name.trim().toLowerCase()]);

  const initialProps: InitialPropertyInput[] = [];
  const resolvedNonPrimaryMeta: Array<{
    source_index: number;
    name: string;
    type: PropertyType;
    config: Record<string, unknown>;
  }> = [];

  for (const col of nonPrimaryCols) {
    const type: PropertyType =
      col.type === 'title' || PROTECTED_CSV_MERGE_TYPES.has(col.type) ? 'text' : col.type;

    let name = col.name.trim() || `Column ${col.source_index + 1}`;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) {
      name = `${col.name.trim()} (${suffix})`;
      suffix += 1;
    }
    usedNames.add(name.toLowerCase());

    const inferredCol = inferred[col.source_index];
    const baseConfig = defaultConfigForType(
      type,
      col.config ?? (inferredCol?.inferred_type === type ? inferredCol.inferred_config : undefined),
    );

    if (type === 'select' || type === 'multi_select') {
      const parsedCfg = SelectPropertyConfigSchema.safeParse(baseConfig);
      const opts: SelectOption[] = parsedCfg.success ? [...parsedCfg.data.options] : [];
      for (const row of parsed.rows) {
        const cell = row[col.source_index] ?? '';
        parseCsvCellForProperty(cell, type, { options: opts }, opts);
      }
      mutableOptionsByIdx.set(col.source_index, opts);
      baseConfig['options'] = opts;
    }

    initialProps.push({
      name,
      type: type as InitialPropertyInput['type'],
      config: baseConfig,
      is_visible: true,
    });
    resolvedNonPrimaryMeta.push({
      source_index: col.source_index,
      name,
      type,
      config: baseConfig,
    });
  }

  const created = await service.createCollection({
    workspace_id: input.workspace_id,
    parent_id: input.parent_id ?? null,
    teamspace_id: input.teamspace_id ?? null,
    title: input.title,
    description: '',
    icon_cover: {},
    is_inline: input.is_inline ?? false,
    title_property_name: primaryCol.name.trim() || 'Name',
    properties: initialProps,
    default_view_name: 'Table',
    default_view_type: 'table',
    actor_id: input.actor_id ?? null,
  });

  // Map property name -> PropertyDef
  const propByName = new Map(created.properties.map((p) => [p.name.toLowerCase(), p]));

  let importedRows = 0;
  for (const rawRow of parsed.rows) {
    const titleVal = (rawRow[primaryCol.source_index] ?? '').trim();
    const rowProps: Record<string, unknown> = {};

    for (const meta of resolvedNonPrimaryMeta) {
      const def = propByName.get(meta.name.toLowerCase());
      if (!def) continue;
      const cell = rawRow[meta.source_index] ?? '';
      const opts = mutableOptionsByIdx.get(meta.source_index);
      const coerced = parseCsvCellForProperty(cell, meta.type, def.config, opts);
      if (coerced !== null && coerced !== undefined) {
        rowProps[def.id] = coerced;
      }
    }

    await service.createRow(created.id, {
      workspace_id: input.workspace_id,
      title: titleVal,
      icon_cover: {},
      page_settings: {},
      properties: rowProps,
      skip_default_template: true,
      actor_id: input.actor_id ?? null,
    });
    importedRows += 1;
  }

  const refreshed = await service.getCollection(input.workspace_id, created.id);
  return {
    collection: refreshed,
    imported_rows: importedRows,
    created_properties: resolvedNonPrimaryMeta.length,
  };
}

export async function mergeCsvIntoCollection(
  service: DatabasesService,
  collectionId: string,
  input: CsvMergeRequest,
): Promise<CsvMergeResponse> {
  const detail = await service.getCollection(input.workspace_id, collectionId);
  if (detail.is_locked) {
    throw new HttpError(423, 'locked', 'Database schema is locked');
  }

  const parsed = parseCsv(input.csv);
  if (parsed.headers.length === 0) {
    throw new HttpError(400, 'validation_error', 'CSV input has no header row');
  }

  const autoPlan = planCsvMerge(parsed, detail.properties);
  const existingById = new Map<string, PropertyDef>(detail.properties.map((p) => [p.id, p]));
  const existingNames = new Set(detail.properties.map((p) => p.name.trim().toLowerCase()));

  const mappings: CsvMergeColumnMapping[] =
    input.column_mappings && input.column_mappings.length > 0
      ? input.column_mappings
      : autoPlan.map((col) => ({
          source_index: col.source_index,
          action: col.action,
          target_property_id: col.target_property_id,
          name: col.target_property_name ?? col.header,
          type: col.target_property_type,
          config: col.inferred_config,
        }));

  let matchedColumns = 0;
  let createdProperties = 0;
  let skippedColumns = 0;

  interface ResolvedMergeColumn {
    source_index: number;
    property: PropertyDef;
    mutableOptions?: SelectOption[];
    optionsDirty?: boolean;
  }

  const resolvedCols: ResolvedMergeColumn[] = [];
  let titleSourceIndex: number | null = null;

  for (const m of mappings) {
    if (m.source_index >= parsed.headers.length || m.action === 'skip') {
      skippedColumns += 1;
      continue;
    }

    if (m.action === 'match') {
      const target = m.target_property_id ? existingById.get(m.target_property_id) : undefined;
      if (!target || PROTECTED_CSV_MERGE_TYPES.has(target.type)) {
        // Strictly protect relation / rollup / formula / audit / unique_id properties
        skippedColumns += 1;
        continue;
      }
      matchedColumns += 1;
      if (target.is_primary || target.type === 'title') {
        titleSourceIndex = m.source_index;
      } else if (target.type === 'select' || target.type === 'multi_select') {
        const parsedCfg = SelectPropertyConfigSchema.safeParse(target.config);
        const opts: SelectOption[] = parsedCfg.success ? [...parsedCfg.data.options] : [];
        resolvedCols.push({
          source_index: m.source_index,
          property: target,
          mutableOptions: opts,
          optionsDirty: false,
        });
      } else {
        resolvedCols.push({ source_index: m.source_index, property: target });
      }
      continue;
    }

    // action === 'create'
    const rawType: PropertyType =
      m.type && m.type !== 'title' && !PROTECTED_CSV_MERGE_TYPES.has(m.type)
        ? m.type
        : (autoPlan[m.source_index]?.target_property_type ?? 'text');
    const safeType: PropertyType =
      rawType === 'title' || PROTECTED_CSV_MERGE_TYPES.has(rawType) ? 'text' : rawType;

    const baseName = (
      m.name ??
      parsed.headers[m.source_index] ??
      `Column ${m.source_index + 1}`
    ).trim();
    let finalName = baseName;
    let suffix = 2;
    while (existingNames.has(finalName.toLowerCase())) {
      finalName = `${baseName} (${suffix})`;
      suffix += 1;
    }
    existingNames.add(finalName.toLowerCase());

    const cfg = defaultConfigForType(
      safeType,
      m.config ?? autoPlan[m.source_index]?.inferred_config,
    );

    let mutableOptions: SelectOption[] | undefined;
    if (safeType === 'select' || safeType === 'multi_select') {
      const parsedCfg = SelectPropertyConfigSchema.safeParse(cfg);
      mutableOptions = parsedCfg.success ? [...parsedCfg.data.options] : [];
      for (const rawRow of parsed.rows) {
        parseCsvCellForProperty(
          rawRow[m.source_index] ?? '',
          safeType,
          { options: mutableOptions },
          mutableOptions,
        );
      }
      cfg['options'] = mutableOptions;
    }

    const createdProp = await service.addProperty(collectionId, {
      workspace_id: input.workspace_id,
      name: finalName,
      type: safeType as Exclude<PropertyType, 'title'>,
      config: cfg,
      is_visible: true,
      actor_id: input.actor_id ?? null,
    });
    createdProperties += 1;
    resolvedCols.push({
      source_index: m.source_index,
      property: createdProp,
      ...(mutableOptions ? { mutableOptions } : {}),
    });
  }

  // Pre-scan matched select/multi_select columns to register any new option names cleanly
  for (const col of resolvedCols) {
    if (!col.mutableOptions) continue;
    const beforeCount = col.mutableOptions.length;
    for (const rawRow of parsed.rows) {
      parseCsvCellForProperty(
        rawRow[col.source_index] ?? '',
        col.property.type,
        { options: col.mutableOptions },
        col.mutableOptions,
      );
    }
    if (col.mutableOptions.length > beforeCount) {
      col.property = await service.updateProperty(collectionId, col.property.id, {
        workspace_id: input.workspace_id,
        config: { ...col.property.config, options: col.mutableOptions },
        actor_id: input.actor_id ?? null,
      });
    }
  }

  let mergedRows = 0;
  for (const rawRow of parsed.rows) {
    const titleVal = titleSourceIndex !== null ? (rawRow[titleSourceIndex] ?? '').trim() : '';
    const rowProps: Record<string, unknown> = {};

    for (const col of resolvedCols) {
      const cell = rawRow[col.source_index] ?? '';
      const coerced = parseCsvCellForProperty(
        cell,
        col.property.type,
        col.property.config,
        col.mutableOptions,
      );
      if (coerced !== null && coerced !== undefined) {
        rowProps[col.property.id] = coerced;
      }
    }

    await service.createRow(collectionId, {
      workspace_id: input.workspace_id,
      title: titleVal,
      icon_cover: {},
      page_settings: {},
      properties: rowProps,
      skip_default_template: true,
      actor_id: input.actor_id ?? null,
    });
    mergedRows += 1;
  }

  const refreshed = await service.getCollection(input.workspace_id, collectionId);
  return {
    collection: refreshed,
    merged_rows: mergedRows,
    matched_columns: matchedColumns,
    created_properties: createdProperties,
    skipped_columns: skippedColumns,
  };
}

export async function exportCollectionToCsv(
  service: DatabasesService,
  db: Kysely<Database>,
  collectionId: string,
  input: CsvExportRequest,
  aclOptions?: { actorId: string | null; enforceAcl: boolean },
): Promise<{ filename: string; csv: string; rowCount: number }> {
  const detail = await service.getCollection(input.workspace_id, collectionId);
  const scope = input.scope ?? 'view';

  const activeView =
    scope === 'view'
      ? ((input.view_id ? detail.views.find((v) => v.id === input.view_id) : detail.views[0]) ??
        null)
      : null;

  // Determine exported columns (view order/visibility vs full schema)
  let exportProps: PropertyDef[] = [...detail.properties];
  if (
    scope === 'view' &&
    activeView &&
    Array.isArray(activeView.properties_config) &&
    activeView.properties_config.length > 0
  ) {
    const byId = new Map(detail.properties.map((p) => [p.id, p]));
    const ordered: PropertyDef[] = [];
    const seen = new Set<string>();
    for (const item of activeView.properties_config) {
      if (typeof item === 'object' && item !== null && 'property_id' in item) {
        const cfg = item as { property_id?: string; visible?: boolean };
        if (typeof cfg.property_id === 'string') {
          const prop = byId.get(cfg.property_id);
          if (prop) {
            seen.add(prop.id);
            if (prop.is_primary || cfg.visible !== false) {
              ordered.push(prop);
            }
          }
        }
      }
    }
    for (const p of detail.properties) {
      if (!seen.has(p.id) && (p.is_primary || p.is_visible)) {
        ordered.push(p);
      }
    }
    if (ordered.length > 0) exportProps = ordered;
  }

  // Query all rows via DatabasesService.queryCollection so filters, sorts, rollups, and Formula 2.0 are resolved
  const viewFilter =
    scope === 'view' && activeView && Object.keys(activeView.filter).length > 0
      ? (activeView.filter as DatabaseFilter)
      : null;
  const viewSorts =
    scope === 'view' && activeView && Array.isArray(activeView.sorts)
      ? (activeView.sorts as DatabaseSort[])
      : [];

  const allRows: Array<{
    row: Awaited<ReturnType<DatabasesService['queryCollection']>>['results'][number];
  }> = [];
  let cursor: string | null = null;
  let safetyPages = 0;

  while (safetyPages < 200) {
    safetyPages += 1;
    const page = await service.queryCollection(
      collectionId,
      {
        workspace_id: input.workspace_id,
        filter: viewFilter,
        sorts: viewSorts,
        page_size: 500,
        cursor,
        include_total: false,
        timezone: input.timezone ?? 'UTC',
        actor_id: aclOptions?.actorId ?? input.actor_id ?? null,
      },
      aclOptions,
    );
    for (const r of page.results) {
      allRows.push({ row: r });
    }
    if (!page.has_more || !page.next_cursor) break;
    cursor = page.next_cursor;
  }

  // Batch-resolve relation target titles (zero N+1) with strict target ACL filtering (BUG-035)
  const relationPropIds = exportProps.filter((p) => p.type === 'relation').map((p) => p.id);
  const relationTargetIds = new Set<string>();
  if (relationPropIds.length > 0) {
    for (const { row } of allRows) {
      for (const rpId of relationPropIds) {
        const val = row.properties[rpId];
        if (Array.isArray(val)) {
          for (const item of val) {
            if (typeof item === 'string') relationTargetIds.add(item);
          }
        }
      }
    }
  }

  const relationTitles = new Map<string, string>();
  if (relationTargetIds.size > 0) {
    let readableTargetIds = Array.from(relationTargetIds);
    const perms = service.getPermissionsService();
    if (perms && aclOptions?.enforceAcl) {
      const allowed = await perms.getReadableBlockIds(
        input.workspace_id,
        aclOptions.actorId,
        readableTargetIds,
      );
      readableTargetIds = readableTargetIds.filter((id) => allowed.has(id));
    }
    if (readableTargetIds.length > 0) {
      const targetBlocks = await db
        .selectFrom('block')
        .select(['id', 'title'])
        .where('workspace_id', '=', input.workspace_id)
        .where('id', 'in', readableTargetIds)
        .where('deleted_at', 'is', null)
        .execute();
      for (const b of targetBlocks) {
        relationTitles.set(b.id, b.title || 'Untitled');
      }
    }
  }

  const headers = exportProps.map((p) => p.name);
  const csvRows: string[][] = allRows.map(({ row }) => {
    return exportProps.map((prop) => {
      if (prop.is_primary || prop.type === 'title') {
        return row.title;
      }
      if (prop.type === 'created_time') return row.created_at;
      if (prop.type === 'last_edited_time') return row.updated_at;
      if (prop.type === 'created_by') return row.created_by ?? '';
      if (prop.type === 'last_edited_by') return row.updated_by ?? '';
      return formatPropertyValueForCsv(row.properties[prop.id], prop, { relationTitles });
    });
  });

  const csv = serializeCsv(headers, csvRows);
  const filename = sanitizeCsvFilename(
    scope === 'view' && activeView ? `${detail.title}_${activeView.name}` : detail.title,
  );
  return { filename, csv, rowCount: csvRows.length };
}
