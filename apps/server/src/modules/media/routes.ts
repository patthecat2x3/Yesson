import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { UnfurlRequestSchema } from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { BlobAssetService, buildSafeServeHeaders, parseByteRangeHeader } from './blobs.js';
import { type UnfurlOptions, unfurlUrl } from './unfurl.js';

export interface MediaRoutesOptions {
  db: Kysely<Database> | null;
  blobStore: BlobStore;
  unfurlOptions?: UnfurlOptions;
}

export function registerMediaRoutes(app: FastifyInstance, options: MediaRoutesOptions): void {
  // 1. SSRF-hardened URL Unfurler (works with or without Postgres)
  app.post('/internal/unfurl', async (request, reply) => {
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

  const blobService = new BlobAssetService(options.db, options.blobStore);

  // 2. Scoped streaming upload & safe serve routes (no artificial upload size caps per R1)
  app.register(async (mediaScope) => {
    // Pass raw request stream through without buffering into RAM for any content-type
    mediaScope.addContentTypeParser('*', (_request, payload, done) => {
      done(null, payload);
    });

    mediaScope.post<{
      Querystring: { workspace_id?: string; filename?: string; created_by?: string };
    }>(
      '/internal/blobs',
      {
        bodyLimit: Number.MAX_SAFE_INTEGER,
      },
      async (request, reply) => {
        const workspaceId =
          request.query.workspace_id ??
          (typeof request.headers['x-workspace-id'] === 'string'
            ? request.headers['x-workspace-id']
            : undefined);

        if (!workspaceId) {
          throw new HttpError(
            400,
            'validation_error',
            'workspace_id query param or x-workspace-id header is required',
          );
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
        const createdBy =
          request.query.created_by ??
          (typeof request.headers['x-actor-id'] === 'string'
            ? request.headers['x-actor-id']
            : null);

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
      Querystring: { workspace_id?: string; download?: string };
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

      const forceDownload = request.query.download === '1' || request.query.download === 'true';
      const headers = buildSafeServeHeaders(asset, { forceDownload });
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
