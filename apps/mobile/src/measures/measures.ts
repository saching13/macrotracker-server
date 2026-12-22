import {
  CIRCUMFERENCES,
  type Circumference,
  type WeightUnit,
  addDays,
  fitnessRowSchemas,
  hasMeasurementValue,
  isStatDate,
  units,
} from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { BodyMeasurementRow, LengthUnit } from '../workout/types';

/*
 * Body measurements on the phone: body fat, lean mass and the 14
 * circumferences, one measurement per date.
 *
 * Sync can't promise one row per date (two offline phones may each add one),
 * so, as on the server, a date's measurement is its most recently changed
 * row, and saving a date writes into that row and removes the others.
 * Values are stored metric (kg, cm) and shown in the user's units.
 *
 * Body weight lives in MacroTracker's `weights` table (the macro domain),
 * which this app doesn't sync yet: the chart reads it from a `WeightSource`,
 * none for now, and shows where weight is logged instead.
 */

export type MeasureKey = 'bf_percent' | 'lean_mass_kg' | Circumference;
/** What the chart can show: a measurement column, or body weight from its source. */
export type MetricKey = 'weight' | MeasureKey;

export interface MetricInfo {
  key: MetricKey;
  label: string;
  kind: 'percent' | 'mass' | 'length';
}

const LABELS: Record<Circumference, string> = {
  neck_cm: 'Neck',
  shoulder_cm: 'Shoulders',
  chest_cm: 'Chest',
  left_bicep_cm: 'Left Bicep',
  right_bicep_cm: 'Right Bicep',
  left_forearm_cm: 'Left Forearm',
  right_forearm_cm: 'Right Forearm',
  abdomen_cm: 'Abdomen',
  waist_cm: 'Waist',
  hips_cm: 'Hips',
  left_thigh_cm: 'Left Thigh',
  right_thigh_cm: 'Right Thigh',
  left_calf_cm: 'Left Calf',
  right_calf_cm: 'Right Calf',
};

/** The measurement columns, in the order the form and the list show them. */
export const MEASURES: readonly (MetricInfo & { key: MeasureKey })[] = [
  { key: 'bf_percent', label: 'Body Fat', kind: 'percent' },
  { key: 'lean_mass_kg', label: 'Lean Mass', kind: 'mass' },
  ...CIRCUMFERENCES.map((key) => ({ key, label: LABELS[key], kind: 'length' as const })),
];

export const WEIGHT_METRIC: MetricInfo = { key: 'weight', label: 'Weight', kind: 'mass' };
/** What the chart can show: weight first, then every measurement. */
export const METRICS: readonly MetricInfo[] = [WEIGHT_METRIC, ...MEASURES];
export const metricInfo = (key: MetricKey): MetricInfo => METRICS.find((m) => m.key === key)!;

export interface MeasureUnits {
  unit: WeightUnit;
  length: LengthUnit;
}

/** A stored value in the user's unit. */
export function toDisplay(kind: MetricInfo['kind'], value: number, u: MeasureUnits): number {
  if (kind === 'mass') return units.kgToDisplay(value, u.unit);
  if (kind === 'length') return units.cmToLengthUnit(value, u.length);
  return value;
}

/** A value in the user's unit, stored metric. */
export function fromDisplay(kind: MetricInfo['kind'], value: number, u: MeasureUnits): number {
  if (kind === 'mass') return units.displayToKg(value, u.unit);
  if (kind === 'length') return units.lengthUnitToCm(value, u.length);
  return value;
}

export const unitLabel = (kind: MetricInfo['kind'], u: MeasureUnits) =>
  kind === 'mass' ? units.massLabel(u.unit) : kind === 'length' ? units.lengthUnitLabel(u.length) : '%';

/** "18.5%", "81.2 cm", "172.18 lb" (up to two decimals, no trailing zeros). */
export function formatValue(kind: MetricInfo['kind'], stored: number, u: MeasureUnits): string {
  const v = Number(toDisplay(kind, stored, u).toFixed(2));
  return kind === 'percent' ? `${v}%` : `${v} ${unitLabel(kind, u)}`;
}

/** What the form shows for a stored value ("" when unset). */
export const valueText = (kind: MetricInfo['kind'], stored: number | null, u: MeasureUnits) =>
  stored === null ? '' : String(Number(toDisplay(kind, stored, u).toFixed(2)));

// ── one per date ──

/**
 * The measurement that counts for each date, newest date first: the date's
 * most recently changed row (`changedAt`), then the last by id, as the
 * server reads it.
 */
export function measurementsByDate(
  rows: readonly BodyMeasurementRow[],
  changedAt: ReadonlyMap<string, string> = new Map(),
): BodyMeasurementRow[] {
  const at = (r: BodyMeasurementRow) => changedAt.get(r.id) ?? '';
  const wins = (a: BodyMeasurementRow, b: BodyMeasurementRow) =>
    at(a) !== at(b) ? at(a) > at(b) : a.id > b.id;
  const best = new Map<string, BodyMeasurementRow>();
  for (const r of rows) {
    const cur = best.get(r.date);
    if (!cur || wins(r, cur)) best.set(r.date, r);
  }
  return [...best.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

export type MeasureValues = Partial<Record<MeasureKey, number | null>>;

/**
 * The form's text per field → stored values (null for empty). Throws naming
 * a field that isn't a number. `unchanged`: the row the form was filled from
 * and the text it showed; a field whose text wasn't touched keeps its stored
 * value (a value shown rounded in lb or in isn't converted back and drifted).
 */
export function parseValues(
  texts: Partial<Record<MeasureKey, string>>,
  u: MeasureUnits,
  unchanged?: { row: BodyMeasurementRow; texts: Partial<Record<MeasureKey, string>> },
): MeasureValues {
  const out: MeasureValues = {};
  for (const m of MEASURES) {
    const raw = texts[m.key] ?? '';
    if (unchanged && raw === (unchanged.texts[m.key] ?? '')) {
      out[m.key] = unchanged.row[m.key];
      continue;
    }
    const t = raw.trim().replace(',', '.');
    if (t === '') {
      out[m.key] = null;
      continue;
    }
    const v = Number(t);
    if (!Number.isFinite(v) || v < 0) throw new Error(`${m.label}: enter a number`);
    out[m.key] = Number(fromDisplay(m.kind, v, u).toFixed(4));
  }
  return out;
}

const EMPTY: Omit<BodyMeasurementRow, 'id' | 'date'> = Object.fromEntries(
  MEASURES.map((m) => [m.key, null]),
) as Omit<BodyMeasurementRow, 'id' | 'date'>;

/**
 * Sets a date's measurement to `values` (values left out are cleared): into
 * the row that counts for that date (a new one if there's none), with the
 * date's other rows removed. `from`: the date it was on, when editing moved
 * it to another date (that date's rows are removed too). `merge`: values
 * left empty keep what the date's measurement already has (adding to, or
 * moving onto, a date that has one). Throws when there's nothing to save or
 * a value is out of range.
 */
export function measurementWrites(input: {
  date: string;
  values: MeasureValues;
  rows: readonly BodyMeasurementRow[];
  changedAt?: ReadonlyMap<string, string>;
  newId: () => string;
  from?: string | null;
  merge?: boolean;
}): LocalWrite[] {
  const { date, rows } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isStatDate(date)) throw new Error('Enter a date as YYYY-MM-DD');
  const onDate = rows.filter((r) => r.date === date);
  const keep = measurementsByDate(onDate, input.changedAt)[0];
  const row = { ...EMPTY, ...input.values };
  if (input.merge && keep) {
    for (const m of MEASURES) if (row[m.key] === null) row[m.key] = keep[m.key];
  }
  if (!hasMeasurementValue(row)) throw new Error('Enter at least one value');
  const parsed = fitnessRowSchemas.fit_body_measurements.safeParse({
    ...row,
    id: keep?.id ?? input.newId(),
    date,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === 'date') throw new Error('That date doesn’t exist');
    const field = MEASURES.find((m) => m.key === issue?.path[0]);
    throw new Error(field ? `${field.label}: out of range` : (issue?.message ?? 'Not a valid measurement'));
  }
  const removed = rows.filter(
    (r) =>
      (r.date === date && r.id !== parsed.data.id) ||
      (input.from && input.from !== date && r.date === input.from),
  );
  return [
    { table: 'fit_body_measurements', op: 'upsert', row: { ...parsed.data } },
    ...removed.map((r): LocalWrite => ({ table: 'fit_body_measurements', op: 'delete', id: r.id })),
  ];
}

/** Deletes a date's measurement: every row on that date. */
export const deleteDateWrites = (date: string, rows: readonly BodyMeasurementRow[]): LocalWrite[] =>
  rows
    .filter((r) => r.date === date)
    .map((r): LocalWrite => ({ table: 'fit_body_measurements', op: 'delete', id: r.id }));

// ── chart ──

/** Body weight from wherever it's logged (MacroTracker's weigh-ins); none on the phone yet. */
export interface WeightSource {
  /** Weigh-ins, kg, by local date (one per date). */
  entries: readonly { date: string; kg: number }[];
}

export const RANGES = ['1m', '3m', '6m', '1y', 'all'] as const;
export type Range = (typeof RANGES)[number];
export const RANGE_LABEL: Record<Range, string> = {
  '1m': '1M',
  '3m': '3M',
  '6m': '6M',
  '1y': '1Y',
  all: 'All',
};
const RANGE_DAYS: Record<Exclude<Range, 'all'>, number> = { '1m': 30, '3m': 91, '6m': 182, '1y': 365 };

export interface ChartPoint {
  date: string;
  /** In the user's unit. */
  value: number;
}

export interface MeasureChart {
  metric: MetricInfo;
  /** Oldest first, within the range. */
  points: ChartPoint[];
  /** The newest value up to today (not only in range), shown above the chart. */
  latest: { date: string; text: string } | null;
  /** The goal range in the user's unit (weight only, from settings); either end may be open. */
  goal: { min: number | null; max: number | null } | null;
  /** The y-axis, padded, covering the points and the goal band. */
  domain: { min: number; max: number } | null;
  /** Nothing to chart: no source (weight), or no values for this metric. */
  empty: 'no_source' | 'no_values' | null;
}

/**
 * A metric's stored values up to `today`, oldest first (a row dated ahead,
 * typed by mistake, isn't the latest).
 */
function series(
  metric: MetricKey,
  measurements: readonly BodyMeasurementRow[],
  weight: WeightSource | null,
  today: string,
): { date: string; stored: number }[] {
  const all =
    metric === 'weight'
      ? (weight?.entries ?? []).map((e) => ({ date: e.date, stored: e.kg }))
      : measurements.flatMap((r) => {
          const stored = r[metric];
          return stored === null ? [] : [{ date: r.date, stored }];
        });
  return all.filter((p) => p.date <= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Every metric with its newest value up to today, in the user's units; null for one with none. */
export function latestValues(input: {
  today: string;
  measurements: readonly BodyMeasurementRow[];
  weight: WeightSource | null;
  units: MeasureUnits;
}): { key: MetricKey; label: string; text: string | null }[] {
  return METRICS.map(({ key, label, kind }) => {
    const newest = series(key, input.measurements, input.weight, input.today).at(-1);
    return { key, label, text: newest ? formatValue(kind, newest.stored, input.units) : null };
  });
}

/**
 * The chart for one metric over a range ending today: its points, the
 * latest value, and the goal band (body weight's goal range).
 */
export function chartView(input: {
  metric: MetricKey;
  range: Range;
  today: string;
  measurements: readonly BodyMeasurementRow[];
  weight: WeightSource | null;
  units: MeasureUnits;
  goalWeightKg?: { min: number | null; max: number | null };
}): MeasureChart {
  const metric = metricInfo(input.metric);
  const u = input.units;
  if (metric.key === 'weight' && !input.weight) {
    return { metric, points: [], latest: null, goal: null, domain: null, empty: 'no_source' };
  }
  const all = series(metric.key, input.measurements, input.weight, input.today);
  const newest = all.at(-1);
  const latest = newest ? { date: newest.date, text: formatValue(metric.kind, newest.stored, u) } : null;
  const from = input.range === 'all' ? null : addDays(input.today, -RANGE_DAYS[input.range]);
  const points = all
    .filter((p) => from === null || p.date >= from)
    .map((p) => ({ date: p.date, value: toDisplay(metric.kind, p.stored, u) }));
  const g = metric.key === 'weight' ? input.goalWeightKg : undefined;
  const goal =
    g && (g.min !== null || g.max !== null)
      ? {
          min: g.min === null ? null : toDisplay('mass', g.min, u),
          max: g.max === null ? null : toDisplay('mass', g.max, u),
        }
      : null;
  const ys = [...points.map((p) => p.value), ...(goal ? [goal.min, goal.max].filter((x) => x !== null) : [])];
  let domain: MeasureChart['domain'] = null;
  if (ys.length > 0) {
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const pad = hi === lo ? Math.max(1, Math.abs(hi) * 0.05) : (hi - lo) * 0.1;
    domain = { min: lo - pad, max: hi + pad };
  }
  return { metric, points, latest, goal, domain, empty: all.length === 0 ? 'no_values' : null };
}

/** A history line: the date's values that are set, in the user's units ("Body Fat 18% · Waist 81.2 cm"). */
export function summaryLine(row: BodyMeasurementRow, u: MeasureUnits): string {
  return MEASURES.flatMap((m) => {
    const v = row[m.key];
    return v === null ? [] : [`${m.label} ${formatValue(m.kind, v, u)}`];
  }).join(' · ');
}
