import {
  MAX_NESTED_EXERCISES,
  MAX_NESTED_SETS,
  addDays,
  isStatDate,
  type LoggedWorkout,
  type RecordBests,
  type StatsContext,
  personalRecords,
  workoutTotals,
  type Totals,
} from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import { type LivePrs, priorBests, prsLayout, toLogged } from '../workout/derive';
import { diffRows } from '../workout/diff';
import type { PastRows } from '../workout/live';
import { byPosition, exercisesOf, setsOf } from '../workout/session';
import type { Session, WorkoutRow, WorkoutSetRow } from '../workout/types';

/*
 * Editing a past workout. The editor changes a copy of the workout's rows in
 * memory with the live session's own operations (workout/session.ts: add and
 * remove sets and exercises, change values, reorder, supersets), plus the
 * title, notes, date and times here; Save writes the difference through the
 * store in one transaction. PRs and stats are never stored, so they follow
 * the edit by themselves, in this workout and every later one.
 *
 * The limits are the server's for one nested write (30 exercises of 20 sets),
 * so a workout edited here can still be read and replaced over REST.
 */

export const MAX_EXERCISES = MAX_NESTED_EXERCISES;
export const MAX_SETS = MAX_NESTED_SETS;

/** One workout's rows out of the history's. */
export function sessionOf(past: PastRows, workoutId: string): Session | null {
  const workout = past.workouts.find((w) => w.id === workoutId);
  if (!workout) return null;
  const exercises = past.exercises.filter((e) => e.workout_id === workoutId);
  const ids = new Set(exercises.map((e) => e.id));
  return { workout, exercises, sets: past.sets.filter((s) => ids.has(s.workout_exercise_id)) };
}

export const canAddExercise = (s: Session) => s.exercises.length < MAX_EXERCISES;
export const canAddSet = (s: Session, exerciseId: string) => setsOf(s, exerciseId).length < MAX_SETS;

// ── date and times ──

/** The phone's wall clock, injected so tests run in any timezone. */
export interface WallClock {
  /** `YYYY-MM-DD` of an instant. */
  dateOf(ms: number): string;
  /** `HH:MM` (24-hour) of an instant. */
  timeOf(ms: number): string;
  /** The instant of a local date and `HH:MM`. */
  instant(date: string, time: string): number;
}

const pad = (n: number) => String(n).padStart(2, '0');

export const deviceClock: WallClock = {
  dateOf: (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },
  timeOf: (ms) => {
    const d = new Date(ms);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },
  instant: (date, time) => {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    const [hh, mm] = time.split(':').map(Number) as [number, number];
    return new Date(y, m - 1, d, hh, mm).getTime();
  },
};

/** What the date and time fields show. */
export interface WorkoutTimes {
  date: string;
  start: string;
  end: string;
}

export function timesOf(w: WorkoutRow, clock: WallClock): WorkoutTimes {
  const start = Date.parse(w.started_at);
  const end = w.ended_at ? Date.parse(w.ended_at) : start;
  return { date: w.local_date, start: clock.timeOf(start), end: clock.timeOf(end) };
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "7:05" → "07:05"; null when it isn't a 24-hour time. */
export function normalizeTime(text: string): string | null {
  const m = TIME.exec(text.trim());
  return m ? `${pad(Number(m[1]))}:${m[2]}` : null;
}

/** A `YYYY-MM-DD` that names a real day (not 2026-02-30 or 2026-13-01). */
export function isRealDate(date: string): boolean {
  if (!isStatDate(date)) return false;
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * The workout with its date and times changed. The date is the local date
 * (the day it counts toward), the start is on that date, and an end earlier
 * than the start is the next day (a session past midnight). A field left as
 * it was keeps its stored instant to the millisecond. With the start left as
 * it was, the end is on the start's day by the phone's clock now (which can
 * differ from the local date after a timezone change), not on the local date.
 */
export function retime(
  w: WorkoutRow,
  times: WorkoutTimes,
  clock: WallClock,
): { workout: WorkoutRow } | { error: string } {
  const date = times.date.trim();
  if (!isStatDate(date)) return { error: 'Enter the date as YYYY-MM-DD.' };
  if (!isRealDate(date)) return { error: 'That date does not exist.' };
  const start = normalizeTime(times.start);
  const end = normalizeTime(times.end);
  if (!start || !end) return { error: 'Enter times as HH:MM (24-hour).' };
  const was = timesOf(w, clock);
  const sameStart = date === was.date && start === was.start;
  const startMs = sameStart ? Date.parse(w.started_at) : clock.instant(date, start);
  let endMs: number;
  if (sameStart && end === was.end && w.ended_at) endMs = Date.parse(w.ended_at);
  else {
    // The day the start falls on, as the phone tells days now.
    const day = sameStart ? clock.dateOf(startMs) : date;
    endMs = clock.instant(day, end);
    if (endMs < startMs) endMs = clock.instant(addDays(day, 1), end);
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs))
    return { error: 'That date or time does not exist.' };
  return {
    workout: {
      ...w,
      local_date: date,
      started_at: sameStart ? w.started_at : new Date(startMs).toISOString(),
      ended_at:
        w.ended_at && endMs === Date.parse(w.ended_at)
          ? w.ended_at
          : new Date(Math.max(endMs, startMs)).toISOString(),
    },
  };
}

// ── saving ──

const hasValues = (s: WorkoutSetRow) =>
  s.weight_kg !== null ||
  s.reps !== null ||
  s.duration_s !== null ||
  s.distance_m !== null ||
  s.custom_metric !== null;

/**
 * The draft as it will be saved: sets added in this edit with nothing
 * entered are dropped, then exercises added in this edit left with no sets
 * (a stored exercise with no sets stays as it was); positions close up; sets
 * added here count as done at the workout's end. An untouched draft comes
 * back as it was stored (positions apart).
 */
export function finalize(original: Session, draft: Session): Session {
  const had = new Set(original.sets.map((s) => s.id));
  const hadExercise = new Set(original.exercises.map((e) => e.id));
  const doneAt = draft.workout.ended_at ?? draft.workout.started_at;
  const kept = draft.sets.filter((s) => had.has(s.id) || hasValues(s));
  const exercises = exercisesOf({ ...draft, sets: kept }).filter(
    (e) => hadExercise.has(e.id) || kept.some((s) => s.workout_exercise_id === e.id),
  );
  const sets: WorkoutSetRow[] = [];
  for (const e of exercises) {
    byPosition(kept.filter((s) => s.workout_exercise_id === e.id)).forEach((s, i) =>
      sets.push({
        ...s,
        position: i,
        completed_at: s.completed_at ?? (had.has(s.id) ? null : doneAt),
      }),
    );
  }
  const title = draft.workout.title;
  return {
    workout: {
      ...draft.workout,
      title: title === original.workout.title ? title : title.trim() || original.workout.title,
    },
    exercises: exercises.map((e, i) => ({ ...e, position: i })),
    sets,
  };
}

/** Why the draft can't be saved, or null. */
export function checkDraft(s: Session): string | null {
  if (s.exercises.length > MAX_EXERCISES) return `A workout holds at most ${MAX_EXERCISES} exercises.`;
  for (const e of s.exercises) {
    if (setsOf(s, e.id).length > MAX_SETS) return `${e.exercise_title} has more than ${MAX_SETS} sets.`;
  }
  return null;
}

/** The writes that save the draft (nothing for an unchanged workout). */
export function saveWrites(original: Session, draft: Session): LocalWrite[] {
  const next = finalize(original, draft);
  const w = diffRows('fit_workouts', [original.workout], [next.workout]);
  const e = diffRows('fit_workout_exercises', original.exercises, next.exercises);
  const s = diffRows('fit_workout_sets', original.sets, next.sets);
  return [...s.deletes, ...e.deletes, ...w.upserts, ...e.upserts, ...s.upserts];
}

/**
 * Whether saving the draft would change anything the user did. Compared with
 * the stored workout put through the same normalization, so a workout stored
 * with gaps in its positions doesn't look edited when only opened.
 */
export function isEdited(original: Session, draft: Session): boolean {
  const base = finalize(original, original);
  const next = finalize(original, draft);
  return [
    diffRows('fit_workouts', [base.workout], [next.workout]),
    diffRows('fit_workout_exercises', base.exercises, next.exercises),
    diffRows('fit_workout_sets', base.sets, next.sets),
  ].some((d) => d.upserts.length + d.deletes.length > 0);
}

/** Deleting the workout: its sets, exercises and itself. */
export function deleteWrites(s: Session): LocalWrite[] {
  return [
    ...s.sets.map((x): LocalWrite => ({ table: 'fit_workout_sets', op: 'delete', id: x.id })),
    ...s.exercises.map((e): LocalWrite => ({ table: 'fit_workout_exercises', op: 'delete', id: e.id })),
    { table: 'fit_workouts', op: 'delete', id: s.workout.id },
  ];
}

// ── what the detail and editor show ──

/** A past workout's totals (every set counts, done or not: it's over). */
export function pastTotals(s: Session, ctx: StatsContext): Totals {
  return workoutTotals(toLogged(s.workout, s.exercises, s.sets), ctx);
}

/**
 * The PRs of a past workout (or the draft of one), judged against the
 * finished workouts that started before it. `prior` can be passed when
 * judging many drafts of the same workout.
 */
export function pastPrs(
  s: Session,
  history: readonly LoggedWorkout[],
  ctx: StatsContext,
  prior: RecordBests = priorBests(s, history, ctx),
): LivePrs {
  const logged = toLogged(s.workout, s.exercises, s.sets);
  return prsLayout(s, personalRecords([logged], ctx, prior).get(s.workout.id) ?? []);
}
