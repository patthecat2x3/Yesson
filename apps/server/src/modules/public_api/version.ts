import { NOTION_API_VERSIONS, type NotionApiVersion } from '@yesson/contracts';
import { NotionApiError } from './errors.js';

export interface NegotiatedNotionVersion {
  version: NotionApiVersion;
  /** Versions prior to `2026-12-01` include deprecated `archived` field alongside `in_trash`. */
  usesArchivedAlias: boolean;
  /** `2026-12-01` defaults search & data_source queries to title-only unless `filter_properties` is given. */
  defaultsToTitleOnlyOnQuery: boolean;
}

const SUPPORTED_SET = new Set<string>(NOTION_API_VERSIONS);

export function negotiateNotionVersion(
  rawHeader: string | string[] | undefined,
): NegotiatedNotionVersion {
  const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const trimmed = typeof value === 'string' ? value.trim() : '';

  if (!trimmed) {
    throw new NotionApiError(
      400,
      'missing_version',
      `Notion-Version header is required. Supported versions: ${NOTION_API_VERSIONS.join(', ')}`,
    );
  }

  if (!SUPPORTED_SET.has(trimmed)) {
    throw new NotionApiError(
      400,
      'validation_error',
      `Unsupported Notion-Version "${trimmed}". Supported versions: ${NOTION_API_VERSIONS.join(', ')}`,
    );
  }

  const version = trimmed as NotionApiVersion;
  return {
    version,
    usesArchivedAlias: version !== '2026-12-01',
    defaultsToTitleOnlyOnQuery: version === '2026-12-01',
  };
}
