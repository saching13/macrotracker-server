import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, engine } from '../src/index.js';
import {
  type At,
  checkInPreview,
  checkInStatus,
  choicesOf,
  editGoal,
  editProgram,
  type GoalChoice,
  type GoalRow,
  issueTargets,
  parseCheckInDow,
  type PlanChange,
  type PlanRows,
  type ProfileRow,
  type ProgramChoices,
  type ProgramRow,
  reopenGoal,
  type SetupDraft,
  setUp,
  startGoal,
  startProgram,
  type TargetRow,
  type WeightRow,
} from '../src/plan/index.js';

/**
 * Cases recorded from the Flutter app's own savePlan, GoalService and
 * EngineOrchestrator (revision in fixtures/plan/SOURCE). Each starts from the
 * same rows here, and must end with the same ones, numbers bit for bit.
 */
interface Tables {
  user_profile: ProfileRow[];
  goals: GoalRow[];
  programs: ProgramRow[];
  targets: TargetRow[];
  weight_entries?: WeightRow[];
}
interface Case {
  name: string;
  today: string;
  scenario: string | null;
  before: Partial<Tables> & { weights?: Record<string, number>; marked: boolean; targets_update_dow: string };
  call: string;
  args: unknown;
  after: Tables | null;
  result: unknown;
}
interface Scenario {
  name: string;
  today: string;
  weights: Record<string, number>;
  intakes: Record<string, number>;
  partial_days: string[];
}

const load = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/${path}`, import.meta.url), 'utf8'));
const { cases } = load('plan/plan_vectors.json') as { cases: Case[] };
const { scenarios } = load('engine/engine_vectors.json') as { scenarios: Scenario[] };

const IDS = { goal: 'goal-1', program: 'program-1', weight: 'weight-1' };

function rowsOf(c: Case): PlanRows {
  const s = scenarios.find((x) => x.name === c.scenario);
  const days = s ? engine.toDay(c.today) - engine.toDay(s.today) : 0;
  const moved = (byDate: Record<string, number> = {}) =>
    Object.fromEntries(Object.entries(byDate).map(([date, v]) => [addDays(date, days), v]));
  return {
    profile: c.before.user_profile?.[0] ?? null,
    goals: c.before.goals ?? [],
    programs: c.before.programs ?? [],
    latestTargets: c.before.targets?.[0] ?? null,
    weights: { ...moved(s?.weights), ...c.before.weights },
    intakes: moved(s?.intakes),
    partialDays: new Set(c.before.marked ? s?.partial_days.map((d) => addDays(d, days)) : []),
    checkInDow: parseCheckInDow(c.before.targets_update_dow),
  };
}

type Change = PlanChange & { profile?: ProfileRow; weights?: WeightRow[] };

/** What's stored once `change` is written, in the order the fixture has it. */
function stored(before: Partial<Tables>, change: Change, like: Tables): Tables {
  const upsert = <T extends { id: string }>(rows: readonly T[] = [], next: readonly T[] = [], order: T[]) => {
    const byId = new Map([...rows, ...next].map((r) => [r.id, r]));
    const at = (r: T) => order.findIndex((o) => o.id === r.id);
    return [...byId.values()].sort((a, b) => at(a) - at(b));
  };
  return {
    user_profile: upsert(before.user_profile, change.profile ? [change.profile] : [], like.user_profile),
    goals: upsert(before.goals, change.goals, like.goals),
    programs: upsert(before.programs, change.programs, like.programs),
    targets: upsert(before.targets, change.targets, like.targets),
    ...(like.weight_entries && { weight_entries: upsert([], change.weights, like.weight_entries) }),
  };
}

/** Dart writes 1 as 1.0 in the days' JSON, so those are compared as values. */
const readable = (t: Tables) => ({
  ...t,
  programs: t.programs.map((p) => ({ ...p, day_plan: p.day_plan && (JSON.parse(p.day_plan) as unknown) })),
});

/**
 * The app always stores a collaborative program's seven days, even ones when
 * none was changed, so its diet never counts there (owner case 1). Here it
 * does, so the app's days are given.
 */
function asTheApp(c: ProgramChoices): ProgramChoices {
  if (c.style !== 'collaborative' || c.days) return c;
  return { ...c, days: Array(7).fill({ calorieShare: 1, carbShare: 0.5, fixed: null }) };
}

function run(c: Case): Change {
  const rows = rowsOf(c);
  const at: At = { today: c.today, now: 'now' };
  switch (c.call) {
    case 'setUp':
      return setUp(rows, c.args as SetupDraft, IDS, at);
    case 'startGoal':
      return startGoal(rows, c.args as GoalChoice, IDS, at);
    case 'editGoal':
      return editGoal(rows, c.args as { targetKg: number; rateKg: number }, IDS, at);
    case 'reopenGoal':
      return reopenGoal(rows, (c.args as { goalId: string }).goalId, IDS, at);
    case 'startProgram':
      return startProgram(rows, asTheApp(c.args as ProgramChoices), IDS, at);
    case 'editProgram':
      return editProgram(
        rows,
        asTheApp({ ...choicesOf(rows.programs[0]!), ...(c.args as ProgramChoices) }),
        at,
      );
    case 'completeCheckIn':
      return { goals: [], programs: [], targets: issueTargets(rows, at, 'check_in') };
    default:
      throw new Error(`unknown call: ${c.call}`);
  }
}

/** Results that differ on purpose: the owner's table in the plan. */
const FIXED = ['owner case 2: profile edited', 'owner case 3: custom split, training edited'];
const macros = (t: TargetRow) => [t.kcal, t.protein_g, t.carb_g, t.fat_g];
const named = (name: string) => cases.find((c) => c.name === name)!;

describe('the Flutter app’s plans', () => {
  it('has enough cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    expect(cases.map((c) => c.name)).toEqual(expect.arrayContaining(FIXED));
  });

  it.each(cases.filter((c) => c.after && !FIXED.includes(c.name)).map((c) => [c.name, c] as const))(
    '%s',
    (_name, c) => {
      expect(readable(stored(c.before, run(c), c.after!))).toEqual(readable(c.after!));
    },
  );

  it.each(cases.filter((c) => !c.after).map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const read = c.call === 'checkInPreview' ? checkInPreview : checkInStatus;
    expect(read(rowsOf(c), c.today)).toEqual(c.result);
  });

  it('owner case 2: a corrected profile keeps the program, where the app resets it', () => {
    const c = named(FIXED[0]!);
    expect(c.after!.programs.find((p) => p.active === 1)).toMatchObject({
      macro_style: 'balanced',
      protein_level: 'moderate',
      training: 'none',
    });
    expect(macros(c.after!.targets[0]!)).toEqual([2050, 144, 184, 82]);

    const rows = rowsOf(c);
    const profile = { ...rows.profile!, ...(c.args as { height_cm: number }) };
    const targets = issueTargets({ ...rows, profile }, { today: c.today, now: 'now' }, 'check_in');
    expect(targets.map(macros)).toEqual(Array(7).fill([2050, 192, 96, 100]));
  });

  it('owner case 3: an edited program keeps its custom split, where the app drops it', () => {
    const c = named(FIXED[1]!);
    expect(c.after!.programs[0]).toMatchObject({ macro_style: 'balanced', training: 'lifting' });
    expect(macros(c.after!.targets[0]!)).toEqual([2050, 160, 176, 78]);

    const change = run(c);
    expect(change.programs).toEqual([{ ...c.before.programs![0]!, training: 'lifting' }]);
    expect(change.targets.map(macros)).toEqual(Array(7).fill([2050, 154, 205, 68]));
  });
});
