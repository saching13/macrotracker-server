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

/**
 * Fitness data needs a password session until the fitness scopes ship with
 * MCP (F5): the `mcp:*` scopes a token holds were granted for the macro
 * diary, so they don't reach workout data.
 */
export const fitnessAuth = (app: FastifyInstance) => app.requireAuth({ sessionOnly: true });
