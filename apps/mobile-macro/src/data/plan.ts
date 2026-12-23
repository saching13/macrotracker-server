import { engine, plan } from '@macrotracker/shared';
import { avg, desc, sum } from 'drizzle-orm';
import {
  app_meta,
  goals,
  log_entries,
  programs,
  sync_state,
  targets,
  user_profile,
  weight_entries,
} from '../db/schema';
import { partialDays, targetsFor } from './diary';
import type { LocalTable, MacroData } from './macro-data';
import type { DayTargets, PartialDay } from './types';

/*
 * Reading the plan: the rows the rules in packages/shared/src/plan work on,
 * and what they make of them. Nothing is worked out before the first full
 * sync: half an account gives wrong numbers, and saving them would replace
 * the right ones.
 */

/** What the estimate is worked out from. */
const REPLAY_TABLES = [
  'user_profile',
  'weight_entries',
  'log_entries',
  'app_meta',
] as const satisfies readonly LocalTable[];
const ROW_TABLES = [
  ...REPLAY_TABLES,
  'goals',
  'programs',
  'targets',
] as const satisfies readonly LocalTable[];
export const PLAN_TABLES: readonly LocalTable[] = [...ROW_TABLES, 'sync_state'];

/** Whether this phone has had the whole account. Always from the database, which Reset clears. */
export const isSynced = (data: MacroData): boolean =>
  (data.db.select({ at: sync_state.last_synced_at }).from(sync_state).get()?.at ?? null) !== null;

/** The day's average weigh-in, by date. */
const weightsByDate = (data: MacroData): Readonly<Record<string, number>> =>
  data.cached('weights-by-date', ['weight_entries'], () =>
    Object.fromEntries(
      data.db
        .select({ date: weight_entries.local_date, kg: avg(weight_entries.weight_kg).mapWith(Number) })
        .from(weight_entries)
        .groupBy(weight_entries.local_date)
        .all()
        .map((r) => [r.date, r.kg]),
    ),
  );

/** Logged kcal by date. */
const intakesByDate = (data: MacroData): Readonly<Record<string, number>> =>
  data.cached('intakes-by-date', ['log_entries'], () =>
    Object.fromEntries(
      data.db
        .select({ date: log_entries.local_date, kcal: sum(log_entries.kcal).mapWith(Number) })
        .from(log_entries)
        .groupBy(log_entries.local_date)
        .all()
        .map((r) => [r.date, r.kcal]),
    ),
  );

export const planRows = (data: MacroData): plan.PlanRows =>
  data.cached('plan-rows', ROW_TABLES, () => ({
    profile: data.db.select().from(user_profile).get() ?? null,
    goals: data.db.select().from(goals).all(),
    programs: data.db.select().from(programs).all(),
    latestTargets:
      data.db
        .select()
        .from(targets)
        .orderBy(desc(targets.effective_date), desc(targets.generated_at), desc(targets.id))
        .limit(1)
        .get() ?? null,
    weights: weightsByDate(data),
    intakes: intakesByDate(data),
    partialDays: partialDays(data),
    checkInDow: plan.parseCheckInDow(
      data.db
        .select()
        .from(app_meta)
        .all()
        .find((m) => m.key === 'targets_update_dow')?.value,
    ),
  }));

export interface PlanView {
  /** False until the first full sync: then `replay` and `checkIn` are null, whatever is stored. */
  synced: boolean;
  profile: plan.ProfileRow | null;
  goal: plan.GoalRow | null;
  program: plan.ProgramRow | null;
  /** Null also without a profile or a weigh-in. */
  replay: engine.EngineReplay | null;
  /** Null also before the first targets, and without a program and a weight to make new ones from. */
  checkIn: engine.CheckInStatus | null;
  /** 0 is Monday. */
  checkInDow: number;
  hasTargets: boolean;
}

/** Three years of history take a moment, so it's worked out once for every screen. */
const replayOf = (data: MacroData, today: string): engine.EngineReplay | null =>
  data.cached(`replay:${today}`, REPLAY_TABLES, () => plan.replayRows(planRows(data), today));

/** The plan as every screen sees it: the same object until something in it can have changed. */
export function planView(data: MacroData, today: string): PlanView {
  const synced = isSynced(data);
  return data.cached(`plan:${today}:${synced}`, ROW_TABLES, () => {
    const rows = planRows(data);
    const program = plan.activeProgram(rows.programs);
    const replay = synced ? replayOf(data, today) : null;
    return {
      synced,
      profile: rows.profile,
      goal: plan.activeGoal(rows.goals),
      program,
      replay,
      checkIn: program && replay ? plan.checkInStatus(rows, today) : null,
      checkInDow: rows.checkInDow,
      hasTargets: rows.latestTargets !== null,
    };
  });
}

/** Every goal, newest first. */
export const goalList = (data: MacroData): plan.GoalRow[] =>
  data.db.select().from(goals).orderBy(desc(goals.created_at), desc(goals.id)).all();

/** Every weigh-in: the newest date first, then the newest made. */
export const weightList = (data: MacroData): plan.WeightRow[] =>
  data.db
    .select()
    .from(weight_entries)
    .orderBy(desc(weight_entries.local_date), desc(weight_entries.created_at), desc(weight_entries.id))
    .all();

/** What a check-in would change; null when there's nothing to go on yet. */
export const checkInPreview = (data: MacroData, today: string): plan.CheckInPreview | null =>
  isSynced(data)
    ? data.cached(`check-in:${today}`, ROW_TABLES, () =>
        plan.checkInPreview(planRows(data), today, replayOf(data, today)),
      )
    : null;

/**
 * The week a program with these choices would give; null when there's nothing
 * to go on yet. `plan.draftWeek`, but from the estimate that's already worked
 * out: a slider asks for this many times a second.
 */
export function programDraft(
  data: MacroData,
  choices: plan.ProgramChoices,
  today: string,
): engine.WeekPlan | null {
  const { replay, goal, program } = planView(data, today);
  if (replay === null || (goal === null && program === null)) return null;
  const rows = planRows(data);
  // Without a profile it only makes the program's row, which is all that's wanted here.
  const draft = plan.startProgram(
    { ...rows, profile: null },
    choices,
    { program: 'draft' },
    { today, now: '' },
  );
  return engine.computeWeekPlan(replay.state, plan.engineProgram(rows, draft.programs[0]!));
}

/** What each weekday has now, Monday first: from the targets in effect `today`, not the days' own. */
export const currentWeek = (data: MacroData, today: string): (DayTargets | null)[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => targetsFor(data, today, weekday));

/**
 * Days that look partly logged, and those marked so, newest first. Null looks
 * through all history. None before the first full sync.
 */
export const partialDayList = (data: MacroData, today: string, lookbackDays: number | null): PartialDay[] =>
  isSynced(data)
    ? engine
        .likelyPartialDays({ intakes: intakesByDate(data), marked: partialDays(data), today, lookbackDays })
        .reverse()
    : [];
