import type { SetType } from './enums.js';

/**
 * Training statistics derived from logged sets. Pure: no I/O and no clock, so
 * the server, the web app and the mobile app (offline) get the same answers.
 * Records are never stored; they're always derived from the sets.
 */

/** A logged set, as far as the statistics care. */
export interface StatSet {
  type: SetType;
  position: number;
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

export interface StatExercise<S extends StatSet = StatSet> {
  exercise_id: string;
  position: number;
  sets: S[];
}

export interface StatWorkout<S extends StatSet = StatSet> {
  id: string;
  /** UTC instant (ISO-8601 with an offset). */
  started_at: string;
  /** Null while the session is live: live sessions are never "previous". */
  ended_at: string | null;
  exercises: StatExercise<S>[];
}

/** What the "Previous" column shows for a set: the same set from last time. */
export interface PreviousSet {
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

const byPosition = <T extends { position: number }>(xs: readonly T[]) =>
  [...xs].sort((a, b) => a.position - b.position);

/** Orders workouts by start instant, then id, so equal starts still have one order. */
function earlier(a: Pick<StatWorkout, 'id' | 'started_at'>, b: Pick<StatWorkout, 'id' | 'started_at'>) {
  const ta = Date.parse(a.started_at);
  const tb = Date.parse(b.started_at);
  return ta !== tb ? ta < tb : a.id < b.id;
}

/** Every set of `exerciseId` in a workout, in exercise then set order (an exercise can appear twice). */
function setsOf<S extends StatSet>(w: StatWorkout<S>, exerciseId: string): S[] {
  return byPosition(w.exercises)
    .filter((e) => e.exercise_id === exerciseId)
    .flatMap((e) => byPosition(e.sets));
}

/**
 * The last completed workout before `current` that contains `exerciseId`, or
 * null. "Before" is by start instant (ties broken by id); `current` itself
 * and live sessions never count.
 */
export function lastCompletedWith<W extends StatWorkout>(
  exerciseId: string,
  current: Pick<StatWorkout, 'id' | 'started_at'>,
  history: readonly W[],
): W | null {
  let best: W | null = null;
  for (const w of history) {
    if (w.id === current.id || w.ended_at === null || !earlier(w, current)) continue;
    if (!w.exercises.some((e) => e.exercise_id === exerciseId)) continue;
    if (best === null || earlier(best, w)) best = w;
  }
  return best;
}

/**
 * The "Previous" value of every set in `current`: for each exercise, the
 * same set from the last completed workout containing that exercise.
 * Positions count per set type, so the second warm-up lines up with the
 * second warm-up and the first working set with the first working set.
 *
 * An exercise done twice in one workout is counted as one run of sets, on
 * both sides, so its second block continues where the first left off.
 *
 * The result runs parallel to `current.exercises` and their `sets`, both in
 * position order; null where there's nothing to show ("–").
 */
export function previousSets(
  current: StatWorkout,
  history: readonly StatWorkout[],
): (PreviousSet | null)[][] {
  const counts = new Map<string, Map<SetType, number>>();
  return byPosition(current.exercises).map((ex) => {
    const last = lastCompletedWith(ex.exercise_id, current, history);
    const before = last ? setsOf(last, ex.exercise_id) : [];
    const seen = counts.get(ex.exercise_id) ?? new Map<SetType, number>();
    counts.set(ex.exercise_id, seen);
    return byPosition(ex.sets).map((set) => {
      const nth = seen.get(set.type) ?? 0;
      seen.set(set.type, nth + 1);
      const prev = before.filter((p) => p.type === set.type)[nth];
      return prev
        ? {
            weight_kg: prev.weight_kg,
            reps: prev.reps,
            duration_s: prev.duration_s,
            distance_m: prev.distance_m,
          }
        : null;
    });
  });
}
