import {
  type RelationPropertyConfig,
  RelationPropertyConfigSchema,
  createUuidV7,
  generateSortKeyBetween,
} from '@yesson/contracts';
import { type Transaction, sql } from 'kysely';
import type { BlockRow, CollectionRow, Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';

export async function validateRelationTargetCollection(
  trx: Transaction<Database>,
  workspaceId: string,
  targetCollectionId: string,
): Promise<{ collection: CollectionRow; block: BlockRow }> {
  const collection = await trx
    .selectFrom('collection')
    .selectAll()
    .where('id', '=', targetCollectionId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();

  if (!collection) {
    throw new HttpError(
      400,
      'validation_error',
      `Relation target collection ${targetCollectionId} not found in workspace`,
    );
  }

  const block = await trx
    .selectFrom('block')
    .selectAll()
    .where('id', '=', collection.block_id)
    .where('workspace_id', '=', workspaceId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();

  if (!block) {
    throw new HttpError(
      400,
      'validation_error',
      `Relation target collection ${targetCollectionId} is deleted or unavailable`,
    );
  }

  return { collection, block };
}

function chooseUniquePropertyName(existingNames: Set<string>, baseName: string): string {
  const trimmed = baseName.trim() || 'Related';
  if (!existingNames.has(trimmed.toLowerCase())) {
    return trimmed;
  }
  for (let i = 2; i < 10_000; i += 1) {
    const candidate = `${trimmed} (${i})`;
    if (!existingNames.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${trimmed} (${createUuidV7().slice(-6)})`;
}

/**
 * Creates the paired reverse `property_def` on `target_collection_id` for a synced
 * two-way (`dual_property`) relation, supporting both cross-collection and self-relations.
 */
export async function createPairedReverseProperty(
  trx: Transaction<Database>,
  params: {
    workspaceId: string;
    sourceCollection: CollectionRow;
    sourcePropId: string;
    sourcePropName: string;
    config: RelationPropertyConfig;
  },
): Promise<{ reverseProp: PropertyDefRow; updatedSourceConfig: RelationPropertyConfig }> {
  const { workspaceId, sourceCollection, sourcePropId, sourcePropName, config } = params;
  const { collection: targetCollection } = await validateRelationTargetCollection(
    trx,
    workspaceId,
    config.target_collection_id,
  );

  const targetProps = await trx
    .selectFrom('property_def')
    .select(['id', 'name', 'sort_key'])
    .where('workspace_id', '=', workspaceId)
    .where('collection_id', '=', targetCollection.id)
    .orderBy(sql`sort_key COLLATE "C"`, 'asc')
    .orderBy('id', 'asc')
    .execute();

  const existingNames = new Set(targetProps.map((p) => p.name.toLowerCase()));
  const isSelf = targetCollection.id === sourceCollection.id;
  const desiredBase =
    config.synced_property_name?.trim() ||
    (isSelf ? `Related to ${sourcePropName}` : sourceCollection.title || 'Related');
  const reverseName = chooseUniquePropertyName(existingNames, desiredBase);

  const lastSortKey = targetProps[targetProps.length - 1]?.sort_key ?? null;
  const reverseSortKey = generateSortKeyBetween(lastSortKey, null);
  const reversePropId = createUuidV7();

  const reverseConfig: RelationPropertyConfig = {
    target_collection_id: sourceCollection.id,
    relation_type: 'dual_property',
    synced_property_id: sourcePropId,
    synced_property_name: sourcePropName,
    limit: null,
  };

  const reverseProp = await trx
    .insertInto('property_def')
    .values({
      id: reversePropId,
      workspace_id: workspaceId,
      collection_id: targetCollection.id,
      name: reverseName,
      type: 'relation',
      config: JSON.stringify(reverseConfig),
      sort_key: reverseSortKey,
      is_primary: false,
      is_visible: true,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  const updatedSourceConfig: RelationPropertyConfig = {
    ...config,
    relation_type: 'dual_property',
    synced_property_id: reversePropId,
    synced_property_name: reverseName,
  };

  await trx
    .updateTable('property_def')
    .set({
      config: JSON.stringify(updatedSourceConfig),
      updated_at: new Date(),
    })
    .where('id', '=', sourcePropId)
    .where('workspace_id', '=', workspaceId)
    .execute();

  return { reverseProp, updatedSourceConfig };
}

/**
 * Removes all `relation_edge` and `link(kind='relation')` rows owned by `propertyId`,
 * and if `propDef` was part of a 2-way relation, cleanly downgrades its partner to 1-way
 * so no dangling `synced_property_id` remains.
 */
export async function cleanupRelationProperty(
  trx: Transaction<Database>,
  workspaceId: string,
  propDef: Pick<PropertyDefRow, 'id' | 'type' | 'config'>,
): Promise<void> {
  if (propDef.type !== 'relation') {
    return;
  }

  await trx
    .deleteFrom('relation_edge')
    .where('workspace_id', '=', workspaceId)
    .where('property_id', '=', propDef.id)
    .execute();

  await trx
    .deleteFrom('link')
    .where('workspace_id', '=', workspaceId)
    .where('source_inner_block_id', '=', propDef.id)
    .where('kind', '=', 'relation')
    .execute();

  const parsed = RelationPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (parsed.success && parsed.data.synced_property_id) {
    const partner = await trx
      .selectFrom('property_def')
      .selectAll()
      .where('id', '=', parsed.data.synced_property_id)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (partner && partner.type === 'relation') {
      const partnerParsed = RelationPropertyConfigSchema.safeParse(partner.config ?? {});
      if (partnerParsed.success) {
        const downgraded: RelationPropertyConfig = {
          ...partnerParsed.data,
          relation_type: 'single_property',
          synced_property_id: null,
          synced_property_name: null,
        };
        await trx
          .updateTable('property_def')
          .set({
            config: JSON.stringify(downgraded),
            updated_at: new Date(),
          })
          .where('id', '=', partner.id)
          .where('workspace_id', '=', workspaceId)
          .execute();
      }
    }
  }
}

async function updateBlockRelationArray(
  trx: Transaction<Database>,
  workspaceId: string,
  rowId: string,
  propertyId: string,
  updater: (current: string[]) => string[],
): Promise<void> {
  const row = await trx
    .selectFrom('block')
    .select(['id', 'properties'])
    .where('id', '=', rowId)
    .where('workspace_id', '=', workspaceId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();

  if (!row) {
    return;
  }

  const props = { ...(row.properties ?? {}) };
  const existing = Array.isArray(props[propertyId])
    ? (props[propertyId] as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const next = updater(existing);
  props[propertyId] = next;

  await trx
    .updateTable('block')
    .set({
      properties: JSON.stringify(props),
      updated_at: new Date(),
    })
    .where('id', '=', rowId)
    .where('workspace_id', '=', workspaceId)
    .execute();
}

async function insertRelationLink(
  trx: Transaction<Database>,
  workspaceId: string,
  sourceBlockId: string,
  propertyId: string,
  targetBlockId: string,
): Promise<void> {
  await sql`
    INSERT INTO link (id, workspace_id, source_block_id, source_inner_block_id, target_block_id, kind)
    VALUES (
      ${createUuidV7()}::uuid,
      ${workspaceId}::uuid,
      ${sourceBlockId}::uuid,
      ${propertyId}::uuid,
      ${targetBlockId}::uuid,
      'relation'
    )
    ON CONFLICT DO NOTHING
  `.execute(trx);
}

/**
 * Synchronizes `relation_edge`, `link` (for Backlinks & Graph View `[EXTRA]`), and
 * paired two-way reverse properties (including `limit: 1` eviction on the reverse side)
 * inside the caller's database transaction.
 */
export async function syncRowRelations(
  trx: Transaction<Database>,
  params: {
    workspaceId: string;
    sourceRowId: string;
    propDef: PropertyDefRow;
    nextTargetIds: readonly string[];
  },
): Promise<void> {
  const { workspaceId, sourceRowId, propDef, nextTargetIds } = params;
  const parsedCfg = RelationPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (!parsedCfg.success) {
    throw new HttpError(
      400,
      'validation_error',
      `Invalid relation config on property "${propDef.name}"`,
    );
  }
  const config = parsedCfg.data;

  if (config.limit === 1 && nextTargetIds.length > 1) {
    throw new HttpError(
      400,
      'validation_error',
      `Relation property "${propDef.name}" is limited to 1 related row`,
    );
  }

  // Validate all target rows belong to target_collection_id and are active in this workspace
  if (nextTargetIds.length > 0) {
    const { block: targetContainer } = await validateRelationTargetCollection(
      trx,
      workspaceId,
      config.target_collection_id,
    );

    const validTargets = await trx
      .selectFrom('block')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('parent_id', '=', targetContainer.id)
      .where('type', '=', 'row')
      .where('deleted_at', 'is', null)
      .where('id', 'in', [...nextTargetIds])
      .execute();

    const validSet = new Set(validTargets.map((r) => r.id));
    for (const targetId of nextTargetIds) {
      if (!validSet.has(targetId)) {
        throw new HttpError(
          400,
          'validation_error',
          `Target row ${targetId} does not exist in target collection ${config.target_collection_id}`,
        );
      }
    }
  }

  // Diff against existing forward edges
  const existingEdges = await trx
    .selectFrom('relation_edge')
    .select(['target_row_id'])
    .where('workspace_id', '=', workspaceId)
    .where('property_id', '=', propDef.id)
    .where('source_row_id', '=', sourceRowId)
    .execute();

  const existingSet = new Set(existingEdges.map((e) => e.target_row_id));
  const nextSet = new Set(nextTargetIds);

  const addedTargets = nextTargetIds.filter((id) => !existingSet.has(id));
  const removedTargets = [...existingSet].filter((id) => !nextSet.has(id));

  // Replace forward relation_edge rows in canonical order
  await trx
    .deleteFrom('relation_edge')
    .where('workspace_id', '=', workspaceId)
    .where('property_id', '=', propDef.id)
    .where('source_row_id', '=', sourceRowId)
    .execute();

  // Replace forward `link` rows (kind='relation') so Backlinks & Graph View stay synced
  await trx
    .deleteFrom('link')
    .where('workspace_id', '=', workspaceId)
    .where('source_block_id', '=', sourceRowId)
    .where('source_inner_block_id', '=', propDef.id)
    .where('kind', '=', 'relation')
    .execute();

  let edgeSortKey = generateSortKeyBetween(null, null);
  for (const targetRowId of nextTargetIds) {
    await trx
      .insertInto('relation_edge')
      .values({
        workspace_id: workspaceId,
        property_id: propDef.id,
        source_row_id: sourceRowId,
        target_row_id: targetRowId,
        sort_key: edgeSortKey,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();

    await insertRelationLink(trx, workspaceId, sourceRowId, propDef.id, targetRowId);
    edgeSortKey = generateSortKeyBetween(edgeSortKey, null);
  }

  // Sync paired reverse property for two-way (`dual_property`) relations
  if (config.relation_type !== 'dual_property' || !config.synced_property_id) {
    return;
  }

  const reverseProp = await trx
    .selectFrom('property_def')
    .selectAll()
    .where('id', '=', config.synced_property_id)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();

  if (!reverseProp || reverseProp.type !== 'relation') {
    return;
  }

  const reverseCfgParsed = RelationPropertyConfigSchema.safeParse(reverseProp.config ?? {});
  const reverseLimit = reverseCfgParsed.success ? reverseCfgParsed.data.limit : null;

  // Remove reciprocal edges for unlinked targets
  for (const removedTargetId of removedTargets) {
    await trx
      .deleteFrom('relation_edge')
      .where('workspace_id', '=', workspaceId)
      .where('property_id', '=', reverseProp.id)
      .where('source_row_id', '=', removedTargetId)
      .where('target_row_id', '=', sourceRowId)
      .execute();

    await trx
      .deleteFrom('link')
      .where('workspace_id', '=', workspaceId)
      .where('source_block_id', '=', removedTargetId)
      .where('source_inner_block_id', '=', reverseProp.id)
      .where('target_block_id', '=', sourceRowId)
      .where('kind', '=', 'relation')
      .execute();

    await updateBlockRelationArray(trx, workspaceId, removedTargetId, reverseProp.id, (curr) =>
      curr.filter((id) => id !== sourceRowId),
    );
  }

  // Add reciprocal edges for newly linked targets (respecting reverse `limit: 1`)
  for (const addedTargetId of addedTargets) {
    if (reverseLimit === 1) {
      const existingReverseEdges = await trx
        .selectFrom('relation_edge')
        .select(['target_row_id'])
        .where('workspace_id', '=', workspaceId)
        .where('property_id', '=', reverseProp.id)
        .where('source_row_id', '=', addedTargetId)
        .where('target_row_id', '!=', sourceRowId)
        .execute();

      for (const evicted of existingReverseEdges) {
        const oldSourceId = evicted.target_row_id;
        // Remove evicted reverse edge + link
        await trx
          .deleteFrom('relation_edge')
          .where('workspace_id', '=', workspaceId)
          .where('property_id', '=', reverseProp.id)
          .where('source_row_id', '=', addedTargetId)
          .where('target_row_id', '=', oldSourceId)
          .execute();
        await trx
          .deleteFrom('link')
          .where('workspace_id', '=', workspaceId)
          .where('source_block_id', '=', addedTargetId)
          .where('source_inner_block_id', '=', reverseProp.id)
          .where('target_block_id', '=', oldSourceId)
          .where('kind', '=', 'relation')
          .execute();

        // Remove evicted forward edge + link + JSONB reference on the previous owner
        await trx
          .deleteFrom('relation_edge')
          .where('workspace_id', '=', workspaceId)
          .where('property_id', '=', propDef.id)
          .where('source_row_id', '=', oldSourceId)
          .where('target_row_id', '=', addedTargetId)
          .execute();
        await trx
          .deleteFrom('link')
          .where('workspace_id', '=', workspaceId)
          .where('source_block_id', '=', oldSourceId)
          .where('source_inner_block_id', '=', propDef.id)
          .where('target_block_id', '=', addedTargetId)
          .where('kind', '=', 'relation')
          .execute();
        await updateBlockRelationArray(trx, workspaceId, oldSourceId, propDef.id, (curr) =>
          curr.filter((id) => id !== addedTargetId),
        );
      }
    }

    const lastReverse = await trx
      .selectFrom('relation_edge')
      .select(['sort_key'])
      .where('workspace_id', '=', workspaceId)
      .where('property_id', '=', reverseProp.id)
      .where('source_row_id', '=', addedTargetId)
      .orderBy(sql`sort_key COLLATE "C"`, 'desc')
      .limit(1)
      .executeTakeFirst();

    await trx
      .insertInto('relation_edge')
      .values({
        workspace_id: workspaceId,
        property_id: reverseProp.id,
        source_row_id: addedTargetId,
        target_row_id: sourceRowId,
        sort_key: generateSortKeyBetween(lastReverse?.sort_key ?? null, null),
      })
      .onConflict((oc) => oc.doNothing())
      .execute();

    await insertRelationLink(trx, workspaceId, addedTargetId, reverseProp.id, sourceRowId);

    await updateBlockRelationArray(trx, workspaceId, addedTargetId, reverseProp.id, (curr) => {
      if (reverseLimit === 1) {
        return [sourceRowId];
      }
      return curr.includes(sourceRowId) ? curr : [...curr, sourceRowId];
    });
  }
}

/**
 * Backfills reverse `relation_edge`, `link`, and target `block.properties` when an existing
 * 1-way relation property is upgraded to 2-way (`dual_property`).
 */
export async function backfillReverseRelation(
  trx: Transaction<Database>,
  params: {
    workspaceId: string;
    sourcePropId: string;
    reversePropId: string;
  },
): Promise<void> {
  const { workspaceId, sourcePropId, reversePropId } = params;
  const forwardEdges = await trx
    .selectFrom('relation_edge')
    .select(['source_row_id', 'target_row_id'])
    .where('workspace_id', '=', workspaceId)
    .where('property_id', '=', sourcePropId)
    .orderBy(sql`sort_key COLLATE "C"`, 'asc')
    .execute();

  const groupedByTarget = new Map<string, string[]>();
  for (const edge of forwardEdges) {
    const list = groupedByTarget.get(edge.target_row_id) ?? [];
    if (!list.includes(edge.source_row_id)) {
      list.push(edge.source_row_id);
    }
    groupedByTarget.set(edge.target_row_id, list);
  }

  for (const [targetRowId, sourceRowIds] of groupedByTarget.entries()) {
    let sortKey = generateSortKeyBetween(null, null);
    for (const sourceRowId of sourceRowIds) {
      await trx
        .insertInto('relation_edge')
        .values({
          workspace_id: workspaceId,
          property_id: reversePropId,
          source_row_id: targetRowId,
          target_row_id: sourceRowId,
          sort_key: sortKey,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      await insertRelationLink(trx, workspaceId, targetRowId, reversePropId, sourceRowId);
      sortKey = generateSortKeyBetween(sortKey, null);
    }

    await updateBlockRelationArray(
      trx,
      workspaceId,
      targetRowId,
      reversePropId,
      () => sourceRowIds,
    );
  }
}

/**
 * Cleans up all relation edges, `link(kind='relation')` entries, and JSONB references
 * on other rows pointing to a soft-deleted row.
 */
export async function cleanupDeletedRowRelations(
  trx: Transaction<Database>,
  workspaceId: string,
  deletedRowId: string,
): Promise<void> {
  const incomingEdges = await trx
    .selectFrom('relation_edge')
    .select(['property_id', 'source_row_id'])
    .where('workspace_id', '=', workspaceId)
    .where('target_row_id', '=', deletedRowId)
    .execute();

  for (const edge of incomingEdges) {
    await updateBlockRelationArray(trx, workspaceId, edge.source_row_id, edge.property_id, (curr) =>
      curr.filter((id) => id !== deletedRowId),
    );
  }

  await trx
    .deleteFrom('relation_edge')
    .where('workspace_id', '=', workspaceId)
    .where((eb) =>
      eb.or([eb('source_row_id', '=', deletedRowId), eb('target_row_id', '=', deletedRowId)]),
    )
    .execute();

  await trx
    .deleteFrom('link')
    .where('workspace_id', '=', workspaceId)
    .where('kind', '=', 'relation')
    .where((eb) =>
      eb.or([eb('source_block_id', '=', deletedRowId), eb('target_block_id', '=', deletedRowId)]),
    )
    .execute();
}
