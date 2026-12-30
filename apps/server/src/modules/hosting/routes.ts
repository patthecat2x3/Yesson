import {
  CreateHostBackupRequestSchema,
  HostModeSwitchExecuteRequestSchema,
  HostModeSwitchPlanRequestSchema,
  PrepareHostUpgradeRequestSchema,
  RollbackHostUpgradeRequestSchema,
  RunRestoreDrillRequestSchema,
  StartStorageMigrationRequestSchema,
  StorageCutoverRequestSchema,
  TestGDriveConnectivityRequestSchema,
  UpdateHostDrScheduleRequestSchema,
  UpsertGDriveConfigRequestSchema,
  UpsertRcloneRemoteRequestSchema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { type HostAdminGuardOptions, registerHostAdminGuardHook } from './guard.js';
import type { HostingControlPlaneService } from './service.js';

function parseOrThrow<T>(
  schema: {
    safeParse: (
      v: unknown,
    ) => { success: true; data: T } | { success: false; error: { issues: unknown[] } };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_error', 'Request validation failed', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/**
 * Registers the dedicated machine-level Host Control Plane strictly under `/host-admin/*`.
 * Mounted inside an encapsulated Fastify plugin whose fail-closed `HostAdminGuard` hook runs
 * before every route handler and unconditionally rejects Workspace Owner/Admin session cookies (403).
 */
export async function registerHostingRoutes(
  app: FastifyInstance,
  hostingService: HostingControlPlaneService,
  guardOptions: HostAdminGuardOptions,
): Promise<void> {
  await app.register(
    async (hostAdminApp) => {
      registerHostAdminGuardHook(hostAdminApp, guardOptions);

      hostAdminApp.get('/status', async (request, reply) => {
        if (!request.hostAdminAuth) {
          throw new HttpError(401, 'unauthorized', 'Host admin authentication required');
        }
        const status = await hostingService.getHostStatus(request.hostAdminAuth);
        return reply.status(200).send(status);
      });

      hostAdminApp.get('/diagnostics/network', async (_request, reply) => {
        const diagnostics = hostingService.getNetworkDiagnostics();
        return reply.status(200).send(diagnostics);
      });

      hostAdminApp.get('/backups', async (_request, reply) => {
        const backups = await hostingService.listBackups();
        return reply.status(200).send(backups);
      });

      hostAdminApp.post('/backups', async (request, reply) => {
        const body = parseOrThrow(CreateHostBackupRequestSchema, request.body ?? {});
        const created = await hostingService.createBackup(body);
        return reply.status(201).send(created);
      });

      hostAdminApp.get('/upgrade/status', async (_request, reply) => {
        const status = await hostingService.getUpgradeStatus();
        return reply.status(200).send(status);
      });

      hostAdminApp.post('/upgrade/prepare', async (request, reply) => {
        const body = parseOrThrow(PrepareHostUpgradeRequestSchema, request.body ?? {});
        const prepared = await hostingService.prepareUpgrade(body);
        return reply.status(201).send(prepared);
      });

      hostAdminApp.post('/upgrade/rollback', async (request, reply) => {
        const body = parseOrThrow(RollbackHostUpgradeRequestSchema, request.body ?? {});
        const rolledBack = await hostingService.rollbackUpgrade(body);
        return reply.status(200).send(rolledBack);
      });

      // MS-17 Part 2: Visual Storage Migration Wizard
      hostAdminApp.get('/storage/migrations', async (_request, reply) => {
        const listed = hostingService.listStorageMigrations();
        return reply.status(200).send(listed);
      });

      hostAdminApp.post('/storage/migrations', async (request, reply) => {
        const body = parseOrThrow(StartStorageMigrationRequestSchema, request.body ?? {});
        const job = await hostingService.startStorageMigration(body);
        return reply.status(body.async ? 202 : 201).send(job);
      });

      hostAdminApp.get('/storage/migrations/:jobId', async (request, reply) => {
        const { jobId } = request.params as { jobId: string };
        const job = hostingService.getStorageMigrationJob(jobId);
        return reply.status(200).send(job);
      });

      hostAdminApp.post('/storage/cutover', async (request, reply) => {
        const body = parseOrThrow(StorageCutoverRequestSchema, request.body ?? {});
        const switched = await hostingService.cutoverStorageDriver(body);
        return reply.status(200).send(switched);
      });

      // MS-17 Part 2: Tier-3 rclone Remotes, Backup/Mirror Schedule & 5-Gate Restore Drill
      hostAdminApp.get('/dr/config', async (_request, reply) => {
        const config = await hostingService.getDrConfig();
        return reply.status(200).send(config);
      });

      hostAdminApp.put('/dr/config', async (request, reply) => {
        const body = parseOrThrow(UpdateHostDrScheduleRequestSchema, request.body ?? {});
        const updated = await hostingService.updateDrSchedule(body);
        return reply.status(200).send(updated);
      });

      hostAdminApp.post('/dr/remotes', async (request, reply) => {
        const body = parseOrThrow(UpsertRcloneRemoteRequestSchema, request.body ?? {});
        const remote = await hostingService.upsertRcloneRemote(body);
        return reply.status(201).send(remote);
      });

      hostAdminApp.delete('/dr/remotes/:remoteId', async (request, reply) => {
        const { remoteId } = request.params as { remoteId: string };
        const deleted = await hostingService.deleteRcloneRemote(remoteId);
        return reply.status(200).send(deleted);
      });

      hostAdminApp.post('/dr/remotes/:remoteId/test', async (request, reply) => {
        const { remoteId } = request.params as { remoteId: string };
        const tested = await hostingService.testRcloneRemote(remoteId);
        return reply.status(200).send(tested);
      });

      hostAdminApp.get('/dr/restore-drills', async (_request, reply) => {
        const drills = await hostingService.listRestoreDrills();
        return reply.status(200).send(drills);
      });

      hostAdminApp.post('/dr/restore-drill', async (request, reply) => {
        const body = parseOrThrow(RunRestoreDrillRequestSchema, request.body ?? {});
        const report = await hostingService.runRestoreDrill(body);
        return reply.status(201).send(report);
      });

      // MS-17 Part 2: Guided Host Mode Switcher (Offline -> Local Host -> NAS/VPS)
      hostAdminApp.post('/mode-switch/plan', async (request, reply) => {
        const body = parseOrThrow(HostModeSwitchPlanRequestSchema, request.body ?? {});
        const plan = await hostingService.planHostModeSwitch(body);
        return reply.status(201).send(plan);
      });

      hostAdminApp.post('/mode-switch/execute', async (request, reply) => {
        const body = parseOrThrow(HostModeSwitchExecuteRequestSchema, request.body ?? {});
        const executed = await hostingService.executeHostModeSwitch(body);
        return reply.status(200).send(executed);
      });

      // MS-17 Part 3: Google Drive Tier-2/3 Production GA (ADR-0010 Option A — Zero CASA)
      hostAdminApp.get('/gdrive/config', async (_request, reply) => {
        const config = hostingService.getGDriveConfig();
        return reply.status(200).send(config);
      });

      hostAdminApp.put('/gdrive/config', async (request, reply) => {
        const body = parseOrThrow(UpsertGDriveConfigRequestSchema, request.body ?? {});
        const updated = await hostingService.upsertGDriveConfig(body);
        return reply.status(200).send(updated);
      });

      hostAdminApp.post('/gdrive/test', async (request, reply) => {
        const body = parseOrThrow(TestGDriveConnectivityRequestSchema, request.body ?? {});
        const tested = await hostingService.testGDriveConnectivity(body);
        return reply.status(200).send(tested);
      });
    },
    { prefix: '/host-admin' },
  );
}
