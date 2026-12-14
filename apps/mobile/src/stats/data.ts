import {
  type BodyWeight,
  type LoggedWorkout,
  type StatsContext,
  type StrengthLift,
  type WeekStart,
  type WorkoutPr,
  chronological,
  personalRecords,
  statsContext,
  strengthLiftOf,
} from '@macrotracker/shared';
import { groupWorkouts } from '../workout/derive';
import type { LibraryExercise, WorkoutExerciseRow, WorkoutRow, WorkoutSetRow } from '../workout/types';

/*
 * The statistics' input on the phone: every local workout (the live one too,
 * as the server loads it), the exercise library with archived exercises, and
 * what the phone doesn't hold yet (body weight, sex and birth date), injected.
 * Everything on the Progress tab and the exercise screens is the shared
 * functions (packages/shared/src/fitness: stats.ts, analytics.ts,
 * strength.ts) over this, so it works offline and shows what the server's
 * /fitness/v1/stats/* would.
 */

/**
 * Data from outside the fitness tables. The macro `weights` table and the
 * profile (sex, birth date) aren't on the phone yet, so by default there are
 * none: bodyweight exercises then count no body weight (as the server does
 * with no weigh-in on record) and strength level shows as unavailable. A later
 * phase plugs the real sources in through `StatsSourcesProvider`.
 */
export interface StatsSources {
  bodyWeights: readonly BodyWeight[];
  profile: { sex: string | null; birth_date: string | null } | null;
}

export const NO_SOURCES: StatsSources = { bodyWeights: [], profile: null };

export interface LocalRows {
  workouts: readonly WorkoutRow[];
  exercises: readonly WorkoutExerciseRow[];
  sets: readonly WorkoutSetRow[];
}

export interface StatsData {
  /** Every local workout, oldest first (start instant, then id). */
  workouts: LoggedWorkout[];
  ctx: StatsContext;
  /** The library with archived exercises. */
  exercises: ReadonlyMap<string, LibraryExercise>;
  sources: StatsSources;
  /** Every workout's PRs, worked out once on first use. */
  prs(): Map<string, WorkoutPr[]>;
}

export function statsData(
  rows: LocalRows,
  exercises: ReadonlyMap<string, LibraryExercise>,
  sources: StatsSources = NO_SOURCES,
  weekStart: WeekStart = 'mon',
): StatsData {
  // Oldest first, as the server loads them, so sums add up in the same order.
  const workouts = chronological(groupWorkouts(rows.workouts, rows.exercises, rows.sets));
  const ctx = statsContext({
    exercises: new Map(
      [...exercises].map(([id, e]) => [
        id,
        {
          title: e.title,
          type: e.type,
          primary_muscle: e.primary_muscle,
          secondary_muscles: e.secondary_muscles,
        },
      ]),
    ),
    body_weights: sources.bodyWeights,
    week_start: weekStart,
  });
  let prs: Map<string, WorkoutPr[]> | null = null;
  return {
    workouts,
    ctx,
    exercises,
    sources,
    prs: () => (prs ??= personalRecords(workouts, ctx)),
  };
}

/** The phone's rows: the history plus the live session, if any. */
export function localRows(
  past: LocalRows,
  session: { workout: WorkoutRow; exercises: WorkoutExerciseRow[]; sets: WorkoutSetRow[] } | null,
): LocalRows {
  if (!session) return past;
  return {
    workouts: [...past.workouts, session.workout],
    exercises: [...past.exercises, ...session.exercises],
    sets: [...past.sets, ...session.sets],
  };
}

/** The catalog id the strength standards key on: a catalog exercise's own id, a custom one's `catalog_id`. */
export function liftOf(ex: LibraryExercise | undefined): StrengthLift | null {
  if (!ex) return null;
  return strengthLiftOf(ex.catalog ? ex.catalog.id : (ex.own?.catalog_id ?? null));
}
