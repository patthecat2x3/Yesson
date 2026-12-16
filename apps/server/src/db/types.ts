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

export interface Database {
  workspace: WorkspaceTable;
  system_healthcheck: SystemHealthcheckTable;
}

export type WorkspaceRow = Selectable<WorkspaceTable>;
export type NewWorkspaceRow = Insertable<WorkspaceTable>;
export type WorkspaceUpdate = Updateable<WorkspaceTable>;
