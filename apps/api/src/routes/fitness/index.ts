import {
  catalogMediaParams,
  catalogQuery,
  catalogResponse,
  errorBody,
  exportQuery,
  fitnessExport,
  MEDIA_CONTENT_TYPES,
} from '@macrotracker/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { authOf } from '../../plugins/auth.js';
import { audit } from '../../services/audit.js';
import { DataService } from '../../services/data.js';
import { FitnessCatalog } from '../../services/fitness-catalog.js';
import { FitnessDataService } from '../../services/fitness-data.js';
import { FitnessStatsService } from '../../services/fitness-stats.js';
import { bodyCsv, workoutsCsv } from '../../services/fitness-import/export.js';
import type { HevyOptions } from '../../services/fitness-import/hevy.js';
import { ImportService } from '../../services/fitness-import/index.js';
import { bodyRoutes } from './body.js';
import { exerciseRoutes } from './exercises.js';
import { importRoutes } from './import.js';
import { photoRoutes } from './photos.js';
import { gymRoutes } from './gyms.js';
import { planRoutes } from './plan.js';
import { routineRoutes } from './routines.js';
import { statsRoutes } from './stats.js';
import { workoutRoutes } from './workouts.js';

/**
 * `/fitness/v1` beyond sync (which `routes/sync.ts` serves for FITNESS_DOMAIN).
 * Registered only when FITNESS_ENABLED.
 */
export const fitnessRoutes: FastifyPluginAsyncZod<{ hevy?: HevyOptions }> = async (app, opts) => {
  const { config, db, photos, catalogMedia } = app.deps;
  const catalog = new FitnessCatalog(db, catalogMedia);
  const data = new FitnessDataService(db, catalog);
  const macro = new DataService(db);
  const imports = new ImportService(db, data, macro, {
    defaultTimezone: config.DEFAULT_TIMEZONE,
    log: app.log,
    ...(opts.hevy ? { hevy: opts.hevy } : {}),
  });
  // On close, Hevy fetches abort and commits stop after their batch, before the database closes.
  app.addHook('onClose', () => imports.close());
  const security = [{ bearer: [] }];

  exerciseRoutes(app, { data });
  routineRoutes(app, { data });
  workoutRoutes(app, { data });
  bodyRoutes(app, { data });
  planRoutes(app, { data });
  gymRoutes(app, { data });
  statsRoutes(app, { stats: new FitnessStatsService(data) });
  importRoutes(app, { imports, bodyLimit: config.IMPORT_MAX_BYTES });
  if (config.PHOTOS_ENABLED) {
    await app.register(photoRoutes, {
      store: photos,
      maxBytes: config.PHOTO_MAX_BYTES,
      rateMax: config.PHOTO_RATE_LIMIT_MAX,
    });
  }

  app.get(
    '/catalog',
    {
      // Reference data, the same for everyone: any signed-in caller, any token.
      preHandler: app.requireAuth(),
      schema: {
        tags: ['fitness'],
        summary: 'The shared exercise catalog',
        description:
          'About 900 exercises from free-exercise-db (public domain), with Hevy’s exercise types, equipment and ' +
          'muscle groups, and the pictures of each this server has (`media`, served by `catalog/media/{sha256}`). ' +
          'Cache it with its `version` (which changes when media are added too): pass that back as `?version=` and an unchanged catalog comes ' +
          'back as `unchanged: true` with no exercises.',
        security,
        querystring: catalogQuery,
        response: { 200: catalogResponse, 400: errorBody, 401: errorBody, 403: errorBody },
      },
    },
    async (req, reply) => {
      const { version, exercises } = await catalog.get(authOf(req).userId);
      reply.header('cache-control', 'private, no-cache');
      if (req.query.version === version) return { version, unchanged: true, exercises: [] };
      return { version, unchanged: false, exercises };
    },
  );

  app.get(
    '/catalog/media/:sha256',
    {
      // Like the catalog: any signed-in caller, any token. Not public, since the owner's own media
      // (`make catalog-media-local`) may not be theirs to redistribute.
      preHandler: app.requireAuth(),
      config: { rateLimit: { max: config.CATALOG_MEDIA_RATE_LIMIT_MAX, timeWindow: '1 minute' } },
      schema: {
        tags: ['fitness'],
        summary: 'An exercise media file',
        description:
          'A picture (or GIF or video) the catalog lists in an exercise’s `media`, by its `sha256`, with its ' +
          'content type. The bytes behind a hash never change: `cache-control: private, max-age=31536000, ' +
          'immutable`. `404 media_not_found` for a hash the catalog doesn’t list or a file this server ' +
          'hasn’t fetched (`make catalog-media`): show a placeholder.',
        security,
        params: catalogMediaParams,
        response: {
          200: {
            description: 'The file',
            content: Object.fromEntries(
              MEDIA_CONTENT_TYPES.map((t) => [t, { schema: z.string().meta({ format: 'binary' }) }]),
            ),
          },
          400: errorBody,
          401: errorBody,
          403: errorBody,
          404: errorBody,
          429: errorBody,
        },
      },
    },
    async (req, reply) => {
      const { media } = await catalog.get(authOf(req).userId);
      const entry = media.get(req.params.sha256);
      const found = entry ? await catalogMedia.open(req.params.sha256) : null;
      if (!entry || !found) throw new AppError(404, 'media_not_found', 'No such exercise media');
      return (
        reply
          .type(entry.content_type)
          .header('content-length', found.size)
          .header('cache-control', 'private, max-age=31536000, immutable')
          // A stream: Fastify pipes it as it is (the schema above documents the bytes).
          .send(found.stream as unknown as string)
      );
    },
  );

  app.get(
    '/export',
    {
      // Everything in the account: sessions only until fitness scopes exist.
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags: ['fitness'],
        summary: 'Export all fitness data (JSON or CSV)',
        description:
          '`format=json` (the default): every fitness row in the account, by table, in the shape sync uses; ' +
          'deleted rows are left out. `format=csv`: `dataset=workouts` (the default) is one row per set, in ' +
          'Hevy’s CSV columns (title, start_time, end_time, description, exercise_title, superset_id, ' +
          'exercise_notes, set_index, set_type, weight_kg, reps, distance_km, duration_seconds, rpe) with ' +
          'times in ISO-8601, then rir, custom_metric, local_date and the ids (routine_id, workout_id, ' +
          'workout_exercise_id, exercise_id, ' +
          'set_id): importing it with `POST import/hevy-csv` updates the same rows. `dataset=body` is one row ' +
          'per date: weight_kg (from the macro weights), bf_percent, lean_mass_kg and the circumferences in cm.' +
          '\n\nProgress photo images aren’t inlined in the JSON: `photos` lists each stored image a live ' +
          '`fit_progress_photos` row names (by `blob_sha256`), with its size and the URL to `GET` it with the same ' +
          'session. It is empty when photos are switched off on this server.',
        security,
        querystring: exportQuery,
        response: {
          200: {
            description: 'The export',
            content: { 'application/json': { schema: fitnessExport }, 'text/csv': { schema: z.string() } },
          },
          400: errorBody,
          401: errorBody,
          403: errorBody,
        },
      },
    },
    async (req, reply) => {
      const auth = authOf(req);
      const actor = { userId: auth.userId, deviceId: auth.deviceId ?? null };
      const { format, dataset } = req.query;
      reply.header('cache-control', 'no-store');
      if (format === 'json') {
        const body = await data.export(actor);
        if (config.PHOTOS_ENABLED) {
          const stored = await photos.existing(
            auth.userId,
            body.tables.fit_progress_photos.map((p) => p.blob_sha256),
          );
          body.photos = stored.map((p) => ({
            sha256: p.sha256,
            content_type: p.contentType,
            size_bytes: p.size,
            url: `${config.PUBLIC_URL}/fitness/v1/photos/${p.sha256}`,
          }));
        }
        await audit(db, req, { event: 'fitness.export', userId: auth.userId, details: { format } });
        return reply.type('application/json').send(body);
      }
      let csv: string;
      if (dataset === 'body') {
        const [measurements, weights] = await Promise.all([
          data.bodyMeasurements(actor),
          macro.weights(actor, '0001-01-01', '9999-12-31'),
        ]);
        csv = bodyCsv(measurements, weights);
      } else {
        csv = workoutsCsv((await data.export(actor)).tables);
      }
      await audit(db, req, { event: 'fitness.export', userId: auth.userId, details: { format, dataset } });
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="fitness-${dataset}.csv"`)
        .send(csv);
    },
  );
};
