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
  });

  // 2. Scoped streaming upload & safe serve routes (no artificial upload size caps per R1)
  app.register(async (mediaScope) => {
    // Pass raw request stream through without buffering into RAM for any content-type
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

        const headerFilename =
          typeof request.headers['x-filename'] === 'string'
            ? decodeURIComponent(request.headers['x-filename'])
            : undefined;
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

        const asset = await blobService.uploadStream({
          workspaceId,
          originalFilename,
          mimeType,
          createdBy,
          stream,
        });

        return reply.status(201).send(asset);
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

      const asset = await blobService.getAssetById(request.params.id, workspaceId);
      if (!asset) {
        throw new HttpError(404, 'not_found', 'Blob asset not found');
      }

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

        if (targetBlockId) {
          if (!isUuidV7(targetBlockId)) {
            throw new HttpError(400, 'validation_error', 'block_id must be a valid UUIDv7');
          }
          await permissionsService.assertCan(asset.workspace_id, targetBlockId, actorId, 'read');
          authorized = true;
        } else {
          if (!actorId) {
            throw new HttpError(401, 'unauthorized', 'Authentication required');
          }
          const actor = await permissionsService.resolveActor(asset.workspace_id, actorId);
          if (!actor.isNonGuestMember) {
            // Zero-leak: outsiders, bots, and guests without an authorized block_id get 404
            throw new HttpError(404, 'not_found', 'Blob asset not found');
          }
          authorized = true;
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
