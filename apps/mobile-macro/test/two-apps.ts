import { randomUUID } from 'node:crypto';
import {
  SqliteStore,
  SyncEngine,
  SyncHttpError,
  SyncNetworkError,
  type OutboxEntry,
  type PushResult,
  type RowState,
  type SyncDb,
  type WireRow,
} from '@macrotracker/mobile-core/sync';
import { type FakeServer, FakeTransport } from '@macrotracker/mobile-core/test/fake-server';
import type { rng } from '@macrotracker/mobile-core/test/rng';
import type { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { syncKeyColumn, syncRowSchemas, type SyncTable } from '@macrotracker/shared';
import { MacroData } from '../src/data/macro-data';
import { LOCAL_SCHEMA_VERSION, macroDomain } from '../src/sync/domain';
import { testDb } from './db';

/*
 * One account in two apps: this one through its real data layer and sync
 * engine, and the current (Flutter) app, which keeps whole rows of schema 11
 * without the columns added since. For the tests in __tests__/sync.
 */

const NEWER: Partial<Record<SyncTable, readonly string[]>> = {
  foods: ['archived', 'nutrients'],
  recipes: ['archived'],
};
export const idOf = (table: SyncTable, row: WireRow) => String(row[syncKeyColumn(table)]);

/** A row as the old app stores it: only the columns of its schema. */
export const known = (table: SyncTable, row: WireRow): WireRow =>
  Object.fromEntries(Object.entries(row).filter(([c]) => !NEWER[table]?.includes(c)));

/** The current app's sync: rows in maps, one pending change per row, whole rows sent. */
export class OldApp {
  readonly rows = new Map<string, { table: SyncTable; row: WireRow }>();
  private readonly pending = new Map<string, OutboxEntry<SyncTable>>();
  private readonly revs = new Map<string, number>();
  readonly transport: FakeTransport<SyncTable>;
  private cursor = 0;
  private lastStamp = 0;

  constructor(
    server: FakeServer<SyncTable>,
    private readonly now: () => number,
  ) {
    this.transport = new FakeTransport(server);
  }

  list(table: SyncTable): WireRow[] {
    return [...this.rows.values()].filter((r) => r.table === table).map((r) => r.row);
  }

  private queue(table: SyncTable, id: string, op: 'insert' | 'update' | 'delete', row?: WireRow) {
    const key = `${table}/${id}`;
    const before = this.pending.get(key);
    this.pending.delete(key);
    this.lastStamp = Math.max(this.now(), this.lastStamp + 1);
    this.pending.set(key, {
      change_id: randomUUID(),
      table,
      id,
      op: before?.op === 'insert' && op === 'update' ? 'insert' : op,
      changed_at: new Date(this.lastStamp).toISOString(),
      ...(row ? { row } : {}),
      base_rev: this.revs.get(key) ?? null,
    });
  }

  put(table: SyncTable, row: WireRow): void {
    const id = idOf(table, row);
    const key = `${table}/${id}`;
    const op = this.rows.has(key) ? 'update' : 'insert';
    const mine = known(table, row);
    this.rows.set(key, { table, row: mine });
    this.queue(table, id, op, mine);
  }

  remove(table: SyncTable, id: string): void {
    this.rows.delete(`${table}/${id}`);
    this.queue(table, id, 'delete');
  }

  private apply(s: RowState<SyncTable>): void {
    const key = `${s.table}/${s.id}`;
    if (this.pending.has(key)) return;
    if (s.row && !s.deleted) this.rows.set(key, { table: s.table, row: known(s.table, s.row) });
    else this.rows.delete(key);
    this.revs.set(key, s.rev);
  }

  /** False when it was cut short; what's pending stays for next time. */
  async sync(): Promise<boolean> {
    try {
      await this.transport.status();
      while (this.pending.size > 0) {
        const sent = [...this.pending.values()].slice(0, 20);
        const { results } = await this.transport.push({
          schema_version: 11,
          client_now: new Date(this.now()).toISOString(),
          changes: sent.map(({ base_rev: _, ...change }) => change),
        });
        for (const r of results) this.settle(sent, r);
      }
      for (let more = true; more;) {
        const page = await this.transport.pull(this.cursor, 50);
        for (const s of page.changes) this.apply(s);
        this.cursor = page.next;
        more = page.has_more;
      }
      return true;
    } catch (e) {
      if (e instanceof SyncNetworkError || e instanceof SyncHttpError) return false;
      throw e;
    }
  }

  private settle(sent: OutboxEntry<SyncTable>[], r: PushResult<SyncTable>): void {
    const e = sent.find((c) => c.change_id === r.change_id)!;
    const key = `${e.table}/${e.id}`;
    // Edited again while it was on the way: the newer change stays pending.
    if (this.pending.get(key)?.change_id === e.change_id) this.pending.delete(key);
    expect([r.result, r.error]).not.toContain('rejected');
    if (r.current) this.apply(r.current);
  }
}

/** This app, without its screens. */
export async function newApp(server: FakeServer<SyncTable>, clock: ManualClock, r: ReturnType<typeof rng>) {
  const db = await testDb();
  const store = new SqliteStore(db as SyncDb, macroDomain, { uuid: randomUUID, now: clock.now });
  const transport = new FakeTransport(server);
  const engine = new SyncEngine({
    store,
    transport,
    schemaVersion: LOCAL_SCHEMA_VERSION,
    now: clock.now,
    timers: clock,
    random: r.next,
  });
  const data = new MacroData({
    db: db as SyncDb,
    store,
    uuid: r.uuid,
    now: () => new Date(clock.now()),
    write: (w, also) => store.write(w, { also }),
  });
  return { store, transport, engine, data };
}

/** The server's rows with a column nobody has sent read as null, as this app stores it. */
export function whole(rows: Record<string, WireRow>): Record<string, WireRow> {
  return Object.fromEntries(
    Object.entries(rows).map(([key, row]) => {
      const table = key.slice(0, key.indexOf('/')) as SyncTable;
      const all = Object.keys(syncRowSchemas[table].shape);
      return [key, Object.fromEntries(all.map((c) => [c, row[c] ?? null]))];
    }),
  );
}
