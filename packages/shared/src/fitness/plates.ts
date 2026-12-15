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

/** At most this many weights from one range (the row schema allows 501). */
const MAX_RANGE = 1000;

/** A range's weights, lightest first. */
export function rangeWeights(r: GymRange): number[] {
  const out: number[] = [];
  if (!(r.step > 0) || !(r.max >= r.min)) return [r.min];
  const n = Math.min(Math.floor((r.max - r.min) / r.step + EPS), MAX_RANGE);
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

/**
 * Bounds (F7 review): plate math must stay quick for any gym a row can hold,
 * and for the hostile ones it can't (the engine doesn't trust its input).
 * A side never holds more than half of MAX_LOAD (in the gym's unit), a plate
 * weight is used at most MAX_PAIRS pairs a side, and the sums live on a grid
 * of at most MAX_CELLS cells.
 */
export const MAX_LOAD = { kg: 500, lb: 1100 } as const satisfies Record<WeightUnit, number>;
export const MAX_PAIRS = 20;
/** Add-ons a machine's plate math combines (every subset of them). */
export const MAX_ADD_ONS = 8;
const MAX_CELLS = 1 << 15;
const NONE = 0x7fffffff;

/** The greatest common divisor of two non-negative integers. */
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** One way to make a side: its exact sum (gym unit) and its plates, heaviest first. */
interface Side {
  sum: number;
  plates: () => PlateOnBar[];
}

/**
 * Plate sides: every per-side sum the gym's plate pairs reach (up to half of
 * MAX_LOAD), each its best loading (fewest plates, then heavier plates first).
 *
 * A bounded knapsack on a grid: sums are counted in cells of the gym's
 * smallest step (the plates' greatest common divisor in hundredths of the
 * unit, coarser only when that would need more than MAX_CELLS cells). Each
 * cell keeps its exact sum, so a lb gym's kg change plates still add up to
 * what they weigh. Plate weights go lightest first, so when two loadings of a
 * cell tie on plate count, the one with more of the heavier plate wins on
 * the spot (the rest is the lighter plates' best, already settled).
 */
function sides(gym: Gym): Side[] {
  // Same weights (in the gym's unit) pool their plates.
  const pooled = new Map<string, { w: number; plate: PlateOnBar; count: number }>();
  for (const p of gym.plates) {
    const w = clean(convert(p.weight, p.unit, gym.unit));
    if (!(w > 0)) continue;
    const k = key(w);
    const at = pooled.get(k);
    if (at) at.count += p.count;
    else pooled.set(k, { w, plate: { weight: p.weight, unit: p.unit }, count: p.count });
  }
  const maxSide = MAX_LOAD[gym.unit] / 2;
  const kinds = [...pooled.values()]
    .filter((k) => k.count >= 2 && k.w <= maxSide + EPS)
    .sort((a, b) => a.w - b.w);

  // The grid: a cell is `res` hundredths of the gym's unit.
  const hundredths = kinds.map((k) => Math.max(1, Math.round(k.w * 100)));
  const span = Math.round(maxSide * 100);
  const res = Math.max(hundredths.reduce((g, h) => gcd(g, h), 0) || 1, Math.ceil(span / MAX_CELLS));
  const cells = Math.floor(span / res) + 1;
  const steps = hundredths.map((h) => Math.max(1, Math.round(h / res)));

  // count[c]: fewest plates for cell c (NONE: unreached); sum[c]: that loading's exact sum;
  // chose[i][c]: how many pairs of kind i it takes.
  const count = new Int32Array(cells).fill(NONE);
  const sum = new Float64Array(cells);
  count[0] = 0;
  const chose: Uint8Array[] = [];
  let top = 0;
  kinds.forEach((k, i) => {
    const q = steps[i]!;
    const pairs = Math.min(Math.floor(k.count / 2), MAX_PAIRS, Math.floor((cells - 1) / q));
    const n = new Uint8Array(cells);
    chose.push(n);
    if (pairs === 0) return;
    const reach = Math.min(cells - 1, top + pairs * q);
    // Downwards, so every read below `c` is still the lighter plates' answer.
    for (let c = reach; c >= q; c--) {
      let best = count[c]!;
      let bestN = 0;
      for (let m = 1; m <= pairs; m++) {
        const from = c - m * q;
        if (from < 0) break;
        const was = count[from]!;
        if (was === NONE) continue;
        // `<=`: a tie goes to more of this (heavier) plate.
        if (was + m <= best) {
          best = was + m;
          bestN = m;
        }
      }
      if (bestN > 0) {
        sum[c] = clean(sum[c - bestN * q]! + bestN * k.w);
        count[c] = best;
        n[c] = bestN;
      }
    }
    top = reach;
  });

  const out: Side[] = [];
  for (let c = 0; c <= top; c++) {
    if (count[c] === NONE) continue;
    out.push({
      sum: sum[c]!,
      plates: () => {
        // Heaviest kind first, back down the grid.
        const plates: PlateOnBar[] = [];
        let at = c;
        for (let i = kinds.length - 1; i >= 0; i--) {
          const m = chose[i]![at]!;
          for (let j = 0; j < m; j++) plates.push(kinds[i]!.plate);
          at -= m * steps[i]!;
        }
        return plates;
      },
    });
  }
  return out;
}

/** The options for `target` at `gym`, lightest first; null when the gym has no plate math for it. */
function options(gym: Gym, target: LoadTarget): { kind: LoadKind; options: Option[] } | null {
  const ex = target.exercise_id ?? null;
  const listedBar = ex === null ? undefined : gym.bars.find((b) => b.exercise_ids.includes(ex));
  const machine = ex === null ? undefined : gym.machines.find((m) => m.exercise_ids.includes(ex));
  const bar = listedBar ?? (machine ? undefined : target.equipment === 'barbell' ? gym.bars[0] : undefined);

  if (bar) {
    const out: Option[] = [];
    for (const side of sides(gym)) {
      out.push({
        total: clean(bar.weight + 2 * side.sum),
        make: () => ({ ...none, bar: { name: bar.name, weight: bar.weight }, per_side: side.plates() }),
      });
    }
    return { kind: 'barbell', options: sorted(out) };
  }

  if (machine) {
    const pins = new Map<string, number>();
    for (const w of [...machine.stack, ...(machine.range ? rangeWeights(machine.range) : [])]) {
      pins.set(key(w), w);
    }
    // Every subset of the add-ons (at most 2^MAX_ADD_ONS), each used once.
    const extras = new Map<string, number[]>([[key(0), []]]);
    for (const a of machine.add_ons.slice(0, MAX_ADD_ONS).sort((x, y) => y - x)) {
      for (const [, used] of [...extras]) {
        const sum = clean(used.reduce((t, x) => t + x, 0) + a);
        const cand = [...used, a];
        const at = extras.get(key(sum));
        if (!at || cand.length < at.length) extras.set(key(sum), cand);
      }
    }
    const extraSums = [...extras.values()].map((used) => ({ used, sum: used.reduce((t, x) => t + x, 0) }));
    const out = new Map<string, { total: number; pin: number; used: number[] }>();
    for (const pin of pins.values()) {
      for (const { used, sum } of extraSums) {
        const total = clean(pin + sum);
        const k = key(total);
        const at = out.get(k);
        // Prefer the heavier pin (fewer add-ons) for the same total.
        if (at && at.pin >= pin) continue;
        out.set(k, { total, pin, used });
      }
    }
    const opts = [...out.values()].map(({ total, pin, used }): Option => ({
      total,
      make: () => ({
        ...none,
        machine: { id: machine.id, name: machine.name },
        stack: pin,
        add_ons: [...used],
      }),
    }));
    return { kind: 'machine', options: sorted(opts) };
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

function buildLoader(gym: Gym, target: LoadTarget): Loader | null {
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
    totals: Object.freeze(xs.map((o) => o.total)),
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

/*
 * Loaders are worked out once per gym and target, and kept: a web render or a
 * session plan asks for the same ones over and over. By the gym object
 * first, then by its equipment as JSON (so a copy, like `gymOf`'s, hits),
 * for the last few gyms. A Loader is immutable, so sharing one is safe.
 */
const byObject = new WeakMap<object, Map<string, Loader | null>>();
const byEquipment = new Map<string, Map<string, Loader | null>>();
const MEMO_GYMS = 16;

function loadersFor(gym: Gym): Map<string, Loader | null> {
  const seen = byObject.get(gym);
  if (seen) return seen;
  const json = JSON.stringify([gym.unit, gym.bars, gym.plates, gym.dumbbells, gym.kettlebells, gym.machines]);
  let loaders = byEquipment.get(json);
  if (loaders) {
    byEquipment.delete(json); // most recently used last
  } else {
    loaders = new Map();
    if (byEquipment.size >= MEMO_GYMS) byEquipment.delete(byEquipment.keys().next().value!);
  }
  byEquipment.set(json, loaders);
  byObject.set(gym, loaders);
  return loaders;
}

/** The gym's loader for an exercise; null when it has no plate math for it (round to the step instead). */
export function gymLoader(gym: Gym | null | undefined, target: LoadTarget): Loader | null {
  if (!gym) return null;
  const loaders = loadersFor(gym);
  const k = `${target.equipment}\u0000${target.exercise_id ?? ''}`;
  let loader = loaders.get(k);
  if (loader === undefined) {
    loader = buildLoader(gym, target);
    loaders.set(k, loader);
  }
  return loader;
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
