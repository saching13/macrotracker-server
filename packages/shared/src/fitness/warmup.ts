import type { WarmupStep } from '../sync/fitness-rows.js';
import { displayToKg, kgToDisplay } from '../units.js';
import type { Equipment, WeightUnit } from './enums.js';
import { gymLoader, type Gym } from './plates.js';

/**
 * The warm-up calculator (the plan's "Warm-up calculator"). Pure: from the
 * first working set's weight and a scheme it works out the warm-up sets, which
 * the app inserts as `warmup` sets (they never count toward volume or records).
 *
 * Weights are rounded in the user's unit to their rounding step (2.5 kg,
 * 5 lb), then stored in kg, so a lb user sees round pounds. Steps that round
 * below the empty bar, repeat an earlier weight, or reach the working weight
 * are dropped. All conversions go through units.ts.
 *
 * With a gym (F7) whose plate math covers the exercise, each step rounds to
 * the closest weight the gym can load instead, and the empty bar is that
 * gym's bar (none for dumbbells, kettlebells and machines).
 */

/** Bar × 10, 40% × 5, 60% × 3, 80% × 2. */
export const DEFAULT_WARMUP_SCHEME: readonly WarmupStep[] = [
  { percent: null, reps: 10 },
  { percent: 40, reps: 5 },
  { percent: 60, reps: 3 },
  { percent: 80, reps: 2 },
];

/** The empty bar when nothing else is known: 20 kg, or 45 lb for a lb user. */
export const DEFAULT_BAR = { kg: 20, lb: 45 } as const satisfies Record<WeightUnit, number>;

export interface RoundingStep {
  /** The step, in `stepUnit` (fit_settings.weight_step). */
  step: number;
  stepUnit: WeightUnit;
}

/** Floating-point noise when comparing rounded weights. */
const EPS = 1e-6;

/** The rounding step in `unit` (a 2.5 kg step is 5.51 lb). */
export function stepIn(unit: WeightUnit, { step, stepUnit }: RoundingStep): number {
  return stepUnit === unit ? step : kgToDisplay(displayToKg(step, stepUnit), unit);
}

/** A weight in `unit`, rounded to the nearest multiple of `step` (also in `unit`). */
export function roundToStep(value: number, step: number): number {
  if (!(step > 0)) return value;
  // Rounding the multiple first keeps 0.1-style steps clean (0.30000000000000004).
  return Number((Math.round(value / step + EPS) * step).toFixed(6));
}

/** A weight in kg, rounded to the user's step in their unit, back in kg. */
export function roundWeightKg(kg: number, unit: WeightUnit, step: RoundingStep): number {
  return displayToKg(roundToStep(kgToDisplay(kg, unit), stepIn(unit, step)), unit);
}

export interface WarmupInput extends RoundingStep {
  /** The first working set's weight, kg (a total, as entered). */
  workingKg: number;
  /** The user's weight unit. */
  unit: WeightUnit;
  /** The exercise's scheme, else the settings' default, else DEFAULT_WARMUP_SCHEME. */
  scheme?: readonly WarmupStep[] | null;
  /**
   * The empty bar in kg; 0 for exercises without one (dumbbells, machines),
   * where the bar step is left out. Defaults to DEFAULT_BAR in `unit`.
   */
  barKg?: number;
  /** The active gym: weights round to what it can load for this exercise. */
  gym?: Gym | null;
  /** For the gym's plate math. */
  equipment?: Equipment | null;
  exercise_id?: string | null;
}

export interface WarmupSet {
  weight_kg: number;
  reps: number;
}

/** The warm-up sets before a working set of `workingKg`, lightest first. */
export function warmupSets(input: WarmupInput): WarmupSet[] {
  const { workingKg, unit } = input;
  const scheme = input.scheme ?? DEFAULT_WARMUP_SCHEME;
  const step = stepIn(unit, input);
  const loader = gymLoader(input.gym, {
    equipment: input.equipment ?? 'other',
    exercise_id: input.exercise_id ?? null,
  });
  const gymBarKg = loader ? (loader.kind === 'barbell' ? loader.load(0, 'down').weight_kg : 0) : undefined;
  const bar = kgToDisplay(gymBarKg ?? input.barKg ?? displayToKg(DEFAULT_BAR[unit], unit), unit);
  const round = (display: number) =>
    loader
      ? kgToDisplay(loader.load(displayToKg(display, unit)).weight_kg, unit)
      : roundToStep(display, step);
  const working = kgToDisplay(workingKg, unit);
  if (!(working > 0)) return [];
  const out: { display: number; reps: number }[] = [];
  for (const s of scheme) {
    let display: number;
    if (s.percent === null) {
      if (!(bar > 0)) continue;
      display = bar;
    } else {
      display = round((working * s.percent) / 100);
      if (!(display > 0) || display < bar - EPS) continue;
    }
    if (display >= working - EPS) continue;
    if (out.some((o) => Math.abs(o.display - display) < EPS)) continue;
    out.push({ display, reps: s.reps });
  }
  return out
    .sort((a, b) => a.display - b.display)
    .map((o) => ({ weight_kg: displayToKg(o.display, unit), reps: o.reps }));
}
