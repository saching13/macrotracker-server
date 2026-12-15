import type { FitnessRow, GymRange } from '../sync/fitness-rows.js';
import { displayToKg, kgToDisplay } from '../units.js';
import type { Equipment, WeightUnit } from './enums.js';

/**
 * Plate math (F7). Pure: a gym's equipment, the exercise and a target weight
 * in; the weight that gym can actually load, and how (bar and plates per
 * side, the dumbbell, the machine's pin and add-ons), out.
 *
 * Everything works in the gym's unit (a lb gym's 45 lb plates stay exactly
 * 45), and only the target and the result cross to kg, through units.ts.
 * Weights are totals as entered, like everywhere else: a barbell's total is
 * the bar plus both sides; a dumbbell's is the one dumbbell's weight.
 *
 * Which equipment an exercise uses:
 * 1. a bar that lists the exercise (a trap bar, a leg press sled): bar math;
 * 2. a machine that lists it: its stack;
 * 3. else by the exercise's equipment: `barbell` the gym's first bar,
 *    `dumbbell` its dumbbells, `kettlebell` its kettlebells, `plate` one of
 *    its plates. A `machine` exercise no machine lists, and anything else
 *    (bands, body weight), has no plate math: callers fall back to the
 *    rounding step.
 *
 * Barbells load in pairs: plates of one weight give `floor(count / 2)` pairs.
 * Of the ways to load a side, the one with the fewest plates wins, then the
 * one with heavier plates first (how people load a bar).
 *
 * Policies: `down` is the heaviest load at or under the target, `up` the
 * lightest at or over it, `nearest` the closest (a tie goes up, as the
 * rounding step's half-up). When nothing is on the asked-for side, the
 * closest load on the other side is the answer.
 */

export type Gym = Omit<FitnessRow<'fit_gyms'>, 'id' | 'name' | 'notes'>;
export type LoadPolicy = 'down' | 'nearest' | 'up';
export const LOAD_POLICIES = ['down', 'nearest', 'up'] as const satisfies readonly LoadPolicy[];
export type LoadKind = 'barbell' | 'dumbbell' | 'kettlebell' | 'machine' | 'plate';

/** The exercise being loaded. */
export interface LoadTarget {
  equipment: Equipment;
  /** Matched against the gym's bars' and machines' `exercise_ids`. */
  exercise_id?: string | null;
}

export interface PlateOnBar {
  weight: number;
  unit: WeightUnit;
}

/** One way to load a weight at a gym. Weights are in the gym's unit unless named `_kg`. */
export interface PlateLoad {
  kind: LoadKind;
  unit: WeightUnit;
  /** The total, in the gym's unit. */
  total: number;
  weight_kg: number;
  /** Whether the total is the target (to 0.01 in the gym's unit). */
  exact: boolean;
  /** Barbell: the bar. */
  bar: { name: string; weight: number } | null;
  /** Barbell: the plates on each side, heaviest first, in their own unit. */
  per_side: PlateOnBar[];
  /** Machine: which one, its pin and the add-ons used. */
  machine: { id: string; name: string } | null;
  stack: number | null;
  add_ons: number[];
}

const EPS = 1e-6;
/** Weights equal to six decimals are the same load (so 2.5 + 2.5 and 5 meet). */
const key = (x: number) => x.toFixed(6);
const clean = (x: number) => Number(x.toFixed(6));
/** 2.5, 45, 1.25 (no float noise, no trailing zeros). */
const num = (x: number) => String(Number(x.toFixed(2)));

/** A weight in `from` as `to`, through units.ts. */
const convert = (w: number, from: WeightUnit, to: WeightUnit) =>
  from === to ? w : kgToDisplay(displayToKg(w, from), to);

/** A range's weights, lightest first. */
export function rangeWeights(r: GymRange): number[] {
  const out: number[] = [];
  const n = Math.floor((r.max - r.min) / r.step + EPS);
  for (let i = 0; i <= n; i++) out.push(clean(r.min + i * r.step));
  if (out.at(-1)! < r.max - EPS) out.push(r.max);
  return out;
}

/** An option: its total (gym unit) and how it's made. */
interface Option {
  total: number;
  make: () => Omit<PlateLoad, 'kind' | 'unit' | 'total' | 'weight_kg' | 'exact'>;
}

const none = { bar: null, per_side: [], machine: null, stack: null, add_ons: [] };

/** Plate sides: every per-side sum the gym's plate pairs reach, each its best loading. */
function sides(gym: Gym): Map<string, { sum: number; plates: PlateOnBar[] }> {
  // Same weights (in the gym's unit) pool their plates.
  const pooled = new Map<string, { w: number; plate: PlateOnBar; count: number }>();
  for (const p of gym.plates) {
    const w = clean(convert(p.weight, p.unit, gym.unit));
    const k = key(w);
    const at = pooled.get(k);
    if (at) at.count += p.count;
    else pooled.set(k, { w, plate: { weight: p.weight, unit: p.unit }, count: p.count });
  }
  const kinds = [...pooled.values()].sort((a, b) => b.w - a.w);
  let states = new Map<string, { sum: number; plates: PlateOnBar[]; ws: number[] }>([
    [key(0), { sum: 0, plates: [], ws: [] }],
  ]);
  for (const k of kinds) {
    const pairs = Math.floor(k.count / 2);
    if (pairs === 0) continue;
    const next = new Map(states);
    for (const st of states.values()) {
      for (let n = 1; n <= pairs; n++) {
        const sum = clean(st.sum + n * k.w);
        const cand = {
          sum,
          plates: [...st.plates, ...Array<PlateOnBar>(n).fill(k.plate)],
          ws: [...st.ws, ...Array<number>(n).fill(k.w)],
        };
        const at = next.get(key(sum));
        if (!at || better(cand.ws, at.ws)) next.set(key(sum), cand);
      }
    }
    states = next;
  }
  return new Map([...states].map(([k, v]) => [k, { sum: v.sum, plates: v.plates }]));
}

/** Fewer plates, then heavier plates first. */
function better(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return a.length < b.length;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > EPS) return a[i]! > b[i]!;
  return false;
}

/** The options for `target` at `gym`, lightest first; null when the gym has no plate math for it. */
function options(gym: Gym, target: LoadTarget): { kind: LoadKind; options: Option[] } | null {
  const ex = target.exercise_id ?? null;
  const listedBar = ex === null ? undefined : gym.bars.find((b) => b.exercise_ids.includes(ex));
  const machine = ex === null ? undefined : gym.machines.find((m) => m.exercise_ids.includes(ex));
  const bar = listedBar ?? (machine ? undefined : target.equipment === 'barbell' ? gym.bars[0] : undefined);

  if (bar) {
    const out: Option[] = [];
    for (const side of sides(gym).values()) {
      out.push({
        total: clean(bar.weight + 2 * side.sum),
        make: () => ({ ...none, bar: { name: bar.name, weight: bar.weight }, per_side: side.plates }),
      });
    }
    return { kind: 'barbell', options: sorted(out) };
  }

  if (machine) {
    const pins = new Map<string, number>();
    for (const w of [...machine.stack, ...(machine.range ? rangeWeights(machine.range) : [])]) {
      pins.set(key(w), w);
    }
    // Every subset of the add-ons (at most 2^10), each used once.
    const extras = new Map<string, number[]>([[key(0), []]]);
    for (const a of [...machine.add_ons].sort((x, y) => y - x)) {
      for (const [, used] of [...extras]) {
        const sum = clean(used.reduce((t, x) => t + x, 0) + a);
        const cand = [...used, a];
        const at = extras.get(key(sum));
        if (!at || cand.length < at.length) extras.set(key(sum), cand);
      }
    }
    const out = new Map<string, Option>();
    for (const pin of pins.values()) {
      for (const used of extras.values()) {
        const total = clean(pin + used.reduce((t, x) => t + x, 0));
        const k = key(total);
        const at = out.get(k);
        // Prefer the heavier pin (fewer add-ons) for the same total.
        if (at && (at.make().stack ?? 0) >= pin) continue;
        out.set(k, {
          total,
          make: () => ({
            ...none,
            machine: { id: machine.id, name: machine.name },
            stack: pin,
            add_ons: used,
          }),
        });
      }
    }
    return { kind: 'machine', options: sorted([...out.values()]) };
  }

  const singles = (kind: LoadKind, ws: number[]) => {
    const seen = new Map<string, number>();
    for (const w of ws) seen.set(key(w), clean(w));
    return { kind, options: sorted([...seen.values()].map((total) => ({ total, make: () => none }))) };
  };
  switch (target.equipment) {
    case 'dumbbell':
      return gym.dumbbells.length ? singles('dumbbell', gym.dumbbells.flatMap(rangeWeights)) : null;
    case 'kettlebell':
      return gym.kettlebells.length ? singles('kettlebell', gym.kettlebells) : null;
    case 'plate':
      return gym.plates.length
        ? singles(
            'plate',
            gym.plates.map((p) => convert(p.weight, p.unit, gym.unit)),
          )
        : null;
    default:
      return null;
  }
}

const sorted = (xs: Option[]) => xs.sort((a, b) => a.total - b.total);

/** The option for `t` (gym unit) under `policy`. */
function pick(xs: readonly Option[], t: number, policy: LoadPolicy): Option | undefined {
  if (xs.length === 0) return undefined;
  const below = [...xs].reverse().find((o) => o.total <= t + EPS);
  const above = xs.find((o) => o.total >= t - EPS);
  if (policy === 'down') return below ?? above;
  if (policy === 'up') return above ?? below;
  if (!below) return above;
  if (!above) return below;
  return t - below.total < above.total - t - EPS ? below : above;
}

/**
 * What `gym` can load for `target`, worked out once: use it for many
 * weights (the progression engine, the warm-up calculator).
 */
export interface Loader {
  kind: LoadKind;
  unit: WeightUnit;
  /** Every loadable total, in the gym's unit, lightest first. */
  totals: readonly number[];
  /** The load for `weightKg` under `policy` (default `nearest`). */
  load(weightKg: number, policy?: LoadPolicy): PlateLoad;
  /** The lightest load heavier than `weightKg`, or null at the top. */
  above(weightKg: number): PlateLoad | null;
  /** The heaviest load lighter than `weightKg`, or null at the bottom. */
  below(weightKg: number): PlateLoad | null;
}

/** The gym's loader for an exercise; null when it has no plate math for it (round to the step instead). */
export function gymLoader(gym: Gym | null | undefined, target: LoadTarget): Loader | null {
  if (!gym) return null;
  const found = options(gym, target);
  if (!found || found.options.length === 0) return null;
  const { kind, options: xs } = found;
  const unit = gym.unit;
  const out = (o: Option, t: number): PlateLoad => ({
    kind,
    unit,
    total: o.total,
    weight_kg: displayToKg(o.total, unit),
    exact: Math.abs(o.total - t) < 0.005,
    ...o.make(),
  });
  const inGym = (kg: number) => kgToDisplay(kg, unit);
  return {
    kind,
    unit,
    totals: xs.map((o) => o.total),
    load(weightKg, policy = 'nearest') {
      const t = inGym(weightKg);
      return out(pick(xs, t, policy)!, t);
    },
    above(weightKg) {
      const t = inGym(weightKg);
      const o = xs.find((x) => x.total > t + 1e-4);
      return o ? out(o, t) : null;
    },
    below(weightKg) {
      const t = inGym(weightKg);
      const o = [...xs].reverse().find((x) => x.total < t - 1e-4);
      return o ? out(o, t) : null;
    },
  };
}

/** The load for one weight (see `gymLoader`); null without plate math for it. */
export function plateLoad(
  gym: Gym | null | undefined,
  target: LoadTarget & { weight_kg: number; policy?: LoadPolicy },
): PlateLoad | null {
  return gymLoader(gym, target)?.load(target.weight_kg, target.policy) ?? null;
}

/** A gym row (or anything holding its equipment) as plate math reads it. */
export const gymOf = (g: Gym): Gym => ({
  unit: g.unit,
  bars: g.bars,
  plates: g.plates,
  dumbbells: g.dumbbells,
  kettlebells: g.kettlebells,
  machines: g.machines,
});

/**
 * The line a set row shows: how to load `weightKg` ("20 + 2×(20, 5) kg",
 * "stack 50 + 2.5 kg"), "≈ …" when the gym can't load it exactly. Null for
 * dumbbells, kettlebells and single plates (the weight says it all), and
 * without a weight.
 */
export function plateLine(loader: Loader | null, weightKg: number | null | undefined): string | null {
  if (!loader || weightKg == null || !(weightKg > 0)) return null;
  if (loader.kind !== 'barbell' && loader.kind !== 'machine') return null;
  const load = loader.load(weightKg);
  const text = `${formatLoad(load)} ${load.unit}`;
  return load.exact ? text : `≈ ${text}`;
}

/**
 * A load in a line: "20 + 2×(20, 5)" (bar plus each side), "20 (empty bar)",
 * "stack 50 + 2.5", "22.5". In the gym's unit; a plate in another unit says
 * so ("1.25 kg").
 */
export function formatLoad(load: PlateLoad): string {
  const plate = (p: PlateOnBar) => (p.unit === load.unit ? num(p.weight) : `${num(p.weight)} ${p.unit}`);
  switch (load.kind) {
    case 'barbell': {
      const bar = num(load.bar?.weight ?? 0);
      if (load.per_side.length === 0) return `${bar} (empty bar)`;
      const side = load.per_side.map(plate).join(', ');
      const plates = load.per_side.length === 1 ? side : `(${side})`;
      return load.bar && load.bar.weight > 0 ? `${bar} + 2×${plates}` : `2×${plates}`;
    }
    case 'machine': {
      const adds = load.add_ons.map((a) => ` + ${num(a)}`).join('');
      return `stack ${num(load.stack ?? 0)}${adds}`;
    }
    default:
      return num(load.total);
  }
}
