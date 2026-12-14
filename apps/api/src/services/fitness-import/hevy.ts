// Hevy: its public API (Pro accounts, header `api-key`) and its CSV export.
// The key is passed in, used for the requests and dropped: it's never
// stored, logged or put in an error.
import {
  CIRCUMFERENCES,
  EXERCISE_TYPES,
  MUSCLE_GROUPS,
  type ExerciseType,
  type MuscleGroup,
} from '@macrotracker/shared';
import { METERS_PER_KM } from '@macrotracker/shared/units';
import { AppError } from '../../errors.js';
import {
  ExerciseSet,
  LB_KG,
  MI_M,
  csvRecords,
  importId,
  int,
  isEquipment,
  localDateOf,
  num,
  parseTime,
  qty,
  rir,
  rowIdOr,
  rpe,
  scaled,
  setType,
  text,
  title,
  warn,
  type ImportData,
  type SrcBody,
  type SrcRoutine,
  type SrcWorkout,
} from './common.js';

export const HEVY_API_URL = 'https://api.hevyapp.com';
/** Hevy's largest page. */
const PAGE_SIZE = 10;
/** A runaway guard: 10,000 pages is 100,000 items. */
const MAX_PAGES = 10_000;
const MAX_ATTEMPTS = 6;

export interface HevyOptions {
  /** Tests only: a recorded-fixture server instead of api.hevyapp.com. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Waits `ms`, or less once `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Milliseconds between requests (plus up to as much again of jitter). Default 200. */
  pauseMs?: number;
  /** Aborts the reading (the server is shutting down): requests and pauses stop, and it throws `interrupted`. */
  signal?: AbortSignal;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });

type Json = Record<string, unknown>;

const keyRejected = () =>
  new AppError(
    422,
    'hevy_key_rejected',
    'Hevy refused the API key (it needs Hevy Pro; check Settings → Developer)',
  );
const interrupted = () =>
  new AppError(503, 'interrupted', 'The server shut down while this ran; start it again');
const unavailable = (status: number | string) =>
  new AppError(502, 'hevy_unavailable', `Hevy's API didn't answer properly (${status}); try again later`);

/** Reads one account's data from Hevy's API, page by page with a jittered pause. */
export class HevyClient {
  private readonly base: string;
  private readonly fetch: typeof fetch;
  private readonly sleepFor: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly pause: number;
  private readonly signal: AbortSignal | undefined;

  constructor(
    private readonly apiKey: string,
    opts: HevyOptions = {},
  ) {
    this.base = (opts.baseUrl ?? HEVY_API_URL).replace(/\/+$/, '');
    this.fetch = opts.fetch ?? fetch;
    this.sleepFor = opts.sleep ?? defaultSleep;
    this.pause = opts.pauseMs ?? 200;
    this.signal = opts.signal;
  }

  private stopIfAborted(): void {
    if (this.signal?.aborted) throw interrupted();
  }

  private async sleep(ms: number): Promise<void> {
    this.stopIfAborted();
    await this.sleepFor(ms, this.signal);
    this.stopIfAborted();
  }

  private async get(path: string): Promise<Json> {
    for (let attempt = 1; ; attempt++) {
      this.stopIfAborted();
      const timeout = AbortSignal.timeout(30_000);
      let res: Response;
      try {
        res = await this.fetch(`${this.base}${path}`, {
          headers: { 'api-key': this.apiKey, accept: 'application/json' },
          signal: this.signal ? AbortSignal.any([timeout, this.signal]) : timeout,
        });
      } catch {
        this.stopIfAborted();
        if (attempt >= MAX_ATTEMPTS) throw unavailable('no response');
        await this.backoff(attempt, null);
        continue;
      }
      if (res.status === 401 || res.status === 403) throw keyRejected();
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= MAX_ATTEMPTS) throw unavailable(res.status);
        await this.backoff(attempt, res.headers.get('retry-after'));
        continue;
      }
      if (!res.ok) throw unavailable(res.status);
      try {
        return (await res.json()) as Json;
      } catch {
        this.stopIfAborted();
        throw unavailable('not JSON');
      }
    }
  }

  /** Exponential, jittered, and never shorter than Retry-After (capped at a minute). */
  private backoff(attempt: number, retryAfter: string | null): Promise<void> {
    const base = Math.min(500 * 2 ** (attempt - 1), 30_000);
    const asked = Number(retryAfter);
    const wait = Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000, 60_000) : base;
    return this.sleep(wait + Math.random() * base);
  }

  /** Every item of a paginated list. `onPage` hears about progress. */
  async all(resource: string, onPage?: (page: number, pages: number) => void): Promise<Json[]> {
    const out: Json[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      if (page > 1) await this.sleep(this.pause + Math.random() * this.pause);
      const body = await this.get(`/v1/${resource}?page=${page}&pageSize=${PAGE_SIZE}`);
      const items = body[resource];
      if (!Array.isArray(items)) throw unavailable(`no ${resource}`);
      out.push(...(items.filter((x) => typeof x === 'object' && x !== null) as Json[]));
      const pages = int(body.page_count, MAX_PAGES) ?? 1;
      onPage?.(page, pages);
      if (page >= pages || items.length === 0) break;
    }
    return out;
  }

  /** Everything the import reads, in Hevy's shapes. `onProgress` hears each page: the list, the page and the pages. */
  async fetchAll(onProgress?: (step: string, done: number, total: number) => void): Promise<HevyDump> {
    const steps = [
      'exercise_templates',
      'routine_folders',
      'routines',
      'workouts',
      'body_measurements',
    ] as const;
    const dump = {} as HevyDump;
    for (const [i, step] of steps.entries()) {
      if (i > 0) await this.sleep(this.pause + Math.random() * this.pause);
      dump[step] = await this.all(step, (page, pages) => onProgress?.(step, page, pages));
    }
    return dump;
  }
}

export interface HevyDump {
  exercise_templates: Json[];
  routine_folders: Json[];
  routines: Json[];
  workouts: Json[];
  body_measurements: Json[];
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);
const muscle = (v: unknown): MuscleGroup | null =>
  (MUSCLE_GROUPS as readonly unknown[]).includes(v) ? (v as MuscleGroup) : null;
const exerciseType = (v: unknown): ExerciseType | null =>
  (EXERCISE_TYPES as readonly unknown[]).includes(v) ? (v as ExerciseType) : null;
const list = (v: unknown): Json[] =>
  Array.isArray(v) ? (v.filter((x) => typeof x === 'object' && x !== null) as Json[]) : [];
const byIndex = (xs: Json[]) => [...xs].sort((a, b) => (int(a.index, 1e6) ?? 0) - (int(b.index, 1e6) ?? 0));
const superset = (v: unknown) => int(v, 1000);

/** Hevy's API data as import rows. Times are UTC; local dates come from `timeZone`. */
export function fromHevyApi(dump: HevyDump, timeZone: string): ImportData {
  const data: ImportData = {
    source: 'hevy',
    exercises: [],
    folders: [],
    routines: [],
    workouts: [],
    body: [],
    warnings: [],
  };
  const exercises = new ExerciseSet('hevy');
  const templates = new Map<string, Json>();
  for (const t of dump.exercise_templates) {
    const id = str(t.id);
    if (id) templates.set(id, t);
  }
  const exerciseKey = (templateId: string | null, fallbackTitle: string) => {
    const t = templateId ? templates.get(templateId) : undefined;
    if (!templateId) return exercises.byTitle(fallbackTitle);
    const secondary = (Array.isArray(t?.secondary_muscle_groups) ? t.secondary_muscle_groups : [])
      .map(muscle)
      .filter((m): m is MuscleGroup => m !== null);
    const equipment = t?.equipment ?? t?.equipment_category;
    return exercises.add({
      key: `hevy:${templateId}`,
      title: title(t?.title, fallbackTitle),
      type: exerciseType(t?.type),
      equipment: isEquipment(equipment) ? equipment : null,
      primary_muscle: muscle(t?.primary_muscle_group),
      secondary_muscles: [...new Set(secondary)],
    });
  };

  for (const [i, f] of dump.routine_folders.entries()) {
    const id = str(f.id);
    if (!id) continue;
    data.folders.push({
      id: importId('hevy', 'folder', id),
      title: title(f.title, 'Folder'),
      position: int(f.index, 1e6) ?? i,
    });
  }
  const folderIds = new Set(dump.routine_folders.map((f) => str(f.id)));
  const routineIds = new Set<string>();
  for (const [i, r] of dump.routines.entries()) {
    const id = str(r.id);
    if (!id) continue;
    routineIds.add(id);
    const rid = importId('hevy', 'routine', id);
    const folder = str(r.folder_id);
    const routine: SrcRoutine = {
      id: rid,
      folder_id: folder && folderIds.has(folder) ? importId('hevy', 'folder', folder) : null,
      title: title(r.title, 'Routine'),
      notes: text(r.notes, 4000),
      position: i,
      exercises: byIndex(list(r.exercises)).map((e, j) => ({
        id: importId('hevy', 'routine', id, 'exercise', j),
        exercise: exerciseKey(str(e.exercise_template_id), title(e.title, 'Exercise')),
        notes: text(e.notes, 4000),
        superset_group: superset(e.superset_id),
        rest_seconds: int(e.rest_seconds, 86_400),
        sets: byIndex(list(e.sets)).map((x, k) => {
          const range = (x.rep_range ?? {}) as Json;
          let lo = int(range.start, 10_000);
          let hi = int(range.end, 10_000);
          const reps = int(x.reps, 10_000);
          if (lo === null && hi === null && reps !== null) lo = hi = reps;
          if (lo !== null && hi !== null && lo > hi) [lo, hi] = [hi, lo];
          return {
            id: importId('hevy', 'routine', id, 'exercise', j, 'set', k),
            type: setType(x.type),
            reps_min: lo,
            reps_max: hi,
            weight_kg: qty(x.weight_kg),
            duration_s: qty(x.duration_seconds),
            distance_m: qty(x.distance_meters),
          };
        }),
      })),
    };
    data.routines.push(routine);
  }

  for (const w of dump.workouts) {
    const id = str(w.id);
    const start = typeof w.start_time === 'string' ? new Date(w.start_time) : null;
    if (!id || !start || Number.isNaN(start.getTime())) {
      warn(data, `Hevy workout ${id ?? '?'}: no start time; skipped`);
      continue;
    }
    const end = typeof w.end_time === 'string' ? new Date(w.end_time) : null;
    const wid = importId('hevy', 'workout', id);
    const routine = str(w.routine_id);
    const workout: SrcWorkout = {
      id: wid,
      title: title(w.title, 'Workout'),
      notes: text(w.description, 4000),
      started_at: start.toISOString(),
      ended_at: end && !Number.isNaN(end.getTime()) && end >= start ? end.toISOString() : null,
      local_date: localDateOf(start, timeZone),
      routine_id: routine && routineIds.has(routine) ? importId('hevy', 'routine', routine) : null,
      exercises: byIndex(list(w.exercises)).map((e, j) => {
        const exTitle = title(e.title, 'Exercise');
        return {
          id: importId('hevy', 'workout', id, 'exercise', j),
          exercise: exerciseKey(str(e.exercise_template_id), exTitle),
          title: exTitle,
          notes: text(e.notes, 4000),
          superset_group: superset(e.superset_id),
          sets: byIndex(list(e.sets)).map((x, k) => ({
            id: importId('hevy', 'workout', id, 'exercise', j, 'set', k),
            type: setType(x.type),
            weight_kg: qty(x.weight_kg),
            reps: int(x.reps, 10_000),
            distance_m: qty(x.distance_meters),
            duration_s: qty(x.duration_seconds),
            rpe: rpe(x.rpe),
            rir: null,
            custom_metric:
              typeof x.custom_metric === 'number' && Number.isFinite(x.custom_metric)
                ? x.custom_metric
                : null,
          })),
        };
      }),
    };
    data.workouts.push(workout);
  }

  const seen = new Set<string>();
  for (const b of dump.body_measurements) {
    const date = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.date) ? b.date.slice(0, 10) : null;
    if (!date || seen.has(date)) continue;
    seen.add(date);
    const row: SrcBody = {
      date,
      weight_kg: qty(b.weight_kg, 1000),
      bf_percent: qty(b.fat_percent ?? b.bf_percent, 100),
      lean_mass_kg: qty(b.lean_mass_kg, 1000),
    };
    for (const c of CIRCUMFERENCES) row[c] = qty(b[c] ?? b[c.replace(/_cm$/, '')], 1000);
    data.body.push(row);
  }
  data.exercises = exercises.finish(data.workouts);
  return data;
}

/**
 * Hevy's CSV export ("Export workouts" in the app), one row per set:
 * `title, start_time, end_time, description, exercise_title, superset_id,
 * exercise_notes, set_index, set_type, weight_kg | weight_lbs, reps,
 * distance_km | distance_miles | distance_meters, duration_seconds, rpe`.
 * Our own CSV export has the same columns plus ids (`routine_id`,
 * `workout_id`, `workout_exercise_id`, `exercise_id`, `set_id`),
 * `local_date`, `rir` and `custom_metric`,
 * which a re-import keeps, so importing our export updates the same rows.
 */
export function fromHevyCsv(csv: string, timeZone: string): ImportData {
  const data: ImportData = {
    source: 'hevy_csv',
    exercises: [],
    folders: [],
    routines: [],
    workouts: [],
    body: [],
    warnings: [],
  };
  // Our export guards text against spreadsheet formulas; reading it back takes the guard off.
  const { header, rows } = csvRecords(csv, { unescapeFormulas: true });
  for (const need of ['title', 'start_time', 'exercise_title']) {
    if (!header.includes(need)) throw notThisFormat('a Hevy CSV export', need);
  }
  const exercises = new ExerciseSet('hevy_csv');
  const workouts = new Map<string, SrcWorkout>();
  const lastExercise = new Map<string, { name: string; block: SrcWorkout['exercises'][number] }>();
  const occurrences = new Map<string, number>();

  for (const [n, r] of rows.entries()) {
    const line = n + 2;
    const start = parseTime(r.start_time ?? '', timeZone);
    if (!start) {
      warn(data, `line ${line}: start_time "${(r.start_time ?? '').slice(0, 40)}" isn't a time; skipped`);
      continue;
    }
    const wTitle = title(r.title, 'Workout');
    // Ids come from the file as written, so a different timezone on re-import can't change them.
    const stamp = (r.start_time ?? '').trim();
    const wKey = r.workout_id || `${stamp}|${wTitle}`;
    let w = workouts.get(wKey);
    if (!w) {
      const end = r.end_time ? parseTime(r.end_time, timeZone) : null;
      w = {
        id: rowIdOr(r.workout_id, importId('hevy', 'csv', 'workout', stamp, wTitle)),
        title: wTitle,
        notes: text(r.description, 4000),
        started_at: start.at.toISOString(),
        ended_at: end && end.at >= start.at ? end.at.toISOString() : null,
        local_date: /^\d{4}-\d{2}-\d{2}$/.test(r.local_date ?? '') ? r.local_date! : start.localDate,
        routine_id: r.routine_id ? rowIdOr(r.routine_id, '') || null : null,
        exercises: [],
      };
      workouts.set(wKey, w);
    }
    // Our export writes a workout with no exercises as one row without an exercise.
    if (!r.exercise_title) continue;
    const exName = title(r.exercise_title, 'Exercise');
    const last = lastExercise.get(wKey);
    let block =
      last && last.name === exName && (!r.workout_exercise_id || last.block.id === r.workout_exercise_id)
        ? last.block
        : null;
    if (!block) {
      const occKey = `${wKey}|${exName}`;
      const occ = (occurrences.get(occKey) ?? 0) + 1;
      occurrences.set(occKey, occ);
      // Our export names the library exercise; Hevy's only titles it.
      const libraryId =
        r.exercise_id && /^[A-Za-z0-9_.:-]{1,128}$/.test(r.exercise_id) ? r.exercise_id : null;
      block = {
        id: rowIdOr(r.workout_exercise_id, importId('hevy', 'csv', 'exercise', wKey, exName, occ)),
        exercise: libraryId
          ? exercises.add({ key: `id:${libraryId}`, title: exName, ids: [libraryId], custom_id: libraryId })
          : exercises.byTitle(exName),
        title: exName,
        notes: text(r.exercise_notes, 4000),
        superset_group: int(r.superset_id, 1000),
        sets: [],
      };
      w.exercises.push(block);
      lastExercise.set(wKey, { name: exName, block });
    }
    // ... and an exercise with no sets as one row without a set.
    if (SET_COLUMNS.every((c) => !r[c])) continue;
    const index = int(r.set_index, 10_000) ?? block.sets.length;
    const weight = r.weight_kg ? qty(r.weight_kg) : scaled(r.weight_lbs, LB_KG);
    const distance = r.distance_km
      ? scaled(r.distance_km, METERS_PER_KM)
      : r.distance_miles
        ? scaled(r.distance_miles, MI_M)
        : qty(r.distance_meters);
    block.sets.push({
      id: rowIdOr(r.set_id, importId('hevy', 'csv', 'set', block.id, index, block.sets.length)),
      type: setType(r.set_type),
      weight_kg: weight,
      reps: int(r.reps, 10_000),
      distance_m: distance,
      duration_s: qty(r.duration_seconds),
      rpe: rpe(r.rpe),
      rir: rir(r.rir),
      custom_metric: num(r.custom_metric),
    });
  }
  data.workouts = [...workouts.values()];
  data.exercises = exercises.finish(data.workouts);
  return data;
}

/** The columns of a set; a row with none of them is a workout or exercise without sets. */
const SET_COLUMNS = [
  'set_id',
  'set_index',
  'set_type',
  'weight_kg',
  'weight_lbs',
  'reps',
  'distance_km',
  'distance_miles',
  'distance_meters',
  'duration_seconds',
  'rpe',
  'rir',
  'custom_metric',
] as const;

export const notThisFormat = (what: string, column: string) =>
  new AppError(422, 'unrecognized_csv', `This doesn't look like ${what}: there's no "${column}" column`);
