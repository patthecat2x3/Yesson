import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';
import {
  OAuthAuthorizationServerMetadataSchema,
  RetrievalBlockWindowResponseSchema,
  RetrievalCitedChunkSchema,
  RetrievalGraphBacklinkSchema,
  RetrievalGraphNodeSchema,
  RetrievalGraphResponseSchema,
  RetrievalOutlineChildPageSchema,
  RetrievalOutlineHeadingSchema,
  RetrievalPageOutlineResponseSchema,
  RetrievalProvenanceEnvelopeSchema,
  RetrievalSearchHitSchema,
  RetrievalSearchRequestSchema,
  RetrievalSearchResponseSchema,
  RetrievalWindowBlockRelationSchema,
  RetrievalWindowBlockSchema,
} from './retrieval.js';
import {
  ControlRagBackfillRequestSchema,
  RagBackfillCursorSchema,
  RagBackfillJobListResponseSchema,
  RagBackfillJobSchema,
  RagBackfillJobStatusSchema,
  RagBackfillTelemetrySchema,
  RagBackfillTriggerSchema,
  RagChunkCitationSchema,
  RagChunkItemSchema,
  RagChunkListResponseSchema,
  RagChunkUpdateRequestSchema,
  RagEgressPolicySchema,
  RagEmbeddingProviderModeSchema,
  RagMatchSourceSchema,
  RagProviderConfigSchema,
  RagRerankProviderModeSchema,
  RagRetrievalFilterSchema,
  RagRetrievalModeSchema,
  RagRetrievalProvenanceSchema,
  RagRetrieveRequestSchema,
  RagRetrieveResponseSchema,
  RagScoredChunkSchema,
  RagVectorStoreKindSchema,
  StartRagBackfillRequestSchema,
  UpdateRagProviderConfigRequestSchema,
} from './rag.js';
import {
  TestTranslationConnectionRequestSchema,
  TestTranslationConnectionResponseSchema,
  TranslateContentRequestSchema,
  TranslateContentResponseSchema,
  UpdateWorkspaceTranslationConfigRequestSchema,
  WorkspaceTranslationConfigSchema,
} from './translation.js';
import {
  PageAnalyticsResponseSchema,
  RecordPageViewRequestSchema,
  RecordPageViewResponseSchema,
  WorkspaceAnalyticsResponseSchema,
} from './analytics.js';
import {
  AuditChainVerificationResponseSchema,
  AuditEventSchema,
  AuditLogListResponseSchema,
  AuditLogProcessResponseSchema,
  AuditLogQuerySchema,
} from './audit.js';
import {
  RunTrashRetentionPurgeResponseSchema,
  UpdateWorkspaceRetentionPolicyRequestSchema,
  WorkspaceRetentionPolicySchema,
} from './retention.js';
import {
  TeamspaceMemberDetailListResponseSchema,
  TeamspaceMemberDetailSchema,
  UpdateTeamspaceMemberRoleRequestSchema,
} from './teamspaces.js';
import {
  PageVerificationResponseSchema,
  PageVerificationSchema,
  ProcessVerificationExpiryResponseSchema,
  VerifyPageRequestSchema,
} from './wiki.js';
import {
  CreateHostBackupRequestSchema,
  CreateHostBackupResponseSchema,
  DeleteRcloneRemoteResponseSchema,
  GDriveConfigResponseSchema,
  GDriveTestResultSchema,
  HostBackupListResponseSchema,
  HostDrConfigResponseSchema,
  HostDrScheduleConfigSchema,
  HostModeSwitchExecuteRequestSchema,
  HostModeSwitchExecuteResponseSchema,
  HostModeSwitchPlanRequestSchema,
  HostModeSwitchPlanResponseSchema,
  HostNetworkDiagnosticsResponseSchema,
  HostRestoreDrillListResponseSchema,
  HostRestoreDrillReportSchema,
  HostStatusResponseSchema,
  HostUpdatesCheckResponseSchema,
  HostUpgradeStatusResponseSchema,
  PrepareHostUpgradeRequestSchema,
  PrepareHostUpgradeResponseSchema,
  RcloneRemoteSummarySchema,
  RcloneRemoteTestResponseSchema,
  RollbackHostUpgradeRequestSchema,
  RollbackHostUpgradeResponseSchema,
  RunRestoreDrillRequestSchema,
  StartStorageMigrationRequestSchema,
  StorageCutoverRequestSchema,
  StorageCutoverResponseSchema,
  StorageMigrationJobSchema,
  StorageMigrationListResponseSchema,
  TestGDriveConnectivityRequestSchema,
  UpdateHostDrScheduleRequestSchema,
  UpsertGDriveConfigRequestSchema,
  UpsertRcloneRemoteRequestSchema,
} from './hosting.js';
import {
  BootstrapStatusResponseSchema,
  CreateScimTokenRequestSchema,
  CreateScimTokenResponseSchema,
  CreateSsoProviderRequestSchema,
  EffectiveSecurityPolicySchema,
  InstanceBootstrapRequestSchema,
  InstanceBootstrapResponseSchema,
  InstanceSecurityConfigFileSchema,
  InstanceSecurityConfigSnapshotSchema,
  ParseSamlMetadataRequestSchema,
  ParseSamlMetadataResponseSchema,
  ResolvedSecurityControlSchema,
  ResolvedSecurityProfileSchema,
  RouteSecurityClassificationSchema,
  ScimErrorSchema,
  ScimGroupSchema,
  ScimListResponseSchema,
  ScimPatchRequestSchema,
  ScimTokenListResponseSchema,
  ScimUserSchema,
  SecurityExposureWarningSchema,
  SecurityPolicySourceSchema,
  SecurityPresetSchema,
  SecurityProfileControlsSchema,
  SsoDiscoverRequestSchema,
  SsoDiscoverResponseSchema,
  SsoInitiateRequestSchema,
  SsoInitiateResponseSchema,
  SsoProviderListResponseSchema,
  SsoProviderSchema,
  UpdateInstanceSecurityConfigRequestSchema,
  UpdateSsoProviderRequestSchema,
  UpdateWorkspaceSecurityPolicyRequestSchema,
  WorkspaceBootstrapAdminRequestSchema,
  WorkspaceBootstrapAdminResponseSchema,
  WorkspaceSecurityPolicySchema,
} from './security.js';
import {
  AutomationRuleListResponseSchema,
  AutomationRuleSchema,
  AutomationRunLogListResponseSchema,
  AutomationRunLogSchema,
  ButtonExecutionResponseSchema,
  CreateAutomationRuleRequestSchema,
  ExecuteButtonBlockRequestSchema,
  ExecuteButtonPropertyRequestSchema,
  ProcessAutomationsRequestSchema,
  ProcessAutomationsResponseSchema,
  UpdateAutomationRuleRequestSchema,
} from './automations.js';
import {
  InstallSystemTemplateRequestSchema,
  InstallSystemTemplateResponseSchema,
  MyTasksResponseSchema,
  SystemTemplateCatalogResponseSchema,
  UpdateTasksConfigRequestSchema,
} from './system-templates.js';
import {
  BlockListResponseSchema,
  BlockMutationWorkspaceBodySchema,
  BlockProjectionSchema,
  BlockSchema,
  CreatePageRequestSchema,
  CreateSnapshotRequestSchema,
  CreateWorkspaceRequestSchema,
  DuplicatePageRequestSchema,
  LinkSchema,
  MoveBlockRequestSchema,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  PageSnapshotSummarySchema,
  PermanentDeleteResponseSchema,
  RestoreSnapshotRequestSchema,
  RestoreSnapshotResponseSchema,
  UpdatePageRequestSchema,
  WorkspaceSchema,
} from './blocks.js';
import {
  CommentAnchorTypeSchema,
  CommentAttachmentSchema,
  CommentMessageSchema,
  CommentReactionGroupSchema,
  CommentReactionSchema,
  CommentThreadSchema,
  CommentThreadStatusSchema,
  CreateCommentReplyRequestSchema,
  CreateCommentThreadRequestSchema,
  ListCommentThreadsResponseSchema,
  ResolveCommentThreadRequestSchema,
  ToggleCommentReactionRequestSchema,
  ToggleCommentReactionResponseSchema,
  UpdateCommentMessageRequestSchema,
} from './comments.js';
import {
  PageActivityCategorySchema,
  PageActivityItemSchema,
  PageFollowStatusSchema,
  PageUpdatesResponseSchema,
  ProcessNotificationsResponseSchema,
  RecordSuggestionEventRequestSchema,
  SendEmailDigestResponseSchema,
  SuggestionActionSchema,
  TogglePageFollowRequestSchema,
} from './updates.js';
import {
  ExportMirrorRequestSchema,
  ExportMirrorResultSchema,
  ImportEntityTypeSchema,
  ImportJobListResponseSchema,
  ImportJobPhaseSchema,
  ImportJobSchema,
  ImportJobStatusSchema,
  ImportProgressStatsSchema,
  ImportSourceSchema,
  MarkdownVaultFileInputSchema,
  ParityFormulaCheckSchema,
  ParityPageSummarySchema,
  ParityReportSchema,
  ParitySkippedBlockSchema,
  ParityWarningSchema,
  ResumeNotionApiImportRequestSchema,
  StartHtmlImportRequestSchema,
  StartMarkdownVaultImportRequestSchema,
  StartNotionApiImportRequestSchema,
  StartNotionZipImportRequestSchema,
} from './portability.js';
import {
  ChartAggregateRequestSchema,
  ChartAggregateResponseSchema,
  ChartAggregationFnSchema,
  ChartBucketSchema,
  ChartColorPaletteSchema,
  ChartDateBucketSchema,
  ChartSeriesDefSchema,
  ChartSortBySchema,
  ChartTypeSchema,
  CustomViewConfigSchema,
  CustomViewEditorModeSchema,
  CustomViewTemplateIdSchema,
  DashboardChartWidgetConfigSchema,
  DashboardEmbeddedViewTypeSchema,
  DashboardKpiAggregationSchema,
  DashboardKpiConfigSchema,
  DashboardLinkedViewConfigSchema,
  DashboardViewConfigSchema,
  DashboardWidgetKindSchema,
  DashboardWidgetSchema,
  FormQuestionSchema,
  FormSubmitRequestSchema,
  FormSubmitResponseSchema,
  FormViewConfigSchema,
  PublicFormMetaResponseSchema,
  PublicFormQuestionSchema,
} from './database-views.js';
import {
  DependenciesConfigSchema,
  DependencyShiftEntrySchema,
  DependencyShiftModeSchema,
  EnableDependenciesRequestSchema,
  EnableSubItemsRequestSchema,
  PageLayoutConfigSchema,
  PageLayoutSectionSchema,
  PageLayoutSidePanelModuleSchema,
  RecurrenceFrequencySchema,
  SubItemsConfigSchema,
  TemplateRecurrenceSchema,
  UpdateDependenciesConfigRequestSchema,
  UpdatePageLayoutRequestSchema,
  UpdateTemplateRecurrenceRequestSchema,
} from './database-advanced.js';
import { ApiErrorEnvelopeSchema } from './errors.js';
import {
  CreateWebhookSubscriptionRequestSchema,
  CreateWebhookSubscriptionResponseSchema,
  ProcessWebhooksRequestSchema,
  ProcessWebhooksResponseSchema,
  RotateWebhookSecretResponseSchema,
  UpdateWebhookSubscriptionRequestSchema,
  WebhookDeliveryListResponseSchema,
  WebhookDeliverySchema,
  WebhookSubscriptionListResponseSchema,
  WebhookSubscriptionSchema,
} from './webhooks.js';
import {
  BacklinkItemSchema,
  BacklinksDisplayModeSchema,
  BacklinksResponseSchema,
  GraphDirectionSchema,
  GraphEdgeSchema,
  GraphNodeSchema,
  GraphNodeTypeSchema,
  GraphQuerySchema,
  GraphResponseSchema,
  GraphStatsSchema,
} from './graph.js';
import {
  CreateInboxNotificationRequestSchema,
  CreateReminderRequestSchema,
  InboxFilterSchema,
  InboxNotificationListResponseSchema,
  InboxNotificationSchema,
  ProcessDueRemindersResponseSchema,
  ReminderListResponseSchema,
  ReminderSchema,
  UpdateInboxNotificationRequestSchema,
  UpdateReminderRequestSchema,
} from './inbox.js';
import {
  CreateWorkspaceCustomEmojiRequestSchema,
  WorkspaceCustomEmojiListResponseSchema,
  WorkspaceCustomEmojiSchema,
} from './emojis.js';
import {
  NotificationPreferencesSchema,
  UpdateNotificationPreferencesRequestSchema,
} from './notifications.js';
import {
  BlobAssetSchema,
  OEmbedMetadataSchema,
  UnfurlRequestSchema,
  UnfurlResponseSchema,
} from './media.js';
import { PaginationQuerySchema } from './pagination.js';
import {
  BulkExportJobListResponseSchema,
  BulkExportJobSchema,
  CreateBulkExportRequestSchema,
  SinglePagePdfExportRequestSchema,
} from './portability.js';
import {
  DuplicatePublicPageRequestSchema,
  DuplicatePublicPageResponseSchema,
  EditPublicPageContentRequestSchema,
  PublicCommentRequestSchema,
  PublicPageViewResponseSchema,
  PublicSubtreeSearchResponseSchema,
  PublishPageRequestSchema,
  PublishedPageListResponseSchema,
  PublishedPageSchema,
} from './publish.js';
import { HealthResponseSchema, MetaResponseSchema } from './routes.js';
import {
  SearchBlockTypeSchema,
  SearchPropertyFilterSchema,
  SearchQuerySchema,
  SearchResponseSchema,
  SearchResultItemSchema,
  SearchSortSchema,
} from './search.js';
import {
  CreateTeamspaceRequestSchema,
  TeamspaceListResponseSchema,
  TeamspaceMutationWorkspaceBodySchema,
  TeamspaceSchema,
  TeamspaceVisibilitySchema,
  UpdateTeamspaceRequestSchema,
} from './teamspaces.js';
import {
  DatePropertyValueSchema,
  FileMediaValueItemSchema,
  FormulaPropertyConfigSchema,
  NumberPropertyConfigSchema,
  PersonValueItemSchema,
  PlacePropertyValueSchema,
  PropertyTypeSchema,
  RelationPropertyConfigSchema,
  RollupPropertyConfigSchema,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
  UniqueIdPropertyConfigSchema,
  UniqueIdPropertyValueSchema,
} from './database-properties.js';
import {
  DatabaseFilterSchema,
  DatabaseGroupBySchema,
  DatabaseQueryRequestSchema,
  DatabaseQueryResponseSchema,
  DatabaseSortSchema,
  FilterConditionSchema,
  FilterOperatorSchema,
  QueryGroupBucketSchema,
  SummaryCalculationSchema,
} from './database-query.js';
import {
  CsvExportRequestSchema,
  CsvImportColumnMappingSchema,
  CsvImportPreviewColumnSchema,
  CsvImportPreviewRequestSchema,
  CsvImportPreviewResponseSchema,
  CsvImportRequestSchema,
  CsvImportResponseSchema,
  CsvMergeColumnMappingSchema,
  CsvMergeRequestSchema,
  CsvMergeResponseSchema,
} from './database-csv.js';
import {
  AcceptGuestInviteRequestSchema,
  AddTeamspaceMemberRequestSchema,
  AddWorkspaceGroupMemberRequestSchema,
  AddWorkspaceMemberRequestSchema,
  InviteWorkspaceMemberRequestSchema,
  UpdateCurrentUserProfileRequestSchema,
  AuthSessionInfoSchema,
  AuthSessionResponseSchema,
  CreateGuestInviteRequestSchema,
  CreateWorkspaceGroupRequestSchema,
  DeletePasskeyResponseSchema,
  GoogleOidcSignInRequestSchema,
  GuestInviteListResponseSchema,
  GuestInviteSchema,
  GuestInviteStatusSchema,
  ListSessionsResponseSchema,
  MfaStatusResponseSchema,
  PasskeyAuthVerifyRequestSchema,
  PasskeyAuthVerifyResponseSchema,
  PasskeyChallengeOptionsResponseSchema,
  PasskeyListResponseSchema,
  PasskeyRegisterVerifyRequestSchema,
  PasskeySummarySchema,
  PasswordResetConfirmRequestSchema,
  PasswordResetRequestSchema,
  RecoveryCodesResponseSchema,
  RecoveryCodeVerifyRequestSchema,
  RecoveryCodeVerifyResponseSchema,
  RevokeAllSessionsRequestSchema,
  RevokeAllSessionsResponseSchema,
  RevokeSessionResponseSchema,
  SessionSummarySchema,
  SignInEmailRequestSchema,
  SignUpEmailRequestSchema,
  TeamspaceMemberRoleSchema,
  TeamspaceMemberSchema,
  TotpCodeRequestSchema,
  TotpDisableResponseSchema,
  TotpEnrollResponseSchema,
  TotpVerifyResponseSchema,
  UpdateWorkspaceGroupRequestSchema,
  UpdateWorkspaceMemberRequestSchema,
  UserSchema,
  WorkspaceGroupListResponseSchema,
  WorkspaceGroupMemberListResponseSchema,
  WorkspaceGroupMemberSchema,
  WorkspaceGroupSchema,
  WorkspaceMemberListResponseSchema,
  WorkspaceMemberSchema,
  WorkspaceRoleSchema,
} from './identity.js';
import {
  EffectivePermissionCapabilitiesSchema,
  EffectivePermissionLevelSchema,
  EffectivePermissionResponseSchema,
  PermissionActionSchema,
  PermissionLevelSchema,
  PermissionRuleListResponseSchema,
  PermissionRuleSchema,
  PermissionSubjectTypeSchema,
  UpdateRestrictAccessRequestSchema,
  UpsertPermissionRuleRequestSchema,
} from './permissions.js';
import {
  GeneralAccessModeSchema,
  ShareEntrySchema,
  ShareGeneralAccessSchema,
  ShareInviteRequestSchema,
  ShareInviteResultSchema,
  ShareSnapshotSchema,
  UpdateGeneralAccessRequestSchema,
} from './sharing.js';
import {
  AddPropertyRequestSchema,
  ChangePropertyTypeRequestSchema,
  ChangePropertyTypeResponseSchema,
  CollectionDetailSchema,
  CollectionListResponseSchema,
  CollectionSchema,
  CollectionTemplateSchema,
  CollectionViewSchema,
  CollectionViewTypeSchema,
  CreateCollectionRequestSchema,
  CreateCollectionViewRequestSchema,
  CreateDatabaseRowRequestSchema,
  DatabaseRowListResponseSchema,
  DatabaseRowSchema,
  DeleteDatabaseResourceResponseSchema,
  PropertyDefSchema,
  UpdateCollectionRequestSchema,
  UpdateCollectionViewRequestSchema,
  UpdateDatabaseRowRequestSchema,
  UpdatePropertyRequestSchema,
} from './databases.js';
import {
  ConnectPageIntegrationRequestSchema,
  CreateIntegrationRequestSchema,
  CreateIntegrationResponseSchema,
  IntegrationAppSchema,
  IntegrationListResponseSchema,
  OAuthAuthorizeRequestSchema,
  OAuthAuthorizeResponseSchema,
  OAuthRevokeRequestSchema,
  OAuthTokenRequestSchema,
  OAuthTokenResponseSchema,
  PageConnectionsListResponseSchema,
  RotateIntegrationSecretResponseSchema,
  UpdateIntegrationRequestSchema,
} from './integrations.js';
import {
  NotionAppendBlockChildrenRequestSchema,
  NotionBlockSchema,
  NotionCommentSchema,
  NotionCreateCommentRequestSchema,
  NotionCreateDatabaseRequestSchema,
  NotionCreatePageRequestSchema,
  NotionDataSourceSchema,
  NotionDatabaseSchema,
  NotionErrorEnvelopeSchema,
  NotionListResponseSchema,
  NotionMovePageRequestSchema,
  NotionPageSchema,
  NotionQueryDatabaseRequestSchema,
  NotionSearchRequestSchema,
  NotionUpdateDatabaseRequestSchema,
  NotionUpdatePageRequestSchema,
  NotionUserSchema,
} from './public-api.js';

export interface OpenApiOptions {
  version?: string;
  serverUrl?: string;
}

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: Array<{ url: string; description?: string }>;
  paths?: Record<string, Record<string, unknown>>;
  components?: Record<string, unknown>;
}

export function buildOpenApiDocument(options: OpenApiOptions = {}): OpenApiDocument {
  const registry = new OpenAPIRegistry();

  registry.register('ApiErrorEnvelope', ApiErrorEnvelopeSchema);
  registry.register('PaginationQuery', PaginationQuerySchema);
  registry.register('HealthResponse', HealthResponseSchema);
  registry.register('MetaResponse', MetaResponseSchema);
  registry.register('Workspace', WorkspaceSchema);
  registry.register('CreateWorkspaceRequest', CreateWorkspaceRequestSchema);
  registry.register('Block', BlockSchema);
  registry.register('CreatePageRequest', CreatePageRequestSchema);
  registry.register('UpdatePageRequest', UpdatePageRequestSchema);
  registry.register('MoveBlockRequest', MoveBlockRequestSchema);
  registry.register('BlockListResponse', BlockListResponseSchema);
  registry.register('PermanentDeleteResponse', PermanentDeleteResponseSchema);
  registry.register('BlockProjection', BlockProjectionSchema);
  registry.register('Link', LinkSchema);
  registry.register('BlobAsset', BlobAssetSchema);
  registry.register('OEmbedMetadata', OEmbedMetadataSchema);
  registry.register('UnfurlRequest', UnfurlRequestSchema);
  registry.register('UnfurlResponse', UnfurlResponseSchema);
  registry.register('DuplicatePageRequest', DuplicatePageRequestSchema);
  registry.register('PageSnapshotSummary', PageSnapshotSummarySchema);
  registry.register('PageSnapshotDetail', PageSnapshotDetailSchema);
  registry.register('PageSnapshotListResponse', PageSnapshotListResponseSchema);
  registry.register('CreateSnapshotRequest', CreateSnapshotRequestSchema);
  registry.register('RestoreSnapshotRequest', RestoreSnapshotRequestSchema);
  registry.register('RestoreSnapshotResponse', RestoreSnapshotResponseSchema);
  registry.register('SearchSort', SearchSortSchema);
  registry.register('SearchBlockType', SearchBlockTypeSchema);
  registry.register('SearchPropertyFilter', SearchPropertyFilterSchema);
  registry.register('SearchQuery', SearchQuerySchema);
  registry.register('SearchResultItem', SearchResultItemSchema);
  registry.register('SearchResponse', SearchResponseSchema);
  registry.register('RagVectorStoreKind', RagVectorStoreKindSchema);
  registry.register('RagEmbeddingProviderMode', RagEmbeddingProviderModeSchema);
  registry.register('RagRerankProviderMode', RagRerankProviderModeSchema);
  registry.register('RagRetrievalMode', RagRetrievalModeSchema);
  registry.register('RagMatchSource', RagMatchSourceSchema);
  registry.register('RagBackfillJobStatus', RagBackfillJobStatusSchema);
  registry.register('RagBackfillTrigger', RagBackfillTriggerSchema);
  registry.register('RagEgressPolicy', RagEgressPolicySchema);
  registry.register('RagProviderConfig', RagProviderConfigSchema);
  registry.register('UpdateRagProviderConfigRequest', UpdateRagProviderConfigRequestSchema);
  registry.register('RagChunkCitation', RagChunkCitationSchema);
  registry.register('RagScoredChunk', RagScoredChunkSchema);
  registry.register('RagRetrievalFilter', RagRetrievalFilterSchema);
  registry.register('RagRetrieveRequest', RagRetrieveRequestSchema);
  registry.register('RagRetrievalProvenance', RagRetrievalProvenanceSchema);
  registry.register('RagRetrieveResponse', RagRetrieveResponseSchema);
  registry.register('RagBackfillCursor', RagBackfillCursorSchema);
  registry.register('RagBackfillTelemetry', RagBackfillTelemetrySchema);
  registry.register('RagBackfillJob', RagBackfillJobSchema);
  registry.register('StartRagBackfillRequest', StartRagBackfillRequestSchema);
  registry.register('ControlRagBackfillRequest', ControlRagBackfillRequestSchema);
  registry.register('RagBackfillJobListResponse', RagBackfillJobListResponseSchema);
  registry.register('RagChunkItem', RagChunkItemSchema);
  registry.register('RagChunkListResponse', RagChunkListResponseSchema);
  registry.register('RagChunkUpdateRequest', RagChunkUpdateRequestSchema);
  registry.register('Reminder', ReminderSchema);
  registry.register('CreateReminderRequest', CreateReminderRequestSchema);
  registry.register('UpdateReminderRequest', UpdateReminderRequestSchema);
  registry.register('ReminderListResponse', ReminderListResponseSchema);
  registry.register('InboxFilter', InboxFilterSchema);
  registry.register('InboxNotification', InboxNotificationSchema);
  registry.register('CreateInboxNotificationRequest', CreateInboxNotificationRequestSchema);
  registry.register('UpdateInboxNotificationRequest', UpdateInboxNotificationRequestSchema);
  registry.register('InboxNotificationListResponse', InboxNotificationListResponseSchema);
  registry.register('ProcessDueRemindersResponse', ProcessDueRemindersResponseSchema);
  registry.register('TeamspaceVisibility', TeamspaceVisibilitySchema);
  registry.register('Teamspace', TeamspaceSchema);
  registry.register('CreateTeamspaceRequest', CreateTeamspaceRequestSchema);
  registry.register('UpdateTeamspaceRequest', UpdateTeamspaceRequestSchema);
  registry.register('TeamspaceMutationWorkspaceBody', TeamspaceMutationWorkspaceBodySchema);
  registry.register('TeamspaceListResponse', TeamspaceListResponseSchema);
  registry.register('BacklinksDisplayMode', BacklinksDisplayModeSchema);
  registry.register('BacklinkItem', BacklinkItemSchema);
  registry.register('BacklinksResponse', BacklinksResponseSchema);
  registry.register('GraphDirection', GraphDirectionSchema);
  registry.register('GraphNodeType', GraphNodeTypeSchema);
  registry.register('GraphQuery', GraphQuerySchema);
  registry.register('GraphNode', GraphNodeSchema);
  registry.register('GraphEdge', GraphEdgeSchema);
  registry.register('GraphStats', GraphStatsSchema);
  registry.register('GraphResponse', GraphResponseSchema);
  registry.register('FilterOperator', FilterOperatorSchema);
  registry.register('FilterCondition', FilterConditionSchema);
  registry.register('DatabaseFilter', DatabaseFilterSchema);
  registry.register('DatabaseSort', DatabaseSortSchema);
  registry.register('DatabaseGroupBy', DatabaseGroupBySchema);
  registry.register('SummaryCalculation', SummaryCalculationSchema);
  registry.register('QueryGroupBucket', QueryGroupBucketSchema);
  registry.register('DatabaseQueryRequest', DatabaseQueryRequestSchema);
  registry.register('DatabaseQueryResponse', DatabaseQueryResponseSchema);
  registry.register('CsvImportColumnMapping', CsvImportColumnMappingSchema);
  registry.register('CsvImportPreviewColumn', CsvImportPreviewColumnSchema);
  registry.register('CsvImportPreviewRequest', CsvImportPreviewRequestSchema);
  registry.register('CsvImportPreviewResponse', CsvImportPreviewResponseSchema);
  registry.register('CsvImportRequest', CsvImportRequestSchema);
  registry.register('CsvImportResponse', CsvImportResponseSchema);
  registry.register('CsvMergeColumnMapping', CsvMergeColumnMappingSchema);
  registry.register('CsvMergeRequest', CsvMergeRequestSchema);
  registry.register('CsvMergeResponse', CsvMergeResponseSchema);
  registry.register('CsvExportRequest', CsvExportRequestSchema);

  registry.registerPath({
    method: 'get',
    path: '/health',
    summary: 'Service health check',
    description: 'Returns server liveness and dependency health status.',
    tags: ['System'],
    responses: {
      200: {
        description: 'Service is healthy or degraded',
        content: {
          'application/json': {
            schema: HealthResponseSchema,
          },
        },
      },
      503: {
        description: 'Service unavailable',
        content: {
          'application/json': {
            schema: ApiErrorEnvelopeSchema,
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/meta',
    summary: 'Server metadata and capabilities',
    description: 'Returns Yesson server version, API contract version, and enabled capabilities.',
    tags: ['System'],
    responses: {
      200: {
        description: 'Server metadata',
        content: {
          'application/json': {
            schema: MetaResponseSchema,
          },
        },
      },
      500: {
        description: 'Internal server error',
        content: {
          'application/json': {
            schema: ApiErrorEnvelopeSchema,
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages',
    summary: 'Create a page or block',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: CreatePageRequestSchema },
        },
      },
    },
    responses: {
      201: {
        description: 'Created page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/pages/{id}',
    summary: 'Get page metadata',
    tags: ['Internal Blocks'],
    responses: {
      200: {
        description: 'Page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/internal/pages/{id}',
    summary: 'Update page metadata or settings',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: UpdatePageRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/move',
    summary: 'Move or reorder a block using fractional indexing',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: MoveBlockRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Moved block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/trash',
    summary: 'Soft-delete a block and its subtree to Trash',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: BlockMutationWorkspaceBodySchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Soft-deleted block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blocks/{id}/restore',
    summary: 'Restore a block and its subtree from Trash',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: {
          'application/json': { schema: BlockMutationWorkspaceBodySchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Restored block metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/internal/blocks/{id}',
    summary: 'Permanently delete a block',
    tags: ['Internal Blocks'],
    responses: {
      200: {
        description: 'Block permanently deleted',
        content: { 'application/json': { schema: PermanentDeleteResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/blobs',
    summary: 'Stream-upload a media/file asset to BlobStore with SHA-256 deduplication',
    tags: ['Internal Media'],
    responses: {
      201: {
        description: 'Uploaded blob asset metadata',
        content: { 'application/json': { schema: BlobAssetSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/blobs/{id}',
    summary: 'Safely serve a blob asset with Range, ETag, and CSP/Content-Disposition headers',
    tags: ['Internal Media'],
    responses: {
      200: {
        description: 'Full blob content stream',
      },
      206: {
        description: 'Partial blob content stream (HTTP Range)',
      },
      304: {
        description: 'Not modified (ETag match)',
      },
      404: {
        description: 'Blob asset not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/unfurl',
    summary: 'SSRF-hardened OpenGraph & oEmbed URL unfurler',
    tags: ['Internal Media'],
    request: {
      body: {
        content: {
          'application/json': { schema: UnfurlRequestSchema },
        },
      },
    },
    responses: {
      200: {
        description: 'Unfurled URL metadata',
        content: { 'application/json': { schema: UnfurlResponseSchema } },
      },
      400: {
        description: 'Invalid or SSRF-blocked URL',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages/{id}/duplicate',
    summary: 'Duplicate a page including its Yjs content',
    tags: ['Internal Blocks'],
    request: {
      body: {
        content: { 'application/json': { schema: DuplicatePageRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Duplicated page metadata',
        content: { 'application/json': { schema: BlockSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/pages/{id}/snapshots',
    summary: 'List unlimited version history snapshots for a page',
    tags: ['Internal History'],
    responses: {
      200: {
        description: 'List of page snapshots (unlimited history)',
        content: { 'application/json': { schema: PageSnapshotListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/pages/{id}/snapshots/{snapshotId}/restore',
    summary: 'Restore a page to a historical snapshot with pre-restore checkpoint',
    tags: ['Internal History'],
    request: {
      body: {
        content: { 'application/json': { schema: RestoreSnapshotRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Restored snapshot confirmation',
        content: { 'application/json': { schema: RestoreSnapshotResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/search',
    summary: 'Search workspace pages and blocks (FTS + pg_trgm + unaccent, zero AI)',
    tags: ['Internal Search'],
    request: {
      body: {
        content: { 'application/json': { schema: SearchQuerySchema } },
      },
    },
    responses: {
      200: {
        description: 'Ranked search results',
        content: { 'application/json': { schema: SearchResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/reminders',
    summary: 'List reminders for a workspace/user',
    tags: ['Internal Inbox'],
    responses: {
      200: {
        description: 'Reminders list',
        content: { 'application/json': { schema: ReminderListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/reminders',
    summary: 'Schedule a reminder',
    tags: ['Internal Inbox'],
    request: {
      body: {
        content: { 'application/json': { schema: CreateReminderRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Scheduled reminder',
        content: { 'application/json': { schema: ReminderSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/internal/inbox',
    summary: 'List Inbox notifications (Unread/All/Archived)',
    tags: ['Internal Inbox'],
    responses: {
      200: {
        description: 'Inbox notifications list and unread count',
        content: { 'application/json': { schema: InboxNotificationListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/internal/inbox/{id}',
    summary: 'Mark an Inbox notification read/unread or archived/unarchived',
    tags: ['Internal Inbox'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateInboxNotificationRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated notification',
        content: { 'application/json': { schema: InboxNotificationSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/graph',
    summary: 'Query permission-filtered Global or Local Knowledge Graph (nodes & typed edges)',
    tags: ['Graph View'],
    responses: {
      200: {
        description: 'Permission-filtered graph nodes and edges',
        content: { 'application/json': { schema: GraphResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/backlinks',
    summary: 'List permission-filtered incoming backlinks for a page with live titles and snippets',
    tags: ['Backlinks'],
    responses: {
      200: {
        description: 'Incoming backlinks for the target page',
        content: { 'application/json': { schema: BacklinksResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/teamspaces',
    summary: 'List workspace teamspaces (active or including archived)',
    tags: ['Teamspaces'],
    responses: {
      200: {
        description: 'Teamspaces list',
        content: { 'application/json': { schema: TeamspaceListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces',
    summary: 'Create a new teamspace (open, closed, or private)',
    tags: ['Teamspaces'],
    request: {
      body: {
        content: { 'application/json': { schema: CreateTeamspaceRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Created teamspace',
        content: { 'application/json': { schema: TeamspaceSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/teamspaces/{id}',
    summary: 'Rename or update teamspace icon, description, or visibility',
    tags: ['Teamspaces'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateTeamspaceRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated teamspace',
        content: { 'application/json': { schema: TeamspaceSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces/{id}/archive',
    summary: 'Archive a teamspace',
    tags: ['Teamspaces'],
    request: {
      body: {
        content: { 'application/json': { schema: TeamspaceMutationWorkspaceBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Archived teamspace',
        content: { 'application/json': { schema: TeamspaceSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces/{id}/restore',
    summary: 'Restore an archived teamspace',
    tags: ['Teamspaces'],
    request: {
      body: {
        content: { 'application/json': { schema: TeamspaceMutationWorkspaceBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Restored teamspace',
        content: { 'application/json': { schema: TeamspaceSchema } },
      },
    },
  });

  // MS-03: Databases Schema Engine, Properties, Rows & Views
  registry.register('PropertyType', PropertyTypeSchema);
  registry.register('NumberPropertyConfig', NumberPropertyConfigSchema);
  registry.register('SelectPropertyConfig', SelectPropertyConfigSchema);
  registry.register('StatusPropertyConfig', StatusPropertyConfigSchema);
  registry.register('DatePropertyValue', DatePropertyValueSchema);
  registry.register('PersonValueItem', PersonValueItemSchema);
  registry.register('FileMediaValueItem', FileMediaValueItemSchema);
  registry.register('UniqueIdPropertyConfig', UniqueIdPropertyConfigSchema);
  registry.register('UniqueIdPropertyValue', UniqueIdPropertyValueSchema);
  registry.register('PlacePropertyValue', PlacePropertyValueSchema);
  registry.register('RelationPropertyConfig', RelationPropertyConfigSchema);
  registry.register('RollupPropertyConfig', RollupPropertyConfigSchema);
  registry.register('FormulaPropertyConfig', FormulaPropertyConfigSchema);
  registry.register('CollectionViewType', CollectionViewTypeSchema);
  registry.register('Collection', CollectionSchema);
  registry.register('CollectionDetail', CollectionDetailSchema);
  registry.register('CollectionListResponse', CollectionListResponseSchema);
  registry.register('PropertyDef', PropertyDefSchema);
  registry.register('CollectionView', CollectionViewSchema);
  registry.register('CollectionTemplate', CollectionTemplateSchema);
  registry.register('DatabaseRow', DatabaseRowSchema);
  registry.register('DatabaseRowListResponse', DatabaseRowListResponseSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/databases',
    summary: 'Create a full-page or inline database collection',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: CreateCollectionRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created collection with default Title property and View',
        content: { 'application/json': { schema: CollectionDetailSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/databases',
    summary: 'List databases in a workspace',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Workspace database collections',
        content: { 'application/json': { schema: CollectionListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/databases/{id}',
    summary: 'Get database collection with properties, views, and templates',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Collection detail',
        content: { 'application/json': { schema: CollectionDetailSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}',
    summary: 'Update database collection metadata or lock state',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateCollectionRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection',
        content: { 'application/json': { schema: CollectionSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/properties',
    summary: 'Add a property definition to a database collection',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: AddPropertyRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created property definition',
        content: { 'application/json': { schema: PropertyDefSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}/properties/{propertyId}',
    summary: 'Rename, reorder, or update config of a property without rewriting rows',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdatePropertyRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated property definition',
        content: { 'application/json': { schema: PropertyDefSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/properties/{propertyId}/change-type',
    summary: 'Change property type and safely migrate existing row values',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: ChangePropertyTypeRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Converted property definition and migrated row count',
        content: { 'application/json': { schema: ChangePropertyTypeResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/databases/{id}/properties/{propertyId}',
    summary: 'Delete a non-primary property from a collection',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Deleted property',
        content: { 'application/json': { schema: DeleteDatabaseResourceResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/rows',
    summary: 'Create a database row (real block with Yjs doc body and atomic unique_id)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: CreateDatabaseRowRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created database row',
        content: { 'application/json': { schema: DatabaseRowSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/databases/{id}/rows',
    summary: 'List rows in a database collection',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Database rows',
        content: { 'application/json': { schema: DatabaseRowListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}/rows/{rowId}',
    summary: 'Update a database row title, metadata, or property values',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateDatabaseRowRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated database row',
        content: { 'application/json': { schema: DatabaseRowSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/databases/{id}/rows/{rowId}',
    summary: 'Soft-delete (trash) a database row',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Deleted row',
        content: { 'application/json': { schema: DeleteDatabaseResourceResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/views',
    summary: 'Create a collection view',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: CreateCollectionViewRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created view',
        content: { 'application/json': { schema: CollectionViewSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}/views/{viewId}',
    summary: 'Update a collection view',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateCollectionViewRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated view',
        content: { 'application/json': { schema: CollectionViewSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/databases/{id}/views/{viewId}',
    summary: 'Delete a collection view (cannot delete the last remaining view)',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Deleted view',
        content: { 'application/json': { schema: DeleteDatabaseResourceResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/query',
    summary:
      'Execute dynamic indexed database query (filters, sorts, groups, cursor pagination, rollups, aggregations)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: DatabaseQueryRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Queried database rows, groups, cursor, and column summary calculations',
        content: { 'application/json': { schema: DatabaseQueryResponseSchema } },
      },
    },
  });

  // Identity & Permissions schemas
  registry.register('WorkspaceRole', WorkspaceRoleSchema);
  registry.register('User', UserSchema);
  registry.register('SignUpEmailRequest', SignUpEmailRequestSchema);
  registry.register('SignInEmailRequest', SignInEmailRequestSchema);
  registry.register('PasswordResetRequest', PasswordResetRequestSchema);
  registry.register('PasswordResetConfirmRequest', PasswordResetConfirmRequestSchema);
  registry.register('GoogleOidcSignInRequest', GoogleOidcSignInRequestSchema);
  registry.register('AuthSessionInfo', AuthSessionInfoSchema);
  registry.register('AuthSessionResponse', AuthSessionResponseSchema);
  registry.register('WorkspaceMember', WorkspaceMemberSchema);
  registry.register('AddWorkspaceMemberRequest', AddWorkspaceMemberRequestSchema);
  registry.register('InviteWorkspaceMemberRequest', InviteWorkspaceMemberRequestSchema);
  registry.register('UpdateWorkspaceMemberRequest', UpdateWorkspaceMemberRequestSchema);
  for (const prefix of ['/api', '/internal'] as const) {
    registry.registerPath({
      method: 'patch',
      path: `${prefix}/users/me`,
      summary: "Update the signed-in user's display name and avatar",
      tags: ['Identity'],
      request: {
        body: {
          content: { 'application/json': { schema: UpdateCurrentUserProfileRequestSchema } },
        },
      },
      responses: {
        200: {
          description: 'Updated user record',
          content: { 'application/json': { schema: UserSchema } },
        },
        400: {
          description: 'Invalid display name or avatar URL',
          content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
        },
        401: {
          description: 'Authentication required',
          content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
        },
      },
    });
  }
  registry.register('WorkspaceMemberListResponse', WorkspaceMemberListResponseSchema);
  registry.register('WorkspaceGroup', WorkspaceGroupSchema);
  registry.register('CreateWorkspaceGroupRequest', CreateWorkspaceGroupRequestSchema);
  registry.register('UpdateWorkspaceGroupRequest', UpdateWorkspaceGroupRequestSchema);
  registry.register('WorkspaceGroupListResponse', WorkspaceGroupListResponseSchema);
  registry.register('WorkspaceGroupMember', WorkspaceGroupMemberSchema);
  registry.register('AddWorkspaceGroupMemberRequest', AddWorkspaceGroupMemberRequestSchema);
  registry.register('WorkspaceGroupMemberListResponse', WorkspaceGroupMemberListResponseSchema);
  registry.register('GuestInviteStatus', GuestInviteStatusSchema);
  registry.register('GuestInvite', GuestInviteSchema);
  registry.register('CreateGuestInviteRequest', CreateGuestInviteRequestSchema);
  registry.register('AcceptGuestInviteRequest', AcceptGuestInviteRequestSchema);
  registry.register('GuestInviteListResponse', GuestInviteListResponseSchema);
  registry.register('TeamspaceMemberRole', TeamspaceMemberRoleSchema);
  registry.register('TeamspaceMember', TeamspaceMemberSchema);
  registry.register('AddTeamspaceMemberRequest', AddTeamspaceMemberRequestSchema);
  registry.register('PermissionLevel', PermissionLevelSchema);
  registry.register('EffectivePermissionLevel', EffectivePermissionLevelSchema);
  registry.register('PermissionSubjectType', PermissionSubjectTypeSchema);
  registry.register('PermissionAction', PermissionActionSchema);
  registry.register('PermissionRule', PermissionRuleSchema);
  registry.register('UpsertPermissionRuleRequest', UpsertPermissionRuleRequestSchema);
  registry.register('PermissionRuleListResponse', PermissionRuleListResponseSchema);
  registry.register('EffectivePermissionCapabilities', EffectivePermissionCapabilitiesSchema);
  registry.register('EffectivePermissionResponse', EffectivePermissionResponseSchema);
  registry.register('UpdateRestrictAccessRequest', UpdateRestrictAccessRequestSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/auth/sign-up/email',
    summary: 'Sign up a new account with email and password (Better Auth)',
    tags: ['Identity'],
    request: {
      body: { content: { 'application/json': { schema: SignUpEmailRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created user and session',
        content: { 'application/json': { schema: AuthSessionResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/sign-in/email',
    summary: 'Sign in with email and password (sets session cookie)',
    tags: ['Identity'],
    request: {
      body: { content: { 'application/json': { schema: SignInEmailRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Authenticated user and session',
        content: { 'application/json': { schema: AuthSessionResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/auth/session',
    summary: 'Get current authenticated session',
    tags: ['Identity'],
    responses: {
      200: {
        description: 'Active session or null',
        content: { 'application/json': { schema: AuthSessionResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/permissions/rules',
    summary: 'Upsert a permission rule on a block',
    tags: ['Permissions'],
    request: {
      body: { content: { 'application/json': { schema: UpsertPermissionRuleRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Upserted permission rule',
        content: { 'application/json': { schema: PermissionRuleSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/permissions/effective',
    summary: 'Evaluate effective inherited permission level for an actor on a block',
    tags: ['Permissions'],
    responses: {
      200: {
        description: 'Effective permission level and capabilities',
        content: { 'application/json': { schema: EffectivePermissionResponseSchema } },
      },
    },
  });

  // Share Menu (`SDD-04` §2.3)
  registry.register('GeneralAccessMode', GeneralAccessModeSchema);
  registry.register('ShareGeneralAccess', ShareGeneralAccessSchema);
  registry.register('ShareEntry', ShareEntrySchema);
  registry.register('ShareSnapshot', ShareSnapshotSchema);
  registry.register('UpdateGeneralAccessRequest', UpdateGeneralAccessRequestSchema);
  registry.register('ShareInviteRequest', ShareInviteRequestSchema);
  registry.register('ShareInviteResult', ShareInviteResultSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/share',
    summary: 'Share Menu snapshot (people, groups, guests, general access, inherited badges)',
    tags: ['Permissions'],
    responses: {
      200: {
        description: 'Permission-filtered share snapshot',
        content: { 'application/json': { schema: ShareSnapshotSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/pages/{id}/share/general-access',
    summary: 'Set General Access (Private / Anyone in workspace / Anyone with link)',
    tags: ['Permissions'],
    request: {
      body: { content: { 'application/json': { schema: UpdateGeneralAccessRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated share snapshot',
        content: { 'application/json': { schema: ShareSnapshotSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/pages/{id}/share/invite',
    summary: 'Invite a member, group, or external guest by email with a permission level',
    tags: ['Permissions'],
    request: {
      body: { content: { 'application/json': { schema: ShareInviteRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Invite result with updated share snapshot',
        content: { 'application/json': { schema: ShareInviteResultSchema } },
      },
    },
  });

  // Comments & Discussions
  registry.register('CommentAnchorType', CommentAnchorTypeSchema);
  registry.register('CommentThreadStatus', CommentThreadStatusSchema);
  registry.register('CommentAttachment', CommentAttachmentSchema);
  registry.register('CommentReaction', CommentReactionSchema);
  registry.register('CommentReactionGroup', CommentReactionGroupSchema);
  registry.register('CommentMessage', CommentMessageSchema);
  registry.register('CommentThread', CommentThreadSchema);
  registry.register('PageActivityCategory', PageActivityCategorySchema);
  registry.register('PageActivityItem', PageActivityItemSchema);
  registry.register('SuggestionAction', SuggestionActionSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/pages/{pageId}/comments',
    summary: 'List comment threads for a page',
    tags: ['Comments'],
    responses: {
      200: {
        description: 'Comment threads with messages and grouped reactions',
        content: { 'application/json': { schema: ListCommentThreadsResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/pages/{pageId}/comments',
    summary: 'Create a page, block, inline, or property-anchored comment thread',
    tags: ['Comments'],
    request: {
      body: { content: { 'application/json': { schema: CreateCommentThreadRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created comment thread',
        content: { 'application/json': { schema: CommentThreadSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/comments/{threadId}/replies',
    summary: 'Add a reply to a comment thread',
    tags: ['Comments'],
    request: {
      body: { content: { 'application/json': { schema: CreateCommentReplyRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created comment reply',
        content: { 'application/json': { schema: CommentMessageSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/comments/messages/{messageId}',
    summary: 'Edit a comment message',
    tags: ['Comments'],
    request: {
      body: { content: { 'application/json': { schema: UpdateCommentMessageRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated comment message',
        content: { 'application/json': { schema: CommentMessageSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/comments/{threadId}/status',
    summary: 'Resolve or reopen a comment thread',
    tags: ['Comments'],
    request: {
      body: { content: { 'application/json': { schema: ResolveCommentThreadRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated comment thread',
        content: { 'application/json': { schema: CommentThreadSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/comments/messages/{messageId}/reactions',
    summary: 'Toggle an emoji reaction on a comment message',
    tags: ['Comments'],
    request: {
      body: { content: { 'application/json': { schema: ToggleCommentReactionRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated message reactions',
        content: { 'application/json': { schema: ToggleCommentReactionResponseSchema } },
      },
    },
  });

  // Updates Feed, Follows & Notifications
  registry.registerPath({
    method: 'get',
    path: '/api/pages/{pageId}/updates',
    summary: 'Get chronological updates feed and follow status for a page',
    tags: ['Updates'],
    responses: {
      200: {
        description: 'Page updates feed',
        content: { 'application/json': { schema: PageUpdatesResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/pages/{pageId}/follow',
    summary: 'Follow or unfollow a page for updates notifications',
    tags: ['Updates'],
    request: {
      body: { content: { 'application/json': { schema: TogglePageFollowRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated page follow status',
        content: { 'application/json': { schema: PageFollowStatusSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/pages/{pageId}/suggestions/events',
    summary: 'Record a suggested edit creation, acceptance, or rejection event',
    tags: ['Updates'],
    request: {
      body: { content: { 'application/json': { schema: RecordSuggestionEventRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Recorded suggestion activity item',
        content: { 'application/json': { schema: PageActivityItemSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/notifications/process',
    summary: 'Process event_outbox into Inbox notifications',
    tags: ['Notifications'],
    responses: {
      200: {
        description: 'Notification worker processing stats',
        content: { 'application/json': { schema: ProcessNotificationsResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/internal/notifications/send-digests',
    summary: 'Send pending SMTP email digests for unread Inbox notifications',
    tags: ['Notifications'],
    responses: {
      200: {
        description: 'Email digest delivery stats',
        content: { 'application/json': { schema: SendEmailDigestResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/notifications/preferences',
    summary: "Read the signed-in user's notification preferences for a workspace",
    tags: ['Notifications'],
    request: { query: z.object({ workspace_id: uuidV7Schema }) },
    responses: {
      200: {
        description: 'Saved preferences, or the defaults when none are saved',
        content: { 'application/json': { schema: NotificationPreferencesSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/notifications/preferences',
    summary: "Change the signed-in user's notification preferences for a workspace",
    tags: ['Notifications'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateNotificationPreferencesRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated preferences',
        content: { 'application/json': { schema: NotificationPreferencesSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/emojis',
    summary: 'List custom workspace emoji',
    tags: ['Custom Emoji'],
    request: { params: z.object({ workspaceId: uuidV7Schema }) },
    responses: {
      200: {
        description: 'Custom emoji, newest first',
        content: { 'application/json': { schema: WorkspaceCustomEmojiListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/emojis',
    summary: 'Add a custom emoji from an image the caller uploaded',
    tags: ['Custom Emoji'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: CreateWorkspaceCustomEmojiRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Created custom emoji',
        content: { 'application/json': { schema: WorkspaceCustomEmojiSchema } },
      },
      409: {
        description: 'The name is already taken in this workspace',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/emojis/{emojiId}',
    summary: 'Delete a custom emoji (its creator or a workspace administrator)',
    tags: ['Custom Emoji'],
    request: { params: z.object({ workspaceId: uuidV7Schema, emojiId: uuidV7Schema }) },
    responses: {
      200: { description: 'Deletion confirmation' },
    },
  });

  // Portability & Notion Importer (MS-05)
  registry.register('ImportSource', ImportSourceSchema);
  registry.register('ImportJobStatus', ImportJobStatusSchema);
  registry.register('ImportJobPhase', ImportJobPhaseSchema);
  registry.register('ImportEntityType', ImportEntityTypeSchema);
  registry.register('ImportProgressStats', ImportProgressStatsSchema);
  registry.register('ParityFormulaCheck', ParityFormulaCheckSchema);
  registry.register('ParitySkippedBlock', ParitySkippedBlockSchema);
  registry.register('ParityWarning', ParityWarningSchema);
  registry.register('ParityPageSummary', ParityPageSummarySchema);
  registry.register('ParityReport', ParityReportSchema);
  registry.register('ImportJob', ImportJobSchema);
  registry.register('MarkdownVaultFileInput', MarkdownVaultFileInputSchema);
  registry.register('StartMarkdownVaultImportRequest', StartMarkdownVaultImportRequestSchema);
  registry.register('StartHtmlImportRequest', StartHtmlImportRequestSchema);
  registry.register('ExportMirrorRequest', ExportMirrorRequestSchema);
  registry.register('ExportMirrorResult', ExportMirrorResultSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/import/notion/api',
    summary: 'Start or resume a resumable Notion API import job',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: StartNotionApiImportRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Import job started or completed',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
      202: {
        description: 'Import job accepted for background execution',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/import/notion/zip',
    summary: 'Import a Notion Markdown & CSV ZIP export (offline fallback)',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: StartNotionZipImportRequestSchema } } },
    },
    responses: {
      201: {
        description: 'ZIP import job completed or started',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/import/jobs',
    summary: 'List import jobs in a workspace',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'Workspace import jobs',
        content: { 'application/json': { schema: ImportJobListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/import/jobs/{id}',
    summary: 'Get import job status, progress stats, and Parity Report',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'Import job record',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/import/jobs/{id}/resume',
    summary: 'Resume an interrupted or failed Notion API import job',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: ResumeNotionApiImportRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Resumed import job state',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/import/jobs/{id}/report',
    summary: 'Download Parity Report as JSON or Markdown',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'Parity Report JSON',
        content: { 'application/json': { schema: ParityReportSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/import/markdown',
    summary: 'Import an Obsidian/Markdown vault (folder, ZIP, or file batch) into Yesson',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: StartMarkdownVaultImportRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Markdown vault import completed',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/import/html',
    summary: 'Import a standalone HTML file into a Yesson page',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: StartHtmlImportRequestSchema } } },
    },
    responses: {
      201: {
        description: 'HTML import completed',
        content: { 'application/json': { schema: ImportJobSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/export/mirror',
    summary: 'Trigger an atomic Obsidian-compatible workspace export mirror (ADR-0004)',
    tags: ['Portability'],
    request: {
      body: { content: { 'application/json': { schema: ExportMirrorRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Export mirror completed atomically',
        content: { 'application/json': { schema: ExportMirrorResultSchema } },
      },
    },
  });

  registry.register('ChartType', ChartTypeSchema);
  registry.register('ChartAggregationFn', ChartAggregationFnSchema);
  registry.register('ChartDateBucket', ChartDateBucketSchema);
  registry.register('ChartSortBy', ChartSortBySchema);
  registry.register('ChartColorPalette', ChartColorPaletteSchema);
  registry.register('ChartAggregateRequest', ChartAggregateRequestSchema);
  registry.register('ChartSeriesDef', ChartSeriesDefSchema);
  registry.register('ChartBucket', ChartBucketSchema);
  registry.register('ChartAggregateResponse', ChartAggregateResponseSchema);
  registry.register('FormQuestion', FormQuestionSchema);
  registry.register('FormViewConfig', FormViewConfigSchema);
  registry.register('PublicFormQuestion', PublicFormQuestionSchema);
  registry.register('PublicFormMetaResponse', PublicFormMetaResponseSchema);
  registry.register('FormSubmitRequest', FormSubmitRequestSchema);
  registry.register('FormSubmitResponse', FormSubmitResponseSchema);
  registry.register('DashboardKpiAggregation', DashboardKpiAggregationSchema);
  registry.register('DashboardWidgetKind', DashboardWidgetKindSchema);
  registry.register('DashboardEmbeddedViewType', DashboardEmbeddedViewTypeSchema);
  registry.register('DashboardKpiConfig', DashboardKpiConfigSchema);
  registry.register('DashboardChartWidgetConfig', DashboardChartWidgetConfigSchema);
  registry.register('DashboardLinkedViewConfig', DashboardLinkedViewConfigSchema);
  registry.register('DashboardWidget', DashboardWidgetSchema);
  registry.register('DashboardViewConfig', DashboardViewConfigSchema);
  registry.register('CustomViewTemplateId', CustomViewTemplateIdSchema);
  registry.register('CustomViewEditorMode', CustomViewEditorModeSchema);
  registry.register('CustomViewConfig', CustomViewConfigSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/chart',
    summary:
      'Compute server-side Chart View aggregations (X/Y grouping, stacked series, date bucketing, sorting)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: ChartAggregateRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Aggregated chart buckets and series',
        content: { 'application/json': { schema: ChartAggregateResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/forms/{slug}',
    summary: 'Fetch sanitized Form View metadata by view ID or share slug (public or internal ACL)',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Sanitized form metadata',
        content: { 'application/json': { schema: PublicFormMetaResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/forms/{slug}/submit',
    summary:
      'Submit a Form View response to create a validated database row (rate-limited for public forms)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: FormSubmitRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Form response created as a new database row',
        content: { 'application/json': { schema: FormSubmitResponseSchema } },
      },
    },
  });

  // P-M06-02: Sub-Items, Dependencies, Recurring Templates & Page Layouts
  registry.register('SubItemsConfig', SubItemsConfigSchema);
  registry.register('EnableSubItemsRequest', EnableSubItemsRequestSchema);
  registry.register('DependencyShiftMode', DependencyShiftModeSchema);
  registry.register('DependenciesConfig', DependenciesConfigSchema);
  registry.register('EnableDependenciesRequest', EnableDependenciesRequestSchema);
  registry.register('UpdateDependenciesConfigRequest', UpdateDependenciesConfigRequestSchema);
  registry.register('DependencyShiftEntry', DependencyShiftEntrySchema);
  registry.register('RecurrenceFrequency', RecurrenceFrequencySchema);
  registry.register('TemplateRecurrence', TemplateRecurrenceSchema);
  registry.register('UpdateTemplateRecurrenceRequest', UpdateTemplateRecurrenceRequestSchema);
  registry.register('PageLayoutSection', PageLayoutSectionSchema);
  registry.register('PageLayoutSidePanelModule', PageLayoutSidePanelModuleSchema);
  registry.register('PageLayoutConfig', PageLayoutConfigSchema);
  registry.register('UpdatePageLayoutRequest', UpdatePageLayoutRequestSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/sub-items',
    summary: '1-click enable or disable Sub-Items (paired Parent/Sub-item self-relation)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: EnableSubItemsRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection detail with sub_items_config',
        content: { 'application/json': { schema: CollectionDetailSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/dependencies',
    summary:
      '1-click enable or disable Dependencies (paired Blocking/Blocked by self-relation & shift mode)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: EnableDependenciesRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection detail with dependencies_config',
        content: { 'application/json': { schema: CollectionDetailSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}/dependencies',
    summary: 'Update Dependencies shift mode or date property',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateDependenciesConfigRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection detail',
        content: { 'application/json': { schema: CollectionDetailSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/databases/{id}/page-layout',
    summary:
      'Save customizable row Page Layout (up to 4 pinned properties, sections/tabs, side panel modules)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdatePageLayoutRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection with persisted page_layout',
        content: { 'application/json': { schema: CollectionSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/databases/{id}/templates/{templateId}/recurrence',
    summary: 'Configure or disable recurring schedule on a Database Template (pg-boss cron)',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateTemplateRecurrenceRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated database template with recurrence schedule',
        content: { 'application/json': { schema: CollectionTemplateSchema } },
      },
    },
  });

  // Automations & Buttons (P-M06-03)
  registry.register('AutomationRule', AutomationRuleSchema);
  registry.register('AutomationRunLog', AutomationRunLogSchema);
  registry.register('ButtonExecutionResponse', ButtonExecutionResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/databases/{id}/automations',
    summary: 'List all automation rules for a database (unlimited per R1)',
    tags: ['Automations'],
    responses: {
      200: {
        description: 'Database automation rules',
        content: { 'application/json': { schema: AutomationRuleListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/automations',
    summary: 'Create a database automation rule',
    tags: ['Automations'],
    request: {
      body: { content: { 'application/json': { schema: CreateAutomationRuleRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created automation rule',
        content: { 'application/json': { schema: AutomationRuleSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/databases/{id}/automations/{ruleId}',
    summary: 'Update or toggle a database automation rule',
    tags: ['Automations'],
    request: {
      body: { content: { 'application/json': { schema: UpdateAutomationRuleRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated automation rule',
        content: { 'application/json': { schema: AutomationRuleSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/databases/{id}/automations/{ruleId}',
    summary: 'Delete a database automation rule',
    tags: ['Automations'],
    responses: {
      200: {
        description: 'Deleted automation rule',
        content: { 'application/json': { schema: DeleteDatabaseResourceResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/databases/{id}/automations/runs',
    summary: 'List automation execution run logs for a database',
    tags: ['Automations'],
    responses: {
      200: {
        description: 'Automation run logs',
        content: { 'application/json': { schema: AutomationRunLogListResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/automations/process',
    summary: 'Process pending event_outbox automation triggers deterministically',
    tags: ['Automations'],
    request: {
      body: { content: { 'application/json': { schema: ProcessAutomationsRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Automation processing summary',
        content: { 'application/json': { schema: ProcessAutomationsResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/databases/{id}/rows/{rowId}/buttons/{propertyId}/run',
    summary: 'Execute a Database Button property on a specific row',
    tags: ['Automations'],
    request: {
      body: { content: { 'application/json': { schema: ExecuteButtonPropertyRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Button execution result',
        content: { 'application/json': { schema: ButtonExecutionResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/buttons/execute',
    summary: 'Execute server-side actions for an editor /button block',
    tags: ['Automations'],
    request: {
      body: { content: { 'application/json': { schema: ExecuteButtonBlockRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Button block execution result',
        content: { 'application/json': { schema: ButtonExecutionResponseSchema } },
      },
    },
  });

  // Built-In Starter System Templates & Home My Tasks (MS-06 Part 4)
  registry.registerPath({
    method: 'get',
    path: '/api/templates/system',
    summary: 'List built-in free starter system templates (zero paid marketplace, zero AI)',
    tags: ['Templates'],
    responses: {
      200: {
        description: 'Built-in starter system templates catalog',
        content: { 'application/json': { schema: SystemTemplateCatalogResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/templates/system/install',
    summary: 'Instantly install a built-in free starter template into a workspace',
    tags: ['Templates'],
    request: {
      body: { content: { 'application/json': { schema: InstallSystemTemplateRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Installed template summary with created page and collection IDs',
        content: { 'application/json': { schema: InstallSystemTemplateResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/databases/{id}/tasks-config',
    summary: 'Mark a database as a Tasks database wired into Home My Tasks',
    tags: ['Databases'],
    request: {
      body: { content: { 'application/json': { schema: UpdateTasksConfigRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated collection with tasks_config enabled',
        content: { 'application/json': { schema: CollectionSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/databases/{id}/tasks-config',
    summary: 'Unmark a database as a Tasks database',
    tags: ['Databases'],
    responses: {
      200: {
        description: 'Updated collection with tasks_config cleared',
        content: { 'application/json': { schema: CollectionSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/home/my-tasks',
    summary: 'Roll up tasks assigned to the active user across all marked Tasks databases',
    tags: ['Home'],
    responses: {
      200: {
        description: 'Rolled-up My Tasks list and connected Tasks databases',
        content: { 'application/json': { schema: MyTasksResponseSchema } },
      },
    },
  });

  // Integrations, Page Connections & OAuth 2.1 + PKCE (MS-08 Part 1)
  registry.register('IntegrationApp', IntegrationAppSchema);
  registry.register('NotionErrorEnvelope', NotionErrorEnvelopeSchema);
  registry.register('NotionPage', NotionPageSchema);
  registry.register('NotionBlock', NotionBlockSchema);
  registry.register('NotionDatabase', NotionDatabaseSchema);
  registry.register('NotionDataSource', NotionDataSourceSchema);
  registry.register('NotionComment', NotionCommentSchema);
  registry.register('NotionUser', NotionUserSchema);
  registry.register('NotionListResponse', NotionListResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/integrations',
    summary: 'List workspace integrations (internal tokens & public OAuth 2.1 apps)',
    tags: ['Integrations'],
    responses: {
      200: {
        description: 'Workspace integrations list',
        content: { 'application/json': { schema: IntegrationListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/integrations',
    summary: 'Create a workspace integration (internal or public OAuth 2.1 app)',
    tags: ['Integrations'],
    request: {
      body: { content: { 'application/json': { schema: CreateIntegrationRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created integration with one-time secret',
        content: { 'application/json': { schema: CreateIntegrationResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/integrations/{id}',
    summary: 'Update integration metadata, scopes/capabilities, or OAuth redirect URIs',
    tags: ['Integrations'],
    request: {
      body: { content: { 'application/json': { schema: UpdateIntegrationRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated integration',
        content: { 'application/json': { schema: IntegrationAppSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/integrations/{id}/rotate-secret',
    summary: 'Rotate internal integration token or OAuth client secret',
    tags: ['Integrations'],
    responses: {
      200: {
        description: 'Rotated one-time secret',
        content: { 'application/json': { schema: RotateIntegrationSecretResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/connections',
    summary: 'List integrations explicitly connected to a page or database',
    tags: ['Integrations'],
    responses: {
      200: {
        description: 'Page connections list',
        content: { 'application/json': { schema: PageConnectionsListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/pages/{id}/connections',
    summary: 'Connect an integration bot user to a page or database via permission_rule',
    tags: ['Integrations'],
    request: {
      body: { content: { 'application/json': { schema: ConnectPageIntegrationRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Connected integration summary',
        content: { 'application/json': { schema: PageConnectionsListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/oauth/authorize',
    summary: 'Issue an OAuth 2.1 + PKCE (S256) authorization code after user consent',
    tags: ['OAuth'],
    request: {
      body: { content: { 'application/json': { schema: OAuthAuthorizeRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Issued short-lived authorization code',
        content: { 'application/json': { schema: OAuthAuthorizeResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/oauth/token',
    summary: 'Exchange an OAuth 2.1 + PKCE authorization code or refresh token for Bearer tokens',
    tags: ['OAuth'],
    request: {
      body: { content: { 'application/json': { schema: OAuthTokenRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Notion-compatible OAuth token response',
        content: { 'application/json': { schema: OAuthTokenResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/oauth/revoke',
    summary: 'Revoke an OAuth access or refresh token',
    tags: ['OAuth'],
    request: {
      body: { content: { 'application/json': { schema: OAuthRevokeRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Revocation acknowledgement',
        content: { 'application/json': { schema: z.object({ revoked: z.boolean() }) } },
      },
    },
  });

  // Notion-Compatible Public REST API (/v1/*)
  registry.registerPath({
    method: 'post',
    path: '/v1/pages',
    summary: 'Create a page (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionCreatePageRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Created page',
        content: { 'application/json': { schema: NotionPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/pages/{page_id}',
    summary: 'Retrieve a page (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Page object',
        content: { 'application/json': { schema: NotionPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/v1/pages/{page_id}',
    summary: 'Update page properties, icon, cover, or trash state (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionUpdatePageRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated page',
        content: { 'application/json': { schema: NotionPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/pages/{page_id}/properties/{property_id}',
    summary: 'Retrieve a page property item (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Property item or paginated list',
        content: { 'application/json': { schema: z.record(z.string(), z.unknown()) } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/pages/{page_id}/move',
    summary: 'Move a page to a new parent (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionMovePageRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Moved page',
        content: { 'application/json': { schema: NotionPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/v1/pages/{page_id}',
    summary: 'Delete/trash a page (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Trashed page',
        content: { 'application/json': { schema: NotionPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/blocks/{block_id}',
    summary: 'Retrieve a block (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Block object',
        content: { 'application/json': { schema: NotionBlockSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/v1/blocks/{block_id}',
    summary: 'Update a block (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Updated block',
        content: { 'application/json': { schema: NotionBlockSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/v1/blocks/{block_id}',
    summary: 'Delete/trash a block (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Deleted block',
        content: { 'application/json': { schema: NotionBlockSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/blocks/{block_id}/children',
    summary: 'Retrieve block children with cursor pagination (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Block children list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/v1/blocks/{block_id}/children',
    summary: 'Append block children (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionAppendBlockChildrenRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Appended blocks list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/databases',
    summary: 'Create a database (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionCreateDatabaseRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Created database',
        content: { 'application/json': { schema: NotionDatabaseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/databases/{database_id}',
    summary: 'Retrieve a database (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Database object',
        content: { 'application/json': { schema: NotionDatabaseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/v1/databases/{database_id}',
    summary: 'Update a database (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionUpdateDatabaseRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated database',
        content: { 'application/json': { schema: NotionDatabaseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/databases/{database_id}/query',
    summary: 'Query a database with Notion filter/sort JSON (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionQueryDatabaseRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Paginated rows list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/data_sources/{data_source_id}',
    summary: 'Retrieve a data source (2025-09-03+)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Data source object',
        content: { 'application/json': { schema: NotionDataSourceSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/v1/data_sources/{data_source_id}',
    summary: 'Update a data source (2025-09-03+)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionUpdateDatabaseRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated data source',
        content: { 'application/json': { schema: NotionDataSourceSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/data_sources/{data_source_id}/templates',
    summary: 'List data source templates (2025-09-03+)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Paginated templates list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/data_sources/{data_source_id}/query',
    summary: 'Query a data source with Notion filter/sort JSON (2025-09-03+)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionQueryDatabaseRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Paginated rows list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/search',
    summary: 'Search shared pages and databases (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionSearchRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Paginated search results',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/comments',
    summary: 'List unresolved comments on a block/page (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Paginated comments list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/v1/comments',
    summary: 'Create a comment on a page or discussion (Notion API compatible)',
    tags: ['Public API v1'],
    request: {
      body: { content: { 'application/json': { schema: NotionCreateCommentRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Created comment',
        content: { 'application/json': { schema: NotionCommentSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/users/me',
    summary: 'Retrieve authenticated bot user (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Bot user object',
        content: { 'application/json': { schema: NotionUserSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/users',
    summary: 'List workspace users (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Paginated users list',
        content: { 'application/json': { schema: NotionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/users/{user_id}',
    summary: 'Retrieve a specific user (Notion API compatible)',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'User object',
        content: { 'application/json': { schema: NotionUserSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/pages/{page_id}/backlinks',
    summary: 'List bot-ACL-filtered backlinks referencing a page',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Backlinks list',
        content: { 'application/json': { schema: BacklinksResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/graph/neighbors',
    summary: 'Retrieve bot-ACL-filtered local graph neighborhood around a page',
    tags: ['Public API v1'],
    responses: {
      200: {
        description: 'Local graph neighborhood',
        content: { 'application/json': { schema: GraphResponseSchema } },
      },
    },
  });

  // MS-20 Part 1: Bot-ACL-Enforced Progressive Retrieval Endpoints (`/v1/retrieval/*`)
  // & RFC 8414 OAuth 2.1 Authorization Server Metadata
  registry.register('RetrievalProvenanceEnvelope', RetrievalProvenanceEnvelopeSchema);
  registry.register('RetrievalSearchRequest', RetrievalSearchRequestSchema);
  registry.register('RetrievalCitedChunk', RetrievalCitedChunkSchema);
  registry.register('RetrievalSearchHit', RetrievalSearchHitSchema);
  registry.register('RetrievalSearchResponse', RetrievalSearchResponseSchema);
  registry.register('RetrievalOutlineHeading', RetrievalOutlineHeadingSchema);
  registry.register('RetrievalOutlineChildPage', RetrievalOutlineChildPageSchema);
  registry.register('RetrievalPageOutlineResponse', RetrievalPageOutlineResponseSchema);
  registry.register('RetrievalWindowBlockRelation', RetrievalWindowBlockRelationSchema);
  registry.register('RetrievalWindowBlock', RetrievalWindowBlockSchema);
  registry.register('RetrievalBlockWindowResponse', RetrievalBlockWindowResponseSchema);
  registry.register('RetrievalGraphNode', RetrievalGraphNodeSchema);
  registry.register('RetrievalGraphBacklink', RetrievalGraphBacklinkSchema);
  registry.register('RetrievalGraphResponse', RetrievalGraphResponseSchema);
  registry.register('OAuthAuthorizationServerMetadata', OAuthAuthorizationServerMetadataSchema);

  registry.registerPath({
    method: 'get',
    path: '/.well-known/oauth-authorization-server',
    summary:
      'RFC 8414 OAuth 2.1 Authorization Server Metadata (PKCE S256 & read-only default scopes)',
    tags: ['OAuth 2.1'],
    responses: {
      200: {
        description: 'OAuth 2.1 Authorization Server Metadata document',
        content: { 'application/json': { schema: OAuthAuthorizationServerMetadataSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/retrieval/search',
    summary:
      'Execute bot-ACL-enforced hybrid/lexical retrieval returning cited chunks and untrusted-data provenance',
    tags: ['Public API v1 — Retrieval'],
    request: {
      body: {
        content: { 'application/json': { schema: RetrievalSearchRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Ranked bot-ACL-filtered cited chunks with provenance envelope',
        content: { 'application/json': { schema: RetrievalSearchResponseSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized Bearer token',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      403: {
        description: 'Missing required read_retrieval scope/capability',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/retrieval/pages/{id}/outline',
    summary:
      'Retrieve compact page outline (title, properties, heading tree, block counts & token estimate) before full read',
    tags: ['Public API v1 — Retrieval'],
    request: {
      params: z.object({ id: z.string() }),
      query: z.object({
        max_headings: z.coerce.number().int().min(1).max(500).optional(),
        include_properties: z.enum(['true', 'false']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Bot-ACL-enforced page outline with heading tree and token estimate',
        content: { 'application/json': { schema: RetrievalPageOutlineResponseSchema } },
      },
      400: {
        description: 'Invalid page ID or query parameter',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized Bearer token',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      403: {
        description: 'Missing required read_retrieval scope/capability',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      404: {
        description: 'Page not found or not shared with integration (zero-leak)',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/retrieval/blocks/{id}/window',
    summary:
      'Retrieve bounded surrounding sibling/child blocks around a target block UUID with token ceiling',
    tags: ['Public API v1 — Retrieval'],
    request: {
      params: z.object({ id: z.string() }),
      query: z.object({
        before: z.coerce.number().int().min(0).max(50).optional(),
        after: z.coerce.number().int().min(0).max(50).optional(),
        include_children: z.enum(['true', 'false']).optional(),
        max_tokens: z.coerce.number().int().min(100).max(16_000).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Bounded block window with provenance envelope',
        content: { 'application/json': { schema: RetrievalBlockWindowResponseSchema } },
      },
      400: {
        description: 'Invalid block ID or query parameter',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized Bearer token',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      403: {
        description: 'Missing required read_retrieval scope/capability',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      404: {
        description: 'Block not found or not shared with integration (zero-leak)',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/retrieval/graph',
    summary:
      'Query bot-ACL-filtered 1..3 hop knowledge graph neighborhood (links, backlinks & database relations)',
    tags: ['Public API v1 — Retrieval'],
    request: {
      query: z.object({
        page_id: z.string().optional(),
        center_id: z.string().optional(),
        query: z.string().optional(),
        depth: z.coerce.number().int().min(1).max(3).optional(),
        direction: z.enum(['both', 'incoming', 'outgoing', 'in', 'out']).optional(),
        include_relations: z.enum(['true', 'false']).optional(),
        max_nodes: z.coerce.number().int().min(1).max(200).optional(),
        max_edges: z.coerce.number().int().min(1).max(500).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Bot-ACL-filtered local knowledge graph with backlinks and provenance',
        content: { 'application/json': { schema: RetrievalGraphResponseSchema } },
      },
      400: {
        description: 'Missing page_id/query or invalid parameter',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized Bearer token',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      403: {
        description: 'Missing required read_retrieval scope/capability',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
      404: {
        description: 'Target page not found or not shared with integration (zero-leak)',
        content: { 'application/json': { schema: NotionErrorEnvelopeSchema } },
      },
    },
  });

  // Outbound Webhooks (MS-08 Part 2)
  registry.registerPath({
    method: 'get',
    path: '/api/integrations/{appId}/webhooks',
    summary: 'List outbound webhook subscriptions for an integration',
    tags: ['Webhooks'],
    responses: {
      200: {
        description: 'Webhook subscriptions',
        content: { 'application/json': { schema: WebhookSubscriptionListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/integrations/{appId}/webhooks',
    summary: 'Create a signed outbound webhook subscription (returns signing secret once)',
    tags: ['Webhooks'],
    request: {
      body: {
        content: { 'application/json': { schema: CreateWebhookSubscriptionRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Created webhook subscription and one-time signing secret',
        content: { 'application/json': { schema: CreateWebhookSubscriptionResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/integrations/{appId}/webhooks/{webhookId}',
    summary: 'Update an outbound webhook subscription',
    tags: ['Webhooks'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateWebhookSubscriptionRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated webhook subscription',
        content: { 'application/json': { schema: WebhookSubscriptionSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/integrations/{appId}/webhooks/{webhookId}',
    summary: 'Delete an outbound webhook subscription',
    tags: ['Webhooks'],
    responses: {
      200: { description: 'Deleted confirmation' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/integrations/{appId}/webhooks/{webhookId}/rotate-secret',
    summary: 'Rotate the HMAC-SHA256 signing secret of a webhook subscription',
    tags: ['Webhooks'],
    responses: {
      200: {
        description: 'New signing secret (returned once)',
        content: { 'application/json': { schema: RotateWebhookSecretResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/integrations/{appId}/webhooks/{webhookId}/deliveries',
    summary: 'List delivery logs for an outbound webhook subscription',
    tags: ['Webhooks'],
    responses: {
      200: {
        description: 'Webhook deliveries',
        content: { 'application/json': { schema: WebhookDeliveryListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/integrations/{appId}/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver',
    summary: 'Re-queue a webhook delivery for immediate redelivery',
    tags: ['Webhooks'],
    responses: {
      200: {
        description: 'Updated delivery record',
        content: { 'application/json': { schema: WebhookDeliverySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/webhooks/process',
    summary: 'Process pending outbox events and due outbound webhook deliveries',
    tags: ['Webhooks'],
    request: {
      body: { content: { 'application/json': { schema: ProcessWebhooksRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Processing summary',
        content: { 'application/json': { schema: ProcessWebhooksResponseSchema } },
      },
    },
  });

  // Security, SSO & SCIM 2.0 Provisioning (MS-09 Part 1)
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/security/policy',
    summary: 'Get workspace security policy, domain controls, and SSO enforcement settings',
    tags: ['Security & SSO'],
    responses: {
      200: {
        description: 'Workspace security policy',
        content: { 'application/json': { schema: WorkspaceSecurityPolicySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/workspaces/{workspaceId}/security/policy',
    summary: 'Update workspace security policy, domain controls, and SSO enforcement settings',
    tags: ['Security & SSO'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateWorkspaceSecurityPolicyRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated workspace security policy',
        content: { 'application/json': { schema: WorkspaceSecurityPolicySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/security/effective-policy',
    summary: 'Resolve effective security toggles for a workspace (and optional teamspace)',
    tags: ['Security & SSO'],
    responses: {
      200: {
        description: 'Effective resolved security policy',
        content: { 'application/json': { schema: EffectiveSecurityPolicySchema } },
      },
    },
  });

  // 5-Tier Security Profiles & Instance Security Config (MS-14 Part 2)
  registry.register('SecurityPolicySource', SecurityPolicySourceSchema);
  registry.register('SecurityPreset', SecurityPresetSchema);
  registry.register('SecurityProfileControls', SecurityProfileControlsSchema);
  registry.register('ResolvedSecurityControl', ResolvedSecurityControlSchema);
  registry.register('SecurityExposureWarning', SecurityExposureWarningSchema);
  registry.register('ResolvedSecurityProfile', ResolvedSecurityProfileSchema);
  registry.register('InstanceSecurityConfigFile', InstanceSecurityConfigFileSchema);
  registry.register('InstanceSecurityConfigSnapshot', InstanceSecurityConfigSnapshotSchema);
  registry.register(
    'UpdateInstanceSecurityConfigRequest',
    UpdateInstanceSecurityConfigRequestSchema,
  );

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/security/profile',
    summary:
      'Resolve the complete 5-tier tightening-only security profile matrix with per-control provenance and live exposure warnings',
    tags: ['Security & SSO'],
    responses: {
      200: {
        description: 'Resolved 5-tier security profile',
        content: { 'application/json': { schema: ResolvedSecurityProfileSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/security/profile/reset',
    summary: 'Reset workspace custom security overrides back to the active preset baseline',
    tags: ['Security & SSO'],
    responses: {
      200: {
        description: 'Workspace security policy reset to preset baseline',
        content: { 'application/json': { schema: WorkspaceSecurityPolicySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/security/instance-config',
    summary: 'Inspect host/instance security preset, env/config locks, and live exposure warnings',
    tags: ['Security'],
    responses: {
      200: {
        description: 'Instance security configuration snapshot',
        content: { 'application/json': { schema: InstanceSecurityConfigSnapshotSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/security/instance-config',
    summary:
      'Update host/instance security preset or overrides (forbids switching to local_only from remote sessions)',
    tags: ['Security'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateInstanceSecurityConfigRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated instance security configuration snapshot',
        content: { 'application/json': { schema: InstanceSecurityConfigSnapshotSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/sso/providers',
    summary: 'List SAML 2.0 and OIDC SSO providers for a workspace',
    tags: ['Security & SSO'],
    responses: {
      200: {
        description: 'SSO providers list',
        content: { 'application/json': { schema: SsoProviderListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/sso/providers',
    summary: 'Create a SAML 2.0 or generic OIDC SSO provider',
    tags: ['Security & SSO'],
    request: {
      body: { content: { 'application/json': { schema: CreateSsoProviderRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created SSO provider',
        content: { 'application/json': { schema: SsoProviderSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/workspaces/{workspaceId}/sso/providers/{providerId}',
    summary: 'Update a SAML 2.0 or OIDC SSO provider',
    tags: ['Security & SSO'],
    request: {
      body: { content: { 'application/json': { schema: UpdateSsoProviderRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated SSO provider',
        content: { 'application/json': { schema: SsoProviderSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/sso/providers/{providerId}',
    summary: 'Delete an SSO provider',
    tags: ['Security & SSO'],
    responses: {
      200: { description: 'Deleted confirmation' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/sso/saml/parse-metadata',
    summary: 'Parse and validate SAML 2.0 IdP metadata XML and X.509 certificate',
    tags: ['Security & SSO'],
    request: {
      body: { content: { 'application/json': { schema: ParseSamlMetadataRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Parsed SAML IdP metadata',
        content: { 'application/json': { schema: ParseSamlMetadataResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/sso/discover',
    summary: 'Discover enabled SSO providers for an email domain or workspace',
    tags: ['Security & SSO'],
    request: {
      body: { content: { 'application/json': { schema: SsoDiscoverRequestSchema } } },
    },
    responses: {
      200: {
        description: 'SSO discovery response',
        content: { 'application/json': { schema: SsoDiscoverResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/sso/{providerId}/initiate',
    summary: 'Initiate SAML 2.0 or OIDC SSO authentication flow',
    tags: ['Security & SSO'],
    request: {
      body: { content: { 'application/json': { schema: SsoInitiateRequestSchema } } },
    },
    responses: {
      200: {
        description: 'SSO initiation redirect URL and state',
        content: { 'application/json': { schema: SsoInitiateResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/auth/sso/saml/{providerId}/metadata',
    summary: 'Download SAML 2.0 Service Provider (SP) metadata XML',
    tags: ['Security & SSO'],
    responses: {
      200: { description: 'SAML SP metadata XML' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/sso/saml/{providerId}/acs',
    summary: 'SAML 2.0 Assertion Consumer Service (ACS) callback',
    tags: ['Security & SSO'],
    responses: {
      200: { description: 'Authenticated session established' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/auth/sso/oidc/{providerId}/callback',
    summary: 'OIDC authorization code callback',
    tags: ['Security & SSO'],
    responses: {
      200: { description: 'Authenticated session established' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/scim/tokens',
    summary: 'List workspace SCIM 2.0 provisioning tokens',
    tags: ['SCIM 2.0'],
    responses: {
      200: {
        description: 'SCIM tokens list',
        content: { 'application/json': { schema: ScimTokenListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/scim/tokens',
    summary: 'Create a workspace-scoped SCIM 2.0 Bearer token (returned once)',
    tags: ['SCIM 2.0'],
    request: {
      body: { content: { 'application/json': { schema: CreateScimTokenRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Created SCIM token',
        content: { 'application/json': { schema: CreateScimTokenResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/scim/tokens/{tokenId}',
    summary: 'Revoke a SCIM 2.0 Bearer token',
    tags: ['SCIM 2.0'],
    responses: {
      200: { description: 'Revoked token confirmation' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/scim/v2/ServiceProviderConfig',
    summary: 'SCIM 2.0 ServiceProviderConfig discovery document (RFC 7643)',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    responses: {
      200: { description: 'SCIM ServiceProviderConfig' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/scim/v2/Users',
    summary: 'List or filter workspace members via SCIM 2.0',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    responses: {
      200: {
        description: 'SCIM ListResponse of Users',
        content: { 'application/scim+json': { schema: ScimListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/scim/v2/Users',
    summary: 'Provision a workspace member via SCIM 2.0',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    request: {
      body: { content: { 'application/scim+json': { schema: ScimUserSchema } } },
    },
    responses: {
      201: {
        description: 'Provisioned SCIM User',
        content: { 'application/scim+json': { schema: ScimUserSchema } },
      },
      409: {
        description: 'SCIM uniqueness conflict',
        content: { 'application/scim+json': { schema: ScimErrorSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/scim/v2/Users/{id}',
    summary: 'Update, suspend, or reactivate a workspace member via SCIM 2.0 PATCH',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    request: {
      body: { content: { 'application/scim+json': { schema: ScimPatchRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated SCIM User',
        content: { 'application/scim+json': { schema: ScimUserSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/scim/v2/Groups',
    summary: 'List or filter workspace permission groups via SCIM 2.0',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    responses: {
      200: {
        description: 'SCIM ListResponse of Groups',
        content: { 'application/scim+json': { schema: ScimListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/scim/v2/Groups',
    summary: 'Create a workspace permission group via SCIM 2.0',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    request: {
      body: { content: { 'application/scim+json': { schema: ScimGroupSchema } } },
    },
    responses: {
      201: {
        description: 'Created SCIM Group',
        content: { 'application/scim+json': { schema: ScimGroupSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/scim/v2/Groups/{id}',
    summary: 'Sync permission group name or membership via SCIM 2.0 PATCH',
    tags: ['SCIM 2.0'],
    security: [{ scimBearerAuth: [] }],
    request: {
      body: { content: { 'application/scim+json': { schema: ScimPatchRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated SCIM Group',
        content: { 'application/scim+json': { schema: ScimGroupSchema } },
      },
    },
  });

  // Teamspaces Governance, Wiki Verification, Audit Log, Analytics & Data Retention (MS-09 Part 2)
  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces/{id}/join',
    summary: 'Self-join an Open teamspace',
    tags: ['Teamspaces'],
    responses: {
      200: {
        description: 'Teamspace membership record',
        content: { 'application/json': { schema: TeamspaceMemberDetailSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces/{id}/leave',
    summary: 'Leave a teamspace (blocked if last owner)',
    tags: ['Teamspaces'],
    responses: {
      200: { description: 'Leave confirmation' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/teamspaces/{teamspaceId}/members',
    summary: 'List teamspace members',
    tags: ['Teamspaces'],
    responses: {
      200: {
        description: 'Teamspace members',
        content: { 'application/json': { schema: TeamspaceMemberDetailListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/teamspaces/{teamspaceId}/members',
    summary: 'Add a workspace member to a teamspace (owner or administrator)',
    tags: ['Teamspaces'],
    request: {
      body: { content: { 'application/json': { schema: AddTeamspaceMemberRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Added teamspace member',
        content: { 'application/json': { schema: TeamspaceMemberDetailSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/teamspaces/{teamspaceId}/members/{userId}',
    summary: 'Remove a teamspace member (blocked for the last owner)',
    tags: ['Teamspaces'],
    responses: {
      200: { description: 'Removal confirmation' },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/teamspaces/{teamspaceId}/members/{userId}',
    summary: 'Update a teamspace member role (owner/member)',
    tags: ['Teamspaces'],
    request: {
      body: { content: { 'application/json': { schema: UpdateTeamspaceMemberRoleRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated teamspace member',
        content: { 'application/json': { schema: TeamspaceMemberDetailSchema } },
      },
    },
  });
  registry.register('TeamspaceMemberDetailListResponse', TeamspaceMemberDetailListResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/verification',
    summary: 'Get Wiki Verification metadata for a page or database',
    tags: ['Wiki Verification'],
    responses: {
      200: {
        description: 'Page verification state',
        content: { 'application/json': { schema: PageVerificationResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/pages/{id}/verification',
    summary: 'Verify or re-verify a page or database with an owner and optional expiry',
    tags: ['Wiki Verification'],
    request: {
      body: { content: { 'application/json': { schema: VerifyPageRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Saved page verification',
        content: { 'application/json': { schema: PageVerificationSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/pages/{id}/verification',
    summary: 'Remove Wiki Verification from a page or database',
    tags: ['Wiki Verification'],
    responses: {
      200: { description: 'Removed confirmation' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/wiki/process-expirations',
    summary: 'Process expired Wiki Verifications and send Inbox reminders to verification owners',
    tags: ['Wiki Verification'],
    responses: {
      200: {
        description: 'Expiration processing summary',
        content: { 'application/json': { schema: ProcessVerificationExpiryResponseSchema } },
      },
    },
  });

  registry.register('AuditEvent', AuditEventSchema);
  registry.register('AuditLogQuery', AuditLogQuerySchema);
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/audit-log',
    summary: 'Query immutable append-only workspace Audit Log with filters',
    tags: ['Audit Log'],
    responses: {
      200: {
        description: 'Filtered audit log page',
        content: { 'application/json': { schema: AuditLogListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/audit-log/export',
    summary: 'Export filtered workspace Audit Log as CSV or JSON',
    tags: ['Audit Log'],
    responses: {
      200: { description: 'CSV or JSON audit log export' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/audit-log/process',
    summary: 'Drain pending event_outbox records into immutable audit_event rows',
    tags: ['Audit Log'],
    responses: {
      200: {
        description: 'Audit worker processing summary',
        content: { 'application/json': { schema: AuditLogProcessResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/audit/verify',
    summary: 'Verify SHA-256 hash-chain integrity across workspace audit_event records',
    tags: ['Audit Log'],
    responses: {
      200: {
        description: 'Hash-chain integrity verification result',
        content: { 'application/json': { schema: AuditChainVerificationResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/pages/{id}/views',
    summary: 'Record a privacy-respecting page view into daily aggregated counts',
    tags: ['Analytics'],
    request: {
      body: { content: { 'application/json': { schema: RecordPageViewRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Updated daily view counters',
        content: { 'application/json': { schema: RecordPageViewResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/analytics',
    summary: 'Get Page Analytics (views, unique viewers, and edit trend)',
    tags: ['Analytics'],
    responses: {
      200: {
        description: 'Page analytics summary',
        content: { 'application/json': { schema: PageAnalyticsResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/analytics',
    summary: 'Get Workspace Content Analytics dashboard summary',
    tags: ['Analytics'],
    responses: {
      200: {
        description: 'Workspace content analytics',
        content: { 'application/json': { schema: WorkspaceAnalyticsResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/retention',
    summary: 'Get workspace Trash auto-purge / data retention policy (defaults to unlimited)',
    tags: ['Retention'],
    responses: {
      200: {
        description: 'Workspace retention policy',
        content: { 'application/json': { schema: WorkspaceRetentionPolicySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/workspaces/{workspaceId}/retention',
    summary: 'Update workspace Trash auto-purge / data retention policy',
    tags: ['Retention'],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateWorkspaceRetentionPolicyRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated workspace retention policy',
        content: { 'application/json': { schema: WorkspaceRetentionPolicySchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/retention/purge-now',
    summary: 'Run configured Trash retention auto-purge job for a workspace',
    tags: ['Retention'],
    responses: {
      200: {
        description: 'Trash purge summary',
        content: { 'application/json': { schema: RunTrashRetentionPurgeResponseSchema } },
      },
    },
  });

  // Publish to Web (MS-09 Part 3)
  registry.registerPath({
    method: 'get',
    path: '/api/pages/{id}/publish',
    summary: 'Get Publish to Web configuration and effective workspace policy for a page',
    tags: ['Publish'],
    responses: {
      200: {
        description: 'Publish state',
        content: { 'application/json': { schema: PublishedPageSchema.nullable() } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/pages/{id}/publish',
    summary: 'Publish or update a page on the public web (/public/{slug})',
    tags: ['Publish'],
    request: {
      body: {
        content: { 'application/json': { schema: PublishPageRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Published page settings',
        content: { 'application/json': { schema: PublishedPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/pages/{id}/publish',
    summary: 'Unpublish a page from the public web',
    tags: ['Publish'],
    responses: {
      200: {
        description: 'Unpublished page state',
        content: { 'application/json': { schema: PublishedPageSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/published-pages',
    summary: 'List all published web pages in a workspace',
    tags: ['Publish'],
    responses: {
      200: {
        description: 'Published pages list',
        content: { 'application/json': { schema: PublishedPageListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/public/{slug}',
    summary: 'Fetch published web page content, breadcrumbs, children, and robots metadata',
    tags: ['Publish'],
    responses: {
      200: {
        description: 'Public page payload',
        content: { 'application/json': { schema: PublicPageViewResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/public/{slug}/search',
    summary: 'Search pages strictly inside a published page subtree',
    tags: ['Publish'],
    responses: {
      200: {
        description: 'Public subtree search results',
        content: { 'application/json': { schema: PublicSubtreeSearchResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/public/{slug}/duplicate',
    summary:
      'Duplicate a published page (and published sub-pages) as a template into a target workspace',
    tags: ['Publish'],
    request: {
      body: {
        content: { 'application/json': { schema: DuplicatePublicPageRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Duplicated page result',
        content: { 'application/json': { schema: DuplicatePublicPageResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/public/{slug}/content',
    summary: 'Edit a published page when allow_editing is enabled (logged-in users only)',
    tags: ['Publish'],
    request: {
      body: {
        content: { 'application/json': { schema: EditPublicPageContentRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated public page',
        content: { 'application/json': { schema: PublicPageViewResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/public/{slug}/comments',
    summary: 'Post a comment on a published page when allow_comments is enabled',
    tags: ['Publish'],
    request: {
      body: {
        content: { 'application/json': { schema: PublicCommentRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Created comment thread',
        content: { 'application/json': { schema: z.record(z.string(), z.unknown()) } },
      },
    },
  });

  // Bulk Workspace Exports & Print-Fidelity PDF (MS-09 Part 3)
  registry.registerPath({
    method: 'post',
    path: '/api/export/jobs',
    summary:
      'Create an async bulk workspace or subtree export job (Markdown/CSV, HTML, or Bulk PDF ZIP)',
    tags: ['Portability'],
    request: {
      body: {
        content: { 'application/json': { schema: CreateBulkExportRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Completed bulk export job (wait=true)',
        content: { 'application/json': { schema: BulkExportJobSchema } },
      },
      202: {
        description: 'Queued bulk export job',
        content: { 'application/json': { schema: BulkExportJobSchema } },
      },
      503: {
        description:
          'PDF export unavailable (headless Chromium missing or host memory < 1024 MiB); Markdown, HTML, and CSV exports remain available',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/export/jobs',
    summary: 'List bulk export jobs for a workspace',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'Bulk export jobs list',
        content: { 'application/json': { schema: BulkExportJobListResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/export/jobs/{id}',
    summary: 'Get status and metadata for a bulk export job',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'Bulk export job details',
        content: { 'application/json': { schema: BulkExportJobSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/export/jobs/{id}/download',
    summary: 'Download the completed ZIP archive for a bulk export job from BlobStore',
    tags: ['Portability'],
    responses: {
      200: {
        description: 'ZIP archive stream',
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/pages/{id}/export/pdf',
    summary: 'Render and download a print-fidelity single-page PDF via headless Chromium',
    tags: ['Portability'],
    request: {
      body: {
        content: { 'application/json': { schema: SinglePagePdfExportRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'PDF document bytes',
      },
      503: {
        description:
          'PDF export unavailable (headless Chromium missing or host memory < 1024 MiB); Markdown, HTML, and CSV exports remain available',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  // First-Admin Bootstrap & Security Inventory Contracts (MS-13 Part 1)
  registry.register('RouteSecurityClassification', RouteSecurityClassificationSchema);
  registry.register('BootstrapStatusResponse', BootstrapStatusResponseSchema);
  registry.register('InstanceBootstrapRequest', InstanceBootstrapRequestSchema);
  registry.register('InstanceBootstrapResponse', InstanceBootstrapResponseSchema);
  registry.register('WorkspaceBootstrapAdminRequest', WorkspaceBootstrapAdminRequestSchema);
  registry.register('WorkspaceBootstrapAdminResponse', WorkspaceBootstrapAdminResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/auth/bootstrap/status',
    summary: 'Check whether the instance requires one-time First-Admin Bootstrap',
    tags: ['Security'],
    responses: {
      200: {
        description: 'Current instance bootstrap status',
        content: { 'application/json': { schema: BootstrapStatusResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bootstrap',
    summary: 'One-time First-Admin Bootstrap creating the initial instance owner and workspace',
    tags: ['Security'],
    request: {
      body: {
        content: { 'application/json': { schema: InstanceBootstrapRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Initial owner, session, and workspace created',
        content: { 'application/json': { schema: InstanceBootstrapResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/security/bootstrap-admin',
    summary:
      'One-time First-Admin Bootstrap assigning the authenticated caller as workspace_owner on an unowned 0-member workspace',
    tags: ['Security'],
    request: {
      body: {
        content: { 'application/json': { schema: WorkspaceBootstrapAdminRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Workspace first admin bootstrapped',
        content: { 'application/json': { schema: WorkspaceBootstrapAdminResponseSchema } },
      },
    },
  });

  // Session Management & MFA (TOTP, Recovery Codes, WebAuthn/Passkeys) — MS-13 Part 2
  registry.register('SessionSummary', SessionSummarySchema);
  registry.register('ListSessionsResponse', ListSessionsResponseSchema);
  registry.register('RevokeSessionResponse', RevokeSessionResponseSchema);
  registry.register('RevokeAllSessionsRequest', RevokeAllSessionsRequestSchema);
  registry.register('RevokeAllSessionsResponse', RevokeAllSessionsResponseSchema);
  registry.register('MfaStatusResponse', MfaStatusResponseSchema);
  registry.register('TotpEnrollResponse', TotpEnrollResponseSchema);
  registry.register('TotpCodeRequest', TotpCodeRequestSchema);
  registry.register('TotpVerifyResponse', TotpVerifyResponseSchema);
  registry.register('TotpDisableResponse', TotpDisableResponseSchema);
  registry.register('RecoveryCodesResponse', RecoveryCodesResponseSchema);
  registry.register('RecoveryCodeVerifyRequest', RecoveryCodeVerifyRequestSchema);
  registry.register('RecoveryCodeVerifyResponse', RecoveryCodeVerifyResponseSchema);
  registry.register('PasskeySummary', PasskeySummarySchema);
  registry.register('PasskeyListResponse', PasskeyListResponseSchema);
  registry.register('PasskeyChallengeOptionsResponse', PasskeyChallengeOptionsResponseSchema);
  registry.register('PasskeyRegisterVerifyRequest', PasskeyRegisterVerifyRequestSchema);
  registry.register('PasskeyAuthVerifyRequest', PasskeyAuthVerifyRequestSchema);
  registry.register('PasskeyAuthVerifyResponse', PasskeyAuthVerifyResponseSchema);
  registry.register('DeletePasskeyResponse', DeletePasskeyResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/auth/sessions',
    summary: 'List active sessions owned by the authenticated user',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'Active sessions list (omitting raw tokens)',
        content: { 'application/json': { schema: ListSessionsResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/sessions/{id}/revoke',
    summary: 'Revoke a single active session owned by the authenticated user',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'Session revoked',
        content: { 'application/json': { schema: RevokeSessionResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      404: {
        description: 'Session not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/sessions/revoke-all',
    summary: 'Revoke all sessions owned by the authenticated user (optionally keeping current)',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: RevokeAllSessionsRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Sessions revoked',
        content: { 'application/json': { schema: RevokeAllSessionsResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/auth/mfa/status',
    summary: 'Get MFA enrollment and current-session MFA verification status',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'Current MFA status',
        content: { 'application/json': { schema: MfaStatusResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/totp/enroll',
    summary: 'Start RFC 6238 TOTP enrollment and receive otpauth URI',
    tags: ['Auth', 'Security'],
    responses: {
      201: {
        description: 'Pending TOTP enrollment secret and otpauth URI',
        content: { 'application/json': { schema: TotpEnrollResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      409: {
        description: 'TOTP already enabled',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/totp/verify',
    summary: 'Verify a 6-digit RFC 6238 TOTP code (activates pending factor or completes step-up)',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: TotpCodeRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'TOTP verified (includes 10 recovery codes on initial activation)',
        content: { 'application/json': { schema: TotpVerifyResponseSchema } },
      },
      401: {
        description: 'Invalid or replayed TOTP code',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/totp/disable',
    summary: 'Disable TOTP authenticator after verifying a TOTP or recovery code',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: TotpCodeRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'TOTP disabled and recovery codes cleared',
        content: { 'application/json': { schema: TotpDisableResponseSchema } },
      },
      401: {
        description: 'Invalid verification code',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/recovery-codes/regenerate',
    summary: 'Regenerate 10 single-use recovery codes after verifying a TOTP code',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: TotpCodeRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Freshly generated single-use recovery codes (shown once)',
        content: { 'application/json': { schema: RecoveryCodesResponseSchema } },
      },
      401: {
        description: 'Invalid verification code',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/recovery-codes/verify',
    summary: 'Consume a single-use recovery code to satisfy MFA step-up',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: RecoveryCodeVerifyRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Recovery code accepted and session marked MFA-verified',
        content: { 'application/json': { schema: RecoveryCodeVerifyResponseSchema } },
      },
      401: {
        description: 'Invalid or already-used recovery code',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/passkeys/register/options',
    summary: 'Generate WebAuthn/Passkey registration options and challenge',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'WebAuthn registration options',
        content: { 'application/json': { schema: PasskeyChallengeOptionsResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/passkeys/register/verify',
    summary: 'Verify WebAuthn registration attestation and save Passkey credential',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: PasskeyRegisterVerifyRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Passkey registered',
        content: { 'application/json': { schema: PasskeySummarySchema } },
      },
      400: {
        description: 'Invalid challenge or attestation response',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/auth/mfa/passkeys',
    summary: 'List WebAuthn/Passkey credentials registered for the current user',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'Registered passkeys',
        content: { 'application/json': { schema: PasskeyListResponseSchema } },
      },
      401: {
        description: 'Authentication required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/auth/mfa/passkeys/{id}',
    summary: 'Delete a Passkey credential owned by the current user',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'Passkey deleted',
        content: { 'application/json': { schema: DeletePasskeyResponseSchema } },
      },
      404: {
        description: 'Passkey not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/passkeys/authenticate/options',
    summary: 'Generate WebAuthn/Passkey assertion options and challenge',
    tags: ['Auth', 'Security'],
    responses: {
      200: {
        description: 'WebAuthn authentication options',
        content: { 'application/json': { schema: PasskeyChallengeOptionsResponseSchema } },
      },
      404: {
        description: 'No passkeys registered',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/auth/mfa/passkeys/authenticate/verify',
    summary: 'Verify WebAuthn/Passkey assertion and mark current session MFA-verified',
    tags: ['Auth', 'Security'],
    request: {
      body: {
        content: { 'application/json': { schema: PasskeyAuthVerifyRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Passkey verified and session marked MFA-verified',
        content: { 'application/json': { schema: PasskeyAuthVerifyResponseSchema } },
      },
      401: {
        description: 'Invalid assertion',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'Token',
    description:
      'Yesson Internal Integration Token or OAuth 2.1 Access Token (`Authorization: Bearer <token>`).',
  });
  registry.registerComponent('securitySchemes', 'scimBearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'SCIM Token',
    description:
      'Workspace-scoped SCIM 2.0 Provisioning Bearer Token (`Authorization: Bearer scim_...`).',
  });
  registry.registerComponent('securitySchemes', 'hostAdminBearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'Host Admin Token',
    description:
      'Machine-level Host Control Plane Token (`Authorization: Bearer <HOST_ADMIN_TOKEN>` or `X-Host-Admin-Token`). Never accepts workspace session cookies.',
  });

  // -------------------------------------------------------------------------
  // Host Control Plane (`/host-admin/*` — ADR-0009 / MS-16)
  // -------------------------------------------------------------------------
  registry.registerPath({
    method: 'get',
    path: '/host-admin/status',
    summary:
      'Inspect host-level runtime status, Postgres engine health, disk usage, and control-plane trust boundary posture (works in bootstrap mode when DB is stopped)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Host control-plane status',
        content: { 'application/json': { schema: HostStatusResponseSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/diagnostics/network',
    summary:
      'Inspect bind address, LAN interfaces, TLS posture, and LAN HTTPS PWA/WebAuthn readiness',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Host network and TLS diagnostics',
        content: { 'application/json': { schema: HostNetworkDiagnosticsResponseSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/backups',
    summary: 'List verified host backup snapshots under BACKUP_ROOT',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Host backup snapshots',
        content: { 'application/json': { schema: HostBackupListResponseSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/backups',
    summary: 'Create a SHA-256 verified host backup snapshot',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: CreateHostBackupRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Host backup snapshot created',
        content: { 'application/json': { schema: CreateHostBackupResponseSchema } },
      },
      400: {
        description: 'Invalid backup request',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/upgrade/status',
    summary: 'Read host upgrade and rollback state',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Host upgrade state',
        content: { 'application/json': { schema: HostUpgradeStatusResponseSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/host-admin/updates/check',
    summary:
      'Check GitHub Releases for latest stable Yesson tag (zero outbound calls in Local-only mode)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Latest stable release comparison or Local-only zero-egress notice',
        content: { 'application/json': { schema: HostUpdatesCheckResponseSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/upgrade/prepare',
    summary: 'Create mandatory pre-upgrade backup snapshot and prepare safe upgrade plan',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: PrepareHostUpgradeRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Pre-upgrade backup created and upgrade prepared',
        content: { 'application/json': { schema: PrepareHostUpgradeResponseSchema } },
      },
      400: {
        description: 'Invalid upgrade target version',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/upgrade/rollback',
    summary: 'Verify snapshot manifest integrity and execute 1-click rollback to a previous backup',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: RollbackHostUpgradeRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Rollback verified and applied',
        content: { 'application/json': { schema: RollbackHostUpgradeResponseSchema } },
      },
      400: {
        description: 'Invalid backup identifier',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Missing or invalid host-admin credentials',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace session cookie forbidden or loopback constraint violated',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      404: {
        description: 'Backup snapshot not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  // MS-17 Part 2: Storage Migration, rclone DR, 5-Gate Restore Drill & Host Mode Switcher
  const hostAdminErrorResponses = {
    401: {
      description: 'Missing or invalid host-admin credentials',
      content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
    },
    403: {
      description: 'Workspace session cookie forbidden or loopback constraint violated',
      content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
    },
  };

  registry.registerPath({
    method: 'get',
    path: '/host-admin/storage/migrations',
    summary: 'List storage migration jobs and active BlobStore driver summary',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Active storage config and migration job list',
        content: { 'application/json': { schema: StorageMigrationListResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/storage/migrations',
    summary: 'Run dry-run scan or mandatory SHA-256 verified BlobStore migration',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: StartStorageMigrationRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Completed storage migration job result',
        content: { 'application/json': { schema: StorageMigrationJobSchema } },
      },
      202: {
        description: 'Accepted asynchronous storage migration job',
        content: { 'application/json': { schema: StorageMigrationJobSchema } },
      },
      400: {
        description: 'Invalid storage target configuration or verify=false on live migration',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/storage/migrations/{jobId}',
    summary: 'Poll live byte/count progress and failure diagnostics for a storage migration job',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      params: z.object({ jobId: z.string().min(1) }),
    },
    responses: {
      200: {
        description: 'Storage migration job state',
        content: { 'application/json': { schema: StorageMigrationJobSchema } },
      },
      404: {
        description: 'Storage migration job not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/storage/cutover',
    summary:
      'Switch active BlobStore driver (hard-locked with 409 if failed > 0 or SHA-256 verification incomplete)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: StorageCutoverRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Active storage driver switched after verified migration',
        content: { 'application/json': { schema: StorageCutoverResponseSchema } },
      },
      409: {
        description: 'Cutover refused because migration failed or lacks SHA-256 verification',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/dr/config',
    summary: 'Read Tier-3 rclone remotes (redacted), backup/mirror schedule, and recent drills',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Host DR configuration and recent restore drill reports',
        content: { 'application/json': { schema: HostDrConfigResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/host-admin/dr/config',
    summary: 'Update nightly backup and Obsidian export mirror schedule configuration',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: UpdateHostDrScheduleRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated DR schedule configuration',
        content: { 'application/json': { schema: HostDrScheduleConfigSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/dr/remotes',
    summary: 'Create or update an encrypted Tier-3 rclone remote (secrets redacted in responses)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: UpsertRcloneRemoteRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Saved Tier-3 rclone remote summary (secrets redacted)',
        content: { 'application/json': { schema: RcloneRemoteSummarySchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/host-admin/dr/remotes/{remoteId}',
    summary: 'Delete a configured Tier-3 rclone remote',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      params: z.object({ remoteId: z.string().min(1) }),
    },
    responses: {
      200: {
        description: 'Remote deleted',
        content: { 'application/json': { schema: DeleteRcloneRemoteResponseSchema } },
      },
      404: {
        description: 'Remote not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/dr/remotes/{remoteId}/test',
    summary: 'Validate and test connectivity to a configured Tier-3 rclone remote (redacted)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      params: z.object({ remoteId: z.string().min(1) }),
    },
    responses: {
      200: {
        description: 'Connectivity test result',
        content: { 'application/json': { schema: RcloneRemoteTestResponseSchema } },
      },
      404: {
        description: 'Remote not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/host-admin/dr/restore-drills',
    summary: 'List historical 5-gate disaster recovery restore drill reports',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Restore drill history',
        content: { 'application/json': { schema: HostRestoreDrillListResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/dr/restore-drill',
    summary: 'Trigger an on-demand 5-gate disaster recovery restore drill on a backup snapshot',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: RunRestoreDrillRequestSchema } },
      },
    },
    responses: {
      201: {
        description: '5-gate restore drill report',
        content: { 'application/json': { schema: HostRestoreDrillReportSchema } },
      },
      404: {
        description: 'Backup snapshot not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/mode-switch/plan',
    summary:
      'Generate a verified Offline -> Local Host -> NAS/VPS mode-switch plan with SHA-256 snapshot',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: HostModeSwitchPlanRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Verified host mode switch plan',
        content: { 'application/json': { schema: HostModeSwitchPlanResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/mode-switch/execute',
    summary: 'Verify transfer snapshot + migration integrity and execute a guided host mode switch',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: HostModeSwitchExecuteRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Verified host mode switch completed',
        content: { 'application/json': { schema: HostModeSwitchExecuteResponseSchema } },
      },
      409: {
        description: 'Snapshot or blob migration integrity check failed',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  // MS-17 Part 3: Google Drive Tier-2/3 Production GA (ADR-0010 Option A — Zero CASA)
  registry.registerPath({
    method: 'get',
    path: '/host-admin/gdrive/config',
    summary:
      'Read Google Drive Tier-2/3 configuration (redacted), zero-CASA attestation, and copy-ready snippets',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    responses: {
      200: {
        description: 'Google Drive Tier-2/3 configuration',
        content: { 'application/json': { schema: GDriveConfigResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/host-admin/gdrive/config',
    summary:
      'Save Google Drive Tier-2/3 configuration with AES-256-GCM keyring-encrypted BYO OAuth or rclone S3 bridge secrets',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: UpsertGDriveConfigRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated Google Drive Tier-2/3 configuration (all secrets redacted)',
        content: { 'application/json': { schema: GDriveConfigResponseSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/host-admin/gdrive/test',
    summary:
      'Run live Google Drive connectivity, folder writeability, and storage quota test (or rclone serve s3 probe)',
    tags: ['Host Admin'],
    security: [{ hostAdminBearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: TestGDriveConnectivityRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Live Google Drive connectivity & quota test result',
        content: { 'application/json': { schema: GDriveTestResultSchema } },
      },
      ...hostAdminErrorResponses,
    },
  });

  // MS-19: Opt-In Mandatory-ACL RAG Infrastructure (ADR-0012 — Zero Embedded AI UI)
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/rag/config',
    summary: 'Get workspace RAG provider configuration (redacted; default-OFF)',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
    },
    responses: {
      200: {
        description: 'Workspace RAG provider configuration',
        content: { 'application/json': { schema: RagProviderConfigSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/workspaces/{workspaceId}/rag/config',
    summary:
      'Update workspace RAG provider configuration with AES-256-GCM keyring-encrypted API keys and egress consent guardrails',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: UpdateRagProviderConfigRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated workspace RAG provider configuration (redacted)',
        content: { 'application/json': { schema: RagProviderConfigSchema } },
      },
      400: {
        description: 'Validation or egress guardrail error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/rag/retrieve',
    summary:
      'Execute mandatory-ACL hybrid RRF retrieval returning cited chunks (graceful lexical-only degradation when embeddings are disabled)',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: RagRetrieveRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'ACL-filtered cited chunks with untrusted-data provenance envelope',
        content: { 'application/json': { schema: RagRetrieveResponseSchema } },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/rag/backfill',
    summary: 'List workspace RAG embedding backfill jobs',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
    },
    responses: {
      200: {
        description: 'Workspace RAG backfill jobs',
        content: { 'application/json': { schema: RagBackfillJobListResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/rag/backfill',
    summary: 'Start a crash-resumable, rate-throttled RAG embedding backfill job',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: StartRagBackfillRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Created RAG backfill job',
        content: { 'application/json': { schema: RagBackfillJobSchema } },
      },
      400: {
        description: 'Validation error or embeddings disabled',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/workspaces/{workspaceId}/rag/backfill/{jobId}',
    summary: 'Pause, resume, or cancel a workspace RAG backfill job',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema, jobId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: ControlRagBackfillRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated RAG backfill job state',
        content: { 'application/json': { schema: RagBackfillJobSchema } },
      },
      404: {
        description: 'Backfill job not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/rag/chunks',
    summary: 'List and filter indexed workspace RAG chunks for admin inspection',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      query: z.object({
        page_id: uuidV7Schema.optional(),
        q: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Paginated workspace RAG chunks',
        content: { 'application/json': { schema: RagChunkListResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/workspaces/{workspaceId}/rag/chunks/{chunkId}',
    summary:
      'Manually edit an indexed RAG chunk, recalculate SHA-256 content hash, and optionally re-embed',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema, chunkId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: RagChunkUpdateRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated RAG chunk item',
        content: { 'application/json': { schema: RagChunkItemSchema } },
      },
      404: {
        description: 'Chunk not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/rag/chunks/{chunkId}',
    summary: 'Delete an indexed RAG chunk from PostgreSQL and any configured external vector store',
    tags: ['RAG Infrastructure'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema, chunkId: uuidV7Schema }),
    },
    responses: {
      200: {
        description: 'Deleted RAG chunk confirmation',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.literal(true), id: uuidV7Schema }),
          },
        },
      },
      404: {
        description: 'Chunk not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  // MS-23E: opt-in content translation through an administrator-chosen provider
  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/translation/config',
    summary: 'Get workspace translation settings (API key masked; off by default)',
    tags: ['Translation'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
    },
    responses: {
      200: {
        description: 'Workspace translation settings',
        content: { 'application/json': { schema: WorkspaceTranslationConfigSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace membership required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/workspaces/{workspaceId}/translation/config',
    summary: 'Update workspace translation settings',
    tags: ['Translation'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: UpdateWorkspaceTranslationConfigRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated workspace translation settings',
        content: { 'application/json': { schema: WorkspaceTranslationConfigSchema } },
      },
      400: {
        description: 'Validation error or endpoint blocked by network policy',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/translation/test',
    summary: 'Test a translation provider with a fixed sample sentence',
    tags: ['Translation'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: TestTranslationConnectionRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Result of the connection test',
        content: { 'application/json': { schema: TestTranslationConnectionResponseSchema } },
      },
      400: {
        description: 'Validation error or endpoint blocked by network policy',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Workspace admin permission required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/translation/translate',
    summary: 'Translate text taken from a page the caller can read',
    tags: ['Translation'],
    request: {
      params: z.object({ workspaceId: uuidV7Schema }),
      body: {
        content: { 'application/json': { schema: TranslateContentRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Translations in request order',
        content: { 'application/json': { schema: TranslateContentResponseSchema } },
      },
      400: {
        description: 'Validation error or endpoint blocked by network policy',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      403: {
        description: 'Translation is off or workspace membership required',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      404: {
        description: 'Page not found',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
      502: {
        description: 'The translation service could not be used',
        content: { 'application/json': { schema: ApiErrorEnvelopeSchema } },
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  const serverUrl = options.serverUrl ?? 'http://localhost:3001';

  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Yesson API',
      version: options.version ?? '0.1.0',
      description: 'Yesson contracts-first REST API specification.',
    },
    servers: [{ url: serverUrl }],
  }) as unknown as OpenApiDocument;
}
