import type { LocalWrite } from '@macrotracker/mobile-core/sync';
import { engine, plan, type SyncRow, type SyncTable } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import { weight_entries } from '../db/schema';
import { ignoreImports } from '../health/ignored';
import { readPref, writePref } from '../prefs/prefs';
import { localDate } from '../time';
import type { MacroData } from './macro-data';
import { isSynced, planRows } from './plan';

/*
 * Every change to the plan. As in actions.ts, each reads and writes without
 * waiting in between, and is one transaction: the goal, the program and the
 * week's targets change together or not at all. "Today" is the local date at
 * that moment, not the one a screen was opened on.
 */

type Write = LocalWrite<SyncTable>;
const upserts = <T extends SyncTable>(table: T, rows: readonly SyncRow<T>[]): Write[] =>
  rows.map((row) => ({ table, op: 'upsert', row }));

const clock = (data: MacroData): plan.At => {
  const now = data.now();
  return { today: localDate(now), now: now.toISOString() };
};

function checkDate(date: string): void {
  if (engine.fromDay(engine.toDay(date)) !== date) throw new Error(`Not a date: ${date}`);
}

/** Half an account would give wrong targets, and saving them would replace the right ones. */
export function checkSynced(data: MacroData): void {
  if (!isSynced(data)) {
    throw new Error('Your account is still syncing to this phone. Try again when it’s done.');
  }
}

/** The rows and the time, once there's enough to work out targets. */
function ready(data: MacroData): { rows: plan.PlanRows; at: plan.At } {
  checkSynced(data);
  const rows = planRows(data);
  const at = clock(data);
  if (rows.profile === null) throw new Error('Set up your plan first.');
  if (!Object.keys(rows.weights).some((date) => date <= at.today)) throw new Error('Log your weight first.');
  return { rows, at };
}

const planWrites = (c: plan.PlanChange): Write[] => [
  ...upserts('goals', c.goals),
  ...upserts('programs', c.programs),
  ...upserts('targets', c.targets),
];

// ── goals ──

function checkGoal({ targetKg, rateKg }: { targetKg?: number | null; rateKg?: number }): void {
  // Not the direction: the trend may have passed the target since the screen checked it.
  if (targetKg != null && plan.targetProblem('maintain', targetKg, targetKg) !== null) {
    throw new Error(`Enter a target between ${plan.TARGET_KG.min} and ${plan.TARGET_KG.max} kg.`);
  }
  if (rateKg !== undefined && !(Number.isFinite(rateKg) && rateKg > 0)) throw new Error('Choose a pace.');
}

/** A new goal from today's trend, with a program that follows it and new targets. The one before it ends. */
export async function startGoal(data: MacroData, choice: plan.GoalChoice): Promise<void> {
  const { rows, at } = ready(data);
  checkGoal(choice.type === 'maintain' ? { targetKg: choice.targetKg } : choice);
  const ids = { goal: data.uuid(), program: data.uuid() };
  await data.write(planWrites(plan.startGoal(rows, choice, ids, at)));
}

/** Changes the current goal. What isn't given stays exactly as it's stored. */
export async function editGoal(
  data: MacroData,
  change: { targetKg?: number | null; rateKg?: number },
): Promise<void> {
  const { rows, at } = ready(data);
  const maintain = plan.currentPlan(rows).goal?.goal_type === 'maintain';
  checkGoal(maintain ? { targetKg: change.targetKg } : change);
  await data.write(planWrites(plan.editGoal(rows, change, { program: data.uuid() }, at)));
}

/** Goes back to an earlier goal, in place of the current one. */
export async function reopenGoal(data: MacroData, id: string): Promise<void> {
  const { rows, at } = ready(data);
  await data.write(planWrites(plan.reopenGoal(rows, id, { program: data.uuid() }, at)));
}

/** Deletes an earlier goal: not the current one, nor one the program in use follows. */
export async function deleteGoal(data: MacroData, id: string): Promise<void> {
  checkSynced(data);
  const rows = planRows(data);
  if (!rows.goals.some((g) => g.id === id)) throw new Error('This goal was deleted.');
  const { goal, program } = plan.currentPlan(rows);
  if (goal?.id === id || program?.goal_id === id) {
    throw new Error('This is your current goal. Set a new one before deleting it.');
  }
  await data.write([{ table: 'goals', op: 'delete', id }]);
}

// ── programs ──

function checkChoices(c: plan.ProgramChoices): void {
  const open = plan.programSteps(c, false).find((step) => !plan.stepReady(step, c));
  if (open === 'split') throw new Error('Set your custom split first.');
  if (open === 'extra-days') throw new Error('Choose at least one day.');
  if (open !== undefined) throw new Error('Set the targets of all seven days first.');
  if (c.style !== 'manual') return;
  const { kcal, grams } = plan.FIXED_MAX;
  const within = (value: number, max: number) => value >= 0 && value <= max;
  const fits = c.days!.every(
    ({ fixed: f }) =>
      within(f!.kcal, kcal) && [f!.proteinG, f!.carbG, f!.fatG].every((g) => within(g, grams)),
  );
  if (!fits) throw new Error('One of the days has a number that’s too low or too high.');
}

/** A program change also ends the older of two current goals, which two offline phones can leave. */
function withOneGoal(rows: plan.PlanRows, change: plan.PlanChange, at: plan.At): plan.PlanChange {
  const { goal } = plan.currentPlan(rows);
  if (goal === null) return change;
  const older = plan.onlyActiveGoal(rows.goals, goal, at.now).filter((g) => g.id !== goal.id);
  return { ...change, goals: older };
}

/** A new program for the current goal, and new targets. */
export async function startProgram(data: MacroData, choices: plan.ProgramChoices): Promise<void> {
  const { rows, at } = ready(data);
  checkChoices(choices);
  const change = plan.startProgram(rows, choices, { program: data.uuid() }, at);
  await data.write(planWrites(withOneGoal(rows, change, at)));
}

/** Changes the program in use, and issues new targets. */
export async function editProgram(data: MacroData, choices: plan.ProgramChoices): Promise<void> {
  const { rows, at } = ready(data);
  checkChoices(choices);
  await data.write(planWrites(withOneGoal(rows, plan.editProgram(rows, choices, at), at)));
}

// ── check-ins ──

/** New targets from today, by what's on the phone now. */
export async function completeCheckIn(data: MacroData): Promise<void> {
  const { rows, at } = ready(data);
  const targets = plan.issueTargets(rows, at, 'check_in');
  if (targets.length === 0) throw new Error('Set a program first.');
  await data.write([...upserts('targets', targets), ...agreed(rows, at)]);
}

/** What two offline phones left that doesn't agree, put right; other apps read it as it's stored. */
function agreed(rows: plan.PlanRows, at: plan.At): Write[] {
  const { goal, program } = plan.currentPlan(rows);
  const goals = goal ? plan.onlyActiveGoal(rows.goals, goal, at.now).filter((g) => g.id !== goal.id) : [];
  // `currentPlan` gives a program that agrees as the row itself.
  const agrees = program === null || rows.programs.includes(program);
  const programs = program
    ? plan.onlyActiveProgram(rows.programs, program).filter((p) => p.id !== program.id || !agrees)
    : [];
  return planWrites({ goals, programs, targets: [] });
}

/** Leaves a day out of the estimate, or counts it again. */
export async function setPartialDay(data: MacroData, date: string, partial: boolean): Promise<void> {
  checkSynced(data); // the other marked days are in the same row
  checkDate(date);
  const days = new Set(planRows(data).partialDays);
  if (days.has(date) === partial) return;
  if (partial) days.add(date);
  else days.delete(date);
  await data.write(upserts('app_meta', [{ key: 'partial_days', value: plan.partialDaysText(days) }]));
}

/** The weekday check-ins are due, 0 (Monday) to 6. */
export async function setCheckInDay(data: MacroData, dow: number): Promise<void> {
  checkSynced(data);
  if (!Number.isInteger(dow) || dow < 0 || dow > 6) throw new Error(`Not a weekday: ${dow}`);
  await data.write(upserts('app_meta', [{ key: 'targets_update_dow', value: String(dow) }]));
}

/**
 * The first targets of an account that has all it takes for them and none at
 * all, such as one set up without a weigh-in. The only write nobody asked for
 * (PlanKeeper).
 */
export async function issueInitialTargets(data: MacroData): Promise<void> {
  if (!isSynced(data)) return;
  const rows = planRows(data);
  if (rows.latestTargets !== null) return;
  const targets = plan.issueTargets(rows, clock(data), 'initial');
  if (targets.length > 0) await data.write(upserts('targets', targets));
}

// ── setup and the profile ──

/** Everything a new account starts with. */
export async function setUp(data: MacroData, draft: plan.SetupDraft): Promise<void> {
  checkSynced(data);
  const ids = { goal: data.uuid(), program: data.uuid(), weight: data.uuid() };
  const change = plan.setUp(planRows(data), draft, ids, clock(data));
  await data.write([
    ...upserts('user_profile', [change.profile]),
    ...upserts('weight_entries', change.weights),
    ...planWrites(change),
  ]);
}

/** Doesn't offer setup to this account again on this phone. */
export async function skipSetup(data: MacroData, accountId: string): Promise<void> {
  const skipped = readPref(data.db, 'setup_skipped') ?? [];
  if (skipped.includes(accountId)) return;
  writePref(data.db, 'setup_skipped', [...skipped, accountId]);
  data.changed(['prefs']);
}

export type ProfileChange = Partial<
  Pick<plan.ProfileRow, 'sex' | 'birth_date' | 'height_cm' | 'activity_seed'>
>;

/** Changes the profile, and only it: the targets follow at the next check-in. */
export async function saveProfile(data: MacroData, change: ProfileChange): Promise<void> {
  checkSynced(data);
  const { profile } = planRows(data);
  if (profile === null) throw new Error('This account has no profile yet.');
  const next = { ...profile, ...change };
  const { today } = clock(data);
  const draft = { ...plan.newDraft(''), birthDate: next.birth_date, heightCm: next.height_cm };
  // What's stored isn't checked, only what's new: another app may have saved it.
  if (next.birth_date !== profile.birth_date && !plan.setupReady('birth-date', draft, today)) {
    throw new Error(`Enter an age between ${plan.AGE_YEARS.min} and ${plan.AGE_YEARS.max}.`);
  }
  if (next.height_cm !== profile.height_cm && !plan.setupReady('height', draft, today)) {
    throw new Error(`Enter a height between ${plan.HEIGHT_CM.min} and ${plan.HEIGHT_CM.max} cm.`);
  }
  if ((Object.keys(profile) as (keyof plan.ProfileRow)[]).every((k) => next[k] === profile[k])) return;
  await data.write(upserts('user_profile', [next]));
}

// ── weigh-ins ──

/** Logs a weigh-in, today unless said, and returns its id. Allowed while syncing: it replaces nothing. */
export async function logWeight(data: MacroData, w: { kg: number; date?: string }): Promise<string> {
  const { min, max } = plan.WEIGHT_KG;
  if (!(w.kg >= min && w.kg <= max)) throw new Error(`Enter a weight between ${min} and ${max} kg.`);
  const { today, now } = clock(data);
  const date = w.date ?? today;
  checkDate(date);
  if (date > today) throw new Error('A weigh-in can’t be after today.');
  const id = data.uuid();
  await data.write(
    upserts('weight_entries', [
      { id, local_date: date, weight_kg: w.kg, source: 'manual', health_uuid: null, created_at: now },
    ]),
  );
  return id;
}

/** Deletes a weigh-in and returns it for `restoreWeight`; null when it was already gone. */
export async function deleteWeight(data: MacroData, id: string): Promise<plan.WeightRow | null> {
  const row = data.db.select().from(weight_entries).where(eq(weight_entries.id, id)).get();
  if (!row) return null;
  const { health_uuid } = row;
  // One read from Health stays deleted, also if Health is only turned on later.
  const fromHealth = health_uuid !== null && !health_uuid.startsWith('mt:');
  await data.write([{ table: 'weight_entries', op: 'delete', id }], (tx) => {
    if (fromHealth) ignoreImports(tx, [health_uuid]);
  });
  return row;
}

/** Undo: the weigh-in again, exactly as it was. */
export async function restoreWeight(data: MacroData, row: plan.WeightRow): Promise<void> {
  await data.write(upserts('weight_entries', [row]));
}
