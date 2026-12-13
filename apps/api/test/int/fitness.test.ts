import { randomUUID } from 'node:crypto';
import {
  FITNESS_SYNC_SCHEMA,
  FITNESS_TABLES,
  type CatalogResponse,
  type FitnessExport,
  type FitnessTable,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitSampleRow } from '../fixtures/fitness-rows.js';
import { bearer, createUser, owner, session, testApp, type TestUser } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

async function signedIn(user?: TestUser) {
  const u = user ?? (await createUser());
  return { user: u, headers: bearer((await session(app, u)).access_token) };
}

function push(
  headers: Record<string, string>,
  changes: { table: string; id: string; op: 'insert' | 'update' | 'delete'; row?: Record<string, unknown> }[],
  schema: number = FITNESS_SYNC_SCHEMA.max,
) {
  const now = new Date().toISOString();
  return app.inject({
    method: 'POST',
    url: '/fitness/v1/sync/push',
    headers,
    payload: {
      schema_version: schema,
      client_now: now,
      changes: changes.map((c) => ({ change_id: randomUUID(), changed_at: now, ...c })),
    },
  });
}

/** One sample row per fitness table, pushed as inserts. */
async function seedAll(headers: Record<string, string>) {
  const rows = Object.fromEntries(FITNESS_TABLES.map((t) => [t, fitSampleRow(t)])) as Record<
    FitnessTable,
    Record<string, unknown>
  >;
  const res = await push(
    headers,
    FITNESS_TABLES.map((table) => ({ table, id: String(rows[table].id), op: 'insert', row: rows[table] })),
  );
  expect(res.statusCode, res.body).toBe(200);
  expect(res.json<SyncPushResponse<string>>().results.map((r) => r.result)).toEqual(
    FITNESS_TABLES.map(() => 'applied'),
  );
  return rows;
}

describe('fitness sync', () => {
  it('stores and returns every fitness table’s rows exactly', async () => {
    const { headers } = await signedIn();
    const status = await app.inject({ url: '/fitness/v1/sync/status', headers });
    expect(status.json()).toMatchObject({ empty: true, rev: 0, schema: FITNESS_SYNC_SCHEMA });

    const rows = await seedAll(headers);
    const pull = (await app.inject({ url: '/fitness/v1/sync/pull?since=0', headers })).json<
      SyncPullResponse<string>
    >();
    expect(pull.changes).toHaveLength(FITNESS_TABLES.length);
    for (const c of pull.changes) expect(c.row, c.table).toStrictEqual(rows[c.table as FitnessTable]);

    expect((await app.inject({ url: '/fitness/v1/sync/status', headers })).json().empty).toBe(false);
    // The macro app sees none of it.
    const macro = await app.inject({ url: '/macro/v1/sync/pull?since=0', headers });
    expect(macro.json().changes).toEqual([]);
  });

  it('rejects rows that break the fitness rules, per change', async () => {
    const { headers } = await signedIn();
    const set = fitSampleRow('fit_workout_sets', { rpe: 6.25 });
    const range = fitSampleRow('fit_routine_sets', { reps_min: 12, reps_max: 8 });
    const res = await push(headers, [
      { table: 'fit_workout_sets', id: String(set.id), op: 'insert', row: set },
      { table: 'fit_routine_sets', id: String(range.id), op: 'insert', row: range },
    ]);
    expect(res.json<SyncPushResponse<string>>().results.map((r) => [r.result, r.error?.code])).toEqual([
      ['rejected', 'invalid_row'],
      ['rejected', 'invalid_row'],
    ]);
    // Macro tables and the macro schema version aren't fitness's.
    expect((await push(headers, [{ table: 'foods', id: 'x', op: 'delete' }])).statusCode).toBe(400);
    expect((await push(headers, [], 11)).json().error.code).toBe('server_update_required');
  });
});

describe('fitness catalog', () => {
  it('serves the seeded catalog with a version to cache by', async () => {
    const { headers } = await signedIn();
    const res = await app.inject({ url: '/fitness/v1/catalog', headers });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    const body = res.json<CatalogResponse>();
    expect(body.unchanged).toBe(false);
    expect(body.exercises.length).toBeGreaterThan(800);
    const bench = body.exercises.find((x) => x.id === 'Barbell_Bench_Press_-_Medium_Grip');
    expect(bench).toMatchObject({ type: 'weight_reps', equipment: 'barbell', primary_muscle: 'chest' });
    expect(bench!.aliases).toContain('Bench Press (Barbell)');

    const same = await app.inject({ url: `/fitness/v1/catalog?version=${body.version}`, headers });
    expect(same.json()).toEqual({ version: body.version, unchanged: true, exercises: [] });
    const stale = await app.inject({ url: '/fitness/v1/catalog?version=old', headers });
    expect(stale.json<CatalogResponse>().exercises).toHaveLength(body.exercises.length);
  });

  it('needs a sign-in, and accepts personal access tokens', async () => {
    expect((await app.inject({ url: '/fitness/v1/catalog' })).statusCode).toBe(401);
    const { headers } = await signedIn();
    const pat = await app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers,
      payload: { name: 'agent', scopes: ['mcp:read'] },
    });
    const token = bearer(pat.json().token);
    expect((await app.inject({ url: '/fitness/v1/catalog', headers: token })).statusCode).toBe(200);
    // Export is the whole account: sessions only.
    expect((await app.inject({ url: '/fitness/v1/export', headers: token })).statusCode).toBe(403);
  });
});

describe('fitness export and account deletion', () => {
  it('exports every live fitness row, and only the account’s own', async () => {
    const { headers } = await signedIn();
    const rows = await seedAll(headers);
    const gone = rows.fit_workout_sets;
    await push(headers, [{ table: 'fit_workout_sets', id: String(gone.id), op: 'delete' }]);
    const other = await signedIn();
    await seedAll(other.headers);

    const res = await app.inject({ url: '/fitness/v1/export', headers });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json<FitnessExport>();
    expect(body.schema_version).toBe(FITNESS_SYNC_SCHEMA.max);
    expect(Object.keys(body.tables).sort()).toEqual([...FITNESS_TABLES].sort());
    for (const table of FITNESS_TABLES) {
      expect(body.tables[table], table).toStrictEqual(table === 'fit_workout_sets' ? [] : [rows[table]]);
    }
  });

  it('deleting an account leaves no fitness rows behind', async () => {
    const admin = await signedIn(await createUser('admin'));
    const { user, headers } = await signedIn();
    await seedAll(headers);
    await owner.query(
      "insert into app.fit_import_jobs (user_id, source, status, expires_at) values ($1, 'strong', 'ready', now() + interval '1 day')",
      [user.id],
    );
    const counts = async () => {
      const out: Record<string, number> = {};
      for (const t of [...FITNESS_TABLES, 'fit_import_jobs', 'sync_state', 'sync_receipts']) {
        const { rows } = await owner.query<{ n: string }>(
          `select count(*) as n from app.${t} where user_id = $1`,
          [user.id],
        );
        out[t] = Number(rows[0]!.n);
      }
      return out;
    };
    expect(Object.values(await counts()).every((n) => n > 0)).toBe(true);

    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/admin/users/${user.id}`,
      headers: admin.headers,
    });
    expect(del.statusCode, del.body).toBe(204);
    expect(Object.entries(await counts()).filter(([, n]) => n > 0)).toEqual([]);
  });
});
