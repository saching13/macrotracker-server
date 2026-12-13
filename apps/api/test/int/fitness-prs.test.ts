import { randomUUID } from 'node:crypto';
import {
  chronological,
  personalRecords,
  recordBests,
  statsContext,
  workoutTotals,
  type BodyWeight,
  type ExerciseInfo,
  type ExerciseType,
  type FitExercise,
  type Workout,
  type WorkoutFeed,
} from '@macrotracker/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../../src/db/client.js';
import * as schema from '../../src/db/schema.js';
import { loadLoggedWorkouts, priorRecordBests } from '../../src/services/fitness-load.js';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

/**
 * The feed and single-workout reads judge PRs against one aggregate of all
 * earlier sets (`priorRecordBests`) instead of loading every exercise's
 * history. These check that against the full computation (`personalRecords`
 * over everything) on a random history with the awkward cases: bodyweight
 * and assisted exercises with weigh-ins (two on one day), float4 weights
 * like 61.2, warm-ups, sets without reps, an exercise twice in a workout,
 * equal start instants, a live session, tombstoned rows, and an exercise
 * that's no longer in the library.
 */

let app: FastifyInstance;
let headers: Record<string, string>;
let userId: string;
/** The schema owner's view (no RLS), for the full computation. */
const ownerDb = drizzle(owner, { schema }) as unknown as Tx;

const TYPES: Record<string, ExerciseType> = {
  bench: 'weight_reps',
  pullup: 'bodyweight_reps',
  dip: 'bodyweight_assisted_reps',
  plank: 'duration',
  carry: 'short_distance_weight',
  run: 'distance_duration',
};
/** Custom exercise ids by name; `gone` is tombstoned (no longer in the library). */
const ids: Record<string, string> = {};

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url: `/fitness/v1${url}`, headers, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  app = await testApp();
  const user = await createUser();
  userId = user.id;
  headers = bearer((await session(app, user)).access_token);
  for (const [name, type] of [...Object.entries(TYPES), ['gone', 'weight_reps'] as const]) {
    const r = await call('POST', '/exercises', {
      title: `Custom ${name}`,
      type,
      equipment: 'other',
      primary_muscle: 'chest',
    });
    expect(r.statusCode, r.body).toBe(201);
    ids[name] = r.json<FitExercise>().id;
  }
  await owner.query(`update app.fit_exercises set deleted_at = now() where user_id = $1 and id = $2`, [
    userId,
    ids.gone,
  ]);

  const r = rng(42);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const names = Object.keys(ids);
  const workouts: unknown[][] = [];
  const exercises: unknown[][] = [];
  const sets: unknown[][] = [];
  for (let i = 0; i < 90; i++) {
    const day = new Date(Date.UTC(2026, 0, 1 + Math.floor(i * 1.7)));
    const date = day.toISOString().slice(0, 10);
    // Every tenth workout starts at the same instant as the one before (ties go by id).
    const start = i % 10 === 9 ? (workouts.at(-1)![2] as string) : `${date}T${10 + (i % 7)}:00:00Z`;
    const wid = `w${String(i).padStart(3, '0')}-${randomUUID().slice(0, 4)}`;
    const ended = i === 89 ? null : start.replace(/T(\d\d)/, (_, h: string) => `T${Number(h) + 1}`);
    workouts.push([wid, `Session ${i}`, start, ended, start.slice(0, 10), i % 23 === 5 ? 'now()' : null]);
    const n = 1 + Math.floor(r() * 4);
    for (let p = 0; p < n; p++) {
      const name = p === 1 && i % 8 === 0 ? (exercises.at(-1)![2] as string) : ids[pick(names)]!;
      const eid = `${wid}-e${p}`;
      exercises.push([eid, wid, name, p, i % 31 === 7 && p === 0]);
      for (let k = 0; k < 1 + Math.floor(r() * 4); k++) {
        const weight =
          r() < 0.1 ? null : pick([61.2, 22.5, 0.1, 102.3, 47.7, 15, 33.3]) + Math.floor(r() * 40);
        const reps = r() < 0.15 ? null : Math.floor(r() * 15);
        sets.push([
          `${eid}-s${k}`,
          eid,
          k,
          pick(['normal', 'normal', 'warmup', 'failure', 'dropset']),
          weight,
          reps,
          r() < 0.5 ? Math.round(r() * 900) / 10 : null,
          r() < 0.3 ? Math.round(r() * 50000) / 10 : null,
          r() < 0.04,
        ]);
      }
    }
  }
  for (const [id, title, started, ended, date, deleted] of workouts) {
    await owner.query(
      `insert into app.fit_workouts (user_id, id, title, started_at, ended_at, local_date, rev, changed_at, schema_version, deleted_at)
       values ($1, $2, $3, $4, $5, $6, 1, now(), 1, ${deleted ? 'now()' : 'null'})`,
      [userId, id, title, started, ended, date],
    );
  }
  for (const [id, wid, exerciseId, position, deleted] of exercises) {
    await owner.query(
      `insert into app.fit_workout_exercises (user_id, id, workout_id, exercise_id, exercise_title, position, rev, changed_at, schema_version, deleted_at)
       values ($1, $2, $3, $4, 'Snapshot', $5, 1, now(), 1, ${deleted ? 'now()' : 'null'})`,
      [userId, id, wid, exerciseId, position],
    );
  }
  for (const [id, eid, position, type, weight, reps, duration, distance, deleted] of sets) {
    await owner.query(
      `insert into app.fit_workout_sets (user_id, id, workout_exercise_id, position, type, weight_kg, reps, duration_s, distance_m, rev, changed_at, schema_version, deleted_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, now(), 1, ${deleted ? 'now()' : 'null'})`,
      [userId, id, eid, position, type, weight, reps, duration, distance],
    );
  }
  // Weigh-ins from February (January's bodyweight sets use the first one), two on one day, one deleted.
  const weighIns: [string, number, string, boolean][] = [
    ['2026-02-03', 80.3, '07:00', false],
    ['2026-03-10', 78.1, '07:00', false],
    ['2026-03-10', 78.4, '19:00', false],
    ['2026-04-01', 90, '07:00', true],
    ['2026-04-20', 77.7, '07:00', false],
    ['2026-06-02', 79.9, '07:00', false],
  ];
  for (const [date, kg, time, deleted] of weighIns) {
    await owner.query(
      `insert into app.weight_entries (user_id, id, local_date, weight_kg, source, created_at, rev, changed_at, schema_version, deleted_at)
       values ($1, $2, $3, $4, 'manual', $5, 1, now(), 1, ${deleted ? 'now()' : 'null'})`,
      [userId, randomUUID(), date, kg, `${date}T${time}:00.000Z`],
    );
  }
}, 120_000);

/** Everything, the slow way: every workout and every weigh-in. */
async function full() {
  const all = await loadLoggedWorkouts(ownerDb, userId);
  const weights: BodyWeight[] = (
    await owner.query<{ local_date: string; weight_kg: number }>(
      `select to_char(local_date, 'YYYY-MM-DD') as local_date, weight_kg from app.weight_entries
       where user_id = $1 and deleted_at is null order by local_date, created_at`,
      [userId],
    )
  ).rows.map((w) => ({ date: w.local_date, weight_kg: w.weight_kg }));
  const exercises = new Map<string, ExerciseInfo>(
    Object.entries(TYPES).map(([name, type]) => [
      ids[name]!,
      { title: name, type, primary_muscle: 'chest', secondary_muscles: [] },
    ]),
  );
  const ctx = statsContext({ exercises, body_weights: weights });
  return { all, ctx, prs: personalRecords(all, ctx) };
}

describe('PRs from the aggregate of earlier sets', () => {
  it('the aggregate equals recordBests over everything before each workout', async () => {
    const { all, ctx } = await full();
    const sorted = chronological(all);
    expect(sorted.length).toBeGreaterThan(80);
    const types = new Map(Object.values(ids).map((id) => [id, ctx.info(id).type]));
    for (let i = 0; i < sorted.length; i += 3) {
      const w = sorted[i]!;
      const sql = await priorRecordBests(ownerDb, userId, types, { startedAt: w.started_at, id: w.id });
      const js = recordBests(sorted.slice(0, i), ctx);
      expect(new Map([...sql].sort()), `before ${w.id}`).toEqual(new Map([...js].sort()));
    }
  });

  it('GET /workouts/:id returns the same PRs and volume as the full history', async () => {
    const { all, ctx, prs } = await full();
    expect([...prs.values()].flat().length).toBeGreaterThan(30);
    for (const w of all) {
      const r = await call('GET', `/workouts/${w.id}`);
      expect(r.statusCode, r.body).toBe(200);
      const got = r.json<Workout>();
      expect(got.prs, w.id).toEqual(prs.get(w.id));
      expect(got.volume_kg, w.id).toBe(workoutTotals(w, ctx).volume_kg);
    }
  });

  it('the feed, page by page, counts the same PRs and volume', async () => {
    const { all, ctx, prs } = await full();
    const byId = new Map(all.map((w) => [w.id, w]));
    let cursor: string | null = null;
    let seen = 0;
    do {
      const r = await call(
        'GET',
        `/workouts?limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(r.statusCode, r.body).toBe(200);
      const page = r.json<WorkoutFeed>();
      for (const w of page.workouts) {
        expect(w.pr_count, w.id).toBe(prs.get(w.id)!.length);
        expect(w.volume_kg, w.id).toBe(workoutTotals(byId.get(w.id)!, ctx).volume_kg);
        seen++;
      }
      cursor = page.next_cursor;
    } while (cursor);
    expect(seen).toBe(all.length);
  });

  it('a save judges the new workout against everything before it', async () => {
    const r = await call('POST', '/workouts', {
      title: 'Big day',
      started_at: '2026-12-01T17:00:00Z',
      ended_at: '2026-12-01T18:00:00Z',
      local_date: '2026-12-01',
      exercises: [
        { exercise_id: ids.bench, sets: [{ type: 'normal', weight_kg: 400, reps: 2 }] },
        { exercise_id: ids.pullup, sets: [{ type: 'normal', weight_kg: 1, reps: 1 }] },
      ],
    });
    expect(r.statusCode, r.body).toBe(201);
    const saved = r.json<Workout>();
    const { prs } = await full();
    expect(saved.prs).toEqual(prs.get(saved.id));
    expect(saved.prs.map((p) => p.kind)).toContain('heaviest');
  });
});
