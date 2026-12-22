import { randomUUID } from 'node:crypto';
import {
  DEFAULT_FITNESS_SETTINGS,
  FITNESS_SYNC_SCHEMA,
  FITNESS_TABLES,
  SCHEDULE_HORIZON_DAYS,
  addDays,
  fitnessRowId,
  formatLoad,
  gymLoader,
  gymOf,
  nextSession,
  progressionTargets,
  scheduleSlotText,
  hasMeasurementValue,
  personalRecords,
  previousSets,
  statsContext,
  workoutTotals,
  type BodyMeasurement,
  type BodyWeight,
  type LoggedWorkout,
  type WorkoutPr,
  type StatsContext,
  type WeekStart,
  type CatalogExercise,
  type CreateExerciseBody,
  type CreateRoutineBody,
  type CreateRoutineFolderBody,
  type CreateWorkoutBody,
  type ExerciseQuery,
  type FitExercise,
  type FitnessExport,
  type FitnessTable,
  type PutBodyMeasurementBody,
  type ReplaceRoutineBody,
  type ReplaceWorkoutExercisesBody,
  type Routine,
  type RoutineFolder,
  type SetType,
  type StatSet,
  type StatWorkout,
  type UpdateBodyMeasurementBody,
  type UpdateExerciseBody,
  type UpdateRoutineBody,
  type UpdateRoutineFolderBody,
  type UpdateWorkoutBody,
  type Workout,
  type WorkoutFeed,
  type WorkoutQuery,
  type CreateScheduleMoveBody,
  type FitnessRow,
  type FitnessSettings,
  type Progression,
  type PutScheduleBody,
  type Schedule,
  type ScheduledSessionOut,
  type ScheduleMove,
  type ScheduleView,
  type SetTarget,
  type StartRoutineBody,
  type UpdateFitnessSettingsBody,
  type WeightUnit,
  type CreateGymBody,
  type Gym,
  type GymList,
  type GymOut,
  type PlateLoad,
  type PlateMathOut,
  type PlatesQuery,
  type PutGymBody,
} from '@macrotracker/shared';
import { displayToKg, kgToDisplay } from '@macrotracker/shared/units';
import {
  and,
  arrayOverlaps,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { withContext, type Db, type Tx } from '../db/client.js';
import * as s from '../db/schema.js';
import { AppError, badRequest, conflict } from '../errors.js';
import { DataService } from './data.js';
import { live } from './engine.js';
import type { FitnessCatalog } from './fitness-catalog.js';
import {
  bodyWeightsAround,
  loadLoggedWorkouts,
  priorRecordBests,
  scheduleWeekStart,
} from './fitness-load.js';
import { FITNESS_DOMAIN, SyncService, wireRow, type ServerWrite, type SyncActor } from './sync.js';

/** The most aliases an exercise keeps of its own (the synced row's limit). */
const MAX_OWN_ALIASES = 50;

type Write = ServerWrite<FitnessTable>;
type Wire = Record<string, unknown>;
type ExerciseRow = typeof s.fitExercises.$inferSelect;
type WorkoutRow = typeof s.fitWorkouts.$inferSelect;
type WorkoutExerciseRow = typeof s.fitWorkoutExercises.$inferSelect;
type WorkoutSetRow = typeof s.fitWorkoutSets.$inferSelect;
type RoutineRow = typeof s.fitRoutines.$inferSelect;
type BodyRow = typeof s.fitBodyMeasurements.$inferSelect;
type SettingsRow = typeof s.fitSettings.$inferSelect;
type ScheduleRow = typeof s.fitSchedule.$inferSelect;
type GymRow = typeof s.fitGyms.$inferSelect;

const missing = (what: string, code: string) => new AppError(404, code, `No such ${what}`);
const invalid = (code: string, message: string) => new AppError(422, code, message);
const idTaken = (what: string) =>
  conflict('id_conflict', `A ${what} id in the request already belongs to another one; use a new id`);

const wire = (table: FitnessTable, row: object): Wire =>
  wireRow(table, row as Record<string, unknown>, FITNESS_DOMAIN);
const without = (w: Wire, key: string): Wire => {
  const { [key]: _, ...rest } = w;
  return rest;
};
const byPosition = <T extends { position: number; id: string }>(xs: T[]) =>
  xs.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const upsert = (table: FitnessTable, row: Wire, op: 'insert' | 'update' = 'insert'): Write => ({
  table,
  id: String(row.id),
  op,
  row,
});
const remove = (table: FitnessTable, id: string): Write => ({ table, id, op: 'delete' });

/** Lower case, punctuation as spaces: "DB Bench-Press" → "db bench press". */
const normalize = (x: string) =>
  x
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A timestamp column compared as an instant (they're stored as ISO text, offsets kept). */
const instant = (col: PgColumn) => sql`(${col})::timestamptz`;

/** Start-instant order, then id (the order records are set in, as `chronological`). */
const startsBefore = (a: { startedAt: string; id: string }, b: { startedAt: string; id: string }) => {
  const ta = Date.parse(a.startedAt);
  const tb = Date.parse(b.startedAt);
  return ta !== tb ? ta < tb : a.id < b.id;
};

export function encodeCursor(w: Pick<WorkoutRow, 'localDate' | 'startedAt' | 'id'>): string {
  return Buffer.from(JSON.stringify([w.localDate, w.startedAt, w.id])).toString('base64url');
}

/** What a cursor holds: the last card's local date, start and id (a real date and instant, so the SQL casts can't fail). */
const cursorFields = z.tuple([z.iso.date(), z.iso.datetime({ offset: true }), fitnessRowId]);

export function decodeCursor(cursor: string): { localDate: string; startedAt: string; id: string } {
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    v = null;
  }
  const parsed = cursorFields.safeParse(v);
  if (!parsed.success) throw badRequest('invalid_cursor', 'The cursor is not one this server gave out');
  const [localDate, startedAt, id] = parsed.data;
  return { localDate, startedAt, id };
}

const durationOf = (w: Pick<WorkoutRow, 'startedAt' | 'endedAt'>) =>
  w.endedAt === null ? null : (Date.parse(w.endedAt) - Date.parse(w.startedAt)) / 1000;

/**
 * Fitness data for the web app, the mobile app's online paths and MCP (`/fitness/mcp`).
 * Reads see live rows only and run in one snapshot; every write goes through
 * `SyncService.writeWith` with FITNESS_DOMAIN, reading what it depends on
 * under the account's sync lock, so it takes the account's next rev and
 * reaches the phones on their next pull. Nested resources (routines,
 * workouts) are stored flat, as sync stores them, and served nested.
 */
export class FitnessDataService {
  private readonly sync: SyncService<FitnessTable>;
  /** The macro diary: body weight (for bodyweight volume) lives in its `weights` table. */
  readonly macro: DataService;

  constructor(
    private readonly db: Db,
    private readonly catalog: FitnessCatalog,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.sync = new SyncService<FitnessTable>(db, clock, FITNESS_DOMAIN);
    this.macro = new DataService(db, clock);
  }

  /** Reads run in one snapshot, as the account (row-level security applies). */
  read<T>(actor: SyncActor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withContext(this.db, { userId: actor.userId }, fn, { isolationLevel: 'repeatable read' });
  }

  /**
   * Reads what a write depends on, works out the writes and applies them in
   * one transaction under the account's sync lock (`SyncService.writeWith`),
   * so overlapping requests and phone pushes can't interleave with it.
   */
  private async write<R>(
    actor: SyncActor,
    build: (tx: Tx) => Promise<{ writes: Write[]; result: R }>,
  ): Promise<R> {
    // The catalog is read once, on its own connection: not while holding the lock.
    await this.catalog.get(actor.userId);
    return this.sync.writeWith(actor, build);
  }

  /** `write` for imported history: raises no webhook events. */
  private async writeImported<R>(
    actor: SyncActor,
    build: (tx: Tx) => Promise<{ writes: Write[]; result: R }>,
  ): Promise<R> {
    await this.catalog.get(actor.userId);
    return this.sync.writeImported(actor, build);
  }

  /**
   * The statistics context for workouts: their exercises from the library,
   * the account's weigh-ins and week start. `weights` come from the macro
   * DataService, read before the snapshot opens (it runs its own).
   */
  async statsContextFor(
    tx: Tx,
    userId: string,
    workouts: readonly LoggedWorkout[],
    weights: BodyWeight[],
    weekStart?: WeekStart,
    /** Exercises asked about, in `workouts` or not. */
    exerciseIds: readonly string[] = [],
  ): Promise<{ ctx: StatsContext; library: Map<string, FitExercise> }> {
    const logged = workouts.flatMap((w) => w.exercises.map((e) => e.exercise_id));
    const ids = [...new Set([...exerciseIds, ...logged])];
    const library = await this.library(tx, userId, ids);
    return {
      library,
      ctx: statsContext({
        exercises: library,
        body_weights: weights,
        week_start: weekStart ?? (await scheduleWeekStart(tx, userId)),
      }),
    };
  }

  /**
   * The PRs and statistics context for a window of workouts (a feed page,
   * one workout): `window` holds every workout from `first` (by start
   * instant, then id) on with the exercises asked about, and everything
   * before `first` comes in as one aggregate per exercise, so neither the
   * exercise histories nor every weigh-in are loaded. Same records as
   * walking the full history (`personalRecords` over every earlier workout).
   */
  private async windowRecords(
    tx: Tx,
    userId: string,
    window: readonly LoggedWorkout[],
    first: { startedAt: string; id: string } | null,
  ): Promise<{ ctx: StatsContext; prs: Map<string, WorkoutPr[]> }> {
    if (window.length === 0 || first === null) {
      return { ctx: statsContext({ exercises: new Map() }), prs: new Map() };
    }
    const dates = window.map((w) => w.local_date).sort();
    const weights = await bodyWeightsAround(tx, userId, dates[0]!, dates.at(-1)!);
    const { ctx } = await this.statsContextFor(tx, userId, window, weights, 'mon');
    const ids = [...new Set(window.flatMap((w) => w.exercises.map((e) => e.exercise_id)))];
    const prior = await priorRecordBests(
      tx,
      userId,
      new Map(ids.map((id) => [id, ctx.info(id).type])),
      first,
    );
    return { ctx, prs: personalRecords(window, ctx, prior) };
  }

  /** Every live fitness row, by table, in wire form; one snapshot. */
  async export(actor: SyncActor): Promise<FitnessExport> {
    const tables = await this.read(actor, async (tx) => {
      const out: Record<string, Record<string, unknown>[]> = {};
      for (const table of FITNESS_TABLES) {
        const sp = FITNESS_DOMAIN.specs.get(table)!;
        const rows = await tx
          .select()
          .from(sp.table)
          .where(live(sp.cols, actor.userId))
          .orderBy(asc(sp.cols.key));
        out[table] = rows.map((r) => wire(table, r));
      }
      return out;
    });
    return {
      exported_at: this.clock().toISOString(),
      schema_version: FITNESS_SYNC_SCHEMA.max,
      tables: tables as FitnessExport['tables'],
      // The route lists the stored images (it has the photo store).
      photos: [],
    };
  }

  // ── Exercises ──
  //
  // The library is the shared catalog plus the account's fit_exercises rows.
  // A row whose id is a catalog id is the account's override of that catalog
  // exercise (a pinned note, its own warm-ups, archived, …); any other row is
  // a custom exercise. Workouts and routines refer to either kind by id.
  // Deleting archives: history keeps pointing at the exercise.

  private exerciseOut(row: ExerciseRow | null, cat: CatalogExercise | null): FitExercise {
    if (row && !cat) {
      return {
        id: row.id,
        title: row.title,
        type: row.type as FitExercise['type'],
        equipment: row.equipment as FitExercise['equipment'],
        primary_muscle: row.primaryMuscle as FitExercise['primary_muscle'],
        secondary_muscles: row.secondaryMuscles as FitExercise['secondary_muscles'],
        aliases: row.aliases,
        notes: row.notes,
        pinned_note: row.pinnedNote,
        warmup_scheme: row.warmupScheme,
        source: row.source as FitExercise['source'],
        is_custom: true,
        catalog_id: row.catalogId,
        archived: row.archived,
        instructions: [],
        media: [],
      };
    }
    // A catalog exercise, with the account's own fields from its override if
    // it has one. The override row's copy of the catalog's fields is never
    // served: the catalog may have changed since it was saved.
    const c = cat!;
    return {
      id: c.id,
      title: c.title,
      type: c.type,
      equipment: c.equipment,
      primary_muscle: c.primary_muscle,
      secondary_muscles: c.secondary_muscles,
      // The account's own names for it come after the catalog's.
      aliases: row ? [...new Set([...c.aliases, ...row.aliases])] : c.aliases,
      notes: row?.notes ?? null,
      pinned_note: row?.pinnedNote ?? null,
      warmup_scheme: row?.warmupScheme ?? null,
      source: 'catalog',
      is_custom: false,
      catalog_id: c.id,
      archived: row?.archived ?? false,
      instructions: c.instructions,
      media: c.media,
    };
  }

  /** The catalog and the account's rows, merged; archived ones included. */
  async library(tx: Tx, userId: string, ids?: string[]): Promise<Map<string, FitExercise>> {
    const { exercises, byId } = await this.catalog.get(userId);
    if (ids?.length === 0) return new Map();
    const rows = await tx
      .select()
      .from(s.fitExercises)
      .where(and(live(s.fitExercises, userId), ids ? inArray(s.fitExercises.id, ids) : undefined));
    const mine = new Map(rows.map((r) => [r.id, r]));
    const out = new Map<string, FitExercise>();
    for (const c of ids ? ids.map((id) => byId.get(id)).filter((c) => c !== undefined) : exercises) {
      out.set(c.id, this.exerciseOut(mine.get(c.id) ?? null, c));
    }
    for (const r of rows) if (!byId.has(r.id)) out.set(r.id, this.exerciseOut(r, null));
    return out;
  }

  async exercises(actor: SyncActor, q: ExerciseQuery): Promise<FitExercise[]> {
    const all = await this.read(actor, (tx) => this.library(tx, actor.userId));
    const terms = q.q ? normalize(q.q).split(' ').filter(Boolean) : [];
    // A query of only punctuation ("--") has nothing to match.
    if (q.q !== undefined && q.q.trim() !== '' && terms.length === 0) return [];
    const phrase = terms.join(' ');
    const ranked: { x: FitExercise; rank: number }[] = [];
    for (const x of all.values()) {
      if (x.archived && !q.archived) continue;
      if (q.custom !== undefined && x.is_custom !== q.custom) continue;
      if (q.muscle && x.primary_muscle !== q.muscle) continue;
      if (q.equipment && x.equipment !== q.equipment) continue;
      if (q.type && x.type !== q.type) continue;
      let rank = 0;
      if (terms.length > 0) {
        const title = normalize(x.title);
        const has = (hay: string) => terms.every((t) => hay.includes(t));
        if (title.startsWith(phrase)) rank = 0;
        else if (has(title)) rank = 1;
        else if (x.aliases.some((a) => has(normalize(a)))) rank = 2;
        else continue;
      }
      ranked.push({ x, rank });
    }
    ranked.sort(
      (a, b) => a.rank - b.rank || a.x.title.localeCompare(b.x.title) || (a.x.id < b.x.id ? -1 : 1),
    );
    return ranked.slice(0, q.limit).map((r) => r.x);
  }

  async exercise(actor: SyncActor, id: string): Promise<FitExercise> {
    const found = await this.read(actor, (tx) => this.library(tx, actor.userId, [id]));
    const x = found.get(id);
    if (!x) throw missing('exercise', 'exercise_not_found');
    return x;
  }

  private async checkCatalogId(userId: string, catalogId: string | null | undefined) {
    if (catalogId == null) return;
    const { byId } = await this.catalog.get(userId);
    if (!byId.has(catalogId)) throw invalid('catalog_not_found', `No catalog exercise ${catalogId}`);
  }

  private async exerciseRow(tx: Tx, userId: string, id: string): Promise<ExerciseRow | null> {
    const [row] = await tx
      .select()
      .from(s.fitExercises)
      .where(and(live(s.fitExercises, userId), eq(s.fitExercises.id, id)));
    return row ?? null;
  }

  /** Creates a custom exercise, or replaces the one with this id (a retry). */
  async createExercise(
    actor: SyncActor,
    b: CreateExerciseBody,
  ): Promise<{ exercise: FitExercise; created: boolean }> {
    const id = b.id ?? randomUUID();
    await this.checkCatalogId(actor.userId, b.catalog_id);
    const created = await this.write(actor, async (tx) => {
      const existing = await this.exerciseRow(tx, actor.userId, id);
      return {
        writes: [
          upsert('fit_exercises', {
            id,
            title: b.title,
            type: b.type,
            equipment: b.equipment,
            primary_muscle: b.primary_muscle,
            secondary_muscles: b.secondary_muscles ?? [],
            aliases: b.aliases ?? [],
            notes: b.notes ?? null,
            pinned_note: b.pinned_note ?? null,
            warmup_scheme: b.warmup_scheme ?? null,
            source: existing?.source ?? 'custom',
            catalog_id: b.catalog_id ?? null,
            archived: false,
          }),
        ],
        result: !existing,
      };
    });
    return { exercise: await this.exercise(actor, id), created };
  }

  /**
   * Changes a custom exercise, or saves the account's override of a catalog
   * one. An override keeps only the account's own fields; the catalog's are
   * written too (the synced row needs them) as the catalog has them now, and
   * served from the catalog regardless.
   */
  async updateExercise(actor: SyncActor, id: string, b: UpdateExerciseBody): Promise<FitExercise> {
    const { byId } = await this.catalog.get(actor.userId);
    const cat = byId.get(id) ?? null;
    let aliases = b.aliases;
    if (cat) {
      if (b.catalog_id !== undefined && b.catalog_id !== id) {
        throw invalid('invalid_change', 'A catalog exercise’s catalog_id is its own id');
      }
      const frozen = catalogFieldChanged(cat, b);
      if (frozen) throw invalid('invalid_change', `A catalog exercise’s ${frozen} comes from the catalog`);
      // The served list starts with the catalog's aliases; only the account's own are kept.
      if (aliases) {
        const theirs = new Set(cat.aliases.map(normalize));
        aliases = [...new Set(aliases.filter((a) => !theirs.has(normalize(a))))];
      }
    } else {
      await this.checkCatalogId(actor.userId, b.catalog_id);
    }
    if (aliases && aliases.length > MAX_OWN_ALIASES) {
      throw invalid('too_many_aliases', `At most ${MAX_OWN_ALIASES} aliases of the account’s own`);
    }
    await this.write(actor, async (tx) => {
      const row = await this.exerciseRow(tx, actor.userId, id);
      if (!row && !cat) throw missing('exercise', 'exercise_not_found');
      const base: Wire = row
        ? wire('fit_exercises', row)
        : {
            id,
            aliases: [],
            notes: null,
            pinned_note: null,
            warmup_scheme: null,
            source: 'custom',
            archived: false,
          };
      const next: Wire = { ...base, ...definedOnly(b), ...(aliases ? { aliases } : {}) };
      if (cat) {
        Object.assign(next, {
          title: cat.title,
          type: cat.type,
          equipment: cat.equipment,
          primary_muscle: cat.primary_muscle,
          secondary_muscles: cat.secondary_muscles,
          catalog_id: id,
        });
      }
      return { writes: [upsert('fit_exercises', next, row ? 'update' : 'insert')], result: undefined };
    });
    return this.exercise(actor, id);
  }

  /** Archives: the exercise leaves the library, and workouts that used it keep it. */
  async deleteExercise(actor: SyncActor, id: string): Promise<void> {
    await this.updateExercise(actor, id, { archived: true });
  }

  /** Throws 422 unless every id is an exercise in the account's library (archived ones count). */
  private async checkExercises(tx: Tx, userId: string, ids: string[]): Promise<Map<string, FitExercise>> {
    const unique = [...new Set(ids)];
    const found = await this.library(tx, userId, unique);
    const unknown = unique.find((id) => !found.has(id));
    if (unknown) throw invalid('exercise_not_found', `No exercise ${unknown}`);
    return found;
  }

  // ── Routine folders ──

  async folders(actor: SyncActor): Promise<RoutineFolder[]> {
    return this.read(actor, async (tx) =>
      (
        await tx
          .select()
          .from(s.fitRoutineFolders)
          .where(live(s.fitRoutineFolders, actor.userId))
          .orderBy(
            asc(s.fitRoutineFolders.position),
            asc(s.fitRoutineFolders.title),
            asc(s.fitRoutineFolders.id),
          )
      ).map((r) => wire('fit_routine_folders', r) as RoutineFolder),
    );
  }

  private async folderRow(tx: Tx, userId: string, id: string) {
    const [row] = await tx
      .select()
      .from(s.fitRoutineFolders)
      .where(and(live(s.fitRoutineFolders, userId), eq(s.fitRoutineFolders.id, id)));
    return row ?? null;
  }

  async folder(actor: SyncActor, id: string): Promise<RoutineFolder> {
    const row = await this.read(actor, (tx) => this.folderRow(tx, actor.userId, id));
    if (!row) throw missing('folder', 'folder_not_found');
    return wire('fit_routine_folders', row) as RoutineFolder;
  }

  async createFolder(
    actor: SyncActor,
    b: CreateRoutineFolderBody,
  ): Promise<{ folder: RoutineFolder; created: boolean }> {
    const id = b.id ?? randomUUID();
    const created = await this.write(actor, async (tx) => {
      const existing = await this.folderRow(tx, actor.userId, id);
      const last = await this.lastPosition(tx, s.fitRoutineFolders, live(s.fitRoutineFolders, actor.userId));
      return {
        writes: [
          upsert('fit_routine_folders', {
            id,
            title: b.title,
            position: b.position ?? existing?.position ?? last + 1,
          }),
        ],
        result: !existing,
      };
    });
    return { folder: await this.folder(actor, id), created };
  }

  async updateFolder(actor: SyncActor, id: string, b: UpdateRoutineFolderBody): Promise<RoutineFolder> {
    await this.write(actor, async (tx) => {
      const row = await this.folderRow(tx, actor.userId, id);
      if (!row) throw missing('folder', 'folder_not_found');
      return {
        writes: [
          upsert('fit_routine_folders', { ...wire('fit_routine_folders', row), ...definedOnly(b) }, 'update'),
        ],
        result: undefined,
      };
    });
    return this.folder(actor, id);
  }

  /** Deletes the folder; its routines stay, outside any folder. */
  async deleteFolder(actor: SyncActor, id: string): Promise<void> {
    await this.write(actor, async (tx) => {
      if (!(await this.folderRow(tx, actor.userId, id))) throw missing('folder', 'folder_not_found');
      const routines = await tx
        .select()
        .from(s.fitRoutines)
        .where(and(live(s.fitRoutines, actor.userId), eq(s.fitRoutines.folderId, id)));
      return {
        writes: [
          remove('fit_routine_folders', id),
          ...routines.map((r) =>
            upsert('fit_routines', { ...wire('fit_routines', r), folder_id: null }, 'update'),
          ),
        ],
        result: undefined,
      };
    });
  }

  private async lastPosition(
    tx: Tx,
    table: typeof s.fitRoutineFolders | typeof s.fitRoutines,
    where: SQL | undefined,
  ): Promise<number> {
    const [row] = await tx
      .select({ max: sql<number | null>`max(${table.position})` })
      .from(table)
      .where(where);
    return row?.max ?? -1;
  }

  // ── Routines ──

  private async routinesOut(tx: Tx, userId: string, rows: RoutineRow[]): Promise<Routine[]> {
    const ids = rows.map((r) => r.id);
    const exercises =
      ids.length === 0
        ? []
        : await tx
            .select()
            .from(s.fitRoutineExercises)
            .where(and(live(s.fitRoutineExercises, userId), inArray(s.fitRoutineExercises.routineId, ids)));
    const exIds = exercises.map((e) => e.id);
    const sets =
      exIds.length === 0
        ? []
        : await tx
            .select()
            .from(s.fitRoutineSets)
            .where(and(live(s.fitRoutineSets, userId), inArray(s.fitRoutineSets.routineExerciseId, exIds)));
    return rows.map((r) => ({
      ...(wire('fit_routines', r) as Omit<Routine, 'exercises'>),
      exercises: byPosition(exercises.filter((e) => e.routineId === r.id)).map((e) => ({
        ...(without(wire('fit_routine_exercises', e), 'routine_id') as Omit<
          Routine['exercises'][number],
          'sets'
        >),
        sets: byPosition(sets.filter((x) => x.routineExerciseId === e.id)).map(
          (x) =>
            without(
              wire('fit_routine_sets', x),
              'routine_exercise_id',
            ) as Routine['exercises'][number]['sets'][number],
        ),
      })),
    }));
  }

  private async routineRow(tx: Tx, userId: string, id: string) {
    const [row] = await tx
      .select()
      .from(s.fitRoutines)
      .where(and(live(s.fitRoutines, userId), eq(s.fitRoutines.id, id)));
    return row ?? null;
  }

  async routines(actor: SyncActor): Promise<Routine[]> {
    return this.read(actor, async (tx) =>
      this.routinesOut(
        tx,
        actor.userId,
        await tx
          .select()
          .from(s.fitRoutines)
          .where(live(s.fitRoutines, actor.userId))
          .orderBy(asc(s.fitRoutines.position), asc(s.fitRoutines.title), asc(s.fitRoutines.id)),
      ),
    );
  }

  async routine(actor: SyncActor, id: string): Promise<Routine> {
    const out = await this.read(actor, async (tx) => {
      const row = await this.routineRow(tx, actor.userId, id);
      return row ? (await this.routinesOut(tx, actor.userId, [row]))[0]! : null;
    });
    if (!out) throw missing('routine', 'routine_not_found');
    return out;
  }

  private async checkFolder(tx: Tx, userId: string, folderId: string | null | undefined) {
    if (folderId != null && !(await this.folderRow(tx, userId, folderId))) {
      throw invalid('folder_not_found', `No folder ${folderId}`);
    }
  }

  /** Creates a routine, or replaces the one with this id (a retry). */
  async createRoutine(
    actor: SyncActor,
    b: CreateRoutineBody,
  ): Promise<{ routine: Routine; created: boolean }> {
    const id = b.id ?? randomUUID();
    const created = await this.writeRoutine(actor, id, b, false);
    return { routine: await this.routine(actor, id), created };
  }

  async replaceRoutine(actor: SyncActor, id: string, b: ReplaceRoutineBody): Promise<Routine> {
    await this.writeRoutine(actor, id, b, true);
    return this.routine(actor, id);
  }

  /** Writes the routine and its children; children it no longer has are deleted. Returns whether it's new. */
  private async writeRoutine(
    actor: SyncActor,
    id: string,
    b: ReplaceRoutineBody,
    mustExist: boolean,
  ): Promise<boolean> {
    const userId = actor.userId;
    return this.write(actor, async (tx) => {
      const existing = await this.routineRow(tx, userId, id);
      if (mustExist && !existing) throw missing('routine', 'routine_not_found');
      await this.checkFolder(tx, userId, b.folder_id);
      await this.checkExercises(
        tx,
        userId,
        b.exercises.flatMap((e) => [e.exercise_id, ...(e.alternates ?? [])]),
      );
      const oldExercises = await tx
        .select({ id: s.fitRoutineExercises.id })
        .from(s.fitRoutineExercises)
        .where(and(live(s.fitRoutineExercises, userId), eq(s.fitRoutineExercises.routineId, id)));
      const oldExIds = oldExercises.map((e) => e.id);
      const oldSets =
        oldExIds.length === 0
          ? []
          : await tx
              .select({ id: s.fitRoutineSets.id })
              .from(s.fitRoutineSets)
              .where(
                and(live(s.fitRoutineSets, userId), inArray(s.fitRoutineSets.routineExerciseId, oldExIds)),
              );

      const exercises = b.exercises.map((e) => ({ ...e, id: e.id ?? randomUUID() }));
      const givenEx = b.exercises.flatMap((e) => (e.id ? [e.id] : []));
      const givenSets = b.exercises.flatMap((e) => e.sets.flatMap((x) => (x.id ? [x.id] : [])));
      if (
        givenEx.length > 0 &&
        (
          await tx
            .select({ id: s.fitRoutineExercises.id })
            .from(s.fitRoutineExercises)
            .where(
              and(
                live(s.fitRoutineExercises, userId),
                inArray(s.fitRoutineExercises.id, givenEx),
                ne(s.fitRoutineExercises.routineId, id),
              ),
            )
        ).length > 0
      ) {
        throw idTaken('routine exercise');
      }
      if (
        givenSets.length > 0 &&
        (
          await tx
            .select({ id: s.fitRoutineSets.id })
            .from(s.fitRoutineSets)
            .where(
              and(
                live(s.fitRoutineSets, userId),
                inArray(s.fitRoutineSets.id, givenSets),
                oldExIds.length > 0 ? notInArray(s.fitRoutineSets.routineExerciseId, oldExIds) : undefined,
              ),
            )
        ).length > 0
      ) {
        throw idTaken('routine set');
      }

      const out: Write[] = [
        upsert(
          'fit_routines',
          {
            id,
            folder_id: b.folder_id ?? null,
            title: b.title,
            notes: b.notes ?? null,
            position:
              b.position ??
              existing?.position ??
              (await this.lastPosition(tx, s.fitRoutines, live(s.fitRoutines, userId))) + 1,
          },
          existing ? 'update' : 'insert',
        ),
      ];
      const keepEx = new Set<string>();
      const keepSets = new Set<string>();
      for (const [i, e] of exercises.entries()) {
        keepEx.add(e.id);
        out.push(
          upsert('fit_routine_exercises', {
            id: e.id,
            routine_id: id,
            exercise_id: e.exercise_id,
            alternates: e.alternates ?? [],
            position: i,
            superset_group: e.superset_group ?? null,
            rest_seconds: e.rest_seconds ?? null,
            notes: e.notes ?? null,
            progression: e.progression ?? null,
          }),
        );
        for (const [j, x] of e.sets.entries()) {
          const sid = x.id ?? randomUUID();
          keepSets.add(sid);
          out.push(
            upsert('fit_routine_sets', {
              id: sid,
              routine_exercise_id: e.id,
              position: j,
              type: x.type,
              reps_min: x.reps_min ?? null,
              reps_max: x.reps_max ?? null,
              weight_kg: x.weight_kg ?? null,
              duration_s: x.duration_s ?? null,
              distance_m: x.distance_m ?? null,
              rpe_target: x.rpe_target ?? null,
              rir_target: x.rir_target ?? null,
            }),
          );
        }
      }
      for (const x of oldSets) if (!keepSets.has(x.id)) out.push(remove('fit_routine_sets', x.id));
      for (const e of oldExIds) if (!keepEx.has(e)) out.push(remove('fit_routine_exercises', e));
      return { writes: out, result: !existing };
    });
  }

  async updateRoutine(actor: SyncActor, id: string, b: UpdateRoutineBody): Promise<Routine> {
    await this.write(actor, async (tx) => {
      const row = await this.routineRow(tx, actor.userId, id);
      if (!row) throw missing('routine', 'routine_not_found');
      await this.checkFolder(tx, actor.userId, b.folder_id);
      return {
        writes: [upsert('fit_routines', { ...wire('fit_routines', row), ...definedOnly(b) }, 'update')],
        result: undefined,
      };
    });
    return this.routine(actor, id);
  }

  /** Deletes the routine with its exercises and sets. Workouts done from it keep their copy. */
  async deleteRoutine(actor: SyncActor, id: string): Promise<void> {
    await this.write(actor, async (tx) => {
      const row = await this.routineRow(tx, actor.userId, id);
      if (!row) throw missing('routine', 'routine_not_found');
      const [r] = await this.routinesOut(tx, actor.userId, [row]);
      return {
        writes: [
          remove('fit_routines', id),
          ...r!.exercises.flatMap((e) => [
            remove('fit_routine_exercises', e.id),
            ...e.sets.map((x) => remove('fit_routine_sets', x.id)),
          ]),
        ],
        result: undefined,
      };
    });
  }

  // ── Workouts ──

  /** Newest first, by local date then start; a page at a time. */
  async workouts(actor: SyncActor, q: WorkoutQuery): Promise<WorkoutFeed> {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const w = s.fitWorkouts;
    return this.read(actor, async (tx) => {
      const rows = await tx
        .select()
        .from(w)
        .where(
          and(
            live(w, actor.userId),
            q.from ? gte(w.localDate, q.from) : undefined,
            q.to ? lte(w.localDate, q.to) : undefined,
            after
              ? sql`(${w.localDate}, ${instant(w.startedAt)}, ${w.id} collate "C") < (${after.localDate}::date, ${after.startedAt}::timestamptz, ${after.id} collate "C")`
              : undefined,
          ),
        )
        .orderBy(desc(w.localDate), desc(instant(w.startedAt)), sql`${w.id} collate "C" desc`)
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const ids = page.map((r) => r.id);
      const exercises =
        ids.length === 0
          ? []
          : await tx
              .select({
                id: s.fitWorkoutExercises.id,
                workoutId: s.fitWorkoutExercises.workoutId,
                exerciseId: s.fitWorkoutExercises.exerciseId,
              })
              .from(s.fitWorkoutExercises)
              .where(
                and(live(s.fitWorkoutExercises, actor.userId), inArray(s.fitWorkoutExercises.workoutId, ids)),
              );
      const setCounts =
        exercises.length === 0
          ? []
          : await tx
              .select({ exerciseId: s.fitWorkoutSets.workoutExerciseId, n: count() })
              .from(s.fitWorkoutSets)
              .where(
                and(
                  live(s.fitWorkoutSets, actor.userId),
                  inArray(
                    s.fitWorkoutSets.workoutExerciseId,
                    exercises.map((e) => e.id),
                  ),
                ),
              )
              .groupBy(s.fitWorkoutSets.workoutExerciseId);
      const setsOf = new Map(setCounts.map((c) => [c.exerciseId, c.n]));

      // Volume and PRs: every workout with the page's exercises from the page's
      // first start to its last, judged against the bests of all before it.
      const first = page.reduce<(typeof page)[number] | null>(
        (m, r) => (m === null || startsBefore(r, m) ? r : m),
        null,
      );
      const latest = page.reduce<string | null>(
        (m, r) => (m === null || Date.parse(r.startedAt) > Date.parse(m) ? r.startedAt : m),
        null,
      );
      const window =
        first === null || latest === null
          ? []
          : (
              await loadLoggedWorkouts(tx, actor.userId, {
                exerciseIds: [...new Set(exercises.map((e) => e.exerciseId))],
                since: first.startedAt,
                until: latest,
              })
            ).filter((h) => !startsBefore({ startedAt: h.started_at, id: h.id }, first));
      const { ctx, prs } = await this.windowRecords(tx, actor.userId, window, first);
      const logged = new Map(window.map((h) => [h.id, h]));
      return {
        workouts: page.map((r) => {
          const mine = exercises.filter((e) => e.workoutId === r.id);
          const full = logged.get(r.id);
          return {
            id: r.id,
            routine_id: r.routineId,
            title: r.title,
            started_at: r.startedAt,
            ended_at: r.endedAt,
            local_date: r.localDate,
            duration_s: durationOf(r),
            exercise_count: mine.length,
            set_count: mine.reduce((n, e) => n + (setsOf.get(e.id) ?? 0), 0),
            volume_kg: full ? workoutTotals(full, ctx).volume_kg : 0,
            pr_count: prs.get(r.id)?.length ?? 0,
          };
        }),
        next_cursor: rows.length > q.limit ? encodeCursor(page.at(-1)!) : null,
      };
    });
  }

  private async workoutRow(tx: Tx, userId: string, id: string) {
    const [row] = await tx
      .select()
      .from(s.fitWorkouts)
      .where(and(live(s.fitWorkouts, userId), eq(s.fitWorkouts.id, id)));
    return row ?? null;
  }

  /** The workouts' live exercises and sets. */
  private async children(tx: Tx, userId: string, workoutIds: string[], exerciseIds?: string[]) {
    const exercises =
      workoutIds.length === 0
        ? []
        : await tx
            .select()
            .from(s.fitWorkoutExercises)
            .where(
              and(
                live(s.fitWorkoutExercises, userId),
                inArray(s.fitWorkoutExercises.workoutId, workoutIds),
                exerciseIds ? inArray(s.fitWorkoutExercises.exerciseId, exerciseIds) : undefined,
              ),
            );
    const sets =
      exercises.length === 0
        ? []
        : await tx
            .select()
            .from(s.fitWorkoutSets)
            .where(
              and(
                live(s.fitWorkoutSets, userId),
                inArray(
                  s.fitWorkoutSets.workoutExerciseId,
                  exercises.map((e) => e.id),
                ),
              ),
            );
    return { exercises, sets };
  }

  /** A workout as `stats.ts` takes it, exercises and sets in position order. */
  private statWorkout(
    w: WorkoutRow,
    exercises: WorkoutExerciseRow[],
    sets: WorkoutSetRow[],
  ): StatWorkout<StatSet & { row: WorkoutSetRow }> & { rows: WorkoutExerciseRow[] } {
    const mine = byPosition(exercises.filter((e) => e.workoutId === w.id));
    return {
      id: w.id,
      started_at: w.startedAt,
      ended_at: w.endedAt,
      rows: mine,
      exercises: mine.map((e) => ({
        exercise_id: e.exerciseId,
        position: e.position,
        sets: byPosition(sets.filter((x) => x.workoutExerciseId === e.id)).map((x) => ({
          type: x.type as SetType,
          position: x.position,
          weight_kg: x.weightKg,
          reps: x.reps,
          duration_s: x.durationS,
          distance_m: x.distanceM,
          row: x,
        })),
      })),
    };
  }

  async workout(actor: SyncActor, id: string): Promise<Workout> {
    const userId = actor.userId;
    const out = await this.read(actor, async (tx) => {
      const w = await this.workoutRow(tx, userId, id);
      if (!w) return null;
      const { exercises, sets } = await this.children(tx, userId, [id]);
      const exIds = [...new Set(exercises.map((e) => e.exerciseId))];

      // The last completed workout before this one, per exercise.
      const we = s.fitWorkoutExercises;
      const fw = s.fitWorkouts;
      const lasts =
        exIds.length === 0
          ? []
          : await tx
              .selectDistinctOn([we.exerciseId], { workoutId: fw.id })
              .from(we)
              .innerJoin(fw, and(eq(fw.userId, we.userId), eq(fw.id, we.workoutId)))
              .where(
                and(
                  live(we, userId),
                  live(fw, userId),
                  isNotNull(fw.endedAt),
                  inArray(we.exerciseId, exIds),
                  ne(fw.id, id),
                  sql`(${instant(fw.startedAt)}, ${fw.id} collate "C") < (${w.startedAt}::timestamptz, ${w.id} collate "C")`,
                ),
              )
              .orderBy(we.exerciseId, desc(instant(fw.startedAt)), sql`${fw.id} collate "C" desc`);
      const historyIds = [...new Set(lasts.map((l) => l.workoutId))];
      const historyRows =
        historyIds.length === 0
          ? []
          : await tx
              .select()
              .from(fw)
              .where(and(live(fw, userId), inArray(fw.id, historyIds)));
      const past = await this.children(tx, userId, historyIds, exIds);
      const history = historyRows.map((h) => this.statWorkout(h, past.exercises, past.sets));
      const current = this.statWorkout(w, exercises, sets);
      const previous = previousSets(current, history);

      // Records: this workout against the bests of every earlier one (derived, never stored).
      const logged = await loadLoggedWorkouts(tx, userId, { workoutIds: [id] });
      const { ctx, prs } = await this.windowRecords(tx, userId, logged, w);
      const self = logged.find((l) => l.id === id);

      return {
        ...(wire('fit_workouts', w) as Omit<Workout, 'exercises' | 'duration_s' | 'volume_kg' | 'prs'>),
        duration_s: durationOf(w),
        volume_kg: self ? workoutTotals(self, ctx).volume_kg : 0,
        prs: prs.get(id) ?? [],
        exercises: current.rows.map((e, i) => ({
          ...(without(wire('fit_workout_exercises', e), 'workout_id') as Omit<
            Workout['exercises'][number],
            'sets'
          >),
          sets: current.exercises[i]!.sets.map((x, j) => ({
            ...(without(wire('fit_workout_sets', x.row), 'workout_exercise_id') as Omit<
              Workout['exercises'][number]['sets'][number],
              'previous'
            >),
            previous: previous[i]![j] ?? null,
          })),
        })),
      };
    });
    if (!out) throw missing('workout', 'workout_not_found');
    return out;
  }

  /**
   * Creates a workout, or replaces the one with this id (a retry): never a duplicate.
   * Without `gym_id` it keeps the workout's own gym when it's a replace; a new
   * live workout (no `ended_at`) is at the active gym, and a new one logged
   * after the fact is at no gym (where it was done isn't known). An explicit
   * `gym_id` (null included) is taken as it is.
   */
  async createWorkout(
    actor: SyncActor,
    b: CreateWorkoutBody,
  ): Promise<{ workout: Workout; created: boolean }> {
    const id = b.id ?? randomUUID();
    const row = {
      id,
      routine_id: b.routine_id ?? null,
      schedule_slot: b.schedule_slot ?? null,
      title: b.title,
      notes: b.notes ?? null,
      started_at: b.started_at,
      ended_at: b.ended_at ?? null,
      local_date: b.local_date,
    };
    const created = await this.writeWorkout(actor, id, () => ({ ...row, gym_id: b.gym_id }), b.exercises);
    return { workout: await this.workout(actor, id), created };
  }

  /** Replaces the workout's exercises and sets; the workout itself stays as it is. */
  async replaceWorkoutExercises(
    actor: SyncActor,
    id: string,
    b: ReplaceWorkoutExercisesBody,
  ): Promise<Workout> {
    await this.writeWorkout(
      actor,
      id,
      (existing) => {
        if (!existing) throw missing('workout', 'workout_not_found');
        return null;
      },
      b.exercises,
    );
    return this.workout(actor, id);
  }

  /**
   * Writes a workout's row (when `meta` returns one) and its children;
   * children it no longer has are deleted. Returns whether it's new.
   */
  private async writeWorkout(
    actor: SyncActor,
    id: string,
    meta: (existing: WorkoutRow | null) => Wire | null,
    exercisesIn: CreateWorkoutBody['exercises'],
  ): Promise<boolean> {
    return this.write(actor, (tx) => this.workoutWrites(tx, actor.userId, id, meta, exercisesIn));
  }

  /** The writes for a workout's row (when `meta` returns one) and its children, read under the lock. */
  private async workoutWrites(
    tx: Tx,
    userId: string,
    id: string,
    meta: (existing: WorkoutRow | null) => Wire | null,
    exercisesIn: CreateWorkoutBody['exercises'],
  ): Promise<{ writes: Write[]; result: boolean }> {
    const existing = await this.workoutRow(tx, userId, id);
    const row = meta(existing);
    if (row && row.gym_id === undefined) {
      // Left out: see createWorkout.
      row.gym_id = existing
        ? existing.gymId
        : row.ended_at == null
          ? ((await this.activeGymRow(tx, userId, this.settingsOut(await this.settingsRow(tx, userId))))
              ?.id ?? null)
          : null;
    }
    if (row) {
      await this.checkRoutine(tx, userId, row.routine_id as string | null, existing);
      await this.checkGym(tx, userId, (row.gym_id as string | null | undefined) ?? null, existing);
    }
    const library = await this.checkExercises(
      tx,
      userId,
      exercisesIn.flatMap((e) => [e.exercise_id, ...(e.substituted_for ? [e.substituted_for] : [])]),
    );
    // Every live child of this id, even when the workout itself is new or
    // was deleted: children a phone pushed without (or after) their parent
    // are replaced too, never adopted.
    const old = await this.children(tx, userId, [id]);
    const oldExIds = old.exercises.map((e) => e.id);

    const givenEx = exercisesIn.flatMap((e) => (e.id ? [e.id] : []));
    const givenSets = exercisesIn.flatMap((e) => e.sets.flatMap((x) => (x.id ? [x.id] : [])));
    if (
      givenEx.length > 0 &&
      (
        await tx
          .select({ id: s.fitWorkoutExercises.id })
          .from(s.fitWorkoutExercises)
          .where(
            and(
              live(s.fitWorkoutExercises, userId),
              inArray(s.fitWorkoutExercises.id, givenEx),
              ne(s.fitWorkoutExercises.workoutId, id),
            ),
          )
      ).length > 0
    ) {
      throw idTaken('workout exercise');
    }
    if (
      givenSets.length > 0 &&
      (
        await tx
          .select({ id: s.fitWorkoutSets.id })
          .from(s.fitWorkoutSets)
          .where(
            and(
              live(s.fitWorkoutSets, userId),
              inArray(s.fitWorkoutSets.id, givenSets),
              oldExIds.length > 0 ? notInArray(s.fitWorkoutSets.workoutExerciseId, oldExIds) : undefined,
            ),
          )
      ).length > 0
    ) {
      throw idTaken('workout set');
    }

    const out: Write[] = row ? [upsert('fit_workouts', row, existing ? 'update' : 'insert')] : [];
    const keepEx = new Set<string>();
    const keepSets = new Set<string>();
    for (const [i, e] of exercisesIn.entries()) {
      const eid = e.id ?? randomUUID();
      keepEx.add(eid);
      out.push(
        upsert('fit_workout_exercises', {
          id: eid,
          workout_id: id,
          exercise_id: e.exercise_id,
          exercise_title: e.exercise_title ?? library.get(e.exercise_id)!.title,
          substituted_for: e.substituted_for ?? null,
          position: i,
          superset_group: e.superset_group ?? null,
          notes: e.notes ?? null,
        }),
      );
      for (const [j, x] of e.sets.entries()) {
        const sid = x.id ?? randomUUID();
        keepSets.add(sid);
        out.push(
          upsert('fit_workout_sets', {
            id: sid,
            workout_exercise_id: eid,
            position: j,
            type: x.type,
            weight_kg: x.weight_kg ?? null,
            reps: x.reps ?? null,
            duration_s: x.duration_s ?? null,
            distance_m: x.distance_m ?? null,
            rpe: x.rpe ?? null,
            rir: x.rir ?? null,
            custom_metric: x.custom_metric ?? null,
            completed_at: x.completed_at ?? null,
            target_weight_kg: x.target_weight_kg ?? null,
            target_reps: x.target_reps ?? null,
            target_reason: x.target_reason ?? null,
          }),
        );
      }
    }
    for (const x of old.sets) if (!keepSets.has(x.id)) out.push(remove('fit_workout_sets', x.id));
    for (const e of oldExIds) if (!keepEx.has(e)) out.push(remove('fit_workout_exercises', e));
    return { writes: out, result: !existing };
  }

  /**
   * Throws 422 unless a workout's routine is one of the account's live
   * routines. Checked only when REST sets or changes it: a routine deleted
   * since the workout was logged stays its routine_id (and sync never checks).
   */
  private async checkRoutine(tx: Tx, userId: string, routineId: string | null, existing: WorkoutRow | null) {
    if (routineId === null || routineId === existing?.routineId) return;
    if (!(await this.routineRow(tx, userId, routineId))) {
      throw invalid('routine_not_found', `No routine ${routineId}`);
    }
  }

  /** Throws 422 unless a workout's gym is one of the account's live gyms (checked only when REST sets or changes it). */
  private async checkGym(tx: Tx, userId: string, gymId: string | null, existing: WorkoutRow | null) {
    if (gymId === null || gymId === existing?.gymId) return;
    if (!(await this.gymRow(tx, userId, gymId))) throw invalid('gym_not_found', `No gym ${gymId}`);
  }

  async updateWorkout(actor: SyncActor, id: string, b: UpdateWorkoutBody): Promise<Workout> {
    return this.editWorkout(actor, id, b);
  }

  /**
   * Changes a workout's fields and, with `exercisesIn`, replaces its
   * exercises and sets, in one transaction: a bad change saves nothing. The
   * new exercises and sets line up with the old ones (`lineUp`), which keeps
   * their ids, snapshots, targets and completion times.
   */
  async editWorkout(
    actor: SyncActor,
    id: string,
    b: UpdateWorkoutBody,
    exercisesIn?: CreateWorkoutBody['exercises'],
  ): Promise<Workout> {
    const userId = actor.userId;
    await this.write(actor, async (tx) => {
      const row = await this.workoutRow(tx, userId, id);
      if (!row) throw missing('workout', 'workout_not_found');
      const changes = definedOnly(b);
      const next = { ...wire('fit_workouts', row), ...changes };
      if (next.ended_at != null && Date.parse(String(next.ended_at)) < Date.parse(String(next.started_at))) {
        throw invalid('invalid_change', 'ended_at is before started_at');
      }
      const changed = Object.keys(changes).length > 0;
      if (!exercisesIn) {
        await this.checkRoutine(tx, userId, next.routine_id as string | null, row);
        await this.checkGym(tx, userId, (next.gym_id as string | null | undefined) ?? null, row);
        return { writes: [upsert('fit_workouts', next, 'update')], result: undefined };
      }
      const exercises = await this.lineUp(tx, userId, id, exercisesIn);
      const { writes } = await this.workoutWrites(tx, userId, id, () => (changed ? next : null), exercises);
      return { writes, result: undefined };
    });
    return this.workout(actor, id);
  }

  /**
   * Lines replacement exercises and sets up with the workout's current ones,
   * by id when given, else by position (an exercise only when it's the same
   * exercise), and carries over what the replacement leaves out: row ids, the
   * exercise's title and substitution snapshots, and each set's targets,
   * custom metric and completion time.
   */
  private async lineUp(
    tx: Tx,
    userId: string,
    id: string,
    exercisesIn: CreateWorkoutBody['exercises'],
  ): Promise<CreateWorkoutBody['exercises']> {
    const old = await this.children(tx, userId, [id]);
    const oldEx = byPosition(old.exercises);
    const exById = new Map(oldEx.map((e) => [e.id, e]));
    const takenEx = new Set(exercisesIn.flatMap((e) => (e.id && exById.has(e.id) ? [e.id] : [])));
    return exercisesIn.map((e, i) => {
      let prev = e.id ? exById.get(e.id) : undefined;
      if (!e.id) {
        const p = oldEx[i];
        if (p && !takenEx.has(p.id) && p.exerciseId === e.exercise_id) {
          prev = p;
          takenEx.add(p.id);
        }
      }
      if (!prev) return e;
      const same = prev.exerciseId === e.exercise_id;
      const prevSets = byPosition(old.sets.filter((x) => x.workoutExerciseId === prev.id));
      const setById = new Map(prevSets.map((x) => [x.id, x]));
      const takenSets = new Set(e.sets.flatMap((x) => (x.id && setById.has(x.id) ? [x.id] : [])));
      return {
        ...e,
        id: prev.id,
        exercise_title: e.exercise_title ?? (same ? prev.exerciseTitle : undefined),
        substituted_for:
          e.substituted_for !== undefined ? e.substituted_for : same ? prev.substitutedFor : undefined,
        sets: e.sets.map((x, j) => {
          let p = x.id ? setById.get(x.id) : undefined;
          if (!x.id && same) {
            const q = prevSets[j];
            if (q && !takenSets.has(q.id)) {
              p = q;
              takenSets.add(q.id);
            }
          }
          if (!p) return x;
          const w = wire('fit_workout_sets', p);
          const keep = <K extends keyof typeof x>(k: K) =>
            x[k] !== undefined ? x[k] : (w[k as string] as (typeof x)[K]);
          return {
            ...x,
            id: p.id,
            custom_metric: keep('custom_metric'),
            completed_at: keep('completed_at'),
            target_weight_kg: keep('target_weight_kg'),
            target_reps: keep('target_reps'),
            target_reason: keep('target_reason'),
          };
        }),
      };
    });
  }

  /** Deletes the workout with its exercises and sets, as tombstones the phones pull. */
  async deleteWorkout(actor: SyncActor, id: string): Promise<void> {
    await this.write(actor, async (tx) => {
      if (!(await this.workoutRow(tx, actor.userId, id))) throw missing('workout', 'workout_not_found');
      const { exercises, sets } = await this.children(tx, actor.userId, [id]);
      return {
        writes: [
          remove('fit_workouts', id),
          ...exercises.map((e) => remove('fit_workout_exercises', e.id)),
          ...sets.map((x) => remove('fit_workout_sets', x.id)),
        ],
        result: undefined,
      };
    });
  }

  // ── Imports ──

  /** The whole library (catalog and the account's own, archived included), for import matching. */
  async libraryAll(actor: SyncActor): Promise<FitExercise[]> {
    return [...(await this.read(actor, (tx) => this.library(tx, actor.userId))).values()];
  }

  /**
   * One batch of an import, in one transaction under the account's sync lock
   * (the importer keeps batches small, so the lock is held briefly). Rows
   * are full synced rows whose ids the import derived, so writing a batch
   * again adds nothing: routines and workouts replace their children
   * (children they no longer list are deleted), custom exercises are added
   * only when missing (the account's edits to one stay), aliases are added
   * once, and a body measurement stays out of a date that already has one of
   * the account's own.
   */
  async importBatch(actor: SyncActor, batch: ImportBatch): Promise<ImportBatchResult> {
    const userId = actor.userId;
    const { byId: catalog } = await this.catalog.get(userId);
    return this.writeImported(actor, async (tx) => {
      const out: Write[] = [];
      const result: ImportBatchResult = {
        exercises: 0,
        aliases: 0,
        folders: 0,
        routines: 0,
        workouts: 0,
        body: 0,
        kept_body: 0,
      };

      const exerciseIds = [
        ...new Set([
          ...(batch.exercises ?? []).map((x) => String(x.id)),
          ...(batch.aliases ?? []).map((a) => a.id),
        ]),
      ];
      const existing = new Map(
        exerciseIds.length === 0
          ? []
          : (
              await tx
                .select()
                .from(s.fitExercises)
                .where(and(live(s.fitExercises, userId), inArray(s.fitExercises.id, exerciseIds)))
            ).map((r) => [r.id, r]),
      );
      for (const x of batch.exercises ?? []) {
        const had = existing.get(String(x.id));
        if (catalog.has(String(x.id))) continue;
        if (had) {
          // The import wants it again (no longer mapped away, say): it comes back, edits kept.
          if (had.archived) {
            out.push(upsert('fit_exercises', { ...wire('fit_exercises', had), archived: false }, 'update'));
            existing.set(had.id, { ...had, archived: false });
            result.exercises++;
          }
          continue;
        }
        out.push(upsert('fit_exercises', x));
        result.exercises++;
      }
      const wanted = new Map<string, string[]>();
      for (const a of batch.aliases ?? []) wanted.set(a.id, [...(wanted.get(a.id) ?? []), a.alias]);
      for (const [id, aliases] of wanted) {
        const cat = catalog.get(id) ?? null;
        const row = existing.get(id) ?? null;
        if (!cat && !row) continue;
        const own = row?.aliases ?? [];
        const known = new Set([...(cat?.aliases ?? []), ...own, cat?.title ?? row!.title].map(normalize));
        const added: string[] = [];
        for (const a of aliases) {
          if (known.has(normalize(a))) continue;
          known.add(normalize(a));
          added.push(a);
        }
        if (added.length === 0 || own.length + added.length > MAX_OWN_ALIASES) continue;
        const base: Wire = row
          ? wire('fit_exercises', row)
          : { id, notes: null, pinned_note: null, warmup_scheme: null, source: 'custom', archived: false };
        const next: Wire = { ...base, aliases: [...own, ...added] };
        if (cat) {
          Object.assign(next, {
            title: cat.title,
            type: cat.type,
            equipment: cat.equipment,
            primary_muscle: cat.primary_muscle,
            secondary_muscles: cat.secondary_muscles,
            catalog_id: id,
          });
        }
        out.push(upsert('fit_exercises', next, row ? 'update' : 'insert'));
        result.aliases += added.length;
      }

      for (const f of batch.folders ?? []) {
        out.push(upsert('fit_routine_folders', f));
        result.folders++;
      }

      const routines = batch.routines ?? [];
      if (routines.length > 0) {
        const oldEx = await tx
          .select({ id: s.fitRoutineExercises.id })
          .from(s.fitRoutineExercises)
          .where(
            and(
              live(s.fitRoutineExercises, userId),
              inArray(
                s.fitRoutineExercises.routineId,
                routines.map((r) => String(r.row.id)),
              ),
            ),
          );
        const oldSets =
          oldEx.length === 0
            ? []
            : await tx
                .select({ id: s.fitRoutineSets.id })
                .from(s.fitRoutineSets)
                .where(
                  and(
                    live(s.fitRoutineSets, userId),
                    inArray(
                      s.fitRoutineSets.routineExerciseId,
                      oldEx.map((e) => e.id),
                    ),
                  ),
                );
        out.push(
          ...nestedWrites(routines, oldEx, oldSets, [
            'fit_routines',
            'fit_routine_exercises',
            'fit_routine_sets',
          ]),
        );
        result.routines += routines.length;
      }

      const workouts = batch.workouts ?? [];
      if (workouts.length > 0) {
        const old = await this.children(
          tx,
          userId,
          workouts.map((w) => String(w.row.id)),
        );
        out.push(
          ...nestedWrites(workouts, old.exercises, old.sets, [
            'fit_workouts',
            'fit_workout_exercises',
            'fit_workout_sets',
          ]),
        );
        result.workouts += workouts.length;
      }

      const body = batch.body ?? [];
      if (body.length > 0) {
        const b = s.fitBodyMeasurements;
        const rows = await tx
          .select({ id: b.id, date: b.date })
          .from(b)
          .where(
            and(
              live(b, userId),
              inArray(
                b.date,
                body.map((x) => String(x.date)),
              ),
            ),
          );
        for (const x of body) {
          if (rows.some((r) => r.date === x.date && r.id !== x.id)) {
            result.kept_body++;
            continue;
          }
          out.push(upsert('fit_body_measurements', x));
          result.body++;
        }
      }
      return { writes: out, result };
    });
  }

  /**
   * After an import mapped its exercises elsewhere: archives the custom
   * exercises an earlier import made for them (`source` other than `custom`)
   * that no live workout or routine uses any more, so the next import
   * doesn't match them by id. Returns how many it archived.
   */
  async archiveUnusedImported(actor: SyncActor, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const userId = actor.userId;
    const { byId: catalog } = await this.catalog.get(userId);
    return this.write(actor, async (tx) => {
      const rows = (
        await tx
          .select()
          .from(s.fitExercises)
          .where(and(live(s.fitExercises, userId), inArray(s.fitExercises.id, ids)))
      ).filter((r) => !catalog.has(r.id) && !r.archived && r.source !== 'custom');
      if (rows.length === 0) return { writes: [], result: 0 };
      const candidates = rows.map((r) => r.id);
      const we = s.fitWorkoutExercises;
      const re = s.fitRoutineExercises;
      const used = new Set<string>();
      for (const r of await tx
        .select({ a: we.exerciseId, b: we.substitutedFor })
        .from(we)
        .where(
          and(
            live(we, userId),
            or(inArray(we.exerciseId, candidates), inArray(we.substitutedFor, candidates)),
          ),
        )) {
        used.add(r.a);
        if (r.b) used.add(r.b);
      }
      for (const r of await tx
        .select({ a: re.exerciseId, alternates: re.alternates })
        .from(re)
        .where(
          and(
            live(re, userId),
            or(inArray(re.exerciseId, candidates), arrayOverlaps(re.alternates, candidates)),
          ),
        )) {
        used.add(r.a);
        for (const a of r.alternates) used.add(a);
      }
      const writes = rows
        .filter((r) => !used.has(r.id))
        .map((r) => upsert('fit_exercises', { ...wire('fit_exercises', r), archived: true }, 'update'));
      return { writes, result: writes.length };
    });
  }

  // ── Body measurements ──
  //
  // One per date over REST. Sync can't promise that (two offline phones may
  // each add one for the same day), so readers take a date's most recently
  // changed row, and a REST write to a date folds the others into it.

  /** Live rows for the dates, the one that counts first within each date. */
  private async bodyRows(tx: Tx, userId: string, where: SQL | undefined): Promise<BodyRow[]> {
    const b = s.fitBodyMeasurements;
    return tx
      .select()
      .from(b)
      .where(and(live(b, userId), where))
      .orderBy(asc(b.date), desc(b.changedAt), sql`${b.id} collate "C" desc`);
  }

  async bodyMeasurements(actor: SyncActor, from?: string, to?: string): Promise<BodyMeasurement[]> {
    const b = s.fitBodyMeasurements;
    const rows = await this.read(actor, (tx) =>
      this.bodyRows(
        tx,
        actor.userId,
        and(from ? gte(b.date, from) : undefined, to ? lte(b.date, to) : undefined),
      ),
    );
    const seen = new Set<string>();
    return rows
      .filter((r) => !seen.has(r.date) && seen.add(r.date))
      .map((r) => wire('fit_body_measurements', r) as BodyMeasurement);
  }

  async bodyMeasurement(actor: SyncActor, date: string): Promise<BodyMeasurement> {
    const [row] = await this.read(actor, (tx) =>
      this.bodyRows(tx, actor.userId, eq(s.fitBodyMeasurements.date, date)),
    );
    if (!row) throw missing('measurement', 'measurement_not_found');
    return wire('fit_body_measurements', row) as BodyMeasurement;
  }

  /** Sets the day's measurement (values left out are cleared). Returns whether it's new. */
  async putBodyMeasurement(
    actor: SyncActor,
    date: string,
    b: PutBodyMeasurementBody,
  ): Promise<{ measurement: BodyMeasurement; created: boolean }> {
    const { id: wanted, ...values } = b;
    const created = await this.write(actor, async (tx) => {
      const rows = await this.bodyRows(tx, actor.userId, eq(s.fitBodyMeasurements.date, date));
      const keep = rows[0];
      if (!keep && wanted !== undefined) {
        const clash = await tx
          .select({ id: s.fitBodyMeasurements.id })
          .from(s.fitBodyMeasurements)
          .where(
            and(
              live(s.fitBodyMeasurements, actor.userId),
              eq(s.fitBodyMeasurements.id, wanted),
              ne(s.fitBodyMeasurements.date, date),
            ),
          );
        if (clash.length > 0) throw idTaken('measurement');
      }
      const empty = Object.fromEntries(
        Object.keys(wire('fit_body_measurements', {})).map((k) => [k, null]),
      ) as Wire;
      const row = { ...empty, ...values, id: keep?.id ?? wanted ?? randomUUID(), date };
      return { writes: bodyWrites(rows, row), result: !keep };
    });
    return { measurement: await this.bodyMeasurement(actor, date), created };
  }

  /** Changes the values given; null clears one. Clearing them all is 422 (DELETE removes it). */
  async updateBodyMeasurement(
    actor: SyncActor,
    date: string,
    b: UpdateBodyMeasurementBody,
  ): Promise<BodyMeasurement> {
    await this.write(actor, async (tx) => {
      const rows = await this.bodyRows(tx, actor.userId, eq(s.fitBodyMeasurements.date, date));
      if (rows.length === 0) throw missing('measurement', 'measurement_not_found');
      const row = { ...wire('fit_body_measurements', rows[0]!), ...definedOnly(b) };
      if (!hasMeasurementValue(row)) {
        throw invalid('no_values', 'That would clear every value; delete the measurement instead');
      }
      return { writes: bodyWrites(rows, row), result: undefined };
    });
    return this.bodyMeasurement(actor, date);
  }

  /** Deletes the date's measurement (every row of that date). */
  async deleteBodyMeasurement(actor: SyncActor, date: string): Promise<void> {
    await this.write(actor, async (tx) => {
      const rows = await this.bodyRows(tx, actor.userId, eq(s.fitBodyMeasurements.date, date));
      if (rows.length === 0) throw missing('measurement', 'measurement_not_found');
      return { writes: rows.map((r) => remove('fit_body_measurements', r.id)), result: undefined };
    });
  }

  // ── Settings ──
  //
  // One row per account (id `me`); an account without one has the defaults.

  private async settingsRow(tx: Tx, userId: string): Promise<SettingsRow | null> {
    const [row] = await tx
      .select()
      .from(s.fitSettings)
      .where(and(live(s.fitSettings, userId), eq(s.fitSettings.id, 'me')));
    return row ?? null;
  }

  /** The settings with the defaults filled in; every known module listed. */
  private settingsOut(row: SettingsRow | null): FitnessSettings {
    const defaults = { ...DEFAULT_FITNESS_SETTINGS, modules: { ...DEFAULT_FITNESS_SETTINGS.modules } };
    if (!row) return defaults;
    const { id: _, ...rest } = wire('fit_settings', row) as FitnessRow<'fit_settings'>;
    return { ...rest, modules: { ...defaults.modules, ...rest.modules } };
  }

  async settings(actor: SyncActor): Promise<FitnessSettings> {
    return this.settingsOut(await this.read(actor, (tx) => this.settingsRow(tx, actor.userId)));
  }

  /** Changes the settings given; `modules` merges (the modules named change, the rest stay). */
  async updateSettings(actor: SyncActor, b: UpdateFitnessSettingsBody): Promise<FitnessSettings> {
    await this.write(actor, async (tx) => {
      const row = await this.settingsRow(tx, actor.userId);
      const base = this.settingsOut(row);
      const next = {
        ...base,
        ...definedOnly(b),
        modules: { ...base.modules, ...b.modules },
        id: 'me',
      } as FitnessRow<'fit_settings'>;
      if (
        next.goal_weight_min_kg !== null &&
        next.goal_weight_max_kg !== null &&
        next.goal_weight_min_kg > next.goal_weight_max_kg
      ) {
        throw invalid('invalid_change', 'goal_weight_min_kg is more than goal_weight_max_kg');
      }
      const gymId = next.active_gym_id ?? null;
      if (gymId !== null && gymId !== base.active_gym_id && !(await this.gymRow(tx, actor.userId, gymId))) {
        throw invalid('gym_not_found', `No gym ${gymId}`);
      }
      return { writes: [upsert('fit_settings', next, row ? 'update' : 'insert')], result: undefined };
    });
    return this.settings(actor);
  }

  // ── Gyms (F7) ──
  //
  // A gym is one synced row (fit_gyms) holding its equipment in its own unit.
  // The active one is the settings' active_gym_id; an id that no longer names
  // a live gym counts as none.

  private async gymRow(tx: Tx, userId: string, id: string): Promise<GymRow | null> {
    const [row] = await tx
      .select()
      .from(s.fitGyms)
      .where(and(live(s.fitGyms, userId), eq(s.fitGyms.id, id)));
    return row ?? null;
  }

  private async activeGymRow(
    tx: Tx,
    userId: string,
    settings: Pick<FitnessSettings, 'active_gym_id'>,
  ): Promise<GymRow | null> {
    return settings.active_gym_id ? this.gymRow(tx, userId, settings.active_gym_id) : null;
  }

  async gyms(actor: SyncActor): Promise<GymList> {
    return this.read(actor, async (tx) => {
      const rows = await tx
        .select()
        .from(s.fitGyms)
        .where(live(s.fitGyms, actor.userId))
        .orderBy(asc(s.fitGyms.name), sql`${s.fitGyms.id} collate "C"`);
      const settings = this.settingsOut(await this.settingsRow(tx, actor.userId));
      const active = settings.active_gym_id ?? null;
      return {
        gyms: rows.map((r) => wire('fit_gyms', r) as GymOut),
        active_gym_id: active !== null && rows.some((r) => r.id === active) ? active : null,
      };
    });
  }

  async gym(actor: SyncActor, id: string): Promise<GymOut> {
    const row = await this.read(actor, (tx) => this.gymRow(tx, actor.userId, id));
    if (!row) throw missing('gym', 'gym_not_found');
    return wire('fit_gyms', row) as GymOut;
  }

  /**
   * Creates a gym, or replaces the one with this id (`replace`: it must
   * exist). `active: true` makes it the active gym; `false` stops it being
   * the active one.
   */
  async saveGym(
    actor: SyncActor,
    id: string | undefined,
    b: CreateGymBody | PutGymBody,
    mustExist: boolean,
  ): Promise<{ gym: GymOut; created: boolean }> {
    const gymId = id ?? randomUUID();
    const created = await this.write(actor, async (tx) => {
      const existing = await this.gymRow(tx, actor.userId, gymId);
      if (mustExist && !existing) throw missing('gym', 'gym_not_found');
      const row = {
        id: gymId,
        name: b.name,
        unit: b.unit,
        bars: b.bars,
        plates: b.plates,
        dumbbells: b.dumbbells,
        kettlebells: b.kettlebells,
        machines: b.machines.map((m) => ({ ...m, id: m.id ?? randomUUID() })),
        notes: b.notes,
      };
      const writes: Write[] = [upsert('fit_gyms', row, existing ? 'update' : 'insert')];
      const settingsRow = await this.settingsRow(tx, actor.userId);
      const settings = this.settingsOut(settingsRow);
      const isActive = settings.active_gym_id === gymId;
      if (b.active !== undefined && b.active !== isActive) {
        writes.push(
          upsert(
            'fit_settings',
            { ...settings, id: 'me', active_gym_id: b.active ? gymId : null },
            settingsRow ? 'update' : 'insert',
          ),
        );
      }
      return { writes, result: !existing };
    });
    return { gym: await this.gym(actor, gymId), created };
  }

  /** Deletes a gym; when it was the active one, no gym is. Workouts keep its id. */
  async deleteGym(actor: SyncActor, id: string): Promise<void> {
    await this.write(actor, async (tx) => {
      if (!(await this.gymRow(tx, actor.userId, id))) throw missing('gym', 'gym_not_found');
      const writes: Write[] = [remove('fit_gyms', id)];
      const settingsRow = await this.settingsRow(tx, actor.userId);
      const settings = this.settingsOut(settingsRow);
      if (settingsRow && settings.active_gym_id === id) {
        writes.push(upsert('fit_settings', { ...settings, id: 'me', active_gym_id: null }, 'update'));
      }
      return { writes, result: undefined };
    });
  }

  /**
   * Plate math (`plates.ts`): how a gym (the active one unless given) loads
   * a weight for an exercise or a kind of equipment, and the closest loads
   * either side.
   */
  async plateMath(actor: SyncActor, q: PlatesQuery): Promise<PlateMathOut> {
    return this.read(actor, async (tx) => {
      const userId = actor.userId;
      const row = q.gym_id
        ? await this.gymRow(tx, userId, q.gym_id)
        : await this.activeGymRow(tx, userId, this.settingsOut(await this.settingsRow(tx, userId)));
      if (!row) {
        throw q.gym_id
          ? missing('gym', 'gym_not_found')
          : invalid('no_active_gym', 'No active gym: pass gym_id, or set active_gym_id in the settings');
      }
      let equipment = q.equipment ?? 'barbell';
      if (q.exercise_id) {
        const ex = (await this.library(tx, userId, [q.exercise_id])).get(q.exercise_id);
        if (!ex) throw missing('exercise', 'exercise_not_found');
        equipment = q.equipment ?? ex.equipment;
      }
      const gym = gymOfRow(row);
      const unit = q.unit ?? gym.unit;
      const kg = displayToKg(q.weight, unit);
      const loader = gymLoader(gym, { equipment, exercise_id: q.exercise_id ?? null });
      const load = loader?.load(kg, q.policy) ?? null;
      const out = (l: PlateLoad | null) => (l ? { ...l, text: formatLoad(l) } : null);
      return {
        gym_id: row.id,
        gym_name: row.name,
        target: Number(kgToDisplay(kg, gym.unit).toFixed(4)),
        unit: gym.unit,
        load: out(load),
        lighter: out(load && loader!.below(load.weight_kg)),
        heavier: out(load && loader!.above(load.weight_kg)),
      };
    });
  }

  // ── Schedule ──
  //
  // The active schedule (a weekly or rotation plan) and its moves. Sync can
  // leave more than one row active (two offline phones); the most recently
  // changed one counts, and a REST PUT deactivates the others.

  private async activeSchedules(tx: Tx, userId: string): Promise<ScheduleRow[]> {
    const t = s.fitSchedule;
    return tx
      .select()
      .from(t)
      .where(and(live(t, userId), eq(t.active, true)))
      .orderBy(desc(t.changedAt), sql`${t.id} collate "C" desc`);
  }

  /** Every live move, by from_date, then oldest change first (so the last one for a day wins). */
  private async moveRows(tx: Tx, userId: string) {
    const m = s.fitScheduleMoves;
    return tx
      .select()
      .from(m)
      .where(live(m, userId))
      .orderBy(asc(m.fromDate), asc(m.changedAt), sql`${m.id} collate "C"`);
  }

  async schedule(actor: SyncActor): Promise<ScheduleView> {
    return this.read(actor, async (tx) => {
      const [active] = await this.activeSchedules(tx, actor.userId);
      return {
        schedule: active ? (wire('fit_schedule', active) as Schedule) : null,
        moves: (await this.moveRows(tx, actor.userId)).map(
          (m) => wire('fit_schedule_moves', m) as ScheduleMove,
        ),
      };
    });
  }

  /** Replaces the active schedule; its routines must be the account's live routines. */
  async putSchedule(actor: SyncActor, b: PutScheduleBody): Promise<ScheduleView> {
    const userId = actor.userId;
    await this.write(actor, async (tx) => {
      const active = await this.activeSchedules(tx, userId);
      const routineIds = [...new Set(b.slots.flatMap((x) => (x.routine_id ? [x.routine_id] : [])))];
      if (routineIds.length > 0) {
        const found = new Set(
          (
            await tx
              .select({ id: s.fitRoutines.id })
              .from(s.fitRoutines)
              .where(and(live(s.fitRoutines, userId), inArray(s.fitRoutines.id, routineIds)))
          ).map((r) => r.id),
        );
        const unknown = routineIds.find((id) => !found.has(id));
        if (unknown) throw invalid('routine_not_found', `No routine ${unknown}`);
      }
      const id = b.id ?? active[0]?.id ?? randomUUID();
      const [existing] = await tx
        .select({ id: s.fitSchedule.id })
        .from(s.fitSchedule)
        .where(and(live(s.fitSchedule, userId), eq(s.fitSchedule.id, id)));
      const slots = [...b.slots].sort((x, y) => x.slot - y.slot);
      return {
        writes: [
          upsert(
            'fit_schedule',
            { id, mode: b.mode, week_start: b.week_start, slots, active: true },
            existing ? 'update' : 'insert',
          ),
          ...active
            .filter((r) => r.id !== id)
            .map((r) => upsert('fit_schedule', { ...wire('fit_schedule', r), active: false }, 'update')),
        ],
        result: undefined,
      };
    });
    return this.schedule(actor);
  }

  /** Moves one day's session to another day; the same id again replaces that move. */
  async createMove(
    actor: SyncActor,
    b: CreateScheduleMoveBody,
  ): Promise<{ move: ScheduleMove; created: boolean }> {
    const id = b.id ?? randomUUID();
    const move = { id, from_date: b.from_date, to_date: b.to_date };
    const created = await this.write(actor, async (tx) => {
      const [existing] = await tx
        .select({ id: s.fitScheduleMoves.id })
        .from(s.fitScheduleMoves)
        .where(and(live(s.fitScheduleMoves, actor.userId), eq(s.fitScheduleMoves.id, id)));
      return {
        writes: [upsert('fit_schedule_moves', move, existing ? 'update' : 'insert')],
        result: !existing,
      };
    });
    return { move, created };
  }

  async deleteMove(actor: SyncActor, id: string): Promise<void> {
    await this.write(actor, async (tx) => {
      const [existing] = await tx
        .select({ id: s.fitScheduleMoves.id })
        .from(s.fitScheduleMoves)
        .where(and(live(s.fitScheduleMoves, actor.userId), eq(s.fitScheduleMoves.id, id)));
      if (!existing) throw missing('move', 'move_not_found');
      return { writes: [remove('fit_schedule_moves', id)], result: undefined };
    });
  }

  /**
   * The next scheduled session from `today` (the caller's local date), moves
   * applied (`schedule.ts`). A slot whose routine was deleted counts as a
   * rest day.
   */
  async nextSession(actor: SyncActor, today: string): Promise<ScheduledSessionOut | null> {
    const userId = actor.userId;
    return this.read(actor, async (tx) => {
      const [active] = await this.activeSchedules(tx, userId);
      if (!active) return null;
      const ids = [...new Set(active.slots.flatMap((x) => (x.routine_id ? [x.routine_id] : [])))];
      const titles = new Map(
        ids.length === 0
          ? []
          : (
              await tx
                .select({ id: s.fitRoutines.id, title: s.fitRoutines.title })
                .from(s.fitRoutines)
                .where(and(live(s.fitRoutines, userId), inArray(s.fitRoutines.id, ids)))
            ).map((r) => [r.id, r.title] as const),
      );
      const w = s.fitWorkouts;
      const workouts =
        titles.size === 0
          ? []
          : await tx
              .select({
                local_date: w.localDate,
                started_at: w.startedAt,
                routine_id: w.routineId,
                schedule_slot: w.scheduleSlot,
              })
              .from(w)
              .where(
                and(
                  live(w, userId),
                  inArray(w.routineId, [...titles.keys()]),
                  lte(w.localDate, addDays(today, SCHEDULE_HORIZON_DAYS)),
                ),
              )
              .orderBy(desc(w.localDate), desc(instant(w.startedAt)))
              .limit(SCHEDULE_WORKOUTS);
      const moves = await this.moveRows(tx, userId);
      const next = nextSession({
        schedule: {
          mode: active.mode as Schedule['mode'],
          slots: active.slots.map((x) => ({
            slot: x.slot,
            routine_id: x.routine_id && titles.has(x.routine_id) ? x.routine_id : null,
          })),
        },
        moves: moves.map((m) => ({ from_date: m.fromDate, to_date: m.toDate })),
        workouts,
        today,
      });
      return next ? { ...next, routine_title: titles.get(next.routine_id)! } : null;
    });
  }

  // ── Starting a routine ──

  /**
   * A routine's session plan: its exercises and sets, each set with a target
   * and its reason from the progression engine (`progression.ts`), from the
   * exercises' recent completed sessions before `before` and the account's
   * units and rounding step.
   */
  private async planFor(
    tx: Tx,
    userId: string,
    routine: Routine,
    before?: { id: string; started_at: string },
  ): Promise<SessionPlan> {
    const settings = this.settingsOut(await this.settingsRow(tx, userId));
    const activeGym = await this.activeGymRow(tx, userId, settings);
    const prefs = {
      unit: settings.unit_weight,
      step: { step: settings.weight_step, stepUnit: settings.weight_step_unit },
      gym: activeGym ? gymOfRow(activeGym) : null,
    };
    const exIds = [...new Set(routine.exercises.map((e) => e.exercise_id))];
    const library = await this.library(tx, userId, exIds);
    const recent =
      exIds.length === 0
        ? []
        : (
            await tx.execute<{ id: string }>(sql`
              select distinct r.workout_id as id from (
                select w.id as workout_id, row_number() over (
                  partition by we.exercise_id
                  order by w.started_at::timestamptz desc, w.id collate "C" desc
                ) as n
                from ${s.fitWorkouts} w
                join ${s.fitWorkoutExercises} we
                  on we.user_id = w.user_id and we.workout_id = w.id and we.deleted_at is null
                where w.user_id = ${userId} and w.deleted_at is null and w.ended_at is not null
                  and we.exercise_id = any(${sql.param(exIds)}::text[])
                  ${
                    before
                      ? sql`and (w.started_at::timestamptz, w.id collate "C") < (${before.started_at}::timestamptz, ${before.id} collate "C")`
                      : sql``
                  }
              ) r where r.n <= ${PROGRESSION_LOOKBACK}
            `)
          ).rows.map((r) => r.id);
    const history = await loadLoggedWorkouts(tx, userId, {
      workoutIds: recent,
      exerciseIds: exIds,
      targets: true,
    });
    return {
      routine_id: routine.id,
      title: routine.title,
      unit: prefs.unit,
      gym_id: activeGym?.id ?? null,
      exercises: routine.exercises.map((e) => {
        const targets = progressionTargets({
          routineExercise: e,
          routineSets: e.sets,
          history,
          prefs,
          equipment: library.get(e.exercise_id)?.equipment ?? null,
          before,
        });
        return {
          exercise_id: e.exercise_id,
          exercise_title: library.get(e.exercise_id)?.title ?? null,
          superset_group: e.superset_group,
          rest_seconds: e.rest_seconds,
          notes: e.notes,
          progression: e.progression,
          sets: e.sets.map((x, j) => ({ type: x.type, ...targets[j]! })),
        };
      }),
    };
  }

  /** The session plan for a routine as of now, without starting it (for MCP and previews). */
  async sessionPlan(actor: SyncActor, routineId: string): Promise<SessionPlan> {
    return this.read(actor, async (tx) => {
      const row = await this.routineRow(tx, actor.userId, routineId);
      if (!row) throw missing('routine', 'routine_not_found');
      const [routine] = await this.routinesOut(tx, actor.userId, [row]);
      return this.planFor(tx, actor.userId, routine!);
    });
  }

  /**
   * Starts a live workout from a routine: its exercises and sets, each set
   * empty with its target and reason, so the phone (or the web) fills them
   * in. Idempotent by the client's workout id: starting again with it
   * returns that workout as it now is (200), never a second one.
   */
  async startRoutine(
    actor: SyncActor,
    routineId: string,
    b: StartRoutineBody,
  ): Promise<{ workout: Workout; created: boolean }> {
    const userId = actor.userId;
    const startedAt = b.started_at ?? this.clock().toISOString();
    const created = await this.write(actor, async (tx) => {
      const existing = await this.workoutRow(tx, userId, b.id);
      if (existing) {
        if (existing.routineId !== routineId) throw idTaken('workout');
        return { writes: [], result: false };
      }
      const row = await this.routineRow(tx, userId, routineId);
      if (!row) throw missing('routine', 'routine_not_found');
      const [routine] = await this.routinesOut(tx, userId, [row]);
      const plan = await this.planFor(tx, userId, routine!, { id: b.id, started_at: startedAt });
      const exercises: CreateWorkoutBody['exercises'] = plan.exercises.map((e) => ({
        exercise_id: e.exercise_id,
        superset_group: e.superset_group,
        notes: e.notes,
        sets:
          e.sets.length === 0
            ? [{ type: 'normal' as const }]
            : e.sets.map((x) => ({
                type: x.type,
                target_weight_kg: x.weight_kg,
                target_reps: x.reps,
                target_reason: x.reason,
              })),
      }));
      return this.workoutWrites(
        tx,
        userId,
        b.id,
        () => ({
          id: b.id,
          routine_id: routineId,
          schedule_slot: scheduleSlotText(b.schedule_slot),
          title: b.title ?? routine!.title,
          notes: null,
          started_at: startedAt,
          ended_at: null,
          local_date: b.local_date,
          gym_id: plan.gym_id,
        }),
        exercises,
      );
    });
    return { workout: await this.workout(actor, b.id), created };
  }

  /**
   * What logging a workout would do, without saving it: its volume and the
   * records it would set against every workout before it (by start), and
   * whether its id is already taken (saving would then replace that workout).
   */
  async previewWorkout(
    actor: SyncActor,
    b: CreateWorkoutBody,
  ): Promise<{ id: string; replaces: boolean; volume_kg: number; prs: WorkoutPr[] }> {
    const id = b.id ?? randomUUID();
    const userId = actor.userId;
    return this.read(actor, async (tx) => {
      const library = await this.checkExercises(
        tx,
        userId,
        b.exercises.flatMap((e) => [e.exercise_id, ...(e.substituted_for ? [e.substituted_for] : [])]),
      );
      const replaces = (await this.workoutRow(tx, userId, id)) !== null;
      const hypothetical: LoggedWorkout = {
        id,
        title: b.title,
        started_at: b.started_at,
        ended_at: b.ended_at ?? null,
        local_date: b.local_date,
        exercises: b.exercises.map((e, i) => ({
          exercise_id: e.exercise_id,
          title: e.exercise_title ?? library.get(e.exercise_id)!.title,
          position: i,
          sets: e.sets.map((x, j) => ({
            id: x.id ?? `preview-${i}-${j}`,
            position: j,
            type: x.type,
            weight_kg: x.weight_kg ?? null,
            reps: x.reps ?? null,
            duration_s: x.duration_s ?? null,
            distance_m: x.distance_m ?? null,
          })),
        })),
      };
      const { ctx, prs } = await this.windowRecords(tx, userId, [hypothetical], {
        startedAt: b.started_at,
        id,
      });
      return {
        id,
        replaces,
        volume_kg: workoutTotals(hypothetical, ctx).volume_kg,
        prs: prs.get(id) ?? [],
      };
    });
  }
}

/** How many completed sessions per exercise the progression engine looks back on (stall limits go up to 20). */
const PROGRESSION_LOOKBACK = 21;
/** The most workouts `nextSession` reads (rotations only need the latest). */
const SCHEDULE_WORKOUTS = 500;

/** A routine's session plan: targets with reasons, nothing saved. */
export interface SessionPlan {
  routine_id: string;
  title: string;
  /** The account's weight unit, which the reasons use. */
  unit: WeightUnit;
  /** The active gym the targets were rounded for; null: the rounding step. */
  gym_id: string | null;
  exercises: {
    exercise_id: string;
    /** Null when the exercise is no longer in the library. */
    exercise_title: string | null;
    superset_group: number | null;
    rest_seconds: number | null;
    notes: string | null;
    progression: Progression | null;
    sets: ({ type: SetType } & SetTarget)[];
  }[];
}

/** A gym row as plate math reads it. */
const gymOfRow = (row: GymRow): Gym => gymOf({ ...row, unit: row.unit as WeightUnit });

/** Writes the date's row and deletes any other rows of that date. */
function bodyWrites(rows: BodyRow[], row: Wire): Write[] {
  return [
    upsert('fit_body_measurements', row, rows.some((r) => r.id === row.id) ? 'update' : 'insert'),
    ...rows.filter((r) => r.id !== row.id).map((r) => remove('fit_body_measurements', r.id)),
  ];
}

/** The first catalog field a PATCH on a catalog exercise gives a different value for. */
function catalogFieldChanged(cat: CatalogExercise, b: UpdateExerciseBody): string | null {
  const same = (a: readonly string[], c: readonly string[]) =>
    a.length === c.length && [...a].sort().join('\0') === [...c].sort().join('\0');
  if (b.title !== undefined && b.title !== cat.title) return 'title';
  if (b.type !== undefined && b.type !== cat.type) return 'type';
  if (b.equipment !== undefined && b.equipment !== cat.equipment) return 'equipment';
  if (b.primary_muscle !== undefined && b.primary_muscle !== cat.primary_muscle) return 'primary_muscle';
  if (b.secondary_muscles !== undefined && !same(b.secondary_muscles, cat.secondary_muscles)) {
    return 'secondary_muscles';
  }
  return null;
}

export interface ImportNested {
  row: Wire;
  exercises: { row: Wire; sets: Wire[] }[];
}

/** One import batch: full synced rows, with the ids the import derived. */
export interface ImportBatch {
  /** New custom exercises; one the account already has (live) is left as it is. */
  exercises?: Wire[];
  /** Names to add to library exercises (a catalog one gets the account's override). */
  aliases?: { id: string; alias: string }[];
  folders?: Wire[];
  routines?: ImportNested[];
  workouts?: ImportNested[];
  body?: Wire[];
}

export interface ImportBatchResult {
  exercises: number;
  aliases: number;
  folders: number;
  routines: number;
  workouts: number;
  body: number;
  /** Body measurements not written: the date already has one of the account's own. */
  kept_body: number;
}

/** Upserts parents and their children, and deletes the parents' old children they no longer list. */
function nestedWrites(
  parents: ImportNested[],
  oldExercises: { id: string }[],
  oldSets: { id: string }[],
  [parentTable, exerciseTable, setTable]: [FitnessTable, FitnessTable, FitnessTable],
): Write[] {
  const out: Write[] = [];
  const keepEx = new Set<string>();
  const keepSets = new Set<string>();
  for (const p of parents) {
    out.push(upsert(parentTable, p.row));
    for (const e of p.exercises) {
      keepEx.add(String(e.row.id));
      out.push(upsert(exerciseTable, e.row));
      for (const x of e.sets) {
        keepSets.add(String(x.id));
        out.push(upsert(setTable, x));
      }
    }
  }
  for (const x of oldSets) if (!keepSets.has(x.id)) out.push(remove(setTable, x.id));
  for (const e of oldExercises) if (!keepEx.has(e.id)) out.push(remove(exerciseTable, e.id));
  return out;
}

/** The fields a PATCH body gives (undefined means "leave it"; null clears). */
function definedOnly(b: object): Wire {
  return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined));
}
