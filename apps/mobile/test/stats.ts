import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BodyWeight, ExerciseInfo, LoggedWorkout, WeekStart } from '@macrotracker/shared';
import type { LocalWrite } from '../src/sync/types';

/*
 * The statistics' golden history (fixtures/fitness/stats/input.json, the one
 * packages/shared/test/fitness-golden.test.ts pins) as the phone's synced
 * rows, and the golden outputs (expected.json).
 */

const dir = join(__dirname, '../../../fixtures/fitness/stats');

export const input = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8')) as {
  exercises: Record<string, ExerciseInfo>;
  body_weights: BodyWeight[];
  profile: { sex: string | null; birth_date: string | null };
  query: { today: string; now: string; from: string; to: string };
  workouts: LoggedWorkout[];
};

export const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Record<
  WeekStart,
  Record<string, unknown>
>;

/** The strength standards key on catalog ids: the fixture's lifts are custom exercises pointing at them. */
const CATALOG_ID: Record<string, string> = {
  bench: 'Barbell_Bench_Press_-_Medium_Grip',
  squat: 'Barbell_Squat',
  deadlift: 'Barbell_Deadlift',
};

/** The fixture as the rows the app writes (its exercises as custom ones; `ghost` stays unknown). */
export function fixtureWrites(): LocalWrite[] {
  const out: LocalWrite[] = [];
  for (const [id, e] of Object.entries(input.exercises)) {
    out.push({
      table: 'fit_exercises',
      op: 'upsert',
      row: {
        id,
        title: e.title,
        type: e.type,
        equipment: 'barbell',
        primary_muscle: e.primary_muscle,
        secondary_muscles: [...e.secondary_muscles],
        aliases: [],
        notes: null,
        pinned_note: null,
        warmup_scheme: null,
        source: 'custom',
        catalog_id: CATALOG_ID[id] ?? null,
        archived: false,
      },
    });
  }
  for (const w of input.workouts) {
    out.push({
      table: 'fit_workouts',
      op: 'upsert',
      row: {
        id: w.id,
        routine_id: null,
        schedule_slot: null,
        title: w.title,
        notes: null,
        started_at: w.started_at,
        ended_at: w.ended_at,
        local_date: w.local_date,
      },
    });
    w.exercises.forEach((e, i) => {
      const weId = `${w.id}-e${i}`;
      out.push({
        table: 'fit_workout_exercises',
        op: 'upsert',
        row: {
          id: weId,
          workout_id: w.id,
          exercise_id: e.exercise_id,
          exercise_title: e.title,
          substituted_for: null,
          position: e.position,
          superset_group: null,
          notes: null,
        },
      });
      for (const s of e.sets) {
        out.push({
          table: 'fit_workout_sets',
          op: 'upsert',
          row: {
            id: s.id,
            workout_exercise_id: weId,
            position: s.position,
            type: s.type,
            weight_kg: s.weight_kg,
            reps: s.reps,
            duration_s: s.duration_s,
            distance_m: s.distance_m,
            rpe: s.rpe ?? null,
            rir: s.rir ?? null,
            custom_metric: null,
            completed_at: w.ended_at,
            target_weight_kg: null,
            target_reps: null,
            target_reason: null,
          },
        });
      }
    });
  }
  return out;
}
