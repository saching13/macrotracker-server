import type { Workout, WorkoutFeed } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

/**
 * The statistics are computed from the sets on every request (records are
 * never stored or cached), so this checks they stay quick on a heavy
 * history: five years of four or five sessions a week, six exercises a
 * session, a warm-up and four working sets each (~1,150 workouts, ~35,000
 * sets). The budget is generous for CI; the timings are printed.
 */
const BUDGET_MS = 1500;

const EXERCISES = [
  'Barbell_Bench_Press_-_Medium_Grip',
  'Barbell_Squat',
  'Barbell_Deadlift',
  'Pullups',
  'Dumbbell_Bicep_Curl',
  'Standing_Military_Press',
  'Bent_Over_Barbell_Row',
  'Leg_Press',
  'Dips_-_Triceps_Version',
  'Plank',
  'Barbell_Hip_Thrust',
  'Seated_Cable_Rows',
];

let app: FastifyInstance;
let headers: Record<string, string>;
let workouts = 0;
let sets = 0;

beforeAll(async () => {
  app = await testApp();
  const user = await createUser();
  headers = bearer((await session(app, user)).access_token);
  const u = user.id;
  // Arranged directly as the schema owner: the same rows sync would store.
  await owner.query(
    `insert into app.fit_workouts (user_id, id, title, started_at, ended_at, local_date, rev, changed_at, schema_version)
     select $1, 'w' || to_char(d, 'YYYYMMDD'), 'Session',
            to_char(d, 'YYYY-MM-DD') || 'T17:00:00Z', to_char(d, 'YYYY-MM-DD') || 'T18:10:00Z',
            d::date, 1, now(), 1
     from generate_series(date '2021-12-14', date '2026-12-13', interval '1 day') d
     where extract(isodow from d) in (1, 2, 4, 5) or (extract(isodow from d) = 6 and extract(week from d)::int % 2 = 0)`,
    [u],
  );
  await owner.query(
    `insert into app.fit_workout_exercises (user_id, id, workout_id, exercise_id, exercise_title, position, rev, changed_at, schema_version)
     select $1, w.id || '-' || p, w.id, ($2::text[])[1 + ((extract(doy from w.local_date)::int + p * 2) % 12)], 'Exercise', p, 1, now(), 1
     from app.fit_workouts w, generate_series(0, 5) p
     where w.user_id = $1`,
    [u, EXERCISES],
  );
  await owner.query(
    `insert into app.fit_workout_sets (user_id, id, workout_exercise_id, position, type, weight_kg, reps, rev, changed_at, schema_version)
     select $1, e.id || '-' || k, e.id, k, case when k = 0 then 'warmup' else 'normal' end,
            round((40 + (w.local_date - date '2021-12-14') * 0.03 + k * 5 + (extract(doy from w.local_date)::int % 7))::numeric, 1),
            case when k = 0 then 10 else 4 + (extract(doy from w.local_date)::int + k) % 6 end,
            1, now(), 1
     from app.fit_workout_exercises e
     join app.fit_workouts w on w.user_id = e.user_id and w.id = e.workout_id
     cross join generate_series(0, 4) k
     where e.user_id = $1`,
    [u],
  );
  await owner.query(
    `insert into app.weight_entries (user_id, id, local_date, weight_kg, source, created_at, rev, changed_at, schema_version)
     select $1, 'wt' || to_char(d, 'YYYYMMDD'), d::date, 80 + sin(extract(epoch from d) / 1e7), 'manual',
            to_char(d, 'YYYY-MM-DD') || 'T07:00:00.000Z', 1, now(), 1
     from generate_series(date '2021-12-14', date '2026-12-13', interval '3 days') d`,
    [u],
  );
  await owner.query('analyze app.fit_workouts, app.fit_workout_exercises, app.fit_workout_sets');
  workouts = Number(
    (await owner.query('select count(*) from app.fit_workouts where user_id = $1', [u])).rows[0].count,
  );
  sets = Number(
    (await owner.query('select count(*) from app.fit_workout_sets where user_id = $1', [u])).rows[0].count,
  );
}, 120_000);

async function timed(method: 'GET' | 'POST', url: string, payload?: object) {
  const t0 = performance.now();
  const r = await app.inject({ method, url: `/fitness/v1${url}`, headers, ...(payload ? { payload } : {}) });
  const ms = performance.now() - t0;
  expect(r.statusCode, r.body).toBeLessThan(300);
  return { ms, body: r.json<unknown>() };
}

describe('statistics on five years of workouts', () => {
  it('seeded a realistic history', () => {
    expect(workouts).toBeGreaterThan(1100);
    expect(sets).toBeGreaterThan(30_000);
  });

  const urls = [
    '/stats/overview?today=2026-12-13',
    '/stats/trend?metric=volume&bucket=week',
    '/stats/trend?metric=duration&bucket=month&from=2026-01-01&to=2026-12-31',
    '/stats/muscles/sets?bucket=month',
    '/stats/muscles/distribution?from=2025-12-14&to=2026-12-13',
    '/stats/main-exercises',
    '/stats/muscles/recovery?now=2026-12-13T20:00:00Z',
    '/stats/report?period=year&date=2026-06-01',
    '/stats/report?period=month&date=2026-11-01',
    '/calendar?from=2025-12-14&to=2026-12-13',
    '/summary?today=2026-12-13&weeks=52',
    '/records',
    '/exercises/Barbell_Squat/records',
    '/exercises/Barbell_Squat/history',
    '/exercises/Barbell_Squat/chart?metric=e1rm',
    '/exercises/Barbell_Squat/strength-level',
    '/workouts',
    '/workouts?limit=50',
    '/workouts?to=2023-06-30',
    '/workouts/w20261211',
    '/workouts/w20220103',
  ];

  it.each(urls)('GET %s stays within budget', async (url) => {
    await timed('GET', url); // warm the catalog cache and query plans
    const { ms } = await timed('GET', url);
    process.stdout.write(`[perf] GET ${url}: ${ms.toFixed(0)} ms (${workouts} workouts, ${sets} sets)\n`);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('a save returns its PRs within budget', async () => {
    const { ms, body } = await timed('POST', '/workouts', {
      title: 'Big day',
      started_at: '2026-12-13T17:00:00Z',
      ended_at: '2026-12-13T18:00:00Z',
      local_date: '2026-12-13',
      exercises: [{ exercise_id: 'Barbell_Squat', sets: [{ type: 'normal', weight_kg: 300, reps: 3 }] }],
    });
    process.stdout.write(`[perf] POST /workouts: ${ms.toFixed(0)} ms\n`);
    expect((body as Workout).prs.map((p) => p.kind)).toContain('heaviest');
    expect(ms).toBeLessThan(BUDGET_MS);
    const feed = (await timed('GET', '/workouts?limit=1')).body as WorkoutFeed;
    expect(feed.workouts[0]!.pr_count).toBeGreaterThan(0);
  });

  it('a six-exercise save and the next feed page stay within budget', async () => {
    const { ms } = await timed('POST', '/workouts', {
      title: 'Full body',
      started_at: '2026-12-13T19:00:00Z',
      ended_at: '2026-12-13T20:00:00Z',
      local_date: '2026-12-13',
      exercises: EXERCISES.slice(0, 6).map((exercise_id) => ({
        exercise_id,
        sets: [
          { type: 'warmup', weight_kg: 40, reps: 10 },
          { type: 'normal', weight_kg: 100, reps: 5 },
          { type: 'normal', weight_kg: 100, reps: 5 },
        ],
      })),
    });
    process.stdout.write(`[perf] POST /workouts (6 exercises): ${ms.toFixed(0)} ms\n`);
    expect(ms).toBeLessThan(BUDGET_MS);
    const first = (await timed('GET', '/workouts')).body as WorkoutFeed;
    const url = `/workouts?cursor=${encodeURIComponent(first.next_cursor!)}`;
    await timed('GET', url);
    const next = await timed('GET', url);
    process.stdout.write(`[perf] GET /workouts (page 2): ${next.ms.toFixed(0)} ms\n`);
    expect((next.body as WorkoutFeed).workouts).toHaveLength(20);
    expect(next.ms).toBeLessThan(BUDGET_MS);
  });
});
