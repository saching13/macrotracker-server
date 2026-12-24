import { addDays, engine, plan } from '@macrotracker/shared';
import { diaryDay } from '../../src/data/diary';
import {
  checkInPreview,
  currentWeek,
  goalList,
  isSynced,
  partialDayList,
  planRows,
  planView,
  programDraft,
  weightList,
} from '../../src/data/plan';
import { testData } from '../../test/db';
import {
  goalRow,
  intakeRow,
  markSynced,
  programRow,
  seedPlan,
  upsertAll,
  weightRow,
} from '../../test/plan-rows';

/** Wednesday. */
const TODAY = '2026-12-23';
const open = () => testData(() => new Date(2026, 11, 23, 12));

it('reads what the rules need', async () => {
  const { data } = await open();
  await seedPlan(data, { weights: { [TODAY]: 80 }, intakes: { '2026-12-22': 2000 }, targets: null });
  await data.write([
    ...upsertAll('weight_entries', [weightRow(TODAY, 81, { id: 'second' })]),
    ...upsertAll('log_entries', [intakeRow('2026-12-22', 350.5, { id: 'snack' })]),
    ...upsertAll('app_meta', [
      { key: 'partial_days', value: '["2026-12-20"]' },
      { key: 'targets_update_dow', value: '3' },
    ]),
    ...upsertAll('targets', [
      // The newest is by day first, then by when it was made.
      { ...target('a', '2026-12-20'), generated_at: '2026-12-22T10:00:00.000Z' },
      { ...target('b', '2026-12-21'), generated_at: '2026-12-21T09:00:00.000Z' },
      { ...target('c', '2026-12-21'), generated_at: '2026-12-21T10:00:00.000Z' },
    ]),
  ]);
  const rows = planRows(data);
  expect(rows).toMatchObject({
    profile: { id: 'me' },
    goals: [{ id: 'goal-1' }],
    programs: [{ id: 'program-1' }],
    latestTargets: { id: 'c' },
    weights: { [TODAY]: 80.5 },
    intakes: { '2026-12-22': 2350.5 },
    checkInDow: 3,
  });
  expect([...rows.partialDays]).toEqual(['2026-12-20']);
});

const target = (id: string, date: string, more: Partial<plan.TargetRow> = {}): plan.TargetRow => ({
  id,
  effective_date: date,
  kcal: 2000,
  protein_g: 150,
  carb_g: 200,
  fat_g: 66,
  expenditure_estimate: 2500,
  generated_at: `${date}T09:00:00.000Z`,
  reason: 'check_in',
  weekday: null,
  ...more,
});

describe('before the first full sync', () => {
  it('has the rows, but no estimate and no check-in', async () => {
    const { data } = await open();
    await seedPlan(data, { synced: false });
    expect(isSynced(data)).toBe(false);
    expect(planView(data, TODAY)).toMatchObject({
      synced: false,
      profile: { id: 'me' },
      goal: { id: 'goal-1' },
      program: { id: 'program-1' },
      hasTargets: true,
      replay: null,
      checkIn: null,
    });
    expect(partialDayList(data, TODAY, null)).toEqual([]);
  });

  it('has them once it’s done, and none again after Reset', async () => {
    const { data, store } = await open();
    await seedPlan(data, { synced: false });
    planView(data, TODAY);
    await store.setMeta({ lastSyncedAt: '2026-12-23T08:00:00.000Z' });
    data.changed(['sync_state']);
    const view = planView(data, TODAY);
    expect(view.replay).toEqual(plan.replayRows(planRows(data), TODAY));
    expect(view.checkIn).toMatchObject({ lastCheckIn: '2026-12-16', isDue: true });
    await store.reset();
    expect(planView(data, TODAY)).toMatchObject({ synced: false, replay: null, profile: null });
  });
});

it('replays the history once, until something it uses changes', async () => {
  const { data } = await open();
  await seedPlan(data);
  const { replay } = planView(data, TODAY);
  expect(replay!.days).toHaveLength(30);
  await data.write(upsertAll('goals', [goalRow({ target_weight_kg: 70 })]));
  markSynced(data, '2026-12-23T11:00:00.000Z');
  const later = planView(data, TODAY);
  expect(later.goal!.target_weight_kg).toBe(70);
  expect(later.replay).toBe(replay);
  await data.write(upsertAll('log_entries', [intakeRow('2026-12-22', 900, { id: 'more' })]));
  const logged = planView(data, TODAY).replay;
  expect(logged).not.toBe(replay);
  await data.write(upsertAll('app_meta', [{ key: 'partial_days', value: '["2026-12-22"]' }]));
  expect(planView(data, TODAY).replay!.estimate).not.toEqual(logged!.estimate);
  expect(planView(data, addDays(TODAY, 1)).replay!.days).toHaveLength(31);
});

it('has no check-in without a program, or without a weigh-in to make targets from', async () => {
  const { data } = await open();
  await seedPlan(data);
  await data.write([{ table: 'programs', op: 'delete', id: 'program-1' }]);
  expect(planView(data, TODAY)).toMatchObject({ hasTargets: true, program: null, checkIn: null });
  const other = (await open()).data;
  await seedPlan(other);
  expect(planView(other, TODAY).checkIn).toMatchObject({ isDue: true });
  await other.write(
    [...Array(30).keys()].map((n) => ({
      table: 'weight_entries' as const,
      op: 'delete' as const,
      id: `weight-${addDays(TODAY, -n)}`,
    })),
  );
  expect(planView(other, TODAY)).toMatchObject({ replay: null, checkIn: null });
});

it('works out what a check-in changes once, from the history the plan already replayed', async () => {
  const { data } = await open();
  await seedPlan(data);
  const preview = checkInPreview(data, TODAY);
  expect(preview).toEqual(plan.checkInPreview(planRows(data), TODAY));
  expect(checkInPreview(data, TODAY)).toBe(preview);
  await data.write(upsertAll('log_entries', [intakeRow('2026-12-22', 900, { id: 'more' })]));
  expect(checkInPreview(data, TODAY)).not.toEqual(preview);
});

it('an empty account has nothing, and doesn’t fail', async () => {
  const { data } = await open();
  markSynced(data);
  expect(planView(data, TODAY)).toEqual({
    synced: true,
    profile: null,
    goal: null,
    program: null,
    replay: null,
    checkIn: null,
    checkInDow: 0,
    hasTargets: false,
  });
  expect(currentWeek(data, TODAY)).toEqual(Array(7).fill(null));
  expect(partialDayList(data, TODAY, null)).toEqual([]);
});

it('shows rows other apps wrote as they are', async () => {
  const { data } = await open();
  await seedPlan(data, {
    goal: { rate_unit: 'pct_per_week', target_weight_kg: null },
    program: { macro_style: null, calorie_floor: 'none', day_plan: 'not json' },
  });
  await data.write(
    upsertAll('app_meta', [
      { key: 'partial_days', value: '{' },
      { key: 'targets_update_dow', value: 'Monday' },
    ]),
  );
  const before = JSON.stringify(planRows(data));
  const view = planView(data, TODAY);
  expect(view).toMatchObject({ goal: { rate_unit: 'pct_per_week' }, program: { macro_style: null } });
  expect(view.checkInDow).toBe(0);
  expect(view.replay).not.toBeNull();
  expect(diaryDay(data, TODAY).partial).toBe(false);
  expect(JSON.stringify(planRows(data))).toBe(before);
});

it('two active goals and programs: the newest program, and the goal it follows', async () => {
  const { data } = await open();
  await seedPlan(data);
  await data.write([
    ...upsertAll('goals', [
      goalRow({ id: 'g2', created_at: '2026-06-01T00:00:00.000Z' }),
      goalRow({ id: 'g3', created_at: '2026-07-01T00:00:00.000Z', status: 'completed' }),
    ]),
    ...upsertAll('programs', [programRow({ id: 'p2', started_at: '2026-06-01T00:00:00.000Z' })]),
  ]);
  expect(planView(data, TODAY)).toMatchObject({ goal: { id: 'goal-1' }, program: { id: 'p2' } });
  await data.write(
    upsertAll('programs', [programRow({ id: 'p3', goal_id: 'g2', started_at: '2026-06-02T00:00:00.000Z' })]),
  );
  expect(planView(data, TODAY)).toMatchObject({ goal: { id: 'g2' }, program: { id: 'p3' } });
  expect(goalList(data).map((g) => g.id)).toEqual(['g3', 'g2', 'goal-1']);
  // The program's goal is gone or has ended: it follows the one that's left.
  await data.write([{ table: 'goals', op: 'delete', id: 'g2' }]);
  expect(planView(data, TODAY)).toMatchObject({
    goal: { id: 'goal-1' },
    program: { id: 'p3', goal_id: 'goal-1' },
  });
});

it('the week’s targets are what each weekday has today', async () => {
  const { data } = await open();
  await data.write(
    upsertAll('targets', [
      target('every', '2026-12-01', { kcal: 1000 }),
      target('mon-old', '2026-12-08', { kcal: 1100, weekday: 1 }),
      target('mon', '2026-12-15', { kcal: 1200, weekday: 1 }),
      target('sun', '2026-12-15', { kcal: 1300, weekday: 7 }),
      target('tomorrow', '2026-12-24', { kcal: 9000 }),
    ]),
  );
  expect(currentWeek(data, TODAY).map((t) => t?.kcal)).toEqual([1200, 1000, 1000, 1000, 1000, 1000, 1300]);
  // Later rows for every day replace a weekday's own.
  await data.write(upsertAll('targets', [target('all', '2026-12-20', { kcal: 1500 })]));
  expect(currentWeek(data, TODAY).map((t) => t?.kcal)).toEqual(Array(7).fill(1500));
});

it('a program’s draft is what the rules say, and needs something to go on', async () => {
  const { data } = await open();
  const all: Partial<plan.ProgramChoices>[] = [
    {},
    { diet: 'keto', protein: 'high', extraDays: [5, 6], floor: 'low' },
    { style: 'collaborative', training: 'lifting' },
    { style: 'manual' },
  ];
  await seedPlan(data, {
    goal: { goal_type: 'maintain', target_weight_kg: 79 },
    program: { goal_type: 'maintain' },
  });
  for (const some of all) {
    const choices = { ...plan.choicesOf(null), ...some };
    const week = programDraft(data, choices, TODAY);
    expect(week).toHaveLength(7);
    expect(week).toEqual(plan.draftWeek(planRows(data), choices, TODAY));
  }
  for (const seed of [
    { synced: false },
    { weights: null },
    { profile: null },
    { goal: null, program: null },
  ]) {
    const { data: less } = await open();
    await seedPlan(less, seed);
    expect(programDraft(less, plan.choicesOf(null), TODAY)).toBeNull();
  }
});

it('days that look partly logged, newest first', async () => {
  const { data } = await open();
  const kcal = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [addDays(TODAY, -i), i === 3 || i === 50 ? 300 : 2100]),
  );
  await seedPlan(data, { intakes: kcal });
  await data.write(upsertAll('app_meta', [{ key: 'partial_days', value: '["2026-12-18"]' }]));
  const recent = [
    { date: '2026-12-20', kcal: 300, marked: false },
    { date: '2026-12-18', kcal: 2100, marked: true },
  ];
  expect(partialDayList(data, TODAY, engine.PARTIAL_LOOKBACK_DAYS)).toEqual(recent);
  expect(partialDayList(data, TODAY, null)).toEqual([
    ...recent,
    { date: addDays(TODAY, -50), kcal: 300, marked: false },
  ]);
});

it('weigh-ins, newest day first, then newest made', async () => {
  const { data } = await open();
  await data.write(
    upsertAll('weight_entries', [
      weightRow('2026-12-20', 80, { id: 'a', created_at: '2026-12-23T07:00:00.000Z' }),
      weightRow('2026-12-22', 81, { id: 'b', created_at: '2026-12-22T07:00:00.000Z' }),
      weightRow('2026-12-22', 82, { id: 'c', created_at: '2026-12-22T19:00:00.000Z' }),
    ]),
  );
  expect(weightList(data).map((w) => w.id)).toEqual(['c', 'b', 'a']);
});
