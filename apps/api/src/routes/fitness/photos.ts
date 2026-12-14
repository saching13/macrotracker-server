import { createHash } from 'node:crypto';
import {
  PHOTO_CONTENT_TYPES,
  PhotoFormatError,
  errorBody,
  photoParams,
  photoUpload,
  stripPhotoMetadata,
  type StrippedPhoto,
} from '@macrotracker/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import type { PhotoStore } from '../../services/photos.js';
import { actorOf, errors, fitnessAuth, security } from './common.js';

export interface PhotoRouteOptions {
  store: PhotoStore;
  /** PHOTO_MAX_BYTES */
  maxBytes: number;
  /** PHOTO_RATE_LIMIT_MAX, per minute */
  rateMax: number;
}

/**
 * `/fitness/v1/photos/{sha256}`: progress photo bytes, stored per account
 * under their sha256. The synced `fit_progress_photos` row names the hash;
 * the app uploads the bytes (before or after syncing the row) and other
 * devices download them lazily.
 *
 * Password sessions only: personal access and OAuth tokens (agents, MCP
 * connectors) never reach photos. Registered as its own plugin so the raw
 * image body parsers apply here only. The bytes are never logged.
 */
export const photoRoutes: FastifyPluginAsyncZod<PhotoRouteOptions> = async (
  app,
  { store, maxBytes, rateMax },
) => {
  const auth = fitnessAuth(app);
  const tags = ['fitness photos'];

  app.addContentTypeParser(
    [...PHOTO_CONTENT_TYPES],
    { parseAs: 'buffer', bodyLimit: maxBytes },
    (_req, body, done) => done(null, body),
  );

  app.put(
    '/photos/:sha256',
    {
      preHandler: auth,
      bodyLimit: maxBytes,
      config: { rateLimit: { max: rateMax, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Upload a progress photo’s image',
        description:
          'The raw image as the body, `content-type: image/jpeg` or `image/webp` (the format is checked by its ' +
          'magic bytes too), at most `PHOTO_MAX_BYTES`. The path is the lowercase hex sha256 of the body, which ' +
          'the `fit_progress_photos` row names as `blob_sha256`; a body with another hash is `422 hash_mismatch`. ' +
          '\n\nThe server never changes the bytes (they are stored under their hash), so it refuses an image that ' +
          'still carries metadata: `422 photo_metadata`, with what it found in `details.removed`. Strip it first ' +
          'with `stripPhotoMetadata` from `@macrotracker/shared` (EXIF and XMP, GPS included, MPF, IPTC, comments; ' +
          'JFIF, ICC profiles and Adobe color data may stay) or by re-encoding, then hash what is left. ' +
          '\n\nIdempotent: uploading bytes the account already has is `200` with `created: false`. Upload before ' +
          'or after syncing the row; images no live row names are removed after a day.',
        security,
        consumes: [...PHOTO_CONTENT_TYPES],
        params: photoParams,
        body: z.any().meta({ type: 'string', format: 'binary', description: 'The image bytes' }),
        response: {
          200: photoUpload,
          201: photoUpload,
          400: errorBody,
          413: errorBody,
          415: errorBody,
          422: errorBody,
          429: errorBody,
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const body = req.body as unknown;
      if (!Buffer.isBuffer(body))
        throw new AppError(415, 'unsupported_media_type', 'Send the image as the body');
      const sha256 = createHash('sha256').update(body).digest('hex');
      if (sha256 !== req.params.sha256) {
        throw new AppError(422, 'hash_mismatch', 'The body’s sha256 is not the one in the path', { sha256 });
      }
      let photo: StrippedPhoto;
      try {
        photo = stripPhotoMetadata(body);
      } catch (err) {
        if (err instanceof PhotoFormatError) throw new AppError(422, 'invalid_image', err.message);
        throw err;
      }
      const declared = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
      if (declared !== photo.content_type) {
        throw new AppError(422, 'invalid_image', `The body is ${photo.content_type}, not ${declared}`);
      }
      if (photo.removed.length > 0) {
        throw new AppError(422, 'photo_metadata', 'Strip the image’s metadata before uploading it', {
          removed: photo.removed,
        });
      }
      const { created } = await store.put(actorOf(req).userId, sha256, body);
      return reply.status(created ? 201 : 200).send({
        sha256,
        content_type: photo.content_type,
        size_bytes: body.length,
        width: photo.width,
        height: photo.height,
        created,
      });
    },
  );

  app.get(
    '/photos/:sha256',
    {
      preHandler: auth,
      schema: {
        tags,
        summary: 'Download a progress photo’s image',
        description:
          'The account’s own image with this sha256, as uploaded, with its content type. `cache-control: private` ' +
          '(the bytes behind a hash never change). `404 photo_not_found` when the account has no such image (not ' +
          'uploaded yet, removed, or another account’s).',
        security,
        params: photoParams,
        response: {
          200: {
            description: 'The image',
            content: Object.fromEntries(
              PHOTO_CONTENT_TYPES.map((t) => [t, { schema: z.string().meta({ format: 'binary' }) }]),
            ),
          },
          400: errorBody,
          404: errorBody,
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const found = await store.read(actorOf(req).userId, req.params.sha256);
      if (!found) throw new AppError(404, 'photo_not_found', 'No such photo');
      return (
        reply
          .type(found.contentType)
          .header('content-length', found.size)
          .header('cache-control', 'private, max-age=31536000, immutable')
          // A stream: Fastify pipes it as it is (the schema above documents the bytes).
          .send(found.stream as unknown as string)
      );
    },
  );
};
