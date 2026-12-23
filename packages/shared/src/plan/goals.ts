import * as engine from '../engine/index.js';
import { addDays } from '../fitness/dates.js';
import {
  activeGoal,
  activeProgram,
  type At,
  type GoalRow,
  type GoalType,
  issueTargets,
  merged,
  onlyActiveProgram,
  type PlanChange,
  type PlanRows,
  replayRows,
} from './rows.js';

export interface GoalChoice {
  type: GoalType;
  targetKg: number | null;
  /** A week, always positive. */
  rateKg: number;
}

/** Weekly pace as a share of body weight: the recommended range, and the most offered. */
export const PACE: Record<'lose' | 'gain', { min: number; max: number; limit: number }> = {
  lose: { min: 0.0025, max: 0.01, limit: 0.015 },
  gain: { min: 0.001, max: 0.005, limit: 0.01 },
};
/** Also the least. */
export const PACE_STEP = 0.0005;
export const DEFAULT_PACE = 0.005;
export const TARGET_KG = { min: 30, max: 250 };
/** So that the whole pounds nearest the limits still count as inside. */
const TARGET_SLACK_KG = 0.1;
/** A finish further off than this isn't a date worth showing. */
const MAX_FINISH_DAYS = 36_525;

/** Kilograms a week; some goals store a percentage of body weight. */
export const weeklyKg = (row: Pick<GoalRow, 'rate_value' | 'rate_unit'>, trendKg: number): number =>
  row.rate_unit === 'pct_per_week' ? (row.rate_value / 100) * trendKg : row.rate_value;

/** What's offered before a target is chosen. */
export const defaultTargetKg = (type: GoalType, trendKg: number): number =>
  type === 'lose' ? trendKg * 0.93 : type === 'gain' ? trendKg * 1.05 : trendKg;

export function targetProblem(
  type: GoalType,
  targetKg: number,
  trendKg: number,
): 'wrong-way' | 'out-of-range' | null {
  const inRange = targetKg >= TARGET_KG.min - TARGET_SLACK_KG && targetKg <= TARGET_KG.max + TARGET_SLACK_KG;
  if (!inRange) return 'out-of-range';
  if (type === 'lose' && targetKg >= trendKg) return 'wrong-way';
  if (type === 'gain' && targetKg <= trendKg) return 'wrong-way';
  return null;
}

export function paceVerdict(type: 'lose' | 'gain', pace: number): 'slow' | 'recommended' | 'fast' {
  const { min, max } = PACE[type];
  // Steps of a slider don't add up exactly.
  return pace < min - 1e-9 ? 'slow' : pace > max + 1e-9 ? 'fast' : 'recommended';
}

function finishDate(weeks: number, today: string): string | null {
  const days = Math.round(weeks * 7);
  return days <= MAX_FINISH_DAYS ? addDays(today, days) : null;
}

/** When a goal would be reached (`weeks` isn't rounded), and the calories a day it starts with. */
export function goalForecast(
  c: GoalChoice,
  a: { trendKg: number; expenditureKcal: number; today: string },
): { weeks: number | null; finish: string | null; dailyKcal: number } {
  if (c.type === 'maintain') {
    const move = c.targetKg === null ? 0 : engine.maintenanceDirection(a.trendKg, c.targetKg);
    const change = (move * engine.MAINTAIN_CORRECTION_SHARE * a.trendKg * engine.KCAL_PER_KG) / 7;
    return { weeks: null, finish: null, dailyKcal: Math.max(0, a.expenditureKcal + change) };
  }
  const weeks = c.targetKg === null || !(c.rateKg > 0) ? null : Math.abs(c.targetKg - a.trendKg) / c.rateKg;
  const change = ((c.rateKg * engine.KCAL_PER_KG) / 7) * (c.type === 'lose' ? -1 : 1);
  return {
    weeks,
    finish: weeks === null ? null : finishDate(weeks, a.today),
    dailyKcal: Math.max(0, a.expenditureKcal + change),
  };
}

/** How far along a goal is; null without a start, a target or a direction. */
export function goalProgress(
  goal: GoalRow,
  trendKg: number,
  today: string,
): { share: number; leftKg: number; reached: boolean; finish: string | null } | null {
  const { goal_type: type, start_weight_kg: start, target_weight_kg: target } = goal;
  if ((type !== 'lose' && type !== 'gain') || start === null || target === null || start === target)
    return null;
  if (type === 'lose' ? trendKg <= target : trendKg >= target)
    return { share: 1, leftKg: 0, reached: true, finish: null };
  const leftKg = Math.abs(target - trendKg);
  const rate = weeklyKg(goal, trendKg);
  return {
    share: Math.min(1, Math.max(0, (start - trendKg) / (start - target))),
    leftKg,
    reached: false,
    finish: rate > 0 ? finishDate(leftKg / rate, today) : null,
  };
}

/** `goal` as the only active one: the rows that change. */
export const onlyActiveGoal = (goals: readonly GoalRow[], goal: GoalRow, now: string): GoalRow[] => [
  { ...goal, status: 'active', ended_at: null },
  ...goals
    .filter((g) => g.status === 'active' && g.id !== goal.id)
    .map((g) => ({ ...g, status: 'archived', ended_at: now })),
];

/** Makes `goal` the active one, with a copy of the active program that follows it, and new targets. */
function applyGoal(rows: PlanRows, goal: GoalRow, programId: string, at: At): PlanChange {
  const goals = onlyActiveGoal(rows.goals, goal, at.now);
  const current = activeProgram(rows.programs);
  if (current === null) return { goals, programs: [], targets: [] };
  const programs = onlyActiveProgram(rows.programs, {
    ...current,
    id: programId,
    goal_type: goal.goal_type,
    rate_value: goal.rate_value,
    rate_unit: goal.rate_unit,
    goal_id: goal.id,
    started_at: at.now,
  });
  const after = { ...rows, goals: merged(rows.goals, goals), programs: merged(rows.programs, programs) };
  return { goals, programs, targets: issueTargets(after, at, 'goal_change') };
}

export function newGoal(c: GoalChoice, id: string, startKg: number | null, at: At): GoalRow {
  return {
    id,
    goal_type: c.type,
    start_date: at.today,
    start_weight_kg: startKg,
    target_weight_kg: c.targetKg,
    rate_value: c.type === 'maintain' ? 0 : c.rateKg,
    rate_unit: 'mass_per_week',
    status: 'active',
    created_at: at.now,
    ended_at: null,
  };
}

/** A new goal from today's trend; the one before it is archived. */
export function startGoal(
  rows: PlanRows,
  choice: GoalChoice,
  ids: { goal: string; program: string },
  at: At,
): PlanChange {
  const trendKg = replayRows(rows, at.today)?.estimate.trendWeightKg ?? null;
  return applyGoal(rows, newGoal(choice, ids.goal, trendKg, at), ids.program, at);
}

/** Changes the active goal's target or rate; what isn't given stays as it's stored. */
export function editGoal(
  rows: PlanRows,
  change: { targetKg?: number | null; rateKg?: number },
  ids: { program: string },
  at: At,
): PlanChange {
  const goal = activeGoal(rows.goals);
  if (goal === null) throw new Error('Set a goal first.');
  const edited: GoalRow = {
    ...goal,
    ...(change.targetKg !== undefined && { target_weight_kg: change.targetKg }),
    ...(change.rateKg !== undefined && {
      rate_value: goal.goal_type === 'maintain' ? 0 : change.rateKg,
      rate_unit: 'mass_per_week',
    }),
  };
  return applyGoal(rows, edited, ids.program, at);
}

export function reopenGoal(rows: PlanRows, goalId: string, ids: { program: string }, at: At): PlanChange {
  const goal = rows.goals.find((g) => g.id === goalId);
  if (goal === undefined) throw new Error('This goal was deleted.');
  return applyGoal(rows, goal, ids.program, at);
}
