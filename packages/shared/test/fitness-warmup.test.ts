import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WARMUP_SCHEME,
  roundToStep,
  roundWeightKg,
  stepIn,
  warmupSets,
  type WarmupInput,
} from '../src/fitness/index.js';
import { displayToKg, kgToDisplay } from '../src/units.js';

/** The warm-ups as the user sees them: [weight in their unit, reps]. */
const shown = (input: WarmupInput) =>
  warmupSets(input).map((s) => [Number(kgToDisplay(s.weight_kg, input.unit).toFixed(4)), s.reps]);

const KG = { unit: 'kg', step: 2.5, stepUnit: 'kg' } as const;
const LB = { unit: 'lb', step: 5, stepUnit: 'lb' } as const;

// Golden cases: the default scheme (bar × 10, 40% × 5, 60% × 3, 80% × 2).
const golden: [string, WarmupInput, [number, number][]][] = [
  [
    '100 kg',
    { ...KG, workingKg: 100 },
    [
      [20, 10],
      [40, 5],
      [60, 3],
      [80, 2],
    ],
  ],
  [
    '62.5 kg rounds to 2.5 kg',
    { ...KG, workingKg: 62.5 },
    [
      [20, 10],
      [25, 5],
      [37.5, 3],
      [50, 2],
    ],
  ],
  [
    '140 kg',
    { ...KG, workingKg: 140 },
    [
      [20, 10],
      [55, 5],
      [85, 3],
      [112.5, 2],
    ],
  ],
  [
    '225 lb',
    { ...LB, workingKg: displayToKg(225, 'lb') },
    [
      [45, 10],
      [90, 5],
      [135, 3],
      [180, 2],
    ],
  ],
  [
    '185 lb rounds to 5 lb',
    { ...LB, workingKg: displayToKg(185, 'lb') },
    [
      [45, 10],
      [75, 5],
      [110, 3],
      [150, 2],
    ],
  ],
  // Light working weights near the bar: steps under the bar or repeating one are dropped.
  [
    '40 kg: 40% is under the bar',
    { ...KG, workingKg: 40 },
    [
      [20, 10],
      [25, 3],
      [32.5, 2],
    ],
  ],
  [
    '30 kg: 40% and 60% are under the bar',
    { ...KG, workingKg: 30 },
    [
      [20, 10],
      [25, 2],
    ],
  ],
  ['25 kg: only the bar', { ...KG, workingKg: 25 }, [[20, 10]]],
  ['the empty bar needs no warm-up', { ...KG, workingKg: 20 }, []],
  ['under the bar: nothing', { ...KG, workingKg: 15 }, []],
  [
    '65 lb near a 45 lb bar',
    { ...LB, workingKg: displayToKg(65, 'lb') },
    [
      [45, 10],
      [50, 2],
    ],
  ],
];

describe('warmupSets', () => {
  it.each(golden)('%s', (_name, input, expected) => {
    expect(shown(input)).toEqual(expected);
  });

  it('stores kg that show as round numbers in the user unit', () => {
    for (const s of warmupSets({ ...LB, workingKg: displayToKg(315, 'lb') })) {
      const lb = kgToDisplay(s.weight_kg, 'lb');
      expect(Math.abs(lb - Math.round(lb))).toBeLessThan(1e-9);
      expect(Math.round(lb) % 5).toBe(0);
    }
  });

  it('a kg step for a lb user rounds to 5.51 lb multiples', () => {
    expect(stepIn('lb', { step: 2.5, stepUnit: 'kg' })).toBeCloseTo(5.51155, 4);
    const sets = warmupSets({ unit: 'lb', step: 2.5, stepUnit: 'kg', workingKg: 100 });
    // The bar is 45 lb; 40 % of 100 kg (88.18 lb) is 16 steps of 2.5 kg: 40 kg.
    expect(sets.map((s) => Number(s.weight_kg.toFixed(6)))).toEqual([20.411681, 40, 60, 80]);
  });

  it('dumbbells and machines have no bar: no bar step, nothing dropped for being light', () => {
    expect(shown({ ...KG, workingKg: 30, barKg: 0 })).toEqual([
      [12.5, 5],
      [17.5, 3],
      [25, 2],
    ]);
  });

  it('follows a custom scheme, lightest first, without duplicates', () => {
    const scheme = [
      { percent: 50, reps: 5 },
      { percent: null, reps: 8 },
      { percent: 51, reps: 3 },
      { percent: 90, reps: 1 },
    ];
    expect(shown({ ...KG, workingKg: 100, scheme })).toEqual([
      [20, 8],
      [50, 5],
      [90, 1],
    ]);
  });

  it('a scheme of the default is the default', () => {
    expect(warmupSets({ ...KG, workingKg: 100, scheme: DEFAULT_WARMUP_SCHEME })).toEqual(
      warmupSets({ ...KG, workingKg: 100, scheme: null }),
    );
  });

  it('no working weight: no warm-ups', () => {
    expect(warmupSets({ ...KG, workingKg: 0 })).toEqual([]);
  });
});

describe('rounding', () => {
  it('rounds to the nearest step, cleanly', () => {
    expect(roundToStep(23.7, 2.5)).toBe(22.5);
    expect(roundToStep(23.75, 2.5)).toBe(25);
    expect(roundToStep(0.3, 0.1)).toBe(0.3);
    expect(roundToStep(7, 0)).toBe(7);
  });

  it('rounds kg in the user unit', () => {
    expect(kgToDisplay(roundWeightKg(83, 'lb', { step: 5, stepUnit: 'lb' }), 'lb')).toBeCloseTo(185, 9);
    expect(roundWeightKg(83, 'kg', { step: 2.5, stepUnit: 'kg' })).toBe(82.5);
  });
});
