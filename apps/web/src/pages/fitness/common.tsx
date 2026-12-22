import {
  DEFAULT_FITNESS_SETTINGS,
  type ExerciseType,
  type RecordKind,
  type WeekStart,
} from '@macrotracker/shared/fitness';
import { distanceLabel, kgToDisplay, massLabel, metersToDisplayDistance } from '@macrotracker/shared/units';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Schemas, unwrap } from '../../api/client';
import { parseNumber } from '../macro/shared';

/*
 * What the fitness pages share: the account's fitness settings (units and
 * modules), whether the server has fitness at all, and how values read.
 * Storage is metric; everything shown goes through units.ts in the user's
 * units.
 */

export type FitSettings = Schemas['FitSettings'];
export type FitExercise = Schemas['FitExercise'];

export const settingsKey = ['fitness', 'settings'] as const;

/** The fitness settings; a 404 means the server runs without fitness (FITNESS_ENABLED=false). */
export function useFitnessSettings() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: () => unwrap(api.GET('/fitness/v1/settings')),
    staleTime: 5 * 60_000,
  });
}

/** True or false once known; undefined while the first request is in flight. */
export function useFitnessEnabled(): boolean | undefined {
  const s = useFitnessSettings();
  if (s.isSuccess) return true;
  if (s.isError) return !(s.error instanceof ApiError && s.error.status === 404);
  return undefined;
}

/** Settings with defaults while loading, so pages can render units at once. */
export function useUnits(): FitSettings {
  const s = useFitnessSettings();
  return s.data ?? (DEFAULT_FITNESS_SETTINGS as unknown as FitSettings);
}

/** The active schedule's first day of the week (Monday without one), as the stats use it. */
export function useWeekStart(): WeekStart {
  const s = useQuery({
    queryKey: ['fitness', 'schedule'],
    queryFn: () => unwrap(api.GET('/fitness/v1/schedule')),
  });
  return s.data?.schedule?.week_start ?? 'mon';
}

/** Whether a module is on (unknown and missing ones are on). */
export const moduleOn = (s: FitSettings, m: string) => s.modules[m] !== false;

/**
 * Library exercises by id (a workout row carries only the id and a title
 * snapshot). `settled` is true once an id's lookup answered either way: a
 * deleted or unreadable exercise fails, and callers must not wait on it.
 */
export function useExerciseLookup(ids: string[]): {
  exercises: Map<string, FitExercise>;
  settled: (id: string) => boolean;
  failed: string[];
} {
  const unique = [...new Set(ids)];
  const results = useQueries({
    queries: unique.map((id) => ({
      queryKey: ['fitness', 'exercise', id],
      queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}', { params: { path: { id } } })),
      staleTime: 5 * 60_000,
      // A failed lookup stays failed for this page: refetching it whenever another component
      // mounts would put it back to pending, and a page waiting on it would never settle.
      retryOnMount: false,
    })),
  });
  const exercises = new Map<string, FitExercise>();
  const done = new Set<string>();
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.data) exercises.set(r.data.id, r.data);
    if (!r.isPending) done.add(unique[i]!);
    if (r.isError) failed.push(unique[i]!);
  });
  return { exercises, settled: (id) => done.has(id), failed };
}

/** Library exercises by id; ids whose lookup failed are just missing. */
export function useExerciseMap(ids: string[]): Map<string, FitExercise> {
  return useExerciseLookup(ids).exercises;
}

/** Joins exercise `i` and the next one in a superset, or takes it out of its superset (as on the phone). */
export function toggleSupersetAt<T extends { superset_group: number | null }>(list: T[], i: number): T[] {
  const cur = list[i];
  const next = list[i + 1];
  if (!cur) return list;
  if (cur.superset_group !== null)
    return dropLoneSupersets(list.map((x) => (x === cur ? { ...x, superset_group: null } : x)));
  if (!next) return list;
  const group = next.superset_group ?? Math.max(-1, ...list.map((x) => x.superset_group ?? -1)) + 1;
  return list.map((x) => (x === cur || x === next ? { ...x, superset_group: group } : x));
}

/** Moves item `i` one place up (-1) or down (+1). */
export function moveItem<T>(list: T[], i: number, by: -1 | 1): T[] {
  const xs = [...list];
  if (i + by < 0 || i + by >= xs.length) return list;
  [xs[i], xs[i + by]] = [xs[i + by]!, xs[i]!];
  return xs;
}

/** Superset numbers by group, from 1 in the order they appear. */
export function supersetNumbers(list: readonly { superset_group: number | null }[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const { superset_group: g } of list) if (g !== null && !out.has(g)) out.set(g, out.size + 1);
  return out;
}

/**
 * Superset groups left with one member (after an unlink or a removal) are no
 * superset: clear them.
 */
export function dropLoneSupersets<T extends { superset_group: number | null }>(xs: T[]): T[] {
  const counts = new Map<number, number>();
  for (const x of xs)
    if (x.superset_group != null) counts.set(x.superset_group, (counts.get(x.superset_group) ?? 0) + 1);
  return xs.map((x) =>
    x.superset_group != null && counts.get(x.superset_group) === 1 ? { ...x, superset_group: null } : x,
  );
}

/** Everything fitness: invalidate after a write. */
export function useInvalidateFitness() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['fitness'] });
}

// ── Values ──

const trimNum = (x: number, digits = 2) => {
  const f = 10 ** digits;
  return String(Math.round(x * f) / f);
};

/** "80 kg", "176.37 lb". */
export const fmtWeight = (kg: number, unit: string) => `${trimNum(kgToDisplay(kg, unit))} ${massLabel(unit)}`;

/** A weight for an input field, in the user's unit. */
export const weightInput = (kg: number | null | undefined, unit: string) =>
  kg == null ? '' : trimNum(kgToDisplay(kg, unit));

const thousands = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
/** "12,340 kg". */
export const fmtVolume = (kg: number, unit: string) =>
  `${thousands.format(kgToDisplay(kg, unit))} ${massLabel(unit)}`;

export const fmtCount = (n: number) => thousands.format(n);

/** "1h 5m", "45m", "30 s". */
export function fmtDuration(s: number | null | undefined): string {
  if (s == null) return '–';
  if (s === 0) return '0m';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

/** A decimal typed by hand ("1,5" too; "1,250" is a thousand); null when empty or not a number. */
export const parseDecimal = (s: string): number | null => {
  const n = parseNumber(s);
  return Number.isFinite(n) ? n : null;
};

/** Miles or kilometers typed by hand: "5,125" is a little over five, never thousands. */
export const parseDistance = (s: string): number | null =>
  parseDecimal(/^\s*\d+,\d+\s*$/.test(s) ? s.replace(',', '.') : s);

/**
 * What an editor starts from: read again when it opens (`refetchOnMount: 'always'`), as saving
 * replaces all of it and another device may have changed it. A read that fails leaves what's known.
 */
export const readNow = <T,>(q: { data: T | undefined; isFetchedAfterMount: boolean }): T | undefined =>
  q.isFetchedAfterMount ? q.data : undefined;

/** What was typed as a plain number of seconds, shown as the time it was read as. */
export function clockText(text: string): string {
  const s = parseClock(text);
  return s !== null && s >= 0 && Number.isInteger(s) ? fmtClock(s) : text;
}

/** A whole number typed by hand; null when empty or not one. */
export const parseWhole = (s: string): number | null => {
  const n = parseDecimal(s);
  return n != null && Number.isInteger(n) ? n : null;
};

/** "90", "1:30" or "1:02:03" → seconds; null when empty or not a time. */
export function parseClock(s: string): number | null {
  const t = s.trim();
  if (!/^\d+(:\d{1,2}){1,2}$/.test(t)) return parseDecimal(t);
  return t.split(':').reduce((a, p) => a * 60 + Number(p), 0);
}

/** Whether something was typed that can't be read as a value: it must not be saved as empty. */
export const unreadable = (text: string | null, parse: (text: string) => number | null) => {
  if (text === null || text.trim() === '') return false;
  const n = parse(text);
  return n === null || n < 0;
};

/**
 * A stored (metric) value behind a text input in the user's units. The text
 * is null until the user edits it: the input shows the stored value
 * converted, and saving sends the stored value back untouched, so values
 * shown rounded (80 kg as 176.37 lb) never drift by being re-saved. Only an
 * edited input is converted back.
 */
export interface StoredInput {
  stored: number | null;
  text: string | null;
}
export const storedInput = (stored: number | null | undefined): StoredInput => ({
  stored: stored ?? null,
  text: null,
});
/** What the input shows. */
export const inputText = (v: StoredInput, show: (stored: number) => string): string =>
  v.text ?? (v.stored == null ? '' : show(v.stored));
/** What to save: the stored value, or the edited text parsed and converted. */
export const inputValue = (v: StoredInput, parse: (text: string) => number | null): number | null =>
  v.text == null ? v.stored : parse(v.text);

/** "1:30" for set durations. */
export function fmtClock(s: number): string {
  const t = Math.round(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const fmtDistance = (m: number, unit: string) =>
  `${trimNum(metersToDisplayDistance(m, unit))} ${distanceLabel(unit)}`;

/** Which values a set of this exercise type takes. */
export function setFields(type: ExerciseType): {
  weight: boolean;
  reps: boolean;
  duration: boolean;
  distance: boolean;
} {
  switch (type) {
    case 'weight_reps':
    case 'bodyweight_reps':
    case 'bodyweight_assisted_reps':
      return { weight: true, reps: true, duration: false, distance: false };
    case 'reps_only':
      return { weight: false, reps: true, duration: false, distance: false };
    case 'duration':
      return { weight: false, reps: false, duration: true, distance: false };
    case 'weight_duration':
      return { weight: true, reps: false, duration: true, distance: false };
    case 'distance_duration':
      return { weight: false, reps: false, duration: true, distance: true };
    case 'short_distance_weight':
      return { weight: true, reps: false, duration: false, distance: true };
  }
}

/** "80 kg × 8", "+10 kg × 12", "1:30", "2.5 km · 15:00". */
export function setText(
  s: {
    weight_kg: number | null;
    reps: number | null;
    duration_s: number | null;
    distance_m: number | null;
  },
  units: FitSettings,
): string {
  const parts: string[] = [];
  if (s.weight_kg != null && s.reps != null)
    parts.push(`${fmtWeight(s.weight_kg, units.unit_weight)} × ${s.reps}`);
  else if (s.reps != null) parts.push(`${s.reps} reps`);
  else if (s.weight_kg != null) parts.push(fmtWeight(s.weight_kg, units.unit_weight));
  if (s.distance_m != null) parts.push(fmtDistance(s.distance_m, units.unit_distance));
  if (s.duration_s != null) parts.push(fmtClock(s.duration_s));
  return parts.join(' · ') || '–';
}

export const SET_TYPE_LABELS: Record<string, string> = {
  normal: 'Normal',
  warmup: 'Warm-up',
  dropset: 'Drop Set',
  failure: 'Failure',
  rest_pause: 'Rest-Pause',
};
/** The set's tag in a list: its number for working sets, a letter otherwise. */
export const SET_TYPE_TAGS: Record<string, string> = {
  warmup: 'W',
  dropset: 'D',
  failure: 'F',
  rest_pause: 'RP',
};

/** How a workout's sets are called: working sets by number, the others by their type ("Warm-up 1", tagged W). */
export function setNames(sets: readonly { type: string }[]): { tag: string; name: string }[] {
  const seen: Record<string, number> = {};
  return sets.map(({ type }) => {
    const n = (seen[type] = (seen[type] ?? 0) + 1);
    return type === 'normal'
      ? { tag: String(n), name: `Set ${n}` }
      : { tag: SET_TYPE_TAGS[type] ?? '?', name: `${SET_TYPE_LABELS[type] ?? 'Set'} ${n}` };
  });
}

/** "Upper back", "Full body". */
export const label = (enumValue: string) => {
  const s = enumValue.replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const RECORD_LABELS: Record<RecordKind | 'total_reps', string> = {
  heaviest: 'Heaviest weight',
  e1rm: 'Best 1RM (estimated)',
  best_set_volume: 'Best set volume',
  session_volume: 'Best session volume',
  most_reps: 'Most reps',
  total_reps: 'Total reps',
  best_time: 'Best time',
  longest_distance: 'Longest distance',
};

/** A record's value in the user's units. */
export function recordValue(kind: string, value: number, units: FitSettings): string {
  switch (kind) {
    case 'heaviest':
    case 'e1rm':
      return fmtWeight(value, units.unit_weight);
    case 'best_set_volume':
    case 'session_volume':
      return fmtVolume(value, units.unit_weight);
    case 'most_reps':
    case 'total_reps':
      return `${value} reps`;
    case 'best_time':
      return fmtClock(value);
    case 'longest_distance':
      return fmtDistance(value, units.unit_distance);
    default:
      return String(value);
  }
}

// ── Dates ──

const dateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const dateYearFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const utc = (d: string) => new Date(`${d}T00:00:00Z`);

/** "Mon, Jan 5". */
export const fmtDate = (d: string) => dateFormat.format(utc(d));
/** "Jan 5, 2026". */
export const fmtDateYear = (d: string) => dateYearFormat.format(utc(d));
/** "January 2026". */
export const fmtMonth = (d: string) => monthFormat.format(utc(d));
/** "Jan". */
export const fmtShortMonth = (d: string) => shortMonth.format(utc(d));

/** "18:05" in the browser's zone. */
export const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** The browser's IANA zone, for imports. */
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
