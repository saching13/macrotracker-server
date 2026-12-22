import type { ApiClient } from '@macrotracker/api-client';
import type { LocalWrite } from '../sync/types';
import { type KeyValue, KV } from './kv';
import type {
  CachedCatalogExercise,
  ExerciseRow,
  LibraryExercise,
  WorkoutExerciseRow,
  WorkoutSetRow,
} from './types';

/*
 * The exercise library on the phone: the shared catalog (cached in the
 * device's local state from `GET /fitness/v1/catalog`, refreshed in the
 * background with `?version=`) merged with the account's own fit_exercises
 * rows (custom exercises, and overrides of catalog ones keyed by the catalog
 * id). Adding an exercise never needs the network: custom ones always work,
 * and the catalog is there once it has been fetched.
 */

export interface CatalogCache {
  version: string;
  exercises: CachedCatalogExercise[];
}

export async function cachedCatalog(kv: KeyValue): Promise<CatalogCache | null> {
  const c = await kv.get<CatalogCache>(KV.catalog);
  // Cached before the catalog had media: none until the next refresh.
  return c ? { ...c, exercises: c.exercises.map((x) => ({ ...x, media: x.media ?? [] })) } : null;
}

/**
 * Fetches the catalog unless the cached version is current. Returns the cache
 * (new or kept); throws on a network or server error (the old cache stays).
 */
export async function refreshCatalog(api: ApiClient, kv: KeyValue): Promise<CatalogCache | null> {
  const cached = await cachedCatalog(kv);
  const { data, error } = await api.GET('/fitness/v1/catalog', {
    params: { query: cached ? { version: cached.version } : {} },
  });
  if (error || !data) throw new Error('The exercise catalog could not be fetched');
  if (data.unchanged && cached) return cached;
  const next: CatalogCache = {
    version: data.version,
    // An older server sends no media: none, rather than undefined in the cache.
    exercises: data.exercises.map(({ instructions: _, ...rest }) => ({ ...rest, media: rest.media ?? [] })),
  };
  await kv.set(KV.catalog, next);
  return next;
}

/**
 * The catalog with the account's overrides applied, plus its custom
 * exercises. Archived ones are left out unless `archived` (the statistics and
 * exercise history still know them, as the server's library does).
 */
export function buildLibrary(
  catalog: readonly CachedCatalogExercise[],
  own: readonly ExerciseRow[],
  { archived = false }: { archived?: boolean } = {},
): Map<string, LibraryExercise> {
  const out = new Map<string, LibraryExercise>();
  const ownById = new Map(own.map((r) => [r.id, r]));
  for (const c of catalog) {
    const o = ownById.get(c.id) ?? null;
    if (o?.archived && !archived) continue;
    out.set(c.id, {
      id: c.id,
      title: c.title,
      type: c.type,
      equipment: c.equipment,
      primary_muscle: c.primary_muscle,
      secondary_muscles: c.secondary_muscles,
      aliases: [...c.aliases, ...(o?.aliases ?? [])],
      pinned_note: o?.pinned_note ?? null,
      warmup_scheme: o?.warmup_scheme ?? null,
      own: o,
      catalog: c,
    });
  }
  for (const r of own) {
    if (out.has(r.id) || (r.archived && !archived)) continue;
    // An override whose catalog exercise isn't cached yet still works from its own copy.
    out.set(r.id, {
      id: r.id,
      title: r.title,
      type: r.type,
      equipment: r.equipment,
      primary_muscle: r.primary_muscle,
      secondary_muscles: r.secondary_muscles,
      aliases: r.aliases,
      pinned_note: r.pinned_note,
      warmup_scheme: r.warmup_scheme,
      own: r,
      catalog: null,
    });
  }
  return out;
}

/** Library entries matching a search (title or alias, every word), by title. */
export function searchLibrary(
  library: ReadonlyMap<string, LibraryExercise>,
  query: string,
): LibraryExercise[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = [...library.values()];
  const hits = words.length
    ? all.filter((e) => {
        const hay = [e.title, ...e.aliases].join(' ').toLowerCase();
        return words.every((w) => hay.includes(w));
      })
    : all;
  return hits.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The pinned note ("seat at 4") is the account's own field: a custom
 * exercise's row changes; a catalog exercise gets (or updates) its override.
 */
export function pinnedNoteWrite(ex: LibraryExercise, note: string | null): LocalWrite {
  const pinned = note?.trim() ? note.trim() : null;
  if (ex.own) return { table: 'fit_exercises', op: 'upsert', row: { ...ex.own, pinned_note: pinned } };
  const row: ExerciseRow = {
    id: ex.id,
    title: ex.title,
    type: ex.type,
    equipment: ex.equipment,
    primary_muscle: ex.primary_muscle,
    secondary_muscles: ex.secondary_muscles,
    aliases: [],
    notes: null,
    pinned_note: pinned,
    warmup_scheme: null,
    source: 'custom',
    catalog_id: ex.id,
    archived: false,
  };
  return { table: 'fit_exercises', op: 'upsert', row: { ...row } };
}

export interface NewCustomExercise {
  title: string;
  type: ExerciseRow['type'];
  equipment: ExerciseRow['equipment'];
  primary_muscle: ExerciseRow['primary_muscle'];
}

export function customExerciseRow(id: string, e: NewCustomExercise): ExerciseRow {
  return {
    id,
    title: e.title.trim(),
    type: e.type,
    equipment: e.equipment,
    primary_muscle: e.primary_muscle,
    secondary_muscles: [],
    aliases: [],
    notes: null,
    pinned_note: null,
    warmup_scheme: null,
    source: 'custom',
    catalog_id: null,
    archived: false,
  };
}

/** Whether it's the account's own exercise, not a catalog one (nor its override, cached catalog or not). */
export const isCustom = (e: LibraryExercise): boolean =>
  e.own !== null && e.catalog === null && e.own.catalog_id !== e.id;

/** Whether a workout, past or in progress, has a set of the exercise. */
export function hasSets(
  exerciseId: string,
  ...workouts: readonly {
    exercises: readonly WorkoutExerciseRow[];
    sets: readonly WorkoutSetRow[];
  }[]
): boolean {
  return workouts.some((w) => {
    const ids = new Set(w.exercises.filter((e) => e.exercise_id === exerciseId).map((e) => e.id));
    return ids.size > 0 && w.sets.some((s) => ids.has(s.workout_exercise_id));
  });
}

/** Changes the account's row of an exercise: a custom one, or its override of a catalog one. */
export const exerciseWrite = (own: ExerciseRow, patch: Partial<ExerciseRow>): LocalWrite => ({
  table: 'fit_exercises',
  op: 'upsert',
  row: { ...own, ...patch },
});
