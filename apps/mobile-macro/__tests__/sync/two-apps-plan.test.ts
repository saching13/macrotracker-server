import type { WireRow } from '@macrotracker/mobile-core/sync';
import { FakeServer, type Fault } from '@macrotracker/mobile-core/test/fake-server';
import { rng } from '@macrotracker/mobile-core/test/rng';
import { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { addDays, MACRO_SYNC, plan, type SyncTable } from '@macrotracker/shared';
import { checkInPreview, currentWeek, partialDayList, planRows, planView } from '../../src/data/plan';
import {
  completeCheckIn,
  deleteGoal,
  editGoal,
  editProgram,
  logWeight,
  reopenGoal,
  setPartialDay,
  setUp,
  startGoal,
  startProgram,
} from '../../src/data/plan-actions';
import { localDate } from '../../src/time';
import { idOf, known, newApp, OldApp, whole } from '../../test/two-apps';

/*
 * One account's plan in two apps, as two-apps.test.ts has its diary: goals,
 * programs, check-ins, weigh-ins and marked days changed in both while
 * offline. They end up the same, nothing here fails on what the other app
 * left (two active goals, a goal that's gone), and the next change of the
 * plan leaves one goal and one program in use on both.
 */

const seen = { offline: 0, lostReplies: 0, stale: 0, twoGoals: 0, twoPrograms: 0, goalGone: 0 };
const HOUR = 3_600_000;

/** The old app's rows, as the rules read them: what it does to a plan is what they do. */
function oldRows(old: OldApp): plan.PlanRows {
  const meta = Object.fromEntries(old.list('app_meta').map((r) => [r.key, r.value as string]));
  return {
    profile: (old.list('user_profile')[0] as plan.ProfileRow | undefined) ?? null,
    goals: old.list('goals') as plan.GoalRow[],
    programs: old.list('programs') as plan.ProgramRow[],
    latestTargets: null,
    weights: Object.fromEntries(old.list('weight_entries').map((r) => [r.local_date, r.weight_kg])),
    intakes: {},
    partialDays: plan.parsePartialDays(meta.partial_days),
    checkInDow: 0,
  };
}

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const clock = new ManualClock();
  const server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
  const mine = await newApp(server, clock, r);
  const old = new OldApp(server, () => clock.now() - 2500);
  const { data } = mine;
  const today = () => localDate(data.now());

  await mine.engine.sync();
  await setUp(data, {
    ...plan.newDraft('en-GB'),
    birthDate: '1990-05-04',
    heightCm: 180,
    weightKg: 82,
  });
  await mine.engine.sync();
  expect(await old.sync()).toBe(true);

  const offline = { mine: false, old: false };
  const fault = (who: 'mine' | 'old') => (): Fault => {
    if (offline[who]) {
      seen.offline++;
      return 'offline';
    }
    if (r.next() >= 0.06) return 'ok';
    seen.lostReplies++;
    return 'lost-reply';
  };
  mine.transport.fault = fault('mine');
  old.transport.fault = fault('old');

  const aGoal = (): plan.GoalChoice =>
    r.pick([
      { type: 'lose', targetKg: 70 + r.int(8), rateKg: 0.5 },
      { type: 'gain', targetKg: 90, rateKg: 0.25 },
      { type: 'maintain', targetKg: 81, rateKg: 0 },
    ] as const);
  const aProgram = (): plan.ProgramChoices => ({
    ...plan.choicesOf(null),
    diet: r.pick(['balanced', 'keto', 'lowCarb'] as const),
    extraDays: r.pick([null, [5, 6]]),
  });

  async function editMine() {
    const { goal, program } = planView(data, today());
    const earlier = planRows(data).goals.filter((g) => g.id !== goal?.id && g.id !== program?.goal_id);
    const roll = r.next();
    if (roll < 0.15 || !goal) await startGoal(data, aGoal());
    else if (roll < 0.25) await editGoal(data, { targetKg: 70 + r.int(20) });
    else if (roll < 0.35 && earlier.length > 0) await reopenGoal(data, r.pick(earlier).id);
    else if (roll < 0.45 && earlier.length > 0) await deleteGoal(data, r.pick(earlier).id);
    else if (roll < 0.55) await startProgram(data, aProgram());
    else if (roll < 0.65) await editProgram(data, aProgram());
    else if (roll < 0.75) await completeCheckIn(data);
    else if (roll < 0.85) await setPartialDay(data, addDays(today(), -r.int(10)), r.next() < 0.7);
    else await logWeight(data, { kg: 78 + r.int(6) });
  }

  function editOld() {
    const at = { today: today(), now: new Date(clock.now() - 2500).toISOString() };
    const rows = oldRows(old);
    const goal = plan.activeGoal(rows.goals);
    const ids = { goal: r.uuid(), program: r.uuid() };
    const save = (c: plan.PlanChange) => {
      for (const table of ['goals', 'programs', 'targets'] as const)
        for (const row of c[table]) old.put(table, row);
    };
    const earlier = rows.goals.filter((g) => g.id !== goal?.id);
    const roll = r.next();
    if (roll < 0.2 || !goal) save(plan.startGoal(rows, aGoal(), ids, at));
    else if (roll < 0.35 && earlier.length > 0) save(plan.reopenGoal(rows, r.pick(earlier).id, ids, at));
    else if (roll < 0.5 && earlier.length > 0) old.remove('goals', r.pick(earlier).id);
    else if (roll < 0.65) save(plan.startProgram(rows, aProgram(), ids, at));
    else if (roll < 0.75 && plan.activeProgram(rows.programs)) save(plan.editProgram(rows, aProgram(), at));
    else if (roll < 0.9) save({ goals: [], programs: [], targets: plan.issueTargets(rows, at, 'check_in') });
    else {
      const days = new Set([...rows.partialDays, addDays(at.today, -r.int(10))]);
      old.put('app_meta', { key: 'partial_days', value: plan.partialDaysText(days) });
    }
  }

  /** What the screens read: none of it may fail, whatever has arrived. */
  function look() {
    const view = planView(data, today());
    checkInPreview(data, today());
    currentWeek(data, today());
    partialDayList(data, today(), null);
    const { goals, programs } = planRows(data);
    if (goals.filter((g) => g.status === 'active').length > 1) seen.twoGoals++;
    if (programs.filter((p) => p.active === 1).length > 1) seen.twoPrograms++;
    // As it's stored; what's in use follows a goal that's there, if any is.
    const stored = plan.activeProgram(programs);
    if (stored && !goals.some((g) => g.id === stored.goal_id)) seen.goalGone++;
    if (view.goal && view.program) expect(view.program.goal_id).toBe(view.goal.id);
  }

  for (let step = 0; step < steps; step++) {
    clock.t += 1 + r.int(4 * HOUR);
    const roll = r.next();
    if (roll < 0.04) offline.mine = !offline.mine;
    else if (roll < 0.08) offline.old = !offline.old;
    else if (roll < 0.4) await editMine();
    else if (roll < 0.7) editOld();
    else if (roll < 0.85) await mine.engine.sync();
    else await old.sync();
    look();
  }

  mine.transport.fault = old.transport.fault = () => 'ok';
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      clock.t += 60_000;
      await mine.engine.sync();
      expect(await old.sync()).toBe(true);
    }
    expect(mine.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    const truth = server.snapshot() as Record<string, WireRow>;
    const here: Record<string, WireRow> = {};
    for (const table of MACRO_SYNC.tables) {
      for (const row of await mine.store.rows(table)) here[`${table}/${idOf(table, row)}`] = row;
    }
    expect(here).toEqual(whole(truth));
    expect(Object.fromEntries([...old.rows].map(([k, v]) => [k, v.row]))).toEqual(
      Object.fromEntries(
        Object.entries(truth).map(([k, row]) => [k, known(k.slice(0, k.indexOf('/')) as SyncTable, row)]),
      ),
    );
    look();
  };
  await settle();

  // The next change of the plan: a goal, or only the program.
  if (seed % 2 === 0 || !planView(data, today()).goal) await startGoal(data, aGoal());
  else await editProgram(data, aProgram());
  await settle();
  for (const rows of [planRows(data), oldRows(old)]) {
    expect(rows.goals.filter((g) => g.status === 'active')).toHaveLength(1);
    expect(rows.programs.filter((p) => p.active === 1)).toHaveLength(1);
  }
  seen.stale += server.results.stale;
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])('the plan ends up the same in both apps (seed %i)', (seed) =>
  run(seed, 200),
);

it('went through offline edits, conflicts, two goals at once and a goal that’s gone', () => {
  for (const [what, n] of Object.entries(seen)) expect([what, n > 0]).toEqual([what, true]);
});
