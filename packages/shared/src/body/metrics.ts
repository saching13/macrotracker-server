import type { SyncRow } from '../sync/rows.js';

export type BodyMetricRow = SyncRow<'body_metric_entries'>;

/** Stored in cm, % and kg; a ratio is worked out from other metrics, never stored. */
export type MetricKind = 'circumference' | 'percent' | 'mass' | 'ratio';
export type MetricGroup = 'upper' | 'arms' | 'legs' | 'composition' | 'ratios';

export interface Metric {
  /** Stored in `body_metric_entries.metric`: never rename one. */
  key: string;
  label: string;
  kind: MetricKind;
  group: MetricGroup;
  /** Where to measure. */
  tip: string | null;
}

const metric = (
  key: string,
  label: string,
  kind: MetricKind,
  group: MetricGroup,
  tip: string | null = null,
): Metric => ({ key, label, kind, group, tip });

/** Every metric, in the order they're listed. */
export const METRICS: readonly Metric[] = [
  metric('neck', 'Neck', 'circumference', 'upper', 'Just below the Adam’s apple.'),
  metric('shoulders', 'Shoulders', 'circumference', 'upper', 'Around the widest point of the shoulders.'),
  metric(
    'chest',
    'Chest',
    'circumference',
    'upper',
    'Across the nipples, arms relaxed, after breathing out.',
  ),
  metric('waist', 'Waist', 'circumference', 'upper', 'Narrowest point, in the morning before eating.'),
  metric('abdomen', 'Abdomen', 'circumference', 'upper', 'Level with the navel.'),
  metric('hips', 'Hips', 'circumference', 'upper', 'Widest point of the buttocks, feet together.'),
  metric(
    'bicep_left',
    'Left Biceps',
    'circumference',
    'arms',
    'Largest point; flexed or relaxed — the same every time.',
  ),
  metric('bicep_right', 'Right Biceps', 'circumference', 'arms'),
  metric('forearm_left', 'Left Forearm', 'circumference', 'arms', 'Largest point, just below the elbow.'),
  metric('forearm_right', 'Right Forearm', 'circumference', 'arms'),
  metric('thigh_left', 'Left Thigh', 'circumference', 'legs', 'Largest point, just below the buttock.'),
  metric('thigh_right', 'Right Thigh', 'circumference', 'legs'),
  metric('calf_left', 'Left Calf', 'circumference', 'legs', 'Largest point, standing.'),
  metric('calf_right', 'Right Calf', 'circumference', 'legs'),
  metric(
    'body_fat',
    'Body Fat',
    'percent',
    'composition',
    'From a smart scale, DEXA, calipers or an estimate.',
  ),
  metric('lean_mass', 'Lean Mass', 'mass', 'composition'),
  metric(
    'waist_to_height',
    'Waist-to-Height',
    'ratio',
    'ratios',
    'Waist ÷ height. Under 0.5 is the usual healthy target.',
  ),
  metric('waist_to_hip', 'Waist-to-Hip', 'ratio', 'ratios', 'Waist ÷ hips, from days with both measured.'),
];

export const GROUPS: readonly { key: MetricGroup; label: string }[] = [
  { key: 'upper', label: 'Upper Body' },
  { key: 'arms', label: 'Arms' },
  { key: 'legs', label: 'Legs' },
  { key: 'composition', label: 'Body Composition' },
  { key: 'ratios', label: 'Ratios' },
];

/** What's plausible, in stored units. */
export const METRIC_RANGE: Record<MetricKind, { min: number; max: number }> = {
  circumference: { min: 5, max: 250 },
  percent: { min: 2, max: 70 },
  mass: { min: 15, max: 200 },
  ratio: { min: 0.1, max: 3 },
};

export const MAX_PINNED = 3;

export const metricByKey = (key: string): Metric | null => METRICS.find((m) => m.key === key) ?? null;

// ── The body_metrics_visible and body_metrics_pinned settings ──

const DEFAULT_VISIBLE = ['waist', 'body_fat'];
const DEFAULT_PINNED = ['body_fat', 'waist'];

/** A setting's list as stored, with what this version doesn't know; unreadable: the default. */
function stored(raw: string | null, fallback: readonly string[]): readonly unknown[] {
  try {
    const list: unknown = JSON.parse(raw ?? 'null');
    return Array.isArray(list) ? list : fallback;
  } catch {
    return fallback;
  }
}

/** The metrics shown, in the order of `METRICS`. */
export function readVisible(raw: string | null): string[] {
  const on = new Set(stored(raw, DEFAULT_VISIBLE));
  return METRICS.map((m) => m.key).filter((key) => on.has(key));
}

/** The visible metrics pinned, in the order they were. */
export function readPinned(raw: string | null, visible: readonly string[]): string[] {
  const pinned = stored(raw, DEFAULT_PINNED).filter(
    (key): key is string => typeof key === 'string' && metricByKey(key) !== null && visible.includes(key),
  );
  return [...new Set(pinned)].slice(0, MAX_PINNED);
}

/** The visible setting with `key` shown or hidden. What this version doesn't know is kept. */
export function withVisible(raw: string | null, key: string, on: boolean): string {
  const rest = stored(raw, DEFAULT_VISIBLE).filter((k) => k !== key);
  return JSON.stringify(on ? [...rest, key] : rest);
}

/**
 * The pinned setting with `key` pinned or not; null when `MAX_PINNED` others
 * are already. What this version doesn't know is kept. Pinning drops hidden
 * metrics, so that one shown again later doesn't push this one out.
 */
export function withPinned(
  raw: string | null,
  visible: readonly string[],
  key: string,
  on: boolean,
): string | null {
  const all = stored(raw, DEFAULT_PINNED);
  if (!on) return JSON.stringify(all.filter((k) => k !== key));
  const pinned = readPinned(raw, visible);
  if (pinned.includes(key)) return JSON.stringify(all);
  if (pinned.length >= MAX_PINNED) return null;
  const unknown = (k: unknown) => typeof k !== 'string' || metricByKey(k) === null;
  return JSON.stringify([...all.filter((k) => unknown(k) || pinned.includes(k as string)), key]);
}

// ── Series ──

/** A metric's value on a day. */
export interface MetricPoint {
  date: string;
  value: number;
  /** The stored row; null when it's worked out. */
  id: string | null;
}

/**
 * Every metric's values by `METRICS` key, oldest first, one a day. Of two rows
 * for a day (from two offline phones, or an assistant) the newest counts, then
 * the larger id, so that every phone shows the same one.
 */
export function allSeries(
  rows: readonly BodyMetricRow[],
  heightCm: number | null,
): Record<string, MetricPoint[]> {
  const byMetric = new Map<string, Map<string, BodyMetricRow>>(METRICS.map((m) => [m.key, new Map()]));
  for (const row of rows) {
    const days = byMetric.get(row.metric);
    const other = days?.get(row.local_date);
    if (
      other === undefined ||
      row.created_at > other.created_at ||
      (row.created_at === other.created_at && row.id > other.id)
    ) {
      days?.set(row.local_date, row);
    }
  }
  const measured = (key: string): MetricPoint[] =>
    [...byMetric.get(key)!.values()]
      .sort((a, b) => (a.local_date < b.local_date ? -1 : 1))
      .map((r) => ({ date: r.local_date, value: r.value, id: r.id }));
  const waistOver = (divisor: (date: string) => number | null | undefined): MetricPoint[] =>
    measured('waist').flatMap(({ date, value }) => {
      const by = divisor(date);
      return by != null && by > 0 ? [{ date, value: value / by, id: null }] : [];
    });

  const hips = byMetric.get('hips')!;
  return {
    ...Object.fromEntries(METRICS.map((m) => [m.key, m.kind === 'ratio' ? [] : measured(m.key)])),
    waist_to_height: waistOver(() => heightCm),
    waist_to_hip: waistOver((date) => hips.get(date)?.value),
  };
}

/** The latest point on or before `date`. `series` is oldest first. */
export const pointOnOrBefore = (series: readonly MetricPoint[], date: string): MetricPoint | null =>
  series.findLast((p) => p.date <= date) ?? null;
