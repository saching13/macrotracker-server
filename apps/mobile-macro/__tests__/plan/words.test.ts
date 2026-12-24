import type { plan } from '@macrotracker/shared';
import {
  CHECK_IN_DAYS,
  DIETS,
  FLOORS,
  goalDetail,
  goalTitle,
  programTitle,
  PROTEINS,
  STYLES,
  TRAININGS,
} from '../../src/plan/words';
import { weightIn } from '../../src/ui/weight';
import { sampleRow } from '../../test/rows';

jest.mock('../../src/data/hooks', () => ({}));

const goal = (over: Partial<plan.GoalRow> = {}) =>
  sampleRow('goals', {
    start_weight_kg: 82,
    target_weight_kg: 75,
    rate_value: 0.5,
    rate_unit: 'mass_per_week',
    ...over,
  }) as plan.GoalRow;
const program = (over: Partial<plan.ProgramRow> = {}) =>
  sampleRow('programs', { day_plan: null, ...over }) as plan.ProgramRow;
const kg = weightIn('kg');
const lb = weightIn('lb');
const TODAY = '2026-12-23';

describe('goalTitle', () => {
  it.each([
    [{}, 78.4, 'Lose to 75.0 kg'],
    [{ target_weight_kg: null }, 78.4, 'Lose Weight'],
    [{ goal_type: 'gain', target_weight_kg: 90 }, 85, 'Gain to 90.0 kg'],
    [{ goal_type: 'gain', target_weight_kg: null }, 85, 'Gain Weight'],
    [{ goal_type: 'maintain', target_weight_kg: 80 }, 78, 'Maintain at 80.0 kg'],
    [{ goal_type: 'maintain', target_weight_kg: null }, 78, 'Maintain around 78.0 kg'],
    [{ goal_type: 'maintain', target_weight_kg: null }, null, 'Maintain Weight'],
  ])('%j at %s', (over, trend, title) => {
    expect(goalTitle(goal(over), trend, kg)).toBe(title);
  });

  it('is in the account’s unit', () => {
    expect(goalTitle(goal(), null, lb)).toBe('Lose to 165.3 lb');
  });
});

describe('goalDetail', () => {
  const at = (over: Partial<plan.GoalRow>, trend: number | null, w = kg) =>
    goalDetail(goal(over), trend, TODAY, w);

  it('says what’s left of a loss or a gain, and about when it’s done', () => {
    expect(at({}, 78.5)).toBe('3.5 kg to go · about Feb 10, 2027');
    expect(at({ goal_type: 'gain', start_weight_kg: 70 }, 73)).toBe('2.0 kg to go · about Jan 20, 2027');
    expect(at({}, 78.5, lb)).toBe('7.7 lb to go · about Feb 10, 2027');
    expect(at({ rate_value: 0 }, 78.5)).toBe('3.5 kg to go');
  });

  it('works out the date of a rate stored as a share of body weight', () => {
    // 1% of 80 kg is 0.8 kg a week: 5 kg in 6.25 weeks.
    expect(at({ rate_value: 1, rate_unit: 'pct_per_week' }, 80)).toBe('5.0 kg to go · about Feb 5, 2027');
  });

  it('says when the target is reached', () => {
    const done = 'You’ve reached your target. Set a new goal when you’re ready.';
    expect(at({}, 74.9)).toBe(done);
    expect(at({ goal_type: 'gain', start_weight_kg: 70 }, 75)).toBe(done);
  });

  it('is the rate without a target, a start or a weigh-in', () => {
    expect(at({ target_weight_kg: null }, 78.5)).toBe('0.5 kg a week');
    expect(at({ start_weight_kg: null }, 78.5)).toBe('0.5 kg a week');
    expect(at({}, null)).toBe('0.5 kg a week');
    expect(at({ target_weight_kg: null, rate_unit: 'pct_per_week' }, 80)).toBe('0.4 kg a week');
    expect(at({ rate_unit: 'pct_per_week' }, null)).toBe('0.5% of your weight a week');
    expect(at({ target_weight_kg: null, rate_value: 0 }, 78.5)).toBeNull();
  });

  it('gives a maintenance goal’s range, and which way it’s going', () => {
    const keep = { goal_type: 'maintain', target_weight_kg: 80, rate_value: 0 };
    const range = at(keep, null)!;
    expect(range).toMatch(/^Between 7\d\.\d and 8\d\.\d kg$/);
    expect(at(keep, 80)).toBe(`${range} · in range`);
    expect(at(keep, 90)).toBe(`${range} · losing slowly for now`);
    expect(at(keep, 70)).toBe(`${range} · gaining slowly for now`);
    expect(at({ ...keep, target_weight_kg: null }, 80)).toBeNull();
  });
});

describe('programTitle', () => {
  it.each([
    [{ macro_style: 'low_carb' }, 'Coached · Low-Carb'],
    [{ macro_style: 'high_carb', program_style: 'collaborative' }, 'Collaborative · Low-Fat'],
    [{ program_style: 'manual' }, 'Manual'],
    [{ macro_style: null, diet_style: 'keto' }, 'Coached · Keto'],
    [
      { macro_style: 'custom', custom_protein_pct: 30, custom_carb_pct: 40, custom_fat_pct: 30 },
      'Coached · Custom',
    ],
    [{ macro_style: 'custom' }, 'Coached · Balanced'],
    [{ program_style: '?', macro_style: null, diet_style: '?', day_plan: '{' }, 'Coached · Balanced'],
  ])('%j', (over, title) => {
    expect(programTitle(program(over))).toBe(title);
  });
});

it('offers the choices in order, by the codes the rules use', () => {
  const of = (list: readonly { value: string; title: string }[]) => list.map((o) => [o.value, o.title]);
  expect(of(STYLES)).toEqual([
    ['coached', 'Coached'],
    ['collaborative', 'Collaborative'],
    ['manual', 'Manual'],
  ]);
  expect(of(DIETS)).toEqual([
    ['balanced', 'Balanced'],
    ['highCarb', 'Low-Fat'],
    ['lowCarb', 'Low-Carb'],
    ['keto', 'Keto'],
  ]);
  expect(of(PROTEINS)).toEqual([
    ['low', 'Low'],
    ['moderate', 'Moderate'],
    ['high', 'High'],
    ['veryHigh', 'Extra High'],
  ]);
  expect(of(FLOORS)).toEqual([
    ['standard', 'Standard'],
    ['low', 'Low'],
    ['none', 'None'],
  ]);
  expect(of(TRAININGS)).toEqual([
    ['none', 'None or Light Activity'],
    ['lifting', 'Lifting'],
    ['cardio', 'Cardio'],
    ['both', 'Cardio and Lifting'],
  ]);
  expect(CHECK_IN_DAYS).toHaveLength(7);
  expect(CHECK_IN_DAYS[0]).toEqual({ value: '0', label: 'Monday' });
  expect(CHECK_IN_DAYS[6]).toEqual({ value: '6', label: 'Sunday' });
});
