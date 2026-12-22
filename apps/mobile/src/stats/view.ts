import {
  type BucketPoint,
  type ChartMetric,
  type DateRange,
  type DistanceUnit,
  type Distribution,
  type Equipment,
  type ExerciseRecords,
  type ExerciseType,
  type MuscleGroup,
  type MuscleRecovery,
  type MuscleSeries,
  type MuscleSets,
  type Overview,
  type RecordHolder,
  type RecordKind,
  type ReportPeriod,
  type StrengthLevel,
  type StrengthResult,
  type Totals,
  type WeightUnit,
  MUSCLE_GROUPS,
  RECORD_KINDS,
  addDays,
  bucketStart,
  daysBetween,
  nextBucketStart,
  units,
  weekStartOf,
  type WeekStart,
} from '@macrotracker/shared';
import { RECORD_LABEL } from '../workout/derive';
import { clock, metersToField, distanceUnit, weightLabel } from '../workout/fields';
import { searchLibrary } from '../workout/library';
import type { LibraryExercise } from '../workout/types';

/*
 * Shaping the shared statistics for the screens: labels, display units and
 * chart series. Pure, so it's tested without rendering. Every value arrives
 * in kg, seconds and meters and leaves in the user's units (units.ts).
 */

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/** "Upper back". */
export const enumLabel = (v: string) => v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** "12,345 kg" in the user's unit. */
export const volumeText = (kg: number, unit: WeightUnit) =>
  `${grouped.format(Math.round(units.kgToDisplay(kg, unit)))} ${units.massLabel(unit)}`;

/** "1 h 5 min", "45 min". */
export function durationText(seconds: number): string {
  const min = Math.round(seconds / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "1.5 hours this week". */
export function hoursThisWeek(seconds: number): string {
  const h = Math.round((seconds / 3600) * 10) / 10;
  return `${oneDecimal.format(h)} ${h === 1 ? 'hour' : 'hours'} this week`;
}

/** This week's total of the chart's metric: "1.5 hours this week", "12,345 kg this week". */
export function weekFigure(week: Totals, metric: HeaderMetric, unit: WeightUnit): string {
  if (metric === 'duration') return hoursThisWeek(week.duration_s);
  if (metric === 'volume') return `${volumeText(week.volume_kg, unit)} this week`;
  return `${grouped.format(week.reps)} ${week.reps === 1 ? 'rep' : 'reps'} this week`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** "Nov 17". */
export const dayMonth = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;

// ── Profile header ──

export const HEADER_METRICS = ['duration', 'volume', 'reps'] as const;
export type HeaderMetric = (typeof HEADER_METRICS)[number];
export const HEADER_WEEKS = 12;

/** The profile chart's range: the last HEADER_WEEKS weeks, this one included. */
export const headerRange = (today: string, weekStart: WeekStart, weeks = HEADER_WEEKS): DateRange => ({
  from: addDays(weekStartOf(today, weekStart), -7 * (weeks - 1)),
  to: today,
});

export interface Bar {
  key: string;
  /** The axis label (the bucket's first day). */
  label: string;
  /** In display units (hours, the user's mass unit, reps). */
  value: number;
  /** The value as read out ("1 h 5 min", "12,345 kg"). */
  text: string;
}

/** A trend series as bars in the user's units. */
export function trendBars(points: readonly BucketPoint[], metric: HeaderMetric, unit: WeightUnit): Bar[] {
  return points.map((p) => ({
    key: p.start,
    label: dayMonth(p.start),
    value:
      metric === 'duration'
        ? p.value / 3600
        : metric === 'volume'
          ? units.kgToDisplay(p.value, unit)
          : p.value,
    text:
      metric === 'duration'
        ? durationText(p.value)
        : metric === 'volume'
          ? volumeText(p.value, unit)
          : `${grouped.format(p.value)} reps`,
  }));
}

/** The 7-day strip: a letter per day, trained or not, today marked. */
export function weekStrip(o: Overview): { date: string; letter: string; trained: boolean; today: boolean }[] {
  return o.last_7_days.days.map((d) => ({
    date: d.date,
    letter: WEEKDAY_LETTERS[(new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7]!,
    trained: d.workouts > 0,
    today: d.is_today,
  }));
}

// ── Body graph ──

export const BODY_MODES = ['volume', 'frequency', 'recovery'] as const;
export type BodyMode = (typeof BODY_MODES)[number];

/** How a muscle is drawn: `intensity` 0–1 of the mode's color; recovery picks a tone. */
export interface Shade {
  muscle: MuscleGroup;
  intensity: number;
  tone: 'load' | 'fatigued' | 'recovering' | 'fresh';
  /** "6 sets", "2 days", "Recovering, 64%". */
  text: string;
}

const setsText = (n: number) => `${oneDecimal.format(n)} ${n === 1 ? 'set' : 'sets'}`;

/** Volume: effective sets per muscle over a range, against the range's most-trained one. */
export function rangeVolumeShades(muscles: readonly MuscleSets[]): Shade[] {
  const max = Math.max(0, ...muscles.map((m) => m.sets));
  return muscles
    .filter((m) => m.sets > 0)
    .map((m) => ({ muscle: m.muscle, intensity: m.sets / max, tone: 'load', text: setsText(m.sets) }));
}

/** Volume of the overview's last 7 days. */
export const volumeShades = (o: Overview): Shade[] => rangeVolumeShades(o.last_7_days.muscles);

/** Frequency: days of the period each muscle was trained (`days` per muscle), out of the period's days. */
export function frequencyShades(days: ReadonlyMap<MuscleGroup, number>, periodDays: number): Shade[] {
  return [...days]
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || MUSCLE_GROUPS.indexOf(a[0]) - MUSCLE_GROUPS.indexOf(b[0]))
    .map(([muscle, n]) => ({
      muscle,
      intensity: Math.min(1, n / Math.max(1, Math.min(periodDays, 4))),
      tone: 'load',
      text: `${n} ${n === 1 ? 'day' : 'days'}`,
    }));
}

/** Whether a range is longer than a week, so its Frequency is an average. */
export const overAWeek = (range: DateRange) => daysBetween(range.from, range.to) >= 7;

/**
 * Frequency over a range: days trained for a week or less, and past that the
 * average number of days a week, so the shades of every range compare.
 */
export function rangeFrequencyShades(days: ReadonlyMap<MuscleGroup, number>, range: DateRange): Shade[] {
  if (!overAWeek(range)) return frequencyShades(days, 7);
  const weeks = (daysBetween(range.from, range.to) + 1) / 7;
  const average = new Map([...days].map(([muscle, n]) => [muscle, n / weeks]));
  return frequencyShades(average, 7).map((s) => {
    const n = oneDecimal.format(average.get(s.muscle)!);
    return { ...s, text: `${n === '0' ? 'Under 0.1' : n} ${n === '1' ? 'day' : 'days'} a week` };
  });
}

export const FATIGUED_BELOW = 50;
export const RECOVERING_BELOW = 85;

/** Recovery: muscles with load left, from fatigued (red) to fresh (green); untouched ones aren't shaded. */
export function recoveryShades(rs: readonly MuscleRecovery[]): Shade[] {
  return rs
    .filter((r) => r.recent_sets > 0)
    .sort((a, b) => a.score - b.score || MUSCLE_GROUPS.indexOf(a.muscle) - MUSCLE_GROUPS.indexOf(b.muscle))
    .map((r) => {
      const tone =
        r.score < FATIGUED_BELOW ? 'fatigued' : r.score < RECOVERING_BELOW ? 'recovering' : 'fresh';
      return {
        muscle: r.muscle,
        intensity: 1 - r.score / 100,
        tone,
        text: `${tone === 'fatigued' ? 'Fatigued' : tone === 'recovering' ? 'Recovering' : 'Fresh'}, ${r.score}%`,
      };
    });
}

export interface MuscleRow {
  muscle: MuscleGroup;
  label: string;
  text: string;
}

/** Groups that aren't one muscle: listed only when there's something to say. */
const NOT_A_MUSCLE: ReadonlySet<MuscleGroup> = new Set(['cardio', 'full_body', 'other']);

/** Every muscle with its value: the shaded ones as they come, then the rest with `none`. */
export function muscleRows(shades: readonly Shade[], none: string): MuscleRow[] {
  const shaded = new Set(shades.map((s) => s.muscle));
  const rest = MUSCLE_GROUPS.filter((m) => !shaded.has(m) && !NOT_A_MUSCLE.has(m));
  return [
    ...shades.map(({ muscle, text }) => ({ muscle, label: enumLabel(muscle), text })),
    ...rest.map((muscle) => ({ muscle, label: enumLabel(muscle), text: none })),
  ];
}

// ── Exercise detail ──

export const CHART_OF: Record<RecordKind, ChartMetric> = {
  heaviest: 'heaviest',
  e1rm: 'e1rm',
  best_set_volume: 'best_set_volume',
  session_volume: 'session_volume',
  most_reps: 'most_reps',
  best_time: 'best_time',
  longest_distance: 'longest_distance',
};

/** A record kind's value for display. */
export function recordValueText(
  kind: RecordKind,
  value: number,
  type: ExerciseType,
  unit: WeightUnit,
  distance: DistanceUnit,
): string {
  switch (kind) {
    case 'heaviest':
    case 'e1rm':
      return weightLabel(value, unit);
    case 'best_set_volume':
    case 'session_volume':
      return volumeText(value, unit);
    case 'most_reps':
      return `${value} reps`;
    case 'best_time':
      return clock(value);
    case 'longest_distance':
      return `${metersToField(value, type, distance)} ${distanceUnit(type, distance)}`;
  }
}

export interface RecordCard {
  kind: RecordKind;
  label: string;
  value: string;
  /** The set that holds it ("80 kg × 8"), when it isn't the value itself. */
  detail: string | null;
  workoutId: string;
  date: string;
}

/** The exercise's all-time records, in RECORD_KINDS order. */
export function recordCards(
  r: ExerciseRecords,
  type: ExerciseType,
  unit: WeightUnit,
  distance: DistanceUnit,
): RecordCard[] {
  return RECORD_KINDS.flatMap((kind) => {
    const h: RecordHolder | undefined = r.records[kind];
    if (!h) return [];
    // The set behind a derived value: "80 kg × 8" for an e1RM, a set volume or most reps.
    const derived = kind === 'e1rm' || kind === 'best_set_volume' || kind === 'most_reps';
    const detail =
      derived && h.weight_kg !== null && h.weight_kg > 0 && h.reps !== null
        ? `${weightLabel(h.weight_kg, unit)} × ${h.reps}`
        : kind === 'heaviest' && h.reps !== null
          ? `× ${h.reps}`
          : null;
    return [
      {
        kind,
        label: RECORD_LABEL[kind],
        value: recordValueText(kind, h.value, type, unit, distance),
        detail,
        workoutId: h.workout_id,
        date: h.local_date,
      },
    ];
  });
}

/** Set records: the heaviest weight for each rep count. */
export function setRecordRows(r: ExerciseRecords, unit: WeightUnit) {
  return r.set_records.map((s) => ({
    reps: s.reps,
    weight: weightLabel(s.weight_kg, unit),
    workoutId: s.workout_id,
    date: s.local_date,
  }));
}

export const LEVEL_LABEL: Record<StrengthLevel, string> = {
  beginner: 'Beginner',
  novice: 'Novice',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
  elite: 'Elite',
};

export type StrengthView =
  | { state: 'unavailable'; reason: string }
  | {
      state: 'ready';
      level: string;
      best: string;
      ratio: string;
      next: string | null;
      thresholds: { level: string; weight: string; reached: boolean }[];
    };

/** Strength level, or why it can't be shown; null for exercises without a standard. */
export function strengthView(s: StrengthResult, unit: WeightUnit): StrengthView | null {
  if (!s.lift) return null;
  if (!s.best) return { state: 'unavailable', reason: 'Log a set of 1 to 12 reps to see your level.' };
  if (!s.sex) {
    return {
      state: 'unavailable',
      reason:
        'Needs your sex and birth date from your MacroTracker profile, which this phone doesn’t have yet.',
    };
  }
  if (!s.body_weight_kg) {
    return {
      state: 'unavailable',
      reason: 'Needs a body weight from MacroTracker, which this phone doesn’t have yet.',
    };
  }
  const best = s.best.e1rm_kg;
  return {
    state: 'ready',
    level: s.level ? LEVEL_LABEL[s.level] : 'Below beginner',
    best: weightLabel(best, unit),
    ratio: `${(s.ratio ?? 0).toFixed(2)} × body weight`,
    next: s.next ? `${LEVEL_LABEL[s.next.level]} at ${weightLabel(s.next.kg, unit)}` : null,
    thresholds: s.thresholds.map((t) => ({
      level: LEVEL_LABEL[t.level],
      weight: weightLabel(t.kg, unit),
      reached: best >= t.kg,
    })),
  };
}

// ── Advanced ──

export const RANGES = ['30d', '3m', '1y', 'all'] as const;
export type RangeKey = (typeof RANGES)[number];
export const RANGE_LABEL: Record<RangeKey, string> = {
  '30d': '30 Days',
  '3m': '3 Months',
  '1y': 'Year',
  all: 'All',
};

/** The days a range preset covers, ending today; `all` starts at the first workout (or today). */
export function rangeOf(key: RangeKey, today: string, firstDate: string | null): DateRange {
  const back = key === '30d' ? 29 : key === '3m' ? 90 : key === '1y' ? 364 : null;
  if (back !== null) return { from: addDays(today, -back), to: today };
  return { from: firstDate && firstDate < today ? firstDate : today, to: today };
}

/** The Muscles screen's ranges. */
export const MUSCLE_RANGES = ['7d', ...RANGES] as const;
export type MuscleRangeKey = (typeof MUSCLE_RANGES)[number];
export const MUSCLE_RANGE_LABEL: Record<MuscleRangeKey, string> = {
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
  '3m': 'Last 3 Months',
  '1y': 'Last Year',
  all: 'All Time',
};
/** Where nothing was found: "No sets in the last 7 days." */
export const MUSCLE_RANGE_PHRASE: Record<MuscleRangeKey, string> = {
  '7d': 'in the last 7 days',
  '30d': 'in the last 30 days',
  '3m': 'in the last 3 months',
  '1y': 'in the last year',
  all: 'yet',
};

export const muscleRangeOf = (key: MuscleRangeKey, today: string, firstDate: string | null): DateRange =>
  key === '7d' ? { from: addDays(today, -6), to: today } : rangeOf(key, today, firstDate);

/** The bucket a preset's series uses. */
export const bucketOf = (key: RangeKey) =>
  (key === '30d' || key === '3m' ? 'week' : 'month') as 'week' | 'month';

export interface MuscleBar {
  muscle: MuscleGroup;
  label: string;
  value: number;
  text: string;
}

/** Effective sets per muscle over the series, most first. */
export function setCountRows(series: readonly MuscleSeries[]): MuscleBar[] {
  return series
    .map((s) => {
      const total = s.points.reduce((n, p) => n + p.value, 0);
      return { muscle: s.muscle, label: enumLabel(s.muscle), value: total, text: setsText(total) };
    })
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value || MUSCLE_GROUPS.indexOf(a.muscle) - MUSCLE_GROUPS.indexOf(b.muscle));
}

export interface DistributionRow {
  muscle: MuscleGroup;
  label: string;
  /** Share of effective sets (0–1). */
  current: number;
  previous: number;
  sets: number;
}

/** Each muscle's share of sets now and in the previous period, by this period's sets. */
export function distributionRows(current: Distribution, previous: Distribution): DistributionRow[] {
  const prev = new Map(previous.muscles.map((m) => [m.muscle, m.share.sets]));
  const rows: DistributionRow[] = current.muscles.map((m) => ({
    muscle: m.muscle,
    label: enumLabel(m.muscle),
    current: m.share.sets,
    previous: prev.get(m.muscle) ?? 0,
    sets: m.sets,
  }));
  for (const m of previous.muscles) {
    if (!rows.some((r) => r.muscle === m.muscle)) {
      rows.push({
        muscle: m.muscle,
        label: enumLabel(m.muscle),
        current: 0,
        previous: m.share.sets,
        sets: 0,
      });
    }
  }
  return rows;
}

/** The distribution as body shades (the weekly heat map's look, for any range). */
export function distributionShades(d: Distribution): Shade[] {
  const max = Math.max(0, ...d.muscles.map((m) => m.share.sets));
  return d.muscles
    .filter((m) => m.sets > 0)
    .map((m) => ({
      muscle: m.muscle,
      intensity: max > 0 ? m.share.sets / max : 0,
      tone: 'load',
      text: `${Math.round(m.share.sets * 100)}%`,
    }));
}

export const percentText = (share: number) => `${Math.round(share * 100)}%`;

// ── Reports ──

/** "November 2026" or "2026". */
export function periodLabel(period: ReportPeriod, from: string): string {
  return period === 'month'
    ? `${MONTHS_LONG[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)}`
    : from.slice(0, 4);
}

/** The report a period opens on: last month, or last year. */
export function defaultReportDate(period: ReportPeriod, today: string): string {
  const current = bucketStart(today, period, 'mon');
  return bucketStart(addDays(current, -1), period, 'mon');
}

/**
 * The date a report link opens on: none given, the default (undefined);
 * anything that isn't a real calendar date, or one past the current month or
 * year, the current one.
 */
export function reportDateParam(
  period: ReportPeriod,
  raw: string | undefined,
  today: string,
): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  const current = bucketStart(today, period, 'mon');
  if (!isCalendarDate(raw)) return current;
  return bucketStart(raw, period, 'mon') > current ? current : raw;
}

/** `YYYY-MM-DD` naming a day that exists (no 2026-02-30). */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/**
 * The day a report opened on or stepped to stands on. A year stands on its
 * last day so far, so switching it to Month shows a month that can have
 * workouts.
 */
export function reportDay(period: ReportPeriod, date: string, today: string): string {
  if (period === 'month') return date;
  const end = `${date.slice(0, 4)}-12-31`;
  return end > today ? today : end;
}

/**
 * The month or year before (-1) or after (+1) the one holding `date`, or
 * null past the bounds: nothing after the current one, nothing before the
 * one holding the first workout.
 */
export function stepReport(
  period: ReportPeriod,
  date: string,
  delta: -1 | 1,
  today: string,
  firstDate: string | null,
): string | null {
  const start = bucketStart(date, period, 'mon');
  const next = delta === 1 ? nextBucketStart(start, period) : bucketStart(addDays(start, -1), period, 'mon');
  if (next > bucketStart(today, period, 'mon')) return null;
  if (delta === 1) return next;
  // The default (last month or year) is always reachable, even before the first workout.
  const first = bucketStart(firstDate ?? today, period, 'mon');
  const last = defaultReportDate(period, today);
  return next < (first < last ? first : last) ? null : next;
}

// ── Library ──

export interface LibraryFilter {
  query: string;
  muscle: MuscleGroup | null;
  equipment: Equipment | null;
  type: ExerciseType | null;
}

export const NO_FILTER: LibraryFilter = { query: '', muscle: null, equipment: null, type: null };

/** The library entries matching a search and the filters (the muscle is the primary one), by title. */
export function filterLibrary(
  library: ReadonlyMap<string, LibraryExercise>,
  f: LibraryFilter,
): LibraryExercise[] {
  return searchLibrary(library, f.query).filter(
    (e) =>
      (f.muscle === null || e.primary_muscle === f.muscle) &&
      (f.equipment === null || e.equipment === f.equipment) &&
      (f.type === null || e.type === f.type),
  );
}
