import type {
  Block,
  DatabaseRow,
  IconCover,
  NotionCover,
  NotionIcon,
  NotionPage,
  NotionParent,
  PropertyDef,
} from '@yesson/contracts';
import type { NegotiatedNotionVersion } from '../version.js';
import { yessonPropertyValueToNotion } from './properties.js';
import { plainTextToRichText } from './rich-text.js';

export function iconCoverToNotionIcon(iconCover: IconCover | undefined): NotionIcon {
  if (!iconCover?.icon) return null;
  if (iconCover.icon.type === 'emoji' && iconCover.icon.value) {
    return { type: 'emoji', emoji: iconCover.icon.value };
  }
  if (iconCover.icon.type === 'url' && iconCover.icon.value) {
    return { type: 'external', external: { url: iconCover.icon.value } };
  }
  return null;
}

export function iconCoverToNotionCover(iconCover: IconCover | undefined): NotionCover {
  if (!iconCover?.cover) return null;
  if (iconCover.cover.type === 'url' && iconCover.cover.value) {
    return { type: 'external', external: { url: iconCover.cover.value } };
  }
  return null;
}

export function notionIconCoverToYesson(
  icon: NotionIcon | undefined,
  cover: NotionCover | undefined,
  existing: IconCover = {},
): IconCover {
  const next: IconCover = { ...existing };
  if (icon !== undefined) {
    if (icon === null) {
      next.icon = null;
    } else if (icon.type === 'emoji') {
      next.icon = { type: 'emoji', value: icon.emoji };
    } else if (icon.type === 'external') {
      next.icon = { type: 'url', value: icon.external.url };
    } else if (icon.type === 'file') {
      next.icon = { type: 'url', value: icon.file.url };
    }
  }
  if (cover !== undefined) {
    if (cover === null) {
      next.cover = null;
    } else if (cover.type === 'external') {
      next.cover = { type: 'url', value: cover.external.url };
    } else if (cover.type === 'file') {
      next.cover = { type: 'url', value: cover.file.url };
    }
  }
  return next;
}

export interface PageSerializeOptions {
  baseUrl: string;
  version: NegotiatedNotionVersion;
  propertyDefs?: readonly PropertyDef[];
  parentCollection?: { id: string; block_id: string } | null;
  filterProperties?: readonly string[] | undefined;
  titleOnly?: boolean;
}

export function serializeYessonPageToNotion(
  block: Block | DatabaseRow,
  options: PageSerializeOptions,
): NotionPage {
  const inTrash = block.deleted_at !== null || block.archived_at !== null;
  const createdById = block.created_by ?? block.workspace_id;
  const updatedById =
    'updated_by' in block && block.updated_by ? block.updated_by : createdById;

  let parent: NotionParent;
  if (options.parentCollection) {
    parent =
      options.version.version === '2022-06-28'
        ? { type: 'database_id', database_id: options.parentCollection.block_id }
        : {
            type: 'data_source_id',
            data_source_id: options.parentCollection.id,
            database_id: options.parentCollection.block_id,
          };
  } else if (block.parent_id) {
    parent = { type: 'page_id', page_id: block.parent_id };
  } else {
    parent = { type: 'workspace', workspace: true };
  }

  const properties: Record<string, unknown> = {};
  const defs = options.propertyDefs ?? [];
  const filterSet =
    options.filterProperties && options.filterProperties.length > 0
      ? new Set(options.filterProperties.map((s) => s.toLowerCase()))
      : null;

  if (defs.length > 0) {
    const meta = {
      title: block.title,
      createdAt: block.created_at,
      updatedAt: block.updated_at,
      createdBy: block.created_by ?? null,
      updatedBy: updatedById,
    };
    for (const def of defs) {
      if (options.titleOnly && !filterSet && def.type !== 'title') {
        continue;
      }
      if (
        filterSet &&
        !filterSet.has(def.id.toLowerCase()) &&
        !filterSet.has(def.name.toLowerCase())
      ) {
        continue;
      }
      const rawVal = block.properties?.[def.id];
      properties[def.name] = yessonPropertyValueToNotion(def, rawVal, meta);
    }
  } else {
    properties['title'] = {
      id: 'title',
      type: 'title',
      title: plainTextToRichText(block.title),
    };
  }

  return {
    object: 'page',
    id: block.id,
    created_time: block.created_at,
    last_edited_time: block.updated_at,
    created_by: { object: 'user', id: createdById },
    last_edited_by: { object: 'user', id: updatedById },
    cover: iconCoverToNotionCover(block.icon_cover),
    icon: iconCoverToNotionIcon(block.icon_cover),
    parent,
    ...(options.version.usesArchivedAlias ? { archived: inTrash } : {}),
    in_trash: inTrash,
    is_locked: block.is_locked,
    properties,
    url: `${options.baseUrl.replace(/\/$/, '')}/pages/${block.id}`,
    public_url: null,
  };
}
