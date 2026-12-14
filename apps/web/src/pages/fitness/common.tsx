import {
  DEFAULT_FITNESS_SETTINGS,
  type ExerciseType,
  type RecordKind,
  type WeekStart,
} from '@macrotracker/shared/fitness';
import { distanceLabel, kgToDisplay, massLabel, metersToDisplayDistance } from '@macrotracker/shared/units';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { api, ApiError, type Schemas, unwrap } from '../../api/client';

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

/** Library exercises by id (a workout row carries only the id and a title snapshot). */
export function useExerciseMap(ids: string[]): Map<string, FitExercise> {
  const unique = [...new Set(ids)];
  const results = useQueries({
    queries: unique.map((id) => ({
      queryKey: ['fitness', 'exercise', id],
      queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}', { params: { path: { id } } })),
      staleTime: 5 * 60_000,
    })),
  });
  const map = new Map<string, FitExercise>();
  results.forEach((r) => {
    if (r.data) map.set(r.data.id, r.data);
  });
  return map;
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
  dropset: 'Drop set',
  failure: 'Failure',
  rest_pause: 'Rest-pause',
};
/** The set's tag in a list: its number for working sets, a letter otherwise. */
export const SET_TYPE_TAGS: Record<string, string> = {
  warmup: 'W',
  dropset: 'D',
  failure: 'F',
  rest_pause: 'RP',
};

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

// ── Navigation ──

const SECTIONS = [
  { to: '/fitness', label: 'Home' },
  { to: '/fitness/workouts', label: 'Workouts' },
  { to: '/fitness/routines', label: 'Routines' },
  { to: '/fitness/exercises', label: 'Exercises' },
  { to: '/fitness/progress', label: 'Progress' },
  { to: '/fitness/measures', label: 'Measures', module: 'body' },
  { to: '/fitness/settings', label: 'Settings' },
] as const;

/** The fitness sections, under the large title: content, not chrome, so it's a solid control. */
export function FitnessNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const units = useUnits();
  const current = (to: string) => (to === '/fitness' ? path === '/fitness' : path.startsWith(to));
  return (
    <nav className="subnav" aria-label="Fitness">
      {SECTIONS.filter((s) => !('module' in s) || moduleOn(units, s.module)).map((s) => (
        <Link
          key={s.to}
          to={s.to}
          // The router marks a link to a parent path current too; Home is current only on itself.
          activeOptions={{ exact: s.to === '/fitness' }}
          aria-current={current(s.to) ? 'page' : undefined}
        >
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
