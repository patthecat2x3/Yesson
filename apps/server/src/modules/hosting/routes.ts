import {
  CreateHostBackupRequestSchema,
  PrepareHostUpgradeRequestSchema,
  RollbackHostUpgradeRequestSchema,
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
    },
    { prefix: '/host-admin' },
  );
}
