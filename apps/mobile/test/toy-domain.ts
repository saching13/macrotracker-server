import { randomUUID } from 'node:crypto';
import {
  SqliteStore,
  SyncEngine,
  SyncHttpError,
  migrateDb,
  syncTables,
  type HeldWork,
  type LocalDomain,
  type PushResult,
  type RowState,
  type SyncTransport,
  type WireRow,
} from '@macrotracker/mobile-core/sync';
import { defineSyncDomain, type SyncPushBody } from '@macrotracker/shared';
import { getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sql-js';
import { getTableConfig, integer, sqliteTable, text, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { z } from 'zod';
import type { ManualClock } from './timers';

/*
 * A small domain that isn't an app's, for packages/mobile-core's tests: `notes`
 * keyed by `id`, and `a_prefs` keyed by `key` (as the diary's `app_meta` is).
 * It stores 0/1 and JSON text as they travel, not Drizzle's booleans and JSON.
 * `a_prefs` sorts first, so bootstrap crosses from one key column to the other.
 */

export type ToyTable = 'notes' | 'a_prefs';

export const TOY_SYNC = defineSyncDomain<ToyTable>({
  name: 'toy',
  tag: 'toy sync',
  idPrefix: 'Toy',
  schema: { min: 3, max: 7 },
  rows: {
    notes: z.object({
      id: z.string().min(1),
      body: z.string(),
      done: z.union([z.literal(0), z.literal(1)]),
      /** JSON text. */
      tags: z.string().nullable(),
    }),
    a_prefs: z.object({ key: z.string().min(1), value: z.string() }),
  },
  keyColumn: (t) => (t === 'a_prefs' ? 'key' : 'id'),
});

const notes = sqliteTable('notes', {
  id: text().primaryKey(),
  body: text().notNull(),
  done: integer().notNull(),
  tags: text(),
});
const a_prefs = sqliteTable('a_prefs', { key: text().primaryKey(), value: text().notNull() });

export const toyDomain: LocalDomain<ToyTable> = {
  def: TOY_SYNC,
  tables: { notes, a_prefs },
  schemaVersion: 5,
  rowRule: (table, row) => (table === 'notes' && row.body === 'forbidden' ? 'that word is refused' : null),
};

/** `create table` (and its unique indexes) for a Drizzle table, in place of an app's generated migration. */
function ddl(table: SQLiteTable): string[] {
  const { name, indexes } = getTableConfig(table);
  const cols = Object.values(getTableColumns(table)).map((c) => {
    const parts = [`\`${c.name}\``, c.getSQLType()];
    if (c.primary) parts.push('primary key');
    if (c.notNull && !c.primary) parts.push('not null');
    if (c.isUnique) parts.push('unique');
    return parts.join(' ');
  });
  return [
    `create table \`${name}\` (${cols.join(', ')})`,
    ...indexes.map((i) => {
      const on = i.config.columns.map((c) => `\`${(c as { name: string }).name}\``).join(', ');
      return `create ${i.config.unique ? 'unique ' : ''}index \`${i.config.name}\` on \`${name}\` (${on})`;
    }),
  ];
}

const migrations = {
  journal: { entries: [{ idx: 0, when: 1, tag: '0000_toy', breakpoints: true }] },
  migrations: {
    m0000: [notes, a_prefs, ...Object.values(syncTables)].flatMap(ddl).join('\n--> statement-breakpoint\n'),
  },
};

let SQL: Promise<SqlJsStatic> | null = null;

export async function toyDb() {
  SQL ??= initSqlJs();
  const db = drizzle(new (await SQL).Database());
  await migrateDb(db, migrations);
  return db;
}

interface Stored {
  table: ToyTable;
  id: string;
  row: WireRow;
  rev: number;
  changed_at: string;
  deleted: boolean;
}

/**
 * Just enough of the server for these tests: revs, last writer wins, paged
 * pulls and bootstrap. Bodies go through the domain's wire and row schemas.
 * (`fake-server.ts` has the full semantics, for the fitness domain.)
 */
export class ToyServer implements SyncTransport<ToyTable> {
  rev = 0;
  rows = new Map<string, Stored>();
  accountId = '00000000-0000-4000-8000-000000000001';
  /** Every body received, as JSON would carry it. */
  pushes: SyncPushBody<ToyTable>[] = [];
  bootstraps: { schema_version: number; rows: { table: ToyTable; row: WireRow }[] }[] = [];
  pulls: number[] = [];
  /** Refuses these row ids. */
  refuse = new Set<string>();
  /** Runs while a pull is in flight. */
  duringPull: (() => Promise<void>) | null = null;

  constructor(private readonly now: () => number) {}

  put(table: ToyTable, row: WireRow, deleted = false) {
    const id = String(row[TOY_SYNC.keyColumn(table)]);
    const changed_at = new Date(this.now()).toISOString();
    this.rows.set(`${table}/${id}`, { table, id, row, rev: ++this.rev, changed_at, deleted });
  }

  private state({ row, ...s }: Stored): RowState<ToyTable> {
    return s.deleted ? s : { ...s, row };
  }

  private parse(table: ToyTable, id: string | null, row: unknown): WireRow {
    const parsed = TOY_SYNC.rows[table].strict().parse(row) as WireRow;
    if (id !== null && parsed[TOY_SYNC.keyColumn(table)] !== id) throw new Error(`id mismatch: ${id}`);
    return parsed;
  }

  async status() {
    return {
      account_id: this.accountId,
      server_id: '00000000-0000-4000-8000-0000000000aa',
      rev: this.rev,
      empty: this.rows.size === 0,
      schema: { ...TOY_SYNC.schema },
      server_now: new Date(this.now()).toISOString(),
    };
  }

  async push(raw: SyncPushBody<ToyTable>) {
    const body = TOY_SYNC.wire.pushBody.parse(JSON.parse(JSON.stringify(raw))) as SyncPushBody<ToyTable>;
    this.pushes.push(body);
    const results = body.changes.map((c): PushResult<ToyTable> => {
      const base = { change_id: c.change_id, duplicate: false };
      const cur = this.rows.get(`${c.table}/${c.id}`);
      if (this.refuse.has(c.id)) {
        return { ...base, result: 'rejected', error: { code: 'invalid_row', message: 'no' } };
      }
      if (cur && cur.changed_at > c.changed_at) return { ...base, result: 'stale', current: this.state(cur) };
      const row = c.op === 'delete' ? (cur?.row ?? {}) : this.parse(c.table, c.id, c.row);
      this.rows.set(`${c.table}/${c.id}`, {
        table: c.table,
        id: c.id,
        row,
        rev: ++this.rev,
        changed_at: c.changed_at,
        deleted: c.op === 'delete',
      });
      return { ...base, result: 'applied', rev: this.rev };
    });
    return { results, rev: this.rev, server_now: new Date(this.now()).toISOString() };
  }

  async pull(since: number, limit: number) {
    this.pulls.push(since);
    if (since > this.rev) throw new SyncHttpError(409, 'cursor_ahead', 'behind');
    const all = [...this.rows.values()].filter((r) => r.rev > since).sort((a, b) => a.rev - b.rev);
    const page = all.slice(0, limit).map((r) => this.state(r));
    const has_more = all.length > limit;
    await this.duringPull?.();
    return {
      changes: page,
      next: has_more ? page.at(-1)!.rev : this.rev,
      has_more,
      server_now: new Date(this.now()).toISOString(),
    };
  }

  async bootstrap(raw: { schema_version: number; rows: { table: ToyTable; row: WireRow }[] }) {
    const body = JSON.parse(JSON.stringify(raw)) as typeof raw;
    this.bootstraps.push(body);
    let inserted = 0;
    for (const { table, row } of body.rows) {
      const parsed = this.parse(table, null, row);
      if (this.rows.has(`${table}/${String(parsed[TOY_SYNC.keyColumn(table)])}`)) continue;
      this.put(table, parsed);
      inserted++;
    }
    return {
      inserted,
      skipped: body.rows.length - inserted,
      rejected: [],
      rev: this.rev,
      server_now: new Date(this.now()).toISOString(),
    };
  }
}

/** A phone with the toy domain's database, store and engine. */
export async function toyPhone(
  server: ToyServer,
  clock: ManualClock,
  options: { held?: HeldWork; accountId?: string; bootstrapBatch?: number; pullLimit?: number } = {},
) {
  const { held, ...engineOptions } = options;
  const db = await toyDb();
  const store = new SqliteStore(db, toyDomain, {
    uuid: randomUUID,
    now: clock.now,
    ...(held ? { held } : {}),
  });
  const engine = new SyncEngine({
    store,
    transport: server,
    schemaVersion: toyDomain.schemaVersion,
    now: clock.now,
    timers: clock,
    random: () => 0.5,
    ...engineOptions,
  });
  return { db, store, engine };
}
