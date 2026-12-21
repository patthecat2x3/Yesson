import type {
  CollectionDetail,
  NotionDataSource,
  NotionDatabase,
  NotionParent,
} from '@yesson/contracts';
import type { NegotiatedNotionVersion } from '../version.js';
import { iconCoverToNotionCover, iconCoverToNotionIcon } from './pages.js';
import { yessonPropertyDefToNotionSchema } from './properties.js';
import { plainTextToRichText } from './rich-text.js';

export function serializeCollectionToNotionDatabase(
  detail: CollectionDetail,
  options: {
    baseUrl: string;
    version: NegotiatedNotionVersion;
    inTrash?: boolean;
  },
): NotionDatabase {
  const inTrash = options.inTrash ?? false;
  const parent: NotionParent = detail.parent_id
    ? { type: 'page_id', page_id: detail.parent_id }
    : { type: 'workspace', workspace: true };
  const actorId = detail.created_by ?? detail.workspace_id;

  const properties: Record<string, unknown> = {};
  for (const def of detail.properties) {
    properties[def.name] = yessonPropertyDefToNotionSchema(def);
  }

  return {
    object: 'database',
    id: detail.block_id,
    created_time: detail.created_at,
    last_edited_time: detail.updated_at,
    created_by: { object: 'user', id: actorId },
    last_edited_by: { object: 'user', id: actorId },
    title: plainTextToRichText(detail.title),
    description: plainTextToRichText(detail.description),
    icon: iconCoverToNotionIcon(detail.icon_cover),
    cover: iconCoverToNotionCover(detail.icon_cover),
    properties,
    data_sources: [{ id: detail.id, name: detail.title }],
    parent,
    url: `${options.baseUrl.replace(/\/$/, '')}/pages/${detail.block_id}`,
    ...(options.version.usesArchivedAlias ? { archived: inTrash } : {}),
    in_trash: inTrash,
    is_inline: detail.is_inline,
    public_url: null,
  };
}

export function serializeCollectionToNotionDataSource(
  detail: CollectionDetail,
  options: {
    baseUrl: string;
    version: NegotiatedNotionVersion;
    inTrash?: boolean;
  },
): NotionDataSource {
  const inTrash = options.inTrash ?? false;
  const databaseParent: NotionParent = detail.parent_id
    ? { type: 'page_id', page_id: detail.parent_id }
    : { type: 'workspace', workspace: true };
  const actorId = detail.created_by ?? detail.workspace_id;

  const properties: Record<string, unknown> = {};
  for (const def of detail.properties) {
    properties[def.name] = yessonPropertyDefToNotionSchema(def);
  }

  return {
    object: 'data_source',
    id: detail.id,
    created_time: detail.created_at,
    last_edited_time: detail.updated_at,
    created_by: { object: 'user', id: actorId },
    last_edited_by: { object: 'user', id: actorId },
    title: plainTextToRichText(detail.title),
    description: plainTextToRichText(detail.description),
    icon: iconCoverToNotionIcon(detail.icon_cover),
    properties,
    parent: { type: 'database_id', database_id: detail.block_id },
    database_parent: databaseParent,
    ...(options.version.usesArchivedAlias ? { archived: inTrash } : {}),
    in_trash: inTrash,
    url: `${options.baseUrl.replace(/\/$/, '')}/pages/${detail.block_id}`,
  };
}
