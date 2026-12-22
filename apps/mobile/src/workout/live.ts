import type {
  FitnessTable,
  LoggedWorkout,
  PreviousSet,
  RecordBests,
  StatsContext,
  WorkoutPr,
} from '@macrotracker/shared';
import type { Timers } from '../sync/engine';
import type { LocalWrite, WireRow } from '../sync/types';
import {
  type LivePrs,
  groupWorkouts,
  libraryContext,
  livePrs,
  liveTotals,
  previousBySet,
  priorBests,
} from './derive';
import type { KeyValue } from './kv';
import { KV } from './kv';
import {
  type CatalogCache,
  buildLibrary,
  cachedCatalog,
  customExerciseRow,
  pinnedNoteWrite,
  type NewCustomExercise,
} from './library';
import {
  PLACEHOLDER_TITLE,
  type PlannedExercise,
  routineExerciseFor,
  routinePlan,
  startFromRoutine,
  type TargetFn,
} from './plan';
import { type RestTimer, REST_STEP_SECONDS, adjustRest, restAfter, restDone, startRest } from './rest';
import * as ops from './session';
import {
  type BodyMeasurementRow,
  type ProgressPhotoRow,
  type GymRow,
  DEFAULT_PREFS,
  type ExerciseRow,
  type LibraryExercise,
  type Prefs,
  type RoutineExerciseRow,
  type RoutineFolderRow,
  type RoutineRow,
  type RoutineSetRow,
  type ScheduleMoveRow,
  type ScheduleRow,
  type Session,
  type SettingsRow,
  type WorkoutExerciseRow,
  type WorkoutRow,
  type WorkoutSetRow,
  prefsFrom,
} from './types';

/*
 * The live workout on this phone: the session's rows in memory, every change
 * written through the local store at once (SQLite and the sync outbox, one
 * transaction), and the device-only state around it (the rest timer, the
 * stopwatch) in the device's local key-value table. Nothing here talks to the
 * server, so a whole session works in airplane mode; killing the app and
 * calling `load()` again picks up exactly where it was.
 *
 * Plain TypeScript with injected I/O (like the sync engine), so Jest runs it
 * against sql.js; the React side (provider.tsx) subscribes to its snapshots.
 */

/** Device feedback for the session: notifications and haptics (alerts.ts on the phone). */
export interface WorkoutAlerts {
  /** A rest started or changed: (re)schedule the "rest is over" notification for `t.endsAt`. */
  restScheduled(t: RestTimer, exerciseTitle: string): Promise<void>;
  /** The rest was skipped or the session ended: cancel its notifications. */
  restCancelled(): Promise<void>;
  /** The rest ran out with the app open (haptics; the notification shows too). */
  restOver(): void;
  /** A set was ticked off (haptics), with a PR or not. */
  setDone(pr: boolean): void;
}

export const silentAlerts: WorkoutAlerts = {
  restScheduled: async () => undefined,
  restCancelled: async () => undefined,
  restOver: () => undefined,
  setDone: () => undefined,
};

export interface LiveDeps {
  /** Reads (the local store). */
  rows(table: FitnessTable): Promise<WireRow[]>;
  /** Writes through the store (SQLite + outbox) and nudges sync. */
  write(writes: LocalWrite[]): Promise<void>;
  kv: KeyValue;
  alerts?: WorkoutAlerts;
  uuid: () => string;
  /** Device clock, ms. */
  now?: () => number;
  /** The user's local day of an instant (YYYY-MM-DD). */
  localDate?: (ms: number) => string;
  timers?: Timers;
  /** Where set targets come from; by default the progression engine (`defaultTargets`). */
  targets?: TargetFn;
  /**
   * When each row of a table last changed (SqliteStore.changedAt), for the
   * readers that take a date's (or the schedule's) most recently changed row.
   * Without it, ties go by id.
   */
  changedAt?: (table: FitnessTable) => Promise<Map<string, string>>;
}

/** The tables whose rows are read "most recently changed wins". */
export type StampedTable = 'fit_body_measurements' | 'fit_schedule' | 'fit_schedule_moves';
export type Stamps = Record<StampedTable, ReadonlyMap<string, string>>;
const NO_STAMPS: Stamps = {
  fit_body_measurements: new Map(),
  fit_schedule: new Map(),
  fit_schedule_moves: new Map(),
};

export interface Stopwatch {
  setId: string;
  startedAt: number;
}

export interface FinishSummary {
  workoutId: string;
  title: string;
  durationS: number;
  volumeKg: number;
  sets: number;
  prs: (WorkoutPr & { title: string })[];
  /** For a routine's workout: its next session's targets, as the engine sees them after this one. */
  next?: PlannedExercise[];
}

export interface Undo {
  label: string;
  removed: ops.Removed;
}

/** The rows of every workout but the live one (history detail and editing read these). */
export interface PastRows {
  workouts: WorkoutRow[];
  exercises: WorkoutExerciseRow[];
  sets: WorkoutSetRow[];
}

export interface LiveSnapshot {
  loaded: boolean;
  session: Session | null;
  /** Every other local workout (the finished ones are the history). */
  history: LoggedWorkout[];
  /** The same workouts as rows. */
  past: PastRows;
  library: Map<string, LibraryExercise>;
  /** The library with archived exercises too: what statistics and exercise history know. */
  exercises: Map<string, LibraryExercise>;
  prefs: Prefs;
  /** The account's fit_settings row (null: none yet, the defaults apply). */
  settings: SettingsRow | null;
  routines: RoutineRow[];
  routineExercises: RoutineExerciseRow[];
  routineSets: RoutineSetRow[];
  folders: RoutineFolderRow[];
  /** The active schedule, if any: the most recently changed active row (as the server reads it). */
  schedule: ScheduleRow | null;
  /** Every schedule row, active or not (the editor keeps one, and deactivates the rest). */
  schedules: ScheduleRow[];
  scheduleMoves: ScheduleMoveRow[];
  /** Every body measurement row (several can share a date; `measures.ts` picks the one that counts). */
  measurements: BodyMeasurementRow[];
  /** Every progress photo row (the image itself is a local file, `src/photos`). */
  photos: ProgressPhotoRow[];
  /** Every gym (F7), by name; the active one is `prefs.gymId`. */
  gyms: GymRow[];
  /** When the stamped tables' rows last changed, by id. */
  stamps: Stamps;
  catalogVersion: string | null;
  rest: RestTimer | null;
  stopwatch: Stopwatch | null;
  undo: Undo | null;
  finished: FinishSummary | null;
  error: string | null;
  /** Previous-column values by set id. */
  previous: Map<string, PreviousSet | null>;
  prs: LivePrs;
}

const EMPTY_PRS: LivePrs = { bySet: new Map(), byExercise: new Map(), list: [] };

export function localDateOf(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class LiveWorkout {
  private snap: LiveSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly localDate: (ms: number) => string;
  private readonly timers: Timers;
  private readonly alerts: WorkoutAlerts;
  private restHandle: unknown = null;
  private catalog: CatalogCache | null = null;
  private own: ExerciseRow[] = [];
  private ctx: StatsContext = libraryContext(new Map());
  private prior: RecordBests = new Map();

  constructor(private readonly deps: LiveDeps) {
    this.now = deps.now ?? Date.now;
    this.localDate = deps.localDate ?? localDateOf;
    this.timers = deps.timers ?? realTimers;
    this.alerts = deps.alerts ?? silentAlerts;
    this.snap = {
      loaded: false,
      session: null,
      history: [],
      past: { workouts: [], exercises: [], sets: [] },
      library: new Map(),
      exercises: new Map(),
      prefs: DEFAULT_PREFS,
      settings: null,
      routines: [],
      routineExercises: [],
      routineSets: [],
      folders: [],
      schedule: null,
      schedules: [],
      scheduleMoves: [],
      measurements: [],
      photos: [],
      gyms: [],
      stamps: NO_STAMPS,
      catalogVersion: null,
      rest: null,
      stopwatch: null,
      undo: null,
      finished: null,
      error: null,
      previous: new Map(),
      prs: EMPTY_PRS,
    };
  }

  // ── subscription (useSyncExternalStore) ──

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snap;

  /** This phone's own state, never synced. */
  get kv(): KeyValue {
    return this.deps.kv;
  }

  /** `rederive`: true after a session change, 'full' after a history or library change. */
  private set(patch: Partial<LiveSnapshot>, rederive: boolean | 'full' = false) {
    this.snap = { ...this.snap, ...patch };
    if (rederive) this.rederive(rederive === 'full');
    for (const fn of this.listeners) fn();
  }

  /** Previous and PRs follow the session; prior bests follow the history and library. */
  private rederive(full = false) {
    const { session, history, exercises } = this.snap;
    if (full) {
      this.ctx = libraryContext(exercises);
      this.prior = session ? priorBests(session, history, this.ctx) : new Map();
    }
    this.snap = {
      ...this.snap,
      previous: session ? previousBySet(session, history) : new Map(),
      prs: session ? livePrs(session, this.ctx, this.prior) : EMPTY_PRS,
    };
  }

  // ── loading ──

  /**
   * Reads everything from the local database: the live workout (the newest
   * with no `ended_at`), the history, routines, library and settings, plus
   * the rest timer and stopwatch. Called at start, and again after a kill.
   */
  async load(): Promise<void> {
    const rows = async <T>(t: FitnessTable) => (await this.deps.rows(t)) as T[];
    const [workouts, wex, wsets, own, routines, rex, rsets, settings, folders, schedules, moves] =
      await Promise.all([
        rows<WorkoutRow>('fit_workouts'),
        rows<WorkoutExerciseRow>('fit_workout_exercises'),
        rows<WorkoutSetRow>('fit_workout_sets'),
        rows<ExerciseRow>('fit_exercises'),
        rows<RoutineRow>('fit_routines'),
        rows<RoutineExerciseRow>('fit_routine_exercises'),
        rows<RoutineSetRow>('fit_routine_sets'),
        rows<SettingsRow>('fit_settings'),
        rows<RoutineFolderRow>('fit_routine_folders'),
        rows<ScheduleRow>('fit_schedule'),
        rows<ScheduleMoveRow>('fit_schedule_moves'),
      ]);
    const measurements = await rows<BodyMeasurementRow>('fit_body_measurements');
    const photos = await rows<ProgressPhotoRow>('fit_progress_photos');
    const gyms = await rows<GymRow>('fit_gyms');
    const stamped = async (t: StampedTable) => (await this.deps.changedAt?.(t)) ?? new Map<string, string>();
    const stamps: Stamps = {
      fit_body_measurements: await stamped('fit_body_measurements'),
      fit_schedule: await stamped('fit_schedule'),
      fit_schedule_moves: await stamped('fit_schedule_moves'),
    };
    this.catalog ??= await cachedCatalog(this.deps.kv);
    this.own = own;
    const live =
      workouts
        .filter((w) => w.ended_at === null)
        .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] ?? null;
    let session: Session | null = null;
    if (live) {
      const exercises = wex.filter((e) => e.workout_id === live.id);
      const ids = new Set(exercises.map((e) => e.id));
      session = { workout: live, exercises, sets: wsets.filter((s) => ids.has(s.workout_exercise_id)) };
    }
    const pastWorkouts = workouts.filter((w) => w.id !== live?.id);
    const liveExercises = new Set(session?.exercises.map((e) => e.id) ?? []);
    const past: PastRows = {
      workouts: pastWorkouts,
      exercises: wex.filter((e) => e.workout_id !== live?.id),
      sets: wsets.filter((x) => !liveExercises.has(x.workout_exercise_id)),
    };
    const history = groupWorkouts(past.workouts, past.exercises, past.sets);
    let rest = await this.deps.kv.get<RestTimer>(KV.rest);
    if (rest && (!session || rest.workoutId !== session.workout.id || restDone(rest, this.now()))) {
      // Over while the app wasn't running (its notification already fired), or for another
      // session: its "Resting" notification may still be up.
      rest = null;
      await this.deps.kv.delete(KV.rest);
      await this.alerts.restCancelled();
    }
    let stopwatch = await this.deps.kv.get<Stopwatch>(KV.stopwatch);
    if (stopwatch && !session?.sets.some((s) => s.id === stopwatch!.setId)) {
      stopwatch = null;
      await this.deps.kv.delete(KV.stopwatch);
    }
    this.snap = {
      ...this.snap,
      loaded: true,
      session,
      history,
      past,
      ...this.libraries(own),
      prefs: prefsFrom(
        settings.find((s) => s.id === 'me'),
        gyms,
      ),
      gyms: [...gyms].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
      settings: settings.find((s) => s.id === 'me') ?? null,
      routines: ops.byPosition(routines),
      routineExercises: rex,
      routineSets: rsets,
      folders: ops.byPosition(folders),
      schedule: activeSchedule(schedules, stamps.fit_schedule),
      schedules,
      scheduleMoves: moves,
      measurements,
      photos,
      stamps,
      catalogVersion: this.catalog?.version ?? null,
      rest,
      stopwatch,
      error: null,
    };
    this.rederive(true);
    this.armRest();
    this.set({});
    await this.retitle();
  }

  /**
   * Writes edits made outside the live session (a past workout, routines and
   * folders) through the store, then reads everything back. Throws when the
   * store refuses them (nothing is written), so the editor keeps its draft.
   */
  async save(writes: LocalWrite[]): Promise<void> {
    if (writes.length === 0) return;
    const live = this.snap.session?.workout.id;
    if (
      live &&
      writes.some((w) => w.table === 'fit_workouts' && (w.op === 'delete' ? w.id : w.row.id) === live)
    ) {
      throw new Error('The workout in progress is edited on the Workout tab');
    }
    // An error the snapshot already shows (a failed live-session write) isn't this save's to clear.
    const shown = this.snap.error;
    let failed: { error: unknown } | null = null;
    try {
      await this.deps.write(writes);
    } catch (error) {
      failed = { error };
    }
    try {
      await this.load();
    } catch (error) {
      // The write's own error is the one the editor shows, even when reading back fails too.
      if (!failed) throw error;
    } finally {
      if (shown !== null && this.snap.error === null) this.set({ error: shown });
    }
    if (failed) throw failed.error;
  }

  /** A newer catalog arrived (fetched in the background). */
  async setCatalog(catalog: CatalogCache): Promise<void> {
    this.catalog = catalog;
    this.set({ ...this.libraries(this.own), catalogVersion: catalog.version }, 'full');
    await this.retitle();
  }

  /** The library changed: what the stats know of each exercise (its type) follows. */
  private setLibrary() {
    this.set(this.libraries(this.own), 'full');
  }

  /** The library to add from, and every exercise the statistics know (archived ones too). */
  private libraries(own: readonly ExerciseRow[]): Pick<LiveSnapshot, 'library' | 'exercises'> {
    const catalog = this.catalog?.exercises ?? [];
    return { library: buildLibrary(catalog, own), exercises: buildLibrary(catalog, own, { archived: true }) };
  }

  /**
   * Exercises the session started before the library knew them (the catalog
   * wasn't cached yet) get their real title once it does. A failed write only
   * reports: reloading here could loop.
   */
  private async retitle(): Promise<void> {
    const s = this.snap.session;
    if (!s) return;
    const writes = ops.retitle(s, (id) => this.snap.exercises.get(id)?.title, PLACEHOLDER_TITLE);
    if (writes.length === 0) return;
    this.set({ session: ops.applyWrites(s, writes) });
    try {
      await this.deps.write(writes);
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  // ── writing ──

  /** Applies writes in memory at once, then persists them; on failure reloads what's stored. */
  private async commit(writes: LocalWrite[], extra: Partial<LiveSnapshot> = {}): Promise<void> {
    if (writes.length === 0) return;
    const { session } = this.snap;
    if (session) this.set({ session: ops.applyWrites(session, writes), ...extra }, true);
    try {
      await this.deps.write(writes);
    } catch (e) {
      await this.load();
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  private ctxOps() {
    return { uuid: this.deps.uuid, now: this.now };
  }

  private requireSession(): Session {
    const s = this.snap.session;
    if (!s) throw new Error('No workout in progress');
    return s;
  }

  private exerciseOf(workoutExerciseId: string): LibraryExercise | undefined {
    const ex = this.snap.session?.exercises.find((e) => e.id === workoutExerciseId);
    return ex ? this.snap.exercises.get(ex.exercise_id) : undefined;
  }

  /** The library entry for a workout exercise, or a stand-in when it's missing (weight and reps). */
  infoFor(
    workoutExerciseId: string,
  ): Pick<LibraryExercise, 'id' | 'type' | 'equipment' | 'warmup_scheme' | 'title'> {
    const ex = this.snap.session?.exercises.find((e) => e.id === workoutExerciseId);
    return (
      this.exerciseOf(workoutExerciseId) ?? {
        id: ex?.exercise_id ?? '',
        type: 'weight_reps',
        equipment: 'other',
        warmup_scheme: null,
        title: ex?.exercise_title ?? 'Exercise',
      }
    );
  }

  clearError() {
    this.set({ error: null });
  }

  // ── starting ──

  async quickStart(): Promise<void> {
    if (this.snap.session) return;
    const now = this.now();
    const { session, writes } = ops.quickStart({
      id: this.deps.uuid(),
      title: defaultTitle(now),
      startedAt: now,
      localDate: this.localDate(now),
      gymId: this.snap.prefs.gymId,
    });
    await this.begin(session, writes);
  }

  /**
   * Starts a routine, each set with its progression target and reason.
   * `slot`: the schedule slot it fills (Today's planned session), recorded as
   * the workout's `schedule_slot` so the rotation advances by slot.
   * Whether it started: false with a session already running, the routine
   * gone, or the write failed (the snapshot's `error` says why).
   */
  async startRoutine(routineId: string, opts: { slot?: number | null } = {}): Promise<boolean> {
    if (this.snap.session) return false;
    const routine = this.snap.routines.find((r) => r.id === routineId);
    if (!routine) return false;
    const now = this.now();
    const { session, writes } = startFromRoutine(
      {
        routine,
        routineExercises: this.snap.routineExercises,
        routineSets: this.snap.routineSets,
        library: this.snap.exercises,
        history: this.snap.history,
        prefs: this.snap.prefs,
        startedAt: now,
        localDate: this.localDate(now),
        scheduleSlot: opts.slot ?? null,
        ...(this.deps.targets ? { targets: this.deps.targets } : {}),
      },
      this.ctxOps(),
    );
    return this.begin(session, writes);
  }

  /** A routine's next session as its targets stand now (nothing is written). */
  planFor(routineId: string): PlannedExercise[] {
    const routine = this.snap.routines.find((r) => r.id === routineId);
    if (!routine) return [];
    return routinePlan({
      routine,
      routineExercises: this.snap.routineExercises,
      routineSets: this.snap.routineSets,
      library: this.snap.exercises,
      history: this.snap.history,
      prefs: this.snap.prefs,
      ...(this.deps.targets ? { targets: this.deps.targets } : {}),
    });
  }

  /** Whether the session's rows were written (else it's dropped and the error shown). */
  private async begin(session: Session, writes: LocalWrite[]): Promise<boolean> {
    this.set({ session, finished: null, undo: null });
    this.rederive(true);
    this.set({});
    try {
      await this.deps.write(writes);
      return true;
    } catch (e) {
      await this.load();
      this.set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  // ── exercises ──

  async addExercise(libraryId: string): Promise<void> {
    const ex = this.snap.library.get(libraryId);
    if (!ex) return;
    await this.commit(ops.addExercise(this.requireSession(), ex, this.ctxOps()));
  }

  async createCustomExercise(e: NewCustomExercise): Promise<LibraryExercise | null> {
    if (!e.title.trim()) return null;
    const row = customExerciseRow(this.deps.uuid(), e);
    await this.writeLibrary([{ table: 'fit_exercises', op: 'upsert', row: { ...row } }], [row]);
    return this.snap.library.get(row.id) ?? null;
  }

  async setPinnedNote(libraryId: string, note: string | null): Promise<void> {
    const ex = this.snap.exercises.get(libraryId);
    if (!ex) return;
    const w = pinnedNoteWrite(ex, note);
    await this.writeLibrary(
      [w],
      [w.op === 'upsert' ? (w.row as ExerciseRow) : null].filter((r) => r !== null),
    );
  }

  private async writeLibrary(writes: LocalWrite[], rows: ExerciseRow[]) {
    const ids = new Set(rows.map((r) => r.id));
    this.own = [...this.own.filter((r) => !ids.has(r.id)), ...rows];
    this.setLibrary();
    try {
      await this.deps.write(writes);
    } catch (e) {
      await this.load();
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async removeExercise(workoutExerciseId: string): Promise<void> {
    const s = this.requireSession();
    const title = s.exercises.find((e) => e.id === workoutExerciseId)?.exercise_title ?? 'Exercise';
    const { writes, removed } = ops.removeExercise(s, workoutExerciseId);
    if (this.snap.stopwatch && removed.sets.some((x) => x.id === this.snap.stopwatch!.setId))
      await this.clearStopwatch();
    await this.commit(writes, { undo: { label: `${title} removed`, removed } });
  }

  async moveExercise(workoutExerciseId: string, by: -1 | 1): Promise<void> {
    await this.commit(ops.moveExercise(this.requireSession(), workoutExerciseId, by));
  }

  async toggleSuperset(workoutExerciseId: string): Promise<void> {
    await this.commit(ops.toggleSuperset(this.requireSession(), workoutExerciseId));
  }

  /** Backups from the routine for a workout exercise (planned exercise's alternates, and the planned one itself). */
  backupsFor(workoutExerciseId: string): LibraryExercise[] {
    const s = this.snap.session;
    if (!s) return [];
    const re = routineExerciseFor(s, workoutExerciseId, this.snap.routineExercises);
    const ex = s.exercises.find((e) => e.id === workoutExerciseId);
    if (!re || !ex) return [];
    const ids = [re.exercise_id, ...re.alternates].filter((id) => id !== ex.exercise_id);
    return ids.map((id) => this.snap.library.get(id)).filter((e): e is LibraryExercise => e !== undefined);
  }

  async swapExercise(workoutExerciseId: string, libraryId: string): Promise<void> {
    const to = this.snap.library.get(libraryId);
    if (!to) return;
    await this.commit(ops.swapExercise(this.requireSession(), workoutExerciseId, to));
  }

  /** The rest after an exercise's sets: its routine's, else the settings' default (via restAfter). */
  restSecondsFor = (workoutExerciseId: string): number | null => {
    const s = this.snap.session;
    if (!s) return null;
    return routineExerciseFor(s, workoutExerciseId, this.snap.routineExercises)?.rest_seconds ?? null;
  };

  // ── sets ──

  async addSet(workoutExerciseId: string): Promise<void> {
    await this.commit(ops.addSet(this.requireSession(), workoutExerciseId, this.ctxOps()));
  }

  async copySet(setId: string): Promise<void> {
    await this.commit(ops.copySet(this.requireSession(), setId, this.ctxOps()));
  }

  async removeSet(setId: string): Promise<void> {
    const { writes, removed } = ops.removeSet(this.requireSession(), setId);
    if (this.snap.stopwatch?.setId === setId) await this.clearStopwatch();
    if (this.snap.rest?.setId === setId) await this.skipRest();
    await this.commit(writes, { undo: { label: 'Set removed', removed } });
  }

  async undo(): Promise<void> {
    const u = this.snap.undo;
    if (!u || !this.snap.session) return;
    this.set({ undo: null });
    await this.commit(ops.restore(this.snap.session, u.removed));
  }

  dismissUndo() {
    if (this.snap.undo) this.set({ undo: null });
  }

  async updateSet(setId: string, patch: ops.SetPatch): Promise<void> {
    await this.commit(ops.updateSet(this.requireSession(), setId, patch));
  }

  async addWarmups(workoutExerciseId: string): Promise<void> {
    const info = this.infoFor(workoutExerciseId);
    await this.commit(
      ops.addWarmups(this.requireSession(), workoutExerciseId, info, this.snap.prefs, this.ctxOps()),
    );
  }

  /**
   * ✓: completes the set (filling empty values from its target, else
   * Previous), starts the rest timer, and shows a PR badge at once. Tapping a
   * done set undoes it.
   */
  async toggleSet(setId: string): Promise<void> {
    const s = this.requireSession();
    const set = s.sets.find((x) => x.id === setId);
    if (!set) return;
    if (set.completed_at !== null) {
      if (this.snap.rest?.setId === setId) await this.skipRest();
      await this.commit(ops.uncompleteSet(s, setId));
      return;
    }
    if (this.snap.stopwatch?.setId === setId) await this.stopStopwatch();
    const current = this.requireSession();
    const info = this.infoFor(set.workout_exercise_id);
    const writes = ops.completeSet(current, setId, info, this.now(), this.snap.previous.get(setId) ?? null);
    await this.commit(writes);
    const isPr = (this.snap.prs.bySet.get(setId)?.length ?? 0) > 0;
    this.alerts.setDone(isPr);
    const after = this.snap.session;
    if (!after) return;
    const seconds = restAfter(after, setId, this.restSecondsFor, this.snap.prefs.defaultRestSeconds);
    if (seconds !== null)
      await this.beginRest(startRest(after.workout.id, setId, seconds, this.now()), info.title);
  }

  // ── rest timer ──

  private async beginRest(t: RestTimer, title: string) {
    this.set({ rest: t });
    await this.deps.kv.set(KV.rest, t);
    this.armRest();
    await this.alerts.restScheduled(t, title);
  }

  /** A JS timer for the end while the app runs (the notification covers the rest). */
  private armRest() {
    if (this.restHandle !== null) this.timers.clearTimeout(this.restHandle);
    this.restHandle = null;
    const t = this.snap.rest;
    if (!t) return;
    this.restHandle = this.timers.setTimeout(() => void this.checkRest(), Math.max(0, t.endsAt - this.now()));
  }

  /**
   * Ends the rest if its time has come (also called when the app returns to
   * the foreground, where a suspended JS timer may not have fired).
   */
  async checkRest(): Promise<void> {
    const t = this.snap.rest;
    if (!t) return;
    if (!restDone(t, this.now())) {
      this.armRest();
      return;
    }
    this.restHandle = null;
    this.set({ rest: null });
    await this.deps.kv.delete(KV.rest);
    this.alerts.restOver();
  }

  async adjustRest(sign: -1 | 1): Promise<void> {
    const t = this.snap.rest;
    if (!t) return;
    const next = adjustRest(t, sign * REST_STEP_SECONDS, this.now());
    const title = this.infoForSet(t.setId);
    if (restDone(next, this.now())) {
      await this.skipRest();
      return;
    }
    await this.beginRest(next, title);
  }

  private infoForSet(setId: string): string {
    const set = this.snap.session?.sets.find((x) => x.id === setId);
    return set ? this.infoFor(set.workout_exercise_id).title : 'Exercise';
  }

  async skipRest(): Promise<void> {
    if (this.restHandle !== null) this.timers.clearTimeout(this.restHandle);
    this.restHandle = null;
    if (!this.snap.rest) return;
    this.set({ rest: null });
    await this.deps.kv.delete(KV.rest);
    await this.alerts.restCancelled();
  }

  // ── stopwatch (timed exercises) ──

  async startStopwatch(setId: string): Promise<void> {
    if (this.snap.stopwatch) await this.stopStopwatch();
    const sw = { setId, startedAt: this.now() };
    this.set({ stopwatch: sw });
    await this.deps.kv.set(KV.stopwatch, sw);
  }

  /** Stops it and writes the time to the set's duration. */
  async stopStopwatch(): Promise<void> {
    const sw = this.snap.stopwatch;
    if (!sw) return;
    await this.clearStopwatch();
    const seconds = Math.round((this.now() - sw.startedAt) / 1000);
    if (this.snap.session?.sets.some((x) => x.id === sw.setId)) {
      await this.commit(ops.updateSet(this.snap.session, sw.setId, { duration_s: seconds }));
    }
  }

  private async clearStopwatch() {
    this.set({ stopwatch: null });
    await this.deps.kv.delete(KV.stopwatch);
  }

  // ── finishing ──

  async rename(patch: { title?: string; notes?: string | null }): Promise<void> {
    await this.commit(ops.renameWorkout(this.requireSession(), patch));
  }

  /** Duration (to `at`), volume and working sets of what's done so far. */
  totals(at = this.now()) {
    const s = this.snap.session;
    return s ? liveTotals(s, this.ctx, at) : null;
  }

  /** What finishing now would record (for the summary before saving). */
  summary(at = this.now()): FinishSummary | null {
    const s = this.snap.session;
    if (!s) return null;
    const t = liveTotals(s, this.ctx, at);
    const prs = livePrsList(s, this.ctx, this.prior, this.snap.exercises);
    return {
      workoutId: s.workout.id,
      title: s.workout.title,
      durationS: t.duration_s,
      volumeKg: t.volume_kg,
      sets: t.sets,
      prs,
    };
  }

  /** Saves the workout: `ended_at`, title and notes; sets not done are dropped. */
  async finish(f: { title: string; notes: string | null }): Promise<FinishSummary | null> {
    const s = this.snap.session;
    if (!s) return null;
    const at = this.now();
    const summary = { ...this.summary(at)!, title: f.title.trim() || s.workout.title };
    const writes = ops.finishWorkout(s, { endedAt: at, title: f.title, notes: f.notes });
    await this.endSession();
    try {
      await this.deps.write(writes);
    } catch (e) {
      await this.load();
      this.set({ error: e instanceof Error ? e.message : String(e) });
      return null;
    }
    // Set before the session goes, so the screen never has neither to show (it would close).
    this.set({ finished: summary });
    await this.load();
    // The history now holds this workout, so the plan is what the next session would get.
    const done: FinishSummary = s.workout.routine_id
      ? { ...summary, next: this.planFor(s.workout.routine_id) }
      : summary;
    this.set({ finished: done });
    return done;
  }

  async discard(): Promise<void> {
    const s = this.snap.session;
    if (!s) return;
    await this.endSession();
    try {
      await this.deps.write(ops.discardWorkout(s));
    } catch (e) {
      await this.load();
      this.set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    await this.load();
  }

  private async endSession() {
    await this.skipRest();
    await this.clearStopwatch();
    this.set({ undo: null });
  }

  dismissFinished() {
    this.set({ finished: null });
  }

  /** Stops timers (the provider unmounting). */
  stop() {
    if (this.restHandle !== null) this.timers.clearTimeout(this.restHandle);
    this.restHandle = null;
  }
}

function livePrsList(
  s: Session,
  ctx: StatsContext,
  prior: RecordBests,
  library: ReadonlyMap<string, LibraryExercise>,
): FinishSummary['prs'] {
  const titleOf = (exerciseId: string) =>
    library.get(exerciseId)?.title ??
    s.exercises.find((e) => e.exercise_id === exerciseId)?.exercise_title ??
    '';
  return livePrs(s, ctx, prior).list.map((pr) => ({ ...pr, title: titleOf(pr.exercise_id) }));
}

/**
 * The schedule in use: the active one; should two phones each have made one,
 * the most recently changed (then the last by id), as the server reads it.
 */
export function activeSchedule(
  rows: readonly ScheduleRow[],
  changedAt: ReadonlyMap<string, string> = new Map(),
): ScheduleRow | null {
  const at = (r: ScheduleRow) => changedAt.get(r.id) ?? '';
  return (
    [...rows]
      .filter((r) => r.active)
      .sort((a, b) => (at(a) !== at(b) ? (at(a) < at(b) ? 1 : -1) : a.id < b.id ? 1 : -1))[0] ?? null
  );
}

/** "Morning workout", "Evening workout"… by the local hour. */
export function defaultTitle(ms: number): string {
  const h = new Date(ms).getHours();
  const part = h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
  return `${part} workout`;
}
