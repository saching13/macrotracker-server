import type { Progression } from '../sync/fitness-rows.js';
import { displayToKg, kgToDisplay } from '../units.js';
import type { SetType, WeightUnit } from './enums.js';
import type { StatSet, StatWorkout } from './stats.js';
import { roundToStep, stepIn, type RoundingStep } from './warmup.js';

/**
 * The progression engine (the plan's "Progression engine", an idea from
 * openGym). Pure: a routine exercise's plan and rule, the exercise's recent
 * sessions and the user's units in; one target per planned set out, each with
 * a reason in the user's unit ("+2.5 kg: hit 3×8 last time", "deload −10%:
 * stalled 3×"). No clock, no I/O: the server (`routines/:id/start`, MCP) and
 * the mobile app (its `TargetFn`) call the same function with their own data.
 *
 * Definitions:
 * - Working sets are every planned set but warm-ups. Warm-ups never progress:
 *   they keep the routine's values.
 * - The n-th working set of the plan lines up with the n-th working set the
 *   exercise had last time (the last working set when fewer were done).
 * - "Last time" is the newest completed workout (ended) holding the exercise,
 *   started before the session being planned.
 * - A session's goal for a set is the target it carried (`target_weight_kg`,
 *   `target_reps`, stored when the session was planned); without one, the
 *   rule's default: the top of the rep range (`linear`, `greyskull`), the
 *   bottom (`double`, `triple`), and for `time` the routine's duration, else
 *   what the same set lasted the session before. A session hits when every
 *   planned working set was done and reached its goal; otherwise it's a miss.
 *   Missed reps never add weight.
 * - Stalls are the misses in a row, newest first, at the weight last used
 *   (the heaviest working set): a deload or any other change of weight starts
 *   the count again. At `stall_limit` stalls the weight (`time`: the duration)
 *   drops by `deload_percent`.
 * - Weights move in the user's unit: the increment keeps its own unit (+5 lb
 *   stays +5 lb for a lb user; a kg increment is converted through units.ts),
 *   the result rounds to the user's step, and a success always moves at least
 *   one step. The target is stored in kg.
 *
 * Rules:
 * - none (no progression): the routine's weight and reps; without a routine
 *   weight, last time's.
 * - `linear`: hit → +increment; miss → same weight; stalled → deload.
 * - `greyskull`: `linear`, with the last working set as many reps as possible;
 *   twice the goal reps on it doubles the increment.
 * - `double`: reps climb by one per set each session up to the top of the
 *   range; when every working set reaches the top, +increment and back to the
 *   bottom of the range.
 * - `triple`: `double`, set by set: a set that reaches the top moves up on its
 *   own while the others keep building reps.
 * - `time`: hit → +increment seconds on every working set; stalled → deload
 *   the duration. Weights stay as last time.
 */

/** The reason a target taken straight from the routine carries (the mobile app's `ROUTINE_TARGET_REASON`). */
export const ROUTINE_TARGET_REASON = 'Routine target';
/** The reason when the target repeats last time's values (no progression rule, no routine weight). */
export const LAST_TIME_REASON = 'Same as last time';

/** A planned set: a routine set (fit_routine_sets), in position order. */
export interface PlannedSet {
  type: SetType;
  reps_min: number | null;
  reps_max: number | null;
  weight_kg: number | null;
  duration_s: number | null;
}

/** A logged set, with the target it was planned with when there was one (fit_workout_sets). */
export interface ProgressionSet extends StatSet {
  target_weight_kg?: number | null;
  target_reps?: number | null;
}

/** A logged workout as the engine reads it (a `LoggedWorkout` fits). */
export type ProgressionWorkout = StatWorkout<ProgressionSet>;

export interface ProgressionPrefs {
  /** The user's weight unit: increments, rounding and reasons use it. */
  unit: WeightUnit;
  /** The rounding step (fit_settings.weight_step and its unit). */
  step: RoundingStep;
}

export interface TargetInput {
  routineExercise: { exercise_id: string; progression: Progression | null };
  /** The routine exercise's sets, in position order. */
  routineSets: readonly PlannedSet[];
  /** Workouts to look back on: any order, any exercises; only completed ones holding this exercise count. */
  history: readonly ProgressionWorkout[];
  prefs: ProgressionPrefs;
  /** The session being planned: only workouts that started before it count. Default: every completed one. */
  before?: { id: string; started_at: string };
}

/** One planned set's target. */
export interface SetTarget {
  weight_kg: number | null;
  reps: number | null;
  /** Seconds, for the `time` rule and timed routine sets. */
  duration_s: number | null;
  reason: string | null;
}

const EPS = 1e-6;

/** 2.5, 5, 0.25 (no float noise, no trailing zeros). */
const num = (x: number) => String(Number(x.toFixed(2)));

const isWorking = (s: { type: SetType }) => s.type !== 'warmup';

const byPosition = <T extends { position: number }>(xs: readonly T[]) =>
  [...xs].sort((a, b) => a.position - b.position);

/** Orders workouts by start instant, then id (as `stats.ts`). */
function earlier(a: { id: string; started_at: string }, b: { id: string; started_at: string }) {
  const ta = Date.parse(a.started_at);
  const tb = Date.parse(b.started_at);
  return ta !== tb ? ta < tb : a.id < b.id;
}

/** The exercise's completed sessions before `before`, newest first: each its working sets, in order. */
export function recentSessions(
  exerciseId: string,
  history: readonly ProgressionWorkout[],
  before?: { id: string; started_at: string },
): ProgressionSet[][] {
  return history
    .filter(
      (w) =>
        w.ended_at !== null &&
        w.id !== before?.id &&
        (!before || earlier(w, before)) &&
        w.exercises.some((e) => e.exercise_id === exerciseId),
    )
    .sort((a, b) => (earlier(a, b) ? 1 : -1))
    .map((w) =>
      byPosition(w.exercises)
        .filter((e) => e.exercise_id === exerciseId)
        .flatMap((e) => byPosition(e.sets))
        .filter(isWorking),
    );
}

/** "3×8", or "8/8/7" when the reps differ; "–" with nothing to show. */
function repsSummary(reps: readonly (number | null)[]): string {
  const xs = reps.map((r) => (r === null ? '–' : num(r)));
  if (xs.length === 0) return '–';
  return xs.every((x) => x === xs[0]) ? `${xs.length}×${xs[0]}` : xs.join('/');
}

/** "3×60 s", or "60/60/45 s". */
const secondsSummary = (ds: readonly (number | null)[]) => `${repsSummary(ds)} s`;

/** The n-th working set of a session, else its last one. */
const matching = (session: readonly ProgressionSet[], n: number): ProgressionSet | undefined =>
  session[n] ?? session.at(-1);

const topWeight = (session: readonly ProgressionSet[]): number | null =>
  session.reduce<number | null>(
    (m, s) => (s.weight_kg === null ? m : m === null ? s.weight_kg : Math.max(m, s.weight_kg)),
    null,
  );

const sameWeight = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.abs(a - b) < EPS;

type Rule = Progression['rule'];

/** The rep goal a session had for a planned set, when it carried no target. */
function defaultRepGoal(rule: Rule, plan: PlannedSet): number | null {
  if (rule === 'double' || rule === 'triple') return plan.reps_min ?? plan.reps_max;
  return plan.reps_max ?? plan.reps_min;
}

/**
 * Whether `session` (with `older`, the one before it, for timed goals) hit
 * every planned working set's goal.
 */
function hit(
  rule: Rule,
  plan: readonly PlannedSet[],
  session: readonly ProgressionSet[],
  older: readonly ProgressionSet[] | undefined,
): boolean {
  return plan.every((p, n) => {
    const s = session[n];
    if (!s) return false;
    if (rule === 'time') {
      const goal = p.duration_s ?? older?.[n]?.duration_s ?? null;
      return goal === null || (s.duration_s ?? 0) >= goal - EPS;
    }
    const goalWeight = s.target_weight_kg ?? null;
    if (goalWeight !== null && (s.weight_kg ?? 0) < goalWeight - EPS) return false;
    const goalReps = s.target_reps ?? defaultRepGoal(rule, p);
    return goalReps === null || (s.reps ?? 0) >= goalReps;
  });
}

/** Misses in a row, newest first, at the newest session's weight. */
export function stallCount(
  rule: Rule,
  plan: readonly PlannedSet[],
  sessions: readonly (readonly ProgressionSet[])[],
): number {
  const working = plan.filter(isWorking);
  const weight = sessions[0] ? topWeight(sessions[0]) : null;
  let n = 0;
  for (const [i, s] of sessions.entries()) {
    if (hit(rule, working, s, sessions[i + 1])) break;
    if (!sameWeight(topWeight(s), weight)) break;
    n++;
  }
  return n;
}

/** Display ↔ kg in the user's unit, rounded to their step. */
function weights(prefs: ProgressionPrefs) {
  const step = stepIn(prefs.unit, prefs.step);
  const show = (kg: number) => kgToDisplay(kg, prefs.unit);
  const round = (display: number) => roundToStep(display, step);
  return {
    unit: prefs.unit,
    show,
    /** `kg` plus `increment` (in its own unit), at least one step up; [kg, the change shown]. */
    up(kg: number, increment: number, incrementUnit: Progression['increment_unit']): [number, number] {
      const base = round(show(kg));
      const inc =
        incrementUnit === 's'
          ? step
          : incrementUnit === prefs.unit
            ? increment
            : kgToDisplay(displayToKg(increment, incrementUnit), prefs.unit);
      let next = round(base + inc);
      if (next <= base + EPS) next = round(base + step);
      return [displayToKg(next, prefs.unit), next - base];
    },
    /** `kg` less `percent`, rounded. */
    down(kg: number, percent: number): number {
      return displayToKg(Math.max(0, round(show(kg) * (1 - percent / 100))), prefs.unit);
    },
  };
}

/** The routine's own values for a planned set. */
function routineTarget(p: PlannedSet, reps: number | null): SetTarget {
  const any = p.weight_kg !== null || reps !== null || p.duration_s !== null;
  return {
    weight_kg: p.weight_kg,
    reps,
    duration_s: p.duration_s,
    reason: any ? ROUTINE_TARGET_REASON : null,
  };
}

/** One target per routine set, in the same order. */
export function progressionTargets(input: TargetInput): SetTarget[] {
  const { routineSets: plan, prefs } = input;
  const rule = input.routineExercise.progression;
  const sessions = recentSessions(input.routineExercise.exercise_id, input.history, input.before);
  const last = sessions[0];
  const working = plan.filter(isWorking);

  // Warm-ups keep the routine's values; so does everything the first time.
  const fixed = (p: PlannedSet) =>
    routineTarget(
      p,
      rule && (rule.rule === 'double' || rule.rule === 'triple')
        ? (p.reps_min ?? p.reps_max)
        : (p.reps_max ?? p.reps_min),
    );
  if (!last || last.length === 0) return plan.map(fixed);

  if (!rule) {
    let n = 0;
    return plan.map((p) => {
      if (!isWorking(p)) return fixed(p);
      const prev = matching(last, n++);
      const reps = p.reps_max ?? p.reps_min;
      if (p.weight_kg !== null || !prev) return routineTarget(p, reps);
      return {
        weight_kg: prev.weight_kg,
        reps: reps ?? prev.reps,
        duration_s: p.duration_s ?? prev.duration_s,
        reason: LAST_TIME_REASON,
      };
    });
  }

  const w = weights(prefs);
  const success = hit(rule.rule, working, last, sessions[1]);
  const stalls = success ? 0 : stallCount(rule.rule, plan, sessions);
  const deload = !success && stalls >= rule.stall_limit;
  const deloadReason = `deload −${num(rule.deload_percent)}%: stalled ${stalls}×`;
  const missReason = (goal: string) =>
    `same ${rule.rule === 'time' ? 'time' : 'weight'}: missed ${goal} last time (stall ${stalls} of ${rule.stall_limit})`;
  const goals = working.map((p, n) => matching(last, n)?.target_reps ?? defaultRepGoal(rule.rule, p));

  // The weight a working set moves from, and the target for it.
  const lastWeight = (n: number, p: PlannedSet) => matching(last, n)?.weight_kg ?? p.weight_kg;
  const weightTarget = (kg: number | null, how: 'up' | 'same' | 'down', inc = rule.increment) =>
    kg === null
      ? { kg: null, shown: null }
      : how === 'up'
        ? (([k, d]) => ({ kg: k, shown: d }))(w.up(kg, inc, rule.increment_unit))
        : { kg: how === 'down' ? w.down(kg, rule.deload_percent) : kg, shown: null };
  const plus = (shown: number | null) => (shown === null ? '' : `+${num(shown)} ${w.unit}: `);

  let n = -1;
  return plan.map((p): SetTarget => {
    if (!isWorking(p)) return fixed(p);
    n++;
    const prev = matching(last, n);
    const from = lastWeight(n, p);

    switch (rule.rule) {
      case 'time': {
        const d = prev?.duration_s ?? p.duration_s;
        const held = secondsSummary(last.map((s) => s.duration_s));
        if (d === null) return { ...routineTarget(p, p.reps_max ?? p.reps_min), weight_kg: from };
        const reps = p.reps_max ?? p.reps_min;
        if (deload) {
          const next = Math.max(0, Math.round(d * (1 - rule.deload_percent / 100)));
          return { weight_kg: from, reps, duration_s: next, reason: deloadReason };
        }
        if (!success) {
          const goal = secondsSummary(
            working.map((q, i) => q.duration_s ?? sessions[1]?.[i]?.duration_s ?? null),
          );
          return { weight_kg: from, reps, duration_s: d, reason: missReason(goal) };
        }
        // Seconds, whatever unit the increment was saved with.
        const inc = rule.increment;
        return {
          weight_kg: from,
          reps,
          duration_s: d + inc,
          reason: `+${num(inc)} s: held ${held} last time`,
        };
      }

      case 'linear':
      case 'greyskull': {
        const goal = p.reps_max ?? p.reps_min ?? prev?.reps ?? null;
        if (deload) {
          return {
            weight_kg: weightTarget(from, 'down').kg,
            reps: goal,
            duration_s: p.duration_s,
            reason: deloadReason,
          };
        }
        if (!success) {
          return {
            weight_kg: from,
            reps: goal,
            duration_s: p.duration_s,
            reason: missReason(repsSummary(goals)),
          };
        }
        // Greyskull: the last set is as many reps as possible, and twice the goal on it doubles the jump.
        const amrap = rule.rule === 'greyskull' ? (last.at(-1)?.reps ?? null) : null;
        const amrapGoal = goals.at(-1) ?? null;
        const doubled = amrap !== null && amrapGoal !== null && amrapGoal > 0 && amrap >= 2 * amrapGoal;
        const t = weightTarget(from, 'up', doubled ? 2 * rule.increment : rule.increment);
        let reason = `${plus(t.shown)}hit ${repsSummary(last.slice(0, working.length).map((s) => s.reps))} last time`;
        if (doubled) reason += `, ${amrap} reps on the last set`;
        if (rule.rule === 'greyskull' && n === working.length - 1) reason += '; as many reps as possible';
        return { weight_kg: t.kg, reps: goal, duration_s: p.duration_s, reason };
      }

      case 'double':
      case 'triple': {
        const min = p.reps_min ?? p.reps_max;
        const max = p.reps_max ?? p.reps_min;
        const range = min === null ? '' : min === max ? ` (${min})` : ` (${min}–${max})`;
        if (deload) {
          return {
            weight_kg: weightTarget(from, 'down').kg,
            reps: min,
            duration_s: p.duration_s,
            reason: deloadReason,
          };
        }
        const atTop = (s: ProgressionSet | undefined) =>
          max !== null && s !== undefined && (s.reps ?? 0) >= max;
        // Double: the whole exercise moves up once every set reaches the top; triple: each set on its own.
        const moveUp = rule.rule === 'double' ? working.every((_, i) => atTop(last[i])) : atTop(last[n]);
        if (moveUp) {
          const t = weightTarget(from, 'up');
          const did =
            rule.rule === 'double'
              ? repsSummary(last.slice(0, working.length).map((s) => s.reps))
              : `${prev?.reps ?? '–'}`;
          return {
            weight_kg: t.kg,
            reps: min,
            duration_s: p.duration_s,
            reason: `${plus(t.shown)}hit ${did} last time; back to ${min ?? '–'} reps`,
          };
        }
        if (!success) {
          // The goal it missed, again.
          return {
            weight_kg: from,
            reps: prev?.target_reps ?? (min === null ? (prev?.reps ?? null) : Math.max(prev?.reps ?? 0, min)),
            duration_s: p.duration_s,
            reason: missReason(repsSummary(goals)),
          };
        }
        const done = prev?.reps ?? null;
        const reps = done === null ? min : Math.min(max ?? Infinity, Math.max(min ?? 0, done + 1));
        const shownWeight = from === null ? '' : ` at ${num(w.show(from))} ${w.unit}`;
        const reason =
          done !== null && reps !== null && reps > done
            ? `+${reps - done} rep${reps - done === 1 ? '' : 's'}: did ${done}${shownWeight} last time${range}`
            : `${reps ?? '–'} reps${shownWeight}${range}`;
        return { weight_kg: from, reps, duration_s: p.duration_s, reason };
      }
    }
  });
}
