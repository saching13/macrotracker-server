import {
  type DistanceUnit,
  type ExerciseType,
  type SetType,
  type WeightUnit,
  units,
} from '@macrotracker/shared';

/** The values a set row asks for, by exercise type. */
export type SetField = 'weight' | 'reps' | 'duration' | 'distance';

export const FIELDS: Record<ExerciseType, readonly SetField[]> = {
  weight_reps: ['weight', 'reps'],
  reps_only: ['reps'],
  // The weight is the added load (a belt), or the assistance.
  bodyweight_reps: ['weight', 'reps'],
  bodyweight_assisted_reps: ['weight', 'reps'],
  duration: ['duration'],
  weight_duration: ['weight', 'duration'],
  distance_duration: ['distance', 'duration'],
  short_distance_weight: ['weight', 'distance'],
};

/** Exercises timed with the stopwatch. */
export const isTimed = (t: ExerciseType) => FIELDS[t].includes('duration');
/** Cardio: logged by distance and duration, with an optional custom metric (floors, steps). */
export const isCardio = (t: ExerciseType) => t === 'distance_duration';

export const SET_TYPE_LABEL: Record<SetType, string> = {
  warmup: 'W',
  normal: '',
  failure: 'F',
  dropset: 'D',
  rest_pause: 'RP',
};

/** Before "set", as in "Drop set". */
export const SET_TYPE_NAME: Record<SetType, string> = {
  warmup: 'Warm-up',
  normal: 'Normal',
  failure: 'Failure',
  dropset: 'Drop',
  rest_pause: 'Rest-pause',
};

/** In a menu. */
export const SET_TYPE_TITLE: Record<SetType, string> = {
  ...SET_TYPE_NAME,
  dropset: 'Drop Set',
  rest_pause: 'Rest-Pause',
};

/** A number for display: at most `digits` decimals, no trailing zeros. */
export function trimNumber(v: number, digits = 2): string {
  return String(Number(v.toFixed(digits)));
}

/** A stored kg weight in the user's unit, as typed ("82.5", "185"). */
export const weightText = (kg: number, unit: WeightUnit) => trimNumber(units.kgToDisplay(kg, unit));

/** "80 kg" / "185 lb". */
export const weightLabel = (kg: number, unit: WeightUnit) =>
  `${weightText(kg, unit)} ${units.massLabel(unit)}`;

/** A typed number (comma decimals too); null when empty or not a number. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** "1:05", "12:30", "1:02:03". */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "1:05" or "45 s" style input back to seconds ("90" is 90 s). */
export function parseClock(text: string): number | null {
  const t = text.trim();
  if (t === '') return null;
  const parts = t.split(':').map((p) => parseNumber(p));
  if (parts.some((p) => p === null) || parts.length > 3) return null;
  return (parts as number[]).reduce((acc, p) => acc * 60 + p, 0);
}

/*
 * Distances are stored in meters. Cardio shows them in the user's distance
 * unit (km or mi); short distances (carries, sled pushes) stay in meters.
 * Conversions go through units.ts.
 */
export type DistanceField = DistanceUnit | 'm';
export const distanceUnit = (t: ExerciseType, unit: DistanceUnit): DistanceField =>
  t === 'distance_duration' ? unit : 'm';
export const metersToField = (m: number, t: ExerciseType, unit: DistanceUnit) =>
  trimNumber(distanceUnit(t, unit) === 'm' ? m : units.metersToDisplayDistance(m, unit), 3);
export const fieldToMeters = (v: number, t: ExerciseType, unit: DistanceUnit) =>
  distanceUnit(t, unit) === 'm' ? v : units.displayDistanceToMeters(v, unit);

/** What a set did (or should do), compactly: "80 kg × 8", "1:30", "5 km · 25:00"; null with nothing to show. */
export function setSummary(
  v: { weight_kg: number | null; reps: number | null; duration_s: number | null; distance_m: number | null },
  type: ExerciseType,
  unit: WeightUnit,
  distance: DistanceUnit = 'km',
): string | null {
  const w = v.weight_kg !== null && v.weight_kg > 0 ? weightLabel(v.weight_kg, unit) : null;
  const parts: string[] = [];
  switch (type) {
    case 'weight_reps':
      if (w !== null && v.reps !== null) parts.push(`${w} × ${v.reps}`);
      else if (w !== null) parts.push(w);
      else if (v.reps !== null) parts.push(`${v.reps} reps`);
      break;
    case 'reps_only':
      if (v.reps !== null) parts.push(`${v.reps} reps`);
      break;
    case 'bodyweight_reps':
    case 'bodyweight_assisted_reps': {
      const sign = type === 'bodyweight_reps' ? '+' : '−';
      if (w !== null && v.reps !== null) parts.push(`${sign}${w} × ${v.reps}`);
      else if (v.reps !== null) parts.push(`${v.reps} reps`);
      break;
    }
    default:
      if (w !== null) parts.push(w);
      if (v.distance_m !== null)
        parts.push(`${metersToField(v.distance_m, type, distance)} ${distanceUnit(type, distance)}`);
      if (v.duration_s !== null) parts.push(clock(v.duration_s));
  }
  return parts.length ? parts.join(' · ') : null;
}

/** RPE 6–10 in half steps (typed values snap to the nearest); null otherwise. */
export function parseRpe(text: string): number | null {
  const v = parseNumber(text);
  if (v === null || v < 6 || v > 10) return null;
  return Math.round(v * 2) / 2;
}

/** Reps in reserve, 0–10. */
export function parseRir(text: string): number | null {
  const v = parseNumber(text);
  if (v === null || v > 10) return null;
  return Math.round(v);
}

/**
 * What a typed cell means: null when it was cleared, the parsed value, or
 * undefined when it isn't valid (a typo, out of range), so the old value stays.
 */
export function readCell<T>(text: string, parse: (t: string) => T | null): T | null | undefined {
  if (text.trim() === '') return null;
  const v = parse(text);
  return v === null ? undefined : v;
}
