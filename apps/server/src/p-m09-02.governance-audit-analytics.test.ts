import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { escapeAuditCsvCell } from './modules/audit/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M09-02: Private Teamspaces, Wiki Verification, Immutable Audit Log, Analytics & Data Retention', () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof createDatabase>;

  const workspaceId = createUuidV7();
  let ownerId: string;
  let memberId: string;
  let outsiderId: string;
  let guestId: string;

  let openDefaultTsId: string;
  let closedTsId: string;
  let privateTsId: string;
  let privatePageId: string;
  let publicWikiPageId: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
    });

    // Seed workspace + 4 real users
    const now = new Date();
    const uniqueSuffix = workspaceId.slice(-12);
    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: 'P-M09-02 Governance Test WS',
        slug: `p-m09-02-${uniqueSuffix}`,
        created_at: now,
        updated_at: now,
      })
      .execute();

    // Sign up Owner via Better Auth so email sign-in works for login audit testing
    const ownerEmail = `owner-${uniqueSuffix}@yesson.test`;
    const signUpOwner = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        email: ownerEmail,
        password: 'StrongPassword123!',
        name: 'Workspace Owner',
      },
    });
    expect(signUpOwner.statusCode).toBe(201);
    ownerId = (signUpOwner.json() as { user: { id: string } }).user.id;

    memberId = createUuidV7();
    outsiderId = createUuidV7();
    guestId = createUuidV7();

    await db
      .insertInto('user')
      .values([
        {
          id: memberId,
          email: `member-${uniqueSuffix}@yesson.test`,
          email_verified: true,
          name: 'Regular Member',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: outsiderId,
          email: `outsider-${uniqueSuffix}@yesson.test`,
          email_verified: true,
          name: 'Second Member',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: guestId,
          email: `guest-${uniqueSuffix}@external.test`,
          email_verified: true,
          name: 'External Guest',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    // Seed owner directly as initial workspace_owner (0-member workspaces fail closed on POST /members — BUG-030)
    await db
      .insertInto('workspace_member')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        user_id: ownerId,
        role: 'workspace_owner',
        status: 'active',
        scim_managed: false,
        external_id: null,
        suspended_at: null,
        invited_by: ownerId,
        joined_at: now,
        created_at: now,
        updated_at: now,
      })
      .execute();
  });

  afterAll(async () => {
    if (db) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
      if (ownerId) {
        await db
          .deleteFrom('user')
          .where('id', 'in', [ownerId, memberId, outsiderId, guestId])
          .execute();
      }
      await db.destroy();
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces Open/Closed/Private teamspace governance, default auto-join, last-owner protection, and strict Private invisibility (zero-leak)', async () => {
    // 1. Owner creates Open (is_default: true), Closed, and Private teamspaces
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        name: 'General Engineering',
        visibility: 'open',
        is_default: true,
      },
    });
    expect(openRes.statusCode).toBe(201);
    const openTs = openRes.json() as {
      id: string;
      is_default: boolean;
      current_user_role: string;
      member_count: number;
    };
    openDefaultTsId = openTs.id;
    expect(openTs.is_default).toBe(true);
    expect(openTs.current_user_role).toBe('owner');
    expect(openTs.member_count).toBe(1);

    const closedRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        name: 'Finance Ops',
        visibility: 'closed',
        is_default: false,
      },
    });
    expect(closedRes.statusCode).toBe(201);
    closedTsId = (closedRes.json() as { id: string }).id;

    const privateRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        name: 'Executive Board Secret',
        visibility: 'private',
        is_default: false,
      },
    });
    expect(privateRes.statusCode).toBe(201);
    privateTsId = (privateRes.json() as { id: string }).id;

    // 2. Add new regular member and guest -> member auto-joins Open default teamspace, guest does NOT
    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/members`,
      headers: { 'x-actor-id': ownerId },
      payload: { user_id: memberId, role: 'member', actor_id: ownerId },
    });
    expect(addMemberRes.statusCode).toBe(201);

    const addOutsiderRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/members`,
      headers: { 'x-actor-id': ownerId },
      payload: { user_id: outsiderId, role: 'member', actor_id: ownerId },
    });
    expect(addOutsiderRes.statusCode).toBe(201);

    const addGuestRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/members`,
      headers: { 'x-actor-id': ownerId },
      payload: { user_id: guestId, role: 'guest', actor_id: ownerId },
    });
    expect(addGuestRes.statusCode).toBe(201);

    // Check auto-join membership in Open default teamspace
    const openMembersRes = await app.inject({
      method: 'GET',
      url: `/api/teamspaces/${openDefaultTsId}/members?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': memberId },
    });
    expect(openMembersRes.statusCode).toBe(200);
    const openMemberIds = (
      openMembersRes.json() as { results: Array<{ user_id: string }> }
    ).results.map((m) => m.user_id);
    expect(openMemberIds).toContain(ownerId);
    expect(openMemberIds).toContain(memberId);
    expect(openMemberIds).not.toContain(guestId);

    // 3. Create a secret page inside Private teamspace and a public page in Open teamspace
    const createPrivatePage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        teamspace_id: privateTsId,
        title: 'Project Zircon Acquisition Memo',
      },
    });
    expect(createPrivatePage.statusCode).toBe(201);
    privatePageId = (createPrivatePage.json() as { id: string }).id;

    const createPublicPage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        teamspace_id: openDefaultTsId,
        title: 'Engineering Onboarding Handbook',
      },
    });
    expect(createPublicPage.statusCode).toBe(201);
    publicWikiPageId = (createPublicPage.json() as { id: string }).id;

    // 4. Non-member (memberId) MUST NEVER see Private teamspace or its page anywhere (zero-leak)
    const listAsMember = await app.inject({
      method: 'GET',
      url: `/api/teamspaces?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': memberId },
    });
    expect(listAsMember.statusCode).toBe(200);
    const memberVisibleIds = (
      listAsMember.json() as { results: Array<{ id: string }> }
    ).results.map((t) => t.id);
    expect(memberVisibleIds).toContain(openDefaultTsId);
    expect(memberVisibleIds).toContain(closedTsId);
    expect(memberVisibleIds).not.toContain(privateTsId);

    // Guest sees 0 teamspaces
    const listAsGuest = await app.inject({
      method: 'GET',
      url: `/api/teamspaces?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': guestId },
    });
    expect(listAsGuest.statusCode).toBe(200);
    expect((listAsGuest.json() as { results: unknown[] }).results).toHaveLength(0);

    // Direct GET /members /join /create-page on Private teamspace -> 404 zero-leak!
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/teamspaces/${privateTsId}?workspace_id=${workspaceId}`,
          headers: { 'x-actor-id': memberId },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/teamspaces/${privateTsId}/members?workspace_id=${workspaceId}`,
          headers: { 'x-actor-id': memberId },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/teamspaces/${privateTsId}/join`,
          headers: { 'x-actor-id': memberId },
          payload: { workspace_id: workspaceId },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/pages',
          headers: { 'x-actor-id': memberId },
          payload: {
            workspace_id: workspaceId,
            teamspace_id: privateTsId,
            title: 'Unauthorized private page',
          },
        })
      ).statusCode,
    ).toBe(404);

    // Closed teamspace self-join -> 403 forbidden
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/teamspaces/${closedTsId}/join`,
          headers: { 'x-actor-id': memberId },
          payload: { workspace_id: workspaceId },
        })
      ).statusCode,
    ).toBe(403);

    // Search, Graph, Backlinks, and direct page GET leak 0 private titles/IDs
    const searchAsMember = await app.inject({
      method: 'GET',
      url: `/internal/search?workspace_id=${workspaceId}&q=Zircon`,
      headers: { 'x-actor-id': memberId },
    });
    expect(searchAsMember.statusCode).toBe(200);
    const searchBody = searchAsMember.json() as { items: unknown[]; total: number };
    expect(searchBody.items).toHaveLength(0);
    expect(searchBody.total).toBe(0);
    expect(JSON.stringify(searchBody.items)).not.toContain('Zircon');
    expect(JSON.stringify(searchBody.items)).not.toContain(privatePageId);

    const graphAsMember = await app.inject({
      method: 'GET',
      url: `/api/graph?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': memberId },
    });
    expect(graphAsMember.statusCode).toBe(200);
    expect(JSON.stringify(graphAsMember.json())).not.toContain(privatePageId);

    const getPrivatePageAsMember = await app.inject({
      method: 'GET',
      url: `/internal/pages/${privatePageId}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': memberId },
    });
    expect(getPrivatePageAsMember.statusCode).toBe(404);

    // 5. Last-owner guard returns 409 conflict
    const demoteLastOwner = await app.inject({
      method: 'PATCH',
      url: `/api/teamspaces/${privateTsId}/members/${ownerId}`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, role: 'member' },
    });
    expect(demoteLastOwner.statusCode).toBe(409);

    const leaveLastOwner = await app.inject({
      method: 'POST',
      url: `/api/teamspaces/${privateTsId}/leave`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(leaveLastOwner.statusCode).toBe(409);

    // 6. Owner invites memberId to Private teamspace -> immediately visible!
    const addPrivateMember = await app.inject({
      method: 'POST',
      url: `/api/teamspaces/${privateTsId}/members`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, user_id: memberId, role: 'member' },
    });
    expect(addPrivateMember.statusCode).toBe(201);

    const getPrivateTsNow = await app.inject({
      method: 'GET',
      url: `/api/teamspaces/${privateTsId}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': memberId },
    });
    expect(getPrivateTsNow.statusCode).toBe(200);
    expect((getPrivateTsNow.json() as { name: string }).name).toBe('Executive Board Secret');
  });

  it('supports Wiki Verification lifecycle (90d/custom/indefinite) and delivers idempotent Inbox expiry reminder', async () => {
    // 1. Verify page with 90 days preset
    const v90Res = await app.inject({
      method: 'PUT',
      url: `/api/pages/${publicWikiPageId}/verification`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        owner_id: memberId,
        preset: '90_days',
      },
    });
    expect(v90Res.statusCode).toBe(200);
    const v90 = v90Res.json() as { status: string; preset: string; expires_at: string | null };
    expect(v90.status).toBe('verified');
    expect(v90.preset).toBe('90_days');
    expect(v90.expires_at).not.toBeNull();

    // 2. Verify with indefinite preset -> expires_at is null
    const vIndefRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${publicWikiPageId}/verification`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        owner_id: memberId,
        preset: 'indefinite',
      },
    });
    expect(vIndefRes.statusCode).toBe(200);
    expect((vIndefRes.json() as { expires_at: string | null }).expires_at).toBeNull();

    // 3. Verify with custom expiry in the past -> status === 'expired'
    const pastIso = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const vExpiredRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${publicWikiPageId}/verification`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        owner_id: memberId,
        preset: 'custom',
        expires_at: pastIso,
      },
    });
    expect(vExpiredRes.statusCode).toBe(200);
    expect((vExpiredRes.json() as { status: string }).status).toBe('expired');

    // 4. Process expirations -> delivers exactly 1 Inbox notification to memberId
    const proc1 = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/wiki/process-expirations`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(proc1.statusCode).toBe(200);
    const p1Body = proc1.json() as {
      expired_count: number;
      notifications_created: number;
      block_ids: string[];
    };
    expect(p1Body.expired_count).toBe(1);
    expect(p1Body.notifications_created).toBe(1);
    expect(p1Body.block_ids).toContain(publicWikiPageId);

    // Re-running is strictly idempotent (0 duplicates)
    const proc2 = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/wiki/process-expirations`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(proc2.statusCode).toBe(200);
    expect((proc2.json() as { notifications_created: number }).notifications_created).toBe(0);

    // Confirm Inbox contains the verification_expired notification
    const inboxRes = await app.inject({
      method: 'GET',
      url: `/internal/inbox?workspace_id=${workspaceId}&user_id=${memberId}&filter=unread`,
      headers: { 'x-actor-id': memberId },
    });
    expect(inboxRes.statusCode).toBe(200);
    const inboxItems = (
      inboxRes.json() as { items: Array<{ kind: string; page_id: string | null; title: string }> }
    ).items;
    const expiryNotif = inboxItems.find(
      (n) => n.kind === 'verification_expired' && n.page_id === publicWikiPageId,
    );
    expect(expiryNotif).toBeDefined();
    expect(expiryNotif?.title).toContain('Engineering Onboarding Handbook');

    // Re-verifying resets expiry_notified_at and restores verified status
    const reVerifyRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${publicWikiPageId}/verification`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        owner_id: memberId,
        preset: '90_days',
      },
    });
    expect(reVerifyRes.statusCode).toBe(200);
    const reVerified = reVerifyRes.json() as { status: string; expiry_notified_at: string | null };
    expect(reVerified.status).toBe('verified');
    expect(reVerified.expiry_notified_at).toBeNull();
  });

  it('captures complete immutable Audit Log from event_outbox, enforces DB append-only trigger, filters & exports CSV/JSON', async () => {
    // Trigger diverse auditable events:
    // 1. Login
    const ownerRow = await db
      .selectFrom('user')
      .select('email')
      .where('id', '=', ownerId)
      .executeTakeFirstOrThrow();
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: ownerRow.email, password: 'StrongPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);

    // 2. SCIM token creation
    const scimRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/scim/tokens`,
      headers: { 'x-actor-id': ownerId },
      payload: { name: 'Okta SCIM' },
    });
    expect(scimRes.statusCode).toBe(201);

    // 3. Permission edit + Public link publish
    const permRes = await app.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        block_id: publicWikiPageId,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
      },
    });
    expect(permRes.statusCode).toBe(200);

    // 4. API Integration + token creation
    const integRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        name: 'Audit Test Bot',
        kind: 'internal',
      },
    });
    expect(integRes.statusCode).toBe(201);

    // 5. Database creation + CSV export
    const createDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        title: 'Audit Export DB',
      },
    });
    expect(createDbRes.statusCode).toBe(201);
    const dbId = (createDbRes.json() as { id: string }).id;

    const csvExportRes = await app.inject({
      method: 'GET',
      url: `/api/databases/${dbId}/export/csv?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(csvExportRes.statusCode).toBe(200);

    // 6. Block delete
    const tempPage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, title: 'Temp Page To Delete' },
    });
    const tempPageId = (tempPage.json() as { id: string }).id;
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/internal/blocks/${tempPageId}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(delRes.statusCode).toBe(200);

    // Drain outbox -> audit_event
    const proc1 = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/audit-log/process`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(proc1.statusCode).toBe(200);
    expect((proc1.json() as { audit_events_created: number }).audit_events_created).toBeGreaterThan(
      5,
    );

    // Idempotent second run
    const proc2 = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/audit-log/process`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(proc2.statusCode).toBe(200);
    expect((proc2.json() as { audit_events_created: number }).audit_events_created).toBe(0);

    // Non-admin member is blocked with 403
    const memberAuditRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log`,
      headers: { 'x-actor-id': memberId },
    });
    expect(memberAuditRes.statusCode).toBe(403);

    // Admin sees all expected event types
    const allAuditRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log?limit=200`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(allAuditRes.statusCode).toBe(200);
    const allEvents = (
      allAuditRes.json() as {
        results: Array<{
          id: string;
          event_type: string;
          category: string;
          target_id: string | null;
        }>;
      }
    ).results;
    const types = new Set(allEvents.map((e) => e.event_type));
    expect(types.has('auth.login_succeeded')).toBe(true);
    expect(types.has('scim_token.created')).toBe(true);
    expect(types.has('permission_rule.upserted')).toBe(true);
    expect(types.has('integration_token.created')).toBe(true);
    expect(types.has('export.csv_completed')).toBe(true);
    expect(types.has('block.deleted')).toBe(true);
    expect(types.has('teamspace.created')).toBe(true);
    expect(types.has('wiki.page_verified')).toBe(true);

    // Verify public_link rule is categorized under 'publish'
    const publishEv = allEvents.find(
      (e) => e.event_type === 'permission_rule.upserted' && e.target_id === publicWikiPageId,
    );
    expect(publishEv?.category).toBe('publish');

    // Verify DB-level append-only immutability trigger blocks UPDATE and direct DELETE
    const sampleId = allEvents[0]!.id;
    await expect(
      sql`UPDATE audit_event SET summary = 'tampered' WHERE id = ${sampleId}::uuid`.execute(db),
    ).rejects.toThrow(/append-only/i);

    await expect(
      sql`DELETE FROM audit_event WHERE id = ${sampleId}::uuid`.execute(db),
    ).rejects.toThrow(/append-only/i);

    // Verify filters: actor_id, event_type, target_id, date_from/date_to
    const filteredRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log?actor_id=${ownerId}&event_type=wiki.page_verified&target_id=${publicWikiPageId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filtered = (filteredRes.json() as { results: Array<{ event_type: string }> }).results;
    expect(filtered.length).toBeGreaterThanOrEqual(1);
    expect(filtered.every((e) => e.event_type === 'wiki.page_verified')).toBe(true);

    // Verify CSV & JSON export + formula-injection neutralization
    expect(escapeAuditCsvCell('=cmd|calc')).toBe("'=cmd|calc");
    expect(escapeAuditCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");

    const exportCsv = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log/export?format=csv`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(exportCsv.statusCode).toBe(200);
    expect(exportCsv.headers['content-type']).toContain('text/csv');
    expect(exportCsv.body).toContain('auth.login_succeeded');

    const exportJson = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log/export?format=json`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(exportJson.statusCode).toBe(200);
    const parsedExport = exportJson.json() as { count: number; events: unknown[] };
    expect(parsedExport.count).toBeGreaterThan(5);
  });

  it('aggregates privacy-respecting Page Analytics and Workspace Content Analytics with Private ACL isolation', async () => {
    // Record 3 views from 2 distinct users on same day (2 from owner, 1 from member)
    for (const viewer of [ownerId, ownerId, memberId]) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/pages/${publicWikiPageId}/views`,
        headers: { 'x-actor-id': viewer },
        payload: { workspace_id: workspaceId },
      });
      expect(r.statusCode).toBe(200);
    }

    // Seed an edit activity row for edit trend
    await db
      .insertInto('page_activity')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        page_id: publicWikiPageId,
        category: 'edit',
        event_type: 'block.updated',
        actor_id: ownerId,
        summary: 'Updated onboarding guide',
        metadata: JSON.stringify({}),
        created_at: new Date(),
      })
      .execute();

    // Verify Page Analytics
    const pageStatsRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${publicWikiPageId}/analytics?workspace_id=${workspaceId}&days=7`,
      headers: { 'x-actor-id': memberId },
    });
    expect(pageStatsRes.statusCode).toBe(200);
    const pageStats = pageStatsRes.json() as {
      total_views: number;
      unique_viewers: number;
      total_edits: number;
      daily: Array<{ views: number; unique_viewers: number; edits: number }>;
    };
    expect(pageStats.total_views).toBe(3);
    expect(pageStats.unique_viewers).toBe(2);
    expect(pageStats.total_edits).toBeGreaterThanOrEqual(1);
    expect(pageStats.daily).toHaveLength(7);

    // Verify zero PII in page_view_viewer_daily (only 64-char hex HMAC)
    const viewerRows = await db
      .selectFrom('page_view_viewer_daily')
      .select('viewer_hash')
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', publicWikiPageId)
      .execute();
    expect(viewerRows).toHaveLength(2);
    for (const vr of viewerRows) {
      expect(vr.viewer_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(vr.viewer_hash).not.toContain(ownerId);
    }

    // Non-member (outsiderId) cannot view analytics on Private teamspace page (404 zero-leak)
    const privateAnalyticsAsOutsider = await app.inject({
      method: 'GET',
      url: `/api/pages/${privatePageId}/analytics?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': outsiderId },
    });
    expect(privateAnalyticsAsOutsider.statusCode).toBe(404);

    // Workspace Content Analytics (Admin only)
    const wsStatsMember = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/analytics`,
      headers: { 'x-actor-id': memberId },
    });
    expect(wsStatsMember.statusCode).toBe(403);

    const wsStatsOwner = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/analytics?days=30`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(wsStatsOwner.statusCode).toBe(200);
    const wsStats = wsStatsOwner.json() as {
      total_views: number;
      unique_viewers: number;
      verified_pages: number;
      active_contributors: number;
      top_pages: Array<{ block_id: string; views: number }>;
    };
    expect(wsStats.total_views).toBe(3);
    expect(wsStats.unique_viewers).toBe(2);
    expect(wsStats.verified_pages).toBe(1);
    expect(wsStats.active_contributors).toBeGreaterThanOrEqual(1);
    expect(wsStats.top_pages[0]?.block_id).toBe(publicWikiPageId);
  });

  it('defaults to unlimited Trash retention (R1) and executes configurable Trash auto-purge accurately', async () => {
    // 1. Default policy is unlimited (auto_purge_enabled = false, trash_retention_days = null)
    const defRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/retention`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(defRes.statusCode).toBe(200);
    const defPolicy = defRes.json() as {
      auto_purge_enabled: boolean;
      trash_retention_days: number | null;
    };
    expect(defPolicy.auto_purge_enabled).toBe(false);
    expect(defPolicy.trash_retention_days).toBeNull();

    // 2. Enabling auto-purge without retention days fails validation (400)
    const badRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/retention`,
      headers: { 'x-actor-id': ownerId },
      payload: { auto_purge_enabled: true, trash_retention_days: null },
    });
    expect(badRes.statusCode).toBe(400);

    // 3. Create 2 pages and trash both: backdate one to 45 days ago, keep one at 5 days ago
    const oldPage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, title: 'Old Trashed Page' },
    });
    const oldPageId = (oldPage.json() as { id: string }).id;

    const recentPage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, title: 'Recent Trashed Page' },
    });
    const recentPageId = (recentPage.json() as { id: string }).id;

    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 86_400_000);
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000);

    await db
      .updateTable('block')
      .set({ deleted_at: fortyFiveDaysAgo })
      .where('id', '=', oldPageId)
      .execute();
    await db
      .updateTable('block')
      .set({ deleted_at: fiveDaysAgo })
      .where('id', '=', recentPageId)
      .execute();

    // Enable 30-day retention policy
    const enableRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/retention`,
      headers: { 'x-actor-id': ownerId },
      payload: { auto_purge_enabled: true, trash_retention_days: 30 },
    });
    expect(enableRes.statusCode).toBe(200);

    // Run purge now
    const purgeRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/retention/purge-now`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(purgeRes.statusCode).toBe(200);
    expect((purgeRes.json() as { purged_blocks: number }).purged_blocks).toBe(1);

    // Old trashed page is permanently gone; 5-day-old trashed page still exists in Trash
    const oldStillExists = await db
      .selectFrom('block')
      .select('id')
      .where('id', '=', oldPageId)
      .executeTakeFirst();
    const recentStillExists = await db
      .selectFrom('block')
      .select('id')
      .where('id', '=', recentPageId)
      .executeTakeFirst();
    expect(oldStillExists).toBeUndefined();
    expect(recentStillExists?.id).toBe(recentPageId);

    // Audit Log records retention.trash_purged
    const auditAfterPurge = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/audit-log?event_type=retention.trash_purged`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(auditAfterPurge.statusCode).toBe(200);
    expect(
      (auditAfterPurge.json() as { results: unknown[] }).results.length,
    ).toBeGreaterThanOrEqual(1);
  });
});
