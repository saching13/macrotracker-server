import { and, asc, count, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { sync_outbox, sync_rejected, sync_row_revs, sync_state } from '../db/sync-tables';
import type { LocalDomain } from './domain';
import {
  InvalidRowError,
  type LocalStore,
  type LocalWrite,
  type Op,
  type OutboxEntry,
  type PushResult,
  type RowState,
  type SyncMeta,
  type WireRow,
} from './types';

/*
 * The LocalStore on the phone's SQLite, through Drizzle. Written against
 * Drizzle's synchronous SQLite API, which both expo-sqlite (on the phone) and
 * sql.js (in Jest) provide: every method is one synchronous transaction, so
 * nothing else can run in the middle of it. A row is identified by its
 * domain's key column (`def.keyColumn`), `id` or `key`; its value is the
 * `row_id` of the outbox and the revs, and the wire's `id`.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any schema, any run result
export type SyncDb = BaseSQLiteDatabase<'sync', any, any>;
export type Tx = Parameters<Parameters<SyncDb['transaction']>[0]>[0];
/** Changes to the app's own tables that belong with an edit: in its transaction, so if this throws, nothing is written. */
export type Also = (tx: Tx) => void;

/**
 * Unsynced work kept outside the synced tables, in the same database (such
 * as a queue of uploads): it counts as unsynced changes when another account
 * claims the data, and a reset forgets it with the rows.
 */
export interface HeldWork {
  count(tx: Tx): number;
  clear(tx: Tx): void;
  /** The server was restored from a backup or made anew: what it was sent before may be gone. */
  serverLost?(tx: Tx): void;
}

/** A synced table: its Drizzle table, its key column (`id` or `key`) and its columns' wire names. */
interface DataTable {
  table: SQLiteTable;
  key: SQLiteColumn;
  keyName: string;
  columns: string[];
}

/** A place for each column's value, for `stored`'s to fill. */
const placeholders = (columns: readonly string[]) =>
  Object.fromEntries(columns.map((c) => [c, sql`${sql.placeholder(c)}`]));

/** The values as SQLite stores them (Drizzle would turn a null into JSON or 0 in a prepared query). */
function stored(table: SQLiteTable, columns: readonly string[], row: WireRow): WireRow {
  const all = getTableColumns(table) as Record<string, SQLiteColumn>;
  return Object.fromEntries(
    columns.map((c) => [c, row[c] == null ? null : (all[c]!.mapToDriverValue(row[c]) as unknown)]),
  );
}

const EMPTY_META: SyncMeta = {
  accountId: null,
  serverId: null,
  cursor: 0,
  bootstrapped: false,
  lastSyncedAt: null,
  clockOffsetMs: 0,
  lastChangeMs: 0,
};

export interface SqliteStoreOptions {
  /** A random UUID (expo-crypto on the phone). */
  uuid: () => string;
  /** The device clock (ms). */
  now?: () => number;
  held?: HeldWork;
}

export class SqliteStore<T extends string> implements LocalStore<T> {
  private readonly uuid: () => string;
  private readonly now: () => number;
  private readonly held: HeldWork | null;
  private readonly data: Record<T, DataTable>;
  /** In the order bootstrap offers them. */
  private readonly sortedTables: T[];
  private readonly listeners = new Set<(tables: ReadonlySet<T>) => void>();
  /** Tables the running transaction has written to. */
  private touched = new Set<T>();
  /**
   * This store's queries for one row, built once: Drizzle takes longer to build
   * one than SQLite to run it, and a large edit runs each for every row.
   */
  private readonly queries = new Map<string, unknown>();
  /** Rows a pull or push result didn't overwrite because of a pending change (for tests). */
  readonly stats = { skippedPending: 0 };

  constructor(
    private readonly db: SyncDb,
    private readonly domain: LocalDomain<T>,
    options: SqliteStoreOptions,
  ) {
    this.uuid = options.uuid;
    this.now = options.now ?? Date.now;
    this.held = options.held ?? null;
    this.sortedTables = [...domain.def.tables].sort();
    this.data = Object.fromEntries(
      domain.def.tables.map((name) => {
        const columns = getTableColumns(domain.tables[name]) as Record<string, SQLiteColumn>;
        const keyName = domain.def.keyColumn(name);
        const key = columns[keyName];
        if (!key) throw new Error(`The local table ${name} has no ${keyName} column`);
        return [name, { table: domain.tables[name], key, keyName, columns: Object.keys(columns) }];
      }),
    ) as Record<T, DataTable>;
  }

  /**
   * Calls `fn` with the synced tables whose rows changed, after each edit,
   * pull or reset is committed (never for one rolled back). For screens that
   * show local rows live. Returns how to stop.
   */
  onChange(fn: (tables: ReadonlySet<T>) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** A transaction that reports the tables it changed. */
  private transaction<R>(run: (tx: Tx) => R): R {
    this.touched = new Set();
    const result = this.db.transaction(run);
    const { touched } = this;
    if (touched.size > 0) for (const fn of [...this.listeners]) fn(touched);
    return result;
  }

  /** The query `build` makes, from the first time it was asked for by this name. */
  private query<Q>(name: string, build: () => Q): Q {
    if (!this.queries.has(name)) this.queries.set(name, build());
    return this.queries.get(name) as Q;
  }

  // ── sync state ──

  private readMeta(tx: Tx | SyncDb): SyncMeta {
    const row = tx.select().from(sync_state).where(eq(sync_state.id, 1)).get();
    if (!row) return { ...EMPTY_META };
    return {
      accountId: row.account_id,
      serverId: row.server_id,
      cursor: row.cursor,
      bootstrapped: row.bootstrapped,
      lastSyncedAt: row.last_synced_at,
      clockOffsetMs: row.clock_offset_ms,
      lastChangeMs: row.last_change_ms,
    };
  }

  private writeMeta(tx: Tx | SyncDb, patch: Partial<SyncMeta>): void {
    const m = { ...this.readMeta(tx), ...patch };
    const row = {
      id: 1,
      account_id: m.accountId,
      server_id: m.serverId,
      cursor: m.cursor,
      bootstrapped: m.bootstrapped,
      last_synced_at: m.lastSyncedAt,
      clock_offset_ms: Math.round(m.clockOffsetMs),
      last_change_ms: Math.round(m.lastChangeMs),
    };
    tx.insert(sync_state).values(row).onConflictDoUpdate({ target: sync_state.id, set: row }).run();
  }

  async meta(): Promise<SyncMeta> {
    return this.readMeta(this.db);
  }

  async setMeta(patch: Partial<SyncMeta>): Promise<void> {
    this.db.transaction((tx) => {
      const { serverId } = this.readMeta(tx);
      this.writeMeta(tx, patch);
      if (serverId !== null && patch.serverId !== undefined && patch.serverId !== serverId) {
        this.held?.serverLost?.(tx);
      }
    });
  }

  // ── local edits ──

  async write(
    writes: LocalWrite<T>[],
    options: { accountId?: string | null; also?: Also } = {},
  ): Promise<void> {
    // Validate everything before touching the database, as the server will.
    const parsed = writes.map((w) => {
      if (w.op === 'delete') return w;
      const row = this.domain.def.rows[w.table].parse(w.row) as WireRow;
      const refused = this.domain.rowRule?.(w.table, row);
      if (refused) throw new InvalidRowError(w.table, refused);
      return { ...w, row };
    });
    this.transaction((tx) => {
      const meta = this.readMeta(tx);
      if (meta.accountId === null && options.accountId) this.writeMeta(tx, { accountId: options.accountId });
      const stamp = Math.max(Math.round(this.now() + meta.clockOffsetMs), meta.lastChangeMs + 1);
      const changedAt = new Date(stamp).toISOString();
      this.writeMeta(tx, { lastChangeMs: stamp });
      for (const w of parsed) {
        const { table, key, keyName } = this.data[w.table];
        if (w.op === 'upsert') {
          const id = String(w.row[keyName]);
          const exists = this.query(`exists ${w.table}`, () =>
            this.db
              .select({ id: key })
              .from(table)
              .where(eq(key, sql.placeholder('id')))
              .prepare(),
          ).get({ id });
          this.putRow(w.table, w.row);
          this.enqueue(tx, w.table, id, exists ? 'update' : 'insert', changedAt, w.row);
        } else {
          this.touched.add(w.table);
          const gone = this.query(`delete ${w.table}`, () =>
            this.db
              .delete(table)
              .where(eq(key, sql.placeholder('id')))
              .returning({ id: key })
              .prepare(),
          ).all({ id: w.id });
          if (gone.length > 0 || this.pendingFor(w.table, w.id)) {
            this.enqueue(tx, w.table, w.id, 'delete', changedAt, null);
          }
        }
      }
      options.also?.(tx);
    });
  }

  async claim(accountId: string): Promise<'ok' | 'mismatch'> {
    return this.transaction((tx) => {
      const meta = this.readMeta(tx);
      if (meta.accountId === accountId) return 'ok';
      if (meta.accountId !== null) {
        const pending = tx.select({ n: count() }).from(sync_outbox).get()?.n ?? 0;
        if (pending > 0 || (this.held?.count(tx) ?? 0) > 0) return 'mismatch';
        // Another account's synced copy: nothing of it may reach this one.
        this.clear(tx);
      }
      this.writeMeta(tx, { accountId });
      return 'ok';
    });
  }

  /** Stores a row's known columns: unknown (newer) ones are dropped, absent ones left as they are. */
  private putRow(table: T, row: WireRow): void {
    const t = this.data[table];
    const columns = t.columns.filter((c) => row[c] !== undefined);
    this.touched.add(table);
    this.query(`put ${table} ${columns.join()}`, () => {
      const values = placeholders(columns) as never;
      return this.db
        .insert(t.table)
        .values(values)
        .onConflictDoUpdate({ target: t.key, set: values })
        .prepare();
    }).run(stored(t.table, columns, row));
  }

  private pendingFor(table: T, id: string) {
    return this.query('pending', () =>
      this.db
        .select()
        .from(sync_outbox)
        .where(
          and(eq(sync_outbox.tbl, sql.placeholder('table')), eq(sync_outbox.row_id, sql.placeholder('id'))),
        )
        .prepare(),
    ).get({ table, id });
  }

  /**
   * One pending change per row: a new edit replaces the pending one (and goes
   * to the back of the queue). An insert followed by updates stays an insert,
   * so re-creating a deleted row (undo) still brings it back on the server.
   */
  private enqueue(tx: Tx, table: T, id: string, op: Op, changedAt: string, row: WireRow | null) {
    const prev = this.pendingFor(table, id);
    let baseRev: number | null;
    if (prev) {
      tx.delete(sync_outbox).where(eq(sync_outbox.seq, prev.seq)).run();
      baseRev = prev.base_rev;
    } else {
      baseRev =
        this.query('rev', () =>
          this.db
            .select({ rev: sync_row_revs.rev })
            .from(sync_row_revs)
            .where(
              and(
                eq(sync_row_revs.tbl, sql.placeholder('table')),
                eq(sync_row_revs.row_id, sql.placeholder('id')),
              ),
            )
            .prepare(),
        ).get({ table, id })?.rev ?? null;
    }
    const change = {
      change_id: this.uuid(),
      tbl: table,
      row_id: id,
      op: prev?.op === 'insert' && op === 'update' ? 'insert' : op,
      changed_at: changedAt,
      row,
      base_rev: baseRev,
    };
    const columns = Object.keys(change);
    this.query('enqueue', () =>
      this.db
        .insert(sync_outbox)
        .values(placeholders(columns) as never)
        .prepare(),
    ).run(stored(sync_outbox, columns, change));
  }

  // ── outbox ──

  async outbox(limit: number): Promise<OutboxEntry<T>[]> {
    const rows = this.db.select().from(sync_outbox).orderBy(asc(sync_outbox.seq)).limit(limit).all();
    return rows.map((r) => ({
      change_id: r.change_id,
      table: r.tbl as T,
      id: r.row_id,
      op: r.op,
      changed_at: r.changed_at,
      ...(r.row ? { row: r.row } : {}),
      base_rev: r.base_rev,
    }));
  }

  async pendingCount(): Promise<number> {
    return this.db.select({ n: count() }).from(sync_outbox).get()?.n ?? 0;
  }

  async rejectedCount(): Promise<number> {
    return this.db.select({ n: count() }).from(sync_rejected).get()?.n ?? 0;
  }

  // ── server state ──

  /** Applies the server's version of a row unless the row has a pending change. */
  private applyState(tx: Tx, s: RowState<T>): void {
    if (this.pendingFor(s.table, s.id)) {
      this.stats.skippedPending++;
      return;
    }
    if (!(s.table in this.data)) return;
    const t = this.data[s.table];
    this.touched.add(s.table);
    if (s.deleted) tx.delete(t.table).where(eq(t.key, s.id)).run();
    else if (s.row) this.putRow(s.table, s.row);
    this.setRev(tx, s.table, s.id, s.rev, s.changed_at);
  }

  private setRev(tx: Tx, table: T, id: string, rev: number, changedAt: string) {
    tx.insert(sync_row_revs)
      .values({ tbl: table, row_id: id, rev, changed_at: changedAt })
      .onConflictDoUpdate({
        target: [sync_row_revs.tbl, sync_row_revs.row_id],
        set: { rev, changed_at: changedAt },
      })
      .run();
  }

  /** Puts the server's version back after it refused a change (see LocalStore.settlePush). */
  private undoRefused(tx: Tx, e: OutboxEntry<T>): void {
    if (this.pendingFor(e.table, e.id)) return; // edited again meanwhile: that edit goes next
    if (e.op === 'insert') {
      const t = this.data[e.table];
      this.touched.add(e.table);
      tx.delete(t.table).where(eq(t.key, e.id)).run();
      // A new row the server never had: nothing to bring back.
      if (e.base_rev === null) return;
    }
    // Pull again from just before the version this edit was made on (rows only
    // get newer revs), or from the start if it was never received.
    const from = Math.max(0, (e.base_rev ?? 0) - 1);
    const meta = this.readMeta(tx);
    if (from < meta.cursor) this.writeMeta(tx, { cursor: from });
  }

  async settlePush(sent: OutboxEntry<T>[], results: PushResult<T>[]): Promise<void> {
    const byId = new Map(sent.map((e) => [e.change_id, e]));
    this.transaction((tx) => {
      const answered = results.map((r) => r.change_id).filter((id) => byId.has(id));
      if (answered.length > 0) tx.delete(sync_outbox).where(inArray(sync_outbox.change_id, answered)).run();
      const at = new Date(this.now()).toISOString();
      for (const r of results) {
        const e = byId.get(r.change_id);
        if (!e) continue;
        if (r.result === 'rejected') {
          tx.insert(sync_rejected)
            .values({
              change_id: r.change_id,
              tbl: e.table,
              row_id: e.id,
              code: r.error?.code ?? 'rejected',
              message: r.error?.message ?? '',
              at,
            })
            .onConflictDoNothing()
            .run();
          if (r.current) this.applyState(tx, r.current);
          else this.undoRefused(tx, e);
          continue;
        }
        if (r.current) this.applyState(tx, r.current);
        else if (r.result === 'applied' && r.rev != null && !this.pendingFor(e.table, e.id)) {
          this.setRev(tx, e.table, e.id, r.rev, e.changed_at);
        }
      }
    });
  }

  async recordRejected(items: { table: T; id: string; code: string; message: string }[]): Promise<void> {
    if (items.length === 0) return;
    const at = new Date(this.now()).toISOString();
    this.transaction((tx) => {
      for (const it of items) {
        // One record per row, however many bootstraps refuse it.
        const values = {
          change_id: `bootstrap:${it.table}:${it.id}`,
          tbl: it.table,
          row_id: it.id,
          code: it.code,
          message: it.message,
          at,
        };
        tx.insert(sync_rejected)
          .values(values)
          .onConflictDoUpdate({ target: sync_rejected.change_id, set: values })
          .run();
      }
    });
  }

  async requeueNewer(serverRev: number): Promise<number> {
    return this.transaction((tx) => {
      const newer = tx.select().from(sync_row_revs).where(gt(sync_row_revs.rev, serverRev)).all();
      const meta = this.readMeta(tx);
      let queued = 0;
      for (const r of newer) {
        if (this.pendingFor(r.tbl as T, r.row_id)) continue;
        const t = this.data[r.tbl as T];
        const row = tx.select().from(t.table).where(eq(t.key, r.row_id)).get() as WireRow | undefined;
        // At the version's own time, so a newer edit from another phone still wins;
        // a stamp from before this column existed is taken as now.
        const changedAt =
          r.changed_at ??
          new Date(Math.max(Math.round(this.now() + meta.clockOffsetMs), meta.lastChangeMs)).toISOString();
        tx.insert(sync_outbox)
          .values({
            change_id: this.uuid(),
            tbl: r.tbl,
            row_id: r.row_id,
            // An update creates a row the server lost, and doesn't revive one deleted since.
            op: row ? 'update' : 'delete',
            changed_at: changedAt,
            row: row ?? null,
            base_rev: r.rev,
          })
          .run();
        queued++;
      }
      this.writeMeta(tx, { cursor: 0, bootstrapped: false });
      this.held?.serverLost?.(tx);
      return queued;
    });
  }

  async applyPull(changes: RowState<T>[], next: number): Promise<void> {
    this.transaction((tx) => {
      for (const c of changes) this.applyState(tx, c);
      this.writeMeta(tx, { cursor: next });
    });
  }

  async bootstrapRows(
    after: { table: T; id: string } | null,
    limit: number,
  ): Promise<{ table: T; id: string; row: WireRow }[]> {
    const out: { table: T; id: string; row: WireRow }[] = [];
    for (const table of this.sortedTables) {
      if (after && table < after.table) continue;
      if (out.length >= limit) break;
      const t = this.data[table];
      const notPending = sql`not exists (select 1 from ${sync_outbox} where ${sync_outbox.tbl} = ${table} and ${sync_outbox.row_id} = ${t.key})`;
      const rows = this.db
        .select()
        .from(t.table)
        .where(after && table === after.table ? and(gt(t.key, after.id), notPending) : notPending)
        .orderBy(asc(t.key))
        .limit(limit - out.length)
        .all() as WireRow[];
      for (const row of rows) out.push({ table, id: String(row[t.keyName]), row });
    }
    return out;
  }

  async reset(): Promise<void> {
    this.transaction((tx) => this.clear(tx));
  }

  /** Unsynced changes, with the app's held work: what replacing the data would lose. */
  async unsyncedCount(): Promise<number> {
    const pending = await this.pendingCount();
    return pending + (this.held ? this.db.transaction((tx) => this.held!.count(tx)) : 0);
  }

  /**
   * Forgets all local data, unsynced changes too, and makes the empty copy
   * this account's on this server, in one transaction: whose the data is says
   * whether it happened (session.tsx, changing servers).
   */
  async replaceAccount({ accountId, serverId }: { accountId: string; serverId: string }): Promise<void> {
    this.transaction((tx) => {
      this.clear(tx);
      this.writeMeta(tx, { accountId, serverId });
    });
  }

  private clear(tx: Tx): void {
    for (const table of this.domain.def.tables) {
      this.touched.add(table);
      tx.delete(this.data[table].table).run();
    }
    tx.delete(sync_outbox).run();
    tx.delete(sync_row_revs).run();
    tx.delete(sync_rejected).run();
    tx.delete(sync_state).run();
    this.held?.clear(tx);
  }

  // ── reads (UI, tests) ──

  /** Every live row of a table. */
  async rows(table: T): Promise<WireRow[]> {
    const t = this.data[table];
    return this.db.select().from(t.table).orderBy(asc(t.key)).all() as WireRow[];
  }

  /**
   * When each row of a table last changed, by key (server-clock ISO time): its
   * pending edit's stamp, else the version last received. Rows with neither
   * (none in practice) are left out. Readers that take "the most recently
   * changed row" (a date's body measurement, the active schedule) use it, as
   * the server does with its `changed_at`.
   */
  async changedAt(table: T): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const revs = this.db
      .select({ id: sync_row_revs.row_id, at: sync_row_revs.changed_at })
      .from(sync_row_revs)
      .where(eq(sync_row_revs.tbl, table))
      .all();
    for (const r of revs) if (r.at) out.set(r.id, r.at);
    const pending = this.db
      .select({ id: sync_outbox.row_id, at: sync_outbox.changed_at })
      .from(sync_outbox)
      .where(eq(sync_outbox.tbl, table))
      .all();
    for (const r of pending) out.set(r.id, r.at);
    return out;
  }
}
