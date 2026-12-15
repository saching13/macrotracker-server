import { describe, expect, it } from 'vitest';
import {
  formatLoad,
  gymLoader,
  gymOf,
  MAX_LOAD,
  MAX_PAIRS,
  plateLoad,
  progressionTargets,
  rangeWeights,
  warmupSets,
  type Gym,
} from '../src/fitness/index.js';
import { fitnessRowRule } from '../src/sync/fitness-rules.js';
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

/** A gym no other test has built (so the memo can't answer for it). */
let fresh = 0;
const unique = (g: Gym): Gym => ({
  ...g,
  bars: [{ ...g.bars[0]!, name: `Bar ${++fresh}` }, ...g.bars.slice(1)],
});

/** Milliseconds `f` takes. */
function timed(f: () => void): number {
  const t = performance.now();
  f();
  return performance.now() - t;
}

describe('plate math stays bounded', () => {
  it('a hostile gym (30 odd plate weights, 200 of each) finishes quickly', () => {
    const hostile: Gym = unique({
      unit: 'kg',
      bars: [{ name: 'Bar', weight: 20, exercise_ids: [] }],
      plates: Array.from({ length: 30 }, (_, i) => ({
        weight: Number((0.37 + i * 1.73).toFixed(2)),
        unit: 'kg' as const,
        count: 200,
      })),
      dumbbells: [],
      kettlebells: [],
      machines: [],
    });
    let loader: ReturnType<typeof gymLoader> = null;
    const ms = timed(() => {
      loader = gymLoader(hostile, barbell);
    });
    expect(ms).toBeLessThan(500);
    // No side holds more than half the cap.
    expect(loader!.totals.at(-1)!).toBeLessThanOrEqual(20 + MAX_LOAD.kg + 1e-6);
    const load = loader!.load(140);
    expect(Math.abs(load.total - 140)).toBeLessThan(0.1);
    const side = load.per_side.reduce((t, p) => t + p.weight, 0);
    expect(20 + 2 * side).toBeCloseTo(load.total, 6);
  });

  it('a realistic lb gym with kg change plates builds in well under 50 ms', () => {
    const gym: Gym = unique({
      unit: 'lb',
      bars: [{ name: 'Bar', weight: 45, exercise_ids: [] }],
      plates: [
        { weight: 45, unit: 'lb', count: 20 },
        { weight: 35, unit: 'lb', count: 4 },
        { weight: 25, unit: 'lb', count: 6 },
        { weight: 10, unit: 'lb', count: 6 },
        { weight: 5, unit: 'lb', count: 6 },
        { weight: 2.5, unit: 'lb', count: 4 },
        { weight: 1.25, unit: 'kg', count: 4 },
        { weight: 0.5, unit: 'kg', count: 4 },
      ],
      dumbbells: [],
      kettlebells: [],
      machines: [],
    });
    let loader: ReturnType<typeof gymLoader> = null;
    const ms = timed(() => {
      loader = gymLoader(gym, barbell);
    });
    expect(ms).toBeLessThan(50);
    // 100 kg is 220.46 lb: 45 + 2×(45, 35, 5, 1.25 kg) is 222.5 + … the closest the gym loads.
    const load = loader!.load(100);
    expect(load.unit).toBe('lb');
    expect(Math.abs(load.total - kgToDisplay(100, 'lb'))).toBeLessThan(0.5);
    expect(formatLoad(loader!.load(displayToKg(225, 'lb')))).toBe('45 + 2×(45, 45)');
  });

  it('uses at most MAX_PAIRS pairs of one weight a side', () => {
    const lots: Gym = unique({ ...kgGym, plates: [{ weight: 5, unit: 'kg', count: 100 }] });
    expect(gymLoader(lots, barbell)!.totals.at(-1)).toBe(20 + 2 * 5 * MAX_PAIRS);
  });

  it('builds a gym’s loaders once: the same object, or a copy of its equipment', () => {
    const gym = unique(kgGym);
    const a = gymLoader(gym, barbell);
    expect(gymLoader(gym, barbell)).toBe(a);
    expect(gymLoader(gymOf({ ...gym }), barbell)).toBe(a);
    expect(gymLoader({ ...gym, plates: [{ weight: 20, unit: 'kg', count: 2 }] }, barbell)).not.toBe(a);
    expect(gymLoader(gym, { equipment: 'dumbbell' })).toBeNull();
    expect(Object.isFrozen(a!.totals)).toBe(true);
  });
});

describe('gym row limits and rules', () => {
  const row = {
    id: 'g',
    name: 'Home',
    unit: 'kg',
    bars: [{ name: 'Bar', weight: 20, exercise_ids: [] }],
    plates: [{ weight: 20, unit: 'kg', count: 40 }],
    dumbbells: [],
    kettlebells: [],
    machines: [
      {
        id: 'm1',
        name: 'Cable',
        stack: [],
        range: { min: 5, max: 95, step: 7.5 },
        add_ons: [1.25, 2.5],
        exercise_ids: [],
      },
    ],
    notes: null,
  };
  const ok = (r: object) => fitnessRowSchemas.fit_gyms.safeParse(r).success;

  it('admits a real gym, refuses hostile sizes', () => {
    expect(ok(row)).toBe(true);
    // A mixed kg and lb gym: 12 kg plate weights and 8 lb ones.
    const mixed = [50, 25, 20, 15, 10, 5, 2.5, 2, 1.25, 1, 0.5, 0.25]
      .map((weight) => ({ weight, unit: 'kg', count: 10 }))
      .concat([55, 45, 35, 25, 10, 5, 2.5, 1.25].map((weight) => ({ weight, unit: 'lb', count: 10 })));
    expect(ok({ ...row, plates: mixed })).toBe(true);
    expect(ok({ ...row, plates: [...mixed, ...mixed.slice(0, 5)] })).toBe(false);
    expect(ok({ ...row, plates: [{ weight: 20, unit: 'kg', count: 101 }] })).toBe(false);
    expect(ok({ ...row, machines: [{ ...row.machines[0], add_ons: Array(9).fill(1) }] })).toBe(false);
  });

  it('fitnessRowRule: machine ids are unique and each machine has a stack or a range', () => {
    expect(fitnessRowRule('fit_gyms', row)).toBeNull();
    expect(
      fitnessRowRule('fit_gyms', {
        ...row,
        machines: [{ ...row.machines[0], range: null, stack: [10, 20] }],
      }),
    ).toBeNull();
    expect(fitnessRowRule('fit_gyms', { ...row, machines: [row.machines[0], row.machines[0]] })).toBe(
      'machine ids repeat',
    );
    expect(fitnessRowRule('fit_gyms', { ...row, machines: [{ ...row.machines[0], range: null }] })).toBe(
      'machine "Cable" has no stack or range',
    );
  });
});

describe('deloads at a gym are always lighter', () => {
  const bells: Gym = {
    unit: 'kg',
    bars: [],
    plates: [],
    dumbbells: [],
    kettlebells: [16, 24, 32],
    machines: [],
  };
  const stalled = (kg: number) =>
    progressionTargets({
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
      routineSets: [{ type: 'normal', reps_min: null, reps_max: 8, weight_kg: null, duration_s: null }],
      history: [0, 1, 2].map((i) => ({
        id: `w${i}`,
        started_at: `2026-11-0${i + 1}T17:00:00Z`,
        ended_at: `2026-11-0${i + 1}T18:00:00Z`,
        exercises: [
          {
            exercise_id: 'x',
            position: 0,
            sets: [
              {
                type: 'normal' as const,
                position: 0,
                weight_kg: kg,
                reps: 6,
                duration_s: null,
                distance_m: null,
                target_reps: 8,
              },
            ],
          },
        ],
      })),
      prefs: { unit: 'kg', step: { step: 2.5, stepUnit: 'kg' }, gym: bells },
      equipment: 'kettlebell',
    })[0]!;

  it('the closest bell (24) is the stalled one: the next lighter, 16', () => {
    expect(stalled(24)).toMatchObject({ weight_kg: 16 });
    expect(stalled(24).reason).toContain('rounded to 16 kg (next lighter loadable)');
  });

  it('nothing lighter: the weight stays and the reason says so', () => {
    expect(stalled(16)).toMatchObject({ weight_kg: 16 });
    expect(stalled(16).reason).toContain('no lighter load at this gym than 16 kg');
  });
});
