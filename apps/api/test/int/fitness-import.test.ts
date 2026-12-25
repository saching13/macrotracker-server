import { readFileSync } from 'node:fs';
import type { FitExercise, FitnessExport, ImportJob, Workout, WorkoutFeed } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseCsv } from '../../src/services/fitness-import/common.js';
import type { HevyDump } from '../../src/services/fitness-import/hevy.js';
import { bearer, createUser, owner, session, testConfig, type TestUser } from './helpers.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../../fixtures/fitness/import/${name}`, import.meta.url), 'utf8');
const DUMP = JSON.parse(fixture('hevy-api.json')) as HevyDump;
const KEY = 'hevy-test-key-0f3a9c1d-do-not-log';

/** A fake api.hevyapp.com serving the fixture 10 items a page; answers 429 once to exercise the backoff. */
const hevyCalls: { path: string; pageSize: number; key: string | null }[] = [];
let throttleOnce = true;
/** While set, requests wait for it (to hold a fetch open). */
let hevyGate: Promise<void> | null = null;
const hevyFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const key = new Headers(init?.headers).get('api-key');
  if (hevyGate) await hevyGate;
  const pageSize = Number(url.searchParams.get('pageSize'));
  hevyCalls.push({ path: url.pathname, pageSize, key });
  if (key !== KEY) return Response.json({ error: 'Invalid api key' }, { status: 401 });
  if (throttleOnce && url.pathname === '/v1/workouts') {
    throttleOnce = false;
    return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
  }
  const resource = url.pathname.replace('/v1/', '') as keyof HevyDump;
  const items = DUMP[resource];
  if (!items || pageSize > 10) return Response.json({ error: 'bad request' }, { status: 400 });
  const page = Number(url.searchParams.get('page'));
  return Response.json({
    page,
    page_count: Math.max(1, Math.ceil(items.length / pageSize)),
    [resource]: items.slice((page - 1) * pageSize, page * pageSize),
  });
};

const logLines: string[] = [];
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp({
    config: testConfig({ LOG_LEVEL: 'trace', DEFAULT_TIMEZONE: 'America/New_York' }),
    logStream: { write: (line: string) => void logLines.push(line) },
    hevy: { baseUrl: 'http://hevy.test', fetch: hevyFetch, sleep: async () => {}, pauseMs: 0 },
  });
});
afterAll(() => app.close());

type Headers = Record<string, string>;

async function signedIn(user?: TestUser) {
  const u = user ?? (await createUser());
  return { user: u, headers: bearer((await session(app, u)).access_token) as Headers };
}

function call(headers: Headers, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  return app.inject({ method, url: `/fitness/v1${url}`, headers, ...(payload ? { payload } : {}) });
}

/** Polls the job until it stops fetching or committing. */
async function settle(headers: Headers, id: string): Promise<ImportJob> {
  for (let i = 0; i < 400; i++) {
    const res = await call(headers, 'GET', `/import/${id}`);
    expect(res.statusCode, res.body).toBe(200);
    const job = res.json<ImportJob>();
    if (job.status !== 'fetching' && job.status !== 'committing') return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('import never settled');
}

async function commit(headers: Headers, id: string, mappings?: object[]): Promise<ImportJob> {
  const res = await call(headers, 'POST', `/import/${id}/commit`, mappings ? { mappings } : {});
  expect(res.statusCode, res.body).toBe(202);
  const job = await settle(headers, id);
  expect(job.status, JSON.stringify(job.error)).toBe('committed');
  return job;
}

async function stageCsv(headers: Headers, path: string, payload: object): Promise<ImportJob> {
  const res = await call(headers, 'POST', `/import/${path}`, payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<ImportJob>();
}

/** Live rows per fitness table (and macro weights) for a user, straight from the database. */
async function counts(userId: string) {
  const out: Record<string, number> = {};
  for (const t of [
    'fit_exercises',
    'fit_routine_folders',
    'fit_routines',
    'fit_routine_exercises',
    'fit_routine_sets',
    'fit_workouts',
    'fit_workout_exercises',
    'fit_workout_sets',
    'fit_body_measurements',
    'weight_entries',
  ]) {
    const { rows } = await owner.query<{ n: string }>(
      `select count(*) as n from app.${t} where user_id = $1 and deleted_at is null`,
      [userId],
    );
    out[t] = Number(rows[0]!.n);
  }
  return out;
}

const keyOf = (job: ImportJob, title: string) => job.preview!.exercises.find((x) => x.title === title)!.key;

async function exportJson(headers: Headers) {
  const res = await call(headers, 'GET', '/export');
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FitnessExport>();
}

describe('Hevy import (API)', () => {
  it('reads every page, stages a preview, maps, commits, and re-imports without duplicates', async () => {
    const { user, headers } = await signedIn();
    // A weigh-in of the account's own: the import keeps it.
    const own = await app.inject({
      method: 'POST',
      url: '/macro/v1/weights',
      headers,
      payload: { date: '2026-01-12', weight_kg: 80 },
    });
    expect(own.statusCode, own.body).toBe(201);

    hevyCalls.length = 0;
    const start = await call(headers, 'POST', '/import/hevy', { api_key: KEY });
    expect(start.statusCode, start.body).toBe(202);
    expect(start.json<ImportJob>().status).toBe('fetching');
    const job = await settle(headers, start.json<ImportJob>().id);
    expect(job.status, JSON.stringify(job.error)).toBe('ready');

    // Pages of 10, the key on every request, and the 429 retried.
    expect(hevyCalls.every((c) => c.pageSize === 10 && c.key === KEY)).toBe(true);
    const pages = (path: string) => hevyCalls.filter((c) => c.path === path).length;
    expect(pages('/v1/exercise_templates')).toBe(2);
    expect(pages('/v1/workouts')).toBe(3);
    expect(pages('/v1/body_measurements')).toBe(1);

    expect(job.preview!.counts).toEqual({
      exercises: 10,
      routine_folders: 1,
      routines: 2,
      workouts: 12,
      sets: 108,
      body_measurements: 2,
      weights: 3,
    });
    expect(job.preview!.unmatched).toBe(2);
    expect(
      job
        .preview!.exercises.filter((x) => !x.exercise_id)
        .map((x) => x.title)
        .sort(),
    ).toEqual(['Cable Crunch Kneeling Thing', 'Landmine Twist']);
    expect(job.preview!.exercises.find((x) => x.title === 'Pull Up')).toMatchObject({
      exercise_id: 'Pullups',
      matched_by: 'title',
    });

    // Nothing written before the commit.
    expect((await counts(user.id)).fit_workouts).toBe(0);

    const twist = keyOf(job, 'Landmine Twist');
    const mapped = await call(headers, 'POST', `/import/${job.id}/mappings`, {
      mappings: [{ key: twist, exercise_id: 'Russian_Twist' }],
    });
    expect(mapped.statusCode, mapped.body).toBe(200);
    expect(mapped.json<ImportJob>().preview!.unmatched).toBe(1);
    const bad = await call(headers, 'POST', `/import/${job.id}/mappings`, {
      mappings: [{ key: twist, exercise_id: 'No_Such_Exercise' }],
    });
    expect(bad.statusCode).toBe(422);
    expect(
      (
        await call(headers, 'POST', `/import/${job.id}/mappings`, {
          mappings: [{ key: 'nope', exercise_id: null }],
        })
      ).statusCode,
    ).toBe(422);

    const done = await commit(headers, job.id);
    expect(done.result).toEqual({
      written: {
        exercises: 1,
        routine_folders: 1,
        routines: 2,
        workouts: 12,
        sets: 108,
        body_measurements: 2,
        weights: 2,
      },
      kept: { body_measurements: 0, weights: 1 },
      archived_exercises: 0,
      warnings: [],
      more_warnings: 0,
    });
    const after = await counts(user.id);
    expect(after).toMatchObject({
      fit_routine_folders: 1,
      fit_routines: 2,
      fit_routine_exercises: 4,
      fit_routine_sets: 9,
      fit_workouts: 12,
      fit_workout_exercises: 60,
      fit_workout_sets: 108,
      fit_body_measurements: 2,
      weight_entries: 3,
    });

    // The data reads back through REST like any other.
    const feed = (await call(headers, 'GET', '/workouts?limit=100')).json<WorkoutFeed>();
    expect(feed.workouts).toHaveLength(12);
    expect(feed.workouts[0]).toMatchObject({ local_date: '2026-01-31', title: 'Legs' });
    const first = feed.workouts.find((w) => w.local_date === '2026-01-05')!;
    const w = (await call(headers, 'GET', `/workouts/${first.id}`)).json<Workout>();
    expect(w.notes).toBe('Good one');
    expect(w.exercises.map((e) => e.exercise_id)).toEqual([
      'Barbell_Bench_Press_-_Medium_Grip',
      'Standing_Military_Press',
      'Dumbbell_Bicep_Curl',
      'Russian_Twist',
    ]);
    expect(w.exercises[0]!.sets.map((x) => [x.type, x.weight_kg, x.reps, x.rpe])).toEqual([
      ['warmup', 40, 10, null],
      ['normal', 80, 8, 8],
      ['normal', 80, 7, 8.5],
      ['dropset', 60, 10, null],
    ]);
    expect(w.exercises[2]!.superset_group).toBe(0);
    const custom = (await call(headers, 'GET', '/exercises?custom=true')).json<{
      exercises: FitExercise[];
    }>();
    expect(custom.exercises.map((x) => [x.title, x.source, x.type, x.equipment])).toEqual([
      ['Cable Crunch Kneeling Thing', 'hevy', 'weight_reps', 'machine'],
    ]);
    // The mapping is now an alias of the catalog exercise.
    const russian = (await call(headers, 'GET', '/exercises/Russian_Twist')).json<FitExercise>();
    expect(russian.aliases).toContain('Landmine Twist');
    const { rows: weights } = await owner.query<{ local_date: string; weight_kg: number }>(
      "select to_char(local_date, 'YYYY-MM-DD') as local_date, weight_kg from app.weight_entries where user_id = $1 order by local_date",
      [user.id],
    );
    expect(weights).toEqual([
      { local_date: '2026-01-05', weight_kg: 82.5 },
      { local_date: '2026-01-12', weight_kg: 80 },
      { local_date: '2026-01-19', weight_kg: 81.8 },
    ]);
    const before = await exportJson(headers);

    // A second import matches by itself (the alias, and the custom exercise by id) and changes nothing.
    const again = await settle(
      headers,
      (await call(headers, 'POST', '/import/hevy', { api_key: KEY })).json<ImportJob>().id,
    );
    expect(again.preview!.unmatched).toBe(0);
    expect(again.preview!.exercises.find((x) => x.title === 'Landmine Twist')).toMatchObject({
      exercise_id: 'Russian_Twist',
      matched_by: 'title',
    });
    expect(again.preview!.exercises.find((x) => x.title === 'Cable Crunch Kneeling Thing')!.matched_by).toBe(
      'id',
    );
    const second = await commit(headers, again.id);
    expect(second.result!.written.exercises).toBe(0);
    expect(await counts(user.id)).toEqual(after);
    const reexported = await exportJson(headers);
    expect(reexported.tables).toEqual(before.tables);

    // Committing the same job again (as after a failure part way) is just as harmless.
    await commit(headers, again.id);
    expect(await counts(user.id)).toEqual(after);
  });

  it('refuses a bad key, and never stores or logs the key', async () => {
    const { user, headers } = await signedIn();
    const res = await call(headers, 'POST', '/import/hevy', { api_key: 'wrong-key-1234567890' });
    expect(res.statusCode).toBe(202);
    const job = await settle(headers, res.json<ImportJob>().id);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('hevy_key_rejected');
    const refused = await call(headers, 'POST', `/import/${job.id}/commit`, {});
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('import_failed');

    const ok = await settle(
      headers,
      (await call(headers, 'POST', '/import/hevy', { api_key: KEY })).json<ImportJob>().id,
    );
    await commit(headers, ok.id);

    const { rows: jobs } = await owner.query<{ row: string }>(
      'select row_to_json(j)::text as row from app.fit_import_jobs j where user_id = $1',
      [user.id],
    );
    expect(jobs.length).toBeGreaterThan(0);
    const { rows: audits } = await owner.query<{ row: string }>(
      'select row_to_json(a)::text as row from app.audit_events a where user_id = $1',
      [user.id],
    );
    for (const text of [...jobs.map((r) => r.row), ...audits.map((r) => r.row), ...logLines]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain('wrong-key-1234567890');
    }
    expect(logLines.length).toBeGreaterThan(0);
  });

  it('audits staging and commits', async () => {
    const { user, headers } = await signedIn();
    const job = await stageCsv(headers, 'fitnotes', { csv: fixture('fitnotes.csv'), timezone: 'UTC' });
    await commit(headers, job.id);
    const audited = async () => {
      const { rows } = await owner.query<{ event: string; details: { job: string; source: string } }>(
        "select event, details from app.audit_events where user_id = $1 and event like 'fitness.import%' order by id",
        [user.id],
      );
      return rows.map((r) => [r.event, r.details.job, r.details.source]);
    };
    // The commit is audited just after the job says it's committed.
    await expect.poll(audited, { timeout: 5000 }).toEqual([
      ['fitness.import.stage', job.id, 'fitnotes'],
      ['fitness.import.commit', job.id, 'fitnotes'],
    ]);
  });

  it('keeps jobs to their account, behind a password session', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const job = await stageCsv(a.headers, 'hevy-csv', { csv: fixture('hevy.csv') });
    expect((await call(b.headers, 'GET', `/import/${job.id}`)).statusCode).toBe(404);
    expect((await call(b.headers, 'POST', `/import/${job.id}/commit`, {})).statusCode).toBe(404);
    expect((await call(a.headers, 'GET', '/import/00000000-0000-4000-8000-000000000000')).statusCode).toBe(
      404,
    );
    const pat = await app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers: a.headers,
      payload: { name: 'agent', scopes: ['mcp:read'] },
    });
    const token = bearer(pat.json().token);
    expect((await app.inject({ url: `/fitness/v1/import/${job.id}`, headers: token })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/fitness/v1/import/hevy',
          headers: token,
          payload: { api_key: KEY },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('expires jobs', async () => {
    const { user, headers } = await signedIn();
    const job = await stageCsv(headers, 'fitnotes', { csv: fixture('fitnotes.csv') });
    await owner.query(
      "update app.fit_import_jobs set expires_at = now() - interval '1 second' where id = $1",
      [job.id],
    );
    expect((await call(headers, 'GET', `/import/${job.id}`)).statusCode).toBe(404);
    await stageCsv(headers, 'fitnotes', { csv: fixture('fitnotes.csv') });
    const { rows } = await owner.query('select id from app.fit_import_jobs where user_id = $1', [user.id]);
    expect(rows).toHaveLength(1);
  });
});

describe('CSV imports', () => {
  it('imports Strong in pounds, and round-trips through the CSV export with no duplicates', async () => {
    const { user, headers } = await signedIn();
    const job = await stageCsv(headers, 'strong', {
      csv: fixture('strong.csv'),
      weight_unit: 'lb',
      timezone: 'Europe/Berlin',
    });
    expect(job.status).toBe('ready');
    expect(job.preview!.counts).toMatchObject({ workouts: 2, sets: 9, exercises: 6 });
    expect(job.preview!.exercises.filter((x) => !x.exercise_id).map((x) => x.title)).toEqual([
      'Hanging Knee Raise Twisty',
    ]);
    await commit(headers, job.id);
    const first = await counts(user.id);
    expect(first).toMatchObject({
      fit_workouts: 2,
      fit_workout_exercises: 6,
      fit_workout_sets: 9,
      fit_exercises: 1,
    });
    const feed = (await call(headers, 'GET', '/workouts')).json<WorkoutFeed>();
    expect(feed.workouts.map((w) => [w.title, w.started_at, w.duration_s])).toEqual([
      ['Cardio', '2026-01-08T17:15:00.000Z', 2700],
      ['Upper A', '2026-01-06T06:30:00.000Z', 3900],
    ]);
    const before = await exportJson(headers);

    const csv = await call(headers, 'GET', '/export?format=csv');
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['cache-control']).toBe('no-store');
    const [header, ...rows] = parseCsv(csv.body);
    expect(header!.slice(0, 14)).toEqual([
      'title',
      'start_time',
      'end_time',
      'description',
      'exercise_title',
      'superset_id',
      'exercise_notes',
      'set_index',
      'set_type',
      'weight_kg',
      'reps',
      'distance_km',
      'duration_seconds',
      'rpe',
    ]);
    expect(rows).toHaveLength(9);

    const back = await stageCsv(headers, 'hevy-csv', { csv: csv.body });
    expect(back.preview!.unmatched).toBe(0);
    expect(back.preview!.exercises.every((x) => x.matched_by === 'id')).toBe(true);
    await commit(headers, back.id);
    expect(await counts(user.id)).toEqual(first);
    expect((await exportJson(headers)).tables).toEqual(before.tables);
  });

  it('imports a Hevy CSV export and a FitNotes one', async () => {
    const { user, headers } = await signedIn();
    const hevy = await stageCsv(headers, 'hevy-csv', { csv: fixture('hevy.csv'), timezone: 'UTC' });
    expect(hevy.preview!.warnings).toHaveLength(1);
    expect(hevy.preview!.counts).toMatchObject({ workouts: 2, sets: 12 });
    await commit(headers, hevy.id);
    const fitnotes = await stageCsv(headers, 'fitnotes', { csv: fixture('fitnotes.csv'), timezone: 'UTC' });
    expect(fitnotes.preview!.exercises.find((x) => x.title === 'Flat Barbell Bench Press')).toMatchObject({
      exercise_id: 'Barbell_Bench_Press_-_Medium_Grip',
      matched_by: 'loose',
    });
    await commit(headers, fitnotes.id);
    expect(await counts(user.id)).toMatchObject({ fit_workouts: 4, fit_workout_sets: 19 });

    // Importing the same files again adds nothing.
    const once = await counts(user.id);
    await commit(
      headers,
      (await stageCsv(headers, 'hevy-csv', { csv: fixture('hevy.csv'), timezone: 'UTC' })).id,
    );
    await commit(
      headers,
      (await stageCsv(headers, 'fitnotes', { csv: fixture('fitnotes.csv'), timezone: 'UTC' })).id,
    );
    expect(await counts(user.id)).toEqual(once);
  });

  it('refuses files that are not the format named', async () => {
    const { headers } = await signedIn();
    const res = await call(headers, 'POST', '/import/strong', { csv: fixture('fitnotes.csv') });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('unrecognized_csv');
    const empty = await call(headers, 'POST', '/import/fitnotes', { csv: 'Date,Exercise\n' });
    expect(empty.statusCode).toBe(422);

    // Uploads have their own limit (IMPORT_MAX_BYTES), not BODY_LIMIT_BYTES.
    const small = await buildApp({ config: testConfig({ IMPORT_MAX_BYTES: '2048' }), logger: false });
    try {
      const big = await small.inject({
        method: 'POST',
        url: '/fitness/v1/import/fitnotes',
        headers,
        payload: { csv: fixture('fitnotes.csv').repeat(10) },
      });
      expect(big.statusCode).toBe(413);
      expect(big.json().error.details.limit_bytes).toBe(2048);
    } finally {
      await small.close();
    }
  });

  it('exports body data as CSV, weight from the macro weights', async () => {
    const { headers } = await signedIn();
    await app.inject({
      method: 'POST',
      url: '/macro/v1/weights',
      headers,
      payload: { date: '2026-01-02', weight_kg: 81.25 },
    });
    expect(
      (await call(headers, 'PUT', '/body-measurements/2026-01-02', { waist_cm: 85, bf_percent: 17.5 }))
        .statusCode,
    ).toBe(201);
    expect((await call(headers, 'PUT', '/body-measurements/2026-01-03', { neck_cm: 40 })).statusCode).toBe(
      201,
    );
    const res = await call(headers, 'GET', '/export?format=csv&dataset=body');
    expect(res.statusCode, res.body).toBe(200);
    const [header, ...rows] = parseCsv(res.body);
    const records = rows.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]])));
    expect(records).toMatchObject([
      { date: '2026-01-02', weight_kg: '81.25', bf_percent: '17.5', waist_cm: '85', neck_cm: '' },
      { date: '2026-01-03', weight_kg: '', neck_cm: '40' },
    ]);
  });
});

describe('import review fixes', () => {
  it('round-trips a workout with no exercises, an exercise with no sets and formula-like text', async () => {
    const { headers } = await signedIn();
    const made = await Promise.all([
      call(headers, 'POST', '/workouts', {
        title: '=HYPERLINK("http://example.com")',
        notes: '-5 kg drop',
        started_at: '2026-02-01T10:00:00.000Z',
        local_date: '2026-02-01',
        exercises: [],
      }),
      call(headers, 'POST', '/workouts', {
        title: 'Partial',
        started_at: '2026-02-02T10:00:00.000Z',
        ended_at: '2026-02-02T11:00:00.000Z',
        local_date: '2026-02-02',
        exercises: [
          { exercise_id: 'Pullups', notes: '@home', sets: [] },
          { exercise_id: 'Plank', sets: [{ type: 'normal', duration_s: 60, custom_metric: -2 }] },
        ],
      }),
    ]);
    for (const r of made) expect(r.statusCode, r.body).toBe(201);
    const before = await exportJson(headers);
    const csv = (await call(headers, 'GET', '/export?format=csv')).body;
    const [, ...rows] = parseCsv(csv);
    expect(rows).toHaveLength(3);
    // Spreadsheets show these as text.
    expect(rows[0]![0]).toBe(`'=HYPERLINK("http://example.com")`);
    expect(rows[0]![3]).toBe("'-5 kg drop");

    const back = await stageCsv(headers, 'hevy-csv', { csv });
    expect(back.preview!.counts).toMatchObject({ workouts: 2, sets: 1 });
    await commit(headers, back.id);
    expect((await exportJson(headers)).tables).toEqual(before.tables);
    expect((await call(headers, 'GET', '/export?format=csv')).body).toBe(csv);
  });

  it('archives the custom exercise a remapped import made, so the next import takes the mapping', async () => {
    const { headers } = await signedIn();
    const csv = { csv: fixture('strong.csv'), weight_unit: 'lb', timezone: 'UTC' };
    const first = await stageCsv(headers, 'strong', csv);
    await commit(headers, first.id);
    const custom = (await call(headers, 'GET', '/exercises?custom=true')).json<{ exercises: FitExercise[] }>()
      .exercises;
    expect(custom.map((x) => x.title)).toEqual(['Hanging Knee Raise Twisty']);
    const twistyId = custom[0]!.id;

    const second = await stageCsv(headers, 'strong', csv);
    const key = keyOf(second, 'Hanging Knee Raise Twisty');
    expect(second.preview!.exercises.find((x) => x.key === key)).toMatchObject({
      exercise_id: twistyId,
      matched_by: 'id',
    });
    const remapped = await commit(headers, second.id, [{ key, exercise_id: 'Hanging_Leg_Raise' }]);
    expect(remapped.result!.archived_exercises).toBe(1);
    expect((await call(headers, 'GET', `/exercises/${twistyId}`)).json<FitExercise>().archived).toBe(true);

    const third = await stageCsv(headers, 'strong', csv);
    expect(third.preview!.exercises.find((x) => x.key === key)).toMatchObject({
      exercise_id: 'Hanging_Leg_Raise',
      matched_by: 'title',
    });
    const done = await commit(headers, third.id);
    expect(done.result!.archived_exercises).toBe(0);
    const feed = (await call(headers, 'GET', '/workouts')).json<WorkoutFeed>();
    const upper = (
      await call(headers, 'GET', `/workouts/${feed.workouts.find((w) => w.title === 'Upper A')!.id}`)
    ).json<Workout>();
    expect(upper.exercises.at(-1)!.exercise_id).toBe('Hanging_Leg_Raise');

    // Mapping it back to a new custom exercise brings the archived one back.
    const fourth = await stageCsv(headers, 'strong', csv);
    await commit(headers, fourth.id, [{ key, exercise_id: null }]);
    expect((await call(headers, 'GET', `/exercises/${twistyId}`)).json<FitExercise>().archived).toBe(false);
  });

  it('shows rows a table would not take in the preview, and in the commit result', async () => {
    const { user, headers } = await signedIn();
    const csv = [
      'title,start_time,exercise_title,set_index,set_type,weight_kg,reps,local_date',
      'Bad day,2024-03-01 10:00,Plank,0,normal,,1,2024-02-30',
      'Good day,2024-03-02 10:00,Plank,0,normal,,1,2024-03-02',
    ].join('\n');
    const job = await stageCsv(headers, 'hevy-csv', { csv, timezone: 'UTC' });
    expect(job.preview!.warnings).toEqual([
      expect.stringMatching(/^workout Bad day on 2024-02-30: local_date: /),
    ]);
    const done = await commit(headers, job.id);
    expect(done.result!.written.workouts).toBe(1);
    expect(done.result!.warnings).toEqual(job.preview!.warnings);
    expect(done.result!.more_warnings).toBe(0);
    expect((await counts(user.id)).fit_workouts).toBe(1);
  });

  it('starts one Hevy fetch at a time, even when two arrive together', async () => {
    const { headers } = await signedIn();
    let open!: () => void;
    hevyGate = new Promise((r) => (open = r));
    // Holding off writes to the jobs table lines both requests up between their check and their insert.
    const blocker = await owner.connect();
    try {
      await blocker.query('begin');
      await blocker.query('lock table app.fit_import_jobs in share row exclusive mode');
      const both = Promise.all([
        call(headers, 'POST', '/import/hevy', { api_key: KEY }),
        call(headers, 'POST', '/import/hevy', { api_key: KEY }),
      ]);
      for (let i = 0; ; i++) {
        const { rows } = await blocker.query<{ n: string }>(
          'select count(distinct pid) as n from pg_locks where not granted',
        );
        if (Number(rows[0]!.n) >= 2) break;
        if (i > 200) throw new Error('the requests never queued');
        await new Promise((r) => setTimeout(r, 25));
      }
      await blocker.query('commit');
      const res = await both;
      expect(res.map((r) => r.statusCode).sort()).toEqual([202, 409]);
      const started = res.find((r) => r.statusCode === 202)!.json<ImportJob>();
      open();
      expect((await settle(headers, started.id)).status).toBe('ready');
    } finally {
      await blocker.query('rollback').catch(() => {});
      blocker.release();
      hevyGate = null;
      open();
    }
  });

  it('aborts a running Hevy fetch on shutdown, leaving it interrupted', async () => {
    let requested!: () => void;
    const reached = new Promise<void>((r) => (requested = r));
    const hang: typeof fetch = (_input, init) =>
      new Promise((_, reject) => {
        requested();
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const other = await buildApp({
      config: testConfig(),
      logger: false,
      hevy: { baseUrl: 'http://hevy.test', fetch: hang, sleep: async () => {}, pauseMs: 0 },
    });
    const user = await createUser();
    const h = bearer((await session(other, user)).access_token);
    const res = await other.inject({
      method: 'POST',
      url: '/fitness/v1/import/hevy',
      headers: h,
      payload: { api_key: KEY },
    });
    expect(res.statusCode, res.body).toBe(202);
    await reached;
    const t0 = Date.now();
    await other.close();
    expect(Date.now() - t0).toBeLessThan(5000);
    const { rows } = await owner.query<{ status: string; error: { code: string } }>(
      'select status, error from app.fit_import_jobs where id = $1',
      [res.json<ImportJob>().id],
    );
    expect(rows[0]).toMatchObject({ status: 'failed', error: { code: 'interrupted' } });
  });
});
