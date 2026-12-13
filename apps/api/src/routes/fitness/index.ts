import { catalogQuery, catalogResponse, errorBody, fitnessExport } from '@macrotracker/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/auth.js';
import { audit } from '../../services/audit.js';
import { FitnessCatalog } from '../../services/fitness-catalog.js';
import { FitnessDataService } from '../../services/fitness-data.js';
import { FitnessStatsService } from '../../services/fitness-stats.js';
import { bodyRoutes } from './body.js';
import { exerciseRoutes } from './exercises.js';
import { routineRoutes } from './routines.js';
import { statsRoutes } from './stats.js';
import { workoutRoutes } from './workouts.js';

/**
 * `/fitness/v1` beyond sync (which `routes/sync.ts` serves for FITNESS_DOMAIN).
 * Registered only when FITNESS_ENABLED.
 */
export const fitnessRoutes: FastifyPluginAsyncZod = async (app) => {
  const catalog = new FitnessCatalog(app.deps.db);
  const data = new FitnessDataService(app.deps.db, catalog);
  const security = [{ bearer: [] }];

  exerciseRoutes(app, { data });
  routineRoutes(app, { data });
  workoutRoutes(app, { data });
  bodyRoutes(app, { data });
  statsRoutes(app, { stats: new FitnessStatsService(data) });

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
        summary: 'Export all fitness data (JSON)',
        description:
          'Every fitness row in the account, by table, in the shape sync uses. Deleted rows are left out.',
        security,
        response: { 200: fitnessExport, 401: errorBody, 403: errorBody },
      },
    },
    async (req, reply) => {
      const auth = authOf(req);
      const body = await data.export({ userId: auth.userId, deviceId: auth.deviceId ?? null });
      await audit(app.deps.db, req, { event: 'fitness.export', userId: auth.userId });
      reply.header('cache-control', 'no-store');
      return body;
    },
  );
};
