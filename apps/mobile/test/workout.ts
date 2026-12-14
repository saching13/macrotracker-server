import { randomUUID } from 'node:crypto';
import type { FitnessTable } from '@macrotracker/shared';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { migrateDb } from '../src/db/migrate';
import * as schema from '../src/db/schema';
import { SyncEngine } from '../src/sync/engine';
import { SqliteStore } from '../src/sync/sqlite-store';
import type { LocalWrite } from '../src/sync/types';
import { DeviceKv } from '../src/workout/kv';
import { LiveWorkout, type WorkoutAlerts } from '../src/workout/live';
import type { RestTimer } from '../src/workout/rest';
import { FakeTransport, type FakeServer } from './fake-server';
import type { ManualClock } from './timers';

let SQL: Promise<SqlJsStatic> | null = null;

/** Records what the session asked the phone to do (notifications, haptics). */
export class RecordingAlerts implements WorkoutAlerts {
  events: string[] = [];
  scheduled: RestTimer | null = null;
  async restScheduled(t: RestTimer, title: string) {
    this.scheduled = t;
    this.events.push(`schedule ${title} ${(t.endsAt - t.startedAt) / 1000}s`);
  }
  async restCancelled() {
    this.scheduled = null;
    this.events.push('cancel');
  }
  restOver() {
    this.events.push('rest over');
  }
  setDone(pr: boolean) {
    this.events.push(pr ? 'set done (PR)' : 'set done');
  }
}

/**
 * A phone running the live workout on a real (sql.js) database. `bytes` is a
 * database saved by `kill()`: the phone starts from it as the app does after
 * being killed (migrations run again, everything is read back from disk).
 */
export async function workoutPhone(
  clock: ManualClock,
  {
    bytes,
    server,
    localDate = '2026-12-01',
  }: { bytes?: Uint8Array; server?: FakeServer; localDate?: string } = {},
) {
  SQL ??= initSqlJs();
  const sql = await SQL;
  const raw = bytes ? new sql.Database(bytes) : new sql.Database();
  const db = drizzle(raw, { schema });
  await migrateDb(db);
  const store = new SqliteStore(db, { uuid: randomUUID, now: clock.now });
  const kv = new DeviceKv(db);
  const alerts = new RecordingAlerts();
  const transport = server ? new FakeTransport(server) : null;
  const engine = transport
    ? new SyncEngine({ store, transport, now: clock.now, timers: clock, random: () => 0.5 })
    : null;
  const live = new LiveWorkout({
    rows: (t) => store.rows(t),
    changedAt: (t) => store.changedAt(t),
    write: (w) => store.write(w),
    kv,
    alerts,
    uuid: randomUUID,
    now: clock.now,
    timers: clock,
    localDate: () => localDate,
  });
  await live.load();
  return {
    raw,
    db,
    store,
    kv,
    live,
    alerts,
    transport,
    engine,
    /** Seeds rows straight into the store (as sync would have brought them). */
    seed: (writes: LocalWrite[]) => store.write(writes),
    /** The app is killed: everything not on disk is gone. Returns the database file. */
    kill(): Uint8Array {
      live.stop();
      engine?.stop();
      return raw.export();
    },
    async rows(table: FitnessTable) {
      return store.rows(table);
    },
  };
}
export type WorkoutPhone = Awaited<ReturnType<typeof workoutPhone>>;

const ex = (id: string, title: string, type: string, equipment: string, primary_muscle: string) => ({
  id,
  title,
  type,
  equipment,
  primary_muscle,
  secondary_muscles: [],
  aliases: [],
  notes: null,
  pinned_note: null,
  warmup_scheme: null,
  source: 'custom',
  catalog_id: null,
  archived: false,
});

export const IDS = {
  bench: 'ex-bench',
  incline: 'ex-incline-db',
  row: 'ex-row',
  curl: 'ex-curl',
  plank: 'ex-plank',
  bike: 'ex-bike',
  routine: 'routine-push',
  reBench: 're-bench',
  reRow: 're-row',
  reCurl: 're-curl',
} as const;

/** A library, a routine (bench with a backup; row + curl as a superset) and settings. */
export function libraryAndRoutine(): LocalWrite[] {
  const up = (table: FitnessTable, row: Record<string, unknown>): LocalWrite => ({
    table,
    op: 'upsert',
    row,
  });
  const rset = (
    id: string,
    re: string,
    position: number,
    type: string,
    reps: number | null,
    weight: number | null,
  ) =>
    up('fit_routine_sets', {
      id,
      routine_exercise_id: re,
      position,
      type,
      reps_min: reps === null ? null : reps - 2,
      reps_max: reps,
      weight_kg: weight,
      duration_s: null,
      distance_m: null,
      rpe_target: null,
      rir_target: null,
    });
  return [
    up('fit_exercises', ex(IDS.bench, 'Bench Press (Barbell)', 'weight_reps', 'barbell', 'chest')),
    up('fit_exercises', ex(IDS.incline, 'Incline Press (Dumbbell)', 'weight_reps', 'dumbbell', 'chest')),
    up('fit_exercises', ex(IDS.row, 'Seated Row (Machine)', 'weight_reps', 'machine', 'upper_back')),
    up('fit_exercises', ex(IDS.curl, 'Bicep Curl (Dumbbell)', 'weight_reps', 'dumbbell', 'biceps')),
    up('fit_exercises', ex(IDS.plank, 'Plank', 'duration', 'none', 'abdominals')),
    up('fit_exercises', ex(IDS.bike, 'Cycling', 'distance_duration', 'none', 'cardio')),
    up('fit_routines', { id: IDS.routine, folder_id: null, title: 'Push A', notes: null, position: 0 }),
    up('fit_routine_exercises', {
      id: IDS.reBench,
      routine_id: IDS.routine,
      exercise_id: IDS.bench,
      alternates: [IDS.incline],
      position: 0,
      superset_group: null,
      rest_seconds: 180,
      notes: null,
      progression: null,
    }),
    up('fit_routine_exercises', {
      id: IDS.reRow,
      routine_id: IDS.routine,
      exercise_id: IDS.row,
      alternates: [],
      position: 1,
      superset_group: 1,
      rest_seconds: null,
      notes: null,
      progression: null,
    }),
    up('fit_routine_exercises', {
      id: IDS.reCurl,
      routine_id: IDS.routine,
      exercise_id: IDS.curl,
      alternates: [],
      position: 2,
      superset_group: 1,
      rest_seconds: 75,
      notes: null,
      progression: null,
    }),
    rset('rs-b1', IDS.reBench, 0, 'normal', 5, 100),
    rset('rs-b2', IDS.reBench, 1, 'normal', 5, 100),
    rset('rs-b3', IDS.reBench, 2, 'failure', 8, 90),
    rset('rs-r1', IDS.reRow, 0, 'normal', 10, 60),
    rset('rs-r2', IDS.reRow, 1, 'normal', 10, 60),
    rset('rs-c1', IDS.reCurl, 0, 'normal', 12, 14),
    rset('rs-c2', IDS.reCurl, 1, 'normal', 12, 14),
    up('fit_settings', {
      id: 'me',
      modules: {},
      unit_weight: 'kg',
      unit_distance: 'km',
      unit_length: 'cm',
      weight_step: 2.5,
      weight_step_unit: 'kg',
      warmup_scheme: null,
      goal_weight_min_kg: null,
      goal_weight_max_kg: null,
      default_rest_seconds: 90,
    }),
  ];
}

/** A finished bench session a week earlier: a warm-up, then 100 × 5, 100 × 5, 90 × 8 (failure). */
export function lastWeeksBench(): LocalWrite[] {
  const up = (table: FitnessTable, row: Record<string, unknown>): LocalWrite => ({
    table,
    op: 'upsert',
    row,
  });
  const set = (id: string, position: number, type: string, weight_kg: number, reps: number) =>
    up('fit_workout_sets', {
      id,
      workout_exercise_id: 'old-we',
      position,
      type,
      weight_kg,
      reps,
      duration_s: null,
      distance_m: null,
      rpe: null,
      rir: null,
      custom_metric: null,
      completed_at: '2026-11-24T08:20:00.000Z',
      target_weight_kg: null,
      target_reps: null,
      target_reason: null,
    });
  return [
    up('fit_workouts', {
      id: 'old-w',
      routine_id: IDS.routine,
      schedule_slot: null,
      title: 'Push A',
      notes: null,
      started_at: '2026-11-24T08:00:00.000Z',
      ended_at: '2026-11-24T09:00:00.000Z',
      local_date: '2026-11-24',
    }),
    up('fit_workout_exercises', {
      id: 'old-we',
      workout_id: 'old-w',
      exercise_id: IDS.bench,
      exercise_title: 'Bench Press (Barbell)',
      substituted_for: null,
      position: 0,
      superset_group: null,
      notes: null,
    }),
    set('old-s0', 0, 'warmup', 20, 10),
    set('old-s1', 1, 'normal', 100, 5),
    set('old-s2', 2, 'normal', 100, 5),
    set('old-s3', 3, 'failure', 90, 8),
  ];
}
