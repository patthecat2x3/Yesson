import {
  type AddPropertyRequest,
  type ApplyTemplateToRowRequest,
  type ChangePropertyTypeRequest,
  type ChangePropertyTypeResponse,
  type ChartAggregateRequest,
  type ChartAggregateResponse,
  type Collection,
  type CollectionDetail,
  type CollectionTemplate,
  type CollectionView,
  type CollectionViewType,
  type ConnectedTaskDatabase,
  type CreateCollectionRequest,
  type CreateCollectionTemplateRequest,
  type CreateCollectionViewRequest,
  type CreateDatabaseRowRequest,
  type CsvExportRequest,
  type CsvImportPreviewResponse,
  type CsvImportRequest,
  type CsvImportResponse,
  type CsvMergeRequest,
  type CsvMergeResponse,
  CustomViewConfigSchema,
  type DashboardViewConfig,
  DashboardViewConfigSchema,
  type DatabaseQueryRequest,
  type DatabaseQueryResponse,
  type DatabaseRow,
  type DeleteDatabaseResourceResponse,
  type DependenciesConfig,
  DependenciesConfigSchema,
  type EnableDependenciesRequest,
  type EnableSubItemsRequest,
  type FormSubmitRequest,
  type FormSubmitResponse,
  FormulaPropertyConfigSchema,
  type IconCover,
  type MyTaskItem,
  type MyTasksResponse,
  type PageLayoutConfig,
  PageLayoutConfigSchema,
  type PageSettings,
  type PropertyDef,
  type PropertyType,
  type PublicFormMetaResponse,
  RelationPropertyConfigSchema,
  RollupPropertyConfigSchema,
  type SelectOption,
  SelectPropertyConfigSchema,
  type StatusGroupKey,
  StatusPropertyConfigSchema,
  type SubItemsConfig,
  SubItemsConfigSchema,
  type TasksDatabaseConfig,
  TasksDatabaseConfigSchema,
  type TemplateRecurrence,
  TemplateRecurrenceSchema,
  UniqueIdPropertyConfigSchema,
  type UpdateCollectionRequest,
  type UpdateCollectionTemplateRequest,
  type UpdateCollectionViewRequest,
  type UpdateDatabaseRowRequest,
  type UpdateDependenciesConfigRequest,
  type UpdatePageLayoutRequest,
  type UpdatePropertyRequest,
  type UpdateTasksConfigRequest,
  type UpdateTemplateRecurrenceRequest,
  type WikiConfig,
  WikiConfigSchema,
  convertPropertyValue,
  createUuidV7,
  generateSortKeyBetween,
  normalizePropertyConfig,
  validateAndCoercePropertyValue,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type {
  BlockRow,
  CollectionRow,
  CollectionTemplateRow,
  CollectionViewRow,
  Database,
  PropertyDefRow,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';
import { aggregateDatabaseChart } from './chart-engine.js';
import {
  exportCollectionToCsv,
  importCsvAsCollection,
  mergeCsvIntoCollection,
  previewCsvImport as previewCsvImportImpl,
} from './csv.js';
import {
  getFormMetadata as getFormMetadataImpl,
  type PublicFormRateLimiter,
  submitFormResponse as submitFormResponseImpl,
} from './forms.js';
import {
  dropPropertyExpressionIndex,
  dropPropertyExpressionIndexes,
  ensurePropertyExpressionIndex,
  isIndexedPropertyType,
} from './indexes.js';
import { executeDatabaseQuery } from './query-engine.js';
import { evaluateFormulasForRows, validateFormulaPropertyConfig } from './formulas.js';
import {
  backfillReverseRelation,
  cleanupDeletedRowRelations,
  cleanupRelationProperty,
  createPairedReverseProperty,
  syncRowRelations,
  validateRelationTargetCollection,
} from './relations.js';
import { evaluateRollupsForRows, validateRollupConfig } from './rollups.js';
import {
  buildCronExpression,
  computeNextRunAt,
  stampDynamicMentionsInProperties,
  stampDynamicMentionsInText,
  stampDynamicMentionsInYjsSnapshot,
} from './recurring-templates.js';
import { applyDependencyAutoShifts } from './sub-items-dependencies.js';
import { toIso } from '../../lib/helpers.js';

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseConfigOrThrow(
  type: PropertyType,
  rawConfig: Record<string, unknown> | undefined,
): Record<string, unknown> {
  try {
    return normalizePropertyConfig(type, rawConfig);
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'issues' in err &&
      Array.isArray((err as { issues: unknown }).issues)
    ) {
      throw new HttpError(400, 'validation_error', `Invalid config for property type "${type}"`, {
        issues: (err as { issues: unknown[] }).issues,
      });
    }
    throw err;
  }
}

function serializePropertyDef(row: PropertyDefRow): PropertyDef {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    collection_id: row.collection_id,
    name: row.name,
    type: row.type as PropertyType,
    config: (row.config ?? {}) as Record<string, unknown>,
    sort_key: row.sort_key,
    is_primary: row.is_primary,
    is_visible: row.is_visible,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeCollectionView(row: CollectionViewRow): CollectionView {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    collection_id: row.collection_id,
    name: row.name,
    type: row.type as CollectionViewType,
    sort_key: row.sort_key,
    filter: (row.filter ?? {}) as Record<string, unknown>,
    sorts: Array.isArray(row.sorts) ? row.sorts : [],
    group_by: (row.group_by ?? null) as Record<string, unknown> | null,
    sub_group_by: (row.sub_group_by ?? null) as Record<string, unknown> | null,
    properties_config: Array.isArray(row.properties_config) ? row.properties_config : [],
    view_settings: (row.view_settings ?? {}) as Record<string, unknown>,
    default_template_id: row.default_template_id ?? null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function normalizeAndValidateViewSettings(
  viewType: CollectionViewType,
  rawSettings: Record<string, unknown> | undefined,
): { settings: Record<string, unknown>; dashboardConfig: DashboardViewConfig | null } {
  const settings: Record<string, unknown> = { ...(rawSettings ?? {}) };
  let dashboardConfig: DashboardViewConfig | null = null;

  if (viewType === 'dashboard' && settings['dashboard'] !== undefined) {
    const parsed = DashboardViewConfigSchema.safeParse(settings['dashboard']);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        `Invalid dashboard view config: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
      );
    }
    settings['dashboard'] = parsed.data;
    dashboardConfig = parsed.data;
  }

  if (viewType === 'custom' && settings['custom'] !== undefined) {
    const parsed = CustomViewConfigSchema.safeParse(settings['custom']);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        `Invalid custom view config: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
      );
    }
    settings['custom'] = parsed.data;
  }

  return { settings, dashboardConfig };
}

function serializeCollectionTemplate(row: CollectionTemplateRow): CollectionTemplate {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    collection_id: row.collection_id,
    block_id: row.block_id,
    name: row.name,
    default_properties: (row.default_properties ?? {}) as Record<string, unknown>,
    is_default: row.is_default,
    recurrence: row.recurrence
      ? (TemplateRecurrenceSchema.safeParse(row.recurrence).data ?? null)
      : null,
    sort_key: row.sort_key,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeCollection(
  row: CollectionRow,
  blockMeta: { parent_id: string | null; teamspace_id: string | null },
): Collection {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    block_id: row.block_id,
    parent_id: blockMeta.parent_id,
    teamspace_id: blockMeta.teamspace_id,
    title: row.title,
    description: row.description,
    icon_cover: (row.icon_cover ?? {}) as IconCover,
    is_inline: row.is_inline,
    is_locked: row.is_locked,
    default_template_id: row.default_template_id ?? null,
    sub_items_config: row.sub_items_config
      ? (SubItemsConfigSchema.safeParse(row.sub_items_config).data ?? null)
      : null,
    dependencies_config: row.dependencies_config
      ? (DependenciesConfigSchema.safeParse(row.dependencies_config).data ?? null)
      : null,
    page_layout: row.page_layout
      ? (PageLayoutConfigSchema.safeParse(row.page_layout).data ?? null)
      : null,
    tasks_config: row.tasks_config
      ? (TasksDatabaseConfigSchema.safeParse(row.tasks_config).data ?? null)
      : null,
    wiki_config: row.wiki_config
      ? (WikiConfigSchema.safeParse(row.wiki_config).data ?? null)
      : null,
    created_by: row.created_by ?? null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function hydrateRowProperties(
  blockRow: BlockRow,
  propertyDefs: readonly PropertyDefRow[],
): Record<string, unknown> {
  const stored = { ...(blockRow.properties ?? {}) };
  for (const def of propertyDefs) {
    switch (def.type as PropertyType) {
      case 'title':
        stored[def.id] = blockRow.title;
        break;
      case 'created_time':
        stored[def.id] = toIso(blockRow.created_at);
        break;
      case 'created_by':
        stored[def.id] = blockRow.created_by ? { id: blockRow.created_by, kind: 'user' } : null;
        break;
      case 'last_edited_time':
        stored[def.id] = toIso(blockRow.updated_at);
        break;
      case 'last_edited_by': {
        const editorId = blockRow.updated_by ?? blockRow.created_by;
        stored[def.id] = editorId ? { id: editorId, kind: 'user' } : null;
        break;
      }
      default:
        break;
    }
  }
  return stored;
}

export function serializeDatabaseRow(
  blockRow: BlockRow,
  collectionId: string,
  propertyDefs: readonly PropertyDefRow[],
  rollupValues?: Record<string, unknown>,
  formulaValues?: Record<string, unknown>,
): DatabaseRow {
  const properties = hydrateRowProperties(blockRow, propertyDefs);
  if (rollupValues) {
    for (const [propId, val] of Object.entries(rollupValues)) {
      properties[propId] = val;
    }
  }
  if (formulaValues) {
    for (const [propId, val] of Object.entries(formulaValues)) {
      properties[propId] = val;
    }
  }
  return {
    id: blockRow.id,
    workspace_id: blockRow.workspace_id,
    collection_id: collectionId,
    parent_id: blockRow.parent_id ?? '',
    teamspace_id: blockRow.teamspace_id,
    type: 'row',
    title: blockRow.title,
    icon_cover: (blockRow.icon_cover ?? {}) as IconCover,
    page_settings: (blockRow.page_settings ?? {}) as PageSettings,
    properties,
    sort_key: blockRow.sort_key,
    is_locked: blockRow.is_locked,
    archived_at: toNullableIso(blockRow.archived_at),
    deleted_at: toNullableIso(blockRow.deleted_at),
    created_by: blockRow.created_by ?? null,
    updated_by: blockRow.updated_by ?? null,
    created_at: toIso(blockRow.created_at),
    updated_at: toIso(blockRow.updated_at),
  };
}

async function appendOutboxEvent(
  trx: Transaction<Database>,
  workspaceId: string,
  eventType: string,
  payload: Record<string, unknown>,
  actorId: string | null = null,
): Promise<void> {
  await trx
    .insertInto('event_outbox')
    .values({
      workspace_id: workspaceId,
      event_type: eventType,
      actor_id: actorId,
      payload: JSON.stringify(payload),
    })
    .execute();
}

function computeOrderSortKey(
  siblings: readonly { id: string; sort_key: string }[],
  beforeId: string | null | undefined,
  afterId: string | null | undefined,
): string {
  if (beforeId && afterId) {
    const beforeIdx = siblings.findIndex((s) => s.id === beforeId);
    const afterIdx = siblings.findIndex((s) => s.id === afterId);
    if (beforeIdx === -1 || afterIdx === -1) {
      throw new HttpError(400, 'validation_error', 'Reference item not found for ordering');
    }
    const beforeKey = siblings[beforeIdx]!.sort_key;
    const afterKey = siblings[afterIdx]!.sort_key;
    if (beforeKey >= afterKey) {
      throw new HttpError(400, 'validation_error', 'before_id must precede after_id');
    }
    return generateSortKeyBetween(beforeKey, afterKey);
  }

  if (beforeId) {
    const beforeIdx = siblings.findIndex((s) => s.id === beforeId);
    if (beforeIdx === -1) {
      throw new HttpError(400, 'validation_error', 'Reference before_id not found');
    }
    const beforeKey = siblings[beforeIdx]!.sort_key;
    const next = siblings[beforeIdx + 1];
    return generateSortKeyBetween(beforeKey, next?.sort_key ?? null);
  }

  if (afterId) {
    const afterIdx = siblings.findIndex((s) => s.id === afterId);
    if (afterIdx === -1) {
      throw new HttpError(400, 'validation_error', 'Reference after_id not found');
    }
    const prev = afterIdx > 0 ? siblings[afterIdx - 1] : undefined;
    const afterKey = siblings[afterIdx]!.sort_key;
    return generateSortKeyBetween(prev?.sort_key ?? null, afterKey);
  }

  const last = siblings[siblings.length - 1];
  return generateSortKeyBetween(last?.sort_key ?? null, null);
}

/**
 * Atomically allocates the next integer from `unique_id_seq` for `(workspace_id, collection_id, property_id)`.
 * Uses a single atomic INSERT ... ON CONFLICT DO UPDATE RETURNING statement so concurrent
 * row creations serialize cleanly on the sequence row with zero duplicates or deadlocks.
 */
async function allocateUniqueIdNumber(
  trx: Transaction<Database>,
  workspaceId: string,
  collectionId: string,
  propertyId: string,
): Promise<number> {
  const result = await sql<{ allocated_value: string }>`
    INSERT INTO unique_id_seq (workspace_id, collection_id, property_id, next_value, updated_at)
    VALUES (${workspaceId}::uuid, ${collectionId}::uuid, ${propertyId}::uuid, 2, now())
    ON CONFLICT (workspace_id, collection_id, property_id)
    DO UPDATE SET
      next_value = unique_id_seq.next_value + 1,
      updated_at = now()
    RETURNING (next_value - 1)::text AS allocated_value
  `.execute(trx);

  const raw = result.rows[0]?.allocated_value;
  if (!raw) {
    throw new HttpError(500, 'internal_error', 'Failed to allocate unique_id sequence value');
  }
  return Number(raw);
}

export interface AutomationEventContext {
  chainDepth: number;
  visitedPairs: Array<{ rule_id: string; block_id: string }>;
}

export class DatabasesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService?: PermissionsService,
  ) {}

  getPermissionsService(): PermissionsService | undefined {
    return this.permissionsService;
  }

  async getPropertyDef(
    workspaceId: string,
    collectionId: string,
    propertyId: string,
  ): Promise<PropertyDefRow | undefined> {
    return this.db
      .selectFrom('property_def')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .where('id', '=', propertyId)
      .executeTakeFirst();
  }

  async getCollectionBlockId(workspaceId: string, collectionId: string): Promise<string> {
    const { collection } = await this.getCollectionWithBlock(this.db, workspaceId, collectionId);
    return collection.block_id;
  }

  private async stripRelationTargetsForActor(
    workspaceId: string,
    actorId: string | null,
    rows: DatabaseRow[],
    propertyDefs: readonly PropertyDefRow[],
  ): Promise<DatabaseRow[]> {
    if (!this.permissionsService || rows.length === 0) return rows;
    const relationPropIds = propertyDefs.filter((p) => p.type === 'relation').map((p) => p.id);
    if (relationPropIds.length === 0) return rows;

    const targetIds = new Set<string>();
    for (const row of rows) {
      for (const propId of relationPropIds) {
        const val = row.properties[propId];
        if (Array.isArray(val)) {
          for (const id of val) {
            if (typeof id === 'string') targetIds.add(id);
          }
        }
      }
    }
    if (targetIds.size === 0) return rows;

    const readable = await this.permissionsService.getReadableBlockIds(
      workspaceId,
      actorId,
      Array.from(targetIds),
    );
    return rows.map((row) => {
      let changed = false;
      const nextProps = { ...row.properties };
      for (const propId of relationPropIds) {
        const val = nextProps[propId];
        if (Array.isArray(val)) {
          const filtered = val.filter((id) => typeof id === 'string' && readable.has(id));
          if (filtered.length !== val.length) {
            nextProps[propId] = filtered;
            changed = true;
          }
        }
      }
      return changed ? { ...row, properties: nextProps } : row;
    });
  }

  private async getCollectionWithBlock(
    executor: Kysely<Database> | Transaction<Database>,
    workspaceId: string,
    collectionId: string,
  ): Promise<{ collection: CollectionRow; block: BlockRow }> {
    const collection = await executor
      .selectFrom('collection')
      .selectAll()
      .where('id', '=', collectionId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!collection) {
      throw new HttpError(404, 'not_found', `Database collection ${collectionId} not found`);
    }

    const block = await executor
      .selectFrom('block')
      .selectAll()
      .where('id', '=', collection.block_id)
      .where('workspace_id', '=', workspaceId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!block) {
      throw new HttpError(
        404,
        'not_found',
        `Database container block for ${collectionId} not found`,
      );
    }

    return { collection, block };
  }

  // -------------------------------------------------------------------------
  // Collection CRUD
  // -------------------------------------------------------------------------

  async createCollection(input: CreateCollectionRequest): Promise<CollectionDetail> {
    const indexedPropsToBuild: Array<{ id: string; type: PropertyType }> = [];

    const detail = await this.db.transaction().execute(async (trx) => {
      const parentId = input.parent_id ?? null;
      let teamspaceId = input.teamspace_id ?? null;

      if (parentId !== null) {
        const parentBlock = await trx
          .selectFrom('block')
          .select(['id', 'teamspace_id', 'deleted_at'])
          .where('id', '=', parentId)
          .where('workspace_id', '=', input.workspace_id)
          .executeTakeFirst();

        if (!parentBlock || parentBlock.deleted_at !== null) {
          throw new HttpError(404, 'not_found', `Parent block ${parentId} not found`);
        }
        if (teamspaceId === null) {
          teamspaceId = parentBlock.teamspace_id;
        }
      }

      // Compute sort_key among sibling blocks
      let siblingQuery = trx
        .selectFrom('block')
        .select(['id', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('deleted_at', 'is', null)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc');
      siblingQuery =
        parentId === null
          ? siblingQuery.where('parent_id', 'is', null)
          : siblingQuery.where('parent_id', '=', parentId);
      const siblings = await siblingQuery.execute();
      const blockSortKey = computeOrderSortKey(siblings, null, null);

      const blockId = input.block_id ?? createUuidV7();
      const collectionId = input.id ?? createUuidV7();
      const actorId = input.actor_id ?? null;

      const containerBlock = await trx
        .insertInto('block')
        .values({
          id: blockId,
          workspace_id: input.workspace_id,
          teamspace_id: teamspaceId,
          parent_id: parentId,
          type: 'database',
          title: input.title,
          icon_cover: JSON.stringify(input.icon_cover ?? {}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          sort_key: blockSortKey,
          created_by: actorId,
          updated_by: actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      // Initialize Yjs doc for container block
      const emptyDoc = new Y.Doc();
      const snapshot = Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
      emptyDoc.destroy();
      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: blockId,
          workspace_id: input.workspace_id,
          snapshot,
          state_vector_version: 0,
        })
        .execute();

      const collectionRow = await trx
        .insertInto('collection')
        .values({
          id: collectionId,
          workspace_id: input.workspace_id,
          block_id: blockId,
          title: input.title,
          description: input.description,
          icon_cover: JSON.stringify(input.icon_cover ?? {}),
          is_inline: input.is_inline,
          is_locked: false,
          created_by: actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      // Create primary Title property + any initial properties
      const createdProps: PropertyDefRow[] = [];
      const seenNames = new Set<string>();

      const titlePropId = input.title_property_id ?? createUuidV7();
      let prevPropSortKey = generateSortKeyBetween(null, null);
      const titlePropRow = await trx
        .insertInto('property_def')
        .values({
          id: titlePropId,
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: input.title_property_name,
          type: 'title',
          config: JSON.stringify({}),
          sort_key: prevPropSortKey,
          is_primary: true,
          is_visible: true,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      createdProps.push(titlePropRow);
      seenNames.add(input.title_property_name.toLowerCase());

      for (const propInput of input.properties) {
        const lowerName = propInput.name.toLowerCase();
        if (seenNames.has(lowerName)) {
          throw new HttpError(409, 'conflict', `Duplicate property name "${propInput.name}"`);
        }
        seenNames.add(lowerName);

        const normalizedConfig = parseConfigOrThrow(propInput.type, propInput.config);
        if (propInput.type === 'relation') {
          const relCfg = RelationPropertyConfigSchema.parse(normalizedConfig);
          await validateRelationTargetCollection(
            trx,
            input.workspace_id,
            relCfg.target_collection_id,
          );
        }
        if (propInput.type === 'rollup') {
          const rollupCfg = RollupPropertyConfigSchema.parse(normalizedConfig);
          await validateRollupConfig(trx, input.workspace_id, collectionId, rollupCfg);
        }

        prevPropSortKey = generateSortKeyBetween(prevPropSortKey, null);
        const propId = propInput.id ?? createUuidV7();

        let propRow = await trx
          .insertInto('property_def')
          .values({
            id: propId,
            workspace_id: input.workspace_id,
            collection_id: collectionId,
            name: propInput.name,
            type: propInput.type,
            config: JSON.stringify(normalizedConfig),
            sort_key: prevPropSortKey,
            is_primary: false,
            is_visible: propInput.is_visible ?? true,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        if (propInput.type === 'relation') {
          const relCfg = RelationPropertyConfigSchema.parse(normalizedConfig);
          if (relCfg.relation_type === 'dual_property' && !relCfg.synced_property_id) {
            const { reverseProp, updatedSourceConfig } = await createPairedReverseProperty(trx, {
              workspaceId: input.workspace_id,
              sourceCollection: collectionRow,
              sourcePropId: propId,
              sourcePropName: propInput.name,
              config: relCfg,
            });
            propRow = { ...propRow, config: updatedSourceConfig };
            if (reverseProp.collection_id === collectionId) {
              createdProps.push(propRow);
              createdProps.push(reverseProp);
              seenNames.add(reverseProp.name.toLowerCase());
              continue;
            }
          }
        }
        createdProps.push(propRow);

        if (propInput.type === 'unique_id') {
          await trx
            .insertInto('unique_id_seq')
            .values({
              workspace_id: input.workspace_id,
              collection_id: collectionId,
              property_id: propId,
              next_value: 1,
            })
            .execute();
        }

        if (
          propInput.type === 'number' ||
          propInput.type === 'date' ||
          propInput.type === 'status'
        ) {
          indexedPropsToBuild.push({ id: propId, type: propInput.type });
        }
      }

      // Create default view
      const defaultView = await trx
        .insertInto('collection_view')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: input.default_view_name,
          type: input.default_view_type,
          sort_key: generateSortKeyBetween(null, null),
          filter: JSON.stringify({}),
          sorts: JSON.stringify([]),
          properties_config: JSON.stringify([]),
          view_settings: JSON.stringify({}),
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.created',
        { collection_id: collectionId, block_id: blockId, is_inline: input.is_inline },
        actorId,
      );

      return {
        ...serializeCollection(collectionRow, {
          parent_id: containerBlock.parent_id,
          teamspace_id: containerBlock.teamspace_id,
        }),
        properties: createdProps.map(serializePropertyDef),
        views: [serializeCollectionView(defaultView)],
        templates: [],
      };
    });

    for (const item of indexedPropsToBuild) {
      await ensurePropertyExpressionIndex(this.db, item.id, item.type);
    }

    return detail;
  }

  async listCollections(workspaceId: string): Promise<Collection[]> {
    const rows = await this.db
      .selectFrom('collection')
      .innerJoin('block', 'block.id', 'collection.block_id')
      .select([
        'collection.id',
        'collection.workspace_id',
        'collection.block_id',
        'collection.title',
        'collection.description',
        'collection.icon_cover',
        'collection.is_inline',
        'collection.is_locked',
        'collection.default_template_id',
        'collection.sub_items_config',
        'collection.dependencies_config',
        'collection.page_layout',
        'collection.tasks_config',
        'collection.wiki_config',
        'collection.created_by',
        'collection.created_at',
        'collection.updated_at',
        'block.parent_id',
        'block.teamspace_id',
      ])
      .where('collection.workspace_id', '=', workspaceId)
      .where('block.deleted_at', 'is', null)
      .orderBy('collection.updated_at', 'desc')
      .execute();

    return rows.map((r) =>
      serializeCollection(r, { parent_id: r.parent_id, teamspace_id: r.teamspace_id }),
    );
  }

  async getCollection(workspaceId: string, collectionId: string): Promise<CollectionDetail> {
    const { collection, block } = await this.getCollectionWithBlock(
      this.db,
      workspaceId,
      collectionId,
    );

    const [properties, views, templates] = await Promise.all([
      this.db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute(),
      this.db
        .selectFrom('collection_view')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute(),
      this.db
        .selectFrom('collection_template')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute(),
    ]);

    return {
      ...serializeCollection(collection, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      }),
      properties: properties.map(serializePropertyDef),
      views: views.map(serializeCollectionView),
      templates: templates.map(serializeCollectionTemplate),
    };
  }

  async updateCollection(
    collectionId: string,
    input: UpdateCollectionRequest,
  ): Promise<Collection> {
    return this.db.transaction().execute(async (trx) => {
      const { collection, block } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );

      // Unlocking is always allowed; other schema updates require unlocked database
      const isUnlocking = input.is_locked === false;
      const isOnlyLockToggle =
        input.is_locked !== undefined &&
        input.title === undefined &&
        input.description === undefined &&
        input.icon_cover === undefined &&
        input.is_inline === undefined &&
        input.default_template_id === undefined;

      if (collection.is_locked && !isUnlocking && !isOnlyLockToggle) {
        throw new HttpError(423, 'locked', 'Database is locked; unlock before modifying settings');
      }

      const now = new Date();
      const updated = await trx
        .updateTable('collection')
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.icon_cover !== undefined
            ? { icon_cover: JSON.stringify(input.icon_cover) }
            : {}),
          ...(input.is_inline !== undefined ? { is_inline: input.is_inline } : {}),
          ...(input.is_locked !== undefined ? { is_locked: input.is_locked } : {}),
          ...(input.default_template_id !== undefined
            ? { default_template_id: input.default_template_id }
            : {}),
          updated_at: now,
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      if (
        input.title !== undefined ||
        input.icon_cover !== undefined ||
        input.is_locked !== undefined
      ) {
        await trx
          .updateTable('block')
          .set({
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.icon_cover !== undefined
              ? { icon_cover: JSON.stringify(input.icon_cover) }
              : {}),
            ...(input.is_locked !== undefined ? { is_locked: input.is_locked } : {}),
            updated_by: input.actor_id ?? null,
            updated_at: now,
          })
          .where('id', '=', collection.block_id)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.updated',
        { collection_id: collectionId },
        input.actor_id ?? null,
      );

      return serializeCollection(updated, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      });
    });
  }

  async deleteCollection(
    workspaceId: string,
    collectionId: string,
    actorId: string | null = null,
  ): Promise<DeleteDatabaseResourceResponse> {
    const { response, indexedPropertyIds } = await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);
      const now = new Date();

      const indexedProps = await trx
        .selectFrom('property_def')
        .select(['id'])
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .where('type', 'in', ['number', 'date', 'status'])
        .execute();

      // Soft-delete container block and all child rows
      await trx
        .updateTable('block')
        .set({ deleted_at: now, updated_at: now, updated_by: actorId })
        .where('workspace_id', '=', workspaceId)
        .where((eb) =>
          eb.or([eb('id', '=', collection.block_id), eb('parent_id', '=', collection.block_id)]),
        )
        .where('deleted_at', 'is', null)
        .execute();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.deleted',
        { collection_id: collectionId, block_id: collection.block_id },
        actorId,
      );

      return {
        response: { deleted: true as const, id: collectionId },
        indexedPropertyIds: indexedProps.map((p) => p.id),
      };
    });

    await dropPropertyExpressionIndexes(this.db, indexedPropertyIds);

    return response;
  }

  // -------------------------------------------------------------------------
  // Property CRUD (Stable property_id — Renames NEVER Rewrite Rows)
  // -------------------------------------------------------------------------

  async addProperty(collectionId: string, input: AddPropertyRequest): Promise<PropertyDef> {
    let normalizedConfig = parseConfigOrThrow(input.type, input.config);

    const created = await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existingProps = await trx
        .selectFrom('property_def')
        .select(['id', 'name', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      if (existingProps.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) {
        throw new HttpError(
          409,
          'conflict',
          `Property "${input.name}" already exists in collection`,
        );
      }

      const propertyId = createUuidV7();

      if (input.type === 'relation') {
        const relCfg = RelationPropertyConfigSchema.parse(normalizedConfig);
        await validateRelationTargetCollection(
          trx,
          input.workspace_id,
          relCfg.target_collection_id,
        );
      } else if (input.type === 'rollup') {
        const rollupCfg = RollupPropertyConfigSchema.parse(normalizedConfig);
        await validateRollupConfig(trx, input.workspace_id, collectionId, rollupCfg);
      } else if (input.type === 'formula') {
        const formulaCfg = FormulaPropertyConfigSchema.parse(normalizedConfig);
        const fullExistingProps = await trx
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .execute();
        const inferredType = validateFormulaPropertyConfig(fullExistingProps, {
          id: propertyId,
          name: input.name,
          expression: formulaCfg.expression,
        });
        normalizedConfig = { ...formulaCfg, return_type: inferredType };
      }

      const sortKey = computeOrderSortKey(
        existingProps,
        input.before_property_id,
        input.after_property_id,
      );

      let inserted = await trx
        .insertInto('property_def')
        .values({
          id: propertyId,
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: input.name,
          type: input.type,
          config: JSON.stringify(normalizedConfig),
          sort_key: sortKey,
          is_primary: false,
          is_visible: input.is_visible,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      if (input.type === 'relation') {
        const relCfg = RelationPropertyConfigSchema.parse(normalizedConfig);
        if (relCfg.relation_type === 'dual_property' && !relCfg.synced_property_id) {
          const { updatedSourceConfig } = await createPairedReverseProperty(trx, {
            workspaceId: input.workspace_id,
            sourceCollection: collection,
            sourcePropId: propertyId,
            sourcePropName: input.name,
            config: relCfg,
          });
          inserted = { ...inserted, config: updatedSourceConfig };
        }
      }

      if (input.type === 'unique_id') {
        await trx
          .insertInto('unique_id_seq')
          .values({
            workspace_id: input.workspace_id,
            collection_id: collectionId,
            property_id: propertyId,
            next_value: 1,
          })
          .execute();

        // Backfill existing rows in deterministic creation order
        const uidConfig = UniqueIdPropertyConfigSchema.parse(normalizedConfig);
        const existingRows = await trx
          .selectFrom('block')
          .select(['id', 'properties'])
          .where('workspace_id', '=', input.workspace_id)
          .where('parent_id', '=', collection.block_id)
          .where('type', '=', 'row')
          .where('deleted_at', 'is', null)
          .orderBy('created_at', 'asc')
          .orderBy('id', 'asc')
          .execute();

        for (const row of existingRows) {
          const seqNum = await allocateUniqueIdNumber(
            trx,
            input.workspace_id,
            collectionId,
            propertyId,
          );
          const nextProps = {
            ...(row.properties ?? {}),
            [propertyId]: { prefix: uidConfig.prefix, number: seqNum },
          };
          await trx
            .updateTable('block')
            .set({ properties: JSON.stringify(nextProps) })
            .where('id', '=', row.id)
            .where('workspace_id', '=', input.workspace_id)
            .execute();
        }
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.property.created',
        { collection_id: collectionId, property_id: propertyId, type: input.type },
        input.actor_id ?? null,
      );

      return serializePropertyDef(inserted);
    });

    if (input.type === 'number' || input.type === 'date' || input.type === 'status') {
      await ensurePropertyExpressionIndex(this.db, created.id, input.type);
    }

    return created;
  }

  async updateProperty(
    collectionId: string,
    propertyId: string,
    input: UpdatePropertyRequest,
  ): Promise<PropertyDef> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('property_def')
        .selectAll()
        .where('id', '=', propertyId)
        .where('collection_id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Property ${propertyId} not found`);
      }

      const allProps = await trx
        .selectFrom('property_def')
        .select(['id', 'name', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      if (
        input.name !== undefined &&
        allProps.some(
          (p) => p.id !== propertyId && p.name.toLowerCase() === input.name!.toLowerCase(),
        )
      ) {
        throw new HttpError(
          409,
          'conflict',
          `Property "${input.name}" already exists in collection`,
        );
      }

      let nextConfig =
        input.config !== undefined
          ? parseConfigOrThrow(existing.type as PropertyType, input.config)
          : undefined;

      if (existing.type === 'rollup' && nextConfig !== undefined) {
        const rollupCfg = RollupPropertyConfigSchema.parse(nextConfig);
        await validateRollupConfig(trx, input.workspace_id, collectionId, rollupCfg);
      }

      if (existing.type === 'formula' && nextConfig !== undefined) {
        const formulaCfg = FormulaPropertyConfigSchema.parse(nextConfig);
        const fullExistingProps = await trx
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .execute();
        const inferredType = validateFormulaPropertyConfig(fullExistingProps, {
          id: propertyId,
          name: input.name ?? existing.name,
          expression: formulaCfg.expression,
        });
        nextConfig = { ...formulaCfg, return_type: inferredType };
      }

      if (existing.type === 'relation') {
        const prevRelCfg = RelationPropertyConfigSchema.safeParse(existing.config ?? {});
        if (nextConfig !== undefined) {
          const nextRelCfg = RelationPropertyConfigSchema.parse(nextConfig);
          await validateRelationTargetCollection(
            trx,
            input.workspace_id,
            nextRelCfg.target_collection_id,
          );

          const wasDual = prevRelCfg.success && prevRelCfg.data.relation_type === 'dual_property';
          const isNowDual = nextRelCfg.relation_type === 'dual_property';

          if (!wasDual && isNowDual && !nextRelCfg.synced_property_id) {
            const { reverseProp, updatedSourceConfig } = await createPairedReverseProperty(trx, {
              workspaceId: input.workspace_id,
              sourceCollection: collection,
              sourcePropId: propertyId,
              sourcePropName: input.name ?? existing.name,
              config: nextRelCfg,
            });
            await backfillReverseRelation(trx, {
              workspaceId: input.workspace_id,
              sourcePropId: propertyId,
              reversePropId: reverseProp.id,
            });
            nextConfig = updatedSourceConfig;
          } else if (wasDual && !isNowDual) {
            if (prevRelCfg.data.synced_property_id) {
              const partner = await trx
                .selectFrom('property_def')
                .selectAll()
                .where('id', '=', prevRelCfg.data.synced_property_id)
                .where('workspace_id', '=', input.workspace_id)
                .executeTakeFirst();
              if (partner && partner.type === 'relation') {
                const partnerParsed = RelationPropertyConfigSchema.safeParse(partner.config ?? {});
                if (partnerParsed.success) {
                  await trx
                    .updateTable('property_def')
                    .set({
                      config: JSON.stringify({
                        ...partnerParsed.data,
                        relation_type: 'single_property',
                        synced_property_id: null,
                        synced_property_name: null,
                      }),
                      updated_at: new Date(),
                    })
                    .where('id', '=', partner.id)
                    .where('workspace_id', '=', input.workspace_id)
                    .execute();
                }
              }
            }
            nextConfig = {
              ...nextRelCfg,
              relation_type: 'single_property',
              synced_property_id: null,
              synced_property_name: null,
            };
          } else if (
            wasDual &&
            isNowDual &&
            prevRelCfg.data.synced_property_id &&
            !nextRelCfg.synced_property_id
          ) {
            // Preserve existing synced link metadata when caller updates e.g. `limit`
            nextConfig = {
              ...nextRelCfg,
              synced_property_id: prevRelCfg.data.synced_property_id,
              synced_property_name: prevRelCfg.data.synced_property_name ?? null,
            };
          }
        }

        // Propagate rename to partner's `synced_property_name`
        if (input.name !== undefined && prevRelCfg.success && prevRelCfg.data.synced_property_id) {
          const partner = await trx
            .selectFrom('property_def')
            .selectAll()
            .where('id', '=', prevRelCfg.data.synced_property_id)
            .where('workspace_id', '=', input.workspace_id)
            .executeTakeFirst();
          if (partner && partner.type === 'relation') {
            const partnerParsed = RelationPropertyConfigSchema.safeParse(partner.config ?? {});
            if (partnerParsed.success && partnerParsed.data.synced_property_id === propertyId) {
              await trx
                .updateTable('property_def')
                .set({
                  config: JSON.stringify({
                    ...partnerParsed.data,
                    synced_property_name: input.name,
                  }),
                  updated_at: new Date(),
                })
                .where('id', '=', partner.id)
                .where('workspace_id', '=', input.workspace_id)
                .execute();
            }
          }
        }
      }

      let nextSortKey: string | undefined;
      if (input.before_property_id !== undefined || input.after_property_id !== undefined) {
        const siblings = allProps.filter((p) => p.id !== propertyId);
        nextSortKey = computeOrderSortKey(
          siblings,
          input.before_property_id,
          input.after_property_id,
        );
      }

      // IMPORTANT: Renaming or updating property metadata NEVER touches `block` rows
      // because `block.properties` is keyed by the immutable `property_def.id`.
      const updated = await trx
        .updateTable('property_def')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(nextConfig !== undefined ? { config: JSON.stringify(nextConfig) } : {}),
          ...(input.is_visible !== undefined ? { is_visible: input.is_visible } : {}),
          ...(nextSortKey !== undefined ? { sort_key: nextSortKey } : {}),
          updated_at: new Date(),
        })
        .where('id', '=', propertyId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.property.updated',
        { collection_id: collectionId, property_id: propertyId },
        input.actor_id ?? null,
      );

      return serializePropertyDef(updated);
    });
  }

  async changePropertyType(
    collectionId: string,
    propertyId: string,
    input: ChangePropertyTypeRequest,
  ): Promise<ChangePropertyTypeResponse> {
    const txOutcome = await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('property_def')
        .selectAll()
        .where('id', '=', propertyId)
        .where('collection_id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Property ${propertyId} not found`);
      }

      if (existing.is_primary) {
        throw new HttpError(
          400,
          'validation_error',
          'Cannot change the type of the primary title property',
        );
      }

      let normalizedConfig = parseConfigOrThrow(input.type, input.config);
      const fromType = existing.type as PropertyType;

      const fromPropLike = {
        id: existing.id,
        name: existing.name,
        type: fromType,
        config: (existing.config ?? {}) as Record<string, unknown>,
      };
      const toPropLike = {
        id: existing.id,
        name: existing.name,
        type: input.type,
        config: normalizedConfig,
      };

      const targetOptions: SelectOption[] | undefined =
        input.type === 'select' || input.type === 'multi_select'
          ? [...SelectPropertyConfigSchema.parse(normalizedConfig).options]
          : undefined;

      if (fromType === 'relation' && input.type !== 'relation') {
        await cleanupRelationProperty(trx, input.workspace_id, existing);
      }

      if (input.type === 'relation') {
        const relCfg = RelationPropertyConfigSchema.parse(normalizedConfig);
        await validateRelationTargetCollection(
          trx,
          input.workspace_id,
          relCfg.target_collection_id,
        );
      } else if (input.type === 'rollup') {
        const rollupCfg = RollupPropertyConfigSchema.parse(normalizedConfig);
        await validateRollupConfig(trx, input.workspace_id, collectionId, rollupCfg);
      } else if (input.type === 'formula') {
        const formulaCfg = FormulaPropertyConfigSchema.parse(normalizedConfig);
        const fullExistingProps = await trx
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .execute();
        const inferredType = validateFormulaPropertyConfig(fullExistingProps, {
          id: propertyId,
          name: existing.name,
          expression: formulaCfg.expression,
        });
        normalizedConfig = { ...formulaCfg, return_type: inferredType };
      }

      if (fromType === 'unique_id' && input.type !== 'unique_id') {
        await trx
          .deleteFrom('unique_id_seq')
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .where('property_id', '=', propertyId)
          .execute();
      }

      if (input.type === 'unique_id' && fromType !== 'unique_id') {
        await trx
          .insertInto('unique_id_seq')
          .values({
            workspace_id: input.workspace_id,
            collection_id: collectionId,
            property_id: propertyId,
            next_value: 1,
          })
          .onConflict((oc) => oc.doNothing())
          .execute();
      }

      const rows = await trx
        .selectFrom('block')
        .select(['id', 'properties'])
        .where('workspace_id', '=', input.workspace_id)
        .where('parent_id', '=', collection.block_id)
        .where('type', '=', 'row')
        .where('deleted_at', 'is', null)
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .execute();

      let migratedRows = 0;
      const uidConfig =
        input.type === 'unique_id' ? UniqueIdPropertyConfigSchema.parse(normalizedConfig) : null;

      for (const row of rows) {
        const props = { ...(row.properties ?? {}) };
        const currentValue = props[propertyId];

        let converted: unknown;
        if (input.type === 'unique_id') {
          const seqNum = await allocateUniqueIdNumber(
            trx,
            input.workspace_id,
            collectionId,
            propertyId,
          );
          converted = { prefix: uidConfig?.prefix ?? null, number: seqNum };
        } else {
          converted = convertPropertyValue(
            fromPropLike,
            toPropLike,
            currentValue,
            targetOptions ? { targetOptions } : {},
          );
        }

        props[propertyId] = converted;
        await trx
          .updateTable('block')
          .set({ properties: JSON.stringify(props), updated_at: new Date() })
          .where('id', '=', row.id)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
        migratedRows += 1;
      }

      const finalConfig =
        targetOptions !== undefined
          ? { ...normalizedConfig, options: targetOptions }
          : normalizedConfig;

      const updated = await trx
        .updateTable('property_def')
        .set({
          type: input.type,
          config: JSON.stringify(finalConfig),
          updated_at: new Date(),
        })
        .where('id', '=', propertyId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.property.type_changed',
        {
          collection_id: collectionId,
          property_id: propertyId,
          from_type: fromType,
          to_type: input.type,
          migrated_rows: migratedRows,
        },
        input.actor_id ?? null,
      );

      return {
        result: {
          property: serializePropertyDef(updated),
          migrated_rows: migratedRows,
        },
        fromType,
      };
    });

    if (isIndexedPropertyType(txOutcome.fromType) && txOutcome.fromType !== input.type) {
      await dropPropertyExpressionIndex(this.db, propertyId);
    }

    if (isIndexedPropertyType(input.type)) {
      await ensurePropertyExpressionIndex(this.db, propertyId, input.type);
    }

    return txOutcome.result;
  }

  async deleteProperty(
    workspaceId: string,
    collectionId: string,
    propertyId: string,
    actorId: string | null = null,
  ): Promise<DeleteDatabaseResourceResponse> {
    const { response, deletedType } = await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('property_def')
        .select(['id', 'is_primary', 'type', 'config'])
        .where('id', '=', propertyId)
        .where('collection_id', '=', collectionId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Property ${propertyId} not found`);
      }

      if (existing.is_primary) {
        throw new HttpError(400, 'validation_error', 'Cannot delete the primary title property');
      }

      if (existing.type === 'relation') {
        await cleanupRelationProperty(trx, workspaceId, existing);
      }

      // Strip the deleted property_id key from existing row JSONB payloads
      await sql`
        UPDATE block
        SET properties = properties - ${propertyId}
        WHERE workspace_id = ${workspaceId}::uuid
          AND parent_id = ${collection.block_id}::uuid
          AND type = 'row'
          AND properties ? ${propertyId}
      `.execute(trx);

      await trx
        .deleteFrom('property_def')
        .where('id', '=', propertyId)
        .where('workspace_id', '=', workspaceId)
        .execute();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.property.deleted',
        { collection_id: collectionId, property_id: propertyId },
        actorId,
      );

      return {
        response: { deleted: true as const, id: propertyId },
        deletedType: existing.type,
      };
    });

    if (isIndexedPropertyType(deletedType)) {
      await dropPropertyExpressionIndex(this.db, propertyId);
    }

    return response;
  }

  // -------------------------------------------------------------------------
  // Row CRUD (Every Row is a Real `block` + `yjs_doc` Body)
  // -------------------------------------------------------------------------

  async createRow(
    collectionId: string,
    input: CreateDatabaseRowRequest,
    automationContext?: AutomationEventContext,
    acl?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<DatabaseRow> {
    const inputActorId = input.actor_id ?? null;
    const shouldEnforceAcl = Boolean(
      this.permissionsService && (acl ? acl.enforceAcl : inputActorId !== null),
    );
    const effectiveActorId = acl ? acl.actorId : inputActorId;
    // Resolve actor ACL SQL BEFORE opening the write transaction to avoid nested pool connections under concurrency
    const readableSubquery =
      this.permissionsService && shouldEnforceAcl
        ? (await this.permissionsService.getReadableBlocksSql(input.workspace_id, effectiveActorId))
            .subquery
        : undefined;

    const { serialized, propertyDefs } = await this.db.transaction().execute(async (trx) => {
      const { collection, block: containerBlock } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );

      const propertyDefs = await trx
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const primaryTitleProp = propertyDefs.find((p) => p.is_primary);
      if (!primaryTitleProp) {
        throw new HttpError(
          500,
          'internal_error',
          'Collection is missing its primary title property',
        );
      }

      const byId = new Map(propertyDefs.map((p) => [p.id, p]));
      const byName = new Map(propertyDefs.map((p) => [p.name.toLowerCase(), p]));

      // Resolve template: explicit template_id -> view default -> collection default
      let resolvedTemplateId: string | null = null;
      if (input.template_id) {
        resolvedTemplateId = input.template_id;
      } else if (!input.skip_default_template) {
        if (input.view_id) {
          const viewRow = await trx
            .selectFrom('collection_view')
            .select(['default_template_id'])
            .where('id', '=', input.view_id)
            .where('workspace_id', '=', input.workspace_id)
            .where('collection_id', '=', collectionId)
            .executeTakeFirst();
          resolvedTemplateId =
            viewRow?.default_template_id ?? collection.default_template_id ?? null;
        } else {
          resolvedTemplateId = collection.default_template_id ?? null;
        }
      }

      let templateRow: CollectionTemplateRow | undefined;
      let templateBlockIconCover: Record<string, unknown> = {};
      let templateYjsSnapshot: Buffer | null = null;
      if (resolvedTemplateId) {
        templateRow = await trx
          .selectFrom('collection_template')
          .selectAll()
          .where('id', '=', resolvedTemplateId)
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .executeTakeFirst();
        if (templateRow) {
          const tmplBlock = await trx
            .selectFrom('block')
            .select(['icon_cover'])
            .where('id', '=', templateRow.block_id)
            .where('workspace_id', '=', input.workspace_id)
            .executeTakeFirst();
          if (tmplBlock?.icon_cover && typeof tmplBlock.icon_cover === 'object') {
            templateBlockIconCover = tmplBlock.icon_cover as Record<string, unknown>;
          }
          const tmplYjs = await trx
            .selectFrom('yjs_doc')
            .select(['snapshot'])
            .where('block_id', '=', templateRow.block_id)
            .where('workspace_id', '=', input.workspace_id)
            .executeTakeFirst();
          if (tmplYjs?.snapshot) {
            templateYjsSnapshot = Buffer.from(tmplYjs.snapshot);
          }
        }
      }

      const mergedRawProperties: Record<string, unknown> = {
        ...(templateRow?.default_properties && typeof templateRow.default_properties === 'object'
          ? (templateRow.default_properties as Record<string, unknown>)
          : {}),
        ...(input.properties ?? {}),
      };

      const resolvedProperties: Record<string, unknown> = {};
      const relationWrites: Array<{ propertyId: string; targetIds: string[] }> = [];

      for (const [key, rawVal] of Object.entries(mergedRawProperties)) {
        const def = byId.get(key) ?? byName.get(key.toLowerCase());
        if (!def) {
          throw new HttpError(400, 'validation_error', `Unknown property "${key}" on collection`);
        }
        const result = validateAndCoercePropertyValue(
          {
            id: def.id,
            name: def.name,
            type: def.type as PropertyType,
            config: (def.config ?? {}) as Record<string, unknown>,
          },
          rawVal,
        );
        if (!result.ok) {
          throw new HttpError(400, 'validation_error', result.error);
        }
        resolvedProperties[def.id] = result.value;
        if (def.type === 'relation' && Array.isArray(result.value)) {
          relationWrites.push({ propertyId: def.id, targetIds: result.value as string[] });
        }
      }

      // Sync row title with primary title property
      const titleFromProp =
        typeof resolvedProperties[primaryTitleProp.id] === 'string'
          ? (resolvedProperties[primaryTitleProp.id] as string)
          : undefined;
      const finalTitle = input.title ?? titleFromProp ?? '';
      resolvedProperties[primaryTitleProp.id] = finalTitle;

      const siblingRows = await trx
        .selectFrom('block')
        .select(['id', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('parent_id', '=', collection.block_id)
        .where('type', '=', 'row')
        .where('deleted_at', 'is', null)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const sortKey = computeOrderSortKey(siblingRows, input.before_row_id, input.after_row_id);

      // Atomically allocate Unique ID values right before insert so the sequence row lock
      // is held for as short a window as possible under high concurrency (BUG-006).
      for (const def of propertyDefs) {
        if (def.type === 'unique_id') {
          const cfg = UniqueIdPropertyConfigSchema.parse(def.config ?? {});
          const allocatedNumber = await allocateUniqueIdNumber(
            trx,
            input.workspace_id,
            collectionId,
            def.id,
          );
          resolvedProperties[def.id] = {
            prefix: cfg.prefix,
            number: allocatedNumber,
          };
        }
      }
      const rowId = input.id ?? createUuidV7();
      const actorId = input.actor_id ?? null;

      const finalIconCover =
        input.icon_cover && Object.keys(input.icon_cover).length > 0
          ? input.icon_cover
          : templateBlockIconCover;

      const insertedBlock = await trx
        .insertInto('block')
        .values({
          id: rowId,
          workspace_id: input.workspace_id,
          teamspace_id: containerBlock.teamspace_id,
          parent_id: collection.block_id,
          type: 'row',
          title: finalTitle,
          icon_cover: JSON.stringify(finalIconCover),
          page_settings: JSON.stringify(input.page_settings ?? {}),
          properties: JSON.stringify(resolvedProperties),
          sort_key: sortKey,
          created_by: actorId,
          updated_by: actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      // Every database row is a full Yesson page backed by its own Yjs CRDT doc
      let snapshot: Buffer;
      if (templateYjsSnapshot && templateYjsSnapshot.byteLength > 0) {
        snapshot = templateYjsSnapshot;
      } else {
        const emptyDoc = new Y.Doc();
        snapshot = Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
        emptyDoc.destroy();
      }
      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: rowId,
          workspace_id: input.workspace_id,
          snapshot,
          state_vector_version: 0,
        })
        .execute();

      // Sync normalized relation_edge rows, link edges, and 2-way reverse properties
      for (const rel of relationWrites) {
        const relPropDef = byId.get(rel.propertyId);
        if (relPropDef) {
          await syncRowRelations(trx, {
            workspaceId: input.workspace_id,
            sourceRowId: rowId,
            propDef: relPropDef,
            nextTargetIds: rel.targetIds,
          });
        }
      }

      const rollupsByRow = await evaluateRollupsForRows(
        trx,
        input.workspace_id,
        [rowId],
        propertyDefs,
        readableSubquery,
      );
      const formulasByRow = await evaluateFormulasForRows(
        trx,
        input.workspace_id,
        [insertedBlock],
        propertyDefs,
        rollupsByRow,
        {
          ...(readableSubquery ? { readableBlocksSubquery: readableSubquery } : {}),
        },
      );

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.row.created',
        {
          collection_id: collectionId,
          row_id: rowId,
          next_title: insertedBlock.title,
          next_properties: (insertedBlock.properties ?? {}) as Record<string, unknown>,
          automation_chain_depth: automationContext?.chainDepth ?? 0,
          automation_visited: automationContext?.visitedPairs ?? [],
        },
        actorId,
      );

      return {
        serialized: serializeDatabaseRow(
          insertedBlock,
          collectionId,
          propertyDefs,
          rollupsByRow.get(rowId),
          formulasByRow.get(rowId),
        ),
        propertyDefs,
      };
    });

    if (this.permissionsService && shouldEnforceAcl) {
      const [sanitized] = await this.stripRelationTargetsForActor(
        input.workspace_id,
        effectiveActorId,
        [serialized],
        propertyDefs,
      );
      return sanitized!;
    }
    return serialized;
  }

  async getRow(
    workspaceId: string,
    collectionId: string,
    rowId: string,
    acl?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<DatabaseRow> {
    const { collection } = await this.getCollectionWithBlock(this.db, workspaceId, collectionId);

    const [rowBlock, propertyDefs] = await Promise.all([
      this.db
        .selectFrom('block')
        .selectAll()
        .where('id', '=', rowId)
        .where('workspace_id', '=', workspaceId)
        .where('parent_id', '=', collection.block_id)
        .where('type', '=', 'row')
        .where('deleted_at', 'is', null)
        .executeTakeFirst(),
      this.db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute(),
    ]);

    if (!rowBlock) {
      throw new HttpError(404, 'not_found', `Row ${rowId} not found in collection ${collectionId}`);
    }

    const readableSubquery =
      this.permissionsService && acl?.enforceAcl
        ? (await this.permissionsService.getReadableBlocksSql(workspaceId, acl.actorId)).subquery
        : undefined;

    const rollupsByRow = await evaluateRollupsForRows(
      this.db,
      workspaceId,
      [rowBlock.id],
      propertyDefs,
      readableSubquery,
    );
    const formulasByRow = await evaluateFormulasForRows(
      this.db,
      workspaceId,
      [rowBlock],
      propertyDefs,
      rollupsByRow,
      {
        ...(readableSubquery ? { readableBlocksSubquery: readableSubquery } : {}),
      },
    );

    const serialized = serializeDatabaseRow(
      rowBlock,
      collectionId,
      propertyDefs,
      rollupsByRow.get(rowBlock.id),
      formulasByRow.get(rowBlock.id),
    );

    if (this.permissionsService && acl?.enforceAcl) {
      const [sanitized] = await this.stripRelationTargetsForActor(
        workspaceId,
        acl.actorId,
        [serialized],
        propertyDefs,
      );
      return sanitized!;
    }
    return serialized;
  }

  async listRows(
    workspaceId: string,
    collectionId: string,
    options: { limit?: number; actorId?: string | null; enforceAcl?: boolean } = {},
  ): Promise<{ results: DatabaseRow[]; total: number }> {
    const { collection } = await this.getCollectionWithBlock(this.db, workspaceId, collectionId);
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 1000);

    const readableSubquery =
      this.permissionsService && options.enforceAcl
        ? (await this.permissionsService.getReadableBlocksSql(workspaceId, options.actorId ?? null))
            .subquery
        : undefined;

    let rowsQuery = this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('parent_id', '=', collection.block_id)
      .where('type', '=', 'row')
      .where('deleted_at', 'is', null);

    let countQuery = this.db
      .selectFrom('block')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('workspace_id', '=', workspaceId)
      .where('parent_id', '=', collection.block_id)
      .where('type', '=', 'row')
      .where('deleted_at', 'is', null);

    if (readableSubquery) {
      rowsQuery = rowsQuery.where(sql<boolean>`block.id IN ${readableSubquery}`);
      countQuery = countQuery.where(sql<boolean>`block.id IN ${readableSubquery}`);
    }

    const [rows, countRow, propertyDefs] = await Promise.all([
      rowsQuery
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .limit(limit)
        .execute(),
      countQuery.executeTakeFirstOrThrow(),
      this.db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute(),
    ]);

    const rollupsByRow = await evaluateRollupsForRows(
      this.db,
      workspaceId,
      rows.map((r) => r.id),
      propertyDefs,
      readableSubquery,
    );
    const formulasByRow = await evaluateFormulasForRows(
      this.db,
      workspaceId,
      rows,
      propertyDefs,
      rollupsByRow,
      {
        ...(readableSubquery ? { readableBlocksSubquery: readableSubquery } : {}),
      },
    );

    let serializedRows = rows.map((r) =>
      serializeDatabaseRow(
        r,
        collectionId,
        propertyDefs,
        rollupsByRow.get(r.id),
        formulasByRow.get(r.id),
      ),
    );

    if (this.permissionsService && options.enforceAcl) {
      serializedRows = await this.stripRelationTargetsForActor(
        workspaceId,
        options.actorId ?? null,
        serializedRows,
        propertyDefs,
      );
    }

    return {
      results: serializedRows,
      total: Number(countRow.total),
    };
  }

  async updateRow(
    collectionId: string,
    rowId: string,
    input: UpdateDatabaseRowRequest,
    automationContext?: AutomationEventContext,
    acl?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<DatabaseRow> {
    const inputActorId = input.actor_id ?? null;
    const shouldEnforceAcl = Boolean(
      this.permissionsService && (acl ? acl.enforceAcl : inputActorId !== null),
    );
    const effectiveActorId = acl ? acl.actorId : inputActorId;
    // Resolve actor ACL SQL BEFORE opening the write transaction to avoid nested pool connections under concurrency
    const readableSubquery =
      this.permissionsService && shouldEnforceAcl
        ? (await this.permissionsService.getReadableBlocksSql(input.workspace_id, effectiveActorId))
            .subquery
        : undefined;

    const { serialized, propertyDefs } = await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );

      const existingRow = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', rowId)
        .where('workspace_id', '=', input.workspace_id)
        .where('parent_id', '=', collection.block_id)
        .where('type', '=', 'row')
        .where('deleted_at', 'is', null)
        .executeTakeFirst();

      if (!existingRow) {
        throw new HttpError(
          404,
          'not_found',
          `Row ${rowId} not found in collection ${collectionId}`,
        );
      }

      if (existingRow.is_locked && input.is_locked !== false) {
        throw new HttpError(423, 'locked', 'Row page is locked');
      }

      const propertyDefs = await trx
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const primaryTitleProp = propertyDefs.find((p) => p.is_primary);
      const byId = new Map(propertyDefs.map((p) => [p.id, p]));
      const byName = new Map(propertyDefs.map((p) => [p.name.toLowerCase(), p]));

      const mergedProps: Record<string, unknown> = { ...(existingRow.properties ?? {}) };
      const relationUpdates: Array<{ propertyId: string; targetIds: string[] }> = [];

      if (input.properties) {
        for (const [key, rawVal] of Object.entries(input.properties)) {
          const def = byId.get(key) ?? byName.get(key.toLowerCase());
          if (!def) {
            throw new HttpError(400, 'validation_error', `Unknown property "${key}" on collection`);
          }
          const result = validateAndCoercePropertyValue(
            {
              id: def.id,
              name: def.name,
              type: def.type as PropertyType,
              config: (def.config ?? {}) as Record<string, unknown>,
            },
            rawVal,
          );
          if (!result.ok) {
            throw new HttpError(400, 'validation_error', result.error);
          }
          mergedProps[def.id] = result.value;
          if (def.type === 'relation' && Array.isArray(result.value)) {
            relationUpdates.push({ propertyId: def.id, targetIds: result.value as string[] });
          }
        }
      }

      let finalTitle = existingRow.title;
      if (input.title !== undefined) {
        finalTitle = input.title;
      } else if (
        primaryTitleProp &&
        input.properties &&
        typeof mergedProps[primaryTitleProp.id] === 'string'
      ) {
        finalTitle = mergedProps[primaryTitleProp.id] as string;
      }
      if (primaryTitleProp) {
        mergedProps[primaryTitleProp.id] = finalTitle;
      }

      const actorId = input.actor_id ?? null;
      const updatedBlock = await trx
        .updateTable('block')
        .set({
          title: finalTitle,
          properties: JSON.stringify(mergedProps),
          ...(input.icon_cover !== undefined
            ? { icon_cover: JSON.stringify(input.icon_cover) }
            : {}),
          ...(input.page_settings !== undefined
            ? { page_settings: JSON.stringify(input.page_settings) }
            : {}),
          ...(input.is_locked !== undefined ? { is_locked: input.is_locked } : {}),
          updated_by: actorId,
          updated_at: new Date(),
        })
        .where('id', '=', rowId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      for (const rel of relationUpdates) {
        const relPropDef = byId.get(rel.propertyId);
        if (relPropDef) {
          await syncRowRelations(trx, {
            workspaceId: input.workspace_id,
            sourceRowId: rowId,
            propDef: relPropDef,
            nextTargetIds: rel.targetIds,
          });
        }
      }

      // P-M06-02: Auto-shift downstream Blocking -> Blocked by rows when dependency date changes
      const parsedDeps = collection.dependencies_config
        ? DependenciesConfigSchema.safeParse(collection.dependencies_config)
        : null;
      if (
        parsedDeps?.success &&
        parsedDeps.data.enabled &&
        parsedDeps.data.date_property_id &&
        input.properties
      ) {
        const depDatePropId = parsedDeps.data.date_property_id;
        const depDatePropDef = byId.get(depDatePropId);
        const dateWasUpdated =
          depDatePropId in input.properties ||
          (depDatePropDef &&
            Object.keys(input.properties).some(
              (k) => k.toLowerCase() === depDatePropDef.name.toLowerCase(),
            ));
        if (dateWasUpdated) {
          const prevDateVal = ((existingRow.properties ?? {}) as Record<string, unknown>)[
            depDatePropId
          ];
          const nextDateVal = mergedProps[depDatePropId];
          await applyDependencyAutoShifts(trx, {
            workspaceId: input.workspace_id,
            collectionBlockId: collection.block_id,
            dependenciesConfig: parsedDeps.data,
            changedRowId: rowId,
            previousDateValue: prevDateVal,
            nextDateValue: nextDateVal,
            actorId: effectiveActorId,
            ...(this.permissionsService ? { permissionsService: this.permissionsService } : {}),
            enforceAcl: shouldEnforceAcl,
          });
        }
      }

      const rollupsByRow = await evaluateRollupsForRows(
        trx,
        input.workspace_id,
        [rowId],
        propertyDefs,
        readableSubquery,
      );
      const formulasByRow = await evaluateFormulasForRows(
        trx,
        input.workspace_id,
        [updatedBlock],
        propertyDefs,
        rollupsByRow,
        {
          ...(readableSubquery ? { readableBlocksSubquery: readableSubquery } : {}),
        },
      );

      const prevProps = (existingRow.properties ?? {}) as Record<string, unknown>;
      const nextProps = (updatedBlock.properties ?? {}) as Record<string, unknown>;
      const changedPropertyIds: string[] = [];
      for (const def of propertyDefs) {
        if (def.is_primary) {
          if (existingRow.title !== updatedBlock.title) {
            changedPropertyIds.push(def.id);
          }
          continue;
        }
        const beforeVal = prevProps[def.id];
        const afterVal = nextProps[def.id];
        if (JSON.stringify(beforeVal ?? null) !== JSON.stringify(afterVal ?? null)) {
          changedPropertyIds.push(def.id);
        }
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.row.updated',
        {
          collection_id: collectionId,
          row_id: rowId,
          changed_property_ids: changedPropertyIds,
          previous_title: existingRow.title,
          next_title: updatedBlock.title,
          previous_properties: prevProps,
          next_properties: nextProps,
          automation_chain_depth: automationContext?.chainDepth ?? 0,
          automation_visited: automationContext?.visitedPairs ?? [],
        },
        actorId,
      );

      return {
        serialized: serializeDatabaseRow(
          updatedBlock,
          collectionId,
          propertyDefs,
          rollupsByRow.get(rowId),
          formulasByRow.get(rowId),
        ),
        propertyDefs,
      };
    });

    if (this.permissionsService && shouldEnforceAcl) {
      const [sanitized] = await this.stripRelationTargetsForActor(
        input.workspace_id,
        effectiveActorId,
        [serialized],
        propertyDefs,
      );
      return sanitized!;
    }
    return serialized;
  }

  async deleteRow(
    workspaceId: string,
    collectionId: string,
    rowId: string,
    actorId: string | null = null,
  ): Promise<DeleteDatabaseResourceResponse> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);

      const existingRow = await trx
        .selectFrom('block')
        .select(['id', 'is_locked'])
        .where('id', '=', rowId)
        .where('workspace_id', '=', workspaceId)
        .where('parent_id', '=', collection.block_id)
        .where('type', '=', 'row')
        .where('deleted_at', 'is', null)
        .executeTakeFirst();

      if (!existingRow) {
        throw new HttpError(
          404,
          'not_found',
          `Row ${rowId} not found in collection ${collectionId}`,
        );
      }
      if (existingRow.is_locked) {
        throw new HttpError(423, 'locked', 'Row page is locked');
      }

      const now = new Date();
      await trx
        .updateTable('block')
        .set({ deleted_at: now, updated_at: now, updated_by: actorId })
        .where('id', '=', rowId)
        .where('workspace_id', '=', workspaceId)
        .execute();

      await cleanupDeletedRowRelations(trx, workspaceId, rowId);

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.row.deleted',
        { collection_id: collectionId, row_id: rowId },
        actorId,
      );

      return { deleted: true, id: rowId };
    });
  }

  // -------------------------------------------------------------------------
  // Collection View CRUD
  // -------------------------------------------------------------------------

  async createView(
    collectionId: string,
    input: CreateCollectionViewRequest,
  ): Promise<CollectionView> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existingViews = await trx
        .selectFrom('collection_view')
        .select(['id', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const sortKey = computeOrderSortKey(existingViews, input.before_view_id, input.after_view_id);

      const { settings: validatedSettings, dashboardConfig } = normalizeAndValidateViewSettings(
        input.type,
        input.view_settings,
      );

      if (dashboardConfig) {
        const linkedCollectionIds = [
          ...new Set(
            dashboardConfig.widgets
              .filter((w) => w.kind === 'linked_view' && w.linked_view.source_collection_id)
              .map((w) => (w.kind === 'linked_view' ? w.linked_view.source_collection_id : null))
              .filter((id): id is string => Boolean(id) && id !== collectionId),
          ),
        ];
        for (const targetColId of linkedCollectionIds) {
          await this.getCollectionWithBlock(trx, input.workspace_id, targetColId);
        }
      }

      const inserted = await trx
        .insertInto('collection_view')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: input.name,
          type: input.type,
          sort_key: sortKey,
          filter: JSON.stringify(input.filter ?? {}),
          sorts: JSON.stringify(input.sorts ?? []),
          group_by: input.group_by !== null ? JSON.stringify(input.group_by) : null,
          sub_group_by: input.sub_group_by !== null ? JSON.stringify(input.sub_group_by) : null,
          properties_config: JSON.stringify(input.properties_config ?? []),
          view_settings: JSON.stringify(validatedSettings),
          default_template_id: input.default_template_id ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.view.created',
        { collection_id: collectionId, view_id: inserted.id, type: input.type },
        input.actor_id ?? null,
      );

      return serializeCollectionView(inserted);
    });
  }

  async updateView(
    collectionId: string,
    viewId: string,
    input: UpdateCollectionViewRequest,
  ): Promise<CollectionView> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('collection_view')
        .selectAll()
        .where('id', '=', viewId)
        .where('collection_id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `View ${viewId} not found`);
      }

      let nextSortKey: string | undefined;
      if (input.before_view_id !== undefined || input.after_view_id !== undefined) {
        const siblings = await trx
          .selectFrom('collection_view')
          .select(['id', 'sort_key'])
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .where('id', '!=', viewId)
          .orderBy(sql`sort_key COLLATE "C"`, 'asc')
          .orderBy('id', 'asc')
          .execute();
        nextSortKey = computeOrderSortKey(siblings, input.before_view_id, input.after_view_id);
      }

      const effectiveType = (input.type ?? existing.type) as CollectionViewType;
      let validatedViewSettings: Record<string, unknown> | undefined;
      if (
        input.view_settings !== undefined ||
        (input.type !== undefined && (effectiveType === 'dashboard' || effectiveType === 'custom'))
      ) {
        const rawNextSettings =
          input.view_settings ?? ((existing.view_settings ?? {}) as Record<string, unknown>);
        const validated = normalizeAndValidateViewSettings(effectiveType, rawNextSettings);
        validatedViewSettings = validated.settings;

        if (validated.dashboardConfig) {
          const linkedCollectionIds = [
            ...new Set(
              validated.dashboardConfig.widgets
                .filter((w) => w.kind === 'linked_view' && w.linked_view.source_collection_id)
                .map((w) => (w.kind === 'linked_view' ? w.linked_view.source_collection_id : null))
                .filter((id): id is string => Boolean(id) && id !== collectionId),
            ),
          ];
          for (const targetColId of linkedCollectionIds) {
            await this.getCollectionWithBlock(trx, input.workspace_id, targetColId);
          }
        }
      }

      const updated = await trx
        .updateTable('collection_view')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.filter !== undefined ? { filter: JSON.stringify(input.filter) } : {}),
          ...(input.sorts !== undefined ? { sorts: JSON.stringify(input.sorts) } : {}),
          ...(input.group_by !== undefined
            ? { group_by: input.group_by !== null ? JSON.stringify(input.group_by) : null }
            : {}),
          ...(input.sub_group_by !== undefined
            ? {
                sub_group_by:
                  input.sub_group_by !== null ? JSON.stringify(input.sub_group_by) : null,
              }
            : {}),
          ...(input.properties_config !== undefined
            ? { properties_config: JSON.stringify(input.properties_config) }
            : {}),
          ...(validatedViewSettings !== undefined
            ? { view_settings: JSON.stringify(validatedViewSettings) }
            : {}),
          ...(input.default_template_id !== undefined
            ? { default_template_id: input.default_template_id }
            : {}),
          ...(nextSortKey !== undefined ? { sort_key: nextSortKey } : {}),
          updated_at: new Date(),
        })
        .where('id', '=', viewId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.view.updated',
        { collection_id: collectionId, view_id: viewId },
        input.actor_id ?? null,
      );

      return serializeCollectionView(updated);
    });
  }

  async deleteView(
    workspaceId: string,
    collectionId: string,
    viewId: string,
    actorId: string | null = null,
  ): Promise<DeleteDatabaseResourceResponse> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const views = await trx
        .selectFrom('collection_view')
        .select(['id'])
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .execute();

      if (!views.some((v) => v.id === viewId)) {
        throw new HttpError(404, 'not_found', `View ${viewId} not found`);
      }

      if (views.length <= 1) {
        throw new HttpError(
          400,
          'validation_error',
          'Cannot delete the last remaining view of a database',
        );
      }

      await trx
        .deleteFrom('collection_view')
        .where('id', '=', viewId)
        .where('workspace_id', '=', workspaceId)
        .execute();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.view.deleted',
        { collection_id: collectionId, view_id: viewId },
        actorId,
      );

      return { deleted: true, id: viewId };
    });
  }

  // -------------------------------------------------------------------------
  // Database Templates CRUD & Row Instantiation (P-M03-05)
  // -------------------------------------------------------------------------

  async listTemplates(workspaceId: string, collectionId: string): Promise<CollectionTemplate[]> {
    await this.getCollectionWithBlock(this.db, workspaceId, collectionId);
    const rows = await this.db
      .selectFrom('collection_template')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .orderBy(sql`sort_key COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();
    return rows.map(serializeCollectionTemplate);
  }

  async createTemplate(
    collectionId: string,
    input: CreateCollectionTemplateRequest,
  ): Promise<CollectionTemplate> {
    return this.db.transaction().execute(async (trx) => {
      const { collection, block: containerBlock } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('collection_template')
        .select(['id', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const sortKey = generateSortKeyBetween(existing.at(-1)?.sort_key ?? null, null);
      const templateId = createUuidV7();
      const blockId = createUuidV7();
      const actorId = input.actor_id ?? null;

      await trx
        .insertInto('block')
        .values({
          id: blockId,
          workspace_id: input.workspace_id,
          teamspace_id: containerBlock.teamspace_id,
          parent_id: collection.block_id,
          type: 'page',
          title: input.name,
          icon_cover: JSON.stringify(input.icon_cover ?? {}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({ is_template: true }),
          sort_key: sortKey,
          created_by: actorId,
          updated_by: actorId,
        })
        .execute();

      const emptyDoc = new Y.Doc();
      const snapshot = Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
      emptyDoc.destroy();
      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: blockId,
          workspace_id: input.workspace_id,
          snapshot,
          state_vector_version: 0,
        })
        .execute();

      if (input.is_default && !input.view_id) {
        await trx
          .updateTable('collection_template')
          .set({ is_default: false, updated_at: new Date() })
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .execute();
      }

      const now = new Date();
      let normalizedRecurrence: TemplateRecurrence | null = null;
      let nextRunAt: Date | null = null;
      if (input.recurrence) {
        const cron = buildCronExpression(input.recurrence);
        nextRunAt = input.recurrence.enabled ? computeNextRunAt(input.recurrence, now) : null;
        normalizedRecurrence = {
          ...input.recurrence,
          cron_expression: cron,
          next_run_at: nextRunAt ? nextRunAt.toISOString() : null,
        };
      }

      const created = await trx
        .insertInto('collection_template')
        .values({
          id: templateId,
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          block_id: blockId,
          name: input.name,
          default_properties: JSON.stringify(input.default_properties ?? {}),
          is_default: Boolean(input.is_default && !input.view_id),
          recurrence: normalizedRecurrence ? JSON.stringify(normalizedRecurrence) : null,
          next_run_at: nextRunAt,
          sort_key: sortKey,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      if (input.is_default) {
        if (input.view_id) {
          await trx
            .updateTable('collection_view')
            .set({ default_template_id: templateId, updated_at: new Date() })
            .where('id', '=', input.view_id)
            .where('workspace_id', '=', input.workspace_id)
            .where('collection_id', '=', collectionId)
            .execute();
        } else {
          await trx
            .updateTable('collection')
            .set({ default_template_id: templateId, updated_at: new Date() })
            .where('id', '=', collectionId)
            .where('workspace_id', '=', input.workspace_id)
            .execute();
        }
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.template.created',
        { collection_id: collectionId, template_id: templateId },
        actorId,
      );

      return serializeCollectionTemplate(created);
    });
  }

  async updateTemplate(
    collectionId: string,
    templateId: string,
    input: UpdateCollectionTemplateRequest,
  ): Promise<CollectionTemplate> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('collection_template')
        .selectAll()
        .where('id', '=', templateId)
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Template ${templateId} not found`);
      }

      if (input.is_default === true) {
        await trx
          .updateTable('collection_template')
          .set({ is_default: false, updated_at: new Date() })
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .execute();
        await trx
          .updateTable('collection')
          .set({ default_template_id: templateId, updated_at: new Date() })
          .where('id', '=', collectionId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      } else if (input.is_default === false && collection.default_template_id === templateId) {
        await trx
          .updateTable('collection')
          .set({ default_template_id: null, updated_at: new Date() })
          .where('id', '=', collectionId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      }

      if (input.name !== undefined || input.icon_cover !== undefined) {
        await trx
          .updateTable('block')
          .set({
            ...(input.name !== undefined ? { title: input.name } : {}),
            ...(input.icon_cover !== undefined
              ? { icon_cover: JSON.stringify(input.icon_cover) }
              : {}),
            updated_at: new Date(),
          })
          .where('id', '=', existing.block_id)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      }

      let recurrencePatch: { recurrence: string | null; next_run_at: Date | null } | undefined;
      if (input.recurrence !== undefined) {
        if (input.recurrence === null) {
          recurrencePatch = { recurrence: null, next_run_at: null };
        } else {
          const now = new Date();
          const cron = buildCronExpression(input.recurrence);
          const nextRun = input.recurrence.enabled ? computeNextRunAt(input.recurrence, now) : null;
          const normalized: TemplateRecurrence = {
            ...input.recurrence,
            cron_expression: cron,
            next_run_at: nextRun ? nextRun.toISOString() : null,
          };
          recurrencePatch = { recurrence: JSON.stringify(normalized), next_run_at: nextRun };
        }
      }

      const updated = await trx
        .updateTable('collection_template')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.default_properties !== undefined
            ? { default_properties: JSON.stringify(input.default_properties) }
            : {}),
          ...(input.is_default !== undefined ? { is_default: input.is_default } : {}),
          ...(recurrencePatch ?? {}),
          updated_at: new Date(),
        })
        .where('id', '=', templateId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.template.updated',
        { collection_id: collectionId, template_id: templateId },
        input.actor_id ?? null,
      );

      return serializeCollectionTemplate(updated);
    });
  }

  async deleteTemplate(
    workspaceId: string,
    collectionId: string,
    templateId: string,
    actorId: string | null = null,
  ): Promise<DeleteDatabaseResourceResponse> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('collection_template')
        .selectAll()
        .where('id', '=', templateId)
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', collectionId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Template ${templateId} not found`);
      }

      await trx
        .updateTable('collection')
        .set({ default_template_id: null, updated_at: new Date() })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', workspaceId)
        .where('default_template_id', '=', templateId)
        .execute();

      await trx
        .updateTable('collection_view')
        .set({ default_template_id: null, updated_at: new Date() })
        .where('collection_id', '=', collectionId)
        .where('workspace_id', '=', workspaceId)
        .where('default_template_id', '=', templateId)
        .execute();

      await trx
        .deleteFrom('collection_template')
        .where('id', '=', templateId)
        .where('workspace_id', '=', workspaceId)
        .execute();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.template.deleted',
        { collection_id: collectionId, template_id: templateId },
        actorId,
      );

      return { deleted: true, id: templateId };
    });
  }

  async applyTemplateToRow(
    collectionId: string,
    rowId: string,
    input: ApplyTemplateToRowRequest,
  ): Promise<DatabaseRow> {
    return this.db.transaction().execute(async (trx) => {
      const template = await trx
        .selectFrom('collection_template')
        .selectAll()
        .where('id', '=', input.template_id)
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .executeTakeFirst();
      if (!template) {
        throw new HttpError(404, 'not_found', `Template ${input.template_id} not found`);
      }

      const tmplYjs = await trx
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', template.block_id)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (tmplYjs?.snapshot) {
        await trx
          .updateTable('yjs_doc')
          .set({
            snapshot: Buffer.from(tmplYjs.snapshot),
            updated_at: new Date(),
          })
          .where('block_id', '=', rowId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      }

      const defaultProps =
        template.default_properties && typeof template.default_properties === 'object'
          ? (template.default_properties as Record<string, unknown>)
          : {};

      const updated = await this.updateRow(collectionId, rowId, {
        workspace_id: input.workspace_id,
        properties: defaultProps,
        actor_id: input.actor_id ?? null,
      });

      return updated;
    });
  }

  // -------------------------------------------------------------------------
  // Dynamic Indexed Query Engine (P-M03-02)
  // -------------------------------------------------------------------------

  async queryCollection(
    collectionId: string,
    input: DatabaseQueryRequest,
    aclOptions?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<DatabaseQueryResponse> {
    const { collection } = await this.getCollectionWithBlock(
      this.db,
      input.workspace_id,
      collectionId,
    );

    const propertyDefs = await this.db
      .selectFrom('property_def')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('collection_id', '=', collectionId)
      .orderBy(sql`sort_key COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();

    const perms = this.permissionsService;
    const acl =
      perms && aclOptions?.enforceAcl
        ? {
            readableBlocksSubquery: (
              await perms.getReadableBlocksSql(input.workspace_id, aclOptions.actorId)
            ).subquery,
            filterReadableTargetIds: (candidateIds: readonly string[]) =>
              perms.getReadableBlockIds(input.workspace_id, aclOptions.actorId, candidateIds),
          }
        : undefined;

    return executeDatabaseQuery(this.db, collection, propertyDefs, input, acl);
  }

  // -------------------------------------------------------------------------
  // CSV Import, Merge & Export (P-M03-06)
  // -------------------------------------------------------------------------

  previewCsvImport(csv: string): CsvImportPreviewResponse {
    return previewCsvImportImpl(csv);
  }

  async importCsv(input: CsvImportRequest): Promise<CsvImportResponse> {
    return importCsvAsCollection(this, input);
  }

  async mergeCsv(collectionId: string, input: CsvMergeRequest): Promise<CsvMergeResponse> {
    return mergeCsvIntoCollection(this, collectionId, input);
  }

  async exportCsv(
    collectionId: string,
    input: CsvExportRequest,
    actorId: string | null = null,
    aclOptions?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<{ filename: string; csv: string; rowCount: number }> {
    const resolvedAcl =
      aclOptions ?? (this.permissionsService ? { actorId, enforceAcl: true } : undefined);
    const result = await exportCollectionToCsv(this, this.db, collectionId, input, resolvedAcl);
    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: input.workspace_id,
        event_type: 'export.csv_completed',
        actor_id: actorId,
        payload: JSON.stringify({
          collection_id: collectionId,
          filename: result.filename,
          row_count: result.rowCount,
          scope: input.scope ?? 'view',
        }),
      })
      .execute();
    return result;
  }

  // -------------------------------------------------------------------------
  // Chart Aggregations & Form Views (P-M06-01)
  // -------------------------------------------------------------------------

  async aggregateChart(
    collectionId: string,
    input: ChartAggregateRequest,
    aclOptions?: { actorId: string | null; enforceAcl: boolean },
  ): Promise<ChartAggregateResponse> {
    return aggregateDatabaseChart(this.db, this, collectionId, input, aclOptions);
  }

  async getFormMetadata(
    identifier: string,
    options: { actorId: string | null },
  ): Promise<PublicFormMetaResponse> {
    return getFormMetadataImpl(this.db, identifier, {
      actorId: options.actorId,
      permissionsService: this.permissionsService,
    });
  }

  async submitFormResponse(
    identifier: string,
    input: FormSubmitRequest,
    options: {
      clientIp: string;
      actorId: string | null;
      rateLimiter: PublicFormRateLimiter;
    },
  ): Promise<{
    response: FormSubmitResponse;
    workspaceId: string;
    collectionId: string;
    rowId: string;
  }> {
    return submitFormResponseImpl(this.db, this, identifier, input, {
      clientIp: options.clientIp,
      actorId: options.actorId,
      permissionsService: this.permissionsService,
      rateLimiter: options.rateLimiter,
    });
  }

  // -------------------------------------------------------------------------
  // Sub-Items, Dependencies, Recurring Templates & Page Layouts (P-M06-02)
  // -------------------------------------------------------------------------

  async enableSubItems(
    collectionId: string,
    input: EnableSubItemsRequest,
  ): Promise<CollectionDetail> {
    await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existingParsed = collection.sub_items_config
        ? SubItemsConfigSchema.safeParse(collection.sub_items_config)
        : null;

      if (!input.enabled) {
        const nextConfig: SubItemsConfig | null = existingParsed?.success
          ? { ...existingParsed.data, enabled: false }
          : null;
        await trx
          .updateTable('collection')
          .set({
            sub_items_config: nextConfig ? JSON.stringify(nextConfig) : null,
            updated_at: new Date(),
          })
          .where('id', '=', collectionId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
        return;
      }

      if (existingParsed?.success) {
        // Verify paired properties still exist
        const existingProps = await trx
          .selectFrom('property_def')
          .select(['id'])
          .where('workspace_id', '=', input.workspace_id)
          .where('collection_id', '=', collectionId)
          .where('id', 'in', [
            existingParsed.data.parent_property_id,
            existingParsed.data.sub_item_property_id,
          ])
          .execute();

        if (existingProps.length === 2) {
          const nextConfig: SubItemsConfig = { ...existingParsed.data, enabled: true };
          await trx
            .updateTable('collection')
            .set({
              sub_items_config: JSON.stringify(nextConfig),
              updated_at: new Date(),
            })
            .where('id', '=', collectionId)
            .where('workspace_id', '=', input.workspace_id)
            .execute();
          return;
        }
      }

      // Create paired Parent item (limit: 1) <-> Sub-item (limit: null) self-relation
      const existingProps = await trx
        .selectFrom('property_def')
        .select(['id', 'name', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const existingNames = new Set(existingProps.map((p) => p.name.toLowerCase()));
      let parentName = input.parent_property_name.trim() || 'Parent item';
      if (existingNames.has(parentName.toLowerCase())) {
        let i = 2;
        while (existingNames.has(`${parentName} (${i})`.toLowerCase())) i += 1;
        parentName = `${parentName} (${i})`;
      }

      const parentPropId = createUuidV7();
      const parentSortKey = generateSortKeyBetween(existingProps.at(-1)?.sort_key ?? null, null);
      const initialConfig = {
        target_collection_id: collectionId,
        relation_type: 'dual_property' as const,
        synced_property_id: null,
        synced_property_name: input.sub_item_property_name.trim() || 'Sub-item',
        limit: 1 as const,
      };

      await trx
        .insertInto('property_def')
        .values({
          id: parentPropId,
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: parentName,
          type: 'relation',
          config: JSON.stringify(initialConfig),
          sort_key: parentSortKey,
          is_primary: false,
          is_visible: true,
        })
        .execute();

      const { reverseProp } = await createPairedReverseProperty(trx, {
        workspaceId: input.workspace_id,
        sourceCollection: collection,
        sourcePropId: parentPropId,
        sourcePropName: parentName,
        config: initialConfig,
      });

      const config: SubItemsConfig = {
        enabled: true,
        parent_property_id: parentPropId,
        sub_item_property_id: reverseProp.id,
      };

      await trx
        .updateTable('collection')
        .set({
          sub_items_config: JSON.stringify(config),
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .execute();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.sub_items.updated',
        { collection_id: collectionId, config },
        input.actor_id ?? null,
      );
    });

    return this.getCollection(input.workspace_id, collectionId);
  }

  async enableDependencies(
    collectionId: string,
    input: EnableDependenciesRequest,
  ): Promise<CollectionDetail> {
    await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existingParsed = collection.dependencies_config
        ? DependenciesConfigSchema.safeParse(collection.dependencies_config)
        : null;

      if (!input.enabled) {
        const nextConfig: DependenciesConfig | null = existingParsed?.success
          ? { ...existingParsed.data, enabled: false }
          : null;
        await trx
          .updateTable('collection')
          .set({
            dependencies_config: nextConfig ? JSON.stringify(nextConfig) : null,
            updated_at: new Date(),
          })
          .where('id', '=', collectionId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
        return;
      }

      const allProps = await trx
        .selectFrom('property_def')
        .select(['id', 'name', 'type', 'sort_key'])
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .orderBy(sql`sort_key COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .execute();

      const resolvedDatePropId =
        input.date_property_id !== undefined
          ? input.date_property_id
          : (allProps.find((p) => p.type === 'date')?.id ?? null);

      if (existingParsed?.success) {
        const hasBoth =
          allProps.some((p) => p.id === existingParsed.data.blocking_property_id) &&
          allProps.some((p) => p.id === existingParsed.data.blocked_by_property_id);
        if (hasBoth) {
          const nextConfig: DependenciesConfig = {
            ...existingParsed.data,
            enabled: true,
            date_property_id: resolvedDatePropId ?? existingParsed.data.date_property_id,
            shift_mode: input.shift_mode ?? existingParsed.data.shift_mode,
          };
          await trx
            .updateTable('collection')
            .set({
              dependencies_config: JSON.stringify(nextConfig),
              updated_at: new Date(),
            })
            .where('id', '=', collectionId)
            .where('workspace_id', '=', input.workspace_id)
            .execute();
          return;
        }
      }

      // Create paired Blocking <-> Blocked by dual self-relation
      const existingNames = new Set(allProps.map((p) => p.name.toLowerCase()));
      let blockingName = input.blocking_property_name.trim() || 'Blocking';
      if (existingNames.has(blockingName.toLowerCase())) {
        let i = 2;
        while (existingNames.has(`${blockingName} (${i})`.toLowerCase())) i += 1;
        blockingName = `${blockingName} (${i})`;
      }

      const blockingPropId = createUuidV7();
      const blockingSortKey = generateSortKeyBetween(allProps.at(-1)?.sort_key ?? null, null);
      const initialConfig = {
        target_collection_id: collectionId,
        relation_type: 'dual_property' as const,
        synced_property_id: null,
        synced_property_name: input.blocked_by_property_name.trim() || 'Blocked by',
        limit: null,
      };

      await trx
        .insertInto('property_def')
        .values({
          id: blockingPropId,
          workspace_id: input.workspace_id,
          collection_id: collectionId,
          name: blockingName,
          type: 'relation',
          config: JSON.stringify(initialConfig),
          sort_key: blockingSortKey,
          is_primary: false,
          is_visible: true,
        })
        .execute();

      const { reverseProp } = await createPairedReverseProperty(trx, {
        workspaceId: input.workspace_id,
        sourceCollection: collection,
        sourcePropId: blockingPropId,
        sourcePropName: blockingName,
        config: initialConfig,
      });

      const config: DependenciesConfig = {
        enabled: true,
        blocking_property_id: blockingPropId,
        blocked_by_property_id: reverseProp.id,
        date_property_id: resolvedDatePropId,
        shift_mode: input.shift_mode ?? 'shift_only_when_overlapping',
      };

      await trx
        .updateTable('collection')
        .set({
          dependencies_config: JSON.stringify(config),
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .execute();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.dependencies.updated',
        { collection_id: collectionId, config },
        input.actor_id ?? null,
      );
    });

    return this.getCollection(input.workspace_id, collectionId);
  }

  async updateDependenciesConfig(
    collectionId: string,
    input: UpdateDependenciesConfigRequest,
  ): Promise<CollectionDetail> {
    await this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existingParsed = collection.dependencies_config
        ? DependenciesConfigSchema.safeParse(collection.dependencies_config)
        : null;
      if (!existingParsed?.success) {
        throw new HttpError(
          400,
          'validation_error',
          'Dependencies are not enabled on this collection',
        );
      }

      const nextConfig: DependenciesConfig = {
        ...existingParsed.data,
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.date_property_id !== undefined
          ? { date_property_id: input.date_property_id }
          : {}),
        ...(input.shift_mode !== undefined ? { shift_mode: input.shift_mode } : {}),
      };

      await trx
        .updateTable('collection')
        .set({
          dependencies_config: JSON.stringify(nextConfig),
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .execute();
    });

    return this.getCollection(input.workspace_id, collectionId);
  }

  async updatePageLayout(
    collectionId: string,
    input: UpdatePageLayoutRequest,
  ): Promise<Collection> {
    return this.db.transaction().execute(async (trx) => {
      const { collection, block } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const validatedLayout: PageLayoutConfig = PageLayoutConfigSchema.parse(input.page_layout);

      const updated = await trx
        .updateTable('collection')
        .set({
          page_layout: JSON.stringify(validatedLayout),
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.page_layout.updated',
        { collection_id: collectionId },
        input.actor_id ?? null,
      );

      return serializeCollection(updated, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      });
    });
  }

  async updateTasksConfig(
    collectionId: string,
    input: UpdateTasksConfigRequest,
  ): Promise<Collection> {
    return this.db.transaction().execute(async (trx) => {
      const { collection, block } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const props = await trx
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .execute();
      const byId = new Map(props.map((p) => [p.id, p]));

      const assigneeProp = byId.get(input.assignee_property_id);
      if (!assigneeProp || assigneeProp.type !== 'person') {
        throw new HttpError(
          400,
          'validation_error',
          'Tasks database assignee_property_id must reference a person property',
        );
      }

      const statusProp = byId.get(input.status_property_id);
      if (!statusProp || statusProp.type !== 'status') {
        throw new HttpError(
          400,
          'validation_error',
          'Tasks database status_property_id must reference a status property',
        );
      }

      const dueDatePropId = input.due_date_property_id ?? null;
      if (dueDatePropId) {
        const dueProp = byId.get(dueDatePropId);
        if (!dueProp || dueProp.type !== 'date') {
          throw new HttpError(
            400,
            'validation_error',
            'Tasks database due_date_property_id must reference a date property',
          );
        }
      }

      const config: TasksDatabaseConfig = TasksDatabaseConfigSchema.parse({
        enabled: true,
        assignee_property_id: input.assignee_property_id,
        status_property_id: input.status_property_id,
        due_date_property_id: dueDatePropId,
      });

      const updated = await trx
        .updateTable('collection')
        .set({
          tasks_config: JSON.stringify(config),
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.tasks_config.updated',
        { collection_id: collectionId, enabled: true },
        input.actor_id ?? null,
      );

      return serializeCollection(updated, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      });
    });
  }

  async disableTasksConfig(
    collectionId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<Collection> {
    return this.db.transaction().execute(async (trx) => {
      const { collection, block } = await this.getCollectionWithBlock(
        trx,
        workspaceId,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const updated = await trx
        .updateTable('collection')
        .set({
          tasks_config: null,
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'database.tasks_config.updated',
        { collection_id: collectionId, enabled: false },
        actorId,
      );

      return serializeCollection(updated, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      });
    });
  }

  async updateWikiConfig(
    collectionId: string,
    workspaceId: string,
    config: WikiConfig | null,
  ): Promise<Collection> {
    return this.db.transaction().execute(async (trx) => {
      const { block } = await this.getCollectionWithBlock(trx, workspaceId, collectionId);
      const parsed = config ? WikiConfigSchema.parse(config) : null;
      const updated = await trx
        .updateTable('collection')
        .set({
          wiki_config: parsed ? JSON.stringify(parsed) : null,
          updated_at: new Date(),
        })
        .where('id', '=', collectionId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      return serializeCollection(updated, {
        parent_id: block.parent_id,
        teamspace_id: block.teamspace_id,
      });
    });
  }

  async getMyTasks(
    workspaceId: string,
    options: {
      assigneeId?: string | null;
      includeUnassigned?: boolean;
      statusGroup?: StatusGroupKey | 'active' | 'all';
      readableBlockIds?: ReadonlySet<string> | null;
    } = {},
  ): Promise<MyTasksResponse> {
    const collections = await this.db
      .selectFrom('collection')
      .innerJoin('block', 'block.id', 'collection.block_id')
      .select([
        'collection.id',
        'collection.block_id',
        'collection.title',
        'collection.icon_cover',
        'collection.tasks_config',
      ])
      .where('collection.workspace_id', '=', workspaceId)
      .where('block.deleted_at', 'is', null)
      .where('collection.tasks_config', 'is not', null)
      .execute();

    const activeTaskCollections: Array<{
      id: string;
      block_id: string;
      title: string;
      icon: string | null;
      config: TasksDatabaseConfig;
    }> = [];

    for (const col of collections) {
      if (options.readableBlockIds && !options.readableBlockIds.has(col.block_id)) {
        continue;
      }
      const parsed = TasksDatabaseConfigSchema.safeParse(col.tasks_config);
      if (!parsed.success || !parsed.data.enabled) continue;
      const iconObj = (col.icon_cover ?? {}) as { icon?: { value?: string } };
      activeTaskCollections.push({
        id: col.id,
        block_id: col.block_id,
        title: col.title,
        icon: typeof iconObj.icon?.value === 'string' ? iconObj.icon.value : null,
        config: parsed.data,
      });
    }

    if (activeTaskCollections.length === 0) {
      return {
        object: 'list',
        results: [],
        connected_databases: [],
        total: 0,
      };
    }

    const collectionIds = activeTaskCollections.map((c) => c.id);
    const blockIds = activeTaskCollections.map((c) => c.block_id);
    const MAX_MY_TASKS_SCAN_ROWS = 5_000;

    let rowsQuery = this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('type', '=', 'row')
      .where('parent_id', 'in', blockIds)
      .where('deleted_at', 'is', null);

    if (options.readableBlockIds && options.readableBlockIds.size <= MAX_MY_TASKS_SCAN_ROWS) {
      if (options.readableBlockIds.size === 0) {
        return {
          object: 'list',
          results: [],
          connected_databases: [],
          total: 0,
        };
      }
      rowsQuery = rowsQuery.where('id', 'in', Array.from(options.readableBlockIds));
    }

    const [propDefs, rows] = await Promise.all([
      this.db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', 'in', collectionIds)
        .execute(),
      rowsQuery.orderBy('updated_at', 'desc').limit(MAX_MY_TASKS_SCAN_ROWS).execute(),
    ]);

    const propById = new Map(propDefs.map((p) => [p.id, p]));
    const colByBlockId = new Map(activeTaskCollections.map((c) => [c.block_id, c]));
    const taskCountByCollection = new Map<string, number>();
    const todayIso = new Date().toISOString().slice(0, 10);
    const statusFilter = options.statusGroup ?? 'all';

    const items: MyTaskItem[] = [];

    for (const row of rows) {
      if (options.readableBlockIds && !options.readableBlockIds.has(row.id)) {
        continue;
      }
      const col = row.parent_id ? colByBlockId.get(row.parent_id) : undefined;
      if (!col) continue;

      const props = (row.properties ?? {}) as Record<string, unknown>;
      const rawAssignees = props[col.config.assignee_property_id];
      const assigneeIds: string[] = Array.isArray(rawAssignees)
        ? rawAssignees
            .map((v) => {
              if (typeof v === 'string' && v.length > 0) return v;
              if (
                v &&
                typeof v === 'object' &&
                'id' in v &&
                typeof (v as { id?: unknown }).id === 'string'
              ) {
                return (v as { id: string }).id;
              }
              return null;
            })
            .filter((v): v is string => v !== null && v.length > 0)
        : typeof rawAssignees === 'string' && rawAssignees.length > 0
          ? [rawAssignees]
          : [];

      if (options.assigneeId) {
        const matchesUser = assigneeIds.includes(options.assigneeId);
        const matchesUnassigned = Boolean(options.includeUnassigned) && assigneeIds.length === 0;
        if (!matchesUser && !matchesUnassigned) {
          continue;
        }
      }

      const statusDef = propById.get(col.config.status_property_id);
      const parsedStatusConfig = statusDef
        ? StatusPropertyConfigSchema.safeParse(statusDef.config)
        : null;
      const rawStatus = props[col.config.status_property_id];
      const statusOptionId = typeof rawStatus === 'string' ? rawStatus : null;
      const matchedOpt =
        statusOptionId && parsedStatusConfig?.success
          ? parsedStatusConfig.data.options.find(
              (o) => o.id === statusOptionId || o.name === statusOptionId,
            )
          : undefined;
      const statusGroup: StatusGroupKey | null =
        matchedOpt && parsedStatusConfig?.success
          ? (parsedStatusConfig.data.groups.find((g) => g.option_ids.includes(matchedOpt.id))
              ?.key ?? null)
          : null;

      if (statusFilter === 'active' && statusGroup === 'complete') {
        continue;
      }
      if (statusFilter !== 'all' && statusFilter !== 'active' && statusGroup !== statusFilter) {
        continue;
      }

      let dueDate: string | null = null;
      if (col.config.due_date_property_id) {
        const rawDue = props[col.config.due_date_property_id];
        if (typeof rawDue === 'string' && rawDue.trim()) {
          dueDate = rawDue.trim();
        } else if (rawDue && typeof rawDue === 'object' && 'start' in rawDue) {
          const start = (rawDue as { start?: unknown }).start;
          if (typeof start === 'string' && start.trim()) {
            dueDate = start.trim();
          }
        }
      }

      const isOverdue =
        dueDate !== null && dueDate.slice(0, 10) < todayIso && statusGroup !== 'complete';

      taskCountByCollection.set(col.id, (taskCountByCollection.get(col.id) ?? 0) + 1);

      items.push({
        row_id: row.id,
        collection_id: col.id,
        collection_title: col.title,
        collection_icon: col.icon,
        title: row.title || 'Untitled',
        status_property_id: col.config.status_property_id,
        status_option_id: matchedOpt?.id ?? statusOptionId,
        status_name: matchedOpt?.name ?? null,
        status_group: statusGroup,
        status_color: matchedOpt?.color ?? null,
        due_date_property_id: col.config.due_date_property_id ?? null,
        due_date: dueDate,
        is_overdue: isOverdue,
        assignee_property_id: col.config.assignee_property_id,
        assignee_ids: assigneeIds,
        updated_at: toIso(row.updated_at),
      });
    }

    // Sort: incomplete overdue first -> soonest due date -> undated incomplete -> completed last
    items.sort((a, b) => {
      const aDone = a.status_group === 'complete' ? 1 : 0;
      const bDone = b.status_group === 'complete' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1;
      if (a.due_date && b.due_date) {
        const cmp = a.due_date.localeCompare(b.due_date);
        if (cmp !== 0) return cmp;
      } else if (a.due_date !== b.due_date) {
        return a.due_date ? -1 : 1;
      }
      return b.updated_at.localeCompare(a.updated_at);
    });

    const connectedDatabases: ConnectedTaskDatabase[] = activeTaskCollections.map((c) => ({
      collection_id: c.id,
      block_id: c.block_id,
      title: c.title,
      icon: c.icon,
      assignee_property_id: c.config.assignee_property_id,
      status_property_id: c.config.status_property_id,
      due_date_property_id: c.config.due_date_property_id ?? null,
      task_count: taskCountByCollection.get(c.id) ?? 0,
    }));

    return {
      object: 'list',
      results: items,
      connected_databases: connectedDatabases,
      total: items.length,
    };
  }

  async updateTemplateRecurrence(
    collectionId: string,
    templateId: string,
    input: UpdateTemplateRecurrenceRequest,
    nowOverride?: Date,
  ): Promise<CollectionTemplate> {
    return this.db.transaction().execute(async (trx) => {
      const { collection } = await this.getCollectionWithBlock(
        trx,
        input.workspace_id,
        collectionId,
      );
      if (collection.is_locked) {
        throw new HttpError(423, 'locked', 'Database schema is locked');
      }

      const existing = await trx
        .selectFrom('collection_template')
        .selectAll()
        .where('id', '=', templateId)
        .where('workspace_id', '=', input.workspace_id)
        .where('collection_id', '=', collectionId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Template ${templateId} not found`);
      }

      const now = nowOverride ?? new Date();
      let normalized: TemplateRecurrence | null = null;
      let nextRunAt: Date | null = null;

      if (input.recurrence) {
        const cron = buildCronExpression(input.recurrence);
        nextRunAt = input.recurrence.enabled ? computeNextRunAt(input.recurrence, now) : null;
        normalized = {
          ...input.recurrence,
          cron_expression: cron,
          next_run_at: nextRunAt ? nextRunAt.toISOString() : null,
          last_run_at: input.recurrence.last_run_at ?? null,
        };
      }

      const updated = await trx
        .updateTable('collection_template')
        .set({
          recurrence: normalized ? JSON.stringify(normalized) : null,
          next_run_at: nextRunAt,
          updated_at: now,
        })
        .where('id', '=', templateId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'database.template.recurrence_updated',
        { collection_id: collectionId, template_id: templateId, recurrence: normalized },
        input.actor_id ?? null,
      );

      return serializeCollectionTemplate(updated);
    });
  }

  /**
   * Instantiates a new row from a recurring Database Template at `runAt`, cleanly stamping
   * `@Today` and `@Now` dynamic mentions into the row title, default properties, and Yjs body.
   */
  async instantiateRecurringTemplate(params: {
    workspaceId: string;
    collectionId: string;
    templateId: string;
    runAt: Date;
    timezone: string;
  }): Promise<DatabaseRow> {
    const { workspaceId, collectionId, templateId, runAt, timezone } = params;

    const tmpl = await this.db
      .selectFrom('collection_template')
      .selectAll()
      .where('id', '=', templateId)
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .executeTakeFirst();

    if (!tmpl) {
      throw new HttpError(404, 'not_found', `Template ${templateId} not found`);
    }

    const propDefs = await this.db
      .selectFrom('property_def')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .execute();

    const stampedTitle = stampDynamicMentionsInText(tmpl.name, runAt, timezone);
    const stampedProperties = stampDynamicMentionsInProperties(
      (tmpl.default_properties ?? {}) as Record<string, unknown>,
      propDefs,
      runAt,
      timezone,
    );

    const createdRow = await this.createRow(collectionId, {
      workspace_id: workspaceId,
      title: stampedTitle,
      icon_cover: {},
      page_settings: {},
      properties: stampedProperties,
      template_id: templateId,
      skip_default_template: false,
    });

    // Stamp @Today / @Now inside the cloned Yjs body document cleanly
    const yjsRow = await this.db
      .selectFrom('yjs_doc')
      .select(['snapshot'])
      .where('block_id', '=', createdRow.id)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (yjsRow && yjsRow.snapshot.length > 0) {
      const stampedSnapshot = stampDynamicMentionsInYjsSnapshot(yjsRow.snapshot, runAt, timezone);
      await this.db
        .updateTable('yjs_doc')
        .set({
          snapshot: stampedSnapshot,
          updated_at: runAt,
        })
        .where('block_id', '=', createdRow.id)
        .where('workspace_id', '=', workspaceId)
        .execute();
    }

    return createdRow;
  }
}
