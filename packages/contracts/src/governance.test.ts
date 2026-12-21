import { describe, expect, it } from 'vitest';
import {
  AuditLogQuerySchema,
  NotificationKindSchema,
  UpdateTeamspaceMemberRoleRequestSchema,
  UpdateWorkspaceRetentionPolicyRequestSchema,
  VerifyPageRequestSchema,
  buildOpenApiDocument,
  createUuidV7,
} from './index.js';

describe('@yesson/contracts governance, wiki, audit, analytics & retention schemas (P-M09-02)', () => {
  it('validates Wiki Verification presets and enforces expires_at on custom preset', () => {
    const wsId = createUuidV7();
    const ownerId = createUuidV7();

    const ninety = VerifyPageRequestSchema.parse({
      workspace_id: wsId,
      owner_id: ownerId,
      preset: '90_days',
    });
    expect(ninety.preset).toBe('90_days');

    const indefinite = VerifyPageRequestSchema.parse({
      workspace_id: wsId,
      owner_id: ownerId,
      preset: 'indefinite',
    });
    expect(indefinite.preset).toBe('indefinite');

    expect(
      VerifyPageRequestSchema.safeParse({
        workspace_id: wsId,
        owner_id: ownerId,
        preset: 'custom',
      }).success,
    ).toBe(false);

    const customOk = VerifyPageRequestSchema.parse({
      workspace_id: wsId,
      owner_id: ownerId,
      preset: 'custom',
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(customOk.expires_at).toBeTruthy();
  });

  it('includes verification_expired in NotificationKindSchema', () => {
    expect(NotificationKindSchema.parse('verification_expired')).toBe('verification_expired');
  });

  it('validates Audit Log query filters and Teamspace role updates', () => {
    const wsId = createUuidV7();
    const actorId = createUuidV7();

    const q = AuditLogQuerySchema.parse({
      actor_id: actorId,
      category: 'permissions',
      event_type: 'permission_rule.upserted',
      limit: '25',
    });
    expect(q.limit).toBe(25);
    expect(q.category).toBe('permissions');

    const roleReq = UpdateTeamspaceMemberRoleRequestSchema.parse({
      workspace_id: wsId,
      role: 'owner',
    });
    expect(roleReq.role).toBe('owner');
  });

  it('enforces trash_retention_days >= 1 when auto_purge_enabled is true', () => {
    expect(
      UpdateWorkspaceRetentionPolicyRequestSchema.safeParse({
        auto_purge_enabled: true,
        trash_retention_days: null,
      }).success,
    ).toBe(false);

    const enabled = UpdateWorkspaceRetentionPolicyRequestSchema.parse({
      auto_purge_enabled: true,
      trash_retention_days: 30,
    });
    expect(enabled.trash_retention_days).toBe(30);

    const unlimited = UpdateWorkspaceRetentionPolicyRequestSchema.parse({
      auto_purge_enabled: false,
      trash_retention_days: null,
    });
    expect(unlimited.auto_purge_enabled).toBe(false);
  });

  it('registers all P-M09-02 Teamspaces, Wiki Verification, Audit Log, Analytics & Retention paths in OpenAPI 3.1', () => {
    const doc = buildOpenApiDocument();
    const paths = doc.paths as Record<string, unknown>;

    expect(paths['/api/teamspaces/{id}/join']).toBeDefined();
    expect(paths['/api/teamspaces/{id}/leave']).toBeDefined();
    expect(paths['/api/teamspaces/{teamspaceId}/members/{userId}']).toBeDefined();
    expect(paths['/api/pages/{id}/verification']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/wiki/process-expirations']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/audit-log']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/audit-log/export']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/audit-log/process']).toBeDefined();
    expect(paths['/api/pages/{id}/views']).toBeDefined();
    expect(paths['/api/pages/{id}/analytics']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/analytics']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/retention']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/retention/purge-now']).toBeDefined();
  });
});
