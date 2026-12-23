import { FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { rng } from '@macrotracker/mobile-core/test/rng';
import { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { MACRO_SYNC, plan, type SyncTable } from '@macrotracker/shared';
import { currentWeek, planRows, planView } from '../../src/data/plan';
import {
  completeCheckIn,
  deleteGoal,
  editGoal,
  editProgram,
  setUp,
  startGoal,
  startProgram,
} from '../../src/data/plan-actions';
import { localDate } from '../../src/time';
import { newApp } from '../../test/two-apps';

/* Two phones each change the plan while offline: the goal that's shown and the targets agree afterwards. */

async function two() {
  const r = rng(1);
  const clock = new ManualClock();
  const server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
  const a = await newApp(server, clock, r);
  const b = await newApp(server, clock, r);
  await a.engine.sync();
  await setUp(a.data, {
    ...plan.newDraft('en-GB'),
    birthDate: '1990-05-04',
    heightCm: 180,
    weightKg: 82,
  });
  await a.engine.sync();
  await b.engine.sync();
  clock.t += 3_600_000;
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      clock.t += 60_000;
      await a.engine.sync();
      await b.engine.sync();
    }
  };
  return { a: a.data, b: b.data, clock, settle };
}
type Phones = Awaited<ReturnType<typeof two>>;

const other = { ...plan.choicesOf(null), diet: 'keto' as const };
const cases: [string, (p: Phones) => Promise<void>, 'gain' | 'lose', number][] = [
  ['a new program', (p) => startProgram(p.b, other), 'gain', 0.25],
  ['the program', (p) => editProgram(p.b, other), 'gain', 0.25],
  // It was the last to say what the goal is.
  ['the pace', (p) => editGoal(p.b, { rateKg: 0.75 }), 'lose', 0.75],
];

it.each(cases)('a new goal on one and %s on the other: one plan', async (_, change, type, rate) => {
  const p = await two();
  await startGoal(p.a, { type: 'gain', targetKg: 90, rateKg: 0.25 });
  p.clock.t += 60_000;
  await change(p);
  await p.settle();
  for (const data of [p.a, p.b]) {
    const { goal, program } = planView(data, localDate(data.now()));
    expect(goal).toMatchObject({ goal_type: type, rate_value: rate });
    expect(program).toMatchObject({ goal_type: type, rate_value: rate, goal_id: goal!.id });
  }

  // A check-in puts what's stored right too: other apps read the program's own numbers.
  p.clock.t += 7 * 86_400_000;
  await completeCheckIn(p.a);
  const today = localDate(p.a.now());
  const { replay } = planView(p.a, today);
  const monday = currentWeek(p.a, today)[0]!.kcal;
  if (type === 'gain') expect(monday).toBeGreaterThan(replay!.estimate.expenditureKcal);
  else expect(monday).toBeLessThan(replay!.estimate.expenditureKcal);
  await p.settle();
  const { goals, programs } = planRows(p.b);
  const active = programs.filter((x) => x.active === 1);
  expect(active).toHaveLength(1);
  expect(goals.filter((g) => g.status === 'active').map((g) => g.id)).toEqual([active[0]!.goal_id]);
  expect(active[0]).toMatchObject({ goal_type: type, rate_value: rate });

  // And the goal that ended is only a past one.
  for (const g of goals.filter((x) => x.status !== 'active')) await deleteGoal(p.b, g.id);
  expect(planRows(p.b).goals).toHaveLength(1);
});

it('a check-in leaves a plan that agrees as it is', async () => {
  const p = await two();
  const before = planRows(p.a);
  p.clock.t += 7 * 86_400_000;
  await completeCheckIn(p.a);
  expect(planRows(p.a).goals).toEqual(before.goals);
  expect(planRows(p.a).programs).toEqual(before.programs);
});
