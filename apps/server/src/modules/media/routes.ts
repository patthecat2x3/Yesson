import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { UnfurlRequestSchema, isUuidV7 } from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import {
  BlobAssetService,
  buildSafeServeHeaders,
  parseByteRangeHeader,
  verifyBlobAccessToken,
  verifyBlobUrlSignature,
} from './blobs.js';
import { type UnfurlOptions, unfurlUrl } from './unfurl.js';

export interface MediaRoutesOptions {
  db: Kysely<Database> | null;
  blobStore: BlobStore;
  permissionsService?: PermissionsService;
  authSecret?: string;
  usercontentOrigin?: string;
  blobSignedUrlTtlSeconds?: number;
  maxUploadBytes?: number;
  unfurlOptions?: UnfurlOptions;
}

export function registerMediaRoutes(app: FastifyInstance, options: MediaRoutesOptions): void {
  const { permissionsService, authSecret = '' } = options;

  // 1. SSRF-hardened URL Unfurler — requires an authenticated actor
  app.post('/internal/unfurl', async (request, reply) => {
    const actorId = resolveRequestActorId(request);
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const parsed = UnfurlRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid unfurl request',
        parsed.error.flatten(),
      );
    }
    const metadata = await unfurlUrl(parsed.data.url, options.unfurlOptions);
    return reply.status(200).send(metadata);
  });

  app.get<{ Querystring: { url?: string } }>('/internal/unfurl', async (request, reply) => {
    const actorId = resolveRequestActorId(request);
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const parsed = UnfurlRequestSchema.safeParse({ url: request.query.url });
    if (!parsed.success) {
      throw new HttpError(400, 'validation_error', 'Invalid unfurl URL', parsed.error.flatten());
    }
    const metadata = await unfurlUrl(parsed.data.url, options.unfurlOptions);
    return reply.status(200).send(metadata);
  });

  if (!options.db) {
    return;
  }

  const blobService = new BlobAssetService(options.db, options.blobStore, {
    ...(options.usercontentOrigin ? { usercontentOrigin: options.usercontentOrigin } : {}),
    ...(authSecret ? { authSecret } : {}),
    ...(options.blobSignedUrlTtlSeconds !== undefined
      ? { signedUrlTtlSeconds: options.blobSignedUrlTtlSeconds }
      : {}),
    ...(options.maxUploadBytes !== undefined ? { maxUploadBytes: options.maxUploadBytes } : {}),
  });

  // 2. Scoped streaming upload & safe serve routes (no artificial upload size caps per R1)
  app.register(async (mediaScope) => {
    // Override ALL built-in Fastify parsers (including `text/plain` and `application/json`)
    // so large uploads stream straight to disk without buffering into V8 heap RAM (BUG-034).
    mediaScope.removeAllContentTypeParsers();
    mediaScope.addContentTypeParser('*', (_request, payload, done) => {
      done(null, payload);
    });

    mediaScope.post<{
      Querystring: {
        workspace_id?: string;
        filename?: string;
        created_by?: string;
        block_id?: string;
        page_id?: string;
      };
    }>(
      '/internal/blobs',
      {
        bodyLimit: Number.MAX_SAFE_INTEGER,
      },
      async (request, reply) => {
        const actorId = resolveRequestActorId(request);
        if (!actorId) {
          throw new HttpError(401, 'unauthorized', 'Authentication required');
        }

        const workspaceId =
          request.query.workspace_id ??
          (typeof request.headers['x-workspace-id'] === 'string'
            ? request.headers['x-workspace-id']
            : undefined);

        if (!workspaceId || !isUuidV7(workspaceId)) {
          throw new HttpError(
            400,
            'validation_error',
            'Valid workspace_id query param or x-workspace-id header is required',
          );
        }

        const targetBlockId =
          request.query.block_id ??
          request.query.page_id ??
          (typeof request.headers['x-block-id'] === 'string'
            ? request.headers['x-block-id']
            : undefined);

        if (permissionsService) {
          if (targetBlockId) {
            if (!isUuidV7(targetBlockId)) {
              throw new HttpError(400, 'validation_error', 'block_id must be a valid UUIDv7');
            }
            await permissionsService.assertCan(workspaceId, targetBlockId, actorId, 'edit_content');
          } else {
            const actor = await permissionsService.resolveActor(workspaceId, actorId);
            if (!actor.isNonGuestMember) {
              throw new HttpError(
                403,
                'forbidden',
                'Workspace member access or page edit permission is required to upload blobs',
              );
            }
          }
        }

        let headerFilename: string | undefined;
        if (typeof request.headers['x-filename'] === 'string') {
          try {
            headerFilename = decodeURIComponent(request.headers['x-filename']);
          } catch {
            throw new HttpError(
              400,
              'validation_error',
              'Invalid percent-encoding in x-filename header',
            );
          }
        }
        const originalFilename = request.query.filename ?? headerFilename ?? 'upload.bin';
        const mimeType =
          typeof request.headers['content-type'] === 'string'
            ? request.headers['content-type']
            : 'application/octet-stream';
        const createdBy = actorId;

        const bodyStream = request.body as NodeJS.ReadableStream | Buffer | string | undefined;
        const stream: NodeJS.ReadableStream =
          bodyStream && typeof (bodyStream as NodeJS.ReadableStream).pipe === 'function'
            ? (bodyStream as NodeJS.ReadableStream)
            : Readable.from(
                Buffer.isBuffer(bodyStream)
                  ? [bodyStream]
                  : typeof bodyStream === 'string'
                    ? [Buffer.from(bodyStream)]
                    : [],
              );

        try {
          const asset = await blobService.uploadStream({
            workspaceId,
            originalFilename,
            mimeType,
            createdBy,
            blockId: targetBlockId ?? null,
            stream,
          });

          return reply.status(201).send(asset);
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 413) {
            reply.header('Connection', 'close');
          }
          throw err;
        }
      },
    );

    mediaScope.get<{
      Params: { id: string };
      Querystring: {
        workspace_id?: string;
        download?: string;
        token?: string;
        exp?: string;
        sig?: string;
        block_id?: string;
        page_id?: string;
        actor_id?: string;
      };
    }>('/internal/blobs/:id', async (request, reply) => {
      const workspaceId =
        request.query.workspace_id ??
        (typeof request.headers['x-workspace-id'] === 'string'
          ? request.headers['x-workspace-id']
          : undefined);

      const record = await blobService.getAssetRecordById(request.params.id, workspaceId);
      if (!record) {
        throw new HttpError(404, 'not_found', 'Blob asset not found');
      }
      const { asset, blockId: ownerBlockId } = record;

      const signedToken = typeof request.query.token === 'string' ? request.query.token.trim() : '';
      const expParam = typeof request.query.exp === 'string' ? request.query.exp.trim() : '';
      const sigParam = typeof request.query.sig === 'string' ? request.query.sig.trim() : '';
      let authorized = false;

      if (expParam.length > 0 || sigParam.length > 0) {
        if (
          !verifyBlobUrlSignature(
            {
              blobId: asset.id,
              workspaceId: asset.workspace_id,
              exp: expParam,
              sig: sigParam,
            },
            authSecret,
          )
        ) {
          throw new HttpError(403, 'forbidden', 'Invalid or expired signed blob URL');
        }
        authorized = true;
      } else if (signedToken.length > 0) {
        if (
          !verifyBlobAccessToken(
            signedToken,
            { blobId: asset.id, workspaceId: asset.workspace_id },
            authSecret,
          )
        ) {
          throw new HttpError(403, 'forbidden', 'Invalid or expired blob access token');
        }
        authorized = true;
      }

      if (!authorized && permissionsService) {
        const actorId = resolveRequestActorId(request, request.query.actor_id);
        const targetBlockId =
          request.query.block_id ??
          request.query.page_id ??
          (typeof request.headers['x-block-id'] === 'string'
            ? request.headers['x-block-id']
            : undefined);

        // Bulk export archive blobs are strictly restricted to job creator or workspace admin (BUG-033 / BUG-034)
        const exportJob = await blobService.findExportJobForArchiveBlob(
          asset.workspace_id,
          asset.id,
        );
        if (exportJob) {
          const actor = await permissionsService.resolveActor(asset.workspace_id, actorId);
          if (!actor.isLegacyOpenWorkspace) {
            if (!actorId) {
              throw new HttpError(401, 'unauthorized', 'Authentication required');
            }
            const isAdmin =
              actor.workspaceRole === 'workspace_owner' ||
              actor.workspaceRole === 'membership_admin';
            if (!actor.isNonGuestMember || (!isAdmin && exportJob.created_by !== actorId)) {
              throw new HttpError(404, 'not_found', 'Blob asset not found');
            }
          }
          authorized = true;
        } else if (ownerBlockId) {
          // Authoritative block ownership (`blob_asset.block_id`):
          // Caller MUST have read access to the active owning block regardless of whether
          // `?block_id` is omitted or an unrelated readable page references this blob UUID (BUG-034).
          // Trashed/deleted owning blocks NEVER fall back to unattached `created_by` access.
          const ownerActive = await blobService.isBlockActive(asset.workspace_id, ownerBlockId);
          if (!ownerActive) {
            throw new HttpError(404, 'not_found', 'Blob asset not found');
          }
          if (targetBlockId) {
            if (!isUuidV7(targetBlockId)) {
              throw new HttpError(400, 'validation_error', 'block_id must be a valid UUIDv7');
            }
            await permissionsService.assertCan(asset.workspace_id, targetBlockId, actorId, 'read');
            if (targetBlockId !== ownerBlockId) {
              const canReadOwner = await permissionsService.can(
                asset.workspace_id,
                ownerBlockId,
                actorId,
                'read',
              );
              if (!canReadOwner) {
                throw new HttpError(404, 'not_found', 'Blob asset not found');
              }
              const isAttached = await blobService.isBlobReferencedByBlock(
                asset.workspace_id,
                asset.id,
                targetBlockId,
                ownerBlockId,
              );
              if (!isAttached) {
                throw new HttpError(404, 'not_found', 'Blob asset not found');
              }
            }
            authorized = true;
          } else {
            const actor = await permissionsService.resolveActor(asset.workspace_id, actorId);
            if (actor.isLegacyOpenWorkspace) {
              authorized = true;
            } else {
              if (!actorId) {
                throw new HttpError(401, 'unauthorized', 'Authentication required');
              }
              const canReadOwner = await permissionsService.can(
                asset.workspace_id,
                ownerBlockId,
                actorId,
                'read',
              );
              if (!canReadOwner) {
                throw new HttpError(404, 'not_found', 'Blob asset not found');
              }
              authorized = true;
            }
          }
        } else if (targetBlockId) {
          if (!isUuidV7(targetBlockId)) {
            throw new HttpError(400, 'validation_error', 'block_id must be a valid UUIDv7');
          }
          await permissionsService.assertCan(asset.workspace_id, targetBlockId, actorId, 'read');
          const isAttached = await blobService.isBlobReferencedByBlock(
            asset.workspace_id,
            asset.id,
            targetBlockId,
            null,
          );
          if (!isAttached) {
            // Zero-leak: caller cannot authorize downloading an unrelated private blob via a readable block_id (BUG-034)
            throw new HttpError(404, 'not_found', 'Blob asset not found');
          }
          authorized = true;
        } else {
          const actor = await permissionsService.resolveActor(asset.workspace_id, actorId);
          if (actor.isLegacyOpenWorkspace) {
            authorized = true;
          } else {
            if (!actorId) {
              throw new HttpError(401, 'unauthorized', 'Authentication required');
            }
            const referencingBlockIds = await blobService.findReferencingBlockIds(
              asset.workspace_id,
              asset.id,
              null,
            );
            if (referencingBlockIds.size > 0) {
              const readable = await permissionsService.getReadableBlockIds(
                asset.workspace_id,
                actorId,
                [...referencingBlockIds],
              );
              if (readable.size === 0) {
                // Zero-leak: private/restricted page blobs cannot be downloaded by omitting block_id (BUG-034)
                throw new HttpError(404, 'not_found', 'Blob asset not found');
              }
              authorized = true;
            } else {
              // Truly unattached blob (ownerBlockId === null): only uploader (if still active member) or workspace admin,
              // plus co-members while it is the uploader's profile picture or a workspace emoji
              const isAdmin =
                actor.workspaceRole === 'workspace_owner' ||
                actor.workspaceRole === 'membership_admin';
              const isOwnUpload = isAdmin || asset.created_by === actorId;
              if (
                !(actor.isWorkspaceMember && isOwnUpload) &&
                !(await blobService.isAvatarVisibleTo(asset, actorId)) &&
                !(actor.isWorkspaceMember && (await blobService.isCustomEmoji(asset)))
              ) {
                throw new HttpError(404, 'not_found', 'Blob asset not found');
              }
              authorized = true;
            }
          }
        }
      }

      const forceDownload = request.query.download === '1' || request.query.download === 'true';
      const headers = buildSafeServeHeaders(asset, {
        forceDownload,
        ...(options.usercontentOrigin ? { usercontentOrigin: options.usercontentOrigin } : {}),
      });
      const etag = headers['ETag']!;

      const ifNoneMatch = request.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string') {
        const tags = ifNoneMatch.split(',').map((t) => t.trim());
        if (tags.includes('*') || tags.includes(etag) || tags.includes(`W/${etag}`)) {
          reply.headers(headers);
          return reply.status(304).send();
        }
      }

      const rangeHeader =
        typeof request.headers['range'] === 'string' ? request.headers['range'] : undefined;
      const parsedRange = parseByteRangeHeader(rangeHeader, asset.byte_size);

      if (parsedRange === 'unsatisfiable') {
        reply.headers({
          ...headers,
          'Content-Range': `bytes */${asset.byte_size}`,
        });
        return reply.status(416).send();
      }

      if (parsedRange !== null) {
        const webStream = await blobService.openAssetStream(asset, {
          start: parsedRange.start,
          end: parsedRange.end,
        });
        const chunkLength = parsedRange.end - parsedRange.start + 1;
        reply.headers({
          ...headers,
          'Content-Range': `bytes ${parsedRange.start}-${parsedRange.end}/${asset.byte_size}`,
          'Content-Length': String(chunkLength),
        });
        return reply
          .status(206)
          .send(Readable.fromWeb(webStream as unknown as NodeWebReadableStream));
      }

      const webStream = await blobService.openAssetStream(asset);
      reply.headers({
        ...headers,
        'Content-Length': String(asset.byte_size),
      });
      return reply
        .status(200)
        .send(Readable.fromWeb(webStream as unknown as NodeWebReadableStream));
    });
  });
}
