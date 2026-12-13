import { yearsBetween } from './dates.js';
import { exerciseSessions, type LoggedWorkout, type StatsContext } from './stats.js';

/**
 * Strength level for the squat, bench press and deadlift: the best e1RM
 * against bodyweight multiples per level.
 *
 * The standards are our own round numbers (commonly quoted rules of thumb
 * such as "a bodyweight bench, a 1.5× squat, a 2× deadlift"), not a copy of
 * any published or proprietary table, and not a ranking against other
 * users: the label is a "standard". From age 40 the multiples ease by 1% a
 * year, down to 60% of the base.
 */

export const STRENGTH_LIFTS = ['squat', 'bench', 'deadlift'] as const;
export type StrengthLift = (typeof STRENGTH_LIFTS)[number];

export const STRENGTH_LEVELS = ['beginner', 'novice', 'intermediate', 'advanced', 'elite'] as const;
export type StrengthLevel = (typeof STRENGTH_LEVELS)[number];

export const STRENGTH_SEXES = ['male', 'female'] as const;
export type StrengthSex = (typeof STRENGTH_SEXES)[number];

/** One-rep max as a multiple of body weight, for each level in STRENGTH_LEVELS. */
export const STRENGTH_STANDARDS: Record<StrengthSex, Record<StrengthLift, readonly number[]>> = {
  male: {
    squat: [0.75, 1.25, 1.5, 2, 2.5],
    bench: [0.5, 0.75, 1, 1.5, 2],
    deadlift: [1, 1.5, 2, 2.5, 3],
  },
  female: {
    squat: [0.5, 0.75, 1, 1.5, 2],
    bench: [0.25, 0.5, 0.75, 1, 1.25],
    deadlift: [0.5, 1, 1.25, 1.75, 2.25],
  },
};

/** Catalog exercises the standards apply to (custom exercises count through their `catalog_id`). */
export const STRENGTH_EXERCISES: Readonly<Record<string, StrengthLift>> = {
  Barbell_Squat: 'squat',
  Barbell_Full_Squat: 'squat',
  'Barbell_Bench_Press_-_Medium_Grip': 'bench',
  'Bench_Press_-_Powerlifting': 'bench',
  Barbell_Deadlift: 'deadlift',
};

export const strengthLiftOf = (catalogId: string | null | undefined): StrengthLift | null =>
  (catalogId && Object.hasOwn(STRENGTH_EXERCISES, catalogId) ? STRENGTH_EXERCISES[catalogId] : null) ?? null;

/** The multiples' scale at an age: 1 before 40, then 1% less a year, never under 0.6. */
export const ageFactor = (age: number | null): number =>
  age === null || age < 40 ? 1 : Math.max(0.6, 1 - 0.01 * (age - 40));

export interface StrengthResult {
  lift: StrengthLift | null;
  /** The best e1RM (Epley) on record, with the workout it came from. */
  best: { e1rm_kg: number; workout_id: string; local_date: string } | null;
  /** On the best lift's date. */
  body_weight_kg: number | null;
  sex: StrengthSex | null;
  /** On the best lift's date. */
  age: number | null;
  /** best e1RM / body weight; null for exercises without a standard. */
  ratio: number | null;
  /** The highest level reached; null below beginner or when it can't be judged. */
  level: StrengthLevel | null;
  /** Each level's one-rep max in kg for this body weight, sex and age; empty when it can't be judged. */
  thresholds: { level: StrengthLevel; kg: number }[];
  /** The next level up and what it takes; null at elite or when it can't be judged. */
  next: { level: StrengthLevel; kg: number } | null;
}

/**
 * The strength level of `exerciseId` (lift given by the caller from the
 * exercise's catalog id). Needs a weigh-in and the profile's sex; age is
 * optional (no easing without a birth date).
 */
export function strengthLevel(
  exerciseId: string,
  lift: StrengthLift | null,
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  profile: { sex: string | null; birth_date: string | null },
): StrengthResult {
  let best: StrengthResult['best'] = null;
  for (const s of exerciseSessions(exerciseId, workouts, ctx)) {
    const e = s.bests.e1rm?.value;
    if (e !== undefined && (best === null || e > best.e1rm_kg)) {
      best = { e1rm_kg: e, workout_id: s.workout.id, local_date: s.workout.local_date };
    }
  }
  const sex = (STRENGTH_SEXES as readonly string[]).includes(profile.sex ?? '')
    ? (profile.sex as StrengthSex)
    : null;
  const bodyWeight = best ? ctx.bodyWeightOn(best.local_date) : null;
  const age = best && profile.birth_date ? yearsBetween(profile.birth_date, best.local_date) : null;
  const empty: StrengthResult = {
    lift,
    best,
    body_weight_kg: bodyWeight,
    sex,
    age,
    ratio: lift && best && bodyWeight ? best.e1rm_kg / bodyWeight : null,
    level: null,
    thresholds: [],
    next: null,
  };
  if (!lift || !sex || !bodyWeight || !best) return empty;
  const factor = ageFactor(age);
  const thresholds = STRENGTH_LEVELS.map((level, i) => ({
    level,
    kg: STRENGTH_STANDARDS[sex][lift][i]! * factor * bodyWeight,
  }));
  const reached = thresholds.filter((t) => best.e1rm_kg >= t.kg);
  return {
    ...empty,
    thresholds,
    level: reached.at(-1)?.level ?? null,
    next: thresholds[reached.length] ?? null,
  };
}
