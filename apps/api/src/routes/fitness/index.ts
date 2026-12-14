import { catalogQuery, catalogResponse, errorBody, exportQuery, fitnessExport } from '@macrotracker/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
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
import { planRoutes } from './plan.js';
import { routineRoutes } from './routines.js';
import { statsRoutes } from './stats.js';
import { workoutRoutes } from './workouts.js';

/**
 * `/fitness/v1` beyond sync (which `routes/sync.ts` serves for FITNESS_DOMAIN).
 * Registered only when FITNESS_ENABLED.
 */
export const fitnessRoutes: FastifyPluginAsyncZod<{ hevy?: HevyOptions }> = async (app, opts) => {
  const { config, db } = app.deps;
  const catalog = new FitnessCatalog(db);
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
  statsRoutes(app, { stats: new FitnessStatsService(data) });
  importRoutes(app, { imports, bodyLimit: config.IMPORT_MAX_BYTES });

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
          'muscle groups. Cache it with its `version`: pass that back as `?version=` and an unchanged catalog comes ' +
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
          'per date: weight_kg (from the macro weights), bf_percent, lean_mass_kg and the circumferences in cm.',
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
