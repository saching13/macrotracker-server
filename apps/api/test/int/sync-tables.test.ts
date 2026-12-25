import { randomUUID } from 'node:crypto';
import {
  FITNESS_SYNC_SCHEMA,
  SYNC_SCHEMA,
  type FitnessTable,
  type SyncChange,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncTable,
} from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitSampleRow } from '../fixtures/fitness-rows.js';
import { sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, session, testApp } from './helpers.js';

/* `tables` on a pull: some of a domain's tables, for an app that keeps only those. */

const PHOTOS = 'fit_progress_photos';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

async function device() {
  const headers = bearer((await session(app, await createUser())).access_token);
  const push = async (domain: string, schema: number, change: Partial<SyncChange<string>>) => {
    const res = await app.inject({
      method: 'POST',
      url: `/${domain}/v1/sync/push`,
      headers,
      payload: {
        schema_version: schema,
        client_now: new Date().toISOString(),
        changes: [{ change_id: randomUUID(), changed_at: new Date().toISOString(), ...change }],
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    const [result] = res.json<SyncPushResponse<string>>().results;
    expect(result).toMatchObject({ result: 'applied' });
    return result!.rev!;
  };
  const get = (url: string) => app.inject({ url, headers });
  return {
    get,
    /** Adds a row and returns its id and rev. */
    async add(table: FitnessTable, over: Record<string, unknown> = {}) {
      const row = fitSampleRow(table, over);
      const id = String(row.id);
      return { id, rev: await push('fitness', FITNESS_SYNC_SCHEMA.max, { table, id, op: 'insert', row }) };
    },
    async addMacro(table: SyncTable) {
      const row = sampleRow(table);
      await push('macro', SYNC_SCHEMA.max, { table, id: String(row.id), op: 'insert', row });
    },
    remove: (table: FitnessTable, id: string) =>
      push('fitness', FITNESS_SYNC_SCHEMA.max, { table, id, op: 'delete' }),
    async pull(query: string) {
      const res = await get(`/fitness/v1/sync/pull?${query}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<SyncPullResponse<FitnessTable>>();
    },
  };
}

const heads = (page: SyncPullResponse<FitnessTable>) => page.changes.map((c) => [c.table, c.id, c.rev]);

describe('pulling some of a domain’s tables', () => {
  it('brings only their rows, page by page, past the revs other tables took', async () => {
    const d = await device();
    const photos: unknown[][] = [];
    for (let i = 0; i < 3; i++) {
      await d.add('fit_workouts');
      await d.addMacro('foods');
      const p = await d.add(PHOTOS);
      photos.push([PHOTOS, p.id, p.rev]);
      await d.add('fit_body_measurements');
    }

    const first = await d.pull(`tables=${PHOTOS}&since=0&limit=2`);
    expect(heads(first)).toEqual(photos.slice(0, 2));
    expect(first).toMatchObject({ has_more: true, next: photos[1]![2] });
    const second = await d.pull(`tables=${PHOTOS}&since=${first.next}&limit=2`);
    expect(heads(second)).toEqual(photos.slice(2));
    // Caught up: the account's rev, as without `tables`.
    expect(second).toMatchObject({ has_more: false, next: 12 });

    await d.add('fit_workouts');
    expect(await d.pull(`tables=${PHOTOS}&since=12`)).toMatchObject({
      changes: [],
      has_more: false,
      next: 13,
    });
  });

  it('takes several tables, in rev order', async () => {
    const d = await device();
    const workout = await d.add('fit_workouts');
    await d.add('fit_gyms');
    const photo = await d.add(PHOTOS);
    const page = await d.pull(`tables=${PHOTOS},fit_workouts`);
    expect(heads(page)).toEqual([
      ['fit_workouts', workout.id, workout.rev],
      [PHOTOS, photo.id, photo.rev],
    ]);
  });

  it('brings their tombstones', async () => {
    const d = await device();
    const photo = await d.add(PHOTOS);
    const workout = await d.add('fit_workouts');
    await d.remove(PHOTOS, photo.id);
    await d.remove('fit_workouts', workout.id);
    const page = await d.pull(`tables=${PHOTOS}&since=2`);
    expect(page.changes).toEqual([
      { table: PHOTOS, id: photo.id, rev: 3, changed_at: expect.any(String), deleted: true },
    ]);
  });

  it('never brings another account’s rows', async () => {
    const [mine, theirs] = await Promise.all([device(), device()]);
    await theirs.add(PHOTOS);
    const own = await mine.add(PHOTOS);
    expect(heads(await mine.pull(`tables=${PHOTOS}`))).toEqual([[PHOTOS, own.id, own.rev]]);
  });

  it('still refuses a cursor ahead of the server', async () => {
    const d = await device();
    const res = await d.get(`/fitness/v1/sync/pull?tables=${PHOTOS}&since=5`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('cursor_ahead');
  });

  it.each(['foods', 'nope', '', `${PHOTOS},`, `${PHOTOS},foods`])(
    'refuses tables the domain doesn’t have (%j)',
    async (tables) => {
      const d = await device();
      const res = await d.get(`/fitness/v1/sync/pull?tables=${encodeURIComponent(tables)}`);
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json().error.code).toBe('validation_error');
    },
  );
});

it('a pull without `tables` brings every table of its domain, at the old addresses too', async () => {
  const d = await device();
  const workout = await d.add('fit_workouts');
  await d.addMacro('foods');
  await d.addMacro('weight_entries');
  const photo = await d.add(PHOTOS);
  const page = await d.pull('since=0&limit=500');
  expect(heads(page)).toEqual([
    ['fit_workouts', workout.id, 1],
    [PHOTOS, photo.id, 4],
  ]);
  expect(page).toMatchObject({ has_more: false, next: 4 });

  for (const base of ['/v1', '/macro/v1']) {
    const res = await d.get(`${base}/sync/pull?since=0&limit=500`);
    expect(res.json()).toMatchObject({
      changes: [
        { table: 'foods', rev: 2 },
        { table: 'weight_entries', rev: 3 },
      ],
      has_more: false,
      next: 4,
    });
  }
});
