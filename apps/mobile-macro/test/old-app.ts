import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { ACCOUNT } from './app';
import { sampleRow } from './rows';

/*
 * The old app's database for tests, with its own tables and sync triggers
 * (fixtures/old-app/schema.sql, written by that app's code). Every row is made
 * up, INDB's too: that data may not be in this repository.
 */

const SCHEMA = readFileSync(join(__dirname, '../../../fixtures/old-app/schema.sql'), 'utf8');
export const SERVER_ID = '00000000-0000-4000-8000-0000000000aa'; // FakeServer's

type Row = Record<string, string | number | null>;
/** Columns only the new app has. */
const NEWER = new Set(['archived', 'nutrients']);

let SQL: SqlJsStatic | null = null;
export const loadSql = async () => (SQL ??= await initSqlJs());

export class OldAppDb {
  constructor(readonly raw: Database) {}

  /** As this app reads it. */
  get db() {
    return drizzle(this.raw);
  }
  run(sql: string, params: (string | number | null)[] = []) {
    this.raw.run(sql, params);
  }
  /** An edit made in the old app: its triggers record it while it's connected. */
  put(table: string, row: Record<string, unknown>): Row {
    const mine = Object.fromEntries(Object.entries(row).filter(([c]) => !NEWER.has(c))) as Row;
    const key = table === 'app_meta' ? 'key' : 'id';
    const cols = Object.keys(mine);
    const set = cols.filter((c) => c !== key).map((c) => `${c} = excluded.${c}`);
    this.run(
      `insert into ${table} (${cols.join()}) values (${cols.map(() => '?').join()})
       on conflict (${key}) do update set ${set.join()}`,
      Object.values(mine),
    );
    return mine;
  }
  delete(table: string, id: unknown) {
    this.run(`delete from ${table} where id = ?`, [id as string]);
  }
  /** Rows from the server: written as its sync does, so nothing is recorded. */
  synced(fn: () => void) {
    this.run('update sync_control set applying = 1');
    fn();
    this.run('update sync_control set applying = 0');
  }
  connect(over: Row = {}) {
    const control: Row = {
      recording: 1,
      phase: 'ready',
      server_url: 'http://100.64.0.7:8080',
      account_id: ACCOUNT,
      server_id: SERVER_ID,
      email: 'me@example.com',
      cursor: 0,
      ...over,
    };
    this.run(
      `update sync_control set ${Object.keys(control)
        .map((c) => `${c} = ?`)
        .join()}`,
      Object.values(control),
    );
  }
  /** A made-up reference food, as the old app keeps them among its foods. */
  reference(source: 'usda' | 'indb', id: string, name: string, star = false) {
    this.synced(() =>
      this.put('foods', {
        ...sampleRow('foods'),
        id,
        name,
        source,
        brand: null,
        barcode: null,
        is_favorite: star ? 1 : 0,
      }),
    );
  }
  indb(on: boolean) {
    this.put('app_meta', { key: 'indb_enabled', value: String(on) });
  }
  bytes(): Uint8Array {
    return this.raw.export();
  }
}

export async function oldApp(): Promise<OldAppDb> {
  const raw = new (await loadSql()).Database();
  raw.exec(SCHEMA);
  return new OldAppDb(raw);
}

export const newId = () => randomUUID();
