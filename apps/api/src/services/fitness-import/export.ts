// The CSV exports: workouts (one row per set, Hevy's columns plus ours) and
// body data (one row per date). Pure: built from the JSON export's rows.
import {
  BODY_CSV_COLUMNS,
  CIRCUMFERENCES,
  WORKOUT_CSV_COLUMNS,
  type FitnessExport,
} from '@macrotracker/shared';
import { metersToKm } from '@macrotracker/shared/units';
import { formatCsv } from './common.js';

type Tables = FitnessExport['tables'];

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = out.get(k);
    if (list) list.push(x);
    else out.set(k, [x]);
  }
  return out;
}

const order = <T extends { position: number; id: string }>(xs: T[]) =>
  [...xs].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Workouts oldest first; within one, exercises and sets in order. A workout with no sets still gets a row. */
export function workoutsCsv(
  t: Pick<Tables, 'fit_workouts' | 'fit_workout_exercises' | 'fit_workout_sets'>,
): string {
  const exercisesOf = groupBy(t.fit_workout_exercises, (e) => e.workout_id);
  const setsOf = groupBy(t.fit_workout_sets, (x) => x.workout_exercise_id);
  const workouts = [...t.fit_workouts].sort(
    (a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || (a.id < b.id ? -1 : 1),
  );
  const rows: Record<string, unknown>[] = [];
  for (const w of workouts) {
    const base = {
      title: w.title,
      start_time: w.started_at,
      end_time: w.ended_at,
      description: w.notes,
      local_date: w.local_date,
      routine_id: w.routine_id,
      workout_id: w.id,
    };
    const exercises = order(exercisesOf.get(w.id) ?? []);
    if (exercises.length === 0) rows.push(base);
    for (const e of exercises) {
      const ex = {
        ...base,
        exercise_title: e.exercise_title,
        superset_id: e.superset_group,
        exercise_notes: e.notes,
        workout_exercise_id: e.id,
        exercise_id: e.exercise_id,
      };
      const sets = order(setsOf.get(e.id) ?? []);
      if (sets.length === 0) rows.push(ex);
      for (const x of sets) {
        rows.push({
          ...ex,
          set_index: x.position,
          set_type: x.type,
          weight_kg: x.weight_kg,
          reps: x.reps,
          distance_km: x.distance_m === null ? null : metersToKm(x.distance_m),
          duration_seconds: x.duration_s,
          rpe: x.rpe,
          rir: x.rir,
          custom_metric: x.custom_metric,
          set_id: x.id,
        });
      }
    }
  }
  return formatCsv(WORKOUT_CSV_COLUMNS, rows);
}

/**
 * Body data by date: the day's measurement (its most recently changed row,
 * as REST reads it) and the day's weigh-in from the macro diary (the last
 * one logged that day).
 */
export function bodyCsv(
  measurements: Tables['fit_body_measurements'],
  weights: { date: string; weight_kg: number }[],
): string {
  const byDate = new Map<string, Record<string, unknown>>();
  const at = (date: string) => {
    let r = byDate.get(date);
    if (!r) byDate.set(date, (r = { date }));
    return r;
  };
  for (const w of weights) at(w.date).weight_kg = w.weight_kg;
  for (const m of measurements) {
    const r = at(m.date);
    r.bf_percent = m.bf_percent;
    r.lean_mass_kg = m.lean_mass_kg;
    for (const c of CIRCUMFERENCES) r[c] = m[c];
  }
  return formatCsv(
    BODY_CSV_COLUMNS,
    [...byDate.values()].sort((a, b) => (String(a.date) < String(b.date) ? -1 : 1)),
  );
}
