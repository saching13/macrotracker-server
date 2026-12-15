import { describe, expect, it } from 'vitest';
import {
  formatLoad,
  gymLoader,
  plateLoad,
  progressionTargets,
  rangeWeights,
  warmupSets,
  type Gym,
} from '../src/fitness/index.js';
import { fitnessRowSchemas } from '../src/sync/fitness-rows.js';
import { displayToKg, kgToDisplay } from '../src/units.js';

const kgGym: Gym = {
  unit: 'kg',
  bars: [{ name: 'Bar', weight: 20, exercise_ids: [] }],
  plates: [
    { weight: 20, unit: 'kg', count: 6 },
    { weight: 10, unit: 'kg', count: 2 },
    { weight: 5, unit: 'kg', count: 2 },
  ],
  dumbbells: [],
  kettlebells: [],
  machines: [],
};

const lbGym: Gym = {
  unit: 'lb',
  bars: [{ name: 'Bar', weight: 45, exercise_ids: [] }],
  plates: [
    { weight: 45, unit: 'lb', count: 8 },
    { weight: 25, unit: 'lb', count: 2 },
    { weight: 10, unit: 'lb', count: 2 },
    { weight: 5, unit: 'lb', count: 2 },
    { weight: 2.5, unit: 'lb', count: 2 },
  ],
  dumbbells: [],
  kettlebells: [],
  machines: [],
};

const barbell = { equipment: 'barbell' as const };

describe('plate math', () => {
  it('lists every loadable total, lightest first', () => {
    const loader = gymLoader(kgGym, barbell)!;
    expect(loader.kind).toBe('barbell');
    expect(loader.totals.slice(0, 6)).toEqual([20, 30, 40, 50, 60, 70]);
    expect(loader.totals.at(-1)).toBe(20 + 2 * (60 + 10 + 5));
  });

  it('finds the next load either side', () => {
    const loader = gymLoader(kgGym, barbell)!;
    expect(loader.above(100)!.total).toBe(110);
    expect(loader.below(100)!.total).toBe(90);
    expect(loader.below(20)).toBeNull();
    expect(loader.above(170)).toBeNull();
  });

  it('works in the gym unit: 225 lb is exactly two 45s a side', () => {
    const load = plateLoad(lbGym, { ...barbell, weight_kg: displayToKg(225, 'lb') })!;
    expect(load).toMatchObject({ total: 225, unit: 'lb', exact: true });
    expect(load.per_side.map((p) => p.weight)).toEqual([45, 45]);
    expect(formatLoad(load)).toBe('45 + 2×(45, 45)');
    expect(kgToDisplay(load.weight_kg, 'lb')).toBeCloseTo(225, 9);
  });

  it('gives a kg target the closest lb load', () => {
    const load = plateLoad(lbGym, { ...barbell, weight_kg: 100 })!;
    expect(load.total).toBe(220);
    expect(load.exact).toBe(false);
  });

  it('missing small plates: nothing between 10 kg jumps', () => {
    const noSmall: Gym = { ...kgGym, plates: [{ weight: 20, unit: 'kg', count: 4 }] };
    const loader = gymLoader(noSmall, barbell)!;
    expect(loader.totals).toEqual([20, 60, 100]);
    expect(loader.load(70, 'down').total).toBe(60);
    expect(loader.load(70, 'up').total).toBe(100);
    expect(loader.load(70).total).toBe(60);
    // A tie goes up, like the rounding step.
    expect(loader.load(80).total).toBe(100);
  });

  it('an odd plate out is never used', () => {
    const odd: Gym = { ...kgGym, plates: [{ weight: 20, unit: 'kg', count: 3 }] };
    expect(gymLoader(odd, barbell)!.totals).toEqual([20, 60]);
  });

  it('has no plate math for unlisted machines, bands or an empty gym', () => {
    expect(gymLoader(kgGym, { equipment: 'machine', exercise_id: 'x' })).toBeNull();
    expect(gymLoader(kgGym, { equipment: 'resistance_band' })).toBeNull();
    expect(gymLoader(kgGym, { equipment: 'dumbbell' })).toBeNull();
    expect(gymLoader(null, barbell)).toBeNull();
    expect(gymLoader({ ...kgGym, bars: [] }, barbell)).toBeNull();
  });

  it('a bar listing the exercise wins over its equipment', () => {
    const gym: Gym = { ...kgGym, bars: [...kgGym.bars, { name: 'Sled', weight: 40, exercise_ids: ['leg'] }] };
    const load = plateLoad(gym, { equipment: 'machine', exercise_id: 'leg', weight_kg: 80 })!;
    expect(load.bar).toEqual({ name: 'Sled', weight: 40 });
    expect(formatLoad(load)).toBe('40 + 2×20');
  });

  it('ranges include both ends', () => {
    expect(rangeWeights({ min: 5, max: 20, step: 7.5 })).toEqual([5, 12.5, 20]);
    expect(rangeWeights({ min: 5, max: 21, step: 7.5 })).toEqual([5, 12.5, 20, 21]);
    expect(rangeWeights({ min: 10, max: 10, step: 1 })).toEqual([10]);
  });

  it('the row schema refuses a backwards range', () => {
    const row = {
      id: 'g',
      name: 'Home',
      unit: 'kg',
      bars: [],
      plates: [],
      dumbbells: [{ min: 20, max: 10, step: 2 }],
      kettlebells: [],
      machines: [],
      notes: null,
    };
    expect(fitnessRowSchemas.fit_gyms.safeParse(row).success).toBe(false);
    expect(
      fitnessRowSchemas.fit_gyms.safeParse({ ...row, dumbbells: [{ min: 10, max: 20, step: 2 }] }).success,
    ).toBe(true);
  });
});

describe('the gym in the warm-up calculator and progression', () => {
  it('warm-ups round to what the gym loads, from its bar', () => {
    const noSmall: Gym = { ...kgGym, bars: [{ name: 'Bar', weight: 15, exercise_ids: [] }] };
    const sets = warmupSets({
      unit: 'kg',
      step: 2.5,
      stepUnit: 'kg',
      workingKg: 110,
      gym: noSmall,
      equipment: 'barbell',
    });
    // The 15 kg bar loads 25, 35, 45 …: 40 % (44) → 45, 60 % (66) → 65, 80 % (88) → 85.
    expect(sets.map((s) => [s.weight_kg, s.reps])).toEqual([
      [15, 10],
      [45, 5],
      [65, 3],
      [85, 2],
    ]);
  });

  it('a target that moves rounds to the gym and says so', () => {
    const noSmall: Gym = { ...kgGym, plates: [{ weight: 20, unit: 'kg', count: 4 }] };
    const targets = progressionTargets({
      routineExercise: {
        exercise_id: 'x',
        progression: {
          rule: 'linear',
          increment: 2.5,
          increment_unit: 'kg',
          stall_limit: 3,
          deload_percent: 10,
        },
      },
      routineSets: [{ type: 'normal', reps_min: null, reps_max: 5, weight_kg: null, duration_s: null }],
      history: [
        {
          id: 'w',
          started_at: '2026-11-01T17:00:00Z',
          ended_at: '2026-11-01T18:00:00Z',
          exercises: [
            {
              exercise_id: 'x',
              position: 0,
              sets: [
                {
                  type: 'normal',
                  position: 0,
                  weight_kg: 60,
                  reps: 5,
                  duration_s: null,
                  distance_m: null,
                },
              ],
            },
          ],
        },
      ],
      prefs: { unit: 'kg', step: { step: 2.5, stepUnit: 'kg' }, gym: noSmall },
      equipment: 'barbell',
    });
    expect(targets[0]).toMatchObject({
      weight_kg: 100,
      reason: '+40 kg: hit 1×5 last time; rounded to 100 kg (next loadable)',
    });
  });
});
