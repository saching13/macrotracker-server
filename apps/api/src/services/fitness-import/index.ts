// Import jobs: stage (read the source, match exercises, keep a preview),
// review (mappings), commit (write through the fitness write path in small
// batches). Reading the Hevy API and committing run in the background; the
// job row says how far they got.
import {
  CIRCUMFERENCES,
  fitnessRowSchemas,
  syncRowSchemas,
  type CsvImportBody,
  type FitnessTable,
  type HevyImportBody,
  type ImportCounts,
  type ImportJob,
  type ImportSource,
  type ImportStatus,
} from '@macrotracker/shared';
import { and, desc, eq, getTableColumns, inArray, lt, notInArray, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { withContext, type Db, type Tx } from '../../db/client.js';
import { fitImportJobs } from '../../db/schema.js';
import { AppError, conflict } from '../../errors.js';
import { importWeightRow, type DataService } from '../data.js';
import type { FitnessDataService, ImportBatch, ImportNested } from '../fitness-data.js';
import type { SyncActor } from '../sync.js';
import {
  Matcher,
  countsOf,
  hasBodyValue,
  importId,
  MAX_WARNINGS,
  resolve,
  type ImportData,
  type Resolved,
} from './common.js';
import { fromFitNotes } from './fitnotes.js';
import { HevyClient, fromHevyApi, fromHevyCsv, type HevyOptions } from './hevy.js';
import { fromStrong } from './strong.js';

/** How long a job stays to review (and to commit again). */
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A fetch or commit that hasn't moved for this long died with its process. */
const STALE_MS = 10 * 60 * 1000;
/** Jobs an account keeps; staging another drops the oldest. */
const MAX_JOBS = 10;

/** Commit-time warnings a job's result keeps (the rest are counted). */
const MAX_RESULT_WARNINGS = 200;

/** Batch bounds: each batch is one transaction under the account's sync lock. */
const BATCH_ROWS = 1000;
const BATCH_PARENTS = 100;

type JobRow = typeof fitImportJobs.$inferSelect;
type Wire = Record<string, unknown>;

export type Audit = (event: string, details: Record<string, unknown>) => Promise<void>;

interface Preview {
  counts: ImportCounts;
  matched: number;
  unmatched: number;
  exercises: ReturnType<typeof resolve>['exercises'];
  warnings: string[];
}

interface Progress {
  done: number;
  total: number;
  step: string;
}

const notFound = () => new AppError(404, 'import_not_found', 'No such import (they expire after 7 days)');
const interrupted = (again: string) =>
  new AppError(503, 'interrupted', `The server shut down while this ran; ${again}`);

export interface ImportServiceOptions {
  defaultTimezone: string;
  hevy?: HevyOptions;
  log: FastifyBaseLogger;
  clock?: () => Date;
}

export class ImportService {
  private readonly running = new Map<string, Promise<void>>();
  private readonly clock: () => Date;
  /** Fired on close: Hevy fetches stop at once, commits after the batch they're writing. */
  private readonly stopping = new AbortController();

  constructor(
    private readonly db: Db,
    private readonly fitness: FitnessDataService,
    private readonly macro: DataService,
    private readonly opts: ImportServiceOptions,
  ) {
    this.clock = opts.clock ?? (() => new Date());
  }

  /** Resolves once no fetch or commit is running. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running.values()]);
  }

  /**
   * On shutdown: running Hevy fetches abort and commits stop after their
   * current batch (each job is left `failed`, `interrupted`, and can be
   * started or committed again); resolves once they have.
   */
  async close(): Promise<void> {
    this.stopping.abort();
    await this.idle();
  }

  private tx<T>(actor: SyncActor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withContext(this.db, { userId: actor.userId }, fn);
  }

  private run(jobId: string, work: () => Promise<void>): void {
    const p = work().finally(() => this.running.delete(jobId));
    this.running.set(jobId, p);
  }

  // ── Staging ──

  /** Starts reading the account's Hevy data in the background; the job is `fetching` until it's done. */
  async startHevy(actor: SyncActor, body: HevyImportBody, audit: Audit): Promise<ImportJob> {
    const timeZone = body.timezone ?? this.opts.defaultTimezone;
    const row = await this.tx(actor, async (tx) => {
      // One fetch at a time per account: concurrent starts queue here, and each sees the others' jobs.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`fit_import_fetch:${actor.userId}`}, 0))`,
      );
      const busy = await tx
        .select({ id: fitImportJobs.id, updatedAt: fitImportJobs.updatedAt })
        .from(fitImportJobs)
        .where(and(eq(fitImportJobs.userId, actor.userId), eq(fitImportJobs.status, 'fetching')));
      if (busy.some((j) => this.running.has(j.id) || !this.stale(j.updatedAt))) {
        throw conflict('import_running', 'A Hevy import is already reading; wait for it to finish');
      }
      return this.insert(tx, actor, 'hevy', 'fetching', null, null);
    });
    // The key lives only in this closure, for as long as the fetch runs.
    const client = new HevyClient(body.api_key, { ...this.opts.hevy, signal: this.stopping.signal });
    this.run(row.id, async () => {
      try {
        let last = 0;
        const dump = await client.fetchAll((step, done, total) => {
          if (this.stopping.signal.aborted) return;
          const now = Date.now();
          if (now - last < 1000) return;
          last = now;
          void this.setProgress(actor, row.id, { step, done, total }).catch(() => {});
        });
        const data = fromHevyApi(dump, timeZone);
        const preview = await this.preview(actor, data, {});
        await this.tx(actor, (tx) =>
          tx
            .update(fitImportJobs)
            .set({ status: 'ready', data, preview, progress: null, updatedAt: this.clock() })
            .where(and(eq(fitImportJobs.userId, actor.userId), eq(fitImportJobs.id, row.id))),
        );
        await audit('fitness.import.stage', { job: row.id, source: 'hevy', counts: preview.counts });
      } catch (err) {
        await this.fail(actor, row.id, err);
      }
    });
    return this.out(row);
  }

  /** Reads a CSV export and stages it: the job is `ready` with its preview. */
  async stageCsv(
    actor: SyncActor,
    source: Exclude<ImportSource, 'hevy'>,
    body: CsvImportBody,
    audit: Audit,
  ): Promise<ImportJob> {
    const timeZone = body.timezone ?? this.opts.defaultTimezone;
    const data =
      source === 'hevy_csv'
        ? fromHevyCsv(body.csv, timeZone)
        : source === 'strong'
          ? fromStrong(body.csv, timeZone, {
              weightUnit: body.weight_unit ?? 'kg',
              distanceUnit: body.distance_unit ?? 'km',
            })
          : fromFitNotes(body.csv, timeZone);
    if (data.workouts.length === 0 && data.body.length === 0) {
      throw new AppError(422, 'nothing_to_import', 'The file has no workouts this import could read');
    }
    const preview = await this.preview(actor, data, {});
    const row = await this.tx(actor, (tx) => this.insert(tx, actor, source, 'ready', data, preview));
    await audit('fitness.import.stage', { job: row.id, source, counts: preview.counts });
    return this.out(row);
  }

  private async insert(
    tx: Tx,
    actor: SyncActor,
    source: ImportSource,
    status: ImportStatus,
    data: ImportData | null,
    preview: Preview | null,
  ): Promise<JobRow> {
    const now = this.clock();
    // Expired jobs go, and the account keeps its newest few.
    await tx
      .delete(fitImportJobs)
      .where(and(eq(fitImportJobs.userId, actor.userId), lt(fitImportJobs.expiresAt, now)));
    const keep = tx
      .select({ id: fitImportJobs.id })
      .from(fitImportJobs)
      .where(eq(fitImportJobs.userId, actor.userId))
      .orderBy(desc(fitImportJobs.createdAt))
      .limit(MAX_JOBS - 1);
    await tx
      .delete(fitImportJobs)
      .where(
        and(
          eq(fitImportJobs.userId, actor.userId),
          notInArray(fitImportJobs.id, keep),
          notInArray(fitImportJobs.status, ['fetching', 'committing']),
        ),
      );
    const [row] = await tx
      .insert(fitImportJobs)
      .values({
        userId: actor.userId,
        source,
        status,
        data,
        preview,
        progress: status === 'fetching' ? { step: 'exercise_templates', done: 0, total: 1 } : null,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + JOB_TTL_MS),
      })
      .returning();
    return row!;
  }

  private async preview(
    actor: SyncActor,
    data: ImportData,
    mappings: Readonly<Record<string, string | null>>,
  ): Promise<Preview> {
    const matcher = new Matcher(await this.fitness.libraryAll(actor));
    const resolved = resolve(data, matcher, mappings);
    const { exercises } = resolved;
    const matched = exercises.filter((x) => x.exercise_id !== null).length;
    // The rows a commit would leave out show up here already.
    const left: string[] = [];
    planBatches(data, resolved, left);
    return {
      counts: countsOf(data),
      matched,
      unmatched: exercises.length - matched,
      exercises,
      warnings: [...data.warnings, ...left].slice(0, MAX_WARNINGS),
    };
  }

  // ── Reading ──

  private stale(updatedAt: Date): boolean {
    return this.clock().getTime() - updatedAt.getTime() > STALE_MS;
  }

  private status(row: Pick<JobRow, 'id' | 'status' | 'updatedAt'>): ImportStatus {
    const s = row.status as ImportStatus;
    if ((s === 'fetching' || s === 'committing') && !this.running.has(row.id) && this.stale(row.updatedAt)) {
      return 'failed';
    }
    return s;
  }

  private out(row: Omit<JobRow, 'data' | 'userId' | 'mappings'>): ImportJob {
    const status = this.status(row);
    const interrupted = status === 'failed' && row.status !== 'failed';
    return {
      id: row.id,
      source: row.source as ImportSource,
      status,
      created_at: row.createdAt.toISOString(),
      expires_at: row.expiresAt.toISOString(),
      committed_at: row.committedAt?.toISOString() ?? null,
      preview: (row.preview as Preview | null) ?? null,
      progress: interrupted ? null : ((row.progress as Progress | null) ?? null),
      // Results saved before a field existed read with its default.
      result: row.result
        ? ({
            archived_exercises: 0,
            warnings: [],
            more_warnings: 0,
            ...(row.result as Partial<NonNullable<ImportJob['result']>>),
          } as NonNullable<ImportJob['result']>)
        : null,
      error: interrupted
        ? { code: 'interrupted', message: 'The server restarted while this ran; start it again' }
        : (row.error ?? null),
    };
  }

  private async row(tx: Tx, actor: SyncActor, id: string, withData: boolean) {
    const { data, mappings, userId, ...rest } = getTableColumns(fitImportJobs);
    void userId;
    const [row] = await tx
      .select(withData ? { ...rest, data, mappings } : rest)
      .from(fitImportJobs)
      .where(
        and(
          eq(fitImportJobs.userId, actor.userId),
          eq(fitImportJobs.id, id),
          sql`${fitImportJobs.expiresAt} > ${this.clock()}`,
        ),
      );
    if (!row) throw notFound();
    return row as Omit<JobRow, 'userId'>;
  }

  async get(actor: SyncActor, id: string): Promise<ImportJob> {
    return this.out(await this.tx(actor, (tx) => this.row(tx, actor, id, false)));
  }

  // ── Review ──

  /** Checks mapping targets against the library; merges them into the job's. */
  private async merge(
    actor: SyncActor,
    row: Omit<JobRow, 'userId'>,
    given: { key: string; exercise_id: string | null }[],
  ): Promise<Record<string, string | null>> {
    const data = row.data as ImportData;
    const keys = new Set(data.exercises.map((x) => x.key));
    const library = new Set((await this.fitness.libraryAll(actor)).map((x) => x.id));
    const out = { ...row.mappings };
    for (const m of given) {
      if (!keys.has(m.key)) throw new AppError(422, 'unknown_key', `The import has no exercise ${m.key}`);
      if (m.exercise_id !== null && !library.has(m.exercise_id)) {
        throw new AppError(422, 'exercise_not_found', `No exercise ${m.exercise_id}`);
      }
      out[m.key] = m.exercise_id;
    }
    return out;
  }

  private ensureReviewable(row: Omit<JobRow, 'userId'>) {
    const status = this.status(row);
    if (status === 'fetching') throw conflict('import_not_ready', 'The import is still reading its data');
    if (row.data === null) {
      throw conflict('import_failed', 'The import failed before it read anything; start a new one');
    }
    if (status === 'committing') throw conflict('import_running', 'The import is being committed');
  }

  /** Maps import exercises to library exercises (or back to new custom ones, with null). */
  async setMappings(
    actor: SyncActor,
    id: string,
    mappings: { key: string; exercise_id: string | null }[],
  ): Promise<ImportJob> {
    const row = await this.tx(actor, (tx) => this.row(tx, actor, id, true));
    this.ensureReviewable(row);
    const merged = await this.merge(actor, row, mappings);
    const preview = await this.preview(actor, row.data as ImportData, merged);
    const [saved] = await this.tx(actor, (tx) =>
      tx
        .update(fitImportJobs)
        .set({ mappings: merged, preview, updatedAt: this.clock() })
        .where(
          and(
            eq(fitImportJobs.userId, actor.userId),
            eq(fitImportJobs.id, id),
            eq(fitImportJobs.status, row.status),
          ),
        )
        .returning(),
    );
    if (!saved) throw conflict('import_running', 'The import changed meanwhile; reload it');
    return this.out(saved);
  }

  // ── Commit ──

  /**
   * Writes the import in the background, batch by batch. Every batch is
   * idempotent (ids are derived), so a commit that failed part way, or one
   * done before, can simply be committed again.
   */
  async commit(
    actor: SyncActor,
    id: string,
    mappings: { key: string; exercise_id: string | null }[] | undefined,
    audit: Audit,
  ): Promise<ImportJob> {
    const row = await this.tx(actor, (tx) => this.row(tx, actor, id, true));
    this.ensureReviewable(row);
    const merged = mappings ? await this.merge(actor, row, mappings) : row.mappings;
    const data = row.data as ImportData;
    const resolved = resolve(data, new Matcher(await this.fitness.libraryAll(actor)), merged);
    const left: string[] = [];
    const plan = planBatches(data, resolved, left);
    const [started] = await this.tx(actor, (tx) =>
      tx
        .update(fitImportJobs)
        .set({
          status: 'committing',
          mappings: merged,
          progress: { step: plan[0]?.step ?? 'done', done: 0, total: plan.length },
          error: null,
          updatedAt: this.clock(),
        })
        .where(
          and(
            eq(fitImportJobs.userId, actor.userId),
            eq(fitImportJobs.id, id),
            eq(fitImportJobs.status, row.status),
          ),
        )
        .returning(),
    );
    if (!started) throw conflict('import_running', 'The import changed meanwhile; reload it');

    this.run(id, async () => {
      const written: ImportCounts = {
        exercises: 0,
        routine_folders: 0,
        routines: 0,
        workouts: 0,
        sets: 0,
        body_measurements: 0,
        weights: 0,
      };
      const kept = { body_measurements: 0, weights: 0 };
      let archived = 0;
      try {
        for (const [i, b] of plan.entries()) {
          if (this.stopping.signal.aborted) throw interrupted('commit it again');
          if (b.archive) {
            archived += await this.fitness.archiveUnusedImported(actor, b.archive);
          } else if (b.weights) {
            const r = await this.macro.importWeights(actor, b.weights);
            written.weights += r.written;
            kept.weights += r.kept;
          } else {
            const r = await this.fitness.importBatch(actor, b.batch);
            written.exercises += r.exercises;
            written.routine_folders += r.folders;
            written.routines += r.routines;
            written.workouts += r.workouts;
            written.sets += (b.batch.workouts ?? []).reduce(
              (n, w) => n + w.exercises.reduce((m, e) => m + e.sets.length, 0),
              0,
            );
            written.body_measurements += r.body;
            kept.body_measurements += r.kept_body;
          }
          await this.setProgress(actor, id, {
            step: plan[i + 1]?.step ?? 'done',
            done: i + 1,
            total: plan.length,
          });
        }
        const now = this.clock();
        await this.tx(actor, (tx) =>
          tx
            .update(fitImportJobs)
            .set({
              status: 'committed',
              result: {
                written,
                kept,
                archived_exercises: archived,
                warnings: left.slice(0, MAX_RESULT_WARNINGS),
                more_warnings: Math.max(0, left.length - MAX_RESULT_WARNINGS),
              },
              progress: null,
              committedAt: now,
              updatedAt: now,
            })
            .where(and(eq(fitImportJobs.userId, actor.userId), eq(fitImportJobs.id, id))),
        );
        await audit('fitness.import.commit', {
          job: id,
          source: row.source,
          written,
          kept,
          archived_exercises: archived,
          left_out: left.length,
        });
      } catch (err) {
        await this.fail(actor, id, err);
        await audit('fitness.import.failed', { job: id, source: row.source, written });
      }
    });
    return this.out(started);
  }

  private async setProgress(actor: SyncActor, id: string, progress: Progress): Promise<void> {
    await this.tx(actor, (tx) =>
      tx
        .update(fitImportJobs)
        .set({ progress, updatedAt: this.clock() })
        .where(
          and(
            eq(fitImportJobs.userId, actor.userId),
            eq(fitImportJobs.id, id),
            // A late fetch update must not land on a job that's already done.
            inArray(fitImportJobs.status, ['fetching', 'committing']),
          ),
        ),
    );
  }

  /** Records why a job stopped: an AppError's code and message, or a generic one (details go to the log). */
  private async fail(actor: SyncActor, id: string, err: unknown): Promise<void> {
    const error =
      err instanceof AppError
        ? { code: err.code, message: err.message }
        : { code: 'import_failed', message: 'The import stopped on an unexpected error' };
    if (!(err instanceof AppError)) this.opts.log.error({ err, job: id }, 'fitness import failed');
    try {
      await this.tx(actor, (tx) =>
        tx
          .update(fitImportJobs)
          .set({ status: 'failed', error, updatedAt: this.clock() })
          .where(and(eq(fitImportJobs.userId, actor.userId), eq(fitImportJobs.id, id))),
      );
    } catch (e) {
      this.opts.log.error({ err: e, job: id }, 'could not record a failed import');
    }
  }
}

// ── Commit plan ──

interface PlannedBatch {
  step: 'exercises' | 'routines' | 'workouts' | 'body' | 'weights' | 'archive';
  batch: ImportBatch;
  weights?: { id: string; date: string; weight_kg: number }[];
  /** Custom exercise ids to archive if nothing uses them any more (`archiveUnusedImported`). */
  archive?: string[];
}

const SOURCE_OF: Record<ImportSource, string> = {
  hevy: 'hevy',
  hevy_csv: 'hevy',
  strong: 'strong',
  fitnotes: 'fitnotes',
};

/** The writes an import makes, in batches small enough to hold the sync lock briefly. Rows a table wouldn't take are left out, each with a line in `warnings`. */
export function planBatches(data: ImportData, resolved: Resolved, warnings: string[] = []): PlannedBatch[] {
  /** A row the synced table would take, or null (and a warning) if it wouldn't. */
  const valid = (table: FitnessTable | 'weight_entries', row: Wire, what: string): Wire | null => {
    const parsed = (
      table === 'weight_entries' ? syncRowSchemas.weight_entries : fitnessRowSchemas[table]
    ).safeParse(row);
    if (parsed.success) return row;
    const issue = parsed.error.issues[0]!;
    warnings.push(`${what}: ${issue.path.join('.')}: ${issue.message}; left out`);
    return null;
  };
  const source = SOURCE_OF[data.source];
  const ids = new Map(data.exercises.map((x) => [x.key, resolved.target.get(x.key)?.id ?? x.custom_id]));
  const exerciseId = (key: string) => ids.get(key)!;
  const plan: PlannedBatch[] = [];
  const chunk = <T>(
    xs: T[],
    size: (x: T) => number,
    step: PlannedBatch['step'],
    make: (xs: T[]) => ImportBatch,
  ) => {
    let cur: T[] = [];
    let rows = 0;
    for (const x of xs) {
      const n = size(x);
      if (cur.length > 0 && (rows + n > BATCH_ROWS || cur.length >= BATCH_PARENTS)) {
        plan.push({ step, batch: make(cur) });
        cur = [];
        rows = 0;
      }
      cur.push(x);
      rows += n;
    }
    if (cur.length > 0) plan.push({ step, batch: make(cur) });
  };

  // Exercises: the new custom ones, and the person's mappings as aliases.
  const custom: Wire[] = [];
  const aliases: { id: string; alias: string }[] = [];
  for (const x of data.exercises) {
    const to = resolved.target.get(x.key);
    if (to) {
      if (to.how === 'mapping' && to.title !== x.title) aliases.push({ id: to.id, alias: x.title });
      continue;
    }
    const row = valid(
      'fit_exercises',
      {
        id: x.custom_id,
        title: x.title,
        type: x.type ?? 'weight_reps',
        equipment: x.equipment ?? 'other',
        primary_muscle: x.primary_muscle ?? 'other',
        secondary_muscles: x.secondary_muscles.filter((m) => m !== x.primary_muscle),
        aliases: [],
        notes: null,
        pinned_note: null,
        warmup_scheme: null,
        source,
        catalog_id: null,
        archived: false,
      },
      `exercise ${x.title}`,
    );
    if (row) custom.push(row);
  }
  const exerciseItems = [...custom.map((row) => ({ row })), ...aliases.map((alias) => ({ alias }))];
  chunk(
    exerciseItems,
    () => 1,
    'exercises',
    (xs) => ({
      exercises: xs.flatMap((x) => ('row' in x ? [x.row] : [])),
      aliases: xs.flatMap((x) => ('alias' in x ? [x.alias] : [])),
    }),
  );

  // Folders and routines.
  const folders = data.folders.flatMap((f) => {
    const row = valid(
      'fit_routine_folders',
      { id: f.id, title: f.title, position: f.position },
      `folder ${f.title}`,
    );
    return row ? [row] : [];
  });
  const routines: ImportNested[] = [];
  for (const r of data.routines) {
    const row = valid(
      'fit_routines',
      { id: r.id, folder_id: r.folder_id, title: r.title, notes: r.notes, position: r.position },
      `routine ${r.title}`,
    );
    if (!row) continue;
    routines.push({
      row,
      exercises: r.exercises.map((e, j) => ({
        row: {
          id: e.id,
          routine_id: r.id,
          exercise_id: exerciseId(e.exercise),
          alternates: [],
          position: j,
          superset_group: e.superset_group,
          rest_seconds: e.rest_seconds,
          notes: e.notes,
          progression: null,
        },
        sets: e.sets.flatMap((x, k) => {
          const set = valid(
            'fit_routine_sets',
            { ...x, routine_exercise_id: e.id, position: k, rpe_target: null, rir_target: null },
            `routine ${r.title} set`,
          );
          return set ? [set] : [];
        }),
      })),
    });
  }
  const nestedRows = (n: ImportNested) => 1 + n.exercises.reduce((m, e) => m + 1 + e.sets.length, 0);
  if (folders.length > 0) plan.push({ step: 'routines', batch: { folders } });
  chunk(routines, nestedRows, 'routines', (xs) => ({ routines: xs }));

  // Workouts.
  const workouts: ImportNested[] = [];
  for (const w of data.workouts) {
    const row = valid(
      'fit_workouts',
      {
        id: w.id,
        routine_id: w.routine_id,
        schedule_slot: null,
        title: w.title,
        notes: w.notes,
        started_at: w.started_at,
        ended_at: w.ended_at,
        local_date: w.local_date,
      },
      `workout ${w.title} on ${w.local_date}`,
    );
    if (!row) continue;
    workouts.push({
      row,
      exercises: w.exercises.map((e, j) => ({
        row: {
          id: e.id,
          workout_id: w.id,
          exercise_id: exerciseId(e.exercise),
          exercise_title: e.title,
          substituted_for: null,
          position: j,
          superset_group: e.superset_group,
          notes: e.notes,
        },
        sets: e.sets.flatMap((x, k) => {
          const set = valid(
            'fit_workout_sets',
            {
              ...x,
              workout_exercise_id: e.id,
              position: k,
              completed_at: null,
              target_weight_kg: null,
              target_reps: null,
              target_reason: null,
            },
            `workout ${w.title} on ${w.local_date} set`,
          );
          return set ? [set] : [];
        }),
      })),
    });
  }
  chunk(workouts, nestedRows, 'workouts', (xs) => ({ workouts: xs }));

  // Body measurements here; body weight to the macro weights.
  const body = data.body.filter(hasBodyValue).flatMap((b) => {
    const row: Wire = {
      id: importId(source, 'body', b.date),
      date: b.date,
      bf_percent: b.bf_percent,
      lean_mass_kg: b.lean_mass_kg,
    };
    for (const c of CIRCUMFERENCES) row[c] = b[c] ?? null;
    const ok = valid('fit_body_measurements', row, `body measurement on ${b.date}`);
    return ok ? [ok] : [];
  });
  chunk(
    body,
    () => 1,
    'body',
    (xs) => ({ body: xs }),
  );
  const weights = data.body.flatMap((b) => {
    if (b.weight_kg == null || b.weight_kg <= 0) return [];
    const entry = { id: importId(source, 'weight', b.date), date: b.date, weight_kg: b.weight_kg };
    return valid('weight_entries', importWeightRow(entry), `weight on ${b.date}`) ? [entry] : [];
  });
  for (let i = 0; i < weights.length; i += BATCH_ROWS) {
    plan.push({ step: 'weights', batch: {}, weights: weights.slice(i, i + BATCH_ROWS) });
  }

  // Last, once workouts and routines point at their new exercises: the
  // custom exercises earlier imports made for exercises now mapped elsewhere.
  const archive = data.exercises.flatMap((x) => {
    const to = resolved.target.get(x.key);
    return to?.how === 'mapping' && to.id !== x.custom_id ? [x.custom_id] : [];
  });
  if (archive.length > 0) plan.push({ step: 'archive', batch: {}, archive });
  return plan;
}
