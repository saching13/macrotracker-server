import { FITNESS_TABLES, fitnessRowSchemas, type FitnessTable } from '@macrotracker/shared';
import { and, asc, count, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { fitTables, sync_outbox, sync_rejected, sync_row_revs, sync_state } from '../db/schema';
import type {
  LocalStore,
  LocalWrite,
  Op,
  OutboxEntry,
  PushResult,
  RowState,
  SyncMeta,
  WireRow,
} from './types';

/*
 * The LocalStore on the phone's SQLite, through Drizzle. Written against
 * Drizzle's synchronous SQLite API, which both expo-sqlite (on the phone) and
 * sql.js (in Jest) provide: every method is one synchronous transaction, so
 * nothing else can run in the middle of it.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any schema, any run result
export type SyncDb = BaseSQLiteDatabase<'sync', any, any>;
type Tx = Parameters<Parameters<SyncDb['transaction']>[0]>[0];

type DataTable = SQLiteTable & { id: SQLiteColumn };
const tableOf = (t: FitnessTable) => fitTables[t] as unknown as DataTable;

/** The wire names of each table's columns (also its Drizzle property names). */
const columns = Object.fromEntries(
  FITNESS_TABLES.map((t) => [t, Object.keys(getTableColumns(tableOf(t)))]),
) as Record<FitnessTable, string[]>;

/** The table's known columns of a row; unknown (newer) columns are dropped, absent ones left out. */
function pick(table: FitnessTable, row: WireRow): WireRow {
  const out: WireRow = {};
  for (const c of columns[table]) if (c in row) out[c] = row[c];
  return out;
}

const SORTED_TABLES = [...FITNESS_TABLES].sort();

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
}

export class SqliteStore implements LocalStore {
  private readonly uuid: () => string;
  private readonly now: () => number;
  /** Rows a pull or push result didn't overwrite because of a pending change (for tests). */
  readonly stats = { skippedPending: 0 };

  constructor(
    private readonly db: SyncDb,
    options: SqliteStoreOptions,
  ) {
    this.uuid = options.uuid;
    this.now = options.now ?? Date.now;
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
    this.db.transaction((tx) => this.writeMeta(tx, patch));
  }

  // ── local edits ──

  async write(writes: LocalWrite[]): Promise<void> {
    // Validate everything before touching the database.
    const parsed = writes.map((w) => {
      if (w.op === 'delete') return w;
      const row = fitnessRowSchemas[w.table].parse(w.row) as WireRow;
      return { ...w, row };
    });
    this.db.transaction((tx) => {
      const meta = this.readMeta(tx);
      const stamp = Math.max(Math.round(this.now() + meta.clockOffsetMs), meta.lastChangeMs + 1);
      const changedAt = new Date(stamp).toISOString();
      this.writeMeta(tx, { lastChangeMs: stamp });
      for (const w of parsed) {
        const t = tableOf(w.table);
        if (w.op === 'upsert') {
          const id = String(w.row.id);
          const exists = tx.select({ id: t.id }).from(t).where(eq(t.id, id)).get() !== undefined;
          this.putRow(tx, w.table, w.row);
          this.enqueue(tx, w.table, id, exists ? 'update' : 'insert', changedAt, w.row);
        } else {
          const gone = tx.delete(t).where(eq(t.id, w.id)).returning({ id: t.id }).all();
          if (gone.length > 0 || this.pendingFor(tx, w.table, w.id)) {
            this.enqueue(tx, w.table, w.id, 'delete', changedAt, null);
          }
        }
      }
    });
  }

  private putRow(tx: Tx, table: FitnessTable, row: WireRow): void {
    const t = tableOf(table);
    const values = pick(table, row);
    tx.insert(t)
      .values(values as never)
      .onConflictDoUpdate({ target: t.id, set: values as never })
      .run();
  }

  private pendingFor(tx: Tx, table: FitnessTable, id: string) {
    return tx
      .select()
      .from(sync_outbox)
      .where(and(eq(sync_outbox.tbl, table), eq(sync_outbox.row_id, id)))
      .get();
  }

  /**
   * One pending change per row: a new edit replaces the pending one (and goes
   * to the back of the queue). An insert followed by updates stays an insert,
   * so re-creating a deleted row (undo) still brings it back on the server.
   */
  private enqueue(tx: Tx, table: FitnessTable, id: string, op: Op, changedAt: string, row: WireRow | null) {
    const prev = this.pendingFor(tx, table, id);
    let baseRev: number | null;
    if (prev) {
      tx.delete(sync_outbox).where(eq(sync_outbox.seq, prev.seq)).run();
      baseRev = prev.base_rev;
    } else {
      baseRev =
        tx
          .select({ rev: sync_row_revs.rev })
          .from(sync_row_revs)
          .where(and(eq(sync_row_revs.tbl, table), eq(sync_row_revs.row_id, id)))
          .get()?.rev ?? null;
    }
    tx.insert(sync_outbox)
      .values({
        change_id: this.uuid(),
        tbl: table,
        row_id: id,
        op: prev?.op === 'insert' && op === 'update' ? 'insert' : op,
        changed_at: changedAt,
        row,
        base_rev: baseRev,
      })
      .run();
  }

  // ── outbox ──

  async outbox(limit: number): Promise<OutboxEntry[]> {
    const rows = this.db.select().from(sync_outbox).orderBy(asc(sync_outbox.seq)).limit(limit).all();
    return rows.map((r) => ({
      change_id: r.change_id,
      table: r.tbl,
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
  private applyState(tx: Tx, s: RowState): void {
    if (this.pendingFor(tx, s.table, s.id)) {
      this.stats.skippedPending++;
      return;
    }
    if (!(s.table in fitTables)) return;
    const t = tableOf(s.table);
    if (s.deleted) tx.delete(t).where(eq(t.id, s.id)).run();
    else if (s.row) this.putRow(tx, s.table, s.row);
    this.setRev(tx, s.table, s.id, s.rev);
  }

  private setRev(tx: Tx, table: FitnessTable, id: string, rev: number) {
    tx.insert(sync_row_revs)
      .values({ tbl: table, row_id: id, rev })
      .onConflictDoUpdate({ target: [sync_row_revs.tbl, sync_row_revs.row_id], set: { rev } })
      .run();
  }

  async settlePush(sent: OutboxEntry[], results: PushResult[]): Promise<void> {
    const byId = new Map(sent.map((e) => [e.change_id, e]));
    this.db.transaction((tx) => {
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
        }
        if (r.current) this.applyState(tx, r.current);
        else if (r.result === 'applied' && r.rev != null && !this.pendingFor(tx, e.table, e.id)) {
          this.setRev(tx, e.table, e.id, r.rev);
        }
      }
    });
  }

  async applyPull(changes: RowState[], next: number): Promise<void> {
    this.db.transaction((tx) => {
      for (const c of changes) this.applyState(tx, c);
      this.writeMeta(tx, { cursor: next });
    });
  }

  async bootstrapRows(
    after: { table: FitnessTable; id: string } | null,
    limit: number,
  ): Promise<{ table: FitnessTable; id: string; row: WireRow }[]> {
    const out: { table: FitnessTable; id: string; row: WireRow }[] = [];
    for (const table of SORTED_TABLES) {
      if (after && table < after.table) continue;
      if (out.length >= limit) break;
      const t = tableOf(table);
      const notPending = sql`not exists (select 1 from ${sync_outbox} where ${sync_outbox.tbl} = ${table} and ${sync_outbox.row_id} = ${t.id})`;
      const rows = this.db
        .select()
        .from(t)
        .where(after && table === after.table ? and(gt(t.id, after.id), notPending) : notPending)
        .orderBy(asc(t.id))
        .limit(limit - out.length)
        .all() as WireRow[];
      for (const row of rows) out.push({ table, id: String(row.id), row });
    }
    return out;
  }

  async reset(): Promise<void> {
    this.db.transaction((tx) => {
      for (const table of FITNESS_TABLES) tx.delete(tableOf(table)).run();
      tx.delete(sync_outbox).run();
      tx.delete(sync_row_revs).run();
      tx.delete(sync_rejected).run();
      tx.delete(sync_state).run();
    });
  }

  // ── reads (UI, tests) ──

  /** Every live row of a table. */
  async rows(table: FitnessTable): Promise<WireRow[]> {
    const t = tableOf(table);
    return this.db.select().from(t).orderBy(asc(t.id)).all() as WireRow[];
  }
}
