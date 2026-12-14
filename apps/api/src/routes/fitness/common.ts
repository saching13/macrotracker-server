import { errorBody } from '@macrotracker/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/auth.js';
import type { FitnessDataService } from '../../services/fitness-data.js';
import type { SyncActor } from '../../services/sync.js';

export type FitnessApp = Parameters<FastifyPluginAsyncZod>[0];

export interface FitnessRouteDeps {
  data: FitnessDataService;
}

export const actorOf = (req: FastifyRequest): SyncActor => {
  const auth = authOf(req);
  return { userId: auth.userId, deviceId: auth.deviceId ?? null };
};

export const security = [{ bearer: [] }];

/** Errors every fitness data route can answer with. */
export const errors = { 401: errorBody, 403: errorBody };

/** What a fitness route does with the account's data, and so the scope a token needs for it. */
export type FitnessAccess = 'read' | 'write' | 'destroy';

/**
 * Fitness data takes password sessions, and personal access and OAuth tokens
 * holding the matching `fitness:*` scope (reads `fitness:read`, changes
 * `fitness:write`, deletes `fitness:destroy`). The `mcp:*` scopes were granted
 * for the macro diary, so they don't reach workout data. With no access
 * given, the route is for password sessions only (sync, export, imports).
 */
export const fitnessAuth = (app: FastifyInstance, access?: FitnessAccess) =>
  access ? app.requireAuth({ scope: `fitness:${access}` }) : app.requireAuth({ sessionOnly: true });

/** The three guards a route file uses. */
export const fitnessGuards = (app: FastifyInstance) => ({
  read: fitnessAuth(app, 'read'),
  write: fitnessAuth(app, 'write'),
  destroy: fitnessAuth(app, 'destroy'),
});
