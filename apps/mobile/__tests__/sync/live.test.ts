import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { createApiClient, unwrap } from '@macrotracker/api-client';
import type { FitnessTable } from '@macrotracker/shared';
import { SyncEngine } from '../../src/sync/engine';
import { SqliteStore } from '../../src/sync/sqlite-store';
import { apiTransport } from '../../src/sync/transport';
import { testDb } from '../../test/db';
import { rng, sampleRow } from '../../test/rows';

/*
 * The same engine against the real /fitness/v1/sync: three phones on one
 * account edit offline, then sync, and must converge with the server. Skipped
 * unless LIVE_SYNC_URL, LIVE_SYNC_EMAIL and LIVE_SYNC_PASSWORD point at a
 * running server (`apps/mobile/scripts/live-sync.sh` starts a throwaway one).
 */

const url = process.env.LIVE_SYNC_URL;
const email = process.env.LIVE_SYNC_EMAIL ?? '';
const password = process.env.LIVE_SYNC_PASSWORD ?? '';
const live = url ? describe : describe.skip;

/** Under jest-expo the global fetch is Expo's (with no native side), so requests go through node:http. */
const send = async (req: Request): Promise<Response> => {
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
  return new Promise((resolve, reject) => {
    const out = request(
      req.url,
      { method: req.method, headers: Object.fromEntries(req.headers.entries()) },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string') headers.set(k, v);
          const status = res.statusCode ?? 500;
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(new Response(status === 204 ? null : text, { status, headers }));
        });
      },
    );
    out.on('error', reject);
    out.end(body);
  });
};

async function phone(name: string) {
  const anon = createApiClient({ baseUrl: url!, getAccessToken: () => null, fetch: send });
  const s = await unwrap(
    anon.POST('/v1/auth/login', {
      body: { email, password, client: 'app', device: { name, platform: 'other' } },
    }),
  );
  const api = createApiClient({ baseUrl: url!, getAccessToken: () => s.access_token, fetch: send });
  const store = new SqliteStore(await testDb(), { uuid: randomUUID });
  const engine = new SyncEngine({ store, transport: apiTransport(api), pushBatch: 7, pullLimit: 5 });
  return { name, store, engine };
}
type Phone = Awaited<ReturnType<typeof phone>>;

async function snapshot(p: Phone) {
  const out: Record<string, unknown> = {};
  for (const table of [
    'fit_workouts',
    'fit_workout_exercises',
    'fit_workout_sets',
    'fit_settings',
  ] as const) {
    for (const row of await p.store.rows(table)) out[`${table}/${String(row.id)}`] = row;
  }
  return out;
}

live('live sync against the server', () => {
  it('three phones converge after offline edits', async () => {
    const r = rng(42);
    const phones = await Promise.all(['live phone', 'live tablet', 'live old phone'].map(phone));
    for (const p of phones) expect(await p.engine.sync()).toMatchObject({ phase: 'idle' });

    const add = (p: Phone, table: FitnessTable, overrides: Record<string, unknown>) =>
      p.store.write([{ table, op: 'upsert', row: sampleRow(table, overrides, randomUUID) }]);
    for (let round = 0; round < 3; round++) {
      // Offline: everyone edits, without syncing.
      for (const p of phones) {
        for (let i = 0; i < 6; i++) {
          const workouts = await p.store.rows('fit_workouts');
          const roll = r.next();
          if (roll < 0.3 || workouts.length === 0)
            await add(p, 'fit_workouts', { title: `${p.name} ${round}.${i}` });
          else if (roll < 0.55) await add(p, 'fit_workout_exercises', { workout_id: r.pick(workouts).id });
          else if (roll < 0.7) {
            await add(p, 'fit_settings', { default_rest_seconds: round * 10 + i });
          } else if (roll < 0.85) {
            const w = r.pick(workouts);
            await p.store.write([
              { table: 'fit_workouts', op: 'upsert', row: { ...w, notes: `${p.name} ${i}` } },
            ]);
          } else {
            await p.store.write([{ table: 'fit_workouts', op: 'delete', id: String(r.pick(workouts).id) }]);
          }
        }
      }
      // Back online, in turn.
      for (const p of r.next() < 0.5 ? phones : [...phones].reverse()) {
        expect(await p.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
      }
    }
    for (const p of phones) await p.engine.sync();

    const fresh = await phone('live observer');
    await fresh.engine.sync();
    const truth = await snapshot(fresh);
    expect(Object.keys(truth).length).toBeGreaterThan(0);
    for (const p of phones) expect(await snapshot(p)).toStrictEqual(truth);
  }, 60_000);
});
