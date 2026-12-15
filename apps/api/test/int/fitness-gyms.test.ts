import { randomUUID } from 'node:crypto';
import type { FitnessSettings, GymList, GymOut, PlateMathOut, Workout } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearer, createUser, session, testApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

type Headers = Record<string, string>;
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const CURL = 'Dumbbell_Bicep_Curl';
const ROW = 'Seated_Cable_Rows';

async function signedIn() {
  const user = await createUser();
  return { user, headers: bearer((await session(app, user)).access_token) as Headers };
}

function call(
  headers: Headers,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url: `/fitness/v1${url}`, headers, ...(payload ? { payload } : {}) });
}

/** A kg gym without 2.5 or 1.25 plates: barbell totals go 20, 30, 40 … */
const noSmallPlates = {
  name: 'Basement',
  unit: 'kg',
  bars: [{ name: 'Bar', weight: 20 }],
  plates: [
    { weight: 20, unit: 'kg', count: 8 },
    { weight: 10, unit: 'kg', count: 2 },
    { weight: 5, unit: 'kg', count: 2 },
  ],
  dumbbells: [{ min: 2, max: 20, step: 2 }],
  machines: [{ name: 'Cable', range: { min: 5, max: 50, step: 5 }, add_ons: [2.5], exercise_ids: [ROW] }],
};

describe('gyms', () => {
  it('creates, lists, replaces and deletes a gym; the active one follows', async () => {
    const { headers } = await signedIn();
    const id = randomUUID();
    const created = await call(headers, 'POST', '/gyms', { id, ...noSmallPlates, active: true });
    expect(created.statusCode, created.body).toBe(201);
    const g = created.json<GymOut>();
    expect(g).toMatchObject({ id, name: 'Basement', unit: 'kg', kettlebells: [], notes: null });
    expect(g.bars).toEqual([{ name: 'Bar', weight: 20, exercise_ids: [] }]);
    // Machine ids are made by the server when left out.
    expect(g.machines[0]).toMatchObject({ name: 'Cable', stack: [], add_ons: [2.5] });
    expect(g.machines[0]!.id).toMatch(/^[0-9a-f-]{36}$/);

    // A retry with the same id replaces it.
    const again = await call(headers, 'POST', '/gyms', { id, ...noSmallPlates, name: 'Basement gym' });
    expect(again.statusCode, again.body).toBe(200);

    let list = (await call(headers, 'GET', '/gyms')).json<GymList>();
    expect(list.gyms.map((x) => x.name)).toEqual(['Basement gym']);
    expect(list.active_gym_id).toBe(id);
    expect((await call(headers, 'GET', '/settings')).json<FitnessSettings>().active_gym_id).toBe(id);

    const put = await call(headers, 'PUT', `/gyms/${id}`, { ...noSmallPlates, unit: 'lb', active: false });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<GymOut>().unit).toBe('lb');
    list = (await call(headers, 'GET', '/gyms')).json<GymList>();
    expect(list.active_gym_id).toBeNull();

    const patch = await call(headers, 'PATCH', '/settings', { active_gym_id: id });
    expect(patch.statusCode, patch.body).toBe(200);
    expect((await call(headers, 'DELETE', `/gyms/${id}`)).statusCode).toBe(204);
    expect((await call(headers, 'GET', `/gyms/${id}`)).statusCode).toBe(404);
    expect((await call(headers, 'DELETE', `/gyms/${id}`)).statusCode).toBe(404);
    expect((await call(headers, 'GET', '/settings')).json<FitnessSettings>().active_gym_id).toBeNull();
  });

  it('refuses bad gyms and unknown gym ids', async () => {
    const { headers } = await signedIn();
    const backwards = await call(headers, 'POST', '/gyms', {
      ...noSmallPlates,
      dumbbells: [{ min: 20, max: 2, step: 2 }],
    });
    expect(backwards.statusCode).toBe(400);
    const missing = await call(headers, 'PATCH', '/settings', { active_gym_id: randomUUID() });
    expect(missing.statusCode).toBe(422);
    expect(missing.json<{ error: { code: string } }>().error.code).toBe('gym_not_found');
    expect((await call(headers, 'PUT', `/gyms/${randomUUID()}`, noSmallPlates)).statusCode).toBe(404);
    const plates = await call(headers, 'GET', '/plates?weight=100');
    expect(plates.statusCode).toBe(422);
    expect(plates.json<{ error: { code: string } }>().error.code).toBe('no_active_gym');
    const workout = await call(headers, 'POST', '/workouts', {
      title: 'x',
      started_at: '2026-11-02T17:00:00.000Z',
      local_date: '2026-11-02',
      gym_id: randomUUID(),
    });
    expect(workout.statusCode).toBe(422);
    // The domain rules (fitnessRowRule): a machine needs a stack or a range, and machine ids are unique.
    const empty = await call(headers, 'POST', '/gyms', {
      ...noSmallPlates,
      machines: [{ name: 'Nothing', exercise_ids: [] }],
    });
    expect(empty.statusCode, empty.body).toBe(422);
    expect(empty.json<{ error: { code: string } }>().error.code).toBe('invalid_row');
    const machine = { name: 'Cable', range: { min: 5, max: 50, step: 5 } };
    const twice = await call(headers, 'POST', '/gyms', {
      ...noSmallPlates,
      machines: [
        { id: 'm1', ...machine },
        { id: 'm1', ...machine },
      ],
    });
    expect(twice.statusCode).toBe(400);
  });

  it('defaults a workout’s gym: the active one when live, none when logged after the fact', async () => {
    const { headers } = await signedIn();
    const gymId = randomUUID();
    await call(headers, 'POST', '/gyms', { id: gymId, ...noSmallPlates, active: true });
    const base = { title: 'x', started_at: '2026-11-02T17:00:00.000Z', local_date: '2026-11-02' };

    const live = await call(headers, 'POST', '/workouts', { id: randomUUID(), ...base });
    expect(live.statusCode, live.body).toBe(201);
    expect(live.json<Workout>().gym_id).toBe(gymId);

    const pastId = randomUUID();
    const past = await call(headers, 'POST', '/workouts', {
      id: pastId,
      ...base,
      ended_at: '2026-11-02T18:00:00.000Z',
    });
    expect(past.json<Workout>().gym_id).toBeNull();
    // An explicit null stays null, even for a live one.
    const none = await call(headers, 'POST', '/workouts', { ...base, gym_id: null });
    expect(none.json<Workout>().gym_id).toBeNull();

    // A replace without gym_id keeps the workout's own gym (here: set, then the active gym changes).
    const otherId = randomUUID();
    await call(headers, 'POST', '/gyms', { id: otherId, ...noSmallPlates, name: 'Other' });
    await call(headers, 'POST', '/workouts', { id: pastId, ...base, gym_id: otherId });
    const replaced = await call(headers, 'POST', '/workouts', { id: pastId, ...base, title: 'renamed' });
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(replaced.json<Workout>()).toMatchObject({ title: 'renamed', gym_id: otherId });
  });

  it('is private to the account', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const id = randomUUID();
    expect((await call(a.headers, 'POST', '/gyms', { id, ...noSmallPlates })).statusCode).toBe(201);
    expect((await call(b.headers, 'GET', `/gyms/${id}`)).statusCode).toBe(404);
    expect((await call(b.headers, 'GET', '/gyms')).json<GymList>().gyms).toEqual([]);
    expect((await call(b.headers, 'GET', `/plates?weight=100&gym_id=${id}`)).statusCode).toBe(404);
    // The same id is simply b's own.
    expect((await call(b.headers, 'POST', '/gyms', { id, ...noSmallPlates, name: 'B' })).statusCode).toBe(
      201,
    );
    expect((await call(a.headers, 'GET', `/gyms/${id}`)).json<GymOut>().name).toBe('Basement');
  });
});

describe('plate math endpoint', () => {
  it('loads a barbell, a dumbbell and a listed machine', async () => {
    const { headers } = await signedIn();
    const id = randomUUID();
    await call(headers, 'POST', '/gyms', { id, ...noSmallPlates, active: true });

    const bar = (await call(headers, 'GET', '/plates?weight=102.5')).json<PlateMathOut>();
    expect(bar).toMatchObject({ gym_id: id, gym_name: 'Basement', target: 102.5, unit: 'kg' });
    expect(bar.load).toMatchObject({ kind: 'barbell', total: 100, exact: false, text: '20 + 2×(20, 20)' });
    expect(bar.lighter!.total).toBe(90);
    expect(bar.heavier!.total).toBe(110);

    const up = (await call(headers, 'GET', '/plates?weight=102.5&policy=up')).json<PlateMathOut>();
    expect(up.load!.total).toBe(110);

    // 225 lb asked of a kg gym: 102.06 kg, the closest load is 100.
    const lb = (await call(headers, 'GET', '/plates?weight=225&unit=lb')).json<PlateMathOut>();
    expect(lb.target).toBeCloseTo(102.0584, 3);
    expect(lb.load!.total).toBe(100);

    const curl = (await call(headers, 'GET', `/plates?weight=13&exercise_id=${CURL}`)).json<PlateMathOut>();
    expect(curl.load).toMatchObject({ kind: 'dumbbell', total: 14 });

    // The cable stack lists the row: 30 + the 2.5 add-on.
    const row = (
      await call(headers, 'GET', `/plates?weight=33&exercise_id=${ROW}&gym_id=${id}`)
    ).json<PlateMathOut>();
    expect(row.load).toMatchObject({
      kind: 'machine',
      total: 32.5,
      stack: 30,
      add_ons: [2.5],
      text: 'stack 30 + 2.5',
    });
    const unknown = await call(headers, 'GET', `/plates?weight=33&exercise_id=nope`);
    expect(unknown.statusCode).toBe(404);

    const band = (
      await call(headers, 'GET', '/plates?weight=10&equipment=resistance_band')
    ).json<PlateMathOut>();
    expect(band.load).toBeNull();
  });
});

describe('progression with a gym', () => {
  it('rounds targets to what the active gym loads and records the gym on the workout', async () => {
    const { headers } = await signedIn();
    const gymId = randomUUID();
    await call(headers, 'POST', '/gyms', { id: gymId, ...noSmallPlates, active: true });
    const routineId = randomUUID();
    const routine = await call(headers, 'POST', '/routines', {
      id: routineId,
      title: 'Bench',
      exercises: [
        {
          exercise_id: BENCH,
          progression: {
            rule: 'linear',
            increment: 2.5,
            increment_unit: 'kg',
            stall_limit: 3,
            deload_percent: 10,
          },
          sets: [{ type: 'normal', reps_min: 5, reps_max: 5 }],
        },
      ],
    });
    expect(routine.statusCode, routine.body).toBe(201);
    const logged = await call(headers, 'POST', '/workouts', {
      title: 'Bench',
      routine_id: routineId,
      started_at: '2026-11-02T17:00:00.000Z',
      ended_at: '2026-11-02T18:00:00.000Z',
      local_date: '2026-11-02',
      gym_id: gymId,
      exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 100, reps: 5 }] }],
    });
    expect(logged.statusCode, logged.body).toBe(201);
    expect(logged.json<Workout>().gym_id).toBe(gymId);

    const start = await call(headers, 'POST', `/routines/${routineId}/start`, {
      id: randomUUID(),
      local_date: '2026-11-05',
      started_at: '2026-11-05T17:00:00.000Z',
    });
    expect(start.statusCode, start.body).toBe(201);
    const w = start.json<Workout>();
    expect(w.gym_id).toBe(gymId);
    expect(w.exercises[0]!.sets[0]).toMatchObject({
      target_weight_kg: 110,
      target_reason: '+10 kg: hit 1×5 last time; rounded to 110 kg (next loadable)',
    });

    // Without an active gym, the rounding step again.
    await call(headers, 'PATCH', '/settings', { active_gym_id: null });
    const plain = await call(headers, 'POST', `/routines/${routineId}/start`, {
      id: randomUUID(),
      local_date: '2026-11-06',
      started_at: '2026-11-06T17:00:00.000Z',
    });
    expect(plain.json<Workout>().gym_id).toBeNull();
    expect(plain.json<Workout>().exercises[0]!.sets[0]).toMatchObject({
      target_weight_kg: 102.5,
      target_reason: '+2.5 kg: hit 1×5 last time',
    });
  });
});
