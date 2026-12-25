import { randomUUID } from 'node:crypto';
import {
  FITNESS_SYNC,
  MACRO_SYNC,
  SYNCED_META_KEYS,
  USER_FOOD_SOURCES,
  fitnessRowRule,
  type SyncBootstrapBody,
  type FitnessTable,
  type SyncDomainDef,
  type SyncBootstrapResponse,
  type SyncChange,
  type SyncPullResponse,
  type SyncPushBody,
  type SyncPushResponse,
  type SyncResult,
  type SyncRowState,
  type SyncStatus,
  type SyncTable,
} from '@macrotracker/shared';
import { and, asc, eq, getTableColumns, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import { withContext, type Db, type Tx } from '../db/client.js';
import * as s from '../db/schema.js';
import { AppError, conflict } from '../errors.js';
import { EventWatch, webhookEventsEnabled } from './webhook-events.js';

/** How long change ids are remembered for deduplicating retried pushes. */
const RECEIPT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const SYNC_PROPS = new Set(['userId', 'rev', 'changedAt', 'deletedAt', 'updatedByDevice', 'schemaVersion']);

interface Spec {
  name: string;
  table: PgTable;
  row: z.ZodObject;
  cols: {
    userId: PgColumn;
    key: PgColumn;
    rev: PgColumn;
    changedAt: PgColumn;
    deletedAt: PgColumn;
  };
  keyColumn: 'id' | 'key';
  /** Wire (SQL) column name → Drizzle property, data columns only. */
  props: [wire: string, prop: string][];
}

function spec(name: string, table: PgTable, row: z.ZodObject, keyColumn: 'id' | 'key'): Spec {
  const all = getTableColumns(table) as Record<string, PgColumn>;
  const col = (prop: string) => {
    const c = all[prop];
    if (!c) throw new Error(`${name} has no column ${prop}`);
    return c;
  };
  return {
    name,
    table,
    row,
    cols: {
      userId: col('userId'),
      key: col(keyColumn),
      rev: col('rev'),
      changedAt: col('changedAt'),
      deletedAt: col('deletedAt'),
    },
    keyColumn,
    props: Object.entries(all)
      .filter(([prop]) => !SYNC_PROPS.has(prop))
      .map(([prop, c]) => [c.name, prop]),
  };
}

/**
 * A sync domain as the server runs it: the shared definition (row schemas,
 * schema versions, wire schemas) plus the Postgres table behind each synced
 * table. Every domain shares the account's rev counter and lock, so writes
 * across domains stay in one order; status, pull and bootstrap see only the
 * domain's own tables.
 */
export interface SyncDomain<T extends string = string> {
  def: SyncDomainDef<T>;
  /** The domain's tables, by wire name. */
  specs: ReadonlyMap<string, Spec>;
  /** Domain rules beyond the row schema; throws a Rejection. */
  check?: (table: string, input: Record<string, unknown>) => void;
}

export function syncDomain<T extends string>(
  def: SyncDomainDef<T>,
  tables: { readonly [K in T]: PgTable },
  check?: (table: string, input: Record<string, unknown>) => void,
): SyncDomain<T> {
  const specs = new Map<string, Spec>();
  for (const name of def.tables) {
    specs.set(name, spec(name, tables[name], def.rows[name], def.keyColumn(name)));
  }
  return { def, specs, ...(check ? { check } : {}) };
}

/** A row the server won't store; reported per change instead of failing the push. */
export class Rejection extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The MacroTracker app's tables. */
export const MACRO_DOMAIN: SyncDomain<SyncTable> = syncDomain(
  MACRO_SYNC,
  {
    user_profile: s.userProfile,
    weight_entries: s.weightEntries,
    body_metric_entries: s.bodyMetricEntries,
    foods: s.foods,
    food_servings: s.foodServings,
    recipes: s.recipes,
    recipe_items: s.recipeItems,
    log_entries: s.logEntries,
    programs: s.programs,
    goals: s.goals,
    targets: s.targets,
    app_meta: s.userMeta,
  },
  (table, input) => {
    if (table === 'app_meta' && !(SYNCED_META_KEYS as readonly unknown[]).includes(input.key)) {
      throw new Rejection('meta_key_not_synced', `app_meta key ${String(input.key)} stays on the device`);
    }
    if (
      table === 'foods' &&
      typeof input.source === 'string' &&
      !(USER_FOOD_SOURCES as readonly string[]).includes(input.source)
    ) {
      throw new Rejection('reference_food', `${input.source} foods ship with the app and aren't synced`);
    }
  },
);

/** The fitness app's tables (served only when FITNESS_ENABLED). */
export const FITNESS_DOMAIN: SyncDomain<FitnessTable> = syncDomain(
  FITNESS_SYNC,
  {
    fit_exercises: s.fitExercises,
    fit_routine_folders: s.fitRoutineFolders,
    fit_routines: s.fitRoutines,
    fit_routine_exercises: s.fitRoutineExercises,
    fit_routine_sets: s.fitRoutineSets,
    fit_workouts: s.fitWorkouts,
    fit_workout_exercises: s.fitWorkoutExercises,
    fit_workout_sets: s.fitWorkoutSets,
    fit_body_measurements: s.fitBodyMeasurements,
    fit_progress_photos: s.fitProgressPhotos,
    fit_schedule: s.fitSchedule,
    fit_schedule_moves: s.fitScheduleMoves,
    fit_settings: s.fitSettings,
    fit_gyms: s.fitGyms,
  },
  (table, input) => {
    const refused = fitnessRowRule(table, input);
    if (refused) throw new Rejection('invalid_row', refused);
  },
);

/** Every sync domain, each served at `/{name}/v1/sync/*`. A table belongs to one domain. */
export const SYNC_DOMAINS: readonly SyncDomain[] = disjoint([MACRO_DOMAIN, FITNESS_DOMAIN]);

/** Domain names and tables must not repeat: each domain's status, pull and bootstrap see only its own rows. */
export function disjoint(domains: readonly SyncDomain[]): readonly SyncDomain[] {
  const names = new Set<string>();
  const tables = new Map<string, string>();
  for (const d of domains) {
    if (names.has(d.def.name)) throw new Error(`Sync domain ${d.def.name} is registered twice`);
    names.add(d.def.name);
    for (const table of d.specs.keys()) {
      const owner = tables.get(table);
      if (owner) throw new Error(`Sync table ${table} is in both ${owner} and ${d.def.name}`);
      tables.set(table, d.def.name);
    }
  }
  return domains;
}

type DbRow = Record<string, unknown>;

export interface SyncActor {
  userId: string;
  /** The signed-in device; null for writes from the web app or agents. */
  deviceId: string | null;
}

export function checkSchemaVersion(version: number, schema = MACRO_SYNC.schema): void {
  if (version < schema.min) {
    throw conflict('app_update_required', `Update the app to sync (schema ${version} < ${schema.min})`);
  }
  if (version > schema.max) {
    throw conflict(
      'server_update_required',
      `This server is older than the app (schema ${version} > ${schema.max}); update the server`,
    );
  }
}

const notInDomain = (domain: SyncDomain, table: string) =>
  new Rejection('unknown_table', `${table} isn't synced by ${domain.def.name}`);

function specOf(domain: SyncDomain, table: string): Spec {
  const sp = domain.specs.get(table);
  if (!sp) throw notInDomain(domain, table);
  return sp;
}

/**
 * Validates an incoming row for `table`, returning its Drizzle values (data
 * columns only, and only those present, so columns an older app doesn't know
 * keep their stored values).
 */
function parseRow(
  domain: SyncDomain,
  sp: Spec,
  raw: unknown,
  expectedKey?: string,
): { key: string; values: DbRow } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Rejection('invalid_row', 'row must be an object');
  }
  const input = raw as Record<string, unknown>;
  domain.check?.(sp.name, input);
  const parsed = sp.row.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new Rejection('invalid_row', `${issue.path.join('.') || 'row'}: ${issue.message}`);
  }
  const data = parsed.data as Record<string, unknown>;
  const key = String(data[sp.keyColumn]);
  if (expectedKey !== undefined && key !== expectedKey) {
    throw new Rejection('id_mismatch', `row ${sp.keyColumn} does not match the change id`);
  }
  const values: DbRow = {};
  for (const [wire, prop] of sp.props) {
    if (wire in data) values[prop] = data[wire];
  }
  return { key, values };
}

/** Validates a row as push and bootstrap do (macro unless `domain` says otherwise); throws a Rejection. */
export function validateRow<T extends string = SyncTable>(
  table: T,
  raw: unknown,
  domain: SyncDomain<T> = MACRO_DOMAIN as unknown as SyncDomain<T>,
) {
  return parseRow(domain, specOf(domain, table), raw);
}

/** A synced table's Drizzle row in wire form (the app's column names). */
export function wireRow<T extends string = SyncTable>(
  table: T,
  row: Record<string, unknown>,
  domain: SyncDomain<T> = MACRO_DOMAIN as unknown as SyncDomain<T>,
): Record<string, unknown> {
  const wire: Record<string, unknown> = {};
  for (const [name, prop] of specOf(domain, table).props) wire[name] = row[prop];
  return wire;
}

/** Options for `writeWith`. */
export interface WriteOptions {
  /**
   * Raise webhook events (default true). Imports pass false: they write old
   * history, which shouldn't arrive at receivers as a burst of new events.
   */
  events?: boolean;
}

/** A write made on the server (web app, agents), in wire form. */
export interface ServerWrite<T extends string = SyncTable> {
  table: T;
  id: string;
  op: 'insert' | 'update' | 'delete';
  row?: Record<string, unknown>;
}

function toState(sp: Spec, row: DbRow): SyncRowState<string> {
  const deleted = row.deletedAt != null;
  const state: SyncRowState<string> = {
    table: sp.name,
    id: String(row[sp.keyColumn]),
    rev: Number(row.rev),
    changed_at: (row.changedAt as Date).toISOString(),
    deleted,
  };
  if (!deleted) {
    const wire: Record<string, unknown> = {};
    for (const [name, prop] of sp.props) wire[name] = row[prop];
    state.row = wire;
  }
  return state;
}

async function readState(
  tx: Tx,
  sp: Spec,
  userId: string,
  key: string,
): Promise<SyncRowState<string> | null> {
  const [row] = await tx
    .select()
    .from(sp.table)
    .where(and(eq(sp.cols.userId, userId), eq(sp.cols.key, key)));
  return row ? toState(sp, row as DbRow) : null;
}

/**
 * Locks the account's counter for the rest of the transaction and returns
 * it. Holding the lock until commit is what keeps revs visible in order.
 */
async function lockCounter(tx: Tx, userId: string): Promise<number> {
  await tx.insert(s.syncState).values({ userId }).onConflictDoNothing();
  const [row] = await tx.select().from(s.syncState).where(eq(s.syncState.userId, userId)).for('update');
  return row!.rev;
}

async function readCounter(tx: Tx, userId: string): Promise<number> {
  const [row] = await tx.select().from(s.syncState).where(eq(s.syncState.userId, userId));
  return row?.rev ?? 0;
}

async function saveCounter(tx: Tx, userId: string, rev: number): Promise<void> {
  await tx.update(s.syncState).set({ rev }).where(eq(s.syncState.userId, userId));
}

/**
 * Moves a change's timestamp onto the server's clock: by the gap between the
 * app's clock and ours at push time, and never into the future.
 */
export function serverTime(changedAt: string, clientNow: string, now: Date): Date {
  const offset = now.getTime() - Date.parse(clientNow);
  return new Date(Math.min(Date.parse(changedAt) + offset, now.getTime()));
}

/** Server writes as a push from the newest schema, stamped `now`. */
function serverPush(domain: SyncDomain, writes: ServerWrite<string>[], now: Date): SyncPushBody<string> {
  const at = now.toISOString();
  return {
    schema_version: domain.def.schema.max,
    client_now: at,
    changes: writes.map((w) => ({
      change_id: randomUUID(),
      table: w.table,
      id: w.id,
      op: w.op,
      changed_at: at,
      ...(w.row ? { row: w.row } : {}),
    })),
  };
}

function refuseRejected(res: SyncPushResponse<string>): void {
  const refused = res.results.find((r) => r.result === 'rejected');
  if (refused) {
    throw new AppError(422, refused.error?.code ?? 'invalid_row', refused.error?.message ?? 'Invalid data');
  }
}

/**
 * Sync for one domain (macro unless given). Every domain locks and advances
 * the same per-account rev counter.
 */
export class SyncService<T extends string = SyncTable> {
  private readonly domain: SyncDomain;

  constructor(
    private readonly db: Db,
    private readonly clock: () => Date = () => new Date(),
    domain: SyncDomain<T> = MACRO_DOMAIN as unknown as SyncDomain<T>,
  ) {
    this.domain = domain;
  }

  async status(actor: SyncActor): Promise<SyncStatus> {
    return withContext(
      this.db,
      { userId: actor.userId },
      async (tx) => {
        const [info] = await tx.select().from(s.serverInfo);
        if (!info) throw new AppError(500, 'server_not_initialized', 'Server identity is missing');
        let empty = true;
        for (const sp of this.domain.specs.values()) {
          const live = await tx
            .select({ one: sql`1` })
            .from(sp.table)
            .where(and(eq(sp.cols.userId, actor.userId), isNull(sp.cols.deletedAt)))
            .limit(1);
          if (live.length > 0) {
            empty = false;
            break;
          }
        }
        return {
          account_id: actor.userId,
          server_id: info.serverId,
          rev: await readCounter(tx, actor.userId),
          empty,
          schema: { min: this.domain.def.schema.min, max: this.domain.def.schema.max },
          server_now: this.clock().toISOString(),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  async push(actor: SyncActor, body: SyncPushBody<T>): Promise<SyncPushResponse<T>> {
    checkSchemaVersion(body.schema_version, this.domain.def.schema);
    const now = this.clock();
    return withContext(this.db, { userId: actor.userId }, async (tx) =>
      this.pushLocked(tx, actor, body, now, await lockCounter(tx, actor.userId), true),
    );
  }

  /** A push inside a transaction that already holds the counter lock; `rev` is the counter's value. */
  private async pushLocked(
    tx: Tx,
    actor: SyncActor,
    body: SyncPushBody<string>,
    now: Date,
    rev: number,
    events: boolean,
  ): Promise<SyncPushResponse<T>> {
    await tx
      .delete(s.syncReceipts)
      .where(
        and(
          eq(s.syncReceipts.userId, actor.userId),
          lt(s.syncReceipts.createdAt, new Date(now.getTime() - RECEIPT_TTL_MS)),
        ),
      );
    const ids = body.changes.map((c) => c.change_id);
    const seen = new Map(
      ids.length === 0
        ? []
        : (
            await tx
              .select()
              .from(s.syncReceipts)
              .where(
                and(
                  eq(s.syncReceipts.userId, actor.userId),
                  eq(s.syncReceipts.domain, this.domain.def.name),
                  inArray(s.syncReceipts.changeId, ids),
                ),
              )
          ).map((r) => [r.changeId, r]),
    );

    // Webhook events raised by this push's applied changes, written with them.
    const watch =
      events && webhookEventsEnabled(this.db)
        ? await EventWatch.open(
            tx,
            actor.userId,
            body.changes.filter((c) => c.op !== 'delete').map((c) => c.table),
          )
        : null;

    const results: SyncResult<string>[] = [];
    for (const change of body.changes) {
      const sp = this.domain.specs.get(change.table);
      if (!sp) {
        // The routes' schemas already limit tables to the domain's; this guards server writes.
        const { code, message } = notInDomain(this.domain, change.table);
        results.push({
          change_id: change.change_id,
          result: 'rejected',
          duplicate: false,
          error: { code, message },
        });
        continue;
      }
      const earlier = seen.get(change.change_id);
      if (earlier) {
        results.push({
          change_id: change.change_id,
          result: earlier.result,
          duplicate: true,
          ...(earlier.rev == null ? {} : { rev: earlier.rev }),
          current: await readState(tx, sp, actor.userId, change.id),
        });
        continue;
      }

      const result = await this.applyChange(tx, sp, actor, change, body, now, () => ++rev, watch);
      results.push(result);
      seen.set(change.change_id, {
        userId: actor.userId,
        domain: this.domain.def.name,
        changeId: change.change_id,
        result: result.result,
        rev: result.rev ?? null,
        createdAt: now,
      });
      await tx.insert(s.syncReceipts).values({
        userId: actor.userId,
        domain: this.domain.def.name,
        changeId: change.change_id,
        result: result.result,
        rev: result.rev ?? null,
      });
    }

    await saveCounter(tx, actor.userId, rev);
    await watch?.flush(tx, actor.userId, now);
    return { results: results as SyncResult<T>[], rev, server_now: now.toISOString() };
  }

  private async applyChange(
    tx: Tx,
    sp: Spec,
    actor: SyncActor,
    change: SyncChange<string>,
    body: SyncPushBody<string>,
    now: Date,
    nextRev: () => number,
    watch: EventWatch | null,
  ): Promise<SyncResult<string>> {
    const base = { change_id: change.change_id, duplicate: false };
    const changedAt = serverTime(change.changed_at, body.client_now, now);
    const stamp = {
      changedAt,
      updatedByDevice: actor.deviceId,
      schemaVersion: body.schema_version,
    };

    if (change.op === 'delete') {
      const rev = nextRev();
      const done = await tx
        .update(sp.table)
        .set({ ...stamp, rev, deletedAt: changedAt })
        .where(
          and(
            eq(sp.cols.userId, actor.userId),
            eq(sp.cols.key, change.id),
            isNull(sp.cols.deletedAt),
            sql`${sp.cols.changedAt} <= ${changedAt}`,
          ),
        )
        .returning({ rev: sp.cols.rev });
      if (done.length > 0) return { ...base, result: 'applied', rev };
      const current = await readState(tx, sp, actor.userId, change.id);
      // Never seen, or already deleted: either way the row is gone, as asked.
      if (!current || current.deleted) return { ...base, result: 'applied', current };
      return { ...base, result: 'stale', current };
    }

    if (!change.row) {
      return {
        ...base,
        result: 'rejected',
        error: { code: 'invalid_row', message: `${change.op} needs a row` },
      };
    }
    let parsed: { key: string; values: DbRow };
    try {
      parsed = parseRow(this.domain, sp, change.row, change.id);
    } catch (err) {
      if (!(err instanceof Rejection)) throw err;
      return { ...base, result: 'rejected', error: { code: err.code, message: err.message } };
    }

    const prior = watch?.watches(sp.name) ? await watch.prior(tx, sp.name, actor.userId, parsed.key) : null;
    const rev = nextRev();
    // An update never brings back a deleted row; only an insert (the app
    // re-creating it) does. Either way the newer timestamp wins, and on a tie
    // the later arrival.
    const mayReplace =
      change.op === 'insert'
        ? sql`${sp.cols.changedAt} <= excluded.changed_at`
        : sql`${sp.cols.deletedAt} is null and ${sp.cols.changedAt} <= excluded.changed_at`;
    const done = await tx
      .insert(sp.table)
      .values({ ...parsed.values, ...stamp, userId: actor.userId, rev, deletedAt: null })
      .onConflictDoUpdate({
        target: [sp.cols.userId, sp.cols.key],
        set: { ...parsed.values, ...stamp, rev, deletedAt: null },
        setWhere: mayReplace,
      })
      .returning({ rev: sp.cols.rev });
    if (done.length > 0) {
      if (watch?.watches(sp.name)) watch.applied(sp.name, parsed.key, prior, parsed.values);
      return { ...base, result: 'applied', rev };
    }
    return { ...base, result: 'stale', current: await readState(tx, sp, actor.userId, change.id) };
  }

  /**
   * Writes made on the server (web app, agents): stamped with the server's
   * clock and applied exactly like a phone's push, so every synced write
   * takes the account's next rev and reaches the phones on their next pull.
   * Throws 422 if the server would refuse a row.
   */
  async write(actor: SyncActor, writes: ServerWrite<T>[]): Promise<number> {
    if (writes.length === 0) return 0;
    const now = this.clock();
    const res = await this.push(actor, serverPush(this.domain, writes, now) as SyncPushBody<T>);
    refuseRejected(res);
    return res.rev;
  }

  /**
   * Server writes worked out from what the account holds: `build` runs in
   * the write's own transaction after the counter lock is taken. Every
   * writer of synced rows (push, bootstrap, server writes) takes that lock,
   * so nothing changes the account's rows between `build`'s reads and the
   * writes. Reads in `build` see everything committed before the lock (the
   * transaction is read committed). All or nothing: a refused row is 422, a
   * write that would be lost as stale (a row changed or deleted since) is
   * 409 `write_conflict`, and either rolls back every write.
   */
  async writeWith<R>(
    actor: SyncActor,
    build: (tx: Tx) => Promise<{ writes: ServerWrite<T>[]; result: R }>,
    opts: WriteOptions = {},
  ): Promise<R> {
    return withContext(this.db, { userId: actor.userId }, async (tx) => {
      const rev = await lockCounter(tx, actor.userId);
      const { writes, result } = await build(tx);
      if (writes.length === 0) return result;
      // The clock is read under the lock, so no stored row is newer than these writes.
      const now = this.clock();
      const res = await this.pushLocked(
        tx,
        actor,
        serverPush(this.domain, writes, now),
        now,
        rev,
        opts.events ?? true,
      );
      refuseRejected(res);
      const stale = res.results.find((r) => r.result === 'stale');
      if (stale) {
        throw conflict('write_conflict', 'The data changed while saving; reload and try again');
      }
      return result;
    });
  }

  /** `writeWith` for imported history: raises no webhook events (old data shouldn't arrive as a burst of new ones). */
  writeImported<R>(
    actor: SyncActor,
    build: (tx: Tx) => Promise<{ writes: ServerWrite<T>[]; result: R }>,
  ): Promise<R> {
    return this.writeWith(actor, build, { events: false });
  }

  /**
   * Current state of every row in this domain changed after `since`, oldest
   * first. One repeatable-read snapshot covers all tables, so a page never
   * mixes before and after a concurrent push. Revs that other domains took
   * are simply absent, and so are rows of tables left out of `tables` (all by
   * default).
   */
  async pull(
    actor: SyncActor,
    since: number,
    limit: number,
    tables?: readonly T[],
  ): Promise<SyncPullResponse<T>> {
    const now = this.clock();
    return withContext(
      this.db,
      { userId: actor.userId },
      async (tx) => {
        const rev = await readCounter(tx, actor.userId);
        if (since > rev) {
          throw conflict(
            'cursor_ahead',
            'This server is behind the app (restored from a backup?); sync again from the start',
          );
        }
        const all: SyncRowState<string>[] = [];
        for (const sp of this.domain.specs.values()) {
          if (tables && !(tables as readonly string[]).includes(sp.name)) continue;
          const rows = await tx
            .select()
            .from(sp.table)
            .where(and(eq(sp.cols.userId, actor.userId), gt(sp.cols.rev, since)))
            .orderBy(asc(sp.cols.rev))
            .limit(limit + 1);
          all.push(...rows.map((r) => toState(sp, r as DbRow)));
        }
        all.sort((a, b) => a.rev - b.rev);
        const changes = all.slice(0, limit) as SyncRowState<T>[];
        const hasMore = all.length > limit;
        return {
          changes,
          // Caught up: jump to the account's rev (same snapshot), past other domains' writes,
          // so an app comparing status.rev with its cursor doesn't pull again for nothing.
          next: hasMore ? changes.at(-1)!.rev : rev,
          has_more: hasMore,
          server_now: now.toISOString(),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  /**
   * First upload from an app connecting to this account: adds the rows the
   * server doesn't have and keeps the server's version of the rest (including
   * rows it has deleted). The app then pulls to pick up everything else.
   */
  async bootstrap(actor: SyncActor, body: SyncBootstrapBody<T>): Promise<SyncBootstrapResponse> {
    checkSchemaVersion(body.schema_version, this.domain.def.schema);
    const now = this.clock();
    return withContext(this.db, { userId: actor.userId }, async (tx) => {
      let rev = await lockCounter(tx, actor.userId);
      let inserted = 0;
      let skipped = 0;
      const rejected: SyncBootstrapResponse['rejected'] = [];
      for (const [index, item] of body.rows.entries()) {
        let sp: Spec;
        let parsed: { key: string; values: DbRow };
        try {
          sp = specOf(this.domain, item.table);
          parsed = parseRow(this.domain, sp, item.row);
        } catch (err) {
          if (!(err instanceof Rejection)) throw err;
          rejected.push({ index, code: err.code, message: err.message });
          continue;
        }
        const added = await tx
          .insert(sp.table)
          .values({
            ...parsed.values,
            userId: actor.userId,
            rev: rev + 1,
            changedAt: now,
            deletedAt: null,
            updatedByDevice: actor.deviceId,
            schemaVersion: body.schema_version,
          })
          .onConflictDoNothing()
          .returning({ rev: sp.cols.rev });
        if (added.length > 0) {
          rev += 1;
          inserted += 1;
        } else {
          skipped += 1;
        }
      }
      await saveCounter(tx, actor.userId, rev);
      return { inserted, skipped, rejected, rev, server_now: now.toISOString() };
    });
  }
}
