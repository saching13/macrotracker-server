import { exercisesOf, setsOf } from './session';
import type { Session } from './types';

/*
 * The rest timer is a stored end time, not a ticking counter: what's left is
 * always `endsAt - now`, so it's right after the screen was locked, the app
 * was in the background, or the phone killed it (the end time is kept in the
 * device's local state, and a local notification scheduled for it fires
 * without the app).
 */

export interface RestTimer {
  workoutId: string;
  /** The set whose completion started it. */
  setId: string;
  /** Device clock, ms. */
  startedAt: number;
  endsAt: number;
}

export const REST_STEP_SECONDS = 15;

export function startRest(workoutId: string, setId: string, seconds: number, now: number): RestTimer {
  return { workoutId, setId, startedAt: now, endsAt: now + seconds * 1000 };
}

/** Whole seconds left (0 once it's over). */
export const restRemaining = (t: RestTimer, now: number) => Math.max(0, Math.ceil((t.endsAt - now) / 1000));

export const restDone = (t: RestTimer, now: number) => now >= t.endsAt;

/** ±15 s; never ends before now. */
export function adjustRest(t: RestTimer, seconds: number, now: number): RestTimer {
  return { ...t, endsAt: Math.max(now, t.endsAt + seconds * 1000) };
}

/** 0–1, how far through it is (for a progress bar). */
export function restProgress(t: RestTimer, now: number): number {
  const total = t.endsAt - t.startedAt;
  return total <= 0 ? 1 : Math.min(1, Math.max(0, (now - t.startedAt) / total));
}

/**
 * How long to rest after completing `setId`, or null for no rest. In a
 * superset the rest runs after the last exercise of the round: no rest while
 * a later exercise in the group still has a set to do. The rest is the
 * exercise's own (`restFor`, from its routine), else the default.
 */
export function restAfter(
  s: Session,
  setId: string,
  restFor: (workoutExerciseId: string) => number | null,
  defaultSeconds: number,
): number | null {
  const set = s.sets.find((x) => x.id === setId);
  if (!set) return null;
  const order = exercisesOf(s);
  const ex = order.find((e) => e.id === set.workout_exercise_id);
  if (!ex) return null;
  if (ex.superset_group !== null) {
    const i = order.indexOf(ex);
    const laterInGroup = order.slice(i + 1).filter((e) => e.superset_group === ex.superset_group);
    const pending = laterInGroup.some((e) => setsOf(s, e.id).some((x) => x.completed_at === null));
    if (pending) return null;
  }
  const seconds = restFor(ex.id) ?? defaultSeconds;
  return seconds > 0 ? seconds : null;
}
