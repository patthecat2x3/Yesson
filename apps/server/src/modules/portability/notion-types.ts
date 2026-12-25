/**
 * Minimal, clean TypeScript definitions for Notion Public API v1 wire payloads
 * (2022-06-28 / 2025-09-03 / 2026-12-01 compatible) used by the Yesson importer.
 * Zero proprietary Notion code or SDK dependencies (R1).
 */

export interface NotionAnnotations {
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  code?: boolean;
  color?: string;
}

export interface NotionRichText {
  type: 'text' | 'mention' | 'equation' | string;
  plain_text?: string;
  href?: string | null;
  annotations?: NotionAnnotations;
  text?: {
    content: string;
    link?: { url: string } | null;
  };
  equation?: {
    expression: string;
  };
  mention?: {
    type:
      | 'user'
      | 'page'
      | 'database'
      | 'date'
      | 'link_preview'
      | 'link_mention'
      | 'custom_emoji'
      | 'agent'
      | string;
    user?: { id: string; name?: string; person?: { email?: string } };
    page?: { id: string };
    database?: { id: string };
    date?: { start: string; end?: string | null; time_zone?: string | null };
    link_preview?: { url: string };
    link_mention?: { href?: string; title?: string };
    custom_emoji?: { name?: string; url?: string };
  };
}

export interface NotionFileObject {
  type: 'file' | 'external' | 'file_upload' | string;
  name?: string;
  file?: { url: string; expiry_time?: string };
  external?: { url: string };
  file_upload?: { id: string; url?: string };
}

export interface NotionIconObject {
  type: 'emoji' | 'external' | 'file' | 'custom_emoji' | string;
  emoji?: string;
  external?: { url: string };
  file?: { url: string };
}

export interface NotionParent {
  type: 'workspace' | 'page_id' | 'database_id' | 'data_source_id' | 'block_id' | string;
  workspace?: boolean;
  page_id?: string;
  database_id?: string;
  data_source_id?: string;
  block_id?: string;
}

export interface NotionPage {
  object: 'page';
  id: string;
  created_time?: string;
  last_edited_time?: string;
  created_by?: { id: string };
  last_edited_by?: { id: string };
  archived?: boolean;
  in_trash?: boolean;
  icon?: NotionIconObject | null;
  cover?: NotionFileObject | null;
  parent: NotionParent;
  url?: string;
  properties: Record<string, NotionPropertyValue>;
}

export interface NotionPropertySchema {
  id: string;
  name: string;
  type: string;
  number?: { format?: string };
  select?: { options?: Array<{ id?: string; name: string; color?: string }> };
  multi_select?: { options?: Array<{ id?: string; name: string; color?: string }> };
  status?: {
    options?: Array<{ id?: string; name: string; color?: string }>;
    groups?: Array<{ id?: string; name: string; color?: string; option_ids?: string[] }>;
  };
  relation?: {
    database_id?: string;
    data_source_id?: string;
    type?: 'single_property' | 'dual_property';
    single_property?: Record<string, unknown>;
    dual_property?: {
      synced_property_id?: string;
      synced_property_name?: string;
    };
  };
  rollup?: {
    relation_property_id?: string;
    relation_property_name?: string;
    rollup_property_id?: string;
    rollup_property_name?: string;
    function?: string;
  };
  formula?: {
    expression?: string;
  };
  unique_id?: {
    prefix?: string | null;
  };
}

export interface NotionDatabase {
  object: 'database' | 'data_source';
  id: string;
  created_time?: string;
  last_edited_time?: string;
  title?: NotionRichText[];
  description?: NotionRichText[];
  icon?: NotionIconObject | null;
  cover?: NotionFileObject | null;
  is_inline?: boolean;
  archived?: boolean;
  in_trash?: boolean;
  parent: NotionParent;
  properties: Record<string, NotionPropertySchema>;
  data_sources?: Array<{ id: string; name?: string }>;
}

export interface NotionPropertyValue {
  id?: string;
  type: string;
  title?: NotionRichText[];
  rich_text?: NotionRichText[];
  number?: number | null;
  select?: { id?: string; name: string; color?: string } | null;
  multi_select?: Array<{ id?: string; name: string; color?: string }>;
  status?: { id?: string; name: string; color?: string } | null;
  date?: { start: string; end?: string | null; time_zone?: string | null } | null;
  people?: Array<{
    id: string;
    name?: string;
    person?: { email?: string };
    avatar_url?: string | null;
  }>;
  files?: NotionFileObject[];
  checkbox?: boolean;
  url?: string | null;
  email?: string | null;
  phone_number?: string | null;
  created_time?: string;
  last_edited_time?: string;
  created_by?: { id: string; name?: string; person?: { email?: string } };
  last_edited_by?: { id: string; name?: string; person?: { email?: string } };
  unique_id?: { prefix?: string | null; number: number | null };
  place?: { name?: string; address?: string; lat?: number; lon?: number } | null;
  relation?: Array<{ id: string }>;
  has_more?: boolean;
  rollup?: {
    type: string;
    number?: number | null;
    date?: { start: string; end?: string | null } | null;
    array?: unknown[];
  };
  formula?: {
    type: 'string' | 'number' | 'boolean' | 'date' | string;
    string?: string | null;
    number?: number | null;
    boolean?: boolean | null;
    date?: { start: string; end?: string | null; time_zone?: string | null } | null;
  };
}

export interface NotionBlock {
  object: 'block';
  id: string;
  parent?: NotionParent;
  type: string;
  has_children?: boolean;
  archived?: boolean;
  in_trash?: boolean;
  created_time?: string;
  last_edited_time?: string;
  [key: string]: unknown;
}

export interface NotionComment {
  object: 'comment';
  id: string;
  parent: NotionParent;
  discussion_id: string;
  created_time?: string;
  last_edited_time?: string;
  created_by?: { id: string; name?: string };
  rich_text: NotionRichText[];
}

export interface NotionListResponse<T> {
  object: 'list';
  results: T[];
  has_more: boolean;
  next_cursor: string | null;
}

/**
 * R1 Zero-AI Guard: Notion-AI-only block types that MUST be skipped cleanly
 * and logged in the Parity Report.
 */
const NOTION_AI_BLOCK_TYPES = new Set([
  'ai_block',
  'ai_summary',
  'ai_action_items',
  'ai_custom_block',
  'meeting_notes',
  'transcription',
  'custom_ai_block',
]);

export function getNotionAiBlockSkipReason(block: NotionBlock): string | null {
  const t = (block.type ?? '').toLowerCase();
  if (NOTION_AI_BLOCK_TYPES.has(t) || t.startsWith('ai_')) {
    return `Skipped Notion-AI-only block "${block.type}" per R1 (Zero-AI policy)`;
  }
  if (t === 'unsupported') {
    const unsupportedPayload = block['unsupported'] as Record<string, unknown> | undefined;
    const subType =
      typeof unsupportedPayload?.['block_type'] === 'string'
        ? unsupportedPayload['block_type'].toLowerCase()
        : '';
    if (
      subType &&
      (NOTION_AI_BLOCK_TYPES.has(subType) ||
        subType.includes('ai') ||
        subType.includes('meeting_notes'))
    ) {
      return `Skipped unsupported Notion-AI block subtype "${subType}" per R1 (Zero-AI policy)`;
    }
  }
  return null;
}

/**
 * Normalizes a Notion UUID (with or without dashes) into lowercase canonical 8-4-4-4-12 form.
 */
export function normalizeNotionId(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/-/g, '');
  if (/^[0-9a-f]{32}$/.test(clean)) {
    return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
  }
  return raw.trim().toLowerCase();
}

export function extractRichTextPlain(richText: readonly NotionRichText[] | undefined): string {
  if (!Array.isArray(richText)) return '';
  return richText
    .map((seg) => {
      if (typeof seg.plain_text === 'string') return seg.plain_text;
      if (seg.type === 'text' && seg.text?.content) return seg.text.content;
      if (seg.type === 'equation' && seg.equation?.expression) return seg.equation.expression;
      return '';
    })
    .join('');
}
