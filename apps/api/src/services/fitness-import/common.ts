// The import pipeline's common half: the rows every parser produces, ids,
// CSV reading and writing, times and zones, cleaning values, and matching
// exercises to the library. Pure: no database, no clock, no network.
import {
  CIRCUMFERENCES,
  EQUIPMENT,
  RIR_MAX,
  type Equipment,
  type ExerciseType,
  type FitExercise,
  type ImportCounts,
  type ImportExercise,
  type ImportSource,
  type MuscleGroup,
  type SetType,
} from '@macrotracker/shared';
import { METERS_PER_KM, METERS_PER_MILE } from '@macrotracker/shared/units';
import { uuidv5 } from '../engine.js';

// ── Common rows ──

/** An exercise as the source names it. Workouts and routines refer to it by `key`. */
export interface SrcExercise {
  key: string;
  title: string;
  type: ExerciseType | null;
  equipment: Equipment | null;
  primary_muscle: MuscleGroup | null;
  secondary_muscles: MuscleGroup[];
  /** Library ids it may already have: the custom exercise an earlier import made, or our export's exercise_id. */
  ids: string[];
  /** The id a new custom exercise gets. */
  custom_id: string;
}

export interface SrcSet {
  id: string;
  type: SetType;
  weight_kg: number | null;
  reps: number | null;
  distance_m: number | null;
  duration_s: number | null;
  rpe: number | null;
  rir: number | null;
  custom_metric: number | null;
}

export interface SrcWorkout {
  id: string;
  title: string;
  notes: string | null;
  started_at: string;
  ended_at: string | null;
  local_date: string;
  routine_id: string | null;
  exercises: {
    id: string;
    exercise: string;
    title: string;
    notes: string | null;
    superset_group: number | null;
    sets: SrcSet[];
  }[];
}

export interface SrcFolder {
  id: string;
  title: string;
  position: number;
}

export interface SrcRoutine {
  id: string;
  folder_id: string | null;
  title: string;
  notes: string | null;
  position: number;
  exercises: {
    id: string;
    exercise: string;
    notes: string | null;
    superset_group: number | null;
    rest_seconds: number | null;
    sets: {
      id: string;
      type: SetType;
      reps_min: number | null;
      reps_max: number | null;
      weight_kg: number | null;
      duration_s: number | null;
      distance_m: number | null;
    }[];
  }[];
}

export type Circumferences = Partial<Record<(typeof CIRCUMFERENCES)[number], number | null>>;

export interface SrcBody extends Circumferences {
  date: string;
  /** For the macro weights table, not fit_body_measurements. */
  weight_kg: number | null;
  bf_percent: number | null;
  lean_mass_kg: number | null;
}

/** What a parser read: everything a commit writes, ids included. */
export interface ImportData {
  source: ImportSource;
  exercises: SrcExercise[];
  folders: SrcFolder[];
  routines: SrcRoutine[];
  workouts: SrcWorkout[];
  body: SrcBody[];
  /** Rows that couldn't be read, with why (at most MAX_WARNINGS). */
  warnings: string[];
}

export const MAX_WARNINGS = 50;

export function warn(data: Pick<ImportData, 'warnings'>, message: string): void {
  if (data.warnings.length < MAX_WARNINGS) data.warnings.push(message);
}

/** The circumferences a body row has (in the order the table has them). */
export const hasBodyValue = (b: SrcBody) =>
  b.bf_percent != null || b.lean_mass_kg != null || CIRCUMFERENCES.some((c) => b[c] != null);

// ── Ids ──

/** Our namespace for import ids (a random UUID, fixed forever: changing it would duplicate every re-import). */
const IMPORT_NAMESPACE = '0b6f9c62-5a43-4f4e-9d37-3c1b8f7f2a10';

/** A stable id from the source and its own ids: the same history always gets the same ids. */
export const importId = (...parts: (string | number)[]) => uuidv5(parts.join('\u001f'), IMPORT_NAMESPACE);

/** A row id from a file (our own export's columns), if it's one a row can have. */
export const rowIdOr = (given: string | undefined, derived: string) =>
  given && /^[A-Za-z0-9_.:-]{1,128}$/.test(given) ? given : derived;

// ── CSV ──

/** RFC 4180 records: quoted fields may hold the delimiter, quotes ("") and newlines. */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') out.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') out.push(row);
  }
  return out;
}

/** `;` when the header has more of them than commas (Strong's older exports), else `,`. */
function detectDelimiter(text: string): string {
  const header = text.slice(0, text.search(/\r?\n|$/));
  const count = (ch: string) => header.split(ch).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

/**
 * Rows as objects keyed by the header's names (lower case, trimmed).
 * `unescapeFormulas` undoes `formatCsv`'s formula guard (for our own export).
 */
export function csvRecords(
  text: string,
  opts: { unescapeFormulas?: boolean } = {},
): { header: string[]; rows: Record<string, string>[] } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { header: [], rows: [] };
  const header = head.map((h) => h.trim().toLowerCase());
  const clean = opts.unescapeFormulas ? (v: string) => unguardFormula(v.trim()) : (v: string) => v.trim();
  return {
    header,
    rows: body.map((r) => Object.fromEntries(header.map((h, i) => [h, clean(r[i] ?? '')]))),
  };
}

/**
 * Text a spreadsheet would run as a formula (`=`, `+`, `-`, `@`, or a tab or
 * carriage return first) gets a `'` in front, which spreadsheets show as
 * text (OWASP's CSV injection advice). Text that already starts with `'`s
 * before one of those gets one more, so `unguardFormula` (one `'` off) gives
 * back exactly what was written. Numbers are written as they are.
 */
const FORMULA = /^'*[=+\-@\t\r]/;
const guardFormula = (s: string) => (FORMULA.test(s) ? `'${s}` : s);
export const unguardFormula = (s: string) => (s.startsWith("'") && FORMULA.test(s) ? s.slice(1) : s);

const csvField = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : guardFormula(String(v));
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function formatCsv(columns: readonly string[], rows: Record<string, unknown>[]): string {
  const lines = [columns.join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvField(r[c])).join(','));
  return lines.join('\r\n') + '\r\n';
}

// ── Values ──

/** A finite number, or null for blanks and junk. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** A measurement: non-negative, rounded off float noise, else null. */
export function qty(v: unknown, max = 1e7): number | null {
  const n = num(v);
  if (n === null || n < 0 || n > max) return null;
  return Math.round(n * 1e6) / 1e6;
}

export function int(v: unknown, max: number): number | null {
  const n = num(v);
  if (n === null || n < 0) return null;
  return Math.min(Math.round(n), max);
}

/** RPE snaps to our half steps (6 to 10); anything outside is dropped. */
export function rpe(v: unknown): number | null {
  const n = num(v);
  if (n === null || n < 5.75 || n > 10.25) return null;
  return Math.min(10, Math.max(6, Math.round(n * 2) / 2));
}

export function rir(v: unknown): number | null {
  const n = num(v);
  if (n === null || n < 0) return null;
  return Math.min(Math.round(n), RIR_MAX);
}

export const LB_KG = 0.45359237;
/** Meters per mile and per km come from units.ts (the one place for unit conversions). */
export const MI_M = METERS_PER_MILE;

/** `v` times `factor`, as a measurement (decimal commas read too), or null. */
export function scaled(v: unknown, factor: number, max?: number): number | null {
  const n = num(v);
  return n === null ? null : qty(n * factor, max);
}

const DISTANCE_UNITS: Record<string, number> = {
  m: 1,
  meter: 1,
  meters: 1,
  metre: 1,
  metres: 1,
  km: METERS_PER_KM,
  kms: METERS_PER_KM,
  kilometer: METERS_PER_KM,
  kilometers: METERS_PER_KM,
  kilometre: METERS_PER_KM,
  kilometres: METERS_PER_KM,
  mi: MI_M,
  mile: MI_M,
  miles: MI_M,
  ft: 0.3048,
  feet: 0.3048,
  foot: 0.3048,
  yd: 0.9144,
  yds: 0.9144,
  yard: 0.9144,
  yards: 0.9144,
};

/** Meters per one of the unit, or null for a unit this import doesn't know. */
export const metersPer = (unit: string): number | null =>
  DISTANCE_UNITS[unit.trim().toLowerCase().replace(/\.$/, '')] ?? null;

/**
 * A distance in meters from a value and its unit name. A unit this import
 * doesn't know leaves the distance out, with a warning, rather than guessing.
 */
export function toMeters(
  data: Pick<ImportData, 'warnings'>,
  line: number,
  v: unknown,
  unit: string,
): number | null {
  const n = num(v);
  if (n === null) return null;
  const per = metersPer(unit);
  if (per === null) {
    warn(
      data,
      `line ${line}: distance unit "${unit.slice(0, 20)}" isn't km, mi, m, yd or ft; distance left out`,
    );
    return null;
  }
  return qty(n * per);
}

export function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s === '' ? null : s.slice(0, max);
}

export const title = (v: unknown, fallback: string) => text(v, 200) ?? fallback;

const SET_TYPE_NAMES: Record<string, SetType> = {
  normal: 'normal',
  warmup: 'warmup',
  warm_up: 'warmup',
  dropset: 'dropset',
  drop_set: 'dropset',
  failure: 'failure',
  rest_pause: 'rest_pause',
};

export const setType = (v: unknown): SetType =>
  SET_TYPE_NAMES[
    String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
  ] ?? 'normal';

// ── Times ──

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
}

/** Formatters are slow to make, and an import reads thousands of times in one zone. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: 'parts' | 'date', timeZone: string): Intl.DateTimeFormat {
  const key = `${kind}|${timeZone}`;
  let f = formatters.get(key);
  if (!f) {
    f =
      kind === 'parts'
        ? new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        : new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    if (formatters.size >= 100) formatters.clear();
    formatters.set(key, f);
  }
  return f;
}

/** The zone's offset from UTC at `t`, in ms. */
function offsetAt(t: number, timeZone: string): number {
  const parts = formatter('parts', timeZone).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** A wall-clock time in a zone as an instant (a time skipped by DST lands just after the gap). */
function zoned(w: Wall, timeZone: string): Date {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
  const first = offsetAt(guess, timeZone);
  const t = guess - first;
  const second = offsetAt(t, timeZone);
  if (second === first) return new Date(t);
  // The offset changes between the guess and the answer: take the one that
  // reads back as this wall time; in a gap neither does, and `t` is after it.
  const other = guess - second;
  return new Date(offsetAt(other, timeZone) === second ? other : t);
}

/** The local date of an instant in a zone, `YYYY-MM-DD`. */
export function localDateOf(t: Date, timeZone: string): string {
  return formatter('date', timeZone).format(t);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A time from an export: ISO-8601 with an offset (kept as that instant),
 * or a wall-clock time in `timeZone`: `2024-01-15 18:05[:00]`,
 * `2024-01-15T18:05`, Hevy's `15 Jan 2024, 18:05`, or a bare date (midnight).
 * Returns the instant and the local date, or null if it isn't a time.
 */
export function parseTime(v: string, timeZone: string): { at: Date; localDate: string } | null {
  const s = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.exec(
    s,
  );
  if (iso) {
    const at = new Date(s.replace(' ', 'T'));
    if (Number.isNaN(at.getTime())) return null;
    // An explicit offset: the local date is the date as written.
    return { at, localDate: `${iso[1]}-${iso[2]}-${iso[3]}` };
  }
  let w: Wall | null = null;
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (local) {
    w = {
      y: +local[1]!,
      m: +local[2]!,
      d: +local[3]!,
      h: +(local[4] ?? 0),
      min: +(local[5] ?? 0),
      s: +(local[6] ?? 0),
    };
  }
  const hevy = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (hevy) {
    const m = MONTHS.indexOf(hevy[2]!.toLowerCase()) + 1;
    if (m > 0) w = { y: +hevy[3]!, m, d: +hevy[1]!, h: +hevy[4]!, min: +hevy[5]!, s: +(hevy[6] ?? 0) };
  }
  if (!w || w.m < 1 || w.m > 12 || w.d < 1 || w.d > 31 || w.h > 23 || w.min > 59 || w.s > 59) return null;
  const check = new Date(Date.UTC(w.y, w.m - 1, w.d));
  if (check.getUTCDate() !== w.d) return null;
  return { at: zoned(w, timeZone), localDate: `${w.y}-${pad(w.m)}-${pad(w.d)}` };
}

/** `1h 5m`, `45m`, `90s`, `1:05:30`, `65:00` or plain seconds → seconds. */
export function parseDuration(v: string): number | null {
  const s = v.trim().toLowerCase();
  if (s === '') return null;
  const clock = /^(?:(\d+):)?(\d{1,3}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (clock) return +(clock[1] ?? 0) * 3600 + +clock[2]! * 60 + +clock[3]!;
  const units = [
    ...s.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b/g),
  ];
  if (units.length > 0) {
    return Math.round(
      units.reduce(
        (t, [, n, u]) => t + Number(n) * (u!.startsWith('h') ? 3600 : u!.startsWith('m') ? 60 : 1),
        0,
      ),
    );
  }
  return int(s, 1e7);
}

// ── Exercises: guessing what the CSVs don't say ──

const EQUIPMENT_WORDS: Record<string, Equipment> = {
  barbell: 'barbell',
  ez: 'barbell',
  trap: 'barbell',
  dumbbell: 'dumbbell',
  kettlebell: 'kettlebell',
  machine: 'machine',
  cable: 'machine',
  smith: 'machine',
  lever: 'machine',
  plate: 'plate',
  band: 'resistance_band',
  trx: 'suspension',
  suspension: 'suspension',
  bodyweight: 'none',
};

/** Equipment from the words of a title: "Bench Press (Dumbbell)" → dumbbell. */
export function equipmentOf(t: string): Equipment | null {
  for (const w of tokens(t)) {
    const e = EQUIPMENT_WORDS[w];
    if (e) return e;
  }
  return null;
}

/** An exercise type from what its sets hold. */
export function typeFromSets(
  sets: Pick<SrcSet, 'weight_kg' | 'reps' | 'distance_m' | 'duration_s'>[],
): ExerciseType {
  const any = (k: 'weight_kg' | 'reps' | 'distance_m' | 'duration_s') => sets.some((x) => (x[k] ?? 0) > 0);
  if (any('distance_m'))
    return any('weight_kg') && !any('duration_s') ? 'short_distance_weight' : 'distance_duration';
  if (any('reps')) return any('weight_kg') ? 'weight_reps' : 'reps_only';
  if (any('duration_s')) return any('weight_kg') ? 'weight_duration' : 'duration';
  return any('weight_kg') ? 'weight_reps' : 'reps_only';
}

export const isEquipment = (v: unknown): v is Equipment => (EQUIPMENT as readonly unknown[]).includes(v);

// ── Matching ──

const ABBREVIATIONS: Record<string, string[]> = {
  db: ['dumbbell'],
  dbs: ['dumbbell'],
  bb: ['barbell'],
  kb: ['kettlebell'],
  kbs: ['kettlebell'],
  bw: ['bodyweight'],
  ohp: ['overhead', 'press'],
  rdl: ['romanian', 'deadlift'],
  sldl: ['stiff', 'leg', 'deadlift'],
  bodyweight: ['bodyweight'],
  'e-z': ['ez'],
};

const STOP = new Set(['a', 'an', 'the', 'with', 'and', 'on', 'of', 'to', 'for', 'in']);
/** Words that rarely tell two exercises apart; dropped for the loose match. */
const FILLER = new Set(['press', 'exercise', 'movement', 'standard', 'regular', 'medium', 'grip', 'flat']);
const JOIN_UP = new Set(['pull', 'push', 'chin', 'sit', 'step']);

/** "DB Bench-Presses (Dumbbell)" → ["dumbbell", "bench", "press", "dumbbell"]. */
function tokens(t: string): string[] {
  const raw = t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    let w = raw[i]!;
    // "pull up" / "pull-up" / "pullups" are one word.
    if (JOIN_UP.has(w) && (raw[i + 1] === 'up' || raw[i + 1] === 'ups')) {
      w += 'up';
      i++;
    }
    for (const x of ABBREVIATIONS[w] ?? [w]) out.push(singular(x));
  }
  return out.filter((w) => !STOP.has(w));
}

function singular(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('sses') || w.endsWith('shes') || w.endsWith('ches')) return w.slice(0, -2);
  if (w.endsWith('ss') || w.endsWith('us')) return w;
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}

const keyOf = (ws: string[]) => [...new Set(ws)].sort().join(' ');

/** The exact key: word order, case, punctuation, plurals and abbreviations ignored. */
export const exactKey = (t: string) => keyOf(tokens(t));
/** The loose key: filler words dropped too. */
export const looseKey = (t: string) => keyOf(tokens(t).filter((w) => !FILLER.has(w)));

export interface Match {
  id: string;
  title: string;
  how: 'id' | 'title' | 'loose';
}

/**
 * Matches import exercises to the account's library (its own exercises and
 * their aliases first, then the catalog's titles and aliases). A match must
 * be unambiguous: two candidates for one key match neither, unless the
 * source's equipment picks one.
 */
export class Matcher {
  private readonly byId: Map<string, FitExercise>;
  private readonly exact = new Map<string, FitExercise[]>();
  private readonly loose = new Map<string, FitExercise[]>();

  constructor(library: Iterable<FitExercise>) {
    const all = [...library];
    this.byId = new Map(all.map((x) => [x.id, x]));
    // Own exercises first, so the account's names win over the catalog's.
    const ordered = [...all.filter((x) => x.is_custom), ...all.filter((x) => !x.is_custom)];
    for (const x of ordered) {
      // Archived exercises (custom ones, and catalog ones the account archived) aren't matched by name.
      if (x.archived) continue;
      for (const name of [x.title, ...x.aliases]) {
        add(this.exact, exactKey(name), x);
        add(this.loose, looseKey(name), x);
      }
    }
  }

  get(id: string): FitExercise | undefined {
    return this.byId.get(id);
  }

  match(x: Pick<SrcExercise, 'ids' | 'title' | 'equipment'>): Match | null {
    for (const id of x.ids) {
      const found = this.byId.get(id);
      // An archived custom exercise was given up (or replaced by a mapping): match by name instead.
      if (found && !(found.archived && found.is_custom))
        return { id: found.id, title: found.title, how: 'id' };
    }
    const equipment = x.equipment ?? equipmentOf(x.title);
    for (const [map, how, key] of [
      [this.exact, 'title', exactKey(x.title)],
      [this.loose, 'loose', looseKey(x.title)],
    ] as const) {
      if (key === '') continue;
      const found = pick(map.get(key) ?? [], equipment);
      if (found) return { id: found.id, title: found.title, how };
    }
    return null;
  }
}

function add(map: Map<string, FitExercise[]>, key: string, x: FitExercise) {
  if (key === '') return;
  const list = map.get(key);
  if (!list) map.set(key, [x]);
  else if (!list.includes(x)) list.push(x);
}

/** The one candidate: own exercises before the catalog, then the source's equipment decides. */
function pick(candidates: FitExercise[], equipment: Equipment | null): FitExercise | null {
  if (candidates.length === 0) return null;
  const own = candidates.filter((c) => c.is_custom);
  const pool = own.length > 0 ? own : candidates;
  if (pool.length === 1) return pool[0]!;
  if (equipment) {
    const same = pool.filter((c) => c.equipment === equipment);
    if (same.length === 1) return same[0]!;
  }
  return null;
}

// ── Preview ──

export interface Resolved {
  /** Import exercise key → where it goes. */
  target: Map<string, { id: string; title: string; how: ImportExercise['matched_by'] }>;
  exercises: ImportExercise[];
}

/** Where each import exercise goes, given the library and the person's mappings. */
export function resolve(
  data: ImportData,
  matcher: Matcher,
  mappings: Readonly<Record<string, string | null>>,
): Resolved {
  const uses = new Map<string, number>();
  for (const w of data.workouts)
    for (const e of w.exercises) uses.set(e.exercise, (uses.get(e.exercise) ?? 0) + 1);
  for (const r of data.routines)
    for (const e of r.exercises) uses.set(e.exercise, (uses.get(e.exercise) ?? 0) + 1);
  const target: Resolved['target'] = new Map();
  const exercises: ImportExercise[] = [];
  for (const x of data.exercises) {
    let to: { id: string; title: string; how: ImportExercise['matched_by'] } | null = null;
    if (x.key in mappings) {
      const id = mappings[x.key];
      const found = id == null ? undefined : matcher.get(id);
      if (found) to = { id: found.id, title: found.title, how: 'mapping' };
      // null (or an exercise since removed): a new custom exercise.
    } else {
      to = matcher.match(x);
    }
    if (to) target.set(x.key, to);
    exercises.push({
      key: x.key,
      title: x.title,
      type: x.type,
      equipment: x.equipment,
      uses: uses.get(x.key) ?? 0,
      exercise_id: to?.id ?? null,
      exercise_title: to?.title ?? null,
      matched_by: to?.how ?? null,
    });
  }
  return { target, exercises };
}

export function countsOf(data: ImportData): ImportCounts {
  return {
    exercises: data.exercises.length,
    routine_folders: data.folders.length,
    routines: data.routines.length,
    workouts: data.workouts.length,
    sets: data.workouts.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.length, 0), 0),
    body_measurements: data.body.filter(hasBodyValue).length,
    weights: data.body.filter((b) => b.weight_kg != null).length,
  };
}

/** Collects exercises by key as a parser meets them. */
export class ExerciseSet {
  private readonly byKey = new Map<string, SrcExercise>();

  constructor(private readonly source: ImportSource) {}

  /** The key for a title the source gives no id for: its exact key. */
  byTitle(t: string, extra: Partial<SrcExercise> = {}): string {
    const k = exactKey(t) || t.trim().toLowerCase();
    return this.add({ key: `name:${k}`, title: t, ...extra });
  }

  add(x: Partial<SrcExercise> & { key: string; title: string }): string {
    const had = this.byKey.get(x.key);
    if (had) {
      for (const id of x.ids ?? []) if (!had.ids.includes(id)) had.ids.push(id);
      return x.key;
    }
    const customId =
      x.custom_id ?? importId(this.source === 'hevy_csv' ? 'hevy' : this.source, 'exercise', x.key);
    this.byKey.set(x.key, {
      key: x.key,
      title: x.title.slice(0, 200),
      type: x.type ?? null,
      equipment: x.equipment ?? null,
      primary_muscle: x.primary_muscle ?? null,
      secondary_muscles: x.secondary_muscles ?? [],
      ids: [...new Set([...(x.ids ?? []), customId])],
      custom_id: customId,
    });
    return x.key;
  }

  /** Fills in what the CSVs don't say from the sets logged. */
  finish(workouts: SrcWorkout[]): SrcExercise[] {
    const sets = new Map<string, SrcSet[]>();
    for (const w of workouts) {
      for (const e of w.exercises) {
        const list = sets.get(e.exercise);
        if (list) list.push(...e.sets);
        else sets.set(e.exercise, [...e.sets]);
      }
    }
    return [...this.byKey.values()].map((x) => ({
      ...x,
      equipment: x.equipment ?? equipmentOf(x.title),
      type: x.type ?? typeFromSets(sets.get(x.key) ?? []),
    }));
  }
}
