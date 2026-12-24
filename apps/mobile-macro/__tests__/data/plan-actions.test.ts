import type { LocalWrite } from '@macrotracker/mobile-core/sync';
import { addDays, plan, type SyncTable } from '@macrotracker/shared';
import { targetsOn } from '../../src/data/diary';
import type { MacroData } from '../../src/data/macro-data';
import { isSynced, planRows, planView } from '../../src/data/plan';
import {
  completeCheckIn,
  deleteGoal,
  deleteWeight,
  editGoal,
  editProgram,
  issueInitialTargets,
  logWeight,
  reopenGoal,
  restoreWeight,
  saveProfile,
  setCheckInDay,
  setPartialDay,
  setUp,
  skipSetup,
  startGoal,
  startProgram,
} from '../../src/data/plan-actions';
import { readPref } from '../../src/prefs/prefs';
import { macroTables } from '../../src/db/schema';
import { testData, type TestDb } from '../../test/db';
import { goalRow, markSynced, programRow, seedPlan, upsertAll, weightRow } from '../../test/plan-rows';

/** Wednesday. */
const TODAY = '2026-12-23';
const NOON = new Date(2026, 11, 23, 12);
const NOW = NOON.toISOString();
const SYNCING = 'Your account is still syncing to this phone. Try again when it’s done.';

/** The data layer over a seeded account; `writes` starts empty after it. */
async function account(seed: Parameters<typeof seedPlan>[1] = {}, now: () => Date = () => NOON) {
  const t = await testData(now);
  await seedPlan(t.data, { today: TODAY, ...seed });
  t.writes.length = 0;
  return t;
}
const everything = (db: TestDb) =>
  Object.fromEntries(
    Object.entries(macroTables).map(([name, table]) => [name, db.select().from(table).all()]),
  );
const inTable = (writes: LocalWrite<SyncTable>[], table: SyncTable) =>
  writes.flatMap((w) => (w.table === table && w.op === 'upsert' ? [w.row as Record<string, unknown>] : []));
const macros = (t: { kcal: number; protein_g: number; carb_g: number; fat_g: number } | null) =>
  t && [t.kcal, t.protein_g, t.carb_g, t.fat_g];
const expectedWeek = (data: MacroData, today = TODAY) => {
  const rows = planRows(data);
  return plan.weekFor(rows, plan.replayRows(rows, today)!)!.map((t) => [t.kcal, t.proteinG, t.carbG, t.fatG]);
};

const LOSE: plan.GoalChoice = { type: 'lose', targetKg: 72, rateKg: 0.4 };
const CHOICES = plan.choicesOf(null);
const DRAFT: plan.SetupDraft = {
  ...plan.newDraft('en-GB'),
  birthDate: '1990-05-04',
  heightCm: 180,
  weightKg: 82,
};

describe('before the first full sync', () => {
  const actions: [string, (data: MacroData) => Promise<unknown>][] = [
    ['startGoal', (d) => startGoal(d, LOSE)],
    ['editGoal', (d) => editGoal(d, { rateKg: 0.3 })],
    ['reopenGoal', (d) => reopenGoal(d, 'goal-1')],
    ['deleteGoal', (d) => deleteGoal(d, 'goal-0')],
    ['startProgram', (d) => startProgram(d, CHOICES)],
    ['editProgram', (d) => editProgram(d, CHOICES)],
    ['completeCheckIn', completeCheckIn],
    ['setPartialDay', (d) => setPartialDay(d, '2026-12-22', true)],
    ['setUp', (d) => setUp(d, DRAFT)],
    ['saveProfile', (d) => saveProfile(d, { height_cm: 181 })],
    ['setCheckInDay', (d) => setCheckInDay(d, 2)],
  ];
  it.each(actions)('%s waits, and writes nothing', async (_name, run) => {
    const { data, writes } = await account({ synced: false });
    await expect(run(data)).rejects.toThrow(SYNCING);
    expect(writes).toEqual([]);
  });

  it('a weigh-in can be logged, deleted and brought back', async () => {
    const { data, writes } = await account({ synced: false });
    const id = await logWeight(data, { kg: 80 });
    const row = await deleteWeight(data, id);
    await restoreWeight(data, row!);
    expect(writes).toHaveLength(3);
  });
});

describe('goals', () => {
  it('a new goal, its program and the week’s targets are one write', async () => {
    const { data, writes } = await account();
    const trend = planView(data, TODAY).replay!.estimate.trendWeightKg;
    await startGoal(data, LOSE);
    expect(writes).toHaveLength(1);
    const [w] = writes;
    expect(w!.map((x) => x.table)).toEqual([
      'goals',
      'goals',
      'programs',
      'programs',
      ...Array<string>(7).fill('targets'),
    ]);
    const [goal, before] = inTable(w!, 'goals');
    expect(goal).toEqual({
      id: expect.any(String),
      goal_type: 'lose',
      start_date: TODAY,
      start_weight_kg: trend,
      target_weight_kg: 72,
      rate_value: 0.4,
      rate_unit: 'mass_per_week',
      status: 'active',
      created_at: NOW,
      ended_at: null,
    });
    expect(before).toEqual(goalRow({ status: 'archived', ended_at: NOW }));
    const [program, old] = inTable(w!, 'programs');
    expect(program).toEqual(
      programRow({
        id: program!.id as string,
        goal_id: goal!.id as string,
        rate_value: 0.4,
        started_at: NOW,
      }),
    );
    expect(old).toEqual(programRow({ active: 0 }));
    const issued = inTable(w!, 'targets');
    expect(issued.map((t) => [t.id, t.weekday, t.effective_date, t.reason, t.generated_at])).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((d) => [plan.targetsId(TODAY, d), d, TODAY, 'goal_change', NOW]),
    );
    expect(new Set(issued.map((t) => t.expenditure_estimate)).size).toBe(1);
    expect(macros(targetsOn(data, TODAY))).toEqual(expectedWeek(data)[2]);
  });

  it('a write that fails changes nothing', async () => {
    const { data, db, store } = await account();
    const before = everything(db);
    // The goal and the program are written by then.
    db.run(`create trigger full before insert on targets when new.weekday = 7
      begin select raise(abort, 'The disk is full.'); end`);
    await expect(startGoal(data, LOSE)).rejects.toThrow();
    expect(everything(db)).toEqual(before);
    const pending = await store.pendingCount();
    db.run('drop trigger full');
    await startGoal(data, LOSE);
    expect(await store.pendingCount()).toBeGreaterThan(pending);
    expect(everything(db)).not.toEqual(before);
  });

  it('the same day twice is seven targets, and one goal and program in use', async () => {
    const { data, db } = await account({ targets: null });
    await startGoal(data, LOSE);
    await startGoal(data, { type: 'maintain', targetKg: 80, rateKg: 0 });
    const all = everything(db);
    expect(all.targets).toHaveLength(7);
    expect(planRows(data).goals.filter((g) => g.status === 'active')).toHaveLength(1);
    expect(planRows(data).programs.filter((p) => p.active === 1)).toHaveLength(1);
    expect(macros(targetsOn(data, TODAY))).toEqual(expectedWeek(data)[2]);
  });

  it('needs a profile and a weigh-in', async () => {
    const none = await account({ weights: null });
    await expect(startGoal(none.data, LOSE)).rejects.toThrow('Log your weight first.');
    // From a phone where it's already tomorrow.
    const ahead = await account({ weights: { [addDays(TODAY, 1)]: 80 } });
    await expect(startGoal(ahead.data, LOSE)).rejects.toThrow('Log your weight first.');
    const who = await account({ profile: null });
    await expect(startGoal(who.data, LOSE)).rejects.toThrow('Set up your plan first.');
    expect([none.writes, ahead.writes, who.writes]).toEqual([[], [], []]);
  });

  it('is saved without targets when there’s no program yet', async () => {
    const { data, writes } = await account({ goal: null, program: null, targets: null });
    await startGoal(data, LOSE);
    expect(writes[0]!.map((w) => w.table)).toEqual(['goals']);
  });

  it.each([
    [{ targetKg: 0 }],
    [{ targetKg: 300 }],
    [{ targetKg: Number.POSITIVE_INFINITY }],
    [{ rateKg: 0 }],
    [{ rateKg: -1 }],
    [{ rateKg: Number.NaN }],
  ])('refuses %j', async (wrong) => {
    const { data, writes } = await account();
    await expect(startGoal(data, { ...LOSE, ...wrong })).rejects.toThrow(/^(Enter a target|Choose a pace)/);
    await expect(editGoal(data, wrong)).rejects.toThrow(/^(Enter a target|Choose a pace)/);
    expect(writes).toEqual([]);
  });

  it('editing changes only what’s given', async () => {
    const { data } = await account({ goal: { rate_value: 0.45359237 } });
    await editGoal(data, { targetKg: 71 });
    const { goal, program } = planView(data, TODAY);
    expect(goal).toEqual(goalRow({ rate_value: 0.45359237, target_weight_kg: 71 }));
    expect(program).toMatchObject({ goal_id: 'goal-1', rate_value: 0.45359237 });
    await editGoal(data, { targetKg: null });
    expect(planView(data, TODAY).goal!.target_weight_kg).toBeNull();
  });

  it('reopens an earlier goal in place of the current one', async () => {
    const { data } = await account();
    await startGoal(data, LOSE);
    const { goal: current } = planView(data, TODAY);
    await reopenGoal(data, 'goal-1');
    expect(planView(data, TODAY)).toMatchObject({
      goal: { id: 'goal-1', ended_at: null },
      program: { goal_id: 'goal-1', rate_value: 0.5 },
    });
    expect(planRows(data).goals.find((g) => g.id === current!.id)!.status).toBe('archived');
    await expect(reopenGoal(data, 'gone')).rejects.toThrow('This goal was deleted.');
  });

  it('deletes an earlier goal only, never one that’s in use', async () => {
    const { data, writes } = await account();
    await startGoal(data, LOSE);
    const { goal } = planView(data, TODAY);
    writes.length = 0;
    await expect(deleteGoal(data, goal!.id)).rejects.toThrow('This is your current goal');
    await expect(deleteGoal(data, 'gone')).rejects.toThrow('This goal was deleted.');
    expect(writes).toEqual([]);
    await deleteGoal(data, 'goal-1');
    expect(writes).toEqual([[{ table: 'goals', op: 'delete', id: 'goal-1' }]]);
    // Two phones offline: the newest program can have been made for a goal that has ended since.
    await data.write([
      ...upsertAll('goals', [goalRow({ id: 'followed', status: 'archived' })]),
      ...upsertAll('programs', [
        programRow({ id: 'newest', goal_id: 'followed', started_at: '2026-12-24T00:00:00.000Z' }),
      ]),
    ]);
    const follows = { goal: { id: goal!.id }, program: { id: 'newest', goal_id: goal!.id } };
    expect(planView(data, TODAY)).toMatchObject(follows);
    await deleteGoal(data, 'followed');
    expect(planView(data, TODAY)).toMatchObject(follows);
  });
});

describe('programs', () => {
  it('a new one replaces the current one, and issues targets', async () => {
    const { data, writes } = await account();
    await startProgram(data, { ...CHOICES, diet: 'keto' });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.map((w) => w.table)).toEqual([
      'programs',
      'programs',
      ...Array<string>(7).fill('targets'),
    ]);
    expect(inTable(writes[0]!, 'targets')[0]).toMatchObject({ reason: 'program_change' });
    expect(planView(data, TODAY).program).toMatchObject({ macro_style: 'keto', goal_id: 'goal-1' });
    expect(macros(targetsOn(data, TODAY))).toEqual(expectedWeek(data)[2]);
  });

  it('editing keeps the row', async () => {
    const { data } = await account();
    await editProgram(data, { ...CHOICES, protein: 'high' });
    expect(planRows(data).programs).toEqual([programRow({ protein_level: 'high' })]);
  });

  it('turns off the older of two active goals too', async () => {
    const { data } = await account();
    await data.write([
      ...upsertAll('goals', [goalRow({ id: 'g2', created_at: '2026-06-01T00:00:00.000Z' })]),
      ...upsertAll('programs', [
        programRow({ id: 'p2', goal_id: 'g2', started_at: '2026-06-01T00:00:00.000Z' }),
      ]),
    ]);
    await editProgram(data, { ...CHOICES, protein: 'high' });
    const { goals, programs } = planRows(data);
    expect(goals.filter((g) => g.status === 'active').map((g) => g.id)).toEqual(['g2']);
    expect(goals.find((g) => g.id === 'goal-1')).toEqual(goalRow({ status: 'archived', ended_at: NOW }));
    expect(programs.filter((p) => p.active === 1).map((p) => p.id)).toEqual(['p2']);
  });

  const day = (kcal: number, grams = 100) => ({
    calorieShare: 1,
    carbShare: 0.5,
    fixed: { kcal, proteinG: grams, carbG: grams, fatG: grams, effectiveDate: null },
  });
  const manual = (days: plan.ProgramChoices['days']): plan.ProgramChoices => ({
    ...CHOICES,
    style: 'manual',
    days,
  });
  it('refuses one that isn’t finished', async () => {
    const { data, writes } = await account({ program: { program_style: 'manual' } });
    const six = [...Array(6).fill(day(2000)), { ...day(0), fixed: null }] as ReturnType<typeof day>[];
    for (const save of [startProgram, editProgram]) {
      await expect(save(data, manual(null))).rejects.toThrow('Set the targets of all seven days first.');
      await expect(save(data, manual(six))).rejects.toThrow('Set the targets of all seven days first.');
      await expect(save(data, { ...CHOICES, extraDays: [] })).rejects.toThrow('Choose at least one day.');
      for (const wrong of [day(10_001), day(2000, 1001), day(-1), day(Number.NaN)]) {
        await expect(save(data, manual([...Array<typeof wrong>(6).fill(day(0, 0)), wrong]))).rejects.toThrow(
          'One of the days has a number that’s too low or too high.',
        );
      }
    }
    expect(writes).toEqual([]);
    await startProgram(data, manual(Array(7).fill(day(1900)) as ReturnType<typeof day>[]));
    expect(macros(targetsOn(data, TODAY))).toEqual([1900, 100, 100, 100]);
  });

  it('needs a goal, or a program to edit', async () => {
    const { data, writes } = await account({ goal: null, program: null, targets: null });
    await expect(startProgram(data, CHOICES)).rejects.toThrow('Set a goal first.');
    await expect(editProgram(data, CHOICES)).rejects.toThrow('Set a program first.');
    await expect(editGoal(data, { rateKg: 0.3 })).rejects.toThrow('Set a goal first.');
    await expect(completeCheckIn(data)).rejects.toThrow('Set a program first.');
    expect(writes).toEqual([]);
  });
});

describe('the day at the moment of saving', () => {
  /** A clock in a time zone: this process has only one. */
  const zoned = (iso: string, timeZone: string): Date => {
    const d = new Date(iso);
    const part = (type: string) =>
      Number(
        new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
          .formatToParts(d)
          .find((p) => p.type === type)!.value,
      );
    return Object.assign(d, {
      getFullYear: () => part('year'),
      getMonth: () => part('month') - 1,
      getDate: () => part('day'),
    });
  };
  it.each([
    ['Pacific/Auckland', '2026-12-23T10:59:59.000Z', '2026-12-23'],
    ['Pacific/Auckland', '2026-12-23T11:00:01.000Z', '2026-12-24'],
    ['America/Los_Angeles', '2026-12-24T07:59:59.000Z', '2026-12-23'],
    ['America/Los_Angeles', '2026-12-24T08:00:01.000Z', '2026-12-24'],
  ])('in %s at %s it’s %s', async (zone, iso, date) => {
    const { data, writes } = await account({}, () => zoned(iso, zone));
    await completeCheckIn(data);
    const id = await logWeight(data, { kg: 80 });
    expect(inTable(writes[0]!, 'targets')).toHaveLength(7);
    for (const t of inTable(writes[0]!, 'targets')) {
      expect([t.effective_date, t.generated_at, t.reason]).toEqual([date, iso, 'check_in']);
    }
    expect(inTable(writes[1]!, 'weight_entries')).toMatchObject([{ id, local_date: date }]);
    await expect(logWeight(data, { kg: 80, date: addDays(date, 1) })).rejects.toThrow('after today');
  });
});

describe('partly logged days', () => {
  it('keeps the other days, changes the estimate, and the check-in uses it', async () => {
    const { data, db, writes } = await account({ intakes: { ...week(2100), '2026-12-20': 300 } });
    await data.write(upsertAll('app_meta', [{ key: 'partial_days', value: '["2026-12-10"]' }]));
    writes.length = 0;
    const before = planView(data, TODAY).replay!.estimate.expenditureKcal;
    await setPartialDay(data, '2026-12-20', true);
    const after = planView(data, TODAY).replay!.estimate.expenditureKcal;
    expect(after).not.toBe(before);
    expect(everything(db).app_meta).toEqual([{ key: 'partial_days', value: '["2026-12-10","2026-12-20"]' }]);
    await completeCheckIn(data);
    expect(inTable(writes.at(-1)!, 'targets')[0]!.expenditure_estimate).toBe(after);
    await setPartialDay(data, '2026-12-20', false);
    expect([...planRows(data).partialDays]).toEqual(['2026-12-10']);
    writes.length = 0;
    await setPartialDay(data, '2026-12-20', false);
    expect(writes).toEqual([]);
    await expect(setPartialDay(data, '2026-02-30', true)).rejects.toThrow('Not a date');
  });
  const week = (kcal: number) =>
    Object.fromEntries(Array.from({ length: 30 }, (_, i) => [addDays(TODAY, -i), kcal]));
});

describe('setup', () => {
  const EMPTY = { profile: null, goal: null, program: null, weights: null, intakes: null, targets: null };

  it('saves everything in one write', async () => {
    const { data, writes } = await account(EMPTY);
    await setUp(data, DRAFT);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.map((w) => w.table)).toEqual([
      'user_profile',
      'weight_entries',
      'goals',
      'programs',
      ...Array<string>(7).fill('targets'),
    ]);
    expect(planView(data, TODAY)).toMatchObject({ hasTargets: true, profile: { height_cm: 180 } });
    expect(inTable(writes[0]!, 'targets')[0]!.reason).toBe('initial');
  });

  it('writes nothing when a profile arrived meanwhile', async () => {
    const { data, writes } = await account({ ...EMPTY, profile: {} });
    await expect(setUp(data, DRAFT)).rejects.toThrow('This account is already set up.');
    expect(writes).toEqual([]);
  });

  it('skipping is remembered by account, on this phone', async () => {
    const { data, db, writes } = await account({ ...EMPTY, synced: false });
    const version = data.version(['prefs']);
    await skipSetup(data, 'a');
    await skipSetup(data, 'b');
    await skipSetup(data, 'a');
    expect(readPref(db, 'setup_skipped')).toEqual(['a', 'b']);
    expect(data.version(['prefs'])).toBeGreaterThan(version);
    expect(writes).toEqual([]);
  });
});

describe('the profile', () => {
  it('is one row: no program and no targets', async () => {
    const { data, writes } = await account();
    await saveProfile(data, { height_cm: 181.5, sex: 'other' });
    expect(writes).toEqual([
      [
        {
          table: 'user_profile',
          op: 'upsert',
          row: { ...planRows(data).profile, height_cm: 181.5, sex: 'other' },
        },
      ],
    ]);
    await saveProfile(data, { height_cm: 181.5 });
    expect(writes).toHaveLength(1);
  });

  it('refuses what setup does', async () => {
    const { data, writes } = await account({ profile: { height_cm: 100 } });
    await expect(saveProfile(data, { height_cm: 90 })).rejects.toThrow(
      'Enter a height between 120 and 230 cm.',
    );
    await expect(saveProfile(data, { height_cm: Number.NaN })).rejects.toThrow('Enter a height');
    await expect(saveProfile(data, { birth_date: '2020-01-01' })).rejects.toThrow(
      'Enter an age between 13 and 100.',
    );
    expect(writes).toEqual([]);
    // One another app saved isn't in the way of changing something else.
    await saveProfile(data, { sex: 'female' });
    expect(planRows(data).profile).toMatchObject({ sex: 'female', height_cm: 100 });
    const none = await account({ profile: null });
    await expect(saveProfile(none.data, { sex: 'male' })).rejects.toThrow('no profile yet');
  });

  it('the check-in day', async () => {
    const { data } = await account();
    await setCheckInDay(data, 4);
    expect(planView(data, TODAY).checkInDow).toBe(4);
    for (const wrong of [-1, 7, 1.5])
      await expect(setCheckInDay(data, wrong)).rejects.toThrow('Not a weekday');
  });
});

describe('weigh-ins', () => {
  it('today, or a day before it', async () => {
    const { data, writes } = await account({ weights: null });
    const id = await logWeight(data, { kg: 72.5 });
    await logWeight(data, { kg: 500, date: '2026-12-01' });
    await logWeight(data, { kg: 20, date: TODAY });
    expect(inTable(writes[0]!, 'weight_entries')).toEqual([
      { id, local_date: TODAY, weight_kg: 72.5, source: 'manual', health_uuid: null, created_at: NOW },
    ]);
    expect(planRows(data).weights).toEqual({ '2026-12-01': 500, [TODAY]: 46.25 });
  });

  it.each([0, 19.9, 500.1, Number.NaN])('refuses %d kg', async (kg) => {
    const { data, writes } = await account();
    await expect(logWeight(data, { kg })).rejects.toThrow('Enter a weight between 20 and 500 kg.');
    expect(writes).toEqual([]);
  });

  it('refuses tomorrow, and what isn’t a date', async () => {
    const { data, writes } = await account();
    await expect(logWeight(data, { kg: 80, date: '2026-12-24' })).rejects.toThrow('after today');
    await expect(logWeight(data, { kg: 80, date: '2026-02-30' })).rejects.toThrow('Not a date');
    expect(writes).toEqual([]);
  });

  it('comes back whole after being deleted', async () => {
    const { data, db } = await account();
    const row = weightRow('2026-12-02', 79.123, { id: 'w', source: 'health', health_uuid: 'h-1' });
    await data.write(upsertAll('weight_entries', [row]));
    const before = everything(db).weight_entries;
    expect(await deleteWeight(data, 'w')).toEqual(row);
    expect(await deleteWeight(data, 'w')).toBeNull();
    await restoreWeight(data, row);
    expect(everything(db).weight_entries).toEqual(before);
  });
});

describe('the first targets', () => {
  it('are issued once', async () => {
    const { data, writes } = await account({ targets: null });
    await Promise.all([issueInitialTargets(data), issueInitialTargets(data)]);
    expect(writes).toHaveLength(1);
    expect(inTable(writes[0]!, 'targets').map((t) => t.reason)).toEqual(Array(7).fill('initial'));
  });

  it.each([
    ['not synced', { targets: null, synced: false }],
    ['only old targets', { targets: '2026-12-01' }],
    ['no profile', { targets: null, profile: null }],
    ['no program', { targets: null, program: null }],
    ['no weigh-in', { targets: null, weights: null }],
  ])('aren’t with %s', async (_what, seed) => {
    const { data, writes } = await account(seed);
    await issueInitialTargets(data);
    expect(writes).toEqual([]);
    markSynced(data);
    expect(isSynced(data)).toBe(true);
  });
});
