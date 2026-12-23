import { randomUUID } from 'node:crypto';
import { SYNC_SCHEMA, type SyncPullResponse, type SyncPushResponse } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, session, testApp } from './helpers.js';

/**
 * The addresses the nutrition API had before it moved to /macro/v1. The Flutter app calls the sync and library ones;
 * scripts with a personal access token may call the rest. Taken from openapi.json before the move.
 */
const OLD = [
  ['GET', '/v1/sync/status'],
  ['POST', '/v1/sync/push'],
  ['GET', '/v1/sync/pull'],
  ['POST', '/v1/sync/bootstrap'],
  ['GET', '/v1/status'],
  ['GET', '/v1/day'],
  ['POST', '/v1/entries'],
  ['PATCH', '/v1/entries/x'],
  ['DELETE', '/v1/entries/x'],
  ['GET', '/v1/foods/search'],
  ['GET', '/v1/foods/recent'],
  ['GET', '/v1/foods/x'],
  ['POST', '/v1/foods'],
  ['GET', '/v1/recipes'],
  ['GET', '/v1/weights'],
  ['POST', '/v1/weights'],
  ['DELETE', '/v1/weights/x'],
  ['GET', '/v1/profile'],
  ['PATCH', '/v1/profile'],
  ['GET', '/v1/check-in'],
  ['POST', '/v1/check-in'],
  ['GET', '/v1/library'],
  ['POST', '/v1/library'],
  ['GET', '/v1/library/x'],
  ['DELETE', '/v1/library/x'],
  ['POST', '/v1/library/x/copy'],
] as const;

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

describe('addresses from before /macro', () => {
  it.each(OLD)('%s %s answers as its new address does', async (method, url) => {
    const ask = async (at: string) => {
      const res = await app.inject({
        method,
        url: at,
        ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
      });
      const { code, message, details } = res.json<{ error: Record<string, unknown> }>().error;
      return { status: res.statusCode, code, message, details };
    };
    const old = await ask(url);
    // Unsigned: refused for its shape or for want of a sign-in, never "no such route".
    expect([400, 401]).toContain(old.status);
    expect(old).toEqual(await ask(url.replace('/v1', '/macro/v1')));
  });

  it('share one set of data with the new addresses, both ways', async () => {
    const headers = bearer((await session(app, await createUser())).access_token);
    const push = async (base: string, id: string) => {
      const row = sampleRow('foods', { id, name: id });
      const res = await app.inject({
        method: 'POST',
        url: `${base}/sync/push`,
        headers,
        payload: {
          schema_version: SYNC_SCHEMA.max,
          client_now: new Date().toISOString(),
          changes: [
            {
              change_id: randomUUID(),
              changed_at: new Date().toISOString(),
              table: 'foods',
              op: 'insert',
              id,
              row,
            },
          ],
        },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<SyncPushResponse>().results).toMatchObject([{ result: 'applied' }]);
    };
    const pull = async (base: string) => {
      const res = await app.inject({ url: `${base}/sync/pull?since=0&limit=500`, headers });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<SyncPullResponse>();
    };
    await push('/v1', 'from-old');
    await push('/macro/v1', 'from-new');
    const old = await pull('/v1');
    expect(old.changes.map((c) => c.id)).toEqual(['from-old', 'from-new']);
    expect((await pull('/macro/v1')).changes).toEqual(old.changes);
    const library = await app.inject({ url: '/v1/library', headers });
    expect(library.statusCode, library.body).toBe(200);
    // The library is the whole server's, so other tests' recipes may be in it.
    expect(library.json()).toEqual((await app.inject({ url: '/macro/v1/library', headers })).json());
  });

  it('stay out of the API document', () => {
    const paths = Object.keys(app.swagger().paths ?? {});
    expect(paths).toContain('/macro/v1/sync/push');
    expect(paths).toContain('/v1/auth/login');
    expect(
      paths.filter((p) =>
        /^\/v1\/(sync|library|day|entries|foods|recipes|weights|status|profile|check-in)/.test(p),
      ),
    ).toEqual([]);
  });
});
