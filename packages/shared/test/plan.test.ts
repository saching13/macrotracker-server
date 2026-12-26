import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, engine, plan } from '../src/index.js';

const TODAY = '2026-12-23';
const NOW = '2026-12-23T18:30:00.000Z';
const EARLIER = '2026-11-01T08:00:00.000Z';
const at: plan.At = { today: TODAY, now: NOW };
const ids = { goal: 'new-goal', program: 'new-program', weight: 'new-weight' };

/** 80 kg and 2,600 kcal a day: the owner's table. */
const profile: plan.ProfileRow = {
  id: 'me',
  sex: 'male',
  birth_date: addDays(TODAY, -13885),
  height_cm: 170,
  activity_seed: 'moderately_active',
  unit_mass: 'kg',
  unit_energy: 'kcal',
  created_at: EARLIER,
};
const goal = (more: Partial<plan.GoalRow> = {}): plan.GoalRow => ({
  id: 'goal',
  goal_type: 'lose',
  start_date: '2026-11-01',
  start_weight_kg: 84,
  target_weight_kg: 74,
  rate_value: 0.5,
  rate_unit: 'mass_per_week',
  status: 'active',
  created_at: EARLIER,
  ended_at: null,
  ...more,
});
const program = (more: Partial<plan.ProgramRow> = {}): plan.ProgramRow => ({
  id: 'program',
  goal_type: 'lose',
  rate_value: 0.5,
  rate_unit: 'mass_per_week',
  diet_style: 'balanced',
  protein_policy: 'g_per_kg_bodyweight',
  custom_protein_pct: null,
  custom_carb_pct: null,
  custom_fat_pct: null,
  program_style: 'coached',
  macro_style: 'balanced',
  protein_level: 'moderate',
  day_plan: null,
  calorie_floor: 'standard',
  training: 'none',
  goal_id: 'goal',
  started_at: EARLIER,
  active: 1,
  ...more,
});
const SPLIT = {
  diet_style: 'custom',
  macro_style: 'custom',
  custom_protein_pct: 30,
  custom_carb_pct: 40,
  custom_fat_pct: 30,
};
const rows = (more: Partial<plan.PlanRows> = {}): plan.PlanRows => ({
  profile,
  goals: [goal()],
  programs: [program()],
  latestTargets: null,
  weights: { [TODAY]: 80 },
  intakes: {},
  partialDays: new Set(),
  checkInDow: 0,
  ...more,
});
const choices = (more: Partial<plan.ProgramChoices> = {}): plan.ProgramChoices => ({
  ...plan.choicesOf(null),
  ...more,
});
const evenDays: engine.DayPlan[] = Array.from({ length: 7 }, () => ({
  calorieShare: 1,
  carbShare: 0.5,
  fixed: null,
}));
const manualDays = evenDays.map((d, i) => ({
  ...d,
  fixed: { kcal: 2000 + i, proteinG: 150, carbG: 200, fatG: 66.5, effectiveDate: null },
}));
const macros = (t: plan.TargetRow) => [t.kcal, t.protein_g, t.carb_g, t.fat_g];
const weekMacros = (w: engine.WeekPlan | null) => w!.map((t) => [t.kcal, t.proteinG, t.carbG, t.fatG]);

describe('targetsId', () => {
  it('is the app’s id', () => {
    expect(plan.targetsId('2026-11-03', 1)).toBe('e1a6dca5-e284-51fe-82e5-5b1555d08b53');
    const wire = JSON.parse(
      readFileSync(new URL('../../../fixtures/sync/wire_rows.json', import.meta.url), 'utf8'),
    ) as { targets: plan.TargetRow[] };
    expect(wire.targets).toHaveLength(7);
    for (const t of wire.targets) expect(plan.targetsId(t.effective_date, t.weekday!)).toBe(t.id);
  });

  it('is a version 5 uuid', () => {
    const v5 = (name: string) => {
      const url = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
      const h = createHash('sha1').update(url).update(name).digest().subarray(0, 16);
      h[6] = (h[6]! & 0x0f) | 0x50;
      h[8] = (h[8]! & 0x3f) | 0x80;
      return h.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    };
    for (let i = 0; i < 1000; i++) {
      const date = engine.fromDay(Math.floor(Math.random() * 40_000));
      const weekday = (i % 7) + 1;
      expect(plan.targetsId(date, weekday)).toBe(v5(`macrotracker:targets:${date}:${weekday}`));
    }
  });
});

describe('several active goals and programs', () => {
  const goals = [
    goal({ id: 'a' }),
    goal({ id: 'c', created_at: '2026-11-05T08:00:00.000Z' }),
    goal({ id: 'b', created_at: '2026-11-05T08:00:00.000Z' }),
    goal({ id: 'z', status: 'archived', created_at: '2026-12-01T08:00:00.000Z' }),
  ];
  const programs = [
    program({ id: 'a' }),
    program({ id: 'c', started_at: '2026-11-05T08:00:00.000Z', training: 'both' }),
    program({ id: 'b', started_at: '2026-11-05T08:00:00.000Z' }),
    program({ id: 'z', active: 0, started_at: '2026-12-01T08:00:00.000Z' }),
  ];
  const two = rows({ goals, programs });
  const after = <T extends { id: string }>(before: readonly T[], next: readonly T[]) => [
    ...new Map([...before, ...next].map((r) => [r.id, r])).values(),
  ];
  const activeIds = (c: plan.PlanChange) => [
    after(goals, c.goals).flatMap((g) => (g.status === 'active' ? g.id : [])),
    after(programs, c.programs).flatMap((p) => (p.active === 1 ? p.id : [])),
  ];

  it('the newest counts, in any order of rows', () => {
    expect(plan.activeGoal(goals)?.id).toBe('c');
    expect(plan.activeGoal([...goals].reverse())?.id).toBe('c');
    expect(plan.activeProgram(programs)?.id).toBe('c');
    expect(plan.activeProgram([...programs].reverse())?.id).toBe('c');
    expect(plan.activeGoal([])).toBeNull();
    expect(plan.activeProgram([])).toBeNull();
  });

  it('every change leaves one of each', () => {
    const start = plan.startGoal(two, { type: 'gain', targetKg: 85, rateKg: 0.2 }, ids, at);
    expect(activeIds(start)).toEqual([['new-goal'], ['new-program']]);
    expect(start.goals.find((g) => g.id === 'a')).toMatchObject({ status: 'archived', ended_at: NOW });
    expect(start.programs[0]).toMatchObject({ goal_type: 'gain', training: 'both', goal_id: 'new-goal' });
    expect(activeIds(plan.editGoal(two, { targetKg: 70 }, ids, at))).toEqual([['c'], ['new-program']]);
    expect(activeIds(plan.reopenGoal(two, 'z', ids, at))).toEqual([['z'], ['new-program']]);
    // Program changes leave goals alone.
    expect(activeIds(plan.startProgram(two, choices(), ids, at))[1]).toEqual(['new-program']);
    expect(activeIds(plan.editProgram(two, choices(), at))[1]).toEqual(['c']);
  });

  it('doesn’t rewrite rows that stay as they are', () => {
    const c = plan.startGoal(two, { type: 'maintain', targetKg: 80, rateKg: 0.5 }, ids, at);
    expect(c.goals.map((g) => g.id).sort()).toEqual(['a', 'b', 'c', 'new-goal']);
    expect(c.programs.map((p) => p.id).sort()).toEqual(['a', 'b', 'c', 'new-program']);
    expect(c.goals[0]).toMatchObject({ rate_value: 0, target_weight_kg: 80, start_weight_kg: 80 });
  });
});

describe('goals', () => {
  const lbRate = 1.1 / 2.20462;

  it('editing leaves alone what isn’t given', () => {
    const r = rows({ goals: [goal({ rate_value: lbRate })] });
    const g = plan.editGoal(r, { targetKg: 72 }, ids, at).goals[0]!;
    expect(g).toEqual(goal({ rate_value: lbRate, target_weight_kg: 72 }));
    expect(plan.editGoal(r, { targetKg: null }, ids, at).goals[0]!.target_weight_kg).toBeNull();
    expect(plan.editGoal(r, { rateKg: 0.7 }, ids, at).goals[0]).toEqual(goal({ rate_value: 0.7 }));
  });

  it('reads and replaces a rate in percent', () => {
    const pct = goal({ rate_value: 0.75, rate_unit: 'pct_per_week' });
    expect(plan.weeklyKg(pct, 80)).toBeCloseTo(0.6, 12);
    expect(plan.weeklyKg(goal(), 80)).toBe(0.5);
    const r = rows({ goals: [pct] });
    expect(plan.editGoal(r, { rateKg: 0.4 }, ids, at).goals[0]).toMatchObject({
      rate_value: 0.4,
      rate_unit: 'mass_per_week',
    });
    const kept = plan.editGoal(r, { targetKg: 70 }, ids, at);
    expect(kept.goals[0]).toMatchObject({ rate_value: 0.75, rate_unit: 'pct_per_week' });
    expect(kept.programs[0]).toMatchObject({ rate_value: 0.75, rate_unit: 'pct_per_week' });
  });

  it('says why it can’t', () => {
    expect(() => plan.reopenGoal(rows(), 'gone', ids, at)).toThrow('This goal was deleted.');
    expect(() => plan.editGoal(rows({ goals: [] }), { rateKg: 1 }, ids, at)).toThrow('Set a goal first.');
  });

  it('checks a target', () => {
    expect(plan.targetProblem('lose', 80, 80)).toBe('wrong-way');
    expect(plan.targetProblem('gain', 80, 80)).toBe('wrong-way');
    expect(plan.targetProblem('gain', 80.1, 80)).toBeNull();
    expect(plan.targetProblem('maintain', 90, 80)).toBeNull();
    expect(plan.targetProblem('lose', 29, 80)).toBe('out-of-range');
    expect(plan.targetProblem('gain', 251, 80)).toBe('out-of-range');
    expect(plan.targetProblem('lose', Number.NaN, 80)).toBe('out-of-range');
    // The wheels' ends in pounds, 66 and 550.
    expect(plan.targetProblem('lose', 66 / 2.20462, 80)).toBeNull();
    expect(plan.targetProblem('gain', 550 / 2.20462, 80)).toBeNull();
    expect(plan.defaultTargetKg('lose', 80)).toBe(80 * 0.93);
    expect(plan.defaultTargetKg('gain', 80)).toBe(84);
    expect(plan.defaultTargetKg('maintain', 80)).toBe(80);
  });

  it('judges a pace', () => {
    expect(plan.paceVerdict('lose', 0.0025)).toBe('recommended');
    expect(plan.paceVerdict('lose', 0.01)).toBe('recommended');
    expect(plan.paceVerdict('lose', 0.002)).toBe('slow');
    expect(plan.paceVerdict('lose', 0.0105)).toBe('fast');
    expect(plan.paceVerdict('gain', 0.0055)).toBe('fast');
    // A slider adds steps up.
    expect(
      plan.paceVerdict(
        'lose',
        Array(20)
          .fill(plan.PACE_STEP)
          .reduce((a, b) => a + b, 0),
      ),
    ).toBe('recommended');
  });

  it('forecasts', () => {
    const a = { trendKg: 80, expenditureKcal: 2600, today: TODAY };
    expect(plan.goalForecast({ type: 'lose', targetKg: 75, rateKg: 0.5 }, a)).toEqual({
      weeks: 10,
      finish: '2027-03-03',
      dailyKcal: 2050,
    });
    expect(plan.goalForecast({ type: 'gain', targetKg: null, rateKg: 0.25 }, a)).toEqual({
      weeks: null,
      finish: null,
      dailyKcal: 2875,
    });
    expect(plan.goalForecast({ type: 'lose', targetKg: 40, rateKg: 5 }, a).dailyKcal).toBe(0);
    expect(plan.goalForecast({ type: 'lose', targetKg: 75, rateKg: 1e-300 }, a).finish).toBeNull();
    const hold = (targetKg: number | null) => plan.goalForecast({ type: 'maintain', targetKg, rateKg: 0 }, a);
    expect(hold(null)).toEqual({ weeks: null, finish: null, dailyKcal: 2600 });
    expect(hold(80)).toEqual({ weeks: null, finish: null, dailyKcal: 2600 });
    expect(hold(75).dailyKcal).toBeCloseTo(2468, 9);
    expect(hold(85).dailyKcal).toBeCloseTo(2732, 9);
  });

  it('measures progress', () => {
    const g = goal({ start_weight_kg: 84, target_weight_kg: 74 });
    expect(plan.goalProgress(g, 79, TODAY)).toEqual({
      share: 0.5,
      leftKg: 5,
      reached: false,
      finish: '2027-03-03',
    });
    expect(plan.goalProgress(g, 73, TODAY)).toMatchObject({ share: 1, reached: true, finish: null });
    expect(plan.goalProgress(g, 86, TODAY)).toMatchObject({ share: 0, leftKg: 12, reached: false });
    expect(plan.goalProgress(goal({ rate_value: 0 }), 79, TODAY)?.finish).toBeNull();
    const up = goal({ goal_type: 'gain', start_weight_kg: 70, target_weight_kg: 80 });
    expect(plan.goalProgress(up, 75, TODAY)).toMatchObject({ share: 0.5, reached: false });
    for (const none of [
      goal({ start_weight_kg: 74 }),
      goal({ start_weight_kg: null }),
      goal({ target_weight_kg: null }),
      goal({ goal_type: 'maintain' }),
    ])
      expect(plan.goalProgress(none, 79, TODAY)).toBeNull();
  });
});

describe('programs', () => {
  it('the choices come back from the row', () => {
    let n = 0;
    for (const style of ['coached', 'collaborative', 'manual'] as const)
      for (const diet of ['balanced', 'highCarb', 'lowCarb', 'keto', 'custom'] as const)
        for (const floor of ['standard', 'low', 'none'] as const)
          for (const protein of ['low', 'moderate', 'high', 'veryHigh'] as const)
            for (const training of ['none', 'cardio', 'lifting', 'both'] as const) {
              if (diet === 'custom' && style !== 'coached') continue;
              const r = rows({ programs: [program(SPLIT)] });
              const split = diet === 'custom' ? { protein: 45, fat: 20 } : null;
              const base = { style, diet, split, floor, protein, training };
              const variants: plan.ProgramChoices[] =
                style === 'coached'
                  ? [null, [0], [2, 5, 6]].map((extraDays) => ({ ...base, extraDays, days: null }))
                  : [
                      null,
                      style === 'manual'
                        ? manualDays
                        : evenDays.map((d, i) => ({ ...d, calorieShare: 0.6 + i / 10 })),
                    ].map((days) => ({ ...base, extraDays: null, days }));
              for (const c of variants) {
                const back = plan.choicesOf(plan.startProgram(r, c, ids, at).programs[0]!);
                expect(back).toEqual(c);
                n++;
              }
            }
    expect(n).toBe(48 * (5 * 3 + 4 * 2 * 2));
  });

  it.each([
    ['balanced', [2050, 144, 184, 82]],
    ['highCarb', [2050, 144, 240, 57]],
    ['lowCarb', [2050, 144, 111, 115]],
    ['keto', [2050, 144, 30, 150]],
  ] as const)('owner case 1: a collaborative program with no changed day follows %s', (diet, macrosADay) => {
    const c = choices({ style: 'collaborative', diet });
    const week = Array(7).fill(macrosADay);
    expect(weekMacros(plan.draftWeek(rows(), c, TODAY))).toEqual(week);
    expect(plan.startProgram(rows(), c, ids, at).targets.map(macros)).toEqual(week);
    expect(plan.editProgram(rows(), c, at).targets.map(macros)).toEqual(week);
  });

  it('a collaborative program saved with its days keeps their carbs until its diet changes', () => {
    const p = program({
      program_style: 'collaborative',
      macro_style: 'keto',
      day_plan: engine.encodeDayPlans(evenDays),
    });
    const r = rows({ programs: [p] });
    const c = plan.choicesOf(p);
    const even = Array(7).fill([2050, 144, 184, 82]);
    expect(plan.issueTargets(r, at, 'check_in').map(macros)).toEqual(even);
    expect(plan.editProgram(r, plan.withDiet(c, 'keto'), at).targets.map(macros)).toEqual(even);
    expect(plan.editProgram(r, plan.withDiet(c, 'lowCarb'), at).targets.map(macros)).toEqual(
      Array(7).fill([2050, 144, 111, 115]),
    );
  });

  it('another diet clears a collaborative program’s days, and only there', () => {
    const c = choices({ style: 'collaborative', days: evenDays });
    expect(plan.withDiet(c, 'keto')).toEqual({ ...c, diet: 'keto', days: null });
    expect(plan.withDiet(c, 'balanced')).toEqual(c);
    const m = choices({ style: 'manual', days: manualDays });
    expect(plan.withDiet(m, 'keto').days).toBe(manualDays);
  });

  it('owner case 2: a corrected profile keeps the program', () => {
    const p = program({ macro_style: 'low_carb', protein_level: 'high', training: 'lifting' });
    const targets = plan.issueTargets(rows({ programs: [p] }), at, 'check_in');
    expect(targets.map(macros)).toEqual(Array(7).fill([2050, 192, 96, 100]));
  });

  it('owner case 3: a custom split stays while it’s in use', () => {
    const r = rows({ programs: [program(SPLIT)] });
    const c = plan.choicesOf(r.programs[0]!);
    expect(plan.customSplit(r.programs[0]!)).toEqual({ protein: 30, carbs: 40, fat: 30 });
    const kept = plan.editProgram(r, { ...c, training: 'lifting' }, at);
    expect(kept.programs).toEqual([program({ ...SPLIT, training: 'lifting' })]);
    expect(kept.targets.map(macros)).toEqual(Array(7).fill([2050, 154, 205, 68]));

    const keto = plan.editProgram(r, { ...c, diet: 'keto' }, at).programs[0]!;
    expect(keto).toMatchObject({ macro_style: 'keto', custom_protein_pct: null, custom_fat_pct: null });
    // Another style can't use it.
    const shared = { ...c, style: 'collaborative' as const };
    expect(plan.startProgram(r, shared, ids, at).programs[0]).toMatchObject({
      macro_style: 'balanced',
      custom_carb_pct: null,
    });
  });

  it('a custom split chosen later: targets from today and at each check-in, and off again', () => {
    const r = rows();
    const c = plan.withDiet(plan.choicesOf(r.programs[0]!), 'custom');
    expect(c.split).toEqual({ protein: 30, fat: 30 });
    const made = plan.editProgram(r, { ...c, split: { protein: 40, fat: 25 } }, at);
    const own = { ...SPLIT, custom_protein_pct: 40, custom_carb_pct: 35, custom_fat_pct: 25 };
    expect(made.programs).toEqual([program(own)]);
    const week = Array(7).fill([2050, 205, 179, 57]);
    expect(made.targets.map(macros)).toEqual(week);
    expect(made.targets.every((t) => t.effective_date === TODAY)).toBe(true);
    const after = rows({ programs: made.programs });
    expect(plan.issueTargets(after, at, 'check_in').map(macros)).toEqual(week);

    const changed = plan.choicesOf(made.programs[0]!);
    expect(changed.split).toEqual({ protein: 40, fat: 25 });
    // Turned off, its numbers wait in the choices, not in the program.
    const off = plan.withDiet(changed, 'balanced');
    expect(plan.withDiet(off, 'custom').split).toEqual({ protein: 40, fat: 25 });
    expect(plan.editProgram(after, off, at).programs[0]).toMatchObject({
      macro_style: 'balanced',
      custom_protein_pct: null,
      custom_carb_pct: null,
      custom_fat_pct: null,
    });
  });

  it('a split that isn’t used or doesn’t add up is none', () => {
    expect(plan.customSplit(null)).toBeNull();
    expect(plan.customSplit(program({ ...SPLIT, macro_style: 'keto' }))).toBeNull();
    const off = program({ ...SPLIT, custom_fat_pct: 31 });
    expect(plan.customSplit(off)).toBeNull();
    expect(plan.choicesOf(off).diet).toBe('balanced');
    // Programs from before styles.
    expect(plan.choicesOf(program({ ...SPLIT, macro_style: null })).diet).toBe('custom');
    expect(plan.choicesOf(program({ macro_style: null, diet_style: 'keto' })).diet).toBe('keto');
  });

  it('starts from the goal when there’s no program, and needs one of them', () => {
    const c = plan.startProgram(rows({ programs: [] }), choices(), ids, at);
    expect(c.goals).toEqual([]);
    expect(c.programs).toEqual([program({ id: 'new-program', started_at: NOW })]);
    expect(c.targets).toHaveLength(7);
    const nothing = rows({ programs: [], goals: [goal({ status: 'archived' })] });
    expect(() => plan.startProgram(nothing, choices(), ids, at)).toThrow('Set a goal first.');
    expect(plan.draftWeek(nothing, choices(), TODAY)).toBeNull();
    expect(plan.draftWeek(rows({ weights: {} }), choices(), TODAY)).toBeNull();
    expect(() => plan.editProgram(rows({ programs: [] }), choices(), at)).toThrow('Set a program first.');
  });

  it('asks the steps of each style', () => {
    expect(plan.programSteps(choices(), false)).toEqual([
      'style',
      'diet',
      'floor',
      'training',
      'extra-days',
      'protein',
    ]);
    const custom = choices({ diet: 'custom', split: { protein: 30, fat: 30 } });
    // The split sets the protein, so that isn't asked.
    expect(plan.programSteps(custom, true)).toEqual(['diet', 'split', 'floor', 'training', 'extra-days']);
    expect(plan.programSteps({ ...custom, style: 'collaborative' }, true)).not.toContain('split');
    expect(plan.stepReady('split', choices({ diet: 'custom' }))).toBe(false);
    expect(plan.programSteps(choices({ style: 'collaborative' }), false)).toEqual([
      'style',
      'diet',
      'training',
      'protein',
      'days',
    ]);
    expect(plan.programSteps(choices({ style: 'manual' }), false)).toEqual(['style', 'days']);
    expect(plan.programSteps(choices({ style: 'manual' }), true)).toEqual(['days']);
    expect(plan.stepReady('extra-days', choices({ extraDays: [] }))).toBe(false);
    expect(plan.stepReady('extra-days', choices({ extraDays: [3] }))).toBe(true);
    expect(plan.stepReady('days', choices({ style: 'collaborative' }))).toBe(true);
    expect(plan.stepReady('days', choices({ style: 'manual' }))).toBe(false);
    expect(plan.stepReady('days', choices({ style: 'manual', days: manualDays }))).toBe(true);
    const six = manualDays.map((d, i) => (i === 6 ? { ...d, fixed: null } : d));
    expect(plan.stepReady('days', choices({ style: 'manual', days: six }))).toBe(false);
  });

  it('works out protein and the carbs’ share', () => {
    expect(plan.dailyProteinG('moderate', 'none', 80)).toBe(144);
    expect(plan.dailyProteinG('high', 'lifting', 80)).toBeCloseTo(192, 9);
    expect(plan.carbShareOf({ kcal: 2000, proteinG: 150, carbG: 175 })).toBe(0.5);
    expect(plan.carbShareOf({ kcal: 600, proteinG: 150, carbG: 0 })).toBe(0);
    expect(plan.carbShareOf({ kcal: 610, proteinG: 150, carbG: 10 })).toBe(1);
  });
});

describe('targets and check-ins', () => {
  it('are seven rows for today', () => {
    const t = plan.issueTargets(rows(), at, 'check_in');
    expect(t.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(t[2]).toEqual({
      id: plan.targetsId(TODAY, 3),
      effective_date: TODAY,
      kcal: 2050,
      protein_g: 144,
      carb_g: 184,
      fat_g: 82,
      expenditure_estimate: t[0]!.expenditure_estimate,
      generated_at: NOW,
      reason: 'check_in',
      weekday: 3,
    });
  });

  it('are none when there’s nothing to go on', () => {
    for (const missing of [
      { programs: [] },
      { profile: null },
      { weights: {} },
      { weights: { [addDays(TODAY, 1)]: 80 } }, // weighed "tomorrow", in another time zone
    ]) {
      expect(plan.issueTargets(rows(missing), at, 'initial')).toEqual([]);
      expect(plan.checkInPreview(rows(missing), TODAY)).toBeNull();
    }
    expect(plan.replayRows(rows({ profile: null }), TODAY)).toBeNull();
    expect(plan.checkInStatus(rows(), TODAY)).toBeNull();
  });

  it('ignore days that can’t be read', () => {
    const even = plan.issueTargets(rows(), at, 'check_in');
    for (const day_plan of [
      'oops',
      '{}',
      '[1]',
      `[${Array(7).fill('null').join()}]`,
      `[${Array(7).fill('{"share":"much"}').join()}]`,
      `[${Array(7).fill('{"share":0}').join()}]`,
      `[${Array(7).fill('{"fixed":{"kcal":2000}}').join()}]`,
    ]) {
      const p = program({ day_plan });
      expect(plan.engineProgram(rows(), p).dayPlans).toBeNull();
      expect(plan.issueTargets(rows({ programs: [p] }), at, 'check_in')).toEqual(even);
      expect(plan.choicesOf(p).extraDays).toBeNull();
    }
  });

  it('read settings however they’re stored', () => {
    expect(plan.parsePartialDays('["2026-12-02","2026-12-01",7]')).toEqual(
      new Set(['2026-12-02', '2026-12-01']),
    );
    for (const bad of [null, undefined, '', 'x', '{}', 'null'])
      expect(plan.parsePartialDays(bad)).toEqual(new Set());
    expect(plan.partialDaysText(new Set(['2026-12-02', '2026-12-01']))).toBe('["2026-12-01","2026-12-02"]');
    expect(['0', '6', '7', '-1', '2.5', '', 'Monday', null, undefined].map(plan.parseCheckInDow)).toEqual([
      0, 6, 0, 0, 0, 0, 0, 0, 0,
    ]);
  });
});

describe('setup', () => {
  const draft = (more: Partial<plan.SetupDraft> = {}): plan.SetupDraft => ({
    ...plan.newDraft('de-DE'),
    birthDate: '1990-04-12',
    heightCm: 180,
    weightKg: 82,
    ...more,
  });
  const empty = rows({ profile: null, goals: [], programs: [], weights: {} });

  it('starts from the phone’s region', () => {
    expect(plan.newDraft('en-US')).toEqual({
      unitMass: 'lb',
      unitEnergy: 'kcal',
      sex: 'male',
      birthDate: null,
      heightCm: null,
      activity: 'lightly_active',
      weightKg: null,
      goal: 'lose',
      rateKg: 0.5,
      diet: 'balanced',
      split: { protein: 30, fat: 30 },
    });
    const unit = (locale: string) => plan.newDraft(locale).unitMass;
    expect(['en_US', 'es-US', 'my-MM', 'en-LR', 'en-Latn-US', 'en-US-u-hc-h12'].map(unit)).toEqual(
      Array(6).fill('lb'),
    );
    expect(['en-GB', 'en', '', 'de-u-mm-us', 'mm'].map(unit)).toEqual(Array(5).fill('kg'));
  });

  it('asks what’s needed', () => {
    expect(plan.setupSteps(draft(), false)).toEqual([
      'welcome',
      'units',
      'sex',
      'birth-date',
      'height',
      'weight',
      'activity',
      'goal',
      'pace',
      'diet',
    ]);
    expect(plan.setupSteps(draft({ goal: 'maintain' }), false)).not.toContain('pace');
    expect(plan.setupSteps(draft({ diet: 'custom' }), false).at(-1)).toBe('split');
    expect(plan.setupSteps(draft(), true)).not.toContain('weight');
  });

  it('checks the answers', () => {
    const born = (birthDate: string | null) => plan.setupReady('birth-date', draft({ birthDate }), TODAY);
    expect(born('2013-12-24')).toBe(false); // 12 years and 364 days
    expect(born('2013-12-23')).toBe(true);
    expect(born('1926-12-23')).toBe(true);
    expect(born('1925-12-24')).toBe(true);
    expect(born('1925-12-23')).toBe(false);
    expect([null, '', '1990-02-30', 'soon'].map(born)).toEqual([false, false, false, false]);
    const leap = draft({ birthDate: '2012-02-29' });
    expect(plan.setupReady('birth-date', leap, '2025-02-28')).toBe(false);
    expect(plan.setupReady('birth-date', leap, '2025-03-01')).toBe(true);
    const tall = (heightCm: number | null) => plan.setupReady('height', draft({ heightCm }), TODAY);
    expect([null, 119, 120, 230, 231].map(tall)).toEqual([false, false, true, true, false]);
    const heavy = (weightKg: number | null) => plan.setupReady('weight', draft({ weightKg }), TODAY);
    expect([null, 19.9, 20, 500, Number.NaN].map(heavy)).toEqual([false, false, true, true, false]);
    expect(plan.setupReady('welcome', plan.newDraft('en-US'), TODAY)).toBe(true);
  });

  it('warns above 1% a week', () => {
    expect(plan.aggressive(draft({ weightKg: 75, rateKg: 0.75 }))).toBe(false);
    expect(plan.aggressive(draft({ weightKg: 74, rateKg: 0.75 }))).toBe(true);
    expect(plan.aggressive(draft({ weightKg: 74, rateKg: 0.75, goal: 'maintain' }))).toBe(false);
    expect(plan.aggressive(draft({ weightKg: null }))).toBe(false);
  });

  it('keeps a split at 100%', () => {
    const split = (from: { protein: number; fat: number }, change: { protein?: number; fat?: number }) =>
      plan.withSplit(draft({ split: from }), change).split;
    expect(split({ protein: 30, fat: 30 }, { protein: 45 })).toEqual({ protein: 45, fat: 30 });
    expect(split({ protein: 30, fat: 70 }, { protein: 50 })).toEqual({ protein: 50, fat: 50 });
    expect(split({ protein: 50, fat: 30 }, { fat: 70 })).toEqual({ protein: 30, fat: 70 });
    expect(split({ protein: 30, fat: 30 }, { protein: 5 })).toEqual({ protein: 10, fat: 30 });
    expect(split({ protein: 30, fat: 30 }, { fat: 90 })).toEqual({ protein: 30, fat: 70 });
  });

  it('writes everything at once', () => {
    const c = plan.setUp(empty, draft({ diet: 'custom' }), ids, at);
    expect(c.weights).toEqual([
      {
        id: 'new-weight',
        local_date: TODAY,
        weight_kg: 82,
        source: 'manual',
        health_uuid: null,
        created_at: NOW,
      },
    ]);
    expect(c.goals).toEqual([
      goal({
        id: 'new-goal',
        start_date: TODAY,
        start_weight_kg: 82,
        target_weight_kg: null,
        created_at: NOW,
      }),
    ]);
    expect(c.programs[0]).toEqual(
      program({ ...SPLIT, id: 'new-program', goal_id: 'new-goal', started_at: NOW }),
    );
    expect(c.targets.map((t) => t.reason)).toEqual(Array(7).fill('initial'));
  });

  it('uses the weigh-ins an account has', () => {
    const r = { ...empty, weights: { '2026-12-01': 90, '2026-12-20': 88 } };
    const c = plan.setUp(r, draft({ weightKg: null }), ids, at);
    expect(c.weights).toEqual([]);
    expect(c.goals[0]!.start_weight_kg).toBe(88);
    expect(c.targets).toHaveLength(7);
  });

  it('refuses a second time, and missing answers', () => {
    expect(() => plan.setUp(rows(), draft(), ids, at)).toThrow('This account is already set up.');
    expect(() => plan.setUp(empty, draft({ heightCm: null }), ids, at)).toThrow('Some answers are missing.');
    expect(() => plan.setUp(empty, draft({ weightKg: null }), ids, at)).toThrow('Some answers are missing.');
  });
});
