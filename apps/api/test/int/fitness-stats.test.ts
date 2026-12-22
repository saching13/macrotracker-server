import { randomUUID } from 'node:crypto';
import { SYNC_SCHEMA, type Workout, type WorkoutFeed } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

type Headers = Record<string, string>;
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const SQUAT = 'Barbell_Squat';
const PULLUP = 'Pullups';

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

async function get<T = Record<string, unknown>>(headers: Headers, url: string): Promise<T> {
  const r = await call(headers, 'GET', url);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<T>();
}

type Sets = { type?: string; weight_kg?: number | null; reps?: number | null }[];

/** Logs a finished hour-long workout at 17:00 UTC on `date`. */
async function log(headers: Headers, date: string, exercises: [string, Sets][], id = randomUUID()) {
  const r = await call(headers, 'POST', '/workouts', {
    id,
    title: `Workout ${date}`,
    started_at: `${date}T17:00:00Z`,
    ended_at: `${date}T18:00:00Z`,
    local_date: date,
    exercises: exercises.map(([exercise_id, sets]) => ({
      exercise_id,
      sets: sets.map((s) => ({ type: 'normal', ...s })),
    })),
  });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return r.json<Workout>();
}

const kinds = (w: { prs: { kind: string; exercise_id: string }[] }) => w.prs.map((p) => p.kind).sort();

describe('PRs on save', () => {
  it('returns the records a workout sets, and counts them on the feed', async () => {
    const { headers } = await signedIn();
    const first = await log(headers, '2026-10-01', [[BENCH, [{ weight_kg: 100, reps: 5 }]]]);
    expect(first.prs).toEqual([]); // the first session is the baseline
    expect(first.volume_kg).toBe(500);

    const second = await log(headers, '2026-10-03', [
      [
        BENCH,
        [
          { type: 'warmup', weight_kg: 120, reps: 1 },
          { weight_kg: 105, reps: 5 },
        ],
      ],
    ]);
    // The warm-up at 120 kg never counts.
    expect(kinds(second)).toEqual(['best_set_volume', 'e1rm', 'heaviest', 'session_volume']);
    expect(second.prs.find((p) => p.kind === 'heaviest')).toMatchObject({
      exercise_id: BENCH,
      value: 105,
      previous: 100,
      set_id: second.exercises[0]!.sets[1]!.id,
    });
    expect(second.volume_kg).toBe(525);

    const feed = await get<WorkoutFeed>(headers, '/workouts');
    expect(feed.workouts.map((w) => [w.volume_kg, w.pr_count])).toEqual([
      [525, 4],
      [500, 0],
    ]);
    // PUT returns them too.
    const put = await call(headers, 'PUT', `/workouts/${second.id}`, {
      exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 100, reps: 6 }] }],
    });
    expect(kinds(put.json<Workout>())).toEqual(['best_set_volume', 'e1rm', 'most_reps', 'session_volume']);
  });
});

describe('records recalculate on edit', () => {
  it('editing and deleting past workouts changes records and PR flags', async () => {
    const { headers } = await signedIn();
    const a = await log(headers, '2026-09-01', [[BENCH, [{ weight_kg: 100, reps: 5 }]]]);
    const b = await log(headers, '2026-09-08', [[BENCH, [{ weight_kg: 110, reps: 3 }]]]);
    const records = async () =>
      (
        await get<{ records: Record<string, { value: number; workout_id: string }> }>(
          headers,
          `/exercises/${BENCH}/records`,
        )
      ).records;
    expect((await records()).heaviest).toMatchObject({ value: 110, workout_id: b.id });
    expect(kinds(await get<Workout>(headers, `/workouts/${b.id}`))).toContain('heaviest');

    // Make the earlier workout heavier: b no longer beats it.
    await call(headers, 'PUT', `/workouts/${a.id}`, {
      exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 115, reps: 5 }] }],
    });
    expect((await records()).heaviest).toMatchObject({ value: 115, workout_id: a.id });
    expect(kinds(await get<Workout>(headers, `/workouts/${b.id}`))).toEqual([]);

    // Moving b before a makes b the baseline and a the record.
    await call(headers, 'PATCH', `/workouts/${b.id}`, {
      started_at: '2026-08-25T17:00:00Z',
      ended_at: '2026-08-25T18:00:00Z',
      local_date: '2026-08-25',
    });
    expect(kinds(await get<Workout>(headers, `/workouts/${a.id}`))).toContain('heaviest');

    // Deleting a hands the records back to b.
    expect((await call(headers, 'DELETE', `/workouts/${a.id}`)).statusCode).toBe(204);
    const after = await records();
    expect(after.heaviest).toMatchObject({ value: 110, workout_id: b.id });
    expect((await get<{ exercises: unknown[] }>(headers, '/records')).exercises).toHaveLength(1);
  });
});

describe('statistics endpoints', () => {
  /** An account with a profile, weigh-ins and a diary (from the phone), and a few workouts. */
  async function account() {
    const { user, headers } = await signedIn();
    const rows = [
      { table: 'user_profile', row: sampleRow('user_profile', { sex: 'male', birth_date: '1990-01-01' }) },
      {
        table: 'weight_entries',
        row: sampleRow('weight_entries', { local_date: '2026-10-01', weight_kg: 80 }),
      },
      ...['2026-10-05', '2026-10-06', '2026-10-07'].map((d) => ({
        table: 'log_entries',
        row: sampleRow('log_entries', {
          local_date: d,
          kcal: d === '2026-10-06' ? 2000 : 2600,
          protein_g: 160,
        }),
      })),
    ];
    const r = await app.inject({
      method: 'POST',
      url: '/macro/v1/sync/bootstrap',
      headers,
      payload: { schema_version: SYNC_SCHEMA.max, rows },
    });
    expect(r.statusCode, r.body).toBe(200);
    const w1 = await log(headers, '2026-10-05', [
      [
        BENCH,
        [
          { weight_kg: 80, reps: 8 },
          { weight_kg: 80, reps: 8 },
        ],
      ],
      [PULLUP, [{ weight_kg: null, reps: 10 }]],
    ]);
    const w2 = await log(headers, '2026-10-07', [
      [SQUAT, [{ weight_kg: 120, reps: 5 }]],
      [BENCH, [{ weight_kg: 85, reps: 5 }]],
    ]);
    return { user, headers, w1, w2 };
  }

  it('serves history, chart, strength level and all records', async () => {
    const { headers, w1, w2 } = await account();
    // Pull-ups count the logged body weight: 80 × 10.
    expect(w1.volume_kg).toBe(1280 + 800);

    const h1 = await get<{ sessions: { workout_id: string; prs: string[] }[]; next_cursor: string | null }>(
      headers,
      `/exercises/${BENCH}/history?limit=1`,
    );
    expect(h1.sessions.map((s) => s.workout_id)).toEqual([w2.id]);
    expect(h1.sessions[0]!.prs).toContain('heaviest');
    const h2 = await get<{ sessions: { workout_id: string }[]; next_cursor: string | null }>(
      headers,
      `/exercises/${BENCH}/history?limit=1&cursor=${h1.next_cursor}`,
    );
    expect(h2.sessions.map((s) => s.workout_id)).toEqual([w1.id]);
    expect(h2.next_cursor).toBeNull();

    const chart = await get<{ points: { value: number }[] }>(
      headers,
      `/exercises/${BENCH}/chart?metric=heaviest`,
    );
    expect(chart.points.map((p) => p.value)).toEqual([80, 85]);

    const strength = await get(headers, `/exercises/${SQUAT}/strength-level`);
    // 120 × (1 + 5/30) = 140 kg at 80 kg: 1.75× is past intermediate (1.5×), short of advanced (2×).
    expect(strength).toMatchObject({
      lift: 'squat',
      sex: 'male',
      age: 36,
      body_weight_kg: 80,
      level: 'intermediate',
    });
    expect((await get(headers, `/exercises/${PULLUP}/strength-level`)).lift).toBeNull();
    // One never done still says it has a standard.
    expect(await get(headers, '/exercises/Barbell_Deadlift/strength-level')).toMatchObject({
      lift: 'deadlift',
      best: null,
      level: null,
    });

    const all = await get<{ exercises: { exercise_id: string; title: string }[] }>(headers, '/records');
    expect(all.exercises[0]).toMatchObject({ exercise_id: BENCH });
    expect(all.exercises).toHaveLength(3);
  });

  it('serves stats/*, the calendar, reports and the summary', async () => {
    const { headers, w1, w2 } = await account();
    const overview = await get<{ lifetime: { workouts: number; volume_kg: number }; streak_weeks: number }>(
      headers,
      '/stats/overview?today=2026-10-08',
    );
    expect(overview.lifetime).toMatchObject({ workouts: 2, volume_kg: w1.volume_kg + w2.volume_kg });
    expect(overview.streak_weeks).toBe(1);

    const trend = await get<{ points: { start: string; value: number }[] }>(
      headers,
      '/stats/trend?metric=workouts&bucket=week&from=2026-09-28&to=2026-10-11',
    );
    expect(trend.points).toEqual([
      { start: '2026-09-28', value: 0 },
      { start: '2026-10-05', value: 2 },
    ]);
    const sunday = await get<{ points: { start: string }[] }>(
      headers,
      '/stats/trend?metric=workouts&bucket=week&from=2026-10-05&to=2026-10-07&week_start=sun',
    );
    expect(sunday.points[0]!.start).toBe('2026-10-04');

    const sets = await get<{ series: { muscle: string; points: { value: number }[] }[] }>(
      headers,
      '/stats/muscles/sets?muscles=chest,lats&bucket=month',
    );
    expect(sets.series.map((s) => [s.muscle, s.points[0]!.value])).toEqual([
      ['lats', 1],
      ['chest', 3],
    ]);
    expect((await call(headers, 'GET', '/stats/muscles/sets?muscles=chest,wings')).statusCode).toBe(400);

    const dist = await get<{
      current: { muscles: { muscle: string; days: number }[] };
      previous: { from: string };
    }>(headers, '/stats/muscles/distribution?from=2026-10-01&to=2026-10-31');
    expect(dist.current.muscles[0]).toMatchObject({ muscle: 'chest', days: expect.any(Number) });
    expect(dist.previous.from).toBe('2026-08-31');

    const main = await get<{ exercises: { exercise_id: string; sessions: number }[] }>(
      headers,
      '/stats/main-exercises',
    );
    expect(main.exercises[0]).toMatchObject({ exercise_id: BENCH, sessions: 2 });

    const rec = await get<{ muscles: { muscle: string; score: number }[] }>(
      headers,
      '/stats/muscles/recovery?now=2026-10-08T06:00:00Z',
    );
    const score = (m: string) => rec.muscles.find((x) => x.muscle === m)!.score;
    expect(score('quadriceps')).toBeLessThan(100);
    expect(score('neck')).toBe(100);

    const month = await get<{ totals: { workouts: number }; prs: unknown[]; workout_days: string[] }>(
      headers,
      '/stats/report?period=month&date=2026-10-20',
    );
    expect(month.totals.workouts).toBe(2);
    expect(month.workout_days).toEqual(['2026-10-05', '2026-10-07']);
    expect(month.prs.length).toBeGreaterThan(0);
    const year = await get<{ months: unknown[]; busiest_month: string }>(
      headers,
      '/stats/report?period=year&date=2026-01-01',
    );
    expect(year.months).toHaveLength(12);
    expect(year.busiest_month).toBe('2026-10-01');

    const cal = await get<{ days: { date: string; workout_ids: string[] }[]; streak_weeks: number }>(
      headers,
      '/calendar?from=2026-10-01&to=2026-10-31',
    );
    expect(cal.days.map((d) => [d.date, d.workout_ids])).toEqual([
      ['2026-10-05', [w1.id]],
      ['2026-10-07', [w2.id]],
    ]);

    const summary = await get<{
      totals: { workouts: number };
      nutrition: {
        training_days: { days: number; avg_kcal: number };
        rest_days: { days: number; avg_kcal: number };
      };
    }>(headers, '/summary?today=2026-10-08&weeks=2');
    expect(summary.totals.workouts).toBe(2);
    // The diary, joined through the macro DataService: two training days at 2600, one rest day at 2000.
    expect(summary.nutrition.training_days).toMatchObject({
      days: 2,
      avg_kcal: 2600,
      avg_protein_g_per_kg: 2,
    });
    expect(summary.nutrition.rest_days).toMatchObject({ days: 1, avg_kcal: 2000 });
  });

  it('validates queries and keeps accounts apart', async () => {
    const { headers } = await account();
    const other = await signedIn();
    for (const url of [
      '/stats/overview',
      '/stats/trend?metric=calories',
      '/stats/trend?metric=volume&from=2026-10-05&to=2026-10-01',
      '/stats/muscles/distribution?from=2026-10-01',
      '/stats/muscles/recovery?now=yesterday',
      '/stats/report?period=week&date=2026-10-01',
      '/summary?today=2026-10-08&weeks=60',
      '/calendar?from=2026-10-01',
      `/exercises/${BENCH}/chart?metric=fastest`,
    ]) {
      expect((await call(headers, 'GET', url)).statusCode, url).toBe(400);
    }
    expect((await call(headers, 'GET', '/exercises/no-such-exercise/records')).statusCode).toBe(404);
    // Another account sees none of this account's training.
    const theirs = await get<{ sessions: number }>(other.headers, `/exercises/${BENCH}/records`);
    expect(theirs.sessions).toBe(0);
    expect(
      (await get<{ lifetime: { workouts: number } }>(other.headers, '/stats/overview?today=2026-10-08'))
        .lifetime.workouts,
    ).toBe(0);
  });
});

describe('statistics edge cases', () => {
  it('rejects dates outside 1900–9998 and ranges too long for the bucket, instead of hanging', async () => {
    const { headers } = await signedIn();
    for (const url of [
      '/stats/trend?metric=volume&bucket=year&to=9999-12-31',
      '/stats/muscles/sets?bucket=month&from=9999-11-01&to=9999-12-31',
      '/stats/report?period=year&date=9999-06-01',
      '/stats/report?period=month&date=0000-01-01',
      '/stats/overview?today=9999-12-31',
      '/summary?today=0000-01-01',
      '/calendar?from=0000-01-01&to=0000-12-31',
      '/stats/muscles/distribution?from=0001-01-01&to=0001-12-31',
      '/stats/muscles/distribution?from=1900-01-01&to=9998-12-31',
      '/stats/muscles/recovery?now=9999-12-31T23:59:59-14:00',
      '/stats/trend?metric=volume&bucket=week&from=2000-01-01&to=2026-12-31',
      '/stats/muscles/sets?bucket=week&from=2000-01-01&to=2026-12-31',
      '/stats/trend?metric=volume&bucket=month&from=1900-01-01&to=2026-12-31',
    ]) {
      const r = await call(headers, 'GET', url);
      expect(r.statusCode, url).toBe(400);
      expect(r.json<{ error: { code: string } }>().error.code, url).toBe('validation_error');
    }
    // The bounds themselves are fine.
    const last = await get<{ from: string; to: string; points: unknown[] }>(
      headers,
      '/stats/trend?metric=volume&bucket=year&from=9998-01-01&to=9998-12-31',
    );
    expect(last.points).toEqual([{ start: '9998-01-01', value: 0 }]);
    expect((await call(headers, 'GET', '/stats/report?period=year&date=9998-06-01')).statusCode).toBe(200);
  });

  it('with one side of the range and no workouts, buckets the given side', async () => {
    const { headers } = await signedIn();
    const trend = await get(headers, '/stats/trend?metric=volume&bucket=month&from=2026-10-15');
    expect(trend).toMatchObject({
      from: '2026-10-15',
      to: '2026-10-15',
      points: [{ start: '2026-10-01', value: 0 }],
    });
    const sets = await get(headers, '/stats/muscles/sets?bucket=week&to=2026-10-15&muscles=chest');
    expect(sets).toMatchObject({
      from: '2026-10-15',
      to: '2026-10-15',
      series: [{ muscle: 'chest', points: [{ start: '2026-10-12', value: 0 }] }],
    });
    expect(await get(headers, '/stats/trend?metric=volume')).toMatchObject({
      from: null,
      to: null,
      points: [],
    });
  });

  it('cuts a range taken from the data to the bucket span', async () => {
    const { headers } = await signedIn();
    await log(headers, '1950-03-01', [[BENCH, [{ weight_kg: 50, reps: 5 }]]]);
    await log(headers, '2026-10-01', [[BENCH, [{ weight_kg: 60, reps: 5 }]]]);
    const weeks = await get<{ from: string; to: string; points: unknown[] }>(
      headers,
      '/stats/trend?metric=workouts&bucket=week',
    );
    expect(weeks.to).toBe('2026-10-01');
    expect(weeks.from).toBe('2016-10-01');
    expect(weeks.points.length).toBeLessThanOrEqual(523);
    const fromGiven = await get<{ from: string; to: string }>(
      headers,
      '/stats/trend?metric=workouts&bucket=week&from=1950-01-01',
    );
    expect(fromGiven).toMatchObject({ from: '1950-01-01', to: '1960-01-01' });
    const years = await get<{ from: string; points: unknown[] }>(
      headers,
      '/stats/trend?metric=workouts&bucket=year',
    );
    expect(years.from).toBe('1950-03-01');
    expect(years.points).toHaveLength(77);
  });

  it('overview and lifetime leave out workouts dated after today', async () => {
    const { headers } = await signedIn();
    await log(headers, '2026-10-01', [[BENCH, [{ weight_kg: 100, reps: 5 }]]]);
    await log(headers, '2026-10-20', [[BENCH, [{ weight_kg: 100, reps: 5 }]]]);
    const o = await get<{ total_workouts: number; lifetime: { workouts: number; volume_kg: number } }>(
      headers,
      '/stats/overview?today=2026-10-08',
    );
    expect(o.total_workouts).toBe(1);
    expect(o.lifetime).toMatchObject({ workouts: 1, volume_kg: 500 });
  });

  it('serves an exercise that was logged but is no longer in the library', async () => {
    const { user, headers } = await signedIn();
    const r = await call(headers, 'POST', '/exercises', {
      title: 'Old Press',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'shoulders',
    });
    expect(r.statusCode, r.body).toBe(201);
    const id = r.json<{ id: string }>().id;
    await log(headers, '2026-10-01', [[id, [{ weight_kg: 40, reps: 8 }]]]);
    await log(headers, '2026-10-03', [[id, [{ weight_kg: 45, reps: 8 }]]]);
    // Tombstoned (deleted on the phone), and a dropped catalog id.
    await owner.query('update app.fit_exercises set deleted_at = now() where user_id = $1 and id = $2', [
      user.id,
      id,
    ]);
    await owner.query(
      `update app.fit_workout_exercises set exercise_id = 'Dropped_Catalog_Lift' where user_id = $1 and exercise_id = $2
       and workout_id = (select id from app.fit_workouts where user_id = $1 and local_date = '2026-10-01')`,
      [user.id, id],
    );
    const all = await get<{ exercises: { exercise_id: string; title: string }[] }>(headers, '/records');
    expect(all.exercises.map((e) => e.exercise_id).sort()).toEqual(['Dropped_Catalog_Lift', id].sort());
    for (const x of [id, 'Dropped_Catalog_Lift']) {
      for (const path of ['records', 'history', 'chart?metric=heaviest', 'strength-level']) {
        expect((await call(headers, 'GET', `/exercises/${x}/${path}`)).statusCode, `${x} ${path}`).toBe(200);
      }
    }
    const records = await get<{ sessions: number; records: { heaviest: { value: number } } }>(
      headers,
      `/exercises/${id}/records`,
    );
    expect(records).toMatchObject({ sessions: 1, records: { heaviest: { value: 45 } } });
    expect((await call(headers, 'GET', '/exercises/never-logged/records')).statusCode).toBe(404);
    // A workout that's been deleted doesn't keep the id alive.
    await owner.query('update app.fit_workouts set deleted_at = now() where user_id = $1', [user.id]);
    expect((await call(headers, 'GET', `/exercises/${id}/records`)).statusCode).toBe(404);
  });
});
