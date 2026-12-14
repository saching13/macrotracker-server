import { randomUUID } from 'node:crypto';
import type { FitnessSettings, ScheduleView, SyncPullResponse, Workout } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

type Headers = Record<string, string>;
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const SQUAT = 'Barbell_Squat';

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

async function token(headers: Headers, scopes: string[]) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/tokens',
    headers,
    payload: { name: 'agent', scopes },
  });
  expect(res.statusCode, res.body).toBe(201);
  return bearer(res.json<{ token: string }>().token) as Headers;
}

const linear = { rule: 'linear', increment: 2.5, increment_unit: 'kg', stall_limit: 3, deload_percent: 10 };

/** A routine: bench with a warm-up and two working sets of 5 (linear), and squats with no rule. */
async function pushRoutine(headers: Headers, title = 'Push') {
  const id = randomUUID();
  const res = await call(headers, 'POST', '/routines', {
    id,
    title,
    exercises: [
      {
        exercise_id: BENCH,
        progression: linear,
        sets: [
          { type: 'warmup', reps_max: 10, weight_kg: 20 },
          { type: 'normal', reps_min: 5, reps_max: 5 },
          { type: 'normal', reps_min: 5, reps_max: 5 },
        ],
      },
      { exercise_id: SQUAT, sets: [{ type: 'normal', reps_max: 8, weight_kg: 90 }] },
    ],
  });
  expect(res.statusCode, res.body).toBe(201);
  return id;
}

async function logBench(
  headers: Headers,
  routineId: string | null,
  date: string,
  kg: number,
  reps: number[],
) {
  const res = await call(headers, 'POST', '/workouts', {
    id: randomUUID(),
    title: 'Push',
    routine_id: routineId,
    started_at: `${date}T17:00:00.000Z`,
    ended_at: `${date}T18:00:00.000Z`,
    local_date: date,
    exercises: [
      {
        exercise_id: BENCH,
        sets: [
          { type: 'warmup', weight_kg: 20, reps: 10 },
          ...reps.map((r) => ({ type: 'normal', weight_kg: kg, reps: r })),
        ],
      },
    ],
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Workout>();
}

describe('starting a routine', () => {
  it('makes a live workout with progression targets, reasons and previous, once per id', async () => {
    const { headers } = await signedIn();
    const routineId = await pushRoutine(headers);
    await logBench(headers, routineId, '2026-11-02', 100, [5, 5]);

    const id = randomUUID();
    const body = { id, local_date: '2026-11-05', started_at: '2026-11-05T17:00:00.000Z', schedule_slot: '4' };
    const res = await call(headers, 'POST', `/routines/${routineId}/start`, body);
    expect(res.statusCode, res.body).toBe(201);
    const w = res.json<Workout>();
    expect(w).toMatchObject({
      id,
      routine_id: routineId,
      title: 'Push',
      ended_at: null,
      local_date: '2026-11-05',
      schedule_slot: '4',
    });
    const [bench, squat] = w.exercises;
    expect(bench!.exercise_id).toBe(BENCH);
    expect(
      bench!.sets.map((s) => [
        s.type,
        s.weight_kg,
        s.reps,
        s.target_weight_kg,
        s.target_reps,
        s.target_reason,
      ]),
    ).toEqual([
      ['warmup', null, null, 20, 10, 'Routine target'],
      ['normal', null, null, 102.5, 5, '+2.5 kg: hit 2×5 last time'],
      ['normal', null, null, 102.5, 5, '+2.5 kg: hit 2×5 last time'],
    ]);
    // Previous: last time's same set (per set type).
    expect(bench!.sets[1]!.previous).toEqual({ weight_kg: 100, reps: 5, duration_s: null, distance_m: null });
    expect(squat!.sets[0]).toMatchObject({
      target_weight_kg: 90,
      target_reps: 8,
      target_reason: 'Routine target',
      previous: null,
    });

    // A retry returns the same workout, untouched (even after the phone changed it).
    await call(headers, 'PATCH', `/workouts/${id}`, { title: 'Push (heavy)' });
    const again = await call(headers, 'POST', `/routines/${routineId}/start`, body);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<Workout>().title).toBe('Push (heavy)');
    expect(again.json<Workout>().exercises.map((e) => e.id)).toEqual(w.exercises.map((e) => e.id));

    // The id of another routine's workout is taken; an unknown routine is 404.
    const other = await pushRoutine(headers, 'Other');
    expect((await call(headers, 'POST', `/routines/${other}/start`, body)).statusCode).toBe(409);
    const missing = await call(headers, 'POST', `/routines/${randomUUID()}/start`, {
      ...body,
      id: randomUUID(),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('routine_not_found');

    // The phone pulls it like any other workout.
    const pull = (await app.inject({ url: '/fitness/v1/sync/pull?since=0&limit=1000', headers })).json<
      SyncPullResponse<string>
    >();
    expect(pull.changes.some((c) => c.table === 'fit_workouts' && c.id === id)).toBe(true);
    expect(
      pull.changes.some(
        (c) => c.table === 'fit_workout_sets' && c.row?.target_reason === '+2.5 kg: hit 2×5 last time',
      ),
    ).toBe(true);
  });

  it('works in the account’s units and rounding step, and deloads after stalls', async () => {
    const { headers } = await signedIn();
    const routineId = await pushRoutine(headers);
    await logBench(headers, routineId, '2026-11-02', 100, [5, 5]);
    const patched = await call(headers, 'PATCH', '/settings', {
      unit_weight: 'lb',
      weight_step: 5,
      weight_step_unit: 'lb',
    });
    expect(patched.statusCode, patched.body).toBe(200);
    const start = async (date: string) =>
      (
        await call(headers, 'POST', `/routines/${routineId}/start`, {
          id: randomUUID(),
          local_date: date,
          started_at: `${date}T17:00:00.000Z`,
        })
      ).json<Workout>().exercises[0]!.sets[1]!;
    // 100 kg is 220.46 lb: 220 lb + 2.5 kg (5.51 lb) rounds to 225 lb.
    const lb = await start('2026-11-04');
    expect(lb.target_reason).toBe('+5 lb: hit 2×5 last time');
    expect(lb.target_weight_kg! * 2.20462).toBeCloseTo(225, 6);

    for (const date of ['2026-11-06', '2026-11-08', '2026-11-10'])
      await logBench(headers, routineId, date, 100, [5, 4]);
    const deload = await start('2026-11-12');
    expect(deload.target_reason).toBe('deload −10%: stalled 3×');
    // 220.46 lb × 0.9 = 198.4 lb, rounded to 200 lb.
    expect(deload.target_weight_kg! * 2.20462).toBeCloseTo(200, 6);
  });
});

describe('fitness settings', () => {
  it('serves defaults, merges modules and keeps one row', async () => {
    const { user, headers } = await signedIn();
    const defaults = (await call(headers, 'GET', '/settings')).json<FitnessSettings>();
    expect(defaults).toMatchObject({
      unit_weight: 'kg',
      weight_step: 2.5,
      modules: { cardio: true, body: true, photos: true, progression: true },
    });

    let res = await call(headers, 'PATCH', '/settings', {
      modules: { photos: false },
      default_rest_seconds: 120,
    });
    expect(res.statusCode, res.body).toBe(200);
    res = await call(headers, 'PATCH', '/settings', { modules: { cardio: false, stretching: true } });
    expect(res.json<FitnessSettings>()).toMatchObject({
      modules: { cardio: false, body: true, photos: false, progression: true, stretching: true },
      default_rest_seconds: 120,
    });
    expect((await call(headers, 'PATCH', '/settings', { default_rest_seconds: null })).json()).toMatchObject({
      default_rest_seconds: null,
    });

    expect(
      (await call(headers, 'PATCH', '/settings', { goal_weight_min_kg: 80, goal_weight_max_kg: 70 }))
        .statusCode,
    ).toBe(400);
    await call(headers, 'PATCH', '/settings', { goal_weight_max_kg: 70 });
    const crossed = await call(headers, 'PATCH', '/settings', { goal_weight_min_kg: 80 });
    expect(crossed.statusCode).toBe(422);
    expect(crossed.json().error.code).toBe('invalid_change');
    expect((await call(headers, 'PATCH', '/settings', { unit_weight: 'stone' })).statusCode).toBe(400);

    const { rows } = await owner.query('select id from app.fit_settings where user_id = $1', [user.id]);
    expect(rows).toEqual([{ id: 'me' }]);
  });
});

describe('fitness schedule', () => {
  it('sets a weekly schedule, finds the next session and applies moves', async () => {
    const { user, headers } = await signedIn();
    const push = await pushRoutine(headers, 'Push');
    const pull = await pushRoutine(headers, 'Pull');
    expect((await call(headers, 'GET', '/schedule')).json()).toEqual({ schedule: null, moves: [] });
    expect((await call(headers, 'GET', '/schedule/next?today=2026-12-08')).json()).toEqual({ next: null });

    const unknown = await call(headers, 'PUT', '/schedule', {
      mode: 'weekly',
      slots: [{ slot: 1, routine_id: randomUUID() }],
    });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('routine_not_found');
    expect(
      (await call(headers, 'PUT', '/schedule', { mode: 'weekly', slots: [{ slot: 8, routine_id: push }] }))
        .statusCode,
    ).toBe(400);

    const put = await call(headers, 'PUT', '/schedule', {
      mode: 'weekly',
      slots: [
        { slot: 4, routine_id: pull },
        { slot: 1, routine_id: push },
      ],
    });
    expect(put.statusCode, put.body).toBe(200);
    const view = put.json<ScheduleView>();
    expect(view.schedule).toMatchObject({ mode: 'weekly', week_start: 'mon', active: true });
    expect(view.schedule!.slots.map((s) => s.slot)).toEqual([1, 4]);

    const next = async (today: string) =>
      (await call(headers, 'GET', `/schedule/next?today=${today}`)).json<{
        next: Record<string, unknown> | null;
      }>().next;
    // Tuesday: Thursday's pull.
    expect(await next('2026-12-08')).toEqual({
      date: '2026-12-10',
      slot: 4,
      routine_id: pull,
      routine_title: 'Pull',
      moved_from: null,
      due: '2026-12-10',
    });

    const moveId = randomUUID();
    const move = await call(headers, 'POST', '/schedule/moves', {
      id: moveId,
      from_date: '2026-12-10',
      to_date: '2026-12-11',
    });
    expect(move.statusCode, move.body).toBe(201);
    expect(await next('2026-12-08')).toMatchObject({
      date: '2026-12-11',
      moved_from: '2026-12-10',
      due: '2026-12-10',
    });
    // The same id again replaces that move.
    const moved = await call(headers, 'POST', '/schedule/moves', {
      id: moveId,
      from_date: '2026-12-10',
      to_date: '2026-12-12',
    });
    expect(moved.statusCode).toBe(200);
    expect(await next('2026-12-08')).toMatchObject({ date: '2026-12-12', routine_id: pull });
    // Only one date moved: next week's Thursday stands.
    expect(await next('2026-12-15')).toMatchObject({ date: '2026-12-17', moved_from: null });
    expect((await call(headers, 'GET', '/schedule')).json<ScheduleView>().moves).toHaveLength(1);
    expect(
      (await call(headers, 'POST', '/schedule/moves', { from_date: '2026-12-10', to_date: '2026-12-10' }))
        .statusCode,
    ).toBe(400);

    expect((await call(headers, 'DELETE', `/schedule/moves/${moveId}`)).statusCode).toBe(204);
    expect(await next('2026-12-08')).toMatchObject({ date: '2026-12-10', moved_from: null });
    expect((await call(headers, 'DELETE', `/schedule/moves/${moveId}`)).statusCode).toBe(404);

    // Doing today's session moves "next" on; a deleted routine's slot is a rest day.
    await logBench(headers, push, '2026-12-07', 100, [5, 5]);
    expect(await next('2026-12-07')).toMatchObject({ date: '2026-12-10', routine_id: pull });
    await call(headers, 'DELETE', `/routines/${pull}`);
    expect(await next('2026-12-08')).toMatchObject({ date: '2026-12-14', routine_id: push });

    // A rotation replaces it: same row, still one active schedule.
    const legs = await pushRoutine(headers, 'Legs');
    const rotation = await call(headers, 'PUT', '/schedule', {
      mode: 'rotation',
      slots: [
        { slot: 0, routine_id: push },
        { slot: 1, routine_id: null },
        { slot: 2, routine_id: legs },
      ],
    });
    expect(rotation.json<ScheduleView>().schedule!.id).toBe(view.schedule!.id);
    // Push was done on the 7th: a rest day, then legs on the 9th.
    const due = await next('2026-12-08');
    expect(due).toMatchObject({ date: '2026-12-09', routine_id: legs, slot: 2 });
    // Starting legs from the schedule counts it done; the slot goes back as schedule/next gave it.
    const started = await call(headers, 'POST', `/routines/${legs}/start`, {
      id: randomUUID(),
      local_date: '2026-12-09',
      started_at: '2026-12-09T17:00:00.000Z',
      schedule_slot: due!.slot,
    });
    expect(started.statusCode, started.body).toBe(201);
    expect(started.json<Workout>().schedule_slot).toBe('2');
    expect(await next('2026-12-09')).toMatchObject({ date: '2026-12-10', routine_id: push, slot: 0 });

    const { rows } = await owner.query(
      'select id, active from app.fit_schedule where user_id = $1 and deleted_at is null',
      [user.id],
    );
    expect(rows).toEqual([{ id: view.schedule!.id, active: true }]);
    expect((await call(headers, 'GET', '/schedule/next')).statusCode).toBe(400);
  });
});

describe('fitness scopes', () => {
  it('lets tokens in by fitness scope: read, write, destroy', async () => {
    const { headers } = await signedIn();
    const routineId = await pushRoutine(headers);
    const read = await token(headers, ['fitness:read']);
    const write = await token(headers, ['fitness:read', 'fitness:write']);
    const destroy = await token(headers, ['fitness:destroy']);

    for (const url of [
      '/workouts',
      '/routines',
      '/settings',
      '/schedule',
      '/exercises?limit=1',
      '/records',
      '/stats/overview?today=2026-12-01',
    ]) {
      const res = await call(read, 'GET', url);
      expect(res.statusCode, `${url} ${res.body}`).toBe(200);
    }
    const denied = await call(read, 'PATCH', '/settings', { unit_weight: 'lb' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('insufficient_scope');
    expect((await call(destroy, 'GET', '/workouts')).statusCode).toBe(403);

    expect((await call(write, 'PATCH', '/settings', { unit_weight: 'lb' })).statusCode).toBe(200);
    const started = await call(write, 'POST', `/routines/${routineId}/start`, {
      id: randomUUID(),
      local_date: '2026-12-01',
    });
    expect(started.statusCode, started.body).toBe(201);
    const id = started.json<Workout>().id;
    expect((await call(write, 'DELETE', `/workouts/${id}`)).statusCode).toBe(403);
    expect((await call(destroy, 'DELETE', `/workouts/${id}`)).statusCode).toBe(204);

    // Whole-account and sync routes stay with password sessions; the catalog takes any token.
    const all = await token(headers, ['fitness:read', 'fitness:write', 'fitness:destroy']);
    for (const url of ['/export', '/sync/pull?since=0']) {
      const res = await call(all, 'GET', url);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code).toBe('session_required');
    }
    expect((await call(all, 'GET', '/catalog')).statusCode).toBe(200);
    // And fitness scopes don't reach the diary.
    expect((await app.inject({ url: '/macro/v1/day?date=2026-12-01', headers: all })).statusCode).toBe(403);
  });
});
