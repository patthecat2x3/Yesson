import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

export interface WorkspaceTable {
  id: string;
  slug: string;
  name: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface SystemHealthcheckTable {
  id: string;
  workspace_id: string;
  status: string;
  checked_at: Generated<Date>;
}

export interface BlockTable {
  id: string;
  workspace_id: string;
  teamspace_id: string | null;
  parent_id: string | null;
  type: string;
  title: string;
  icon_cover: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  page_settings: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  properties: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  sort_key: string;
  is_locked: ColumnType<boolean, boolean | undefined, boolean>;
  restrict_access: ColumnType<boolean, boolean | undefined, boolean>;
  archived_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  deleted_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface YjsDocTable {
  block_id: string;
  workspace_id: string;
  snapshot: Buffer;
  state_vector_version: ColumnType<number, number | undefined, number>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface YjsUpdateTable {
  id: Generated<string>;
  workspace_id: string;
  block_id: string;
  update_blob: Buffer;
  compacted: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface BlockProjectionTable {
  workspace_id: string;
  page_block_id: string;
  block_uuid: string;
  block_type: string;
  position: number;
  plain_text: string;
  fts_vector: ColumnType<string, never, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface LinkTable {
  id: string;
  workspace_id: string;
  source_block_id: string;
  source_inner_block_id: string | null;
  target_block_id: string;
  kind: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface PageSnapshotTable {
  id: string;
  workspace_id: string;
  block_id: string;
  title: string;
  yjs_state: Buffer;
  state_vector_version: number;
  actor_id: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface EventOutboxTable {
  seq: Generated<string>;
  workspace_id: string;
  event_type: string;
  actor_id: string | null;
  payload: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    never
  >;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface ProjectionCursorTable {
  worker_name: string;
  workspace_id: string;
  last_seq: ColumnType<string, string | number | undefined, string | number>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface BlobAssetTable {
  id: string;
  workspace_id: string;
  sha256: string;
  storage_key: string;
  original_filename: string;
  mime_type: string;
  byte_size: ColumnType<string, string | number, string | number>;
  created_by: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface ReminderTable {
  id: string;
  workspace_id: string;
  user_id: string;
  page_id: string;
  block_uuid: string | null;
  title: string;
  remind_at: ColumnType<Date, Date | string, Date | string>;
  status: string;
  delivered_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface InboxNotificationTable {
  id: string;
  workspace_id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  page_id: string | null;
  block_uuid: string | null;
  actor_id: string | null;
  reminder_id: string | null;
  is_read: ColumnType<boolean, boolean | undefined, boolean>;
  is_archived: ColumnType<boolean, boolean | undefined, boolean>;
  read_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  archived_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface TeamspaceTable {
  id: string;
  workspace_id: string;
  name: string;
  icon: ColumnType<string, string | undefined, string>;
  description: ColumnType<string, string | undefined, string>;
  visibility: ColumnType<'open' | 'closed' | 'private', 'open' | 'closed' | 'private' | undefined, 'open' | 'closed' | 'private'>;
  is_default: ColumnType<boolean, boolean | undefined, boolean>;
  archived_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface Database {
  workspace: WorkspaceTable;
  system_healthcheck: SystemHealthcheckTable;
  block: BlockTable;
  yjs_doc: YjsDocTable;
  yjs_update: YjsUpdateTable;
  block_projection: BlockProjectionTable;
  link: LinkTable;
  page_snapshot: PageSnapshotTable;
  event_outbox: EventOutboxTable;
  projection_cursor: ProjectionCursorTable;
  blob_asset: BlobAssetTable;
  reminder: ReminderTable;
  inbox_notification: InboxNotificationTable;
  teamspace: TeamspaceTable;
}

export type WorkspaceRow = Selectable<WorkspaceTable>;
export type NewWorkspaceRow = Insertable<WorkspaceTable>;
export type WorkspaceUpdate = Updateable<WorkspaceTable>;

export type BlockRow = Selectable<BlockTable>;
export type NewBlockRow = Insertable<BlockTable>;
export type BlockUpdate = Updateable<BlockTable>;

export type YjsDocRow = Selectable<YjsDocTable>;
export type YjsUpdateRow = Selectable<YjsUpdateTable>;
export type BlockProjectionRow = Selectable<BlockProjectionTable>;
export type LinkRow = Selectable<LinkTable>;
export type PageSnapshotRow = Selectable<PageSnapshotTable>;
export type EventOutboxRow = Selectable<EventOutboxTable>;
export type ProjectionCursorRow = Selectable<ProjectionCursorTable>;
export type BlobAssetRow = Selectable<BlobAssetTable>;
export type NewBlobAssetRow = Insertable<BlobAssetTable>;
export type ReminderRow = Selectable<ReminderTable>;
export type NewReminderRow = Insertable<ReminderTable>;
export type InboxNotificationRow = Selectable<InboxNotificationTable>;
export type NewInboxNotificationRow = Insertable<InboxNotificationTable>;
export type TeamspaceRow = Selectable<TeamspaceTable>;
export type NewTeamspaceRow = Insertable<TeamspaceTable>;
export type TeamspaceUpdate = Updateable<TeamspaceTable>;
