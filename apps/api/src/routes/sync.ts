import { errorBody, syncBootstrapResponse, syncStatus } from '@macrotracker/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../plugins/auth.js';
import { SyncService, type SyncActor, type SyncDomain } from '../services/sync.js';

const actorOf = (req: FastifyRequest): SyncActor => {
  const auth = authOf(req);
  return { userId: auth.userId, deviceId: auth.deviceId ?? null };
};

/**
 * Offline-first sync for one domain's app (see packages/shared/src/api/sync.ts
 * for the protocol), registered under `/{domain}/v1/sync`. Signed-in devices
 * only: the web app and agents write through the regular endpoints.
 */
export interface SyncRouteOptions {
  domain: SyncDomain;
  /**
   * Called after each push and bootstrap with the account, the changes it
   * sent (bootstrap rows as inserts) and when (server clock, ms) the write
   * started; awaited before the response (photo upkeep).
   */
  afterWrite?: (userId: string, changes: readonly SyncedChange[], startedAt: number) => Promise<void>;
}

/** What `afterWrite` sees of a pushed change. */
export interface SyncedChange {
  table: string;
  op: 'insert' | 'update' | 'delete';
  id: string;
  row?: Record<string, unknown>;
}

export const syncRoutes: FastifyPluginAsyncZod<SyncRouteOptions> = async (app, { domain, afterWrite }) => {
  const sync = new SyncService(app.deps.db, undefined, domain);
  const { wire, tag } = domain.def;
  const security = [{ bearer: [] }];
  const preHandler = app.requireAuth({ sessionOnly: true });

  app.get(
    '/status',
    {
      preHandler,
      schema: {
        tags: [tag],
        summary: 'Account and server identity, current rev',
        description:
          'Called when the app connects, to decide between uploading its data, merging, or replacing it.',
        security,
        response: { 200: syncStatus, 401: errorBody, 403: errorBody },
      },
    },
    async (req) => sync.status(actorOf(req)),
  );

  app.post(
    '/push',
    {
      preHandler,
      schema: {
        tags: [tag],
        summary: 'Send local changes',
        description:
          'Each change gets its own result. Retrying a change id is harmless. Stale and duplicate results carry the ' +
          "row's current server state.",
        security,
        body: wire.pushBody,
        response: { 200: wire.pushResponse, 400: errorBody, 401: errorBody, 403: errorBody, 409: errorBody },
      },
    },
    async (req) => {
      const actor = actorOf(req);
      const startedAt = Date.now();
      const result = await sync.push(actor, req.body);
      await afterWrite?.(actor.userId, req.body.changes as readonly SyncedChange[], startedAt);
      return result;
    },
  );

  app.get(
    '/pull',
    {
      preHandler,
      schema: {
        tags: [tag],
        summary: 'Fetch changes after a rev',
        description:
          'Returns the current state of each row changed after `since`, in rev order. 409 `cursor_ahead` means the ' +
          'server is behind the app (restored from a backup); pull again from 0.',
        security,
        querystring: wire.pullQuery,
        response: { 200: wire.pullResponse, 400: errorBody, 401: errorBody, 403: errorBody, 409: errorBody },
      },
    },
    async (req) => sync.pull(actorOf(req), req.query.since, req.query.limit, req.query.tables),
  );

  app.post(
    '/bootstrap',
    {
      preHandler,
      schema: {
        tags: [tag],
        summary: "Upload an app's existing data on first connect",
        description:
          "Adds rows the server doesn't have; rows it already has (or has deleted) keep the server's version. Send " +
          'in batches, then pull from 0.',
        security,
        body: wire.bootstrapBody,
        response: {
          200: syncBootstrapResponse,
          400: errorBody,
          401: errorBody,
          403: errorBody,
          409: errorBody,
        },
      },
    },
    async (req) => {
      const actor = actorOf(req);
      const startedAt = Date.now();
      const result = await sync.bootstrap(actor, req.body);
      await afterWrite?.(
        actor.userId,
        req.body.rows.map(({ table, row }) => ({ table, op: 'insert', id: String(row.id), row })),
        startedAt,
      );
      req.log.info(
        { inserted: result.inserted, skipped: result.skipped, rejected: result.rejected.length },
        'sync bootstrap',
      );
      return result;
    },
  );
};
