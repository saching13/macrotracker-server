import * as engine from '../engine/index.js';
import { addDays } from '../fitness/dates.js';
import type { SyncRow } from '../sync/rows.js';
import { targetsId } from './ids.js';

export type ProfileRow = SyncRow<'user_profile'>;
export type GoalRow = SyncRow<'goals'>;
export type ProgramRow = SyncRow<'programs'>;
export type TargetRow = SyncRow<'targets'>;
export type WeightRow = SyncRow<'weight_entries'>;
export type GoalType = 'lose' | 'maintain' | 'gain';

/** What the rules read. */
export interface PlanRows {
  profile: ProfileRow | null;
  goals: readonly GoalRow[];
  programs: readonly ProgramRow[];
  /** The newest row by effective_date, then generated_at. */
  latestTargets: TargetRow | null;
  /** The day's average weigh-in, by date. */
  weights: Readonly<Record<string, number>>;
  /** Logged kcal by date; a day with nothing logged isn't in it. */
  intakes: Readonly<Record<string, number>>;
  partialDays: ReadonlySet<string>;
  /** 0 is Monday. */
  checkInDow: number;
}

/** The local date, and the time as ISO text. */
export interface At {
  today: string;
  now: string;
}

export type Reason = 'initial' | 'check_in' | 'goal_change' | 'program_change';

/** Rows to upsert, whole. The new or edited goal and program come first. */
export interface PlanChange {
  goals: GoalRow[];
  programs: ProgramRow[];
  targets: TargetRow[];
}

/** By time, then id, so that every phone picks the same one. */
function newest<T extends { id: string }>(rows: readonly T[], time: (row: T) => string): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (best === null || time(row) > time(best) || (time(row) === time(best) && row.id > best.id)) best = row;
  }
  return best;
}

/** Two phones can each have made one while offline: the newest counts. */
export const activeGoal = (goals: readonly GoalRow[]): GoalRow | null =>
  newest(
    goals.filter((g) => g.status === 'active'),
    (g) => g.created_at,
  );

export const activeProgram = (programs: readonly ProgramRow[]): ProgramRow | null =>
  newest(
    programs.filter((p) => p.active === 1),
    (p) => p.started_at,
  );

/**
 * The goal and the program in use, which always agree. Two phones that each
 * changed the plan while offline can leave a program that follows a goal
 * that has ended: it then follows the current one.
 */
export function currentPlan(rows: Pick<PlanRows, 'goals' | 'programs'>): {
  goal: GoalRow | null;
  program: ProgramRow | null;
} {
  const program = activeProgram(rows.programs);
  const own = rows.goals.find((g) => g.id === program?.goal_id);
  if (own?.status === 'active') return { goal: own, program };
  const goal = activeGoal(rows.goals);
  // One that never had a goal keeps its own numbers.
  if (program === null || program.goal_id === null || goal === null) return { goal, program };
  return { goal, program: followGoal(program, goal) };
}

export const followGoal = (program: ProgramRow, goal: GoalRow): ProgramRow => ({
  ...program,
  goal_type: goal.goal_type,
  rate_value: goal.rate_value,
  rate_unit: goal.rate_unit,
  goal_id: goal.id,
});

/** The `partial_days` setting; unreadable: none. */
export function parsePartialDays(value: string | null | undefined): Set<string> {
  try {
    const days: unknown = JSON.parse(value ?? '[]');
    return new Set(Array.isArray(days) ? days.filter((d): d is string => typeof d === 'string') : []);
  } catch {
    return new Set();
  }
}

export const partialDaysText = (days: ReadonlySet<string>): string => JSON.stringify([...days].sort());

/** The `targets_update_dow` setting, 0 (Monday) to 6; anything else: 0. */
export const parseCheckInDow = (value: string | null | undefined): number =>
  value != null && /^[0-6]$/.test(value) ? Number(value) : 0;

/** The estimate through `today`; null without a profile or a weigh-in by then. */
export function replayRows(rows: PlanRows, today: string): engine.EngineReplay | null {
  if (rows.profile === null) return null;
  const replay = engine.replayHistory({
    profile: {
      sex: rows.profile.sex,
      birthDate: rows.profile.birth_date,
      heightCm: rows.profile.height_cm,
      activitySeed: rows.profile.activity_seed,
    },
    weights: rows.weights,
    intakes: rows.intakes,
    partialDays: rows.partialDays,
    today,
  });
  // No days: the only weigh-ins are after today, from a phone in another time zone.
  return replay !== null && replay.days.length > 0 ? replay : null;
}

/** Whether the engine can work with stored days; it checks nothing itself. */
function usable(days: readonly engine.DayPlan[] | null): boolean {
  if (days === null) return true;
  const numbers = days.flatMap((d) => [
    d.calorieShare,
    d.carbShare,
    ...(d.fixed ? [d.fixed.kcal, d.fixed.proteinG, d.fixed.carbG, d.fixed.fatG] : []),
  ]);
  return numbers.every(Number.isFinite) && days.reduce((sum, d) => sum + d.calorieShare, 0) > 0;
}

/** A program as the engine sees it. Unreadable days count as none. */
export function programOf(
  row: ProgramRow,
  ctx: { sex?: string | null; maintainTargetKg?: number | null } = {},
): engine.Program {
  try {
    const program = engine.programFromCodes(row, ctx);
    if (usable(program.dayPlans)) return program;
  } catch {
    // Not JSON, or not a list of days.
  }
  return engine.programFromCodes({ ...row, day_plan: null }, ctx);
}

/** `program` for this person and its goal. */
export function engineProgram(rows: PlanRows, program: ProgramRow): engine.Program {
  const goal = program.goal_id === null ? undefined : rows.goals.find((g) => g.id === program.goal_id);
  return programOf(program, { sex: rows.profile?.sex, maintainTargetKg: goal?.target_weight_kg });
}

/** The active program's week, Monday first. */
export function weekFor(rows: PlanRows, replay: engine.EngineReplay): engine.WeekPlan | null {
  const { program } = currentPlan(rows);
  return program && engine.computeWeekPlan(replay.state, engineProgram(rows, program));
}

/** The active program's targets from today: a row a weekday, or none when there's nothing to go on. */
export function issueTargets(rows: PlanRows, at: At, reason: Reason): TargetRow[] {
  const replay = replayRows(rows, at.today);
  const week = replay && weekFor(rows, replay);
  if (!replay || !week) return [];
  return week.map((t, i) => ({
    id: targetsId(at.today, i + 1),
    effective_date: at.today,
    kcal: t.kcal,
    protein_g: t.proteinG,
    carb_g: t.carbG,
    fat_g: t.fatG,
    expenditure_estimate: replay.estimate.expenditureKcal,
    generated_at: at.now,
    reason,
    weekday: i + 1,
  }));
}

/** Null before the first targets. */
export const checkInStatus = (rows: PlanRows, today: string): engine.CheckInStatus | null =>
  rows.latestTargets &&
  engine.checkInSchedule({ today, lastCheckIn: rows.latestTargets.effective_date, dow: rows.checkInDow });

/** What a check-in would change, and the seven complete days before it. */
export interface CheckInPreview {
  week: engine.WeekPlan;
  expenditureKcal: number;
  /** At the last check-in. */
  previousExpenditureKcal: number | null;
  dataDriven: boolean;
  trendKg: number;
  /** Over the seven days. */
  trendChangeKg: number | null;
  /** Of the logged days. */
  averageIntakeKcal: number | null;
  loggedDays: number;
  /** Days with a weigh-in. */
  weighIns: number;
}

export function checkInPreview(
  rows: PlanRows,
  today: string,
  /** `replayRows` of the same rows and day, when it's already worked out. */
  replay: engine.EngineReplay | null = replayRows(rows, today),
): CheckInPreview | null {
  const week = replay && weekFor(rows, replay);
  if (!replay || !week) return null;
  const days = [7, 6, 5, 4, 3, 2, 1].map((n) => addDays(today, -n));
  const logged = days.flatMap((d) => rows.intakes[d] ?? []);
  const trendOn = (date: string) => replay.days.find((d) => d.date === date)?.trendKg;
  const start = trendOn(addDays(today, -8));
  const end = trendOn(addDays(today, -1));
  return {
    week,
    expenditureKcal: replay.estimate.expenditureKcal,
    previousExpenditureKcal: rows.latestTargets?.expenditure_estimate ?? null,
    dataDriven: replay.estimate.isDataDriven,
    trendKg: replay.estimate.trendWeightKg,
    trendChangeKg: start === undefined || end === undefined ? null : end - start,
    averageIntakeKcal: logged.length === 0 ? null : logged.reduce((a, b) => a + b) / logged.length,
    loggedDays: logged.length,
    weighIns: days.filter((d) => rows.weights[d] !== undefined).length,
  };
}

/** `changed` in place of the rows with the same ids, and what's new added. */
export function merged<T extends { id: string }>(rows: readonly T[], changed: readonly T[]): T[] {
  const ids = new Set(changed.map((r) => r.id));
  return [...rows.filter((r) => !ids.has(r.id)), ...changed];
}

/** `program` on, every other one off: the rows that change. */
export const onlyActiveProgram = (programs: readonly ProgramRow[], program: ProgramRow): ProgramRow[] => [
  { ...program, active: 1 },
  ...programs
    .filter((p) => p.active === 1 && p.id !== program.id)
    .map((p): ProgramRow => ({ ...p, active: 0 })),
];
