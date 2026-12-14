import { randomUUID } from 'node:crypto';
import {
  FITNESS_SYNC_SCHEMA,
  type BodyMeasurement,
  type FitExercise,
  type Routine,
  type SyncPullResponse,
  type Workout,
  type WorkoutFeed,
} from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitSampleRow } from '../fixtures/fitness-rows.js';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

type Headers = Record<string, string>;

async function signedIn() {
  const user = await createUser();
  return { user, headers: bearer((await session(app, user)).access_token) as Headers };
}

const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const SQUAT = 'Barbell_Squat';

function call(
  headers: Headers,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url: `/fitness/v1${url}`, headers, ...(payload ? { payload } : {}) });
}

async function pull(headers: Headers, since = 0) {
  const res = await app.inject({ url: `/fitness/v1/sync/pull?since=${since}`, headers });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<SyncPullResponse<string>>();
}

/** Live and deleted rows of a table for a user, straight from the database. */
async function rowsOf(table: string, userId: string) {
  const { rows } = await owner.query<{ id: string; deleted_at: Date | null }>(
    `select id, deleted_at from app.${table} where user_id = $1`,
    [userId],
  );
  return {
    live: rows.filter((r) => r.deleted_at === null).map((r) => r.id),
    deleted: rows.filter((r) => r.deleted_at !== null).map((r) => r.id),
  };
}

const workoutBody = (over: Record<string, unknown> = {}) => ({
  title: 'Push A',
  started_at: '2026-11-02T17:00:00.000Z',
  ended_at: '2026-11-02T18:05:30.000Z',
  local_date: '2026-11-02',
  exercises: [
    {
      exercise_id: BENCH,
      sets: [
        { type: 'warmup', weight_kg: 20, reps: 10 },
        { type: 'normal', weight_kg: 80, reps: 8, rpe: 8 },
        { type: 'normal', weight_kg: 80, reps: 7, rir: 1 },
      ],
    },
    { exercise_id: SQUAT, sets: [{ type: 'normal', weight_kg: 100, reps: 5 }] },
  ],
  ...over,
});

describe('fitness auth', () => {
  it('needs a sign-in; the diary’s mcp scopes don’t reach workout data', async () => {
    expect((await app.inject({ url: '/fitness/v1/workouts' })).statusCode).toBe(401);
    const { headers } = await signedIn();
    const pat = await app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers,
      payload: { name: 'agent', scopes: ['mcp:read', 'mcp:write', 'mcp:destroy'] },
    });
    const token = bearer(pat.json().token);
    for (const url of ['/workouts', '/exercises', '/routines', '/routine-folders', '/body-measurements']) {
      const res = await call(token, 'GET', url);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code).toBe('insufficient_scope');
    }
  });
});

describe('fitness exercises', () => {
  it('merges the catalog with custom exercises, searching titles and aliases', async () => {
    const { headers } = await signedIn();
    const id = randomUUID();
    const create = await call(headers, 'POST', '/exercises', {
      id,
      title: 'Landmine Press',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'shoulders',
      aliases: ['Meadows press'],
    });
    expect(create.statusCode, create.body).toBe(201);
    expect(create.json<FitExercise>()).toMatchObject({
      id,
      is_custom: true,
      source: 'custom',
      catalog_id: null,
      secondary_muscles: [],
      archived: false,
      instructions: [],
    });

    const all = (await call(headers, 'GET', '/exercises?limit=1000')).json<{ exercises: FitExercise[] }>();
    expect(all.exercises.length).toBeGreaterThan(800);
    expect(all.exercises.find((x) => x.id === id)).toBeDefined();
    const bench = all.exercises.find((x) => x.id === BENCH)!;
    expect(bench).toMatchObject({ is_custom: false, source: 'catalog', catalog_id: BENCH });
    expect(bench.instructions.length).toBeGreaterThan(0);

    // An alias (Hevy's title) finds the catalog exercise; case and punctuation don't matter.
    const byAlias = (await call(headers, 'GET', '/exercises?q=bench%20press%20(BARBELL)')).json<{
      exercises: FitExercise[];
    }>();
    expect(byAlias.exercises.map((x) => x.id)).toContain(BENCH);
    const meadows = (await call(headers, 'GET', '/exercises?q=meadows')).json<{ exercises: FitExercise[] }>();
    expect(meadows.exercises.map((x) => x.id)).toEqual([id]);

    const custom = (await call(headers, 'GET', '/exercises?custom=true')).json<{
      exercises: FitExercise[];
    }>();
    expect(custom.exercises.map((x) => x.id)).toEqual([id]);
    const filtered = (
      await call(headers, 'GET', '/exercises?muscle=chest&equipment=barbell&type=weight_reps&limit=1000')
    ).json<{ exercises: FitExercise[] }>();
    expect(filtered.exercises.length).toBeGreaterThan(0);
    expect(
      filtered.exercises.every(
        (x) => x.primary_muscle === 'chest' && x.equipment === 'barbell' && x.type === 'weight_reps',
      ),
    ).toBe(true);
    expect(filtered.exercises.map((x) => x.id)).toContain(BENCH);
    expect((await call(headers, 'GET', '/exercises?muscle=wings')).statusCode).toBe(400);
  });

  it('upserts by id: a retried create replaces instead of duplicating', async () => {
    const { user, headers } = await signedIn();
    const id = randomUUID();
    const body = {
      id,
      title: 'Cable Fly',
      type: 'weight_reps',
      equipment: 'machine',
      primary_muscle: 'chest',
    };
    expect((await call(headers, 'POST', '/exercises', body)).statusCode).toBe(201);
    const again = await call(headers, 'POST', '/exercises', { ...body, title: 'Cable Fly (low)' });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<FitExercise>().title).toBe('Cable Fly (low)');
    expect((await rowsOf('fit_exercises', user.id)).live).toEqual([id]);
  });

  it('edits custom exercises and keeps overrides of catalog ones; deleting archives', async () => {
    const { user, headers } = await signedIn();
    const patch = await call(headers, 'PATCH', `/exercises/${BENCH}`, { pinned_note: 'Grip on the rings' });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json<FitExercise>()).toMatchObject({
      id: BENCH,
      title: 'Barbell Bench Press - Medium Grip',
      pinned_note: 'Grip on the rings',
      source: 'catalog',
      is_custom: false,
      catalog_id: BENCH,
    });
    // The override is a synced row the phones pick up.
    const pulled = await pull(headers);
    expect(pulled.changes.map((c) => [c.table, c.id, c.row?.pinned_note])).toEqual([
      ['fit_exercises', BENCH, 'Grip on the rings'],
    ]);
    // The account's own aliases add to the catalog's.
    await call(headers, 'PATCH', `/exercises/${BENCH}`, { aliases: ['Flat bench'] });
    for (const q of ['flat%20bench', 'bench%20press%20(barbell)']) {
      const found = (await call(headers, 'GET', `/exercises?q=${q}`)).json<{ exercises: FitExercise[] }>();
      expect(
        found.exercises.map((x) => x.id),
        q,
      ).toContain(BENCH);
    }
    // Another account sees the catalog as it is.
    const other = await signedIn();
    expect(
      (await call(other.headers, 'GET', `/exercises/${BENCH}`)).json<FitExercise>().pinned_note,
    ).toBeNull();

    expect((await call(headers, 'DELETE', `/exercises/${BENCH}`)).statusCode).toBe(204);
    const list = (await call(headers, 'GET', '/exercises?q=bench%20medium%20grip')).json<{
      exercises: FitExercise[];
    }>();
    expect(list.exercises.map((x) => x.id)).not.toContain(BENCH);
    const archived = (await call(headers, 'GET', '/exercises?q=bench%20medium%20grip&archived=true')).json<{
      exercises: FitExercise[];
    }>();
    expect(archived.exercises.find((x) => x.id === BENCH)).toMatchObject({
      archived: true,
      pinned_note: 'Grip on the rings',
    });
    expect((await call(headers, 'GET', `/exercises/${BENCH}`)).json<FitExercise>().archived).toBe(true);
    expect((await call(headers, 'PATCH', `/exercises/${BENCH}`, { archived: false })).json().archived).toBe(
      false,
    );
    expect((await call(headers, 'PATCH', `/exercises/${BENCH}`, { catalog_id: SQUAT })).statusCode).toBe(422);

    const id = randomUUID();
    await call(headers, 'POST', '/exercises', {
      id,
      title: 'Spoto Press',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
      catalog_id: BENCH,
    });
    const renamed = await call(headers, 'PATCH', `/exercises/${id}`, {
      title: 'Spoto press',
      notes: 'pause 1s',
    });
    expect(renamed.json<FitExercise>()).toMatchObject({
      title: 'Spoto press',
      notes: 'pause 1s',
      catalog_id: BENCH,
    });
    expect((await call(headers, 'DELETE', `/exercises/${id}`)).statusCode).toBe(204);
    expect((await rowsOf('fit_exercises', user.id)).live.sort()).toEqual([BENCH, id].sort());
  });

  it('refuses bad ids and other accounts’ exercises', async () => {
    const { headers } = await signedIn();
    const base = { title: 'X', type: 'weight_reps', equipment: 'barbell', primary_muscle: 'chest' };
    // Catalog ids aren't client ids.
    expect((await call(headers, 'POST', '/exercises', { ...base, id: BENCH })).statusCode).toBe(400);
    const unknown = await call(headers, 'POST', '/exercises', { ...base, catalog_id: 'No_Such_Lift' });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('catalog_not_found');

    const mine = (await call(headers, 'POST', '/exercises', base)).json<FitExercise>();
    const other = await signedIn();
    for (const [method, payload] of [
      ['GET', undefined],
      ['PATCH', { title: 'Mine now' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await call(other.headers, method, `/exercises/${mine.id}`, payload);
      expect(res.statusCode, method).toBe(404);
      expect(res.json().error.code).toBe('exercise_not_found');
    }
    expect((await call(headers, 'GET', `/exercises/${mine.id}`)).json().title).toBe('X');
    expect((await call(headers, 'GET', '/exercises/nope')).statusCode).toBe(404);
  });
});

describe('fitness routines', () => {
  const routineBody = (folder_id: string | null, exercises?: unknown[]) => ({
    title: 'Push A',
    folder_id,
    notes: 'Heavy day',
    exercises: exercises ?? [
      {
        exercise_id: BENCH,
        alternates: [SQUAT],
        rest_seconds: 180,
        progression: {
          rule: 'double',
          increment: 2.5,
          increment_unit: 'kg',
          stall_limit: 3,
          deload_percent: 10,
        },
        sets: [
          { type: 'warmup', reps_min: 10, reps_max: 10, weight_kg: 20 },
          { type: 'normal', reps_min: 6, reps_max: 8, rpe_target: 8 },
        ],
      },
      { exercise_id: SQUAT, superset_group: 1, sets: [{ type: 'normal', reps_min: 5, reps_max: 5 }] },
    ],
  });

  it('round-trips folders and nested routines', async () => {
    const { headers } = await signedIn();
    const f1 = await call(headers, 'POST', '/routine-folders', { title: 'PPL' });
    expect(f1.statusCode, f1.body).toBe(201);
    const f2 = await call(headers, 'POST', '/routine-folders', { title: 'Accessories' });
    expect([f1.json().position, f2.json().position]).toEqual([0, 1]);
    const folder = f1.json<{ id: string }>();
    expect((await call(headers, 'PATCH', `/routine-folders/${folder.id}`, { position: 5 })).json()).toEqual({
      id: folder.id,
      title: 'PPL',
      position: 5,
    });
    const folders = (await call(headers, 'GET', '/routine-folders')).json<{ folders: { title: string }[] }>();
    expect(folders.folders.map((f) => f.title)).toEqual(['Accessories', 'PPL']);

    const res = await call(headers, 'POST', '/routines', routineBody(folder.id));
    expect(res.statusCode, res.body).toBe(201);
    const r = res.json<Routine>();
    expect(r).toMatchObject({ title: 'Push A', folder_id: folder.id, notes: 'Heavy day', position: 0 });
    expect(
      r.exercises.map((e) => [e.exercise_id, e.position, e.sets.map((x) => [x.position, x.type])]),
    ).toEqual([
      [
        BENCH,
        0,
        [
          [0, 'warmup'],
          [1, 'normal'],
        ],
      ],
      [SQUAT, 1, [[0, 'normal']]],
    ]);
    expect(r.exercises[0]).toMatchObject({ alternates: [SQUAT], rest_seconds: 180, superset_group: null });
    expect(r.exercises[0]!.progression).toMatchObject({ rule: 'double', increment: 2.5 });
    expect(r.exercises[0]!.sets[1]).toEqual({
      id: r.exercises[0]!.sets[1]!.id,
      position: 1,
      type: 'normal',
      reps_min: 6,
      reps_max: 8,
      weight_kg: null,
      duration_s: null,
      distance_m: null,
      rpe_target: 8,
      rir_target: null,
    });
    expect((await call(headers, 'GET', `/routines/${r.id}`)).json()).toEqual(r);
    expect((await call(headers, 'GET', '/routines')).json()).toEqual({ routines: [r] });

    const meta = await call(headers, 'PATCH', `/routines/${r.id}`, { title: 'Push B', folder_id: null });
    expect(meta.json<Routine>()).toMatchObject({ title: 'Push B', folder_id: null, exercises: r.exercises });
  });

  it('replaces nested children: kept by id, dropped ones deleted', async () => {
    const { user, headers } = await signedIn();
    const r = (await call(headers, 'POST', '/routines', routineBody(null))).json<Routine>();
    const bench = r.exercises[0]!;
    const replaced = await call(headers, 'PUT', `/routines/${r.id}`, {
      title: 'Push A',
      exercises: [
        { id: bench.id, exercise_id: BENCH, sets: [{ id: bench.sets[1]!.id, type: 'normal', reps_min: 5 }] },
      ],
    });
    expect(replaced.statusCode, replaced.body).toBe(200);
    const out = replaced.json<Routine>();
    expect(out.exercises.map((e) => e.id)).toEqual([bench.id]);
    expect(out.exercises[0]!.sets).toMatchObject([
      { id: bench.sets[1]!.id, position: 0, reps_min: 5, reps_max: null },
    ]);
    expect(out.notes).toBeNull();
    expect((await rowsOf('fit_routine_exercises', user.id)).live).toEqual([bench.id]);
    expect((await rowsOf('fit_routine_sets', user.id)).live).toEqual([bench.sets[1]!.id]);

    // A retried POST with the same id replaces too.
    const retry = await call(headers, 'POST', '/routines', { id: r.id, ...routineBody(null) });
    expect(retry.statusCode).toBe(200);
    expect((await rowsOf('fit_routines', user.id)).live).toEqual([r.id]);
    expect((await rowsOf('fit_routine_exercises', user.id)).live).toHaveLength(2);
    expect((await rowsOf('fit_routine_sets', user.id)).live).toHaveLength(3);
  });

  it('validates references and ranges', async () => {
    const { headers } = await signedIn();
    const noFolder = await call(headers, 'POST', '/routines', routineBody(randomUUID()));
    expect([noFolder.statusCode, noFolder.json().error.code]).toEqual([422, 'folder_not_found']);
    const noExercise = await call(
      headers,
      'POST',
      '/routines',
      routineBody(null, [{ exercise_id: 'Nope', sets: [] }]),
    );
    expect([noExercise.statusCode, noExercise.json().error.code]).toEqual([422, 'exercise_not_found']);
    const range = await call(
      headers,
      'POST',
      '/routines',
      routineBody(null, [{ exercise_id: BENCH, sets: [{ type: 'normal', reps_min: 10, reps_max: 6 }] }]),
    );
    expect([range.statusCode, range.json().error.code]).toEqual([400, 'validation_error']);
    const dup = randomUUID();
    const repeated = await call(
      headers,
      'POST',
      '/routines',
      routineBody(null, [
        { id: dup, exercise_id: BENCH },
        { id: dup, exercise_id: SQUAT },
      ]),
    );
    expect(repeated.statusCode).toBe(400);

    // Another routine's exercise id can't be taken over.
    const a = (await call(headers, 'POST', '/routines', routineBody(null))).json<Routine>();
    const b = await call(
      headers,
      'POST',
      '/routines',
      routineBody(null, [{ id: a.exercises[0]!.id, exercise_id: BENCH }]),
    );
    expect([b.statusCode, b.json().error.code]).toEqual([409, 'id_conflict']);
    expect((await call(headers, 'PUT', `/routines/${randomUUID()}`, routineBody(null))).statusCode).toBe(404);
  });

  it('deleting a folder keeps its routines; deleting a routine deletes its children', async () => {
    const { headers } = await signedIn();
    const folder = (await call(headers, 'POST', '/routine-folders', { title: 'PPL' })).json<{ id: string }>();
    const r = (await call(headers, 'POST', '/routines', routineBody(folder.id))).json<Routine>();
    expect((await call(headers, 'DELETE', `/routine-folders/${folder.id}`)).statusCode).toBe(204);
    expect((await call(headers, 'GET', `/routine-folders/${folder.id}`)).statusCode).toBe(404);
    expect((await call(headers, 'GET', `/routines/${r.id}`)).json<Routine>().folder_id).toBeNull();

    const before = (await pull(headers)).next;
    expect((await call(headers, 'DELETE', `/routines/${r.id}`)).statusCode).toBe(204);
    expect((await call(headers, 'GET', `/routines/${r.id}`)).statusCode).toBe(404);
    const after = await pull(headers, before);
    const ids = [r.id, ...r.exercises.flatMap((e) => [e.id, ...e.sets.map((x) => x.id)])];
    expect(
      after.changes
        .filter((c) => c.deleted)
        .map((c) => c.id)
        .sort(),
    ).toEqual(ids.sort());
  });
});

describe('fitness workouts', () => {
  it('logs a nested workout and gives it back', async () => {
    const { headers } = await signedIn();
    const res = await call(headers, 'POST', '/workouts', workoutBody());
    expect(res.statusCode, res.body).toBe(201);
    const w = res.json<Workout>();
    expect(w).toMatchObject({
      title: 'Push A',
      local_date: '2026-11-02',
      duration_s: 3930,
      routine_id: null,
      notes: null,
    });
    expect(w.exercises.map((e) => [e.exercise_id, e.exercise_title, e.position, e.sets.length])).toEqual([
      [BENCH, 'Barbell Bench Press - Medium Grip', 0, 3],
      [SQUAT, 'Barbell Squat', 1, 1],
    ]);
    expect(w.exercises[0]!.sets[1]).toEqual({
      id: w.exercises[0]!.sets[1]!.id,
      position: 1,
      type: 'normal',
      weight_kg: 80,
      reps: 8,
      duration_s: null,
      distance_m: null,
      rpe: 8,
      rir: null,
      custom_metric: null,
      completed_at: null,
      target_weight_kg: null,
      target_reps: null,
      target_reason: null,
      previous: null,
    });
    expect((await call(headers, 'GET', `/workouts/${w.id}`)).json()).toEqual(w);

    // The phones get it as flat rows.
    const pulled = await pull(headers);
    expect(pulled.changes.map((c) => c.table).sort()).toEqual(
      [
        'fit_workouts',
        'fit_workout_exercises',
        'fit_workout_exercises',
        ...Array(4).fill('fit_workout_sets'),
      ].sort(),
    );
  });

  it('is idempotent by id: a re-POST replaces, never duplicates', async () => {
    const { user, headers } = await signedIn();
    const id = randomUUID();
    const first = await call(headers, 'POST', '/workouts', workoutBody({ id }));
    expect(first.statusCode).toBe(201);
    const again = await call(headers, 'POST', '/workouts', workoutBody({ id }));
    expect(again.statusCode, again.body).toBe(200);
    expect((await rowsOf('fit_workouts', user.id)).live).toEqual([id]);
    expect((await rowsOf('fit_workout_exercises', user.id)).live).toHaveLength(2);
    expect((await rowsOf('fit_workout_sets', user.id)).live).toHaveLength(4);

    // With the client's nested ids, the rows are the same ones.
    const w = first.json<Workout>();
    const withIds = {
      ...workoutBody({ id, title: 'Push A (redo)' }),
      exercises: w.exercises.map((e) => ({
        id: e.id,
        exercise_id: e.exercise_id,
        sets: e.sets.map((x) => ({ ...x, previous: undefined })),
      })),
    };
    const third = await call(headers, 'POST', '/workouts', withIds);
    expect(third.statusCode, third.body).toBe(200);
    const out = third.json<Workout>();
    expect(out.title).toBe('Push A (redo)');
    expect(out.exercises.flatMap((e) => e.sets.map((x) => x.id))).toEqual(
      w.exercises.flatMap((e) => e.sets.map((x) => x.id)),
    );
    expect((await rowsOf('fit_workout_sets', user.id)).live).toHaveLength(4);
  });

  it('PUT replaces the exercises, PATCH the details', async () => {
    const { user, headers } = await signedIn();
    const w = (await call(headers, 'POST', '/workouts', workoutBody({ notes: 'good' }))).json<Workout>();
    const bench = w.exercises[0]!;
    const put = await call(headers, 'PUT', `/workouts/${w.id}`, {
      exercises: [
        {
          exercise_id: SQUAT,
          exercise_title: 'Back squat',
          sets: [{ type: 'normal', weight_kg: 110, reps: 3 }],
        },
        {
          id: bench.id,
          exercise_id: BENCH,
          sets: [{ id: bench.sets[2]!.id, type: 'failure', weight_kg: 80, reps: 5 }],
        },
      ],
    });
    expect(put.statusCode, put.body).toBe(200);
    const out = put.json<Workout>();
    expect(out).toMatchObject({ title: 'Push A', notes: 'good' });
    expect(out.exercises.map((e) => [e.exercise_title, e.position])).toEqual([
      ['Back squat', 0],
      ['Barbell Bench Press - Medium Grip', 1],
    ]);
    expect(out.exercises[1]).toMatchObject({
      id: bench.id,
      sets: [{ id: bench.sets[2]!.id, type: 'failure', position: 0 }],
    });
    const sets = await rowsOf('fit_workout_sets', user.id);
    expect(sets.live).toHaveLength(2);
    expect(sets.deleted).toHaveLength(3);
    expect((await rowsOf('fit_workout_exercises', user.id)).deleted).toEqual([w.exercises[1]!.id]);

    const patch = await call(headers, 'PATCH', `/workouts/${w.id}`, { title: 'Push day', notes: null });
    expect(patch.json<Workout>()).toMatchObject({ title: 'Push day', notes: null, exercises: out.exercises });
    const badTimes = await call(headers, 'PATCH', `/workouts/${w.id}`, { ended_at: '2026-11-02T16:00:00Z' });
    expect([badTimes.statusCode, badTimes.json().error.code]).toEqual([422, 'invalid_change']);
    expect((await call(headers, 'PUT', `/workouts/${randomUUID()}`, { exercises: [] })).statusCode).toBe(404);
  });

  it('deleting a workout tombstones its children, and sync pull sees it', async () => {
    const { user, headers } = await signedIn();
    const w = (await call(headers, 'POST', '/workouts', workoutBody())).json<Workout>();
    const before = (await pull(headers)).next;
    expect((await call(headers, 'DELETE', `/workouts/${w.id}`)).statusCode).toBe(204);
    expect((await call(headers, 'GET', `/workouts/${w.id}`)).statusCode).toBe(404);
    expect((await call(headers, 'DELETE', `/workouts/${w.id}`)).statusCode).toBe(404);

    const after = await pull(headers, before);
    const ids = [w.id, ...w.exercises.flatMap((e) => [e.id, ...e.sets.map((x) => x.id)])];
    expect(after.changes.every((c) => c.deleted)).toBe(true);
    expect(after.changes.map((c) => c.id).sort()).toEqual(ids.sort());
    for (const t of ['fit_workouts', 'fit_workout_exercises', 'fit_workout_sets']) {
      expect((await rowsOf(t, user.id)).live, t).toEqual([]);
    }
    const feed = (await call(headers, 'GET', '/workouts')).json<WorkoutFeed>();
    expect(feed.workouts).toEqual([]);
  });

  it('shows Previous from the last completed workout with the exercise', async () => {
    const { headers } = await signedIn();
    const at = (day: number, h = 17) => `2026-11-${String(day).padStart(2, '0')}T${h}:00:00.000Z`;
    const log = async (day: number, exercises: unknown[], ended = true) =>
      (
        await call(headers, 'POST', '/workouts', {
          title: 'W',
          started_at: at(day),
          ended_at: ended ? at(day, 18) : null,
          local_date: `2026-11-${String(day).padStart(2, '0')}`,
          exercises,
        })
      ).json<Workout>();
    await log(1, [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 70, reps: 8 }] }]);
    await log(3, [
      {
        exercise_id: BENCH,
        sets: [
          { type: 'warmup', weight_kg: 20, reps: 10 },
          { type: 'normal', weight_kg: 75, reps: 8 },
          { type: 'normal', weight_kg: 75, reps: 6 },
        ],
      },
      { exercise_id: SQUAT, sets: [{ type: 'normal', weight_kg: 100, reps: 5 }] },
    ]);
    // Not finished, so never "previous".
    await log(4, [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 99, reps: 1 }] }], false);
    const now = await log(5, [
      {
        exercise_id: BENCH,
        sets: [
          { type: 'normal', weight_kg: 77.5, reps: 8 },
          { type: 'warmup', weight_kg: 20, reps: 10 },
          { type: 'normal', weight_kg: 77.5, reps: 8 },
          { type: 'normal', weight_kg: 77.5, reps: 8 },
        ],
      },
      { exercise_id: 'Dumbbell_Bicep_Curl', sets: [{ type: 'normal', weight_kg: 12, reps: 12 }] },
      { exercise_id: SQUAT, sets: [{ type: 'normal', weight_kg: 102.5, reps: 5 }] },
    ]);
    const p = (weight_kg: number, reps: number) => ({ weight_kg, reps, duration_s: null, distance_m: null });
    expect(now.exercises.map((e) => e.sets.map((x) => x.previous))).toEqual([
      [p(75, 8), p(20, 10), p(75, 6), null],
      [null],
      [p(100, 5)],
    ]);
    // An older workout's Previous is the one before it, not the latest.
    const feed = (await call(headers, 'GET', '/workouts?from=2026-11-03&to=2026-11-03')).json<WorkoutFeed>();
    const third = (await call(headers, 'GET', `/workouts/${feed.workouts[0]!.id}`)).json<Workout>();
    expect(third.exercises[0]!.sets.map((x) => x.previous)).toEqual([null, p(70, 8), null]);
  });

  it('pages the feed newest first with a cursor', async () => {
    const { headers } = await signedIn();
    const ids: string[] = [];
    // Two on one day: the later start comes first.
    for (const [date, start] of [
      ['2026-10-01', '2026-10-01T08:00:00Z'],
      ['2026-10-02', '2026-10-02T07:00:00Z'],
      ['2026-10-02', '2026-10-02T19:00:00+02:00'],
      ['2026-10-04', '2026-10-04T06:00:00Z'],
      ['2026-10-05', '2026-10-05T06:00:00Z'],
    ]) {
      const w = await call(headers, 'POST', '/workouts', {
        title: date,
        started_at: start,
        local_date: date,
        exercises: [
          { exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 60, reps: 5 }, { type: 'normal' }] },
        ],
      });
      expect(w.statusCode, w.body).toBe(201);
      ids.push(w.json<Workout>().id);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/workouts?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const page: WorkoutFeed = (await call(headers, 'GET', url)).json<WorkoutFeed>();
      expect(page.workouts.length).toBeLessThanOrEqual(2);
      seen.push(...page.workouts.map((w) => w.id));
      cursor = page.next_cursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual([ids[4], ids[3], ids[2], ids[1], ids[0]]);

    const first = (await call(headers, 'GET', '/workouts?limit=1')).json<WorkoutFeed>().workouts[0]!;
    expect(first).toEqual({
      id: ids[4],
      routine_id: null,
      title: '2026-10-05',
      started_at: '2026-10-05T06:00:00Z',
      ended_at: null,
      local_date: '2026-10-05',
      duration_s: null,
      exercise_count: 1,
      set_count: 2,
      // 60 × 5 each time: the same weight is no record.
      volume_kg: 300,
      pr_count: 0,
    });
    const range = (await call(headers, 'GET', '/workouts?from=2026-10-02&to=2026-10-04')).json<WorkoutFeed>();
    expect(range.workouts.map((w) => w.id)).toEqual([ids[3], ids[2], ids[1]]);
    expect(range.next_cursor).toBeNull();

    expect((await call(headers, 'GET', '/workouts?cursor=garbage')).json().error.code).toBe('invalid_cursor');
    expect((await call(headers, 'GET', '/workouts?from=2026-10-05&to=2026-10-01')).statusCode).toBe(400);
    expect((await call(headers, 'GET', '/workouts?limit=500')).statusCode).toBe(400);
  });

  it('validates the body and refuses other accounts’ workouts', async () => {
    const { headers } = await signedIn();
    const bad = [
      workoutBody({ local_date: '2026-13-01' }),
      workoutBody({ ended_at: '2026-11-02T16:00:00Z' }),
      workoutBody({ exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', rpe: 6.25 }] }] }),
      workoutBody({ exercises: [{ exercise_id: BENCH, sets: [{ type: 'superset' }] }] }),
      workoutBody({ exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', reps: -1 }] }] }),
      { title: 'No start', local_date: '2026-11-02' },
    ];
    for (const body of bad) {
      const res = await call(headers, 'POST', '/workouts', body);
      expect([res.statusCode, res.json().error.code], JSON.stringify(body)).toEqual([
        400,
        'validation_error',
      ]);
    }
    const noEx = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({ exercises: [{ exercise_id: 'Nope' }] }),
    );
    expect([noEx.statusCode, noEx.json().error.code]).toEqual([422, 'exercise_not_found']);

    const w = (await call(headers, 'POST', '/workouts', workoutBody())).json<Workout>();
    const other = await signedIn();
    for (const [method, payload] of [
      ['GET', undefined],
      ['PATCH', { title: 'Mine' }],
      ['PUT', { exercises: [] }],
      ['DELETE', undefined],
    ] as const) {
      const res = await call(other.headers, method, `/workouts/${w.id}`, payload);
      expect([res.statusCode, res.json().error.code], method).toEqual([404, 'workout_not_found']);
    }
    // The same id in another account is that account's own workout.
    const theirs = await call(other.headers, 'POST', '/workouts', workoutBody({ id: w.id, title: 'Theirs' }));
    expect(theirs.statusCode).toBe(201);
    expect((await call(headers, 'GET', `/workouts/${w.id}`)).json<Workout>().title).toBe('Push A');
    expect(
      (await call(other.headers, 'GET', '/workouts')).json<WorkoutFeed>().workouts.map((x) => x.title),
    ).toEqual(['Theirs']);

    // A set id from another workout can't be taken over.
    const steal = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({
        exercises: [{ exercise_id: BENCH, sets: [{ id: w.exercises[0]!.sets[0]!.id, type: 'normal' }] }],
      }),
    );
    expect([steal.statusCode, steal.json().error.code]).toEqual([409, 'id_conflict']);
  });
});

describe('fitness body measurements', () => {
  it('keeps one per date over REST', async () => {
    const { user, headers } = await signedIn();
    const put = await call(headers, 'PUT', '/body-measurements/2026-11-01', { waist_cm: 82, bf_percent: 18 });
    expect(put.statusCode, put.body).toBe(201);
    const m = put.json<BodyMeasurement>();
    expect(m).toMatchObject({ date: '2026-11-01', waist_cm: 82, bf_percent: 18, chest_cm: null });

    const again = await call(headers, 'PUT', '/body-measurements/2026-11-01', {
      waist_cm: 81.5,
      id: randomUUID(),
    });
    expect(again.statusCode).toBe(200);
    // Same row; values left out are cleared.
    expect(again.json<BodyMeasurement>()).toMatchObject({ id: m.id, waist_cm: 81.5, bf_percent: null });

    const patch = await call(headers, 'PATCH', '/body-measurements/2026-11-01', { neck_cm: 38 });
    expect(patch.json<BodyMeasurement>()).toMatchObject({ id: m.id, waist_cm: 81.5, neck_cm: 38 });
    await call(headers, 'PUT', '/body-measurements/2026-11-05', { hips_cm: 96 });
    await call(headers, 'PUT', '/body-measurements/2026-11-09', { hips_cm: 95 });
    const list = (await call(headers, 'GET', '/body-measurements?from=2026-11-02')).json<{
      measurements: BodyMeasurement[];
    }>();
    expect(list.measurements.map((x) => x.date)).toEqual(['2026-11-05', '2026-11-09']);
    expect((await rowsOf('fit_body_measurements', user.id)).live).toHaveLength(3);

    expect((await call(headers, 'DELETE', '/body-measurements/2026-11-05')).statusCode).toBe(204);
    expect((await call(headers, 'GET', '/body-measurements/2026-11-05')).statusCode).toBe(404);
    expect((await call(headers, 'DELETE', '/body-measurements/2026-11-05')).statusCode).toBe(404);
    expect((await call(headers, 'PUT', '/body-measurements/2026-11-06', {})).statusCode).toBe(400);
    expect((await call(headers, 'GET', '/body-measurements/yesterday')).statusCode).toBe(400);

    const other = await signedIn();
    expect((await call(other.headers, 'GET', '/body-measurements/2026-11-01')).statusCode).toBe(404);
    expect((await call(other.headers, 'GET', '/body-measurements')).json().measurements).toEqual([]);
  });

  it('shows the latest of a date that sync gave two, and folds them on the next write', async () => {
    const { user, headers } = await signedIn();
    const a = fitSampleRow('fit_body_measurements', { date: '2026-11-01', waist_cm: 80 });
    const b = fitSampleRow('fit_body_measurements', { date: '2026-11-01', waist_cm: 79 });
    for (const [row, ago] of [
      [a, 60_000],
      [b, 0],
    ] as const) {
      const now = new Date().toISOString();
      const changed = new Date(Date.now() - ago).toISOString();
      const res = await app.inject({
        method: 'POST',
        url: '/fitness/v1/sync/push',
        headers,
        payload: {
          schema_version: FITNESS_SYNC_SCHEMA.max,
          client_now: now,
          changes: [
            {
              change_id: randomUUID(),
              table: 'fit_body_measurements',
              id: row.id,
              op: 'insert',
              changed_at: changed,
              row,
            },
          ],
        },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    expect((await call(headers, 'GET', '/body-measurements/2026-11-01')).json<BodyMeasurement>()).toEqual(b);
    expect((await call(headers, 'GET', '/body-measurements')).json().measurements).toEqual([b]);

    const patch = await call(headers, 'PATCH', '/body-measurements/2026-11-01', { waist_cm: 78 });
    expect(patch.json<BodyMeasurement>()).toMatchObject({ id: b.id, waist_cm: 78 });
    expect(await rowsOf('fit_body_measurements', user.id)).toEqual({ live: [b.id], deleted: [a.id] });

    // An id already used on another date isn't moved.
    const taken = await call(headers, 'PUT', '/body-measurements/2026-11-02', { id: b.id, waist_cm: 1 });
    expect([taken.statusCode, taken.json().error.code]).toEqual([409, 'id_conflict']);
  });
});

/** Pushes changes as a phone would. */
async function push(headers: Headers, changes: Record<string, unknown>[]) {
  const now = new Date().toISOString();
  const res = await app.inject({
    method: 'POST',
    url: '/fitness/v1/sync/push',
    headers,
    payload: {
      schema_version: FITNESS_SYNC_SCHEMA.max,
      client_now: now,
      changes: changes.map((c) => ({ change_id: randomUUID(), changed_at: now, ...c })),
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ results: { result: string }[] }>();
}

describe('fitness writes under the sync lock', () => {
  it('overlapping POSTs of one workout without nested ids leave one set of children', async () => {
    const { user, headers } = await signedIn();
    const id = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call(headers, 'POST', '/workouts', workoutBody({ id }))),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect((await rowsOf('fit_workouts', user.id)).live).toEqual([id]);
    expect((await rowsOf('fit_workout_exercises', user.id)).live).toHaveLength(2);
    expect((await rowsOf('fit_workout_sets', user.id)).live).toHaveLength(4);
    const w = (await call(headers, 'GET', `/workouts/${id}`)).json<Workout>();
    expect(w.exercises.map((e) => e.sets.length)).toEqual([3, 1]);
  });

  it('overlapping PUTs of a routine leave exactly one of the lists', async () => {
    const { user, headers } = await signedIn();
    const r = (
      await call(headers, 'POST', '/routines', { title: 'R', exercises: [{ exercise_id: BENCH }] })
    ).json<Routine>();
    const lists = [
      [BENCH, SQUAT],
      [SQUAT],
      ['Dumbbell_Bicep_Curl', BENCH, SQUAT],
      [SQUAT, 'Dumbbell_Bicep_Curl'],
    ];
    const results = await Promise.all(
      lists.map((ids) =>
        call(headers, 'PUT', `/routines/${r.id}`, {
          title: 'R',
          exercises: ids.map((exercise_id) => ({ exercise_id, sets: [{ type: 'normal' }] })),
        }),
      ),
    );
    expect(results.map((x) => x.statusCode)).toEqual([200, 200, 200, 200]);
    const after = (await call(headers, 'GET', `/routines/${r.id}`)).json<Routine>();
    expect(lists).toContainEqual(after.exercises.map((e) => e.exercise_id));
    expect((await rowsOf('fit_routine_exercises', user.id)).live.sort()).toEqual(
      after.exercises.map((e) => e.id).sort(),
    );
    expect((await rowsOf('fit_routine_sets', user.id)).live).toHaveLength(after.exercises.length);
  });

  it('re-POSTing a deleted workout replaces children it left behind', async () => {
    const { user, headers } = await signedIn();
    const w = (await call(headers, 'POST', '/workouts', workoutBody())).json<Workout>();
    // A phone deleted only the workout row; its children are still live.
    await push(headers, [{ table: 'fit_workouts', id: w.id, op: 'delete' }]);
    expect((await rowsOf('fit_workout_exercises', user.id)).live).toHaveLength(2);

    const again = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({ id: w.id, exercises: [{ exercise_id: SQUAT, sets: [{ type: 'normal', reps: 3 }] }] }),
    );
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json<Workout>().exercises.map((e) => e.exercise_id)).toEqual([SQUAT]);
    expect((await rowsOf('fit_workout_exercises', user.id)).live).toHaveLength(1);
    expect((await rowsOf('fit_workout_sets', user.id)).live).toHaveLength(1);
  });

  it('a write that would be lost as stale is 409 and changes nothing', async () => {
    const { user, headers } = await signedIn();
    const w = (await call(headers, 'POST', '/workouts', workoutBody())).json<Workout>();
    // A row stamped later than the server's clock (as after a clock step back).
    await owner.query(
      `update app.fit_workout_sets set changed_at = now() + interval '1 hour' where user_id = $1 and id = $2`,
      [user.id, w.exercises[0]!.sets[0]!.id],
    );
    const res = await call(headers, 'PUT', `/workouts/${w.id}`, {
      exercises: [{ exercise_id: SQUAT, sets: [{ type: 'normal' }] }],
    });
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'write_conflict']);
    expect((await call(headers, 'GET', `/workouts/${w.id}`)).json<Workout>().exercises).toEqual(w.exercises);
  });
});

describe('fitness review rules', () => {
  it('serves an override’s catalog fields from the catalog and keeps only its own aliases', async () => {
    const { user, headers } = await signedIn();
    const catalog = (await call(headers, 'GET', `/exercises/${BENCH}`)).json<FitExercise>();
    expect(catalog.aliases.length).toBeGreaterThan(0);

    // The served list sent back with one more: only the account's own is stored.
    const patch = await call(headers, 'PATCH', `/exercises/${BENCH}`, {
      ...catalog,
      aliases: [...catalog.aliases, 'Flat bench'],
      pinned_note: 'Grip on the rings',
    });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json<FitExercise>().aliases).toEqual([...catalog.aliases, 'Flat bench']);
    const { rows } = await owner.query<{ aliases: string[]; title: string }>(
      `select aliases, title from app.fit_exercises where user_id = $1 and id = $2`,
      [user.id, BENCH],
    );
    expect(rows[0]!.aliases).toEqual(['Flat bench']);

    // A stale copy in the row (the catalog changed since) isn't served.
    await owner.query(
      `update app.fit_exercises set title = 'Old name', equipment = 'cable' where user_id = $1 and id = $2`,
      [user.id, BENCH],
    );
    expect((await call(headers, 'GET', `/exercises/${BENCH}`)).json<FitExercise>()).toMatchObject({
      title: catalog.title,
      equipment: catalog.equipment,
      pinned_note: 'Grip on the rings',
    });
    const renamed = await call(headers, 'PATCH', `/exercises/${BENCH}`, { title: 'My bench' });
    expect([renamed.statusCode, renamed.json().error.code]).toEqual([422, 'invalid_change']);
    const muscles = await call(headers, 'PATCH', `/exercises/${BENCH}`, { primary_muscle: 'lats' });
    expect(muscles.statusCode).toBe(422);

    const many = Array.from({ length: 51 }, (_, i) => `name ${i}`);
    const tooMany = await call(headers, 'PATCH', `/exercises/${BENCH}`, { aliases: many });
    expect([tooMany.statusCode, tooMany.json().error.code]).toEqual([422, 'too_many_aliases']);
    const fifty = await call(headers, 'PATCH', `/exercises/${BENCH}`, {
      aliases: [...catalog.aliases, ...many.slice(0, 50)],
    });
    expect(fifty.statusCode, fifty.body).toBe(200);
  });

  it('a search of only punctuation finds nothing', async () => {
    const { headers } = await signedIn();
    const res = await call(headers, 'GET', '/exercises?q=--');
    expect(res.statusCode).toBe(200);
    expect(res.json<{ exercises: FitExercise[] }>().exercises).toEqual([]);
  });

  it('refuses a cursor with an impossible date', async () => {
    const { headers } = await signedIn();
    const forged = Buffer.from(JSON.stringify(['2026-02-30', '2026-02-01T00:00:00Z', 'x'])).toString(
      'base64url',
    );
    const res = await call(headers, 'GET', `/workouts?cursor=${forged}`);
    expect([res.statusCode, res.json().error.code]).toEqual([400, 'invalid_cursor']);
    const badTime = Buffer.from(JSON.stringify(['2026-02-01', 'Feb 1 2026', 'x'])).toString('base64url');
    expect((await call(headers, 'GET', `/workouts?cursor=${badTime}`)).statusCode).toBe(400);
  });

  it('a PATCH that clears every measurement value is 422', async () => {
    const { headers } = await signedIn();
    await call(headers, 'PUT', '/body-measurements/2026-11-01', { waist_cm: 82, neck_cm: 38 });
    const res = await call(headers, 'PATCH', '/body-measurements/2026-11-01', {
      waist_cm: null,
      neck_cm: null,
    });
    expect([res.statusCode, res.json().error.code]).toEqual([422, 'no_values']);
    expect((await call(headers, 'GET', '/body-measurements/2026-11-01')).json().waist_cm).toBe(82);
    const one = await call(headers, 'PATCH', '/body-measurements/2026-11-01', { waist_cm: null });
    expect(one.json()).toMatchObject({ waist_cm: null, neck_cm: 38 });
  });

  it('checks routine_id and substituted_for when REST sets them', async () => {
    const { headers } = await signedIn();
    const noRoutine = await call(headers, 'POST', '/workouts', workoutBody({ routine_id: randomUUID() }));
    expect([noRoutine.statusCode, noRoutine.json().error.code]).toEqual([422, 'routine_not_found']);
    const sub = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({ exercises: [{ exercise_id: BENCH, substituted_for: 'Nope' }] }),
    );
    expect([sub.statusCode, sub.json().error.code]).toEqual([422, 'exercise_not_found']);
    const subOk = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({ exercises: [{ exercise_id: BENCH, substituted_for: SQUAT }] }),
    );
    expect(subOk.statusCode, subOk.body).toBe(201);
    const subPut = await call(headers, 'PUT', `/workouts/${subOk.json<Workout>().id}`, {
      exercises: [{ exercise_id: BENCH, substituted_for: 'Nope' }],
    });
    expect(subPut.statusCode).toBe(422);

    const r = (await call(headers, 'POST', '/routines', { title: 'R' })).json<Routine>();
    const w = await call(headers, 'POST', '/workouts', workoutBody({ routine_id: r.id }));
    expect(w.statusCode, w.body).toBe(201);
    const id = w.json<Workout>().id;
    const badPatch = await call(headers, 'PATCH', `/workouts/${id}`, { routine_id: randomUUID() });
    expect([badPatch.statusCode, badPatch.json().error.code]).toEqual([422, 'routine_not_found']);

    // Once the routine is deleted the workout keeps pointing at it, and can still be edited.
    expect((await call(headers, 'DELETE', `/routines/${r.id}`)).statusCode).toBe(204);
    const edit = await call(headers, 'PATCH', `/workouts/${id}`, { title: 'Renamed', routine_id: r.id });
    expect(edit.statusCode, edit.body).toBe(200);
    const retry = await call(headers, 'POST', '/workouts', workoutBody({ id, routine_id: r.id }));
    expect(retry.statusCode, retry.body).toBe(200);
    expect((await call(headers, 'PATCH', `/workouts/${id}`, { routine_id: null })).statusCode).toBe(200);
  });

  it('bounds the nested rows of one request', async () => {
    const { headers } = await signedIn();
    const ex = (sets: number) => ({
      exercise_id: BENCH,
      sets: Array.from({ length: sets }, () => ({ type: 'normal' })),
    });
    const ok = await call(
      headers,
      'POST',
      '/workouts',
      workoutBody({ exercises: Array.from({ length: 30 }, () => ex(20)) }),
    );
    expect(ok.statusCode, ok.body).toBe(201);
    for (const exercises of [Array.from({ length: 31 }, () => ex(1)), [ex(21)]]) {
      expect((await call(headers, 'POST', '/workouts', workoutBody({ exercises }))).statusCode).toBe(400);
      expect((await call(headers, 'POST', '/routines', { title: 'R', exercises })).statusCode).toBe(400);
    }
  });
});
