import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';
import type {
  DigestCadence,
  TranslationProviderType,
  TranslationTargetLocale,
} from '@yesson/contracts';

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
  updated_by: ColumnType<string | null, string | null | undefined, string | null>;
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

export interface SyncedBlockStateTable {
  workspace_id: string;
  sync_group_id: string;
  unsynced: ColumnType<boolean, boolean | undefined, boolean>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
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
  label: ColumnType<string | null, string | null | undefined, string | null>;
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
  payload: ColumnType<Record<string, unknown>, Record<string, unknown> | string | undefined, never>;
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
  block_id: ColumnType<string | null, string | null | undefined, string | null>;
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
  emailed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface TeamspaceTable {
  id: string;
  workspace_id: string;
  name: string;
  icon: ColumnType<string, string | undefined, string>;
  description: ColumnType<string, string | undefined, string>;
  visibility: ColumnType<
    'open' | 'closed' | 'private',
    'open' | 'closed' | 'private' | undefined,
    'open' | 'closed' | 'private'
  >;
  is_default: ColumnType<boolean, boolean | undefined, boolean>;
  security_policy: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  archived_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface CollectionTable {
  id: string;
  workspace_id: string;
  block_id: string;
  title: string;
  description: ColumnType<string, string | undefined, string>;
  icon_cover: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  is_inline: ColumnType<boolean, boolean | undefined, boolean>;
  is_locked: ColumnType<boolean, boolean | undefined, boolean>;
  default_template_id: ColumnType<string | null, string | null | undefined, string | null>;
  sub_items_config: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  dependencies_config: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  page_layout: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  tasks_config: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  wiki_config: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface PropertyDefTable {
  id: string;
  workspace_id: string;
  collection_id: string;
  name: string;
  type: string;
  config: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  sort_key: string;
  is_primary: ColumnType<boolean, boolean | undefined, boolean>;
  is_visible: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface CollectionViewTable {
  id: string;
  workspace_id: string;
  collection_id: string;
  name: string;
  type: string;
  sort_key: string;
  filter: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  sorts: ColumnType<unknown[], unknown[] | string | undefined, unknown[] | string>;
  group_by: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  sub_group_by: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  properties_config: ColumnType<unknown[], unknown[] | string | undefined, unknown[] | string>;
  view_settings: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  default_template_id: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface RelationEdgeTable {
  workspace_id: string;
  property_id: string;
  source_row_id: string;
  target_row_id: string;
  sort_key: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface CollectionTemplateTable {
  id: string;
  workspace_id: string;
  collection_id: string;
  block_id: string;
  name: string;
  default_properties: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  is_default: ColumnType<boolean, boolean | undefined, boolean>;
  recurrence: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  next_run_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_run_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  sort_key: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface UniqueIdSeqTable {
  workspace_id: string;
  collection_id: string;
  property_id: string;
  next_value: ColumnType<string, string | number | undefined, string | number>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface UserTable {
  id: string;
  email: string;
  email_verified: ColumnType<boolean, boolean | undefined, boolean>;
  name: string;
  avatar_url: ColumnType<string | null, string | null | undefined, string | null>;
  is_bot: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AuthSessionTable {
  id: string;
  user_id: string;
  token: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  last_activity_at: ColumnType<Date, Date | string | undefined, Date | string>;
  absolute_expires_at: ColumnType<Date, Date | string | undefined, Date | string>;
  mfa_verified_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  ip_address: ColumnType<string | null, string | null | undefined, string | null>;
  user_agent: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AuthTotpFactorTable {
  id: string;
  user_id: string;
  secret_encrypted: string;
  secret_kid: ColumnType<string | null, string | null | undefined, string | null>;
  status: 'pending' | 'enabled';
  last_used_step: ColumnType<
    string | number | null,
    string | number | bigint | null | undefined,
    string | number | bigint | null
  >;
  verified_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AuthRecoveryCodeTable {
  id: string;
  user_id: string;
  code_hash: string;
  used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface AuthWebauthnCredentialTable {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: ColumnType<
    string | number,
    string | number | bigint | undefined,
    string | number | bigint
  >;
  transports: ColumnType<string[], string[] | string | undefined, string[] | string>;
  device_type: string;
  backed_up: ColumnType<boolean, boolean | undefined, boolean>;
  label: string;
  last_used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface AuthMfaChallengeTable {
  id: string;
  user_id: string;
  kind: 'passkey_register' | 'passkey_auth' | 'mfa_step_up';
  challenge: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  consumed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface AuthAccountTable {
  id: string;
  user_id: string;
  account_id: string;
  provider_id: string;
  access_token: ColumnType<string | null, string | null | undefined, string | null>;
  refresh_token: ColumnType<string | null, string | null | undefined, string | null>;
  id_token: ColumnType<string | null, string | null | undefined, string | null>;
  access_token_expires_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
  refresh_token_expires_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
  scope: ColumnType<string | null, string | null | undefined, string | null>;
  password: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AuthVerificationTable {
  id: string;
  identifier: string;
  value: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface WorkspaceMemberTable {
  id: string;
  workspace_id: string;
  user_id: string;
  role: ColumnType<
    'workspace_owner' | 'membership_admin' | 'member' | 'guest',
    'workspace_owner' | 'membership_admin' | 'member' | 'guest' | undefined,
    'workspace_owner' | 'membership_admin' | 'member' | 'guest'
  >;
  status: ColumnType<
    'active' | 'suspended',
    'active' | 'suspended' | undefined,
    'active' | 'suspended'
  >;
  external_id: ColumnType<string | null, string | null | undefined, string | null>;
  scim_managed: ColumnType<boolean, boolean | undefined, boolean>;
  suspended_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  invited_by: ColumnType<string | null, string | null | undefined, string | null>;
  joined_at: ColumnType<Date, Date | string | undefined, Date | string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface WorkspaceGroupTable {
  id: string;
  workspace_id: string;
  name: string;
  description: ColumnType<string, string | undefined, string>;
  icon: ColumnType<string, string | undefined, string>;
  external_id: ColumnType<string | null, string | null | undefined, string | null>;
  scim_managed: ColumnType<boolean, boolean | undefined, boolean>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface WorkspaceGroupMemberTable {
  workspace_id: string;
  group_id: string;
  user_id: string;
  added_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface TeamspaceMemberTable {
  workspace_id: string;
  teamspace_id: string;
  user_id: string;
  role: ColumnType<'owner' | 'member', 'owner' | 'member' | undefined, 'owner' | 'member'>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface GuestInviteTable {
  id: string;
  workspace_id: string;
  email: string;
  block_id: string;
  permission_level: ColumnType<
    'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view',
    'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view' | undefined,
    'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view'
  >;
  token: string;
  status: ColumnType<
    'pending' | 'accepted' | 'revoked' | 'expired',
    'pending' | 'accepted' | 'revoked' | 'expired' | undefined,
    'pending' | 'accepted' | 'revoked' | 'expired'
  >;
  invited_by: ColumnType<string | null, string | null | undefined, string | null>;
  accepted_by_user_id: ColumnType<string | null, string | null | undefined, string | null>;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface PermissionRuleTable {
  id: string;
  workspace_id: string;
  block_id: string;
  subject_type: 'workspace' | 'teamspace' | 'group' | 'user' | 'guest' | 'public_link';
  subject_id: ColumnType<string | null, string | null | undefined, string | null>;
  level: 'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view';
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface CommentThreadTable {
  id: string;
  workspace_id: string;
  page_id: string;
  anchor_type: 'page' | 'block' | 'inline' | 'property';
  block_id: ColumnType<string | null, string | null | undefined, string | null>;
  inline_mark_id: ColumnType<string | null, string | null | undefined, string | null>;
  property_id: ColumnType<string | null, string | null | undefined, string | null>;
  quoted_text: ColumnType<string, string | undefined, string>;
  status: ColumnType<'open' | 'resolved', 'open' | 'resolved' | undefined, 'open' | 'resolved'>;
  created_by: string;
  resolved_by: ColumnType<string | null, string | null | undefined, string | null>;
  resolved_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface CommentMessageTable {
  id: string;
  workspace_id: string;
  thread_id: string;
  author_id: string;
  body: string;
  mentions: ColumnType<string[], string[] | string | undefined, string[] | string>;
  attachments: ColumnType<
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>> | string | undefined,
    Array<Record<string, unknown>> | string
  >;
  edited_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  deleted_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface CommentReactionTable {
  id: string;
  workspace_id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface PageFollowTable {
  workspace_id: string;
  page_id: string;
  user_id: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface PageActivityTable {
  id: string;
  workspace_id: string;
  page_id: string;
  category: 'edit' | 'comment' | 'suggestion' | 'permission';
  event_type: string;
  actor_id: ColumnType<string | null, string | null | undefined, string | null>;
  summary: string;
  metadata: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface PageViewerHistoryPrefTable {
  workspace_id: string;
  block_id: string;
  user_id: string;
  allow_view_history: ColumnType<boolean, boolean | undefined, boolean>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface UserNotificationPreferencesTable {
  id: string;
  workspace_id: string;
  user_id: string;
  mentions: ColumnType<boolean, boolean | undefined, boolean>;
  comments: ColumnType<boolean, boolean | undefined, boolean>;
  reminders: ColumnType<boolean, boolean | undefined, boolean>;
  page_updates: ColumnType<boolean, boolean | undefined, boolean>;
  digest_cadence: ColumnType<DigestCadence, DigestCadence | undefined, DigestCadence>;
  desktop_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface WorkspaceCustomEmojisTable {
  id: string;
  workspace_id: string;
  shortcode: string;
  media_url: string;
  created_by: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface WorkspaceTranslationConfigsTable {
  id: string;
  workspace_id: string;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  provider_type: TranslationProviderType;
  endpoint_url: string;
  model_name: string | null;
  encrypted_api_key: string | null;
  default_target_locale: ColumnType<
    TranslationTargetLocale,
    TranslationTargetLocale | undefined,
    TranslationTargetLocale
  >;
  updated_by: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface PageViewHistoryTable {
  workspace_id: string;
  block_id: string;
  user_id: string;
  last_viewed_at: ColumnType<Date, Date | string | undefined, Date | string>;
  view_count: ColumnType<number, number | undefined, number>;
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
  collection: CollectionTable;
  property_def: PropertyDefTable;
  collection_view: CollectionViewTable;
  relation_edge: RelationEdgeTable;
  collection_template: CollectionTemplateTable;
  unique_id_seq: UniqueIdSeqTable;
  user: UserTable;
  auth_session: AuthSessionTable;
  auth_account: AuthAccountTable;
  auth_verification: AuthVerificationTable;
  workspace_member: WorkspaceMemberTable;
  workspace_group: WorkspaceGroupTable;
  workspace_group_member: WorkspaceGroupMemberTable;
  teamspace_member: TeamspaceMemberTable;
  guest_invite: GuestInviteTable;
  permission_rule: PermissionRuleTable;
  comment_thread: CommentThreadTable;
  comment_message: CommentMessageTable;
  comment_reaction: CommentReactionTable;
  page_follow: PageFollowTable;
  page_activity: PageActivityTable;
  import_job: ImportJobTable;
  import_id_map: ImportIdMapTable;
  automation_rule: AutomationRuleTable;
  automation_run_log: AutomationRunLogTable;
  integration_app: IntegrationAppTable;
  oauth_client: OAuthClientTable;
  oauth_grant: OAuthGrantTable;
  oauth_auth_code: OAuthAuthCodeTable;
  integration_token: IntegrationTokenTable;
  webhook_subscription: WebhookSubscriptionTable;
  webhook_delivery: WebhookDeliveryTable;
  workspace_security_policy: WorkspaceSecurityPolicyTable;
  sso_provider: SsoProviderTable;
  sso_auth_state: SsoAuthStateTable;
  saml_assertion_replay: SamlAssertionReplayTable;
  scim_token: ScimTokenTable;
  page_verification: PageVerificationTable;
  audit_event: AuditEventTable;
  page_view_daily: PageViewDailyTable;
  page_view_viewer_daily: PageViewViewerDailyTable;
  page_viewer_history_pref: PageViewerHistoryPrefTable;
  page_view_history: PageViewHistoryTable;
  user_notification_preferences: UserNotificationPreferencesTable;
  workspace_custom_emojis: WorkspaceCustomEmojisTable;
  workspace_translation_configs: WorkspaceTranslationConfigsTable;
  workspace_retention_policy: WorkspaceRetentionPolicyTable;
  published_page: PublishedPageTable;
  export_job: ExportJobTable;
  auth_totp_factor: AuthTotpFactorTable;
  auth_recovery_code: AuthRecoveryCodeTable;
  auth_webauthn_credential: AuthWebauthnCredentialTable;
  auth_mfa_challenge: AuthMfaChallengeTable;
  rag_chunk: RagChunkTable;
  rag_provider_config: RagProviderConfigTable;
  rag_backfill_job: RagBackfillJobTable;
  synced_block_state: SyncedBlockStateTable;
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

export type CollectionRow = Selectable<CollectionTable>;
export type NewCollectionRow = Insertable<CollectionTable>;
export type CollectionUpdate = Updateable<CollectionTable>;

export type PropertyDefRow = Selectable<PropertyDefTable>;
export type NewPropertyDefRow = Insertable<PropertyDefTable>;
export type PropertyDefUpdate = Updateable<PropertyDefTable>;

export type CollectionViewRow = Selectable<CollectionViewTable>;
export type NewCollectionViewRow = Insertable<CollectionViewTable>;
export type CollectionViewUpdate = Updateable<CollectionViewTable>;

export type RelationEdgeRow = Selectable<RelationEdgeTable>;
export type NewRelationEdgeRow = Insertable<RelationEdgeTable>;

export type CollectionTemplateRow = Selectable<CollectionTemplateTable>;
export type NewCollectionTemplateRow = Insertable<CollectionTemplateTable>;

export type UniqueIdSeqRow = Selectable<UniqueIdSeqTable>;
export type UserRow = Selectable<UserTable>;
export type NewUserRow = Insertable<UserTable>;
export type UserUpdate = Updateable<UserTable>;
export type WorkspaceMemberRow = Selectable<WorkspaceMemberTable>;
export type NewWorkspaceMemberRow = Insertable<WorkspaceMemberTable>;
export type WorkspaceMemberUpdate = Updateable<WorkspaceMemberTable>;
export type WorkspaceGroupRow = Selectable<WorkspaceGroupTable>;
export type NewWorkspaceGroupRow = Insertable<WorkspaceGroupTable>;
export type WorkspaceGroupUpdate = Updateable<WorkspaceGroupTable>;
export type WorkspaceGroupMemberRow = Selectable<WorkspaceGroupMemberTable>;
export type TeamspaceMemberRow = Selectable<TeamspaceMemberTable>;
export type GuestInviteRow = Selectable<GuestInviteTable>;
export type NewGuestInviteRow = Insertable<GuestInviteTable>;
export type PermissionRuleRow = Selectable<PermissionRuleTable>;
export type NewPermissionRuleRow = Insertable<PermissionRuleTable>;
export type CommentThreadRow = Selectable<CommentThreadTable>;
export type CommentMessageRow = Selectable<CommentMessageTable>;
export type CommentReactionRow = Selectable<CommentReactionTable>;
export interface ImportJobTable {
  id: string;
  workspace_id: string;
  source: 'notion_api' | 'notion_zip' | 'markdown_vault' | 'html';
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  cursor_state: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  stats: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  parity_report: ColumnType<
    Record<string, unknown> | null,
    Record<string, unknown> | string | null | undefined,
    Record<string, unknown> | string | null
  >;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  started_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  completed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface ImportIdMapTable {
  job_id: string;
  workspace_id: string;
  external_id: string;
  entity_type: string;
  yesson_id: string;
  metadata: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export type PageFollowRow = Selectable<PageFollowTable>;
export type PageActivityRow = Selectable<PageActivityTable>;
export type ImportJobRow = Selectable<ImportJobTable>;
export type NewImportJobRow = Insertable<ImportJobTable>;
export type ImportJobUpdate = Updateable<ImportJobTable>;
export interface AutomationRuleTable {
  id: string;
  workspace_id: string;
  collection_id: string;
  name: string;
  description: ColumnType<string, string | undefined, string>;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  trigger: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string,
    Record<string, unknown> | string
  >;
  actions: ColumnType<unknown[], unknown[] | string | undefined, unknown[] | string>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AutomationRunLogTable {
  id: string;
  workspace_id: string;
  rule_id: ColumnType<string | null, string | null | undefined, string | null>;
  collection_id: string;
  trigger_event_seq: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  trigger_block_id: ColumnType<string | null, string | null | undefined, string | null>;
  source: ColumnType<
    'rule' | 'button_property' | 'button_block',
    'rule' | 'button_property' | 'button_block' | undefined,
    'rule' | 'button_property' | 'button_block'
  >;
  status: ColumnType<
    'running' | 'succeeded' | 'failed' | 'cycle_stopped',
    'running' | 'succeeded' | 'failed' | 'cycle_stopped' | undefined,
    'running' | 'succeeded' | 'failed' | 'cycle_stopped'
  >;
  chain_depth: ColumnType<number, number | undefined, number>;
  visited_pairs: ColumnType<
    Array<{ rule_id: string; block_id: string }>,
    Array<{ rule_id: string; block_id: string }> | string | undefined,
    Array<{ rule_id: string; block_id: string }> | string
  >;
  steps: ColumnType<
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>> | string | undefined,
    Array<Record<string, unknown>> | string
  >;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  actor_id: ColumnType<string | null, string | null | undefined, string | null>;
  started_at: ColumnType<Date, Date | string | undefined, never>;
  completed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export type AutomationRuleRow = Selectable<AutomationRuleTable>;
export type NewAutomationRuleRow = Insertable<AutomationRuleTable>;
export type AutomationRuleUpdate = Updateable<AutomationRuleTable>;
export type AutomationRunLogRow = Selectable<AutomationRunLogTable>;
export type NewAutomationRunLogRow = Insertable<AutomationRunLogTable>;
export type AutomationRunLogUpdate = Updateable<AutomationRunLogTable>;

export type ImportIdMapRow = Selectable<ImportIdMapTable>;
export type NewImportIdMapRow = Insertable<ImportIdMapTable>;

export interface IntegrationAppTable {
  id: string;
  workspace_id: string;
  bot_user_id: string;
  name: string;
  description: ColumnType<string, string | undefined, string>;
  icon_url: ColumnType<string | null, string | null | undefined, string | null>;
  kind: ColumnType<
    'internal' | 'public_oauth',
    'internal' | 'public_oauth' | undefined,
    'internal' | 'public_oauth'
  >;
  capabilities: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface OAuthClientTable {
  id: string;
  workspace_id: string;
  integration_app_id: string;
  client_id: string;
  client_secret_hash: string;
  client_secret_prefix: string;
  redirect_uris: ColumnType<string[], string[] | string | undefined, string[] | string>;
  require_pkce: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface OAuthGrantTable {
  id: string;
  workspace_id: string;
  oauth_client_id: string;
  integration_app_id: string;
  authorized_by_user_id: string;
  scopes: ColumnType<string[], string[] | string | undefined, string[] | string>;
  selected_page_ids: ColumnType<string[], string[] | string | undefined, string[] | string>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface OAuthAuthCodeTable {
  id: string;
  workspace_id: string;
  oauth_client_id: string;
  authorized_by_user_id: string;
  code_hash: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: ColumnType<'S256', 'S256' | undefined, 'S256'>;
  scopes: ColumnType<string[], string[] | string | undefined, string[] | string>;
  selected_page_ids: ColumnType<string[], string[] | string | undefined, string[] | string>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  consumed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  issued_grant_id: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface IntegrationTokenTable {
  id: string;
  workspace_id: string;
  integration_app_id: string;
  oauth_grant_id: ColumnType<string | null, string | null | undefined, string | null>;
  token_type: 'internal_secret' | 'oauth_access' | 'oauth_refresh';
  token_prefix: string;
  token_hash: string;
  scopes: ColumnType<string[], string[] | string | undefined, string[] | string>;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export type IntegrationAppRow = Selectable<IntegrationAppTable>;
export type NewIntegrationAppRow = Insertable<IntegrationAppTable>;
export type IntegrationAppUpdate = Updateable<IntegrationAppTable>;

export type OAuthClientRow = Selectable<OAuthClientTable>;
export type NewOAuthClientRow = Insertable<OAuthClientTable>;
export type OAuthClientUpdate = Updateable<OAuthClientTable>;

export type OAuthGrantRow = Selectable<OAuthGrantTable>;
export type NewOAuthGrantRow = Insertable<OAuthGrantTable>;
export type OAuthGrantUpdate = Updateable<OAuthGrantTable>;

export type OAuthAuthCodeRow = Selectable<OAuthAuthCodeTable>;
export type NewOAuthAuthCodeRow = Insertable<OAuthAuthCodeTable>;

export type IntegrationTokenRow = Selectable<IntegrationTokenTable>;
export type NewIntegrationTokenRow = Insertable<IntegrationTokenTable>;

export interface WebhookSubscriptionTable {
  id: string;
  workspace_id: string;
  integration_app_id: string;
  url: string;
  description: ColumnType<string, string | undefined, string>;
  events: ColumnType<string[], string[] | string | undefined, string[] | string>;
  secret_encrypted: string;
  secret_kid: ColumnType<string | null, string | null | undefined, string | null>;
  secret_prefix: string;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface WebhookDeliveryTable {
  id: string;
  workspace_id: string;
  subscription_id: string;
  integration_app_id: string;
  event_seq: ColumnType<string, string | number | bigint, string | number | bigint>;
  event_type:
    | 'page.created'
    | 'page.updated'
    | 'page.deleted'
    | 'database.row.created'
    | 'database.row.updated'
    | 'comment.created';
  entity_id: string;
  payload: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  status: ColumnType<
    'pending' | 'retrying' | 'succeeded' | 'failed',
    'pending' | 'retrying' | 'succeeded' | 'failed' | undefined,
    'pending' | 'retrying' | 'succeeded' | 'failed'
  >;
  attempt_count: ColumnType<number, number | undefined, number>;
  max_attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: ColumnType<Date, Date | string | undefined, Date | string>;
  last_http_status: ColumnType<number | null, number | null | undefined, number | null>;
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
  last_response_preview: ColumnType<string | null, string | null | undefined, string | null>;
  last_signature: ColumnType<string | null, string | null | undefined, string | null>;
  duration_ms: ColumnType<number | null, number | null | undefined, number | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  delivered_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export type WebhookSubscriptionRow = Selectable<WebhookSubscriptionTable>;
export type NewWebhookSubscriptionRow = Insertable<WebhookSubscriptionTable>;
export type WebhookSubscriptionUpdate = Updateable<WebhookSubscriptionTable>;

export type WebhookDeliveryRow = Selectable<WebhookDeliveryTable>;
export type NewWebhookDeliveryRow = Insertable<WebhookDeliveryTable>;
export type WebhookDeliveryUpdate = Updateable<WebhookDeliveryTable>;

export interface WorkspaceSecurityPolicyTable {
  id: string;
  workspace_id: string;
  security_preset: ColumnType<
    'local_only' | 'low' | 'medium' | 'high' | 'extreme' | null,
    'local_only' | 'low' | 'medium' | 'high' | 'extreme' | null | undefined,
    'local_only' | 'low' | 'medium' | 'high' | 'extreme' | null
  >;
  control_overrides: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  enforce_sso: ColumnType<boolean, boolean | undefined, boolean>;
  owner_break_glass_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  allowed_email_domains: ColumnType<
    Array<Record<string, unknown>>,
    Array<Record<string, unknown>> | string | undefined,
    Array<Record<string, unknown>> | string
  >;
  disable_public_page_sharing: ColumnType<boolean, boolean | undefined, boolean>;
  disable_guest_invites: ColumnType<boolean, boolean | undefined, boolean>;
  disable_export: ColumnType<boolean, boolean | undefined, boolean>;
  disable_duplicate_to_other_workspaces: ColumnType<boolean, boolean | undefined, boolean>;
  updated_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface SsoProviderTable {
  id: string;
  workspace_id: string;
  protocol: 'saml' | 'oidc';
  preset: ColumnType<
    'custom' | 'google_workspace' | 'authentik' | 'keycloak',
    'custom' | 'google_workspace' | 'authentik' | 'keycloak' | undefined,
    'custom' | 'google_workspace' | 'authentik' | 'keycloak'
  >;
  name: string;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  saml_idp_entity_id: ColumnType<string | null, string | null | undefined, string | null>;
  saml_sso_url: ColumnType<string | null, string | null | undefined, string | null>;
  saml_idp_certificate_pem: ColumnType<string | null, string | null | undefined, string | null>;
  saml_metadata_xml: ColumnType<string | null, string | null | undefined, string | null>;
  saml_sp_entity_id: ColumnType<string | null, string | null | undefined, string | null>;
  saml_name_id_format: ColumnType<string | null, string | null | undefined, string | null>;
  saml_want_assertions_signed: ColumnType<boolean, boolean | undefined, boolean>;
  saml_clock_skew_seconds: ColumnType<number, number | undefined, number>;
  oidc_issuer_url: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_client_id: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_client_secret_encrypted: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_client_secret_kid: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_client_secret_prefix: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_authorization_endpoint: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_token_endpoint: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_userinfo_endpoint: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_jwks_uri: ColumnType<string | null, string | null | undefined, string | null>;
  oidc_scopes: ColumnType<string, string | undefined, string>;
  jit_provisioning: ColumnType<boolean, boolean | undefined, boolean>;
  default_role: ColumnType<'member' | 'guest', 'member' | 'guest' | undefined, 'member' | 'guest'>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface SsoAuthStateTable {
  id: string;
  workspace_id: string;
  provider_id: string;
  protocol: 'saml' | 'oidc';
  state_token: string;
  request_id: ColumnType<string | null, string | null | undefined, string | null>;
  nonce: ColumnType<string | null, string | null | undefined, string | null>;
  code_verifier: ColumnType<string | null, string | null | undefined, string | null>;
  redirect_to: ColumnType<string | null, string | null | undefined, string | null>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  consumed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface SamlAssertionReplayTable {
  id: string;
  workspace_id: string;
  provider_id: string;
  assertion_id: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface ScimTokenTable {
  id: string;
  workspace_id: string;
  name: string;
  token_prefix: string;
  token_hash: string;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  last_used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export type WorkspaceSecurityPolicyRow = Selectable<WorkspaceSecurityPolicyTable>;
export type NewWorkspaceSecurityPolicyRow = Insertable<WorkspaceSecurityPolicyTable>;
export type WorkspaceSecurityPolicyUpdate = Updateable<WorkspaceSecurityPolicyTable>;

export type SsoProviderRow = Selectable<SsoProviderTable>;
export type NewSsoProviderRow = Insertable<SsoProviderTable>;
export type SsoProviderUpdate = Updateable<SsoProviderTable>;

export type SsoAuthStateRow = Selectable<SsoAuthStateTable>;
export type NewSsoAuthStateRow = Insertable<SsoAuthStateTable>;

export type SamlAssertionReplayRow = Selectable<SamlAssertionReplayTable>;
export type NewSamlAssertionReplayRow = Insertable<SamlAssertionReplayTable>;

export type ScimTokenRow = Selectable<ScimTokenTable>;
export type NewScimTokenRow = Insertable<ScimTokenTable>;

export interface PageVerificationTable {
  id: string;
  workspace_id: string;
  block_id: string;
  owner_id: string;
  verified_by: ColumnType<string | null, string | null | undefined, string | null>;
  verified_at: ColumnType<Date, Date | string | undefined, Date | string>;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  preset: ColumnType<
    '90_days' | 'custom' | 'indefinite',
    '90_days' | 'custom' | 'indefinite' | undefined,
    '90_days' | 'custom' | 'indefinite'
  >;
  expiry_notified_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AuditEventTable {
  id: string;
  workspace_id: string;
  source_outbox_seq: ColumnType<string | null, string | number | bigint | null | undefined, never>;
  chain_seq: ColumnType<string, string | number | bigint, never>;
  prev_hash: string;
  event_hash: string;
  event_type: string;
  category: string;
  actor_id: ColumnType<string | null, string | null | undefined, never>;
  actor_email: ColumnType<string | null, string | null | undefined, never>;
  target_type: ColumnType<string | null, string | null | undefined, never>;
  target_id: ColumnType<string | null, string | null | undefined, never>;
  ip_address: ColumnType<string | null, string | null | undefined, never>;
  user_agent: ColumnType<string | null, string | null | undefined, never>;
  summary: string;
  metadata: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    never
  >;
  occurred_at: ColumnType<Date, Date | string | undefined, never>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface PageViewDailyTable {
  id: string;
  workspace_id: string;
  block_id: string;
  view_date: ColumnType<Date | string, Date | string, Date | string>;
  view_count: ColumnType<number, number | undefined, number>;
  unique_viewer_count: ColumnType<number, number | undefined, number>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface PageViewViewerDailyTable {
  workspace_id: string;
  block_id: string;
  view_date: ColumnType<Date | string, Date | string, never>;
  viewer_hash: string;
}

export interface WorkspaceRetentionPolicyTable {
  id: string;
  workspace_id: string;
  trash_retention_days: ColumnType<number | null, number | null | undefined, number | null>;
  auto_purge_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  last_purge_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_purge_count: ColumnType<number, number | undefined, number>;
  updated_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export type PageVerificationRow = Selectable<PageVerificationTable>;
export type NewPageVerificationRow = Insertable<PageVerificationTable>;
export type PageVerificationUpdate = Updateable<PageVerificationTable>;

export type AuditEventRow = Selectable<AuditEventTable>;
export type NewAuditEventRow = Insertable<AuditEventTable>;

export type PageViewDailyRow = Selectable<PageViewDailyTable>;
export type NewPageViewDailyRow = Insertable<PageViewDailyTable>;

export type WorkspaceRetentionPolicyRow = Selectable<WorkspaceRetentionPolicyTable>;
export type NewWorkspaceRetentionPolicyRow = Insertable<WorkspaceRetentionPolicyTable>;
export type WorkspaceRetentionPolicyUpdate = Updateable<WorkspaceRetentionPolicyTable>;

export interface PublishedPageTable {
  id: string;
  workspace_id: string;
  block_id: string;
  slug: string;
  is_published: ColumnType<boolean, boolean | undefined, boolean>;
  include_subpages: ColumnType<boolean, boolean | undefined, boolean>;
  allow_editing: ColumnType<boolean, boolean | undefined, boolean>;
  allow_comments: ColumnType<boolean, boolean | undefined, boolean>;
  allow_duplicate_as_template: ColumnType<boolean, boolean | undefined, boolean>;
  allow_search_indexing: ColumnType<boolean, boolean | undefined, boolean>;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  header_config: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  published_by: ColumnType<string | null, string | null | undefined, string | null>;
  published_at: ColumnType<Date, Date | string | undefined, Date | string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface ExportJobTable {
  id: string;
  workspace_id: string;
  scope: 'workspace' | 'page';
  root_block_id: ColumnType<string | null, string | null | undefined, string | null>;
  format: 'markdown_csv' | 'html' | 'pdf';
  include_subpages: ColumnType<boolean, boolean | undefined, boolean>;
  pdf_page_format: ColumnType<'A4' | 'Letter', 'A4' | 'Letter' | undefined, 'A4' | 'Letter'>;
  status: ColumnType<
    'queued' | 'running' | 'completed' | 'failed',
    'queued' | 'running' | 'completed' | 'failed' | undefined,
    'queued' | 'running' | 'completed' | 'failed'
  >;
  progress_percent: ColumnType<number, number | undefined, number>;
  pages_exported: ColumnType<number, number | undefined, number>;
  databases_exported: ColumnType<number, number | undefined, number>;
  assets_bundled: ColumnType<number, number | undefined, number>;
  archive_blob_id: ColumnType<string | null, string | null | undefined, string | null>;
  archive_filename: ColumnType<string | null, string | null | undefined, string | null>;
  archive_byte_size: ColumnType<
    string | number | null,
    string | number | null | undefined,
    string | number | null
  >;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  started_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  completed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export type PublishedPageRow = Selectable<PublishedPageTable>;
export type NewPublishedPageRow = Insertable<PublishedPageTable>;
export type PublishedPageUpdate = Updateable<PublishedPageTable>;

export type ExportJobRow = Selectable<ExportJobTable>;
export type NewExportJobRow = Insertable<ExportJobTable>;
export type ExportJobUpdate = Updateable<ExportJobTable>;

export interface RagChunkTable {
  id: string;
  workspace_id: string;
  page_id: string;
  start_block_uuid: string;
  end_block_uuid: string;
  heading_path: ColumnType<string[], string[] | string | undefined, string[] | string>;
  chunk_index: ColumnType<number, number | undefined, number>;
  content: string;
  content_hash: string;
  token_estimate: ColumnType<number, number | undefined, number>;
  embedding_model: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_dimensions: ColumnType<number | null, number | null | undefined, number | null>;
  embedding: ColumnType<
    string | number[] | null,
    string | number[] | null | undefined,
    string | number[] | null
  >;
  embedded_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface RagProviderConfigTable {
  id: string;
  workspace_id: string;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  vector_store_kind: ColumnType<
    'pgvector' | 'qdrant',
    'pgvector' | 'qdrant' | undefined,
    'pgvector' | 'qdrant'
  >;
  vector_store_url: ColumnType<string | null, string | null | undefined, string | null>;
  vector_store_collection: ColumnType<string | null, string | null | undefined, string | null>;
  vector_store_api_key_encrypted: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  vector_store_api_key_kid: ColumnType<string | null, string | null | undefined, string | null>;
  vector_store_api_key_prefix: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_mode: ColumnType<
    'disabled' | 'local_openai_compatible' | 'byo_external',
    'disabled' | 'local_openai_compatible' | 'byo_external' | undefined,
    'disabled' | 'local_openai_compatible' | 'byo_external'
  >;
  embedding_base_url: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_model: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_dimensions: ColumnType<number | null, number | null | undefined, number | null>;
  embedding_api_key_encrypted: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_api_key_kid: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_api_key_prefix: ColumnType<string | null, string | null | undefined, string | null>;
  rerank_mode: ColumnType<
    'disabled' | 'local_openai_compatible' | 'byo_external',
    'disabled' | 'local_openai_compatible' | 'byo_external' | undefined,
    'disabled' | 'local_openai_compatible' | 'byo_external'
  >;
  rerank_base_url: ColumnType<string | null, string | null | undefined, string | null>;
  rerank_model: ColumnType<string | null, string | null | undefined, string | null>;
  rerank_api_key_encrypted: ColumnType<string | null, string | null | undefined, string | null>;
  rerank_api_key_kid: ColumnType<string | null, string | null | undefined, string | null>;
  rerank_api_key_prefix: ColumnType<string | null, string | null | undefined, string | null>;
  egress_policy: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  updated_by: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface RagBackfillJobTable {
  id: string;
  workspace_id: string;
  status: ColumnType<
    'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled',
    'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | undefined,
    'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'
  >;
  trigger: ColumnType<
    'manual' | 'provider_change' | 'dimension_change' | 'reindex_workspace',
    'manual' | 'provider_change' | 'dimension_change' | 'reindex_workspace' | undefined,
    'manual' | 'provider_change' | 'dimension_change' | 'reindex_workspace'
  >;
  embedding_model: ColumnType<string | null, string | null | undefined, string | null>;
  embedding_dimensions: ColumnType<number | null, number | null | undefined, number | null>;
  rate_limit_rpm: ColumnType<number, number | undefined, number>;
  cursor_state: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  telemetry: ColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string | undefined,
    Record<string, unknown> | string
  >;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  created_by: ColumnType<string | null, string | null | undefined, string | null>;
  started_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  paused_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  completed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export type RagChunkRow = Selectable<RagChunkTable>;
export type NewRagChunkRow = Insertable<RagChunkTable>;
export type RagChunkUpdate = Updateable<RagChunkTable>;

export type RagProviderConfigRow = Selectable<RagProviderConfigTable>;
export type NewRagProviderConfigRow = Insertable<RagProviderConfigTable>;
export type RagProviderConfigUpdate = Updateable<RagProviderConfigTable>;

export type RagBackfillJobRow = Selectable<RagBackfillJobTable>;
export type NewRagBackfillJobRow = Insertable<RagBackfillJobTable>;
export type RagBackfillJobUpdate = Updateable<RagBackfillJobTable>;
